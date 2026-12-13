"""离线字幕服务：发现引擎/模型、串行推理并返回统一分段。"""

from __future__ import annotations

import os
import shutil
import tempfile
import threading
import wave
from pathlib import Path

from .. import config, media
from . import adapters

MODELS = {"Nano": "base", "Basic": "small", "Pro": "medium"}
INFERENCE_SLOT = threading.BoundedSemaphore(1)
_GPU_FALLBACK: set[str] = set()
_GPU_LOCK = threading.Lock()


def executable() -> str:
    custom = os.getenv("YANHU_WHISPER", "").strip()
    candidates = ([Path(custom)] if custom else []) + [
                  config.TOOLS / "whisper" / "Release" / "whisper-cli.exe",
                  config.TOOLS / "whisper-cli.exe"]
    for installed in (shutil.which("whisper-cli"), shutil.which("Fs_whisper")):
        if installed:
            candidates.append(Path(installed))
    if config.FOCUSEE_FFMPEG:
        candidates.append(config.FOCUSEE_FFMPEG / "Fs_whisper.exe")
    return str(next((path for path in candidates if str(path) and path.is_file()), ""))


def model_file(name: str) -> Path:
    custom = os.getenv("YANHU_MODEL_DIR", "").strip()
    directories = [Path(custom)] if custom else []
    directories.append(config.TOOLS / "models")
    if config.FOCUSEE_MODELS:
        directories.append(config.FOCUSEE_MODELS)
    filename = name + ".bin"
    return next((directory / filename for directory in directories
                 if (directory / filename).is_file()), directories[0] / filename)


def source_label() -> str:
    engine = Path(executable()) if executable() else None
    if config.FOCUSEE_FFMPEG and engine and engine.parent == config.FOCUSEE_FFMPEG:
        return "FocuSee 本地组件"
    if engine and config.TOOLS in engine.parents:
        return "项目本地组件"
    return "系统组件" if engine else "未配置"


def available_models() -> list[str]:
    if not (executable() and config.FFMPEG and config.FFPROBE):
        return []
    return [name for name in MODELS if model_file(name).is_file()]


def transcribe(data: bytes, name: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="yanhu-speech-upload-") as tmp:
        source = Path(tmp) / "source"
        source.write_bytes(data)
        return transcribe_file(source, name)


def transcribe_file(source, name: str) -> dict:
    if name not in available_models():
        raise media.MediaError("所选离线模型或运行组件不可用")
    source = Path(source)
    if not source.is_file() or source.stat().st_size <= 0:
        raise media.MediaError("请先选择视频文件")
    if not INFERENCE_SLOT.acquire(blocking=False):
        raise media.MediaError("本机正在识别另一段原声，请稍后重试")
    try:
        with tempfile.TemporaryDirectory(prefix="yanhu-speech-") as tmp:
            work = Path(tmp)
            info = media.probe(source)
            if not info["hasAudio"]:
                raise media.MediaError("素材没有音轨")
            wav = work / "speech.wav"
            media.run([config.FFMPEG, "-v", "error", "-i", str(source), "-vn",
                       "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav)])
            duration = info["duration"]
            if duration <= 0 and wav.is_file():
                try:
                    with wave.open(str(wav), "rb") as w:
                        if w.getframerate() > 0:
                            duration = w.getnframes() / w.getframerate()
                except (OSError, wave.Error):
                    duration = 0.0
            output = work / "result"
            engine = str(Path(executable()).resolve())
            model = model_file(name).resolve()
            cwd = Path(engine).parent
            # Windows builds using narrow argv can lose CJK directory names.
            if os.name == "nt" and not str(model).isascii():
                cwd, model = model.parent, Path(model.name)
            threads = max(4, (os.cpu_count() or 4) // 2)
            with _GPU_LOCK:
                try_gpu = engine not in _GPU_FALLBACK
            if try_gpu:
                try:
                    media.run(adapters.command(engine, model, wav, output, threads, use_gpu=True),
                              timeout=1800, cwd=cwd)
                except media.MediaError:
                    with _GPU_LOCK:
                        _GPU_FALLBACK.add(engine)
                    media.run(adapters.command(engine, model, wav, output, threads, use_gpu=False),
                              timeout=1800, cwd=cwd)
            else:
                media.run(adapters.command(engine, model, wav, output, threads, use_gpu=False),
                          timeout=1800, cwd=cwd)
            segments = adapters.load_segments(output.with_suffix(".json"), duration)
            return {"ok": True, "language": "zh", "model": name,
                    "engine": source_label(), "segments": segments}
    finally:
        INFERENCE_SLOT.release()
