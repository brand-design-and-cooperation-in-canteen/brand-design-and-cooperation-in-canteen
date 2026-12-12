"""Optional local Kokoro narration for the five-shot studio."""

import importlib.util
import io
import os
import sys
import threading
import wave
from array import array
from pathlib import Path

from . import config, media

_root = Path(os.getenv("YANHU_KOKORO_DIR") or config.TOOLS / "kokoro-int8-multi-lang-v1_1")
_engine = None
_slot = threading.Lock()
_rate = 24000


def available() -> bool:
    return importlib.util.find_spec("sherpa_onnx") is not None and all(
        (_root / name).is_file() for name in ("model.int8.onnx", "tokens.txt", "voices.bin", "lexicon-zh.txt")
    )


def _load():
    import sherpa_onnx as speech

    model = speech.OfflineTtsKokoroModelConfig(
        model=str(_root / "model.int8.onnx"), voices=str(_root / "voices.bin"),
        tokens=str(_root / "tokens.txt"), lexicon=str(_root / "lexicon-zh.txt"), lang="zh",
    )
    return speech.OfflineTts(speech.OfflineTtsConfig(
        model=speech.OfflineTtsModelConfig(kokoro=model, num_threads=3)))


def synthesize(payload: dict) -> bytes:
    global _engine
    lines, speaker = payload.get("lines"), payload.get("speaker")
    if not isinstance(lines, list) or len(lines) != 5 or any(
        not isinstance(line, str) or len(line) > 32 for line in lines
    ) or not any(line.strip() for line in lines):
        raise media.MediaError("请填写五镜旁白，每镜最多 32 字，允许留空")
    if type(speaker) is not int or speaker not in (3, 16, 58, 68):
        raise media.MediaError("请选择可用音色")
    if not available():
        raise media.MediaError("当前环境缺少 sherpa-onnx 或中文配音模型")
    if not _slot.acquire(blocking=False):
        raise media.MediaError("正在处理另一条旁白，请稍后重试")
    try:
        if _engine is None:
            _engine = _load()
        boundaries = [0, 2.5, 5.5, 8.5, 12, 15] if payload.get("preset") == "gather" else [0, 3, 6.5, 9.5, 12, 15]
        pcm = bytearray(15 * _rate * 2)
        for i, text in enumerate(lines):
            if not text.strip():
                continue
            limit = boundaries[i + 1] - boundaries[i] - .2
            audio = _engine.generate(text.strip(), sid=speaker, speed=1.0)
            if audio.sample_rate != _rate or not len(audio.samples):
                raise media.MediaError(f"第 {i+1} 镜生成失败，请检查文字")
            if len(audio.samples) > _rate * limit:
                audio = _engine.generate(text.strip(), sid=speaker, speed=1.08)
            if not len(audio.samples) or len(audio.samples) > _rate * limit:
                raise media.MediaError(f"第 {i+1} 镜读不完，请缩短这句或留空")
            start = round((boundaries[i] + .12) * _rate) * 2
            samples = array("h", (round(max(-1, min(1, x)) * 30000) for x in audio.samples))
            if sys.byteorder != "little":
                samples.byteswap()
            data = samples.tobytes()
            pcm[start:start + len(data)] = data
        result = io.BytesIO()
        with wave.open(result, "wb") as output:
            output.setparams((1, 2, _rate, 0, "NONE", "NONE"))
            output.writeframes(pcm)
        return result.getvalue()
    finally:
        _slot.release()
