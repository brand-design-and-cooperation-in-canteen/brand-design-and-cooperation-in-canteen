"""媒体处理：ffprobe 探测、抽帧、抽音轨。全部通过命令行调用 ffmpeg。"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import struct
import subprocess
import threading
from pathlib import Path

from . import config


class MediaError(RuntimeError):
    pass


_NVENC_LOCK = threading.Lock()
_NVENC_PROBED: dict[str, bool] = {}
NVENC_SLOTS = threading.BoundedSemaphore(3)


def nvenc_available(force_reprobe: bool = False) -> bool:
    """探测 h264_nvenc 可用性并按 FFmpeg 路径缓存一次；支持 YANHU_NO_NVENC=1 强制 CPU。"""
    if os.getenv("YANHU_NO_NVENC", "").strip().lower() in {"1", "true", "yes"}:
        return False
    ffmpeg = config.FFMPEG
    if not ffmpeg:
        return False
    with _NVENC_LOCK:
        if not force_reprobe and ffmpeg in _NVENC_PROBED:
            return _NVENC_PROBED[ffmpeg]
        ok = False
        try:
            proc = subprocess.run(
                [
                    ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin",
                    "-f", "lavfi", "-i", "color=c=black:s=256x256:r=24:d=0.05",
                    "-frames:v", "1", "-c:v", "h264_nvenc", "-preset", "p1",
                    "-pix_fmt", "yuv420p", "-f", "null", "-",
                ],
                capture_output=True, timeout=8,
            )
            ok = proc.returncode == 0
        except (OSError, subprocess.SubprocessError):
            ok = False
        _NVENC_PROBED[ffmpeg] = ok
        return ok


def video_encoder_args(*, crf: int = 20, cq: int = 22, prefer_nvenc: bool = True,
                       preset_cpu: str = "veryfast") -> tuple[list[str], bool]:
    """返回 (视频编码参数列表, 是否持有 NVENC 槽位)。调用方若持槽位须在结束时释放。"""
    if prefer_nvenc and nvenc_available() and NVENC_SLOTS.acquire(blocking=False):
        return ["-c:v", "h264_nvenc", "-preset", "p1", "-rc", "vbr", "-cq", str(cq)], True
    return ["-c:v", "libx264", "-threads:v", "0", "-preset", preset_cpu, "-crf", str(crf)], False


def release_nvenc_slot(acquired: bool) -> None:
    if acquired:
        NVENC_SLOTS.release()


class MjpegValidator:
    """流式校验拼接的 MJPEG 帧序列（无需落盘和 ffprobe 预扫）。"""

    _SOF_MARKERS = frozenset({0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF})

    def __init__(self, expected_width: int = 1080, expected_height: int = 1920) -> None:
        self.expected_width = expected_width
        self.expected_height = expected_height
        self.count = 0
        self._buf = bytearray()
        self._in_frame = False
        self._in_scan = False
        self._frame_dims: tuple[int, int] | None = None

    def feed(self, chunk: bytes) -> None:
        if not chunk:
            return
        self._buf.extend(chunk)
        buf = self._buf
        pos = 0
        n = len(buf)
        while pos < n:
            if not self._in_frame:
                if n - pos < 2:
                    break
                if buf[pos] != 0xFF or buf[pos + 1] != 0xD8:
                    raise MediaError("短片画面不完整，请重新导出")
                self._in_frame = True
                self._in_scan = False
                self._frame_dims = None
                pos += 2
                continue

            if self._in_scan:
                # 合法 JPEG 熵编码段内不会出现 0xFF 0xD9（填充为 0xFF 0x00，复位为 0xFF 0xD0-0xD7）
                idx = buf.find(b"\xff\xd9", pos)
                if idx < 0:
                    pos = max(pos, n - 1) if buf[-1] == 0xFF else n
                    break
                if self._frame_dims != (self.expected_width, self.expected_height):
                    raise MediaError(f"短片画面尺寸应为 {self.expected_width} × {self.expected_height}")
                self.count += 1
                self._in_frame = False
                self._in_scan = False
                pos = idx + 2
                continue

            # 解析段标记头
            if buf[pos] != 0xFF:
                raise MediaError("短片画面数据损坏，请重新导出")
            while pos + 1 < n and buf[pos + 1] == 0xFF:
                pos += 1
            if pos + 1 >= n:
                break
            marker = buf[pos + 1]
            if marker == 0xD9:
                if self._frame_dims != (self.expected_width, self.expected_height):
                    raise MediaError(f"短片画面尺寸应为 {self.expected_width} × {self.expected_height}")
                self.count += 1
                self._in_frame = False
                pos += 2
                continue
            if marker == 0x01 or 0xD0 <= marker <= 0xD7:
                pos += 2
                continue
            if n - pos < 4:
                break
            seg_len = (buf[pos + 2] << 8) | buf[pos + 3]
            if seg_len < 2:
                raise MediaError("短片画面数据损坏，请重新导出")
            if n - pos < 2 + seg_len:
                break
            if marker in self._SOF_MARKERS and seg_len >= 7:
                height, width = struct.unpack_from(">HH", buf, pos + 5)
                self._frame_dims = (width, height)
            pos += 2 + seg_len
            if marker == 0xDA:
                self._in_scan = True

        if pos > 0:
            del self._buf[:pos]

    def finish(self, expected_frames: int = 360) -> None:
        if self._in_frame or self._buf:
            raise MediaError("短片画面不完整，请重新导出")
        if self.count != expected_frames:
            raise MediaError(f"短片画面必须完整包含 {expected_frames} 帧，请重新导出")


def ensure_tools() -> None:
    if not config.FFMPEG:
        raise MediaError("未找到 ffmpeg，请安装后重试（或设置 YANHU_FFMPEG 指向可执行文件）")


def run(args: list[str], timeout: int = 300, *, cwd: Path | None = None) -> subprocess.CompletedProcess[bytes]:
    ensure_tools()
    tool_name = Path(args[0]).name if args else "media"
    try:
        return subprocess.run(args, capture_output=True, check=True, timeout=timeout, cwd=cwd)
    except FileNotFoundError as exc:
        raise MediaError(f"缺少命令行工具：{tool_name}") from exc
    except subprocess.TimeoutExpired as exc:
        raise MediaError(f"媒体处理超时：{tool_name}") from exc
    except subprocess.CalledProcessError as exc:
        raw = (exc.stderr or b"").decode("utf-8", "replace").strip()
        detail = re.sub(r"[A-Za-z]:\\[^\s\"']+|/(?:[^\s/\"']+/)*[^\s/\"']+", "<file>", raw)[-300:]
        raise MediaError(f"媒体处理失败：{detail}") from exc


def check_studio_frames(source: Path, offset: int) -> None:
    if not config.FFPROBE:
        raise MediaError("未找到 ffprobe，无法核对短片帧数")
    result = run([config.FFPROBE, "-v", "error", "-f", "mjpeg", "-skip_initial_bytes", str(offset),
                  "-count_packets", "-show_entries", "stream=nb_read_packets,width,height", "-of", "json", str(source)])
    streams = json.loads(result.stdout).get("streams", [])
    if len(streams) != 1 or streams[0].get("nb_read_packets") != "360":
        raise MediaError("短片画面必须完整包含 360 帧，请重新导出")
    if (streams[0].get("width"), streams[0].get("height")) != (1080, 1920):
        raise MediaError("短片画面尺寸应为 1080 × 1920")


def _iter_mp4_boxes(data: bytes, start: int, end: int):
    pos = start
    while pos + 8 <= end:
        size, kind = struct.unpack_from(">I4s", data, pos)
        hdr = 8
        if size == 1 and pos + 16 <= end:
            size = struct.unpack_from(">Q", data, pos + 8)[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr or pos + size > end:
            break
        yield kind, pos + hdr, pos + size
        pos += size


def _parse_mp4_studio_info(path: Path) -> dict[str, dict] | None:
    """快速解析 +faststart MP4 的 moov 原子（<0.5ms），避免为刚写出的成片额外拉起 ffprobe。"""
    try:
        file_size = path.stat().st_size
        with path.open("rb") as f:
            head = f.read(min(file_size, 512 * 1024))
    except OSError:
        return None
    moov_range = None
    for kind, s, e in _iter_mp4_boxes(head, 0, len(head)):
        if kind == b"moov":
            moov_range = (s, e)
            break
    if moov_range is None:
        return None

    movie_scale = 0
    for kind, ms, me in _iter_mp4_boxes(head, moov_range[0], moov_range[1]):
        if kind == b"mvhd" and me - ms >= 20:
            ver = head[ms]
            movie_scale = struct.unpack_from(">I", head, ms + (20 if ver == 1 else 12))[0]
            break

    streams: dict[str, dict] = {}
    for kind, ts, te in _iter_mp4_boxes(head, moov_range[0], moov_range[1]):
        if kind != b"trak":
            continue
        codec_type = None
        tk_duration = None
        md_duration = None
        nb_frames = None
        width = height = 0
        for tk_kind, ks, ke in _iter_mp4_boxes(head, ts, te):
            if tk_kind == b"tkhd" and ke - ks >= 84:
                ver = head[ks]
                if movie_scale > 0:
                    if ver == 1 and ke - ks >= 36:
                        tk_duration = struct.unpack_from(">Q", head, ks + 28)[0] / movie_scale
                    elif ver == 0 and ke - ks >= 24:
                        tk_duration = struct.unpack_from(">I", head, ks + 20)[0] / movie_scale
                off = ks + (88 if ver == 1 else 76)
                if off + 8 <= ke:
                    w_fixed, h_fixed = struct.unpack_from(">II", head, off)
                    width, height = w_fixed >> 16, h_fixed >> 16
            elif tk_kind == b"mdia":
                for md_kind, ms, me in _iter_mp4_boxes(head, ks, ke):
                    if md_kind == b"mdhd" and me - ms >= 20:
                        ver = head[ms]
                        if ver == 1 and me - ms >= 32:
                            scale, dur = struct.unpack_from(">IQ", head, ms + 20)
                        else:
                            scale, dur = struct.unpack_from(">II", head, ms + 12)
                        if scale > 0:
                            md_duration = dur / scale
                    elif md_kind == b"hdlr" and me - ms >= 12:
                        htype = head[ms + 8:ms + 12]
                        if htype == b"vide":
                            codec_type = "video"
                        elif htype == b"soun":
                            codec_type = "audio"
                    elif md_kind == b"minf":
                        for mi_kind, mis, mie in _iter_mp4_boxes(head, ms, me):
                            if mi_kind == b"stbl":
                                for sb_kind, sbs, sbe in _iter_mp4_boxes(head, mis, mie):
                                    if sb_kind == b"stsz" and sbe - sbs >= 12:
                                        nb_frames = struct.unpack_from(">I", head, sbs + 8)[0]
        duration = tk_duration if tk_duration is not None else md_duration
        if codec_type and duration is not None and nb_frames is not None:
            streams[codec_type] = {
                "duration": duration,
                "nb_frames": nb_frames,
                "width": width,
                "height": height,
            }
    return streams if ("video" in streams and "audio" in streams) else None


def check_studio_output(path: Path, size: tuple[int, int] = (1080, 1920)) -> None:
    """核对短片成片：尺寸、360 帧与 15 秒音画时长缺一不可。"""
    fast = _parse_mp4_studio_info(path)
    if fast is not None:
        v = fast["video"]
        a = fast["audio"]
        if ((v["width"], v["height"]) == size
                and v["nb_frames"] == 360
                and abs(v["duration"] - 15.0) < 0.025
                and abs(a["duration"] - 15.0) < 0.025):
            return
        raise MediaError("短片音画不完整，请重新导出")
    if not config.FFPROBE:
        raise MediaError("未找到 ffprobe，无法核对短片音画")
    result = run([config.FFPROBE, "-v", "error", "-show_entries", "stream=codec_type,nb_frames,duration,width,height",
                  "-of", "json", str(path)])
    try:
        streams = {s["codec_type"]: s for s in json.loads(result.stdout).get("streams", []) if isinstance(s, dict) and "codec_type" in s}
        video = streams["video"]
        dims_ok = (int(video.get("width") or 0), int(video.get("height") or 0)) == size
        complete = dims_ok and int(video["nb_frames"]) == 360 and all(
            abs(float(streams[kind]["duration"]) - 15) < .025 for kind in ("video", "audio")
        )
    except (KeyError, TypeError, ValueError, json.JSONDecodeError):
        complete = False
    if not complete:
        raise MediaError("短片音画不完整，请重新导出")


def probe(path: Path) -> dict:
    """返回时长、分辨率、帧率、是否含音轨。"""
    if not config.FFPROBE:
        raise MediaError("未找到 ffprobe")
    try:
        result = subprocess.run(
            [
                config.FFPROBE, "-v", "error", "-print_format", "json",
                "-show_format", "-show_streams", str(path),
            ],
            capture_output=True, check=True, timeout=120,
        )
    except FileNotFoundError as exc:
        raise MediaError("未找到 ffprobe") from exc
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise MediaError("无法读取视频信息，文件可能损坏或格式不受支持") from exc

    data = json.loads(result.stdout.decode("utf-8", "replace") or "{}")
    streams = data.get("streams", [])
    video = next((item for item in streams if item.get("codec_type") == "video"), {})
    audio = next((item for item in streams if item.get("codec_type") == "audio"), None)

    fps = 25.0
    for key in ("avg_frame_rate", "r_frame_rate"):
        raw = video.get(key, "")
        if "/" in raw:
            num, _, den = raw.partition("/")
            try:
                num_f, den_f = float(num), float(den)
                if num_f > 0 and den_f > 0:
                    fps = num_f / den_f
                    break
            except ValueError:
                continue

    try:
        duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0

    sar_raw = str(video.get("sample_aspect_ratio") or "1:1").strip()
    sar_ratio = 1.0
    if ":" in sar_raw:
        snum, _, sden = sar_raw.partition(":")
        try:
            sn, sd = float(snum), float(sden)
            if sn > 0 and sd > 0:
                sar_ratio = sn / sd
        except ValueError:
            sar_ratio = 1.0

    return {
        "duration": round(max(0.0, duration), 3),
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "fps": round(fps, 2),
        "sar": sar_raw if abs(sar_ratio - 1.0) > 0.01 else "1:1",
        "sarRatio": round(sar_ratio, 6),
        "hasAudio": audio is not None,
        "videoCodec": video.get("codec_name", ""),
        "audioCodec": (audio or {}).get("codec_name", ""),
    }


def duration_of(path: Path) -> float:
    info = probe(path)
    if not info["duration"]:
        raise MediaError("无法读取视频时长")
    return info["duration"]


def extract_frames(video: Path, directory: Path, duration: float, count: int = 0) -> list[tuple[float, Path]]:
    count = count or min(8, max(4, round(duration / 4) or 4))
    times = [duration * (index + 0.5) / count for index in range(count)]

    def _grab(item: tuple[int, float]) -> tuple[float, Path] | None:
        index, moment = item
        target = directory / f"frame-{index:02d}.jpg"
        try:
            run([
                config.FFMPEG, "-y", "-loglevel", "error", "-ss", f"{moment:.3f}", "-i", str(video),
                "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", str(target),
            ], timeout=120)
        except MediaError:
            return None
        if target.exists() and target.stat().st_size:
            return (moment, target)
        return None

    workers = min(len(times), max(1, os.cpu_count() or 4), 8)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(_grab, enumerate(times)))
    return [item for item in results if item is not None]


def extract_audio(video: Path, directory: Path) -> Path | None:
    target = directory / "audio.mp3"
    try:
        run([
            config.FFMPEG, "-y", "-loglevel", "error", "-i", str(video), "-vn",
            "-ac", "1", "-ar", "16000", "-b:a", "48k", str(target),
        ], timeout=300)
    except MediaError:
        return None
    return target if target.exists() and target.stat().st_size > 200 else None
