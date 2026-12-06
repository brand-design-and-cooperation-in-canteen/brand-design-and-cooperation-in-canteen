"""成片渲染：把浏览器时间线导出为真正的 MP4（对应「技术可行性」评分项）。

流程：
1. 前端按需把时间线用到的原始素材上传到本地会话目录（不上传云端）；
2. 服务端用 ffmpeg 逐段裁切、统一画幅、拼接，再烧入字幕与品牌角标；
3. 渲染在后台线程执行，前端轮询进度，完成后可直接下载。

关键取舍：所有滤镜走 filter_complex，避免二次编码损失；字幕用 drawtext + 独立文本文件，
避免中文与特殊字符在过滤器语法里被转义破坏。
"""

from __future__ import annotations

import math
import re
import tempfile
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from . import config, media

RATIOS = {
    "9:16": (1080, 1920),
    "16:9": (1920, 1080),
    "1:1": (1080, 1080),
    "4:5": (1080, 1350),
}

MAX_TOTAL_SECONDS = 180.0
JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()


def _safe(name: str, limit: int = 60) -> str:
    cleaned = re.sub(r"[^\w\u4e00-\u9fff.\-]+", "_", name or "")
    return (cleaned.strip("._") or "clip")[:limit]


def session_dir(session: str) -> Path:
    safe = _safe(session, 40)
    directory = config.SESSIONS / safe
    (directory / "media").mkdir(parents=True, exist_ok=True)
    return directory


def save_upload(session: str, asset_id: str, filename: str, data: Path | bytes) -> dict:
    """保存前端上传的素材，返回探测信息。"""
    size = len(data) if isinstance(data, bytes) else data.stat().st_size
    if not size:
        raise media.MediaError("上传内容为空")
    if size > config.MAX_UPLOAD_BYTES:
        raise media.MediaError(f"单个素材不能超过 {config.MAX_UPLOAD_BYTES // (1024 * 1024)}MB")

    directory = session_dir(session)
    suffix = Path(filename).suffix.lower() or ".mp4"
    if suffix not in {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".mp3", ".wav", ".aac", ".m4a", ".ogg", ".flac"}:
        suffix = ".mp4"
    target = directory / "media" / f"{_safe(asset_id, 40)}{suffix}"
    staging = directory / uuid.uuid4().hex
    try:
        if isinstance(data, bytes):
            staging.write_bytes(data)
        else:
            data.replace(staging)
        info = media.probe(staging)
        staging.replace(target)
        directory.touch()
    finally:
        staging.unlink(missing_ok=True)
    return {
        "assetId": asset_id,
        "path": target.name,
        "bytes": size,
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"],
        "hasAudio": info["hasAudio"],
        "fps": info["fps"],
    }


def save_upload_stream(session, asset_id, filename, stream, length):
    if not 0 < length <= config.MAX_UPLOAD_BYTES:
        raise media.MediaError("素材为空或超过大小限制")
    with tempfile.TemporaryDirectory(dir=config.WORK) as tmp:
        path = Path(tmp) / "upload"
        with path.open("wb") as out:
            while length:
                chunk = stream.read(min(256 * 1024, length))
                if not chunk:
                    raise media.MediaError("上传中断，请重新选择素材")
                out.write(chunk)
                length -= len(chunk)
        return save_upload(session, asset_id, filename, path)


def _font_for_job(job_dir: Path) -> str:
    """把字体复制进任务目录，过滤器里只用相对文件名，规避 Windows 路径转义。"""
    font = config.find_font()
    if not font:
        return ""
    target = job_dir / ("font" + (Path(font).suffix or ".ttf"))
    if not target.exists():
        shutil.copyfile(font, target)
    return target.name


def _wrap(text: str, width: int = 13) -> str:
    text = (text or "").strip()
    if len(text) <= width:
        return text
    lines = [text[index:index + width] for index in range(0, len(text), width)]
    return "\n".join(lines[:3])


def _drawtext_escape(value: str) -> str:
    return value.replace("\\", r"\\").replace(":", r"\:").replace("'", r"\'").replace("%", r"\%")


def annotation_filters(marks, width, height, start, duration):
    result = []
    for mark in marks:
        values = [float(mark[key]) for key in ("x", "y", "w", "h", "start", "end")]
        if not all(math.isfinite(v) for v in values):
            raise media.MediaError("画面标注参数无效")
        x, y, w, h, first, last = values
        begin = max(0, first - start)
        end = min(duration, last - start)
        if begin >= end:
            continue
        x0 = max(0, math.floor(x * width))
        y0 = max(0, math.floor(y * height))
        x1 = min(width, math.ceil((x+w) * width))
        y1 = min(height, math.ceil((y+h) * height))
        if x1 <= x0 or y1 <= y0:
            raise media.MediaError("画面标注区域无效")
        kind = mark["kind"]
        if kind == "spot":
            boxes = [(0,0,width,y0), (0,y1,width,height-y1),
                     (0,y0,x0,y1-y0), (x1,y0,width-x1,y1-y0)]
            color, thickness = "black@0.60", "fill"
        elif kind in ("mask", "outline"):
            boxes = [(x0,y0,x1-x0,y1-y0)]
            color = "black" if kind == "mask" else "0xffce46"
            thickness = "fill" if kind == "mask" else max(1, round(min(width,height)*.008))
        else:
            raise media.MediaError("画面标注类型无效")
        for left, top, w, h in boxes:
            if w > 0 and h > 0:
                result.append(f",drawbox=x={left}:y={top}:w={w}:h={h}:color={color}:"
                              f"t={thickness}:enable='gte(t,{begin:.6f})*lt(t,{end:.6f})'")
    return "".join(result)


def build_command(payload: dict, job_dir: Path) -> tuple[list[str], float]:
    clips = payload.get("clips") or []
    if not clips:
        raise media.MediaError("时间线为空，无法渲染")

    width, height = RATIOS.get(payload.get("ratio") or "9:16", RATIOS["9:16"])
    session = session_dir(payload.get("session") or "")
    session.touch()
    inputs: list[str] = []
    filters: list[str] = []
    concat_parts: list[str] = []
    total = 0.0

    for index, clip in enumerate(clips[:32]):
        name = _safe(clip.get("asset") or "", 40)
        candidates = list((session / "media").glob(f"{name}.*"))
        if not candidates:
            raise media.MediaError(f"素材缺失：{clip.get('asset')}，请重新导入后再渲染")
        source = candidates[0]
        info = media.probe(source)

        start = max(0.0, float(clip.get("start") or 0))
        end = float(clip.get("end") or 0)
        if end <= start:
            raise media.MediaError(f"片段时长不合法：{clip.get('asset')}")
        duration = min(end - start, max(0.1, info["duration"] - start))
        if duration <= 0.05:
            continue

        inputs.extend(["-i", str(source)])
        focus = {"left": 0, "right": 1}.get(clip.get("focus"), 0.5)
        vertical = {"top": 0, "bottom": 1}.get(clip.get("vertical"), .5)
        frame = clip.get("frame")
        if frame in ("fill", "push", "pulse"):
            framing = (f"scale={width}:{height}:force_original_aspect_ratio=increase,"
                       f"crop={width}:{height}:(iw-ow)*{focus}:(ih-oh)*{vertical}")
        else:
            framing = (f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
                       f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black")
        effects = ""
        if frame in ("push", "pulse"):
            progress = f"min(on/{max(1, round(min(duration, 1) * 30))},1)"
            if frame == "pulse":
                ramp = max(1, min(18, duration * 15))
                progress = f"clip(min(on,{duration * 30}-on)/{ramp},0,1)"
            gain = max(1, min(2, float(clip.get("zoomFactor", 1.5)))) - 1
            zoom = f"1+{gain}*{progress}*{progress}*(3-2*{progress})"
            effects += (f",zoompan=z='{zoom}':x='(iw-iw/zoom)*{focus}':"
                        f"y='(ih-ih/zoom)*{vertical}':d=1:s={width}x{height}:fps=30")
        if clip.get("transition") == "fade":
            fade = min(0.3, duration / 2)
            effects += f",fade=in:st=0:d={fade:.4f},fade=out:st={duration-fade:.4f}:d={fade:.4f}"
        effects += annotation_filters(clip.get("marks") or [], width, height, start, duration)
        volume = min(100, max(0, float(clip.get("volume", 100)))) / 100
        filters.append(
            f"[{index}:v]trim=start={start:.3f}:end={start + duration:.3f},"
            f"setpts=PTS-STARTPTS,{framing},setsar=1,fps=30{effects},format=yuv420p[v{index}]"
        )
        if info["hasAudio"]:
            filters.append(
                f"[{index}:a]atrim=start={start:.3f}:end={start + duration:.3f},"
                f"asetpts=PTS-STARTPTS,aresample=48000,volume={volume},"
                f"aformat=sample_fmts=fltp:channel_layouts=stereo[a{index}]"
            )
        else:
            filters.append(
                f"anullsrc=channel_layout=stereo:sample_rate=48000,"
                f"atrim=0:{duration:.3f},asetpts=PTS-STARTPTS[a{index}]"
            )
        concat_parts.append(f"[v{index}][a{index}]")
        total += duration

    if not concat_parts:
        raise media.MediaError("没有可渲染的有效片段")
    if total > MAX_TOTAL_SECONDS:
        raise media.MediaError(f"成片时长 {total:.0f} 秒超过 {MAX_TOTAL_SECONDS:.0f} 秒上限，请先精简时间线")

    filters.append(f"{''.join(concat_parts)}concat=n={len(concat_parts)}:v=1:a=1[vcat][acat]")
    audio_label = "acat"
    if payload.get("cleanSpeech") is True:
        filters.append("[acat]highpass=f=65,afftdn=nr=6,dynaudnorm=f=150:g=7[clean]")
        audio_label = "clean"

    music = payload.get("music")
    if music:
        music_id = _safe(music.get("asset"), 40)
        source = next((session / "media").glob(f"{music_id}.*"), None)
        if source is None:
            raise media.MediaError("配乐素材缺失，请重新导入")
        info = media.probe(source)
        length = min(total, info["duration"])
        if not info["hasAudio"] or length <= 0:
            raise media.MediaError("配乐没有可用音轨")
        audio_index = len(inputs) // 2
        inputs.extend(["-i", str(source)])
        gain = min(100, max(0, float(music.get("gain", 25)))) / 100
        chain = f"[{audio_index}:a]atrim=duration={length:.4f},asetpts=PTS-STARTPTS,aresample=48000,volume={gain}"
        if music.get("fade"):
            fade = min(.6, length / 2)
            chain += f",afade=in:d={fade:.4f},afade=out:st={length-fade:.4f}:d={fade:.4f}"
        filters.append(chain + "[music]")
        filters.append(f"[{audio_label}][music]amix=inputs=2:duration=first:normalize=0[mixed]")
        audio_label = "mixed"

    font = _font_for_job(job_dir)
    label = "vcat"
    if font:
        font_size = max(26, round(height / 32))
        border = max(2, round(font_size / 18))
        margin = round(height * 0.09)
        subtitles = payload.get("subtitles") or []
        for index, item in enumerate(subtitles):
            text = _wrap(item.get("text") or "")
            start = float(item.get("start") or 0)
            end = float(item.get("end") or 0)
            if not text or end <= start:
                continue
            text_file = job_dir / f"sub_{index}.txt"
            if not text_file.exists():
                text_file.write_text(text, encoding="utf-8")
            filters.append(
                f"[{label}]drawtext=expansion=none:fontfile={font}:textfile={text_file.name}:"
                f"fontsize={font_size}:fontcolor=white:borderw={border}:"
                f"bordercolor=black@0.85:box=1:boxcolor=black@0.25:boxborderw={round(font_size / 3)}:"
                f"line_spacing={round(font_size / 5)}:x=(w-text_w)/2:y=h-text_h-{margin}:"
                f"enable='between(t,{start:.2f},{end:.2f})'[v{label}{index}]"
            )
            label = f"v{label}{index}"

        watermark = _drawtext_escape((payload.get("watermark") or payload.get("brand") or "").strip()[:16])
        if watermark:
            filters.append(
                f"[{label}]drawtext=fontfile={font}:text='{watermark}':"
                f"fontsize={round(font_size * 0.62)}:fontcolor=white@0.72:"
                f"borderw=2:bordercolor=black@0.45:x={round(width * 0.045)}:y={round(height * 0.045)}"
                f"[vfinal]"
            )
            label = "vfinal"

    command = [
        config.FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        *inputs,
        "-filter_complex", ";".join(filters),
        "-map", f"[{label}]", "-map", f"[{audio_label}]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-r", "30",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
        "-movflags", "+faststart",
        "-progress", "pipe:1", "-nostats",
        str(job_dir / "output.mp4"),
    ]
    return command, total


def _run_job(job_id: str, payload: dict) -> None:
    job = JOBS.get(job_id)
    if not job:
        return
    job_dir = Path(job["dir"])
    try:
        command, total = build_command(payload, job_dir)
        job.update(status="running", message="正在渲染", total=round(total, 2))
        process = subprocess.Popen(
            command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=str(job_dir),
        )
        last_error = b""
        assert process.stdout is not None
        for raw in process.stdout:
            line = raw.decode("utf-8", "replace").strip()
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                try:
                    seconds = int(line.split("=", 1)[1]) / 1_000_000
                except ValueError:
                    continue
                if total:
                    job["progress"] = max(1, min(99, round(seconds / total * 100)))
            elif line.startswith("progress=") and line.endswith("end"):
                job["progress"] = 99
        stderr = (process.stderr.read() or b"") if process.stderr else b""
        code = process.wait()
        last_error = stderr
        output = job_dir / "output.mp4"
        if code != 0 or not output.exists() or output.stat().st_size < 2048:
            raise media.MediaError(
                "渲染失败：" + (last_error.decode("utf-8", "replace").strip()[-500:] or f"ffmpeg 退出码 {code}")
            )
        job.update(
            status="done", progress=100, message="渲染完成",
            bytes=output.stat().st_size, file=str(output),
            finishedAt=time.strftime("%Y-%m-%d %H:%M:%S"),
        )
    except Exception as exc:  # noqa: BLE001 - 统一转成前端可读的错误
        job.update(status="error", message=str(exc)[:400], progress=0)


def start(payload: dict) -> dict:
    job_id = uuid.uuid4().hex[:12]
    job_dir = config.RENDERS / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    job = {
        "id": job_id,
        "session": _safe(payload.get("session") or "", 40),
        "status": "queued",
        "progress": 0,
        "message": "排队中",
        "dir": str(job_dir),
        "createdAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "title": _safe(payload.get("title") or "成片", 40),
    }
    with JOBS_LOCK:
        JOBS[job_id] = job
    thread = threading.Thread(target=_run_job, args=(job_id, payload), daemon=True)
    thread.start()
    return public(job)


def public(job: dict) -> dict:
    return {
        "id": job["id"],
        "status": job["status"],
        "progress": job.get("progress", 0),
        "message": job.get("message", ""),
        "bytes": job.get("bytes", 0),
        "duration": job.get("total", 0),
        "createdAt": job.get("createdAt", ""),
        "downloadUrl": f"/api/render/{job['id']}/file" if job["status"] == "done" else "",
        "title": job.get("title", "成片"),
    }


def get(job_id: str) -> dict | None:
    job = JOBS.get(job_id)
    return public(job) if job else None


def output_path(job_id: str) -> Path | None:
    job = JOBS.get(job_id)
    if not job or job.get("status") != "done":
        return None
    path = Path(job.get("file") or "")
    return path if path.exists() else None


def cleanup(max_age_hours: float = config.CACHE_MAX_AGE_HOURS) -> int:
    """清理过期的渲染产物，避免本地磁盘无限增长。"""
    removed = 0
    deadline = time.time() - max_age_hours * 3600
    for cache in (config.RENDERS, config.SESSIONS):
        for directory in cache.iterdir():
            try:
                if directory.is_symlink() or not directory.is_dir():
                    continue
                media_dir = directory / "media"
                latest = max(directory.stat().st_mtime,
                             media_dir.stat().st_mtime if media_dir.exists() else 0)
                if latest < deadline:
                    with JOBS_LOCK:
                        if any(job["status"] in ("queued", "running") and directory.name ==
                               (key if cache == config.RENDERS else job.get("session"))
                               for key, job in JOBS.items()):
                            continue
                        if directory.stat().st_mtime >= deadline:
                            continue
                        shutil.rmtree(directory)
                        if cache == config.RENDERS:
                            JOBS.pop(directory.name, None)
                    removed += 1
            except OSError:
                continue
    with JOBS_LOCK:
        missing = [key for key, job in JOBS.items() if job["status"] in ("done", "error")
                   and not Path(job["dir"]).exists()]
        for key in missing:
            JOBS.pop(key, None)
    return removed


def cleanup_all(max_age_hours=None):
    return cleanup(config.CACHE_MAX_AGE_HOURS if max_age_hours is None else max_age_hours)

def cleanup_loop(stop_event):
    while not stop_event.wait(config.CACHE_CLEANUP_INTERVAL_SECONDS):
        cleanup()
