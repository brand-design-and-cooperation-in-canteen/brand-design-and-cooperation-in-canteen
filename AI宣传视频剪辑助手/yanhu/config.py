"""盐火 AI 视频工作台 · 配置与运行时探测。

全部依赖 Python 标准库；ffmpeg 通过环境变量或常见安装位置自动发现。
"""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlsplit

from . import runtime

ROOT = Path(__file__).resolve().parent.parent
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
CACHE_CLEANUP_INTERVAL_SECONDS = 60 * 60


FOCUSEE_ROOT = None
FOCUSEE_FFMPEG = None
FOCUSEE_MODELS = None


def load_settings(path):
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        key, sep, value = line.strip().partition("=")
        key = key.strip()
        if sep and key in {"AI_API_KEY", "AI_BASE_URL", "OPENAI_API_KEY", "OPENAI_BASE_URL", "YANHU_TEXT_MODEL",
                           "YANHU_TRANSCRIBE_MODEL", "YANHU_VISION_MODEL", "YANHU_AI_MOCK",
                           "YANHU_FFMPEG", "YANHU_FFPROBE", "YANHU_WHISPER",
                           "YANHU_MODEL_DIR", "YANHU_FOCUSEE_DIR", "YANHU_FONT", "YANHU_PORT", "YANHU_KOKORO_DIR",
                           "YANHU_QWEN_DIR", "YANHU_QWEN_PYTHON", "YANHU_SPEECH_MODEL", "YANHU_SPEECH_VOICE"}:
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
                value = value[1:-1]
            if value:
                os.environ.setdefault(key, value)


def normalize_base(value):
    value = value.strip().rstrip("/") or "https://api.openai.com/v1"
    for suffix in ("/chat/completions", "/audio/transcriptions", "/responses", "/messages"):
        if value.endswith(suffix):
            return value[:-len(suffix)]
    return value if urlsplit(value).path else value + "/v1"


load_settings(ROOT / ".env.local")
load_settings(ROOT / ".env")

FOCUSEE_ROOT, FOCUSEE_FFMPEG, FOCUSEE_MODELS = runtime.focusee_paths(ROOT)

VISION_MODEL = os.getenv("YANHU_VISION_MODEL", "gpt-4.1-mini")
TRANSCRIBE_MODEL = os.getenv("YANHU_TRANSCRIBE_MODEL", "whisper-1")
TEXT_MODEL = os.getenv("YANHU_TEXT_MODEL", "gpt-4.1-mini")

API_KEY = (os.getenv("AI_API_KEY") or os.getenv("OPENAI_API_KEY", "")).strip()
API_BASE_VALUE = os.getenv("AI_BASE_URL") or os.getenv("OPENAI_BASE_URL", "")
API_BASE = normalize_base(API_BASE_VALUE)
endpoint_path = urlsplit(API_BASE_VALUE.strip()).path.rstrip("/")
API_ROUTE = next((suffix for suffix in ("/responses", "/messages")
                  if endpoint_path.endswith(suffix)), "/chat/completions")
MOCK = os.getenv("YANHU_AI_MOCK", "").lower() in {"1", "true", "yes"}

DEFAULT_PORT = int(os.getenv("YANHU_PORT", "4173"))

FFMPEG = runtime.find_binary("ffmpeg", TOOLS, FOCUSEE_FFMPEG)
FFPROBE = runtime.find_binary("ffprobe", TOOLS, FOCUSEE_FFMPEG)
if not FFPROBE and FFMPEG:
    sibling = Path(FFMPEG).with_name(Path(FFMPEG).name.replace("ffmpeg", "ffprobe"))
    FFPROBE = str(sibling) if sibling.exists() else ""


def find_font() -> str:
    return runtime.find_font()


def llm_state() -> dict:
    """当前大模型可用性：mock > 真实密钥 > 本地规则引擎。"""
    if MOCK:
        return {"engine": "mock", "configured": True, "reason": "YANHU_AI_MOCK=1，语义结果为模拟数据"}
    if API_KEY:
        return {"engine": "openai", "configured": True, "reason": f"已连接 {API_BASE}"}
    return {"engine": "local", "configured": False, "reason": "未配置 AI_API_KEY，使用本地内容引擎"}
