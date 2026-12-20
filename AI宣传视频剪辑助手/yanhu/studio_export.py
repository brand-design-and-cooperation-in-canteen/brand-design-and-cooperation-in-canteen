"""15 秒五镜短片三档导出引擎：
- Tier 1 (`export_mjpeg_stream`): 兼容回退 — HTTP 流式直通 ffmpeg pipe:0 + 在途帧校验 + 自动 NVENC/多核 x264；
- Tier 2 (`export_mux_stream`): WebCodecs Annex-B H.264 + PCM 零转码封装 (`-c:v copy`)；
- Tier 3 (`export_edl`): 声明式 JSON EDL 服务端直接合成（支持精确调色、羽化划像与逐镜透明叠加层）。
"""

from __future__ import annotations

import base64
import math
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from . import config, media, render

DEFAULT_AUDIO_BYTES = 15 * 24000 * 2
DEFAULT_FPS = 24
DEFAULT_DURATION = 15.0
DEFAULT_WIDTH = 1080
DEFAULT_HEIGHT = 1920
# 五渠道宣传方案只用到这四种画幅；尺寸白名单之外的请求一律拒绝。
STUDIO_SIZES = frozenset({(1080, 1920), (1080, 1080), (1920, 1080), (1080, 1350)})


def studio_size(width: Any, height: Any) -> tuple[int, int]:
    """校验并返回短片画幅；帧率、帧数与时长仍由各档导出函数各自把关。"""
    try:
        size = (int(width), int(height))
    except (TypeError, ValueError) as exc:
        raise media.MediaError("短片尺寸参数无效") from exc
    if size not in STUDIO_SIZES:
        raise media.MediaError("短片尺寸仅支持 1080×1920、1080×1080、1920×1080 与 1080×1350")
    return size

# GIF 导出档位：帧率与宽度各四档（实测四档帧率都能保持 15.000 秒时长），宽度保持 9:16
GIF_FPS_CHOICES = (10, 12, 15, 20)
GIF_WIDTH_CHOICES = (270, 360, 480, 540)
GIF_DEFAULT_FPS = 10
GIF_DEFAULT_WIDTH = 270
# 按十进制 10 MB 封顶：比 10 MiB 更保守，社群/公众号按 MB 计的限额下同样不会越线
GIF_MAX_BYTES = 10 * 1000 * 1000
GIF_MAX_SOURCE_SECONDS = 16.0


def _read_exact(stream, count: int) -> bytes:
    chunks: list[bytes] = []
    remaining = count
    while remaining > 0:
        chunk = stream.read(min(remaining, 256 * 1024))
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    data = b"".join(chunks)
    if len(data) != count:
        raise media.MediaError("上传中断，请重新导出")
    return data


def export_mjpeg_stream(stream, content_length: int, output: Path, *,
                        audio_bytes: int = DEFAULT_AUDIO_BYTES,
                        width: int = DEFAULT_WIDTH, height: int = DEFAULT_HEIGHT) -> None:
    """Tier 1: 边收 HTTP MJPEG 边喂 ffmpeg stdin，零 film.bin 落盘与零 ffprobe 预扫。"""
    media.ensure_tools()
    width, height = studio_size(width, height)
    if content_length <= audio_bytes or content_length > config.MAX_UPLOAD_BYTES:
        raise media.MediaError("短片数据长度无效，请重新导出")

    work = output.parent
    pcm_path = work / "mix.pcm"
    pcm_path.write_bytes(_read_exact(stream, audio_bytes))

    v_args, nvenc_held = media.video_encoder_args(crf=18, cq=20, prefer_nvenc=True, preset_cpu="veryfast")
    cmd = [
        config.FFMPEG, "-y", "-v", "error", "-nostdin", "-xerror",
        "-f", "mjpeg", "-framerate", str(DEFAULT_FPS), "-i", "pipe:0",
        "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(pcm_path),
        "-t", "15", *v_args, "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(output),
    ]

    validator = media.MjpegValidator(width, height)
    proc = None
    remaining = content_length - audio_bytes
    try:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        assert proc.stdin is not None
        try:
            while remaining > 0:
                chunk = stream.read(min(remaining, 256 * 1024))
                if not chunk:
                    raise media.MediaError("上传中断，请重新导出")
                remaining -= len(chunk)
                validator.feed(chunk)
                try:
                    proc.stdin.write(chunk)
                except BrokenPipeError:
                    break
            validator.finish(expected_frames=360)
        finally:
            try:
                proc.stdin.close()
            except OSError:
                pass
        stderr = (proc.stderr.read() if proc.stderr else b"").decode("utf-8", "replace")
        code = proc.wait(timeout=180)
        if code != 0:
            raise media.MediaError(f"短片合成失败：{stderr.strip()[-300:] or code}")
    except subprocess.TimeoutExpired as exc:
        if proc:
            proc.kill()
            proc.wait()
        raise media.MediaError("短片合成超时，请重试") from exc
    finally:
        media.release_nvenc_slot(nvenc_held)
        if proc and proc.poll() is None:
            proc.kill()
            proc.wait()

    media.check_studio_output(output, (width, height))


def export_mux_stream(stream, content_length: int, output: Path, *,
                      audio_bytes: int = DEFAULT_AUDIO_BYTES, fps: int = DEFAULT_FPS,
                      width: int = DEFAULT_WIDTH, height: int = DEFAULT_HEIGHT) -> None:
    """Tier 2: WebCodecs Annex-B H.264 + PCM 零视频重编码快速封装。"""
    media.ensure_tools()
    width, height = studio_size(width, height)
    if fps < 1 or fps > 60:
        raise media.MediaError("帧率参数无效")
    if audio_bytes <= 0 or audio_bytes > 15 * 48000 * 4 or content_length <= audio_bytes:
        raise media.MediaError("封装数据长度无效")
    if content_length > config.MAX_UPLOAD_BYTES:
        raise media.MediaError("上传体积超过上限")

    work = output.parent
    pcm_path = work / "mix.pcm"
    h264_path = work / "video.h264"

    pcm_path.write_bytes(_read_exact(stream, audio_bytes))
    remaining = content_length - audio_bytes
    header = b""
    with h264_path.open("wb") as sink:
        while remaining > 0:
            chunk = stream.read(min(remaining, 512 * 1024))
            if not chunk:
                raise media.MediaError("上传中断，请重新导出")
            if len(header) < 8:
                header += chunk[:8 - len(header)]
            sink.write(chunk)
            remaining -= len(chunk)

    if not (header.startswith(b"\x00\x00\x00\x01") or header.startswith(b"\x00\x00\x01")):
        raise media.MediaError("视频码流不是有效的 Annex-B H.264")

    media.run([
        config.FFMPEG, "-y", "-v", "error", "-nostdin",
        "-f", "h264", "-r", str(fps), "-i", str(h264_path),
        "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(pcm_path),
        "-t", "15", "-c:v", "copy",
        "-bsf:v", f"setts=dts=N/{fps}/TB:pts=N/{fps}/TB",
        "-video_track_timescale", str(fps * 1000),
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
        "-movflags", "+faststart", str(output),
    ], timeout=60)
    media.check_studio_output(output, (width, height))


def _finite(value: Any, default: float = 0.0) -> float:
    try:
        num = float(default if value is None else value)
    except (TypeError, ValueError) as exc:
        raise media.MediaError("EDL 参数无效") from exc
    if not math.isfinite(num):
        raise media.MediaError("EDL 数值必须为有限数")
    return num


def _grade_filter(grade: dict | None) -> str:
    """精确匹配 web/js/framing.js:116-117:
    gain = 2 ** (ev / 2.2), red = gain * (1 + warm / 100), blue = gain * (1 - warm / 100).
    """
    if not isinstance(grade, dict):
        return ""
    ev = _finite(grade.get("ev"), 0.0)
    warm = _finite(grade.get("warm"), 0.0)
    if abs(ev) < 1e-6 and abs(warm) < 1e-6:
        return ""
    gain = 2.0 ** (ev / 2.2)
    rr = max(0.0, min(2.0, gain * (1.0 + warm / 100.0)))
    gg = max(0.0, min(2.0, gain))
    bb = max(0.0, min(2.0, gain * (1.0 - warm / 100.0)))
    return f"format=gbrp,colorchannelmixer=rr={rr:.6f}:gg={gg:.6f}:bb={bb:.6f},format=yuv420p"


def _resolve_scene_source(scene: dict, session_id: str, studio_images: dict[str, str],
                          assets_root: Path) -> tuple[Path, bool]:
    """返回 (文件路径, 是否静态图片)。"""
    source = scene.get("source")
    if not isinstance(source, dict):
        raise media.MediaError("分镜缺少素材来源")
    kind = str(source.get("kind") or "").strip().lower()
    if kind == "preset":
        key = str(source.get("key") or "").strip()
        rel = studio_images.get(key)
        if not rel:
            raise media.MediaError(f"未知预置素材：{key}")
        target = (assets_root / rel).resolve()
        if not target.is_relative_to(assets_root.resolve()) or not target.is_file():
            raise media.MediaError(f"预置素材不存在：{key}")
        return target, True
    if kind == "upload":
        asset = render._safe(str(source.get("asset") or ""), 40)
        if not session_id or not asset:
            raise media.MediaError("缺少会话或上传素材标识")
        sdir = render.session_dir(session_id) / "media"
        target = next(sdir.glob(f"{asset}.*"), None)
        if target is None or not target.is_file():
            raise media.MediaError(f"上传素材缺失：{asset}")
        is_image = target.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
        return target, is_image
    raise media.MediaError(f"不支持的素材类型：{kind}")


def _scene_framing_filter(scene: dict, span: float, width: int, height: int, fps: int,
                          is_image: bool) -> str:
    """将单个分镜裁剪/缩放到目标画幅，支持 cover/contain/follow 与 motion(in/out/pan/still)。"""
    fit = str(scene.get("fit") or "cover").strip().lower()
    motion = str(scene.get("motion") or "still").strip().lower()
    fx = max(0.0, min(1.0, _finite(scene.get("x"), 0.5)))
    fy = max(0.0, min(1.0, _finite(scene.get("y"), 0.5)))
    box = scene.get("box")
    if fit == "follow" and isinstance(box, dict):
        fx = max(0.0, min(1.0, _finite(box.get("x"), fx)))
        fy = max(0.0, min(1.0, _finite(box.get("y"), fy)))

    if fit == "contain":
        return (
            f"scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0x201a16,setsar=1"
        )

    # 对带缓动推拉/平移的分镜，用 1.065x 过采样画布 + 逐帧裁切窗口，兼顾平滑度与极速性能
    overscan = 1.065
    ow = int(round(width * overscan)) // 2 * 2
    oh = int(round(height * overscan)) // 2 * 2
    frames = max(1, int(round(span * fps)) - 1)
    ease = f"(0.5-0.5*cos(PI*min(1,n/{frames})))"

    if motion == "still" or fit == "follow":
        return (
            f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
            f"crop={width}:{height}:(iw-ow)*{fx:.4f}:(ih-oh)*{fy:.4f},setsar=1"
        )

    if motion == "pan":
        # 水平柔和扫镜：在 1.065x 放大画幅上沿 x 轴平滑移动
        dx = ow - width
        cx = f"clip({dx}*{fx:.4f}+({ease}-0.5)*{dx},0,{dx})"
        cy = f"{(oh - height) * fy:.2f}"
        return (
            f"scale={ow}:{oh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
            f"crop={ow}:{oh}:(iw-ow)*{fx:.4f}:(ih-oh)*{fy:.4f},"
            f"crop={width}:{height}:x='{cx}':y='{cy}',setsar=1"
        )

    # in / out 推拉：静态图先单帧缩放调色再 zoompan，视频用预放大 fast_bilinear + 轻量裁切
    if is_image:
        z_expr = f"1+0.065*(0.5-0.5*cos(PI*min(1,on/{frames})))" if motion == "in" else f"1.065-0.065*(0.5-0.5*cos(PI*min(1,on/{frames})))"
        return (
            f"scale={ow}:{oh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
            f"crop={ow}:{oh}:(iw-ow)*{fx:.4f}:(ih-oh)*{fy:.4f},"
            f"zoompan=z='{z_expr}':x='(iw-iw/zoom)*{fx:.4f}':y='(ih-ih/zoom)*{fy:.4f}':"
            f"d={int(round(span * fps))}:s={width}x{height}:fps={fps},setsar=1"
        )

    # 视频 in/out：在 1.065x 画幅上逐帧微调 crop 位置保持焦点稳定并输出目标分辨率
    prog = ease if motion == "in" else f"(1-{ease})"
    dx = ow - width
    dy = oh - height
    cx = f"({dx}*({fx:.4f}+0.15*({prog}-0.5)))"
    cy = f"({dy}*({fy:.4f}+0.15*({prog}-0.5)))"
    return (
        f"scale={ow}:{oh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
        f"crop={ow}:{oh}:(iw-ow)*{fx:.4f}:(ih-oh)*{fy:.4f},"
        f"crop={width}:{height}:x='clip({cx},0,{dx})':y='clip({cy},0,{dy})',setsar=1"
    )


def _feathered_wipe_filters(prev_lbl: str, next_lbl: str, cur_len: float, trans_dur: float,
                            width: int, height: int, fps: int, idx: int, out_lbl: str) -> list[str]:
    """精确复现 studio.js:145-156 的 420px 羽化线性渐变划像（1080x1 秩-1 遮罩 + maskedmerge）。"""
    split_at = max(0.0, cur_len - trans_dur)
    hw = width // 2
    hh = height // 2
    # studio.js:147-150: p = ease(t/dur); edge = p*(W+480)-240; alpha = clip((edge+210-X)/420, 0, 1)
    # maskedmerge: out = A*(1 - M/255) + B*(M/255)
    lum = f"255*clip(((0.5-0.5*cos(PI*min(1,T/{trans_dur:.6f})))*({width}+480)-240+210-X)/420,0,1)"
    return [
        f"[{prev_lbl}]split=2[wa_pre{idx}][wa_ov{idx}]",
        f"[wa_pre{idx}]trim=start=0:duration={split_at:.6f},setpts=PTS-STARTPTS[wa0_{idx}]",
        f"[wa_ov{idx}]trim=start={split_at:.6f}:duration={trans_dur:.6f},setpts=PTS-STARTPTS[wa1_{idx}]",
        f"[{next_lbl}]split=2[wb_ov{idx}][wb_post{idx}]",
        f"[wb_ov{idx}]trim=start=0:duration={trans_dur:.6f},setpts=PTS-STARTPTS[wb0_{idx}]",
        f"[wb_post{idx}]trim=start={trans_dur:.6f},setpts=PTS-STARTPTS[wb1_{idx}]",
        f"color=c=black:s={width}x1:r={fps}:d={trans_dur:.6f},format=gray,geq=lum='{lum}',"
        f"scale={width}:{height}:flags=neighbor,split=3[my{idx}][mu_in{idx}][mv_in{idx}]",
        f"[mu_in{idx}]scale={hw}:{hh}:flags=fast_bilinear[mu{idx}]",
        f"[mv_in{idx}]scale={hw}:{hh}:flags=fast_bilinear[mv{idx}]",
        f"[my{idx}][mu{idx}][mv{idx}]mergeplanes=0x001020:yuv420p,settb=1/24000,setsar=1[wmask{idx}]",
        f"[wa1_{idx}][wb0_{idx}][wmask{idx}]maskedmerge,settb=1/24000,setsar=1[wtrans{idx}]",
        f"[wa0_{idx}][wtrans{idx}][wb1_{idx}]concat=n=3:v=1:a=0,fps={fps},settb=1/24000,setsar=1,format=yuv420p[{out_lbl}]",
    ]


def _read_layer(value: str, width: int, height: int) -> bytes:
    if not isinstance(value, str) or len(value) > 8_000_000:
        raise media.MediaError("短片图层无效")
    try:
        raw = base64.b64decode(value, validate=True)
    except ValueError as exc:
        raise media.MediaError("短片图层编码错误") from exc
    if (not raw.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            or raw[16:24] != width.to_bytes(4, "big") + height.to_bytes(4, "big")):
        raise media.MediaError("短片图层尺寸错误")
    return raw


def _caption_crop(ranges: list, count: int) -> str:
    if not isinstance(ranges, list) or not 1 <= len(ranges) <= 120:
        raise media.MediaError("字幕条数错误")
    previous = 0
    terms = []
    for index, pair in enumerate(ranges, 1):
        if (not isinstance(pair, list) or len(pair) != 2 or any(type(n) is not int for n in pair)
                or not previous <= pair[0] < pair[1] <= count):
            raise media.MediaError("字幕帧范围错误")
        previous = pair[1]
        terms.append(f"{index}*between(n,{pair[0]},{previous-1})")
    return "+".join(terms)


def export_edl(payload: dict, output: Path, *, studio_images: dict[str, str],
               assets_root: Path) -> None:
    """Tier 3: 声明式 EDL 服务端直出 15s 1080x1920 MP4。"""
    media.ensure_tools()
    if not isinstance(payload, dict):
        raise media.MediaError("EDL 请求体必须是 JSON 对象")

    duration = _finite(payload.get("duration"), DEFAULT_DURATION)
    fps = int(_finite(payload.get("fps"), DEFAULT_FPS))
    width = int(_finite(payload.get("width"), DEFAULT_WIDTH))
    height = int(_finite(payload.get("height"), DEFAULT_HEIGHT))
    if abs(duration - DEFAULT_DURATION) > 0.05 or fps != DEFAULT_FPS or (width, height) != (DEFAULT_WIDTH, DEFAULT_HEIGHT):
        raise media.MediaError("EDL 短片规范应为 15 秒 / 24fps / 1080×1920")

    pcm_b64 = payload.get("pcmBase64")
    if not isinstance(pcm_b64, str) or not pcm_b64:
        raise media.MediaError("缺少混音 PCM 数据")
    try:
        pcm_raw = base64.b64decode(pcm_b64, validate=True)
    except Exception as exc:
        raise media.MediaError("混音 PCM Base64 无效") from exc
    if len(pcm_raw) != DEFAULT_AUDIO_BYTES:
        raise media.MediaError("混音 PCM 长度必须为 15 秒 24kHz 单声道")

    scenes = payload.get("scenes")
    if not isinstance(scenes, list) or not 1 <= len(scenes) <= 12:
        raise media.MediaError("EDL 分镜列表无效")

    session_id = str(payload.get("session") or "").strip()
    work = output.parent
    pcm_path = work / "mix.pcm"
    pcm_path.write_bytes(pcm_raw)

    # 计算每个分镜的实际起止时间与转场重叠句柄
    parsed: list[dict[str, Any]] = []
    for idx, raw_scene in enumerate(scenes):
        if not isinstance(raw_scene, dict):
            raise media.MediaError("分镜项格式无效")
        start = _finite(raw_scene.get("start"), 0.0)
        end = _finite(raw_scene.get("end"), duration if idx == len(scenes) - 1 else 0.0)
        if end <= start or start < 0 or end > duration + 0.05:
            raise media.MediaError(f"第 {idx + 1} 镜时间范围无效")
        trans = str(raw_scene.get("transition") or "cut").strip().lower()
        if trans not in {"cut", "dissolve", "wipe", "dip"}:
            trans = "cut"
        t_len = max(0.0, min(1.5, _finite(raw_scene.get("length"), 0.0))) if idx > 0 and trans != "cut" else 0.0
        parsed.append({**raw_scene, "_start": start, "_end": end, "_trans": trans, "_tlen": t_len})

    # 每个转场在边界两侧各取整帧重叠句柄（与 studio.js:121-123 / 135-163 对齐，且避免非整帧裁切掉帧）
    overlaps = [0.0]
    for i in range(1, len(parsed)):
        max_ov = min(parsed[i - 1]["_end"] - parsed[i - 1]["_start"],
                     parsed[i]["_end"] - parsed[i]["_start"]) * 0.45
        raw_ov = min(parsed[i]["_tlen"] / 2.0, max_ov)
        snapped_frames = int(round(raw_ov * fps))
        overlaps.append(snapped_frames / fps)

    inputs: list[str] = []
    filters: list[str] = []

    for i, sc in enumerate(parsed):
        src_path, is_image = _resolve_scene_source(sc, session_id, studio_images, assets_root)
        ov_in = overlaps[i]
        ov_out = overlaps[i + 1] if i + 1 < len(parsed) else 0.0
        span = (sc["_end"] - sc["_start"]) + ov_in + ov_out
        span_frames = max(1, int(round(span * fps)))
        in_idx = inputs.count("-i")

        motion = str(sc.get("motion") or "still").strip().lower()
        fit = str(sc.get("fit") or "cover").strip().lower()
        grade_f = _grade_filter(sc.get("grade"))

        if is_image:
            # 静态图仅解码 1 次、缩放与调色仅执行 1 次，再展开为目标帧数（避免 -loop 1 重复解码 80 次）
            inputs.extend(["-i", str(src_path)])
            if motion == "still" or fit in {"contain", "follow"}:
                chain = [_scene_framing_filter(sc, span, width, height, fps, is_image)]
                if grade_f:
                    chain.append(grade_f)
                chain.append(f"format=yuv420p,loop=loop={span_frames - 1}:size=1:start=0,setpts=N/{fps}/TB,fps={fps},settb=1/24000,setsar=1")
            elif motion == "pan":
                ow = int(round(width * 1.065)) // 2 * 2
                oh = int(round(height * 1.065)) // 2 * 2
                fx = max(0.0, min(1.0, _finite(sc.get("x"), 0.5)))
                fy = max(0.0, min(1.0, _finite(sc.get("y"), 0.5)))
                dx = ow - width
                frames_m = max(1, span_frames - 1)
                ease = f"(0.5-0.5*cos(PI*min(1,n/{frames_m})))"
                cx = f"clip({dx}*{fx:.4f}+({ease}-0.5)*{dx},0,{dx})"
                cy = f"{(oh - height) * fy:.2f}"
                chain = [
                    f"scale={ow}:{oh}:force_original_aspect_ratio=increase:flags=fast_bilinear",
                    f"crop={ow}:{oh}:(iw-ow)*{fx:.4f}:(ih-oh)*{fy:.4f}",
                ]
                if grade_f:
                    chain.append(grade_f)
                chain.append(
                    f"format=yuv420p,loop=loop={span_frames - 1}:size=1:start=0,setpts=N/{fps}/TB,"
                    f"crop={width}:{height}:x='{cx}':y='{cy}',fps={fps},settb=1/24000,setsar=1"
                )
            else:
                # in/out 静态图：先单帧预缩放 + 调色，再 zoompan 生成平滑推拉
                ow = int(round(width * 1.065)) // 2 * 2
                oh = int(round(height * 1.065)) // 2 * 2
                fx = max(0.0, min(1.0, _finite(sc.get("x"), 0.5)))
                fy = max(0.0, min(1.0, _finite(sc.get("y"), 0.5)))
                frames_m = max(1, span_frames - 1)
                z_expr = f"1+0.065*(0.5-0.5*cos(PI*min(1,on/{frames_m})))" if motion == "in" else f"1.065-0.065*(0.5-0.5*cos(PI*min(1,on/{frames_m})))"
                chain = [
                    f"scale={ow}:{oh}:force_original_aspect_ratio=increase:flags=fast_bilinear",
                    f"crop={ow}:{oh}:(iw-ow)*{fx:.4f}:(ih-oh)*{fy:.4f}",
                ]
                if grade_f:
                    chain.append(grade_f)
                chain.append(
                    f"zoompan=z='{z_expr}':x='(iw-iw/zoom)*{fx:.4f}':y='(ih-ih/zoom)*{fy:.4f}':"
                    f"d={span_frames}:s={width}x{height}:fps={fps},format=yuv420p,settb=1/24000,setsar=1"
                )
        else:
            offset = max(0.0, _finite((sc.get("source") or {}).get("offset"), 0.0) - ov_in)
            if offset >= 0.5:
                seek = offset - 0.5
                inputs.extend(["-ss", f"{seek:.3f}", "-t", f"{span + 1.0:.3f}", "-i", str(src_path)])
                rem_start = offset - seek
            else:
                inputs.extend(["-t", f"{offset + span + 0.5:.3f}", "-i", str(src_path)])
                rem_start = offset
            chain = [
                f"trim=start={rem_start:.6f}:duration={span:.6f},setpts=PTS-STARTPTS,fps={fps}",
            ]
            # 若素材像素宽高比 SAR != 1，先按显示比例还原为方形像素再取景，与浏览器 videoWidth/videoHeight 对齐。
            try:
                sar_ratio = float(media.probe(src_path).get("sarRatio") or 1.0)
            except media.MediaError:
                sar_ratio = 1.0
            if abs(sar_ratio - 1.0) > 0.01:
                chain.append("scale=trunc(iw*sar/2)*2:ih:flags=fast_bilinear,setsar=1")
            chain.append(_scene_framing_filter(sc, span, width, height, fps, is_image))
            if grade_f:
                chain.append(grade_f)
            chain.append(f"format=yuv420p,fps={fps},settb=1/24000,setsar=1")

        # 逐镜透明标题/角标叠加 PNG 直接合成在本镜上（仅处理本镜 72 帧而非全片 360 帧）
        ov_b64 = sc.get("overlayPngBase64")
        if isinstance(ov_b64, str) and ov_b64.strip():
            raw_b64 = ov_b64.split(",", 1)[1] if "," in ov_b64 else ov_b64
            try:
                png_bytes = base64.b64decode(raw_b64, validate=True)
            except Exception as exc:
                raise media.MediaError(f"第 {i + 1} 镜叠加层 PNG 无效") from exc
            if not png_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
                raise media.MediaError(f"第 {i + 1} 镜叠加层不是有效 PNG")
            ov_file = work / f"overlay_{i}.png"
            ov_file.write_bytes(png_bytes)
            ov_idx = inputs.count("-i")
            inputs.extend(["-i", str(ov_file)])
            filters.append(f"[{in_idx}:v]{','.join(chain)}[scraw{i}]")
            filters.append(
                f"[scraw{i}][{ov_idx}:v]overlay=0:0:shortest=0:repeatlast=1:format=auto,"
                f"format=yuv420p,fps={fps},settb=1/24000,setsar=1[sc{i}]"
            )
        else:
            filters.append(f"[{in_idx}:v]{','.join(chain)}[sc{i}]")

    # 按顺序串联转场：cut / dissolve / dip / feathered wipe
    cur_lbl = "sc0"
    cur_len = (parsed[0]["_end"] - parsed[0]["_start"]) + (overlaps[1] if len(parsed) > 1 else 0.0)
    for i in range(1, len(parsed)):
        ov = overlaps[i]
        trans = parsed[i]["_trans"]
        next_span = (parsed[i]["_end"] - parsed[i]["_start"]) + ov + (overlaps[i + 1] if i + 1 < len(parsed) else 0.0)
        out_lbl = f"st{i}"
        if ov <= 1e-4 or trans == "cut":
            filters.append(f"[{cur_lbl}][sc{i}]concat=n=2:v=1:a=0,fps={fps},settb=1/24000,setsar=1,format=yuv420p[{out_lbl}]")
            cur_len += next_span
        else:
            trans_dur = 2.0 * ov
            offset = max(0.0, cur_len - trans_dur)
            if trans == "wipe":
                filters.extend(_feathered_wipe_filters(cur_lbl, f"sc{i}", cur_len, trans_dur,
                                                       width, height, fps, i, out_lbl))
            elif trans == "dip":
                filters.append(f"[{cur_lbl}][sc{i}]xfade=transition=fadeblack:duration={trans_dur:.6f}:offset={offset:.6f},fps={fps},settb=1/24000,setsar=1,format=yuv420p[{out_lbl}]")
            else:
                filters.append(f"[{cur_lbl}][sc{i}]xfade=transition=fade:duration={trans_dur:.6f}:offset={offset:.6f},fps={fps},settb=1/24000,setsar=1,format=yuv420p[{out_lbl}]")
            cur_len = offset + next_span
        cur_lbl = out_lbl

    captions = payload.get("captions")
    if captions is not None:
        if not isinstance(captions, dict):
            raise media.MediaError("字幕格式错误")
        expr = _caption_crop(captions.get("ranges"), round(duration * fps))
        stride = captions.get("stride")
        if type(stride) is not int or stride not in (112, 224) or (stride == 224 and len(captions["ranges"]) > 5):
            raise media.MediaError("字幕行高错误")
        image = _read_layer(captions.get("png"), 864, stride * (len(captions["ranges"]) + 1))
        path = work / "captions.png"
        path.write_bytes(image)
        idx = inputs.count("-i")
        inputs.extend(["-i", str(path)])
        # Repeat the decoded atlas, then select one strip by absolute frame number.
        filters.append(f"[{idx}:v]format=rgba,loop=loop=359:size=1:start=0,settb=1/24000,setpts=N/{fps}/TB,"
                       f"crop=864:{stride}:0:'{stride}*({expr})'[cues]")
        filters.append(f"[{cur_lbl}][cues]overlay=108:700:repeatlast=1[captioned]")
        cur_lbl = "captioned"

    frame = payload.get("frame")
    if frame is not None:
        if not isinstance(frame, dict) or frame.get("inset") not in (4, 6, 8):
            raise media.MediaError("画框留边无效")
        matte = _read_layer(frame.get("png"), width, height)
        path = work / "frame.png"
        path.write_bytes(matte)
        idx = inputs.count("-i")
        inputs.extend(["-i", str(path)])
        dx, dy = (2 * round(n * frame["inset"] / 200) for n in (width, height))
        filters.append(f"[{cur_lbl}]scale={width-2*dx}:{height-2*dy},pad={width}:{height}:{dx}:{dy},"
                       f"setsar=1[inset];[inset][{idx}:v]overlay=0:0:repeatlast=1[framed]")
        cur_lbl = "framed"

    target_frames = int(round(duration * fps))
    filters.append(
        f"[{cur_lbl}]fps={fps},tpad=stop_mode=clone:stop_duration=0.25,"
        f"trim=start_frame=0:end_frame={target_frames},setpts=N/{fps}/TB,format=yuv420p[vout]"
    )

    pcm_idx = inputs.count("-i")
    inputs.extend(["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(pcm_path)])

    v_args, nvenc_held = media.video_encoder_args(crf=18, cq=20, prefer_nvenc=True, preset_cpu="veryfast")
    try:
        filter_graph = ";".join(filters)
        if len(filter_graph) > 10000:
            fg_file = work / "edl_filter.txt"
            fg_file.write_text(filter_graph, encoding="utf-8")
            fg_args = ["-filter_complex_script", str(fg_file)]
        else:
            fg_args = ["-filter_complex", filter_graph]

        media.run([
            config.FFMPEG, "-y", "-hide_banner", "-v", "error", "-nostdin",
            *inputs, *fg_args,
            "-map", "[vout]", "-map", f"{pcm_idx}:a",
            "-t", f"{duration:.6f}", *v_args, "-pix_fmt", "yuv420p", "-r", str(fps),
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
            "-movflags", "+faststart", str(output),
        ], timeout=180)
    finally:
        media.release_nvenc_slot(nvenc_held)

    media.check_studio_output(output)


# ---------- GIF 导出（仅 15 秒短片，无声） ----------

def _gif_ladder(fps: float, width: int) -> list[tuple[float, int]]:
    """请求档位优先；体积超限时帧率与宽度各降一档（最多 4 次编码，末档为最小规格）。"""
    fps_index = GIF_FPS_CHOICES.index(fps)
    width_index = GIF_WIDTH_CHOICES.index(width)
    return [(GIF_FPS_CHOICES[max(0, fps_index - step)], GIF_WIDTH_CHOICES[max(0, width_index - step)])
            for step in range(max(fps_index, width_index) + 1)]


def _encode_gif(source: Path, output: Path, fps: float, width: int, timeout: int = 180) -> tuple[int, int] | None:
    """先全局生成 256 色调色板再量化，避免直接转 GIF 的明显色带；返回 GIF 画布尺寸。

    抖动取 bayer:bayer_scale=5：实测同样 15 秒短片比 sierra2_4a 体积小约 3/4、PSNR 反而更高，
    规则抖动图案更利于 LZW 压缩，10 MB 预算内可以保留更高的帧率与尺寸。
    """
    graph = (
        f"[0:v]fps={fps:g},scale={width}:-2:flags=lanczos,split[gp_src][gp_ref];"
        f"[gp_src]palettegen=max_colors=256:stats_mode=diff[gp_pal];"
        f"[gp_ref][gp_pal]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle"
    )
    media.run([
        config.FFMPEG, "-y", "-v", "error", "-nostdin", "-i", str(source),
        "-filter_complex", graph, "-loop", "0", str(output),
    ], timeout=timeout)
    if not output.is_file():
        return None
    with output.open("rb") as handle:
        header = handle.read(10)
    if len(header) < 10 or header[:6] not in (b"GIF87a", b"GIF89a"):
        return None
    return header[6] | header[7] << 8, header[8] | header[9] << 8


def export_gif(source: Path, output: Path, *, fps: float = GIF_DEFAULT_FPS,
               width: int = GIF_DEFAULT_WIDTH, max_bytes: int = GIF_MAX_BYTES) -> dict:
    """把已导出的 15 秒短片转成 GIF：调色板量化，体积超限时按档位自动降级。"""
    media.ensure_tools()
    if fps not in GIF_FPS_CHOICES:
        options = " / ".join(f"{item:g}" for item in GIF_FPS_CHOICES)
        raise media.MediaError(f"GIF 帧率不支持，请选择 {options} 帧/秒")
    if width not in GIF_WIDTH_CHOICES:
        options = " / ".join(str(item) for item in GIF_WIDTH_CHOICES)
        raise media.MediaError(f"GIF 尺寸不支持，请选择 {options} 宽度")
    if not source.is_file() or source.stat().st_size == 0:
        raise media.MediaError("短片数据为空，请重新导出")

    info = media.probe(source)
    if not info["width"] or not info["height"]:
        raise media.MediaError("未识别到视频画面，请先导出 15 秒短片")
    if info["duration"] > GIF_MAX_SOURCE_SECONDS:
        raise media.MediaError("GIF 仅支持 15 秒短片，长片请继续导出 MP4")

    deadline = time.monotonic() + 240.0
    for step_fps, step_width in _gif_ladder(fps, width):
        remaining = int(deadline - time.monotonic())
        if remaining < 5:
            output.unlink(missing_ok=True)
            raise media.MediaError("GIF 编码超时，请降低尺寸或帧率后重试")
        try:
            dims = _encode_gif(source, output, step_fps, step_width, timeout=min(180, remaining))
        except media.MediaError as exc:
            # ffmpeg 原始 stderr 不直接回显给用户；缺工具/超时等已有可读提示的原样上抛
            if isinstance(exc.__cause__, subprocess.CalledProcessError):
                raise media.MediaError("GIF 编码失败，请重试或降低尺寸与帧率") from exc
            raise
        if dims is None:
            continue
        size = output.stat().st_size
        if 0 < size <= max_bytes:
            return {
                "fps": step_fps,
                "width": dims[0],
                "height": dims[1],
                "bytes": size,
                "requestedFps": fps,
                "requestedWidth": width,
                "downgraded": (step_fps, step_width) != (fps, width),
            }

    output.unlink(missing_ok=True)
    limit_mb = max(1, max_bytes // 1_000_000)
    raise media.MediaError(f"GIF 体积超过 {limit_mb} MB 上限，请降低尺寸或帧率后重试")
