"""媒体处理：ffprobe 探测、抽帧、抽音轨。全部通过命令行调用 ffmpeg。"""

from __future__ import annotations

import json
import re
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


def check_studio_output(path: Path) -> None:
    if not config.FFPROBE:
        raise MediaError("未找到 ffprobe，无法核对短片音画")
    result = run([config.FFPROBE, "-v", "error", "-show_entries", "stream=codec_type,nb_frames,duration",
                  "-of", "json", str(path)])
    try:
        streams = {s["codec_type"]: s for s in json.loads(result.stdout).get("streams", []) if isinstance(s, dict) and "codec_type" in s}
        complete = int(streams["video"]["nb_frames"]) == 360 and all(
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
