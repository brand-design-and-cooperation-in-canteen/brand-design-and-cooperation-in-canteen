"""成片渲染：把浏览器时间线导出为真正的 MP4（对应「技术可行性」评分项）。

流程：
1. 前端按需把时间线用到的原始素材上传到本地会话目录（不上传云端）；
2. 服务端用 ffmpeg 逐段裁切、统一画幅、拼接，再烧入字幕与品牌角标；
3. 渲染在后台线程执行，前端轮询进度，完成后可直接下载。

关键取舍：所有滤镜走 filter_complex，避免二次编码损失；字幕用 drawtext + 独立文本文件，
避免中文与特殊字符在过滤器语法里被转义破坏。
"""

from __future__ import annotations

import json
import math
import os
import re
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
MAX_RENDER_SECONDS = 900
MAX_CONCURRENT_RENDERS = min(5, max(2, (os.cpu_count() or 4) // 4))
RENDER_SLOTS = threading.BoundedSemaphore(MAX_CONCURRENT_RENDERS)
JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()
JOBS_COND = threading.Condition(JOBS_LOCK)
_INDEX_LOCK = threading.Lock()


def _finite_number(value: Any, default: float = 0.0) -> float:
    try:
        number = float(default if value is None else value)
    except (TypeError, ValueError) as exc:
        raise media.MediaError("时间参数无效") from exc
    if not math.isfinite(number):
        raise media.MediaError("时间参数必须为有限数字")
    return number


def _sanitize_error(text: str) -> str:
    cleaned = re.sub(r"[A-Za-z]:\\[^\s\"']+|/(?:[^\s/\"']+/)*[^\s/\"']+", "<file>", text or "")
    return cleaned.strip()[-300:]


def _safe(name: str, limit: int = 60) -> str:
    cleaned = re.sub(r"[^\w\u4e00-\u9fff.\-]+", "_", name or "")
    return (cleaned.strip("._") or "clip")[:limit]


def session_dir(session: str) -> Path:
    safe = _safe(session, 40)
    directory = config.SESSIONS / safe
    (directory / "media").mkdir(parents=True, exist_ok=True)
    return directory


def _index_path(directory: Path) -> Path:
    return directory / "index.json"


def _read_index(directory: Path) -> dict[str, Any]:
    path = _index_path(directory)
    if not path.is_file():
        return {"hashes": {}, "assets": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("hashes", {})
            data.setdefault("assets", {})
            return data
    except (OSError, ValueError):
        pass
    return {"hashes": {}, "assets": {}}


def _write_index(directory: Path, data: dict[str, Any]) -> None:
    path = _index_path(directory)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def _record_asset(directory: Path, asset_id: str, target: Path, info: dict, content_hash: str = "") -> None:
    try:
        st = target.stat()
    except OSError:
        return
    safe_id = _safe(asset_id, 40)
    clean_hash = (content_hash or "").strip().lower()[:128]
    with _INDEX_LOCK:
        index = _read_index(directory)
        index["assets"][safe_id] = {
            "assetId": asset_id,
            "path": target.name,
            "mtime_ns": st.st_mtime_ns,
            "size": st.st_size,
            "probe": info,
            "hash": clean_hash,
        }
        if clean_hash:
            index["hashes"][clean_hash] = asset_id
        _write_index(directory, index)


def find_by_hash(session: str, content_hash: str) -> str | None:
    """按内容哈希查询当前会话是否已上传同一素材（支撑 HEAD /api/upload 去重）。"""
    clean_hash = (content_hash or "").strip().lower()
    if not session or not clean_hash or len(clean_hash) > 128:
        return None
    directory = config.SESSIONS / _safe(session, 40)
    if not directory.is_dir():
        return None
    with _INDEX_LOCK:
        index = _read_index(directory)
        asset_id = index.get("hashes", {}).get(clean_hash)
        if not asset_id:
            return None
        entry = index.get("assets", {}).get(_safe(asset_id, 40))
    if not entry:
        return None
    media_file = directory / "media" / str(entry.get("path") or "")
    if not media_file.is_file():
        return None
    return str(asset_id)


def _probe_cached(directory: Path, asset_name: str, source: Path) -> dict:
    """优先命中上传时写入 index.json 的探测缓存；无缓存时回退实时 ffprobe。"""
    index_file = _index_path(directory)
    if index_file.is_file():
        try:
            st = source.stat()
            with _INDEX_LOCK:
                entry = _read_index(directory).get("assets", {}).get(asset_name)
            if (isinstance(entry, dict)
                    and entry.get("mtime_ns") == st.st_mtime_ns
                    and entry.get("size") == st.st_size
                    and isinstance(entry.get("probe"), dict)):
                return entry["probe"]
        except OSError:
            pass
    return media.probe(source)


def save_upload(session: str, asset_id: str, filename: str, data: bytes, *, content_hash: str = "") -> dict:
    """保存前端上传的素材，返回探测信息。"""
    if not data:
        raise media.MediaError("上传内容为空")
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise media.MediaError(f"单个素材不能超过 {config.MAX_UPLOAD_BYTES // (1024 * 1024)}MB")

    directory = session_dir(session)
    directory.touch(exist_ok=True)
    suffix = Path(filename).suffix.lower() or ".mp4"
    if suffix not in {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".wav", ".mp3", ".m4a", ".ogg", ".flac",
                      ".jpg", ".jpeg", ".png", ".webp"}:
        suffix = ".mp4"
    target = directory / "media" / f"{_safe(asset_id, 40)}{suffix}"
    target.write_bytes(data)

    info = media.probe(target)
    _record_asset(directory, asset_id, target, info, content_hash)
    return {
        "assetId": asset_id,
        "path": target.name,
        "bytes": len(data),
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"],
        "hasAudio": info["hasAudio"],
        "fps": info["fps"],
    }


def save_upload_stream(session: str, asset_id: str, filename: str, stream, length: int,
                       *, content_hash: str = "") -> dict:
    """流式保存素材，避免大文件整体进入内存。"""
    if length <= 0:
        raise media.MediaError("上传内容为空")
    if length > config.MAX_UPLOAD_BYTES:
        raise media.MediaError(f"单个素材不能超过 {config.MAX_UPLOAD_BYTES // (1024 * 1024)}MB")
    directory = session_dir(session)
    directory.touch(exist_ok=True)
    suffix = Path(filename).suffix.lower() or ".mp4"
    if suffix not in {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".wav", ".mp3", ".m4a", ".ogg", ".flac",
                      ".jpg", ".jpeg", ".png", ".webp"}:
        suffix = ".mp4"
    target = directory / "media" / f"{_safe(asset_id, 40)}{suffix}"
    written = 0
    try:
        with target.open("wb") as output:
            while written < length:
                chunk = stream.read(min(length - written, 1024 * 1024))
                if not chunk:
                    break
                output.write(chunk)
                written += len(chunk)
        if written != length:
            raise media.MediaError("上传中断，请重新选择素材")
        info = media.probe(target)
        _record_asset(directory, asset_id, target, info, content_hash)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return {
        "assetId": asset_id, "path": target.name, "bytes": written,
        "duration": info["duration"], "width": info["width"], "height": info["height"],
        "hasAudio": info["hasAudio"], "fps": info["fps"],
    }


def _font_for_job(job_dir: Path) -> str:
    """把字体硬链接（跨卷回退复制）进任务目录，规避 Windows 路径转义与重复大文件写入。"""
    font = config.find_font()
    if not font:
        return ""
    target = job_dir / ("font" + (Path(font).suffix or ".ttf"))
    if not target.exists():
        try:
            os.link(font, target)
        except OSError:
            shutil.copyfile(font, target)
    return target.name


def _wrap(text: str, width: int = 14) -> str:
    lines = []
    for line in text.strip().splitlines():
        while len(line) > width:
            split = max((i + 1 for i, char in enumerate(line[:width])
                         if char in "，。！？、； " and i >= width // 3), default=width)
            if line[split] in "，。！？、；”：":
                split += 1
            lines.append(line[:split])
            line = line[split:]
        if line:
            lines.append(line)
    return "\n".join(lines[:3])


def _promo_filters(promo, job_dir, font, width, height, total):
    if not isinstance(promo, dict):
        raise media.MediaError("宣传内容格式无效")
    if not font:
        raise media.MediaError("宣传标题需要中文字体，请设置 YANHU_FONT")
    def field(name, limit):
        value = promo.get(name, "")
        if not isinstance(value, str) or len(value) > limit or "\x00" in value:
            raise media.MediaError("宣传文字过长或含无效字符")
        return " ".join(value.split())

    title, action = field("title", 18), field("action", 18)
    hook = field("hook", 24) or title
    detail = field("detail", 26)
    beat = field("beat", 26)
    caption = " · ".join(filter(None, [detail if hook == title else title, field("price", 16)]))
    store = field("store", 26)
    if not (title and action and store):
        raise media.MediaError("请补全宣传菜名、门店和行动提示")
    show_beat = total >= 6 and beat
    span = min(3, total / (3 if show_beat else 2))
    scenes = [("open", hook, caption, 0, span)]
    if show_beat:
        scenes.append(("beat", beat, title, (total - span) / 2, (total + span) / 2))
    scenes.append(("close", action, store, total - span, total))
    layers = []
    top = round(height * .15)
    for tag, headline, subline, start, end in scenes:
        condition = f"gte(t,{start:.6f})*lt(t,{end:.6f})"
        if promo.get("story") is True:
            if tag == "close":
                headline, subline = store, action
            else:
                subline = ""
            layers.append(f"drawbox=x=iw*.08:y={top}:w=75:h=6:color=0xf0c784:t=fill:enable='{condition}'")
            for key, text, baseline, limit, color in [("headline", headline, 108, 82, "0xfffaf0"),
                                                      ("invite", subline, 180, 46, "0xffe3a9")]:
                if not text:
                    continue
                size = int(min(limit, width * .84 / len(text)))
                path = job_dir / f"promo_{tag}_{key}.txt"
                path.write_text(text, encoding="utf-8")
                layers.append(
                    f"drawtext=expansion=none:fontfile={font}:textfile={path.name}:"
                    f"fontsize={size}:fontcolor={color}:x=w*.08:y={top+baseline}-ascent:"
                    f"shadowcolor=black@0.65:shadowx=2:shadowy=3:borderw=2:bordercolor=black@0.5:"
                    f"alpha='min(1,max(0,(t-{start:.4f})*6))':enable='{condition}'"
                )
            continue
        layers.extend([
            f"drawbox=x=0:y={top}:w=iw:h=188:color=0x100c0a@0.78:t=fill:enable='{condition}'",
            f"drawbox=x=iw*.055:y={top+26}:w=7:h=136:color=0xd1ab66:t=fill:enable='{condition}'",
        ])
        for key, text, baseline, max_size, color in [
            ("title", headline, 88, 68, "0xfffaf0"),
            ("detail", subline, 148, 40, "0xffe3a9"),
        ]:
            if not text:
                continue
            size = int(min(max_size, width * .82 / len(text)))
            path = job_dir / f"promo_{tag}_{key}.txt"
            path.write_text(text, encoding="utf-8")
            layers.append(
                f"drawtext=expansion=none:fontfile={font}:textfile={path.name}:"
                f"fontsize={size}:fontcolor={color}:x=w*.085:y={top+baseline}-ascent:"
                f"enable='{condition}'"
            )
    return layers


def _push_in(width: int, height: int, duration: float, focus: float) -> str:
    # Fractional source corners avoid zoompan's integer crop jumps at slow speeds.
    frames = max(1, round(duration * 30) - 1)
    inset = f"(0.026*(1-cos(PI*min(1,on/{frames}))))"
    left, right = f"W*{focus}*{inset}", f"W*(1-{1-focus:.2f}*{inset})"
    top, bottom = f"H*0.5*{inset}", f"H*(1-0.5*{inset})"
    return (f"scale={width}:{height}:force_original_aspect_ratio=increase,"
            f"crop={width}:{height}:(iw-ow)*{focus}:(ih-oh)/2,"
            f"perspective=eval=frame:interpolation=cubic:x0='{left}':y0='{top}':"
            f"x1='{right}':y1='{top}':x2='{left}':y2='{bottom}':x3='{right}':y3='{bottom}'")


def _dialogue_windows(clip, offset, duration):
    windows = clip.get("dialogue", [])
    if not isinstance(windows, list) or len(windows) > 500:
        raise media.MediaError("人声时间标记无效")
    for pair in windows:
        if not isinstance(pair, list) or len(pair) != 2 or not all(
            type(t) in (float, int) and math.isfinite(t) for t in pair
        ):
            raise media.MediaError("人声时间标记格式不正确")
        start, end = max(0, pair[0]), min(duration, pair[1])
        if end > start:
            yield f"between(t,{offset + start:.4f},{offset + end:.4f})"


def _input_seek_args(source: Path, start: float, span: float, *, extra_tail: float = 0.0,
                     audio_only: bool = False) -> list[str]:
    args: list[str] = []
    if start >= 0.5:
        args.extend(["-ss", f"{start - 0.5:.3f}", "-t", f"{span + extra_tail + 1.0:.3f}"])
    else:
        args.extend(["-t", f"{start + span + extra_tail + 0.5:.3f}"])
    if audio_only:
        args.append("-vn")
    args.extend(["-i", str(source)])
    return args


def _audio_signature(payload: dict) -> str:
    clips = payload.get("clips") or []
    clip_sig = [
        (
            _safe(str(c.get("asset") or ""), 40),
            round(_finite_number(c.get("start"), 0.0), 4),
            round(_finite_number(c.get("end"), 0.0), 4),
            bool(c.get("allowTail")),
            bool(c.get("steady")),
            c.get("dialogue"),
        )
        for c in clips if isinstance(c, dict)
    ]
    return json.dumps({
        "session": _safe(str(payload.get("session") or ""), 40),
        "clips": clip_sig,
        "soundBridge": payload.get("soundBridge") is True,
        "cleanSpeech": payload.get("cleanSpeech") is True,
        "music": payload.get("music"),
        "ambience": payload.get("ambience"),
    }, sort_keys=True, ensure_ascii=False)


def build_audio_command(payload: dict, output_m4a: Path) -> tuple[list[str], float]:
    """为多渠道批量渲染预混一次共享音轨（-vn 跳过视频解码，输出 AAC 供各渠道 -c:a copy）。"""
    clips = payload.get("clips") or []
    if not clips or len(clips) > 32:
        raise media.MediaError("时间线片段数量无效")
    session = session_dir(payload.get("session") or "")
    inputs: list[str] = []
    filters: list[str] = []
    concat_parts: list[str] = []
    dialogue: list[str] = []
    tails: list[str] = []
    total = 0.0
    sources: dict[str, tuple[Path, dict]] = {}

    for index, clip in enumerate(clips):
        if not isinstance(clip, dict):
            raise media.MediaError("时间线片段格式无效")
        name = _safe(str(clip.get("asset") or ""), 40)
        if name not in sources:
            source = next((session / "media").glob(f"{name}.*"), None)
            if source is None:
                raise media.MediaError(f"素材缺失：{clip.get('asset')}，请重新导入后再渲染")
            sources[name] = source, _probe_cached(session, name, source)
        source, info = sources[name]
        start = max(0.0, _finite_number(clip.get("start"), 0.0))
        end = _finite_number(clip.get("end"), 0.0)
        if end <= start:
            raise media.MediaError(f"片段时长不合法：{clip.get('asset')}")
        duration = min(end, info["duration"]) - start
        if duration <= 0.05 or start >= info["duration"]:
            raise media.MediaError("片段过短或超出素材时长")
        if len(dialogue) < 400:
            dialogue.extend(list(_dialogue_windows(clip, total, duration))[:400 - len(dialogue)])
        next_clip = clips[index + 1] if index + 1 < len(clips) and isinstance(clips[index + 1], dict) else None
        tail_margin = 0.25 if (payload.get("soundBridge") is True and clip.get("allowTail") is True) else 0.0

        if info["hasAudio"]:
            stream_idx = inputs.count("-i")
            inputs.extend(_input_seek_args(source, start, duration, extra_tail=tail_margin, audio_only=True))
            if (payload.get("soundBridge") is True and next_clip and clip.get("allowTail") is True
                    and not clip.get("steady") and not next_clip.get("steady") and not clip.get("dialogue")):
                tail = min(.18, info["duration"] - end, (float(next_clip["end"]) - float(next_clip["start"])) / 2)
                if tail >= .04:
                    delay = round((total + duration) * 48000)
                    filters.append(f"[{stream_idx}:a]atrim=start={end:.3f}:duration={tail:.4f},asetpts=PTS-STARTPTS,"
                                   f"aresample=48000,aformat=channel_layouts=stereo,afade=t=out:d={tail:.4f},"
                                   f"adelay={delay}S:all=1[tail{index}]")
                    tails.append(f"[tail{index}]")
            filters.append(
                f"[{stream_idx}:a]atrim=start={start:.3f}:end={start + duration:.3f},"
                f"asetpts=PTS-STARTPTS,aresample=48000,"
                f"aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration={duration:.6f}[a{index}]"
            )
        else:
            filters.append(
                f"anullsrc=channel_layout=stereo:sample_rate=48000,"
                f"atrim=0:{duration:.3f},asetpts=PTS-STARTPTS[a{index}]"
            )
        concat_parts.append(f"[a{index}]")
        total += duration

    if not concat_parts or total > MAX_TOTAL_SECONDS:
        raise media.MediaError("音频时长无效或超过上限")
    filters.append(f"{''.join(concat_parts)}concat=n={len(concat_parts)}:v=0:a=1[acat]")
    audio_label = "acat"
    if payload.get("cleanSpeech") is True:
        filters.append(f"[acat]apad=pad_len=2400,highpass=f=65,afftdn=nr=6,atrim=start_sample=1200:"
                       f"end_sample={1200+round(total*48000)},asetpts=PTS-STARTPTS,dynaudnorm=f=150:g=7[clean]")
        audio_label = "clean"

    music = payload.get("music")
    extras = tails
    if music:
        if not isinstance(music, dict):
            raise media.MediaError("配乐参数无效")
        music_id = _safe(str(music.get("asset") or ""), 40)
        track = next((session / "media").glob(f"{music_id}.*"), None)
        if not track or not _probe_cached(session, music_id, track)["hasAudio"]:
            raise media.MediaError("请选择含音轨的配乐文件")
        music_stream = inputs.count("-i")
        inputs.extend(["-stream_loop", "-1", "-i", str(track)])
        gain = max(0, min(100, int(_finite_number(music.get("gain"), 20)))) / 100
        filters.append(f"[{music_stream}:a]aresample=48000,atrim=duration={total:.4f},asetpts=PTS-STARTPTS,"
                       f"aformat=channel_layouts=stereo,volume={gain},afade=t=out:st={max(0,total-1):.4f}:d=1[bed]")
        bed = "bed"
        legacy = all("dialogue" not in clip for clip in clips)
        if music.get("duck") is True and (legacy or dialogue):
            filters.append(f"[{audio_label}]asplit=2[original][detector]")
            if legacy:
                filters.append("[detector]anull[key]")
            else:
                filters.append(f"[detector]volume=0:enable='not({'+'.join(dialogue)})'[key]")
            filters.append("[bed][key]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=450[ducked]")
            audio_label, bed = "original", "ducked"
        extras.append(f"[{bed}]")

    ambience = payload.get("ambience")
    if ambience:
        if not isinstance(ambience, dict):
            raise media.MediaError("环境声参数无效")
        start = ambience.get("start", 0)
        gain = ambience.get("gain", 24)
        if type(start) not in (float, int) or not 0 <= start < total or type(gain) not in (int, float) or not 0 <= gain <= 100:
            raise media.MediaError("请检查环境声入点和音量")
        room_id = _safe(ambience.get("asset"), 40)
        track = next((session / "media").glob(f"{room_id}.*"), None)
        if not track or not _probe_cached(session, room_id, track)["hasAudio"]:
            raise media.MediaError("请选择含音轨的环境声文件")
        ambience_stream = inputs.count("-i")
        inputs.extend(["-stream_loop", "-1", "-i", str(track)])
        span = total - start
        fade = min(span / 3, .4)
        filters.append(f"[{ambience_stream}:a]aresample=48000,atrim=duration={span:.6f},"
                       f"asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,volume={gain/100:.4f},"
                       f"afade=t=in:d={fade:.6f},afade=t=out:st={span-fade:.6f}:d={fade:.6f},"
                       f"adelay={round(start*48000)}S:all=1[room]")
        extras.append("[room]")

    if extras:
        filters.append(f"[{audio_label}]{''.join(extras)}amix=inputs={1+len(extras)}:duration=first:normalize=0,"
                       "alimiter=limit=0.95:level=0:latency=1[mixed]")
        audio_label = "mixed"

    filter_graph = ";".join(filters)
    if len(filter_graph) > 12000:
        filter_file = output_m4a.parent / "audio_filter.txt"
        filter_file.write_text(filter_graph, encoding="utf-8")
        filter_args = ["-filter_complex_script", str(filter_file)]
    else:
        filter_args = ["-filter_complex", filter_graph]

    command = [
        config.FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        "-copyts", "-start_at_zero", *inputs, *filter_args,
        "-map", f"[{audio_label}]",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
        str(output_m4a),
    ]
    return command, total


def build_command(payload: dict, job_dir: Path, *, premixed_audio: Path | None = None,
                  video_encoder: list[str] | None = None) -> tuple[list[str], float]:
    clips = payload.get("clips") or []
    if not clips:
        raise media.MediaError("时间线为空，无法渲染")
    if len(clips) > 32:
        raise media.MediaError("时间线超过 32 段，请先精简")
    motion = payload.get("motionPush") is True

    width, height = RATIOS.get(payload.get("ratio") or "9:16", RATIOS["9:16"])
    session = session_dir(payload.get("session") or "")
    try:
        session.touch()
    except OSError:
        pass
    inputs: list[str] = []
    filters: list[str] = []
    concat_parts: list[str] = []
    dialogue = []
    tails = []
    total = 0.0
    sources: dict[str, tuple[Path, dict]] = {}
    cutaways = []

    for index, clip in enumerate(clips):
        if not isinstance(clip, dict):
            raise media.MediaError("时间线片段格式无效")
        name = _safe(str(clip.get("asset") or ""), 40)
        if name not in sources:
            source = next((session / "media").glob(f"{name}.*"), None)
            if source is None:
                raise media.MediaError(f"素材缺失：{clip.get('asset')}，请重新导入后再渲染")
            sources[name] = source, _probe_cached(session, name, source)
        source, info = sources[name]

        start = max(0.0, _finite_number(clip.get("start"), 0.0))
        end = _finite_number(clip.get("end"), 0.0)
        if end <= start:
            raise media.MediaError(f"片段时长不合法：{clip.get('asset')}")
        duration = min(end, info["duration"]) - start
        if duration <= 0.05 or start >= info["duration"]:
            raise media.MediaError("片段过短或超出素材时长")
        if len(dialogue) < 400:
            dialogue.extend(list(_dialogue_windows(clip, total, duration))[:400 - len(dialogue)])
        next_clip = clips[index + 1] if index + 1 < len(clips) and isinstance(clips[index + 1], dict) else None
        tail_margin = 0.25 if (payload.get("soundBridge") is True and clip.get("allowTail") is True) else 0.0

        inputs.extend(_input_seek_args(source, start, duration, extra_tail=tail_margin))
        framing = (f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
                   f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black")
        push = motion and clip.get("steady") is not True and duration >= 1.5
        if push:
            focus = {"left": .2, "right": .8}.get(clip.get("focus"), .5)
            framing = _push_in(width, height, duration, focus)
        trimmed = (f"[{index}:v]trim=start={start:.3f}:end={start + duration:.3f},"
                   "setpts=PTS-STARTPTS,fps=30")
        fades = ""
        if payload.get("transition") == "dip" and duration >= .8 and not clip.get("steady"):
            if index and clips[index - 1].get("role") != clip.get("role"):
                fades += ",fade=t=in:d=0.16"
            if next_clip and next_clip.get("role") != clip.get("role"):
                fades += f",fade=t=out:st={duration - .16:.4f}:d=0.16"
        # Keep the complete shot in the foreground when adapting portrait footage to wide screens.
        if payload.get("promotion") and not push and info.get("width", 0) * height != info.get("height", 0) * width:
            bw = max(64, (width // 8) // 2 * 2)
            bh = max(64, (height // 8) // 2 * 2)
            filters.extend([
                f"{trimmed},split=2[bg{index}][fg{index}]",
                f"[bg{index}]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
                f"crop={bw}:{bh},boxblur=6:2,eq=brightness=-0.15,scale={width}:{height}:flags=fast_bilinear,setsar=1[soft{index}]",
                f"[fg{index}]scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[sharp{index}]",
                f"[soft{index}][sharp{index}]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p{fades}[v{index}]",
            ])
        else:
            filters.append(f"{trimmed},{framing},setsar=1,format=yuv420p{fades}[v{index}]")
        if premixed_audio is None:
            if info["hasAudio"]:
                if (payload.get("soundBridge") is True and next_clip and clip.get("allowTail") is True
                        and not clip.get("steady") and not next_clip.get("steady") and not clip.get("dialogue")):
                    tail = min(.18, info["duration"] - end, (float(next_clip["end"]) - float(next_clip["start"])) / 2)
                    if tail >= .04:
                        delay = round((total + duration) * 48000)
                        filters.append(f"[{index}:a]atrim=start={end:.3f}:duration={tail:.4f},asetpts=PTS-STARTPTS,"
                                       f"aresample=48000,aformat=channel_layouts=stereo,afade=t=out:d={tail:.4f},"
                                       f"adelay={delay}S:all=1[tail{index}]")
                        tails.append(f"[tail{index}]")
                filters.append(
                    f"[{index}:a]atrim=start={start:.3f}:end={start + duration:.3f},"
                    f"asetpts=PTS-STARTPTS,aresample=48000,"
                    f"aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration={duration:.6f}[a{index}]"
                )
            else:
                filters.append(
                    f"anullsrc=channel_layout=stereo:sample_rate=48000,"
                    f"atrim=0:{duration:.3f},asetpts=PTS-STARTPTS[a{index}]"
                )
            concat_parts.append(f"[v{index}][a{index}]")
        else:
            concat_parts.append(f"[v{index}]")
        if clip.get("cutaway"):
            cutaways.append((clip["cutaway"], total, duration))
        total += duration

    if not concat_parts:
        raise media.MediaError("没有可渲染的有效片段")
    if total > MAX_TOTAL_SECONDS:
        raise media.MediaError(f"成片时长 {total:.0f} 秒超过 {MAX_TOTAL_SECONDS:.0f} 秒上限，请先精简时间线")

    audio_map = ""
    audio_codec_args: list[str] = []
    if premixed_audio is None:
        filters.append(f"{''.join(concat_parts)}concat=n={len(concat_parts)}:v=1:a=1[vcat][acat]")
        audio_label = "acat"
        if payload.get("cleanSpeech") is True:
            filters.append(f"[acat]apad=pad_len=2400,highpass=f=65,afftdn=nr=6,atrim=start_sample=1200:"
                           f"end_sample={1200+round(total*48000)},asetpts=PTS-STARTPTS,dynaudnorm=f=150:g=7[clean]")
            audio_label = "clean"

        music = payload.get("music")
        extras = tails
        if music:
            if not isinstance(music, dict):
                raise media.MediaError("配乐参数无效")
            music_id = _safe(str(music.get("asset") or ""), 40)
            track = next((session / "media").glob(f"{music_id}.*"), None)
            if not track or not _probe_cached(session, music_id, track)["hasAudio"]:
                raise media.MediaError("请选择含音轨的配乐文件")
            music_stream = inputs.count("-i")
            inputs.extend(["-stream_loop", "-1", "-i", str(track)])
            gain = max(0, min(100, int(_finite_number(music.get("gain"), 20)))) / 100
            filters.append(f"[{music_stream}:a]aresample=48000,atrim=duration={total:.4f},asetpts=PTS-STARTPTS,"
                           f"aformat=channel_layouts=stereo,volume={gain},afade=t=out:st={max(0,total-1):.4f}:d=1[bed]")
            bed = "bed"
            legacy = all("dialogue" not in clip for clip in clips)
            if music.get("duck") is True and (legacy or dialogue):
                filters.append(f"[{audio_label}]asplit=2[original][detector]")
                if legacy:
                    filters.append("[detector]anull[key]")
                else:
                    filters.append(f"[detector]volume=0:enable='not({'+'.join(dialogue)})'[key]")
                filters.append("[bed][key]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=450[ducked]")
                audio_label, bed = "original", "ducked"
            extras.append(f"[{bed}]")
        ambience = payload.get("ambience")
        if ambience:
            if not isinstance(ambience, dict):
                raise media.MediaError("环境声参数无效")
            start = ambience.get("start", 0)
            gain = ambience.get("gain", 24)
            if type(start) not in (float, int) or not 0 <= start < total or type(gain) not in (int, float) or not 0 <= gain <= 100:
                raise media.MediaError("请检查环境声入点和音量")
            room_id = _safe(ambience.get("asset"), 40)
            track = next((session / "media").glob(f"{room_id}.*"), None)
            if not track or not _probe_cached(session, room_id, track)["hasAudio"]:
                raise media.MediaError("请选择含音轨的环境声文件")
            ambience_stream = inputs.count("-i")
            inputs.extend(["-stream_loop", "-1", "-i", str(track)])
            span = total - start
            fade = min(span / 3, .4)
            filters.append(f"[{ambience_stream}:a]aresample=48000,atrim=duration={span:.6f},"
                           f"asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,volume={gain/100:.4f},"
                           f"afade=t=in:d={fade:.6f},afade=t=out:st={span-fade:.6f}:d={fade:.6f},"
                           f"adelay={round(start*48000)}S:all=1[room]")
            extras.append("[room]")
        if extras:
            filters.append(f"[{audio_label}]{''.join(extras)}amix=inputs={1+len(extras)}:duration=first:normalize=0,"
                           "alimiter=limit=0.95:level=0:latency=1[mixed]")
            audio_label = "mixed"
        audio_map = f"[{audio_label}]"
        audio_codec_args = ["-c:a", "aac", "-b:a", "128k", "-ar", "48000"]
    else:
        filters.append(f"{''.join(concat_parts)}concat=n={len(concat_parts)}:v=1:a=0[vcat]")

    font = _font_for_job(job_dir)
    label = "vcat"
    for index, (cut, offset, length) in enumerate(cutaways):
        if not isinstance(cut, dict) or cut.get("approved") is not True or not isinstance(cut.get("asset"), str):
            raise media.MediaError("请确认配画授权")
        start, span, at = (cut.get(key) for key in ("start", "duration", "at"))
        if not all(type(t) in (int, float) and math.isfinite(t) for t in (start, span, at)) or not (
                start >= 0 and span >= .1 and at >= 0 and at + span <= length + .001):
            raise media.MediaError("配画时间超出采访范围")
        name = _safe(cut["asset"], 40)
        if name not in sources:
            source = next((session / "media").glob(f"{name}.*"), None)
            if source is None:
                raise media.MediaError("配画素材不足，请重新选段")
            sources[name] = source, _probe_cached(session, name, source)
        source, cut_info = sources[name]
        if cut_info["duration"] + .001 < start + span:
            raise media.MediaError("配画素材不足，请重新选段")
        stream = inputs.count("-i")
        inputs.extend(_input_seek_args(source, start, span))
        begin = offset + at
        filters.append(f"[{stream}:v]trim=start={start:.6f}:duration={span:.6f},setpts=PTS-STARTPTS,fps=30,"
                       f"scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
                       f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=PTS+{begin:.6f}/TB[insert{index}]")
        filters.append(f"[{label}][insert{index}]overlay=eof_action=pass:repeatlast=0:"
                       f"enable='between(t,{begin:.6f},{begin+span:.6f})'[story{index}]")
        label = f"story{index}"
    if payload.get("promotion"):
        layers = _promo_filters(payload["promotion"], job_dir, font, width, height, total)
        filters.append(f"[{label}]{','.join(layers)}[promoted]")
        label = "promoted"
    if font:
        font_size = max(26, round(height / 32))
        border = max(2, round(font_size / 18))
        margin = round(height * 0.09)
        subtitles = payload.get("subtitles") or []
        if not isinstance(subtitles, list):
            raise media.MediaError("字幕列表格式无效")
        for index, item in enumerate(subtitles):
            if not isinstance(item, dict):
                continue
            text = _wrap(str(item.get("text") or ""))
            start = _finite_number(item.get("start"), 0.0)
            end = _finite_number(item.get("end"), 0.0)
            if not text or end <= start or start < 0:
                continue
            text_file = job_dir / f"sub_{index}.txt"
            text_file.write_text(text, encoding="utf-8", newline="\n")
            color = "0xffdf93" if motion else "white"
            filters.append(
                f"[{label}]drawtext=expansion=none:fontfile={font}:textfile={text_file.name}:"
                f"fontsize={font_size}:fontcolor={color}:borderw={border}:"
                f"bordercolor=black@0.85:box=1:boxcolor=black@0.25:boxborderw={round(font_size / 3)}:"
                f"line_spacing={round(font_size / 5)}:x=(w-text_w)/2:y=h-text_h-{margin}:"
                f"enable='gte(t,{start:.6f})*lt(t,{end:.6f})'[caption{index}]"
            )
            label = f"caption{index}"

        raw_watermark = payload.get("watermark") or payload.get("brand") or ""
        watermark = (raw_watermark if isinstance(raw_watermark, str) else "").strip()[:16]
        if watermark:
            (job_dir / "watermark.txt").write_text(watermark, encoding="utf-8")
            filters.append(
                f"[{label}]drawtext=expansion=none:fontfile={font}:textfile=watermark.txt:"
                f"fontsize={round(font_size * 0.62)}:fontcolor=white@0.72:"
                f"borderw=2:bordercolor=black@0.45:x={round(width * 0.045)}:y={round(height * 0.045)}"
                f"[vfinal]"
            )
            label = "vfinal"

    if premixed_audio is not None:
        premixed_idx = inputs.count("-i")
        inputs.extend(["-i", str(premixed_audio)])
        audio_map = f"{premixed_idx}:a"
        audio_codec_args = ["-c:a", "copy"]

    filter_graph = ";".join(filters)
    if len(filter_graph) > 12000:
        filter_file = job_dir / "filter.txt"
        filter_file.write_text(filter_graph, encoding="utf-8")
        filter_args = ["-filter_complex_script", filter_file.name]
    else:
        filter_args = ["-filter_complex", filter_graph]

    v_enc = video_encoder or ["-c:v", "libx264", "-threads:v", "0", "-preset", "veryfast", "-crf", "20"]
    command = [
        config.FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        "-copyts", "-start_at_zero", *inputs,
        *filter_args,
        "-map", f"[{label}]", "-map", audio_map,
        *v_enc,
        "-pix_fmt", "yuv420p", "-r", "30",
        *audio_codec_args,
        "-movflags", "+faststart",
        "-progress", "pipe:1", "-nostats",
        str(job_dir / "output.mp4"),
    ]
    return command, total


def _update_job(job_id: str, **fields: Any) -> None:
    with JOBS_COND:
        job = JOBS.get(job_id)
        if job:
            job.update(fields)
            job["seq"] = job.get("seq", 0) + 1
            JOBS_COND.notify_all()


def wait_job_update(job_id: str, last_seq: int, timeout: float = 15.0) -> tuple[dict | None, int]:
    """阻塞等待任务状态/进度变化或超时，供 SSE /api/render/<id>/events 使用。"""
    with JOBS_COND:
        job = JOBS.get(job_id)
        if not job:
            return None, last_seq
        if job.get("seq", 0) == last_seq and job.get("status") in {"queued", "running"}:
            JOBS_COND.wait(timeout=timeout)
            job = JOBS.get(job_id)
            if not job:
                return None, last_seq
        return public(job), job.get("seq", 0)


def _exec_ffmpeg(command: list[str], job_dir: Path, err_path: Path, job_id: str, total: float) -> tuple[int, bool]:
    process = None
    timer = None
    timed_out = threading.Event()
    try:
        with err_path.open("wb") as err_file:
            process = subprocess.Popen(
                command, stdout=subprocess.PIPE, stderr=err_file, cwd=str(job_dir),
            )
            timer = threading.Timer(MAX_RENDER_SECONDS, lambda: (timed_out.set(), process.kill()))
            timer.start()
            assert process.stdout is not None
            for raw in process.stdout:
                line = raw.decode("utf-8", "replace").strip()
                if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                    try:
                        seconds = int(line.split("=", 1)[1]) / 1_000_000
                    except ValueError:
                        continue
                    if total:
                        _update_job(job_id, progress=max(1, min(99, round(seconds / total * 100))))
                elif line.startswith("progress=") and line.endswith("end"):
                    _update_job(job_id, progress=99)
            code = process.wait()
        return code, timed_out.is_set()
    finally:
        if timer:
            timer.cancel()
        if process and process.poll() is None:
            process.kill()
            process.wait()


def _run_job(job_id: str, payload: dict, *, premixed_audio: Path | None = None,
             audio_ready: threading.Event | None = None, audio_error: list[str] | None = None) -> None:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return
        job_dir = Path(job["dir"])

    if audio_ready is not None:
        audio_ready.wait()
        if audio_error and audio_error[0]:
            _update_job(job_id, status="error", message=audio_error[0][:400], progress=0)
            return

    with RENDER_SLOTS:
        err_path = job_dir / "ffmpeg.err"
        v_enc, nvenc_held = media.video_encoder_args(crf=20, cq=22, prefer_nvenc=True, preset_cpu="veryfast")
        try:
            command, total = build_command(payload, job_dir, premixed_audio=premixed_audio, video_encoder=v_enc)
            _update_job(job_id, status="running", message="正在渲染", total=round(total, 2))
            code, did_timeout = _exec_ffmpeg(command, job_dir, err_path, job_id, total)
            if did_timeout:
                raise media.MediaError("渲染超时，请缩短片段或分批导出")
            output = job_dir / "output.mp4"
            # 若 NVENC 在运行期异常（如并发会话受限或驱动回退），自动无缝降级到多核 libx264 重试一次
            if nvenc_held and (code != 0 or not output.exists() or output.stat().st_size < 2048):
                media.release_nvenc_slot(nvenc_held)
                nvenc_held = False
                cpu_enc = ["-c:v", "libx264", "-threads:v", "0", "-preset", "veryfast", "-crf", "20"]
                command, total = build_command(payload, job_dir, premixed_audio=premixed_audio, video_encoder=cpu_enc)
                code, did_timeout = _exec_ffmpeg(command, job_dir, err_path, job_id, total)
                if did_timeout:
                    raise media.MediaError("渲染超时，请缩短片段或分批导出")
            last_error = err_path.read_bytes() if err_path.exists() else b""
            if code != 0 or not output.exists() or output.stat().st_size < 2048:
                detail = _sanitize_error(last_error.decode("utf-8", "replace"))
                raise media.MediaError("渲染失败：" + (detail or f"ffmpeg 退出码 {code}"))
            _update_job(
                job_id,
                status="done", progress=100, message="渲染完成",
                bytes=output.stat().st_size, file=str(output),
                finishedAt=time.strftime("%Y-%m-%d %H:%M:%S"),
            )
        except media.MediaError as exc:
            _update_job(job_id, status="error", message=str(exc)[:400], progress=0)
        except Exception:  # noqa: BLE001 - 统一转成前端可读的错误
            _update_job(job_id, status="error", message="渲染异常，请检查素材后重试", progress=0)
        finally:
            media.release_nvenc_slot(nvenc_held)


def _create_job_record(payload: dict) -> dict:
    job_id = uuid.uuid4().hex[:12]
    job_dir = config.RENDERS / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    job = {
        "id": job_id,
        "status": "queued",
        "progress": 0,
        "message": "排队中",
        "dir": str(job_dir),
        "createdAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "title": _safe(payload.get("title") or "成片", 40),
        "seq": 1,
    }
    with JOBS_COND:
        JOBS[job_id] = job
    return job


def start(payload: dict) -> dict:
    job = _create_job_record(payload)
    thread = threading.Thread(target=_run_job, args=(job["id"], payload), daemon=True)
    thread.start()
    return public(job)


def start_batch(session: str, job_payloads: list[dict]) -> list[dict]:
    """多渠道并行批量渲染：同音轨组只预混一次 AAC，视频分支并发编码并 -c:a copy。"""
    if not isinstance(job_payloads, list) or not 1 <= len(job_payloads) <= 12:
        raise media.MediaError("批量渲染任务数须在 1 到 12 个之间")
    normalized: list[dict] = []
    for item in job_payloads:
        if not isinstance(item, dict) or not item.get("clips"):
            raise media.MediaError("批量任务包含无效的时间线")
        merged = dict(item)
        if session and not merged.get("session"):
            merged["session"] = session
        if not merged.get("session"):
            raise media.MediaError("缺少会话标识，请重新导入素材")
        normalized.append(merged)

    groups: dict[str, list[int]] = {}
    for idx, pl in enumerate(normalized):
        sig = _audio_signature(pl)
        groups.setdefault(sig, []).append(idx)

    created = [_create_job_record(pl) for pl in normalized]

    for sig, indices in groups.items():
        if len(indices) >= 2:
            batch_dir = config.RENDERS / f"batch-{uuid.uuid4().hex[:10]}"
            batch_dir.mkdir(parents=True, exist_ok=True)
            master_m4a = batch_dir / "master.m4a"
            audio_ready = threading.Event()
            audio_error: list[str] = [""]

            def _mix_shared(first_payload: dict = normalized[indices[0]], target: Path = master_m4a,
                            ready: threading.Event = audio_ready, err_box: list[str] = audio_error) -> None:
                try:
                    cmd, _ = build_audio_command(first_payload, target)
                    media.run(cmd, timeout=300, cwd=target.parent)
                except media.MediaError as exc:
                    err_box[0] = str(exc)
                except Exception:  # noqa: BLE001
                    err_box[0] = "共享音轨预混失败"
                finally:
                    ready.set()

            threading.Thread(target=_mix_shared, daemon=True).start()
            for idx in indices:
                threading.Thread(
                    target=_run_job,
                    args=(created[idx]["id"], normalized[idx]),
                    kwargs={"premixed_audio": master_m4a, "audio_ready": audio_ready, "audio_error": audio_error},
                    daemon=True,
                ).start()
        else:
            idx = indices[0]
            threading.Thread(target=_run_job, args=(created[idx]["id"], normalized[idx]), daemon=True).start()

    return [public(job) for job in created]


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
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        return public(job) if job else None


def output_path(job_id: str) -> Path | None:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job or job.get("status") != "done":
            return None
        path = Path(job.get("file") or "")
    return path if path.exists() else None


def cleanup(max_age_hours: float = 12.0) -> int:
    """清理过期的渲染产物，避免本地磁盘无限增长。"""
    return _cleanup_root(config.RENDERS, time.time() - max_age_hours * 3600, _active_dirs())


def _active_dirs() -> set[Path]:
    with JOBS_LOCK:
        return {Path(job["dir"]).resolve() for job in JOBS.values()
                if job.get("status") in {"queued", "running"} and job.get("dir")}


def _cleanup_root(root: Path, deadline: float, protected: set[Path] | None = None) -> int:
    removed = 0
    skip = protected or set()
    for directory in root.iterdir() if root.exists() else []:
        try:
            if directory.is_dir() and directory.resolve() not in skip and directory.stat().st_mtime < deadline:
                shutil.rmtree(directory, ignore_errors=True)
                removed += 1
        except OSError:
            continue
    return removed


def cleanup_all(max_age_hours: float | None = None) -> int:
    """同时清理上传素材和渲染结果，并移除相应内存任务。"""
    hours = max_age_hours if max_age_hours is not None else config.CACHE_MAX_AGE_HOURS
    deadline = time.time() - hours * 3600
    protected = _active_dirs()
    removed = _cleanup_root(config.RENDERS, deadline, protected) + _cleanup_root(config.SESSIONS, deadline)
    with JOBS_LOCK:
        expired = [job_id for job_id, job in JOBS.items()
                   if job.get("status") not in {"queued", "running"}
                   and Path(job.get("dir") or "").parent == config.RENDERS
                   and not Path(job.get("dir") or "").exists()]
        for job_id in expired:
            JOBS.pop(job_id, None)
    return removed


def cleanup_loop(stop_event: threading.Event) -> None:
    while not stop_event.wait(config.CACHE_CLEANUP_INTERVAL_SECONDS):
        cleanup_all()
