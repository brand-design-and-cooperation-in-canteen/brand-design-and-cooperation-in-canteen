"""运行环境探测：媒体工具、外部离线资源与中文字体。"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path

FONT_CANDIDATES = [
    r"C:/Windows/Fonts/msyh.ttc", r"C:/Windows/Fonts/msyhbd.ttc",
    r"C:/Windows/Fonts/simhei.ttf", r"C:/Windows/Fonts/simsun.ttc",
    r"/System/Library/Fonts/PingFang.ttc",
    r"/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
]


def kokoro_model(tools: Path) -> Path | None:
    if importlib.util.find_spec("sherpa_onnx") is None:
        return None
    custom = os.getenv("YANHU_KOKORO_DIR", "").strip()
    roots = [Path(custom)] if custom else [tools / "kokoro-multi-lang-v1_1", tools / "kokoro-int8-multi-lang-v1_1"]
    for root in roots:
        if all((root / name).is_file() for name in ("tokens.txt", "voices.bin", "lexicon-zh.txt")):
            for name in ("model.onnx", "model.int8.onnx"):
                if (root / name).is_file():
                    return root / name
    return None


def qwen_custom_voice(tools: Path) -> tuple[Path, Path, bool] | None:
    custom = os.getenv("YANHU_QWEN_DIR", "").strip()
    root = Path(custom) if custom else tools / "qwen-custom"
    interpreter = os.getenv("YANHU_QWEN_PYTHON", "").strip()
    python = Path(interpreter or sys.executable)
    if not python.is_file() or (not interpreter and not importlib.util.find_spec("qwen_tts")):
        return None
    if not (root / "tokenizer_config.json").is_file():
        return None
    if not all((p / "model.safetensors").is_file() or (p / "model.safetensors.index.json").is_file()
               for p in (root, root / "speech_tokenizer")):
        return None
    try:
        info = json.loads((root / "config.json").read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return None
    if isinstance(info, dict) and info.get("tts_model_type") == "custom_voice":
        return root, python, info.get("tts_model_size") == "1b7"
    return None


def find_focusee_root(root: Path) -> Path | None:
    """寻找用户已有的 FocuSee 离线目录，不复制或修改其中的文件。"""
    override = os.getenv("YANHU_FOCUSEE_DIR", "").strip()
    candidates = [Path(override)] if override else []
    candidates.extend([root / "FocuSee_Offline_MiaoMiao",
                       root.parent / "FocuSee_Offline_MiaoMiao",
                       root.parent.parent / "FocuSee_Offline_MiaoMiao"])
    for candidate in candidates:
        ffmpeg_dir = candidate / "app" / "FFmpeg"
        model_dir = candidate / "app" / "config-data" / "iMobie" / "FocuSee" / "SubtitleModel"
        if ffmpeg_dir.is_dir() and model_dir.is_dir():
            return candidate.resolve()
    return None


def focusee_paths(root: Path) -> tuple[Path | None, Path | None, Path | None]:
    detected = find_focusee_root(root)
    if not detected:
        return None, None, None
    return detected, detected / "app" / "FFmpeg", (
        detected / "app" / "config-data" / "iMobie" / "FocuSee" / "SubtitleModel"
    )


def binary_candidates(name: str, tools: Path, external_ffmpeg: Path | None = None) -> list[str]:
    exe = f"{name}.exe" if sys.platform.startswith("win") else name
    return [os.getenv(f"YANHU_{name.upper()}", ""), str(tools / "ffmpeg" / "bin" / exe),
            str(tools / exe), shutil.which(name) or "",
            str(external_ffmpeg / exe) if external_ffmpeg else "",
            r"C:/ffmpeg/bin/" + exe, r"C:/ProgramData/chocolatey/bin/" + exe,
            f"/usr/bin/{name}", f"/usr/local/bin/{name}"]


def find_binary(name: str, tools: Path, external_ffmpeg: Path | None = None) -> str:
    for candidate in binary_candidates(name, tools, external_ffmpeg):
        if candidate and Path(candidate).is_file():
            return str(Path(candidate))
    return ""


def find_font() -> str:
    override = os.getenv("YANHU_FONT", "")
    if override and Path(override).is_file():
        return override
    for candidate in FONT_CANDIDATES:
        if Path(candidate).is_file():
            return candidate
    for base in (Path(r"C:/Windows/Fonts"), Path("/usr/share/fonts")):
        if not base.exists():
            continue
        for pattern in ("msyh*", "*CJK*", "*.ttf", "*.ttc"):
            hits = base.rglob(pattern) if base.parent.name == "share" else base.glob(pattern)
            for hit in hits:
                if hit.is_file():
                    return str(hit)
    return ""
