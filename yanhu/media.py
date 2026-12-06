"""媒体处理：ffprobe 探测、抽帧、抽音轨。全部通过命令行调用 ffmpeg。"""

from __future__ import annotations

from contextlib import contextmanager
import tempfile
import json
import subprocess
from pathlib import Path

from . import config


class MediaError(RuntimeError):
    pass


def ensure_tools() -> None:
    if not config.FFMPEG:
        raise MediaError("未找到 ffmpeg，请安装后重试（或设置 YANHU_FFMPEG 指向可执行文件）")


def run(args: list[str], timeout: int = 300, *, cwd: Path | None = None) -> subprocess.CompletedProcess[bytes]:
    ensure_tools()
    try:
        return subprocess.run(args, capture_output=True, check=True, timeout=timeout, cwd=cwd)
    except FileNotFoundError as exc:
        raise MediaError(f"缺少命令行工具：{args[0]}") from exc
    except subprocess.TimeoutExpired as exc:
        raise MediaError(f"媒体处理超时：{args[0]}") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or b"").decode("utf-8", "replace").strip()[-800:]
        raise MediaError(f"媒体处理失败：{detail}") from exc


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
                if float(den):
                    fps = float(num) / float(den)
                    break
            except ValueError:
                continue

    try:
        duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0

    return {
        "duration": round(max(0.0, duration), 3),
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "fps": round(fps, 2),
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
    frames: list[tuple[float, Path]] = []
    for index, moment in enumerate(times):
        target = directory / f"frame-{index:02d}.jpg"
        try:
            run([
                config.FFMPEG, "-y", "-loglevel", "error", "-ss", f"{moment:.3f}", "-i", str(video),
                "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", str(target),
            ], timeout=120)
        except MediaError:
            continue
        if target.exists() and target.stat().st_size:
            frames.append((moment, target))
    return frames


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


def waveform(source: Path) -> list[float]:
    """从单声道 PCM 分块读取并计算最多 240 个峰值。"""
    import array
    import math

    info = probe(source)
    if not info["hasAudio"]:
        return []
    target = source.parent / "envelope.raw"
    run([config.FFMPEG, "-v", "error", "-i", str(source), "-map", "0:a:0",
         "-ac", "1", "-ar", "8000", "-f", "s16le", str(target)])
    samples = target.stat().st_size // 2
    width = max(1, math.ceil(samples / 240))
    peaks = []
    with target.open("rb") as stream:
        remaining = samples
        while remaining:
            count = min(width, remaining)
            todo = count
            peak = 0
            while todo:
                block = array.array("h")
                take = min(todo, 8192)
                block.frombytes(stream.read(take * 2))
                peak = max(peak, abs(min(block)), max(block))
                todo -= take
            peaks.append(round(peak / 32768, 4))
            remaining -= count
    return peaks


def finish_recording(source: Path, mime: str, headers) -> Path:
    """Split synchronized screen/camera recordings and compose the selected layout."""
    size = source.stat().st_size
    try:
        screen_size = int(headers.get("X-Screen-Bytes", size))
    except ValueError:
        raise MediaError("录屏长度无效")
    matte = headers.get("X-Capture-Matte", "none")
    corner = headers.get("X-Capture-Corner", "off")
    colors = {"dark": "0x28292c", "warm": "0xeadbc8"}
    if matte not in {"none", *colors} or corner not in {"off", "left", "right"}:
        raise MediaError("录屏版式无效")
    if not 0 < screen_size <= size or (corner == "off") != (screen_size == size):
        raise MediaError("录屏或摄像头数据不完整")
    camera = source.parent / "camera"
    if corner != "off":
        import shutil
        with source.open("rb+") as stream:
            stream.seek(screen_size)
            with camera.open("wb") as output:
                shutil.copyfileobj(stream, output, 256 * 1024)
            stream.truncate(screen_size)
    args = [config.FFMPEG, "-v", "error", "-i", str(source)]
    if corner == "off" and matte == "none":
        target = source.with_name("take.mp4" if mime == "video/mp4" else "take.webm")
        run([*args, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", str(target)])
        return target
    info = probe(source)
    width, height = info["width"], info["height"]
    border = max(2, round(min(width, height) * .035 / 2) * 2) if matte in colors else 0
    filters = [f"[0:v]setpts=PTS-STARTPTS,pad=ceil(iw/2)*2+{2*border}:"
               f"ceil(ih/2)*2+{2*border}:{border}:{border}:{colors.get(matte, 'black')}[screen]"]
    label = "screen"
    if camera.exists():
        args.extend(["-i", str(camera)])
        fraction = {"small": .16, "medium": .25, "large": .34}.get(headers.get("X-Capture-Size"), .25)
        side = max(2, round(min(width, height) * fraction / 2) * 2)
        alpha = ""
        if headers.get("X-Capture-Shape") == "circle":
            alpha = (",format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':"
                     "a='if(lte(hypot(X-(W-1)/2,Y-(H-1)/2),W/2),255,0)'")
        margin = border + max(2, round(min(width, height) * .025))
        x = str(margin) if corner == "left" else f"W-w-{margin}"
        filters += [
            f"[1:v]setpts=PTS-STARTPTS,crop='min(iw,ih)':'min(iw,ih)',scale={side}:{side},setsar=1{alpha}[face]",
            f"[screen][face]overlay=x={x}:y=H-h-{margin}:eof_action=pass[layout]",
        ]
        label = "layout"
    target = source.with_name("take.mp4")
    run([*args, "-filter_complex", ";".join(filters), "-map", f"[{label}]", "-map", "0:a:0?",
         "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-movflags", "+faststart", str(target)], timeout=1800)
    return target


@contextmanager
def uploaded_source(value):
    """Accept legacy in-memory uploads and the current on-disk representation."""
    if isinstance(value, (bytes, bytearray, memoryview)):
        if not 0 < len(value) <= config.MAX_UPLOAD_BYTES:
            raise MediaError("素材为空或超过大小限制")
        with tempfile.TemporaryDirectory(dir=config.WORK) as tmp:
            path = Path(tmp) / "upload"
            path.write_bytes(value)
            yield path
    else:
        path = Path(value)
        if not path.is_file() or not 0 < path.stat().st_size <= config.MAX_UPLOAD_BYTES:
            raise MediaError("素材不存在、为空或超过大小限制")
        yield path
