"""盐火 AI 视频工作台 · 配置与运行时探测。

全部依赖 Python 标准库；ffmpeg 通过环境变量或常见安装位置自动发现。
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
API_ONLY = (ROOT / "API-EDITION.txt").is_file()
WEB = ROOT / "web"
DATA = ROOT / "data"
WORK = ROOT / ".work"
SESSIONS = WORK / "sessions"
RENDERS = WORK / "renders"
TOOLS = ROOT / ".tools"

for _directory in (WORK, SESSIONS, RENDERS):
    _directory.mkdir(parents=True, exist_ok=True)

MAX_UPLOAD_BYTES = 200 * 1024 * 1024
MAX_JSON_BYTES = 2 * 1024 * 1024
CACHE_MAX_AGE_HOURS = 12.0
CACHE_CLEANUP_INTERVAL_SECONDS = 3600


AI_ALIASES = {
    "AI_API_KEY": "OPENAI_API_KEY", "AI_BASE_URL": "OPENAI_BASE_URL",
    "AI_TEXT_MODEL": "YANHU_TEXT_MODEL", "AI_VISION_MODEL": "YANHU_VISION_MODEL",
    "AI_TRANSCRIBE_MODEL": "YANHU_TRANSCRIBE_MODEL",
}

for current, legacy in AI_ALIASES.items():
    if os.getenv(legacy) and not os.getenv(current):
        os.environ[current] = os.environ[legacy]


def setting(name, default=""):
    return os.getenv(name) or os.getenv(AI_ALIASES[name]) or default


def load_settings(path):
    if not path.is_file():
        return
    values = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        key, sep, value = line.strip().partition("=")
        key = key.strip()
        if sep and key in set(AI_ALIASES) | {"OPENAI_API_KEY", "OPENAI_BASE_URL", "YANHU_TEXT_MODEL",
                           "YANHU_TRANSCRIBE_MODEL", "YANHU_VISION_MODEL", "YANHU_AI_MOCK",
                           "AI_TRANSCRIBE_URL", "AI_TRANSCRIBE_KEY", "YANHU_FFMPEG", "YANHU_FFPROBE", "YANHU_FONT", "YANHU_PORT"}:
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
                value = value[1:-1]
            if value:
                values[key] = value
    for current, legacy in AI_ALIASES.items():
        if current not in values and legacy in values:
            values[current] = values[legacy]
    for key, value in values.items():
        os.environ.setdefault(key, value)


def normalize_base(value):
    value = value.strip().rstrip("/") or "https://api.openai.com/v1"
    for suffix in ("/chat/completions", "/audio/transcriptions", "/responses", "/messages"):
        if value.endswith(suffix):
            return value[:-len(suffix)]
    return value if urlsplit(value).path else value + "/v1"


load_settings(ROOT / ".env.local")
load_settings(ROOT / ".env")

VISION_MODEL = setting("AI_VISION_MODEL", "gpt-4.1-mini")
TRANSCRIBE_MODEL = setting("AI_TRANSCRIBE_MODEL", "whisper-1")
TEXT_MODEL = setting("AI_TEXT_MODEL", "gpt-4.1-mini")

API_KEY = setting("AI_API_KEY", "").strip()
API_BASE = normalize_base(setting("AI_BASE_URL", ""))
endpoint_path = urlsplit(setting("AI_BASE_URL", "").strip()).path.rstrip("/")
API_ROUTE = next((suffix for suffix in ("/responses", "/messages")
                  if endpoint_path.rstrip("/").endswith(suffix)), "/chat/completions")
MOCK = not API_ONLY and os.getenv("YANHU_AI_MOCK", "").lower() in {"1", "true", "yes"}

# A dedicated transcription service can use a different account from chat.
TRANSCRIBE_URL = os.getenv("AI_TRANSCRIBE_URL", "").strip().rstrip("/")
if TRANSCRIBE_URL:
    if not TRANSCRIBE_URL.endswith("/audio/transcriptions"):
        TRANSCRIBE_URL = normalize_base(TRANSCRIBE_URL) + "/audio/transcriptions"
elif API_ROUTE == "/chat/completions":
    TRANSCRIBE_URL = API_BASE + "/audio/transcriptions"
TRANSCRIBE_KEY = os.getenv("AI_TRANSCRIBE_KEY", "").strip()
if not TRANSCRIBE_KEY and urlsplit(TRANSCRIBE_URL)[:2] == urlsplit(API_BASE)[:2]:
    TRANSCRIBE_KEY = API_KEY


DEFAULT_PORT = int(os.getenv("YANHU_PORT", "4173"))

# 中文渲染字体候选：先找系统字体，避免 libass/fontconfig 找不到字型。
FONT_CANDIDATES = [
    r"C:/Windows/Fonts/msyh.ttc",
    r"C:/Windows/Fonts/msyhbd.ttc",
    r"C:/Windows/Fonts/simhei.ttf",
    r"C:/Windows/Fonts/simsun.ttc",
    r"/System/Library/Fonts/PingFang.ttc",
    r"/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
]


def _candidates(name: str) -> list[str]:
    exe = f"{name}.exe" if sys.platform.startswith("win") else name
    return [
        os.getenv(f"YANHU_{name.upper()}", ""),
        str(TOOLS / "ffmpeg" / "bin" / exe),
        str(TOOLS / exe),
        shutil.which(name) or "",
        r"C:/ffmpeg/bin/" + exe,
        r"C:/ProgramData/chocolatey/bin/" + exe,
        f"/usr/bin/{name}",
        f"/usr/local/bin/{name}",
    ]


def find_binary(name: str) -> str:
    for candidate in _candidates(name):
        if candidate and Path(candidate).exists():
            return str(Path(candidate))
    return ""


FFMPEG = find_binary("ffmpeg")
FFPROBE = find_binary("ffprobe")
if not FFPROBE and FFMPEG:
    sibling = Path(FFMPEG).with_name(Path(FFMPEG).name.replace("ffmpeg", "ffprobe"))
    FFPROBE = str(sibling) if sibling.exists() else ""


def find_font() -> str:
    override = os.getenv("YANHU_FONT", "")
    if override and Path(override).exists():
        return override
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            return candidate
    for base in (Path(r"C:/Windows/Fonts"), Path("/usr/share/fonts")):
        if base.exists():
            for pattern in ("msyh*", "*CJK*", "*.ttf", "*.ttc"):
                for hit in base.rglob(pattern) if base.name == "fonts" and base.parent.name != "share" else base.glob(pattern):
                    return str(hit)
    return ""


def llm_state() -> dict:
    """当前大模型可用性：mock > 真实密钥 > 本地规则引擎。"""
    if MOCK:
        return {"engine": "mock", "configured": True, "reason": "YANHU_AI_MOCK=1，语义结果为模拟数据"}
    if API_KEY:
        return {"engine": "remote", "configured": True, "reason": f"已连接 {API_BASE}"}
    if API_ONLY:
        return {"engine": "remote", "configured": False, "reason": "等待配置 AI_API_KEY"}
    return {"engine": "local", "configured": False, "reason": "未配置 AI_API_KEY，使用本地内容引擎"}
