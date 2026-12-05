"""盐火 AI 视频工作台本地服务。

同源提供 H5 和语义分析 API。密钥只从环境变量读取，永不返回浏览器。
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
from urllib.parse import unquote
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


ROOT = Path(__file__).resolve().parent
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
VISION_MODEL = os.getenv("YANHU_VISION_MODEL", "gpt-4.1-mini")
TRANSCRIBE_MODEL = os.getenv("YANHU_TRANSCRIBE_MODEL", "whisper-1")
MOCK_MODE = os.getenv("YANHU_AI_MOCK", "").lower() in {"1", "true", "yes"}

app = FastAPI(title="盐火 AI 视频工作台", version="0.3.0")


def run_process(args: list[str], timeout: int = 180) -> subprocess.CompletedProcess[bytes]:
    try:
        return subprocess.run(args, capture_output=True, check=True, timeout=timeout)
    except FileNotFoundError as exc:
        raise HTTPException(503, f"缺少命令行工具：{args[0]}") from exc
    except subprocess.CalledProcessError as exc:
        detail = exc.stderr.decode("utf-8", "replace")[-1200:]
        raise HTTPException(422, f"媒体处理失败：{detail}") from exc


def probe_duration(video: Path) -> float:
    result = run_process([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(video),
    ])
    try:
        return max(0.0, float(result.stdout.decode().strip()))
    except ValueError as exc:
        raise HTTPException(422, "无法读取视频时长") from exc


def extract_frames(video: Path, directory: Path, duration: float) -> list[tuple[float, Path]]:
    count = min(8, max(4, round(duration / 4)))
    times = [duration * (index + 0.5) / count for index in range(count)]
    frames: list[tuple[float, Path]] = []
    for index, time in enumerate(times):
        target = directory / f"frame-{index:02d}.jpg"
        run_process([
            "ffmpeg", "-y", "-ss", f"{time:.3f}", "-i", str(video),
            "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", str(target),
            "-loglevel", "error",
        ])
        if target.exists() and target.stat().st_size:
            frames.append((time, target))
    return frames


def extract_audio(video: Path, directory: Path) -> Path | None:
    target = directory / "audio.mp3"
    try:
        run_process([
            "ffmpeg", "-y", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000",
            "-b:a", "48k", str(target), "-loglevel", "error",
        ])
    except HTTPException:
        return None
    return target if target.exists() and target.stat().st_size > 200 else None


def parse_json_text(text: str) -> dict[str, Any]:
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.I | re.S)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, flags=re.S)
        if not match:
            raise HTTPException(502, "视觉模型没有返回可解析的 JSON")
        return json.loads(match.group(0))


def transcribe_audio(client: Any, audio: Path | None) -> dict[str, Any]:
    if audio is None:
        return {"text": "", "segments": [], "language": "unknown"}
    with audio.open("rb") as stream:
        result = client.audio.transcriptions.create(
            model=TRANSCRIBE_MODEL,
            file=stream,
            response_format="verbose_json",
            timestamp_granularities=["segment"],
        )
    raw = result.model_dump() if hasattr(result, "model_dump") else dict(result)
    return {
        "text": raw.get("text", ""),
        "language": raw.get("language", "unknown"),
        "segments": [
            {"start": item.get("start", 0), "end": item.get("end", 0), "text": item.get("text", "").strip()}
            for item in raw.get("segments", [])
        ],
    }


def analyze_frames(client: Any, frames: list[tuple[float, Path]], context: str) -> dict[str, Any]:
    content: list[dict[str, Any]] = [{
        "type": "input_text",
        "text": (
            "你是餐饮短视频素材分析师。识别下列按时间采样的视频帧。"
            "只输出 JSON，不要 Markdown。结构必须是："
            '{"summary":"内容概述","category":"菜品|烹饪|人物|门店|顾客|其他",'
            '"tags":["标签"],"people":false,"food":false,"cooking":false,'
            '"moments":[{"time":1.2,"label":"颠锅动作","importance":0.9}],'
            '"warnings":["风险"],"story_roles":["开场钩子|过程|人物温度|成品|收尾"]}。'
            "moments 最多 6 项，time 必须来自提供的采样时间。"
            f"项目背景：{context or '餐饮品牌宣传视频'}"
        ),
    }]
    for time, frame in frames:
        encoded = base64.b64encode(frame.read_bytes()).decode("ascii")
        content.append({"type": "input_text", "text": f"采样时间 {time:.2f} 秒"})
        content.append({"type": "input_image", "image_url": f"data:image/jpeg;base64,{encoded}", "detail": "low"})
    response = client.responses.create(model=VISION_MODEL, input=[{"role": "user", "content": content}])
    return parse_json_text(response.output_text)


def mock_analysis(filename: str, duration: float) -> dict[str, Any]:
    return {
        "summary": f"{filename} 的餐饮宣传素材，包含菜品和制作过程镜头",
        "category": "烹饪",
        "tags": ["菜品", "后厨", "烹饪动作", "烟火气"],
        "people": True,
        "food": True,
        "cooking": True,
        "moments": [
            {"time": round(duration * 0.25, 2), "label": "食材或准备过程", "importance": 0.72},
            {"time": round(duration * 0.55, 2), "label": "烹饪动作高点", "importance": 0.93},
            {"time": round(duration * 0.82, 2), "label": "成品展示", "importance": 0.84},
        ],
        "warnings": [],
        "story_roles": ["过程", "人物温度", "成品"],
    }


@app.get("/api/status")
def status() -> dict[str, Any]:
    configured = bool(os.getenv("OPENAI_API_KEY"))
    return {
        "ok": True,
        "aiConfigured": configured or MOCK_MODE,
        "mockMode": MOCK_MODE,
        "visionModel": VISION_MODEL,
        "transcribeModel": TRANSCRIBE_MODEL,
        "ffmpeg": bool(shutil.which("ffmpeg")),
    }


@app.post("/api/analyze")
async def analyze(request: Request) -> dict[str, Any]:
    filename = unquote(request.headers.get("x-filename", "upload.mp4"))
    safe_suffix = Path(filename).suffix.lower() if Path(filename).suffix else ".mp4"
    context = unquote(request.headers.get("x-project-context", ""))[:1000]
    data = await request.body()
    if not data:
        raise HTTPException(400, "上传内容为空")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "单个素材不能超过 500MB")
    if not MOCK_MODE and not os.getenv("OPENAI_API_KEY"):
        raise HTTPException(503, "尚未配置 OPENAI_API_KEY")

    with tempfile.TemporaryDirectory(prefix="yanhu-ai-") as tmp:
        directory = Path(tmp)
        video = directory / f"source{safe_suffix}"
        video.write_bytes(data)
        duration = probe_duration(video)
        frames = extract_frames(video, directory, duration)
        if not frames:
            raise HTTPException(422, "没有抽取到可识别的视频帧")

        if MOCK_MODE:
            semantic = mock_analysis(filename, duration)
            transcript = {
                "text": "一道菜的好味道，从每天认真选择食材开始。",
                "language": "zh",
                "segments": [{"start": 0, "end": min(duration, 4), "text": "一道菜的好味道，从每天认真选择食材开始。"}],
            }
        else:
            from openai import OpenAI

            client = OpenAI()
            semantic = analyze_frames(client, frames, context)
            transcript = transcribe_audio(client, extract_audio(video, directory))

    return {
        "ok": True,
        "filename": filename,
        "duration": duration,
        "semantic": semantic,
        "transcript": transcript,
        "engine": "mock" if MOCK_MODE else "openai",
        "models": {"vision": VISION_MODEL, "transcription": TRANSCRIBE_MODEL},
    }


@app.get("/")
def index() -> FileResponse:
    return FileResponse(ROOT / "index.html")


app.mount("/", StaticFiles(directory=ROOT, html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("YANHU_PORT", "4173")))
