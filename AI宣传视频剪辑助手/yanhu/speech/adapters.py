"""标准 whisper.cpp 与 FocuSee Fs_whisper 的命令和结果适配。"""

from __future__ import annotations

import json
from pathlib import Path

from .. import media


def is_focusee_engine(executable: str) -> bool:
    return Path(executable).name.lower() == "fs_whisper.exe"


def command(executable: str, model: Path, wav: Path, output: Path, threads: int,
            *, use_gpu: bool = False) -> list[str]:
    args = [executable, "-m", str(model), "-l", "zh", "-f", str(wav),
            "-ojf" if is_focusee_engine(executable) else "-oj", "-of", str(output),
            "-ml", "48"]
    if not use_gpu:
        args.append("-ng")
    args.extend(["-t", str(threads)])
    return args


def load_segments(path: Path, duration: float) -> list[dict]:
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise media.MediaError("离线字幕引擎未生成可读取的结果文件") from exc
    result = None
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            result = json.loads(raw.decode(encoding))
            break
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
    if not isinstance(result, dict) or not isinstance(result.get("transcription"), list):
        raise media.MediaError("离线字幕引擎没有返回可解析的分段结果")
    segments = []
    for item in result["transcription"]:
        offsets = item.get("offsets") or {}
        start = max(0, float(offsets.get("from") or 0) / 1000)
        raw_end = float(offsets.get("to") or 0) / 1000
        end = min(duration, raw_end) if duration > 0 else raw_end
        text = str(item.get("text") or "").strip()
        if text and end > start and text != "[BLANK_AUDIO]":
            segments.append({"start": start, "end": end, "text": text})
    return segments
