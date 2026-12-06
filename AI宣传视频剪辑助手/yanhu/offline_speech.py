"""Local Chinese speech recognition with whisper.cpp and multilingual GGML weights."""

import json
import os
import shutil
import tempfile
import threading
from pathlib import Path

from . import config, media


MODELS = {"Nano": "base", "Basic": "small", "Pro": "medium"}
INFERENCE_SLOT = threading.BoundedSemaphore(1)


def executable():
    bundled = config.TOOLS / "whisper" / "Release" / "whisper-cli.exe"
    return str(bundled) if bundled.is_file() else shutil.which("whisper-cli")


def model_file(name):
    return config.TOOLS / "models" / (name + ".bin")


def available_models():
    if not (executable() and config.FFMPEG and config.FFPROBE):
        return []
    return [name for name in MODELS if model_file(name).is_file()]


def transcribe(data, name):
    with tempfile.TemporaryDirectory(prefix="yanhu-speech-upload-") as tmp:
        source = Path(tmp) / "source"
        source.write_bytes(data)
        return transcribe_file(source, name)


def transcribe_file(source, name):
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
            out = work / "result"
            media.run([executable(), "-m", str(model_file(name).relative_to(config.ROOT)),
                       "-l", "zh", "-f", str(wav), "-oj", "-of", str(out),
                       "-ml", "48", "-ng", "-t", str(min(os.cpu_count() or 4, 8))],
                      timeout=1800, cwd=config.ROOT)
            result = json.loads(out.with_suffix(".json").read_text(encoding="utf-8-sig"))
            segments = []
            for item in result["transcription"]:
                offsets = item["offsets"]
                start = max(0, offsets["from"] / 1000)
                end = min(info["duration"], offsets["to"] / 1000)
                text = item["text"].strip()
                if text and end > start and text != "[BLANK_AUDIO]":
                    segments.append({"start": start, "end": end, "text": text})
            return {"ok": True, "language": "zh", "model": name, "segments": segments}
    finally:
        INFERENCE_SLOT.release()
