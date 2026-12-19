"""盐火 AI 宣传视频工作台 · 本地服务（纯标准库实现）。

设计目标：
- 零第三方依赖：只需 Python 3.10+ 与 ffmpeg，评委拿到压缩包即可运行；
- 只暴露 web/ 下的静态资源：源码、密钥、素材目录不通过 HTTP 可达；
- 所有 AI 能力都有本地回退，断网也能完整演示。

启动：python server.py [--port 4173] [--open]
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
import tempfile
import time
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

from yanhu import analyze as analyze_mod  # noqa: E402
from yanhu import config, llm, media, menu_gen, narration, offline_speech, render, script_gen, studio_export  # noqa: E402
from yanhu.http_base import SafeHandler, json_bytes  # noqa: E402
from yanhu.version import VERSION  # noqa: E402

_STATUS_TTL = 5.0
_STATUS_LOCK = threading.Lock()
_STATUS_CACHE: tuple[float, dict] | None = None
_PRESETS_LOCK = threading.Lock()
_PRESETS_CACHE: tuple[tuple[int, int] | None, dict] = (None, {"ok": True, "presets": [], "brand": {}, "stores": []})

STUDIO_IMAGES = {
    "seal": "heshiliu-gold-logo.webp",
    "court": "stores/store-courtyard.webp",
    "zigong": "stores/store-zigong.webp",
    "soup": "dishes-studio/steaming-mushroom-bamboo-soup.webp",
    "table": "dishes-studio/flambe-braised-pork-belly.webp",
    "door": "stores/store-wood-door.webp",
    "kitchen": "dishes-studio/red-broth-chopstick-lift.webp",
    "store": "stores/store-yazhouwan.webp",
    "pork": "dishes-studio/braised-pork-belly-clean.webp",
    "garden": "stores/store-shiyuan-gate.webp",
}


class Handler(SafeHandler):
    server_version = f"YanhuWorkbench/{VERSION}"
    protocol_version = "HTTP/1.1"

    # ---------- 路由 ----------

    def do_HEAD(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        try:
            self.require_local_host()
            if parsed.path == "/api/upload":
                qs = parse_qs(parsed.query)
                session = (qs.get("session", [""])[0] or unquote(self.headers.get("X-Session", ""))).strip()
                content_hash = (qs.get("hash", [""])[0] or self.headers.get("X-Content-Hash", "")).strip()
                asset_id = render.find_by_hash(session, content_hash) if (session and content_hash) else None
                if asset_id:
                    self._send(200, b"", "application/json; charset=utf-8", {"X-Asset-Id": asset_id})
                else:
                    self._send(404, b"", "application/json; charset=utf-8")
                return
            self._send(404, b"", "application/json; charset=utf-8")
        except media.MediaError:
            self._send(400, b"", "application/json; charset=utf-8")
        except Exception as exc:  # noqa: BLE001
            print(f"[HEAD {parsed.path}] {type(exc).__name__}: {exc}", flush=True)
            self._send(500, b"", "application/json; charset=utf-8")

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            self.require_local_host()
            if path == "/api/status":
                return self.send_json(200, self.status_payload())
            if path == "/api/presets":
                return self.send_json(200, presets_payload())
            if path.startswith("/api/studio/image/"):
                image = STUDIO_IMAGES.get(path.removeprefix("/api/studio/image/"))
                assets = (config.ROOT.parent / "public" / "assets-webp").resolve()
                if image:
                    target = (assets / image).resolve()
                    if target.is_relative_to(assets) and target.is_file():
                        return self.send_file_cached(target, "image/webp", cache_control="public, max-age=60")
                return self.send_error_json(404, "可从本机选择照片替换此镜头")
            if path.startswith("/api/render/"):
                return self.get_render(path)
            if path in ("/", "/index.html"):
                return self.serve_static("index.html")
            return self.serve_static(unquote(path.lstrip("/")))
        except media.MediaError as exc:
            return self.send_error_json(400, str(exc))
        except Exception as exc:  # noqa: BLE001
            print(f"[GET {path}] {type(exc).__name__}: {exc}", flush=True)
            return self.send_error_json(500, "服务内部异常，请稍后重试")

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            self.require_same_origin()
            if path == "/api/studio/film":
                return self.post_studio_film()
            if path == "/api/studio/film-mux":
                return self.post_studio_film_mux()
            if path == "/api/studio/film-edl":
                return self.post_studio_film_edl()
            if path == "/api/studio/gif":
                return self.post_studio_gif()
            if path == "/api/studio/voice":
                metrics = {}
                wav = narration.synthesize(self.read_json(), metrics)
                return self._send(200, wav, "audio/wav", {"X-Voice-Info": json.dumps(metrics)})
            if path == "/api/studio/voice/cancel":
                return self.send_json(200, {"cancelled": narration.cancel(self.read_json().get("jobId"))})
            if path == "/api/studio/voice/unload":
                return self.send_json(200, {"ok": True, "unloaded": narration.unload()})
            if path == "/api/studio/audition":
                with tempfile.TemporaryDirectory(prefix="yanhu-voice-") as tmp:
                    source = Path(tmp) / "voice.pcm"
                    self.read_body_to(source, limit=15 * 24000 * 2)
                    pcm, levels = narration.audition(source)
                    return self._send(200, pcm, "application/octet-stream", {"X-Levels": json.dumps(levels)})
            if path == "/api/finalize-recording":
                mime = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
                if mime not in {"video/webm", "video/mp4"}:
                    raise media.MediaError("录屏格式需为 WebM 或 MP4")
                with tempfile.TemporaryDirectory(prefix="yanhu-capture-") as tmp:
                    source = Path(tmp) / "input"
                    self.read_body_to(source)
                    target = Path(tmp) / ("take.mp4" if mime == "video/mp4" else "take.webm")
                    media.run([config.FFMPEG, "-nostdin", "-v", "error", "-i", str(source), "-map", "0:v:0",
                               "-map", "0:a:0?", "-c", "copy", str(target)])
                    return self.send_file(target, mime)
            if path == "/api/offline-transcript":
                return self.post_offline_transcript()
            if path == "/api/analyze":
                return self.post_analyze()
            if path == "/api/interview":
                body = self.read_json()
                result = analyze_mod.interview_excerpts(body.get("text"), cloud=body.get("cloud") is True)
                return self.send_json(200, result)
            if path == "/api/script":
                return self.post_script()
            if path == "/api/menu":
                return self.post_menu()
            if path == "/api/upload":
                return self.post_upload()
            if path == "/api/render/batch":
                return self.post_render_batch()
            if path == "/api/render":
                return self.post_render()
            return self.send_error_json(404, "接口不存在")
        except media.MediaError as exc:
            return self.send_error_json(400, str(exc))
        except llm.LLMError as exc:
            return self.send_error_json(502, str(exc))
        except Exception as exc:  # noqa: BLE001
            print(f"[POST {path}] {type(exc).__name__}: {exc}", flush=True)
            return self.send_error_json(500, "服务内部异常，请稍后重试")

    def do_OPTIONS(self) -> None:  # noqa: N802
        try:
            self.require_same_origin()
        except media.MediaError as exc:
            return self.send_error_json(403, str(exc))
        self._send(204, b"", "text/plain", {"Allow": "GET, HEAD, POST, OPTIONS"})

    # ---------- API ----------

    def status_payload(self) -> dict:
        global _STATUS_CACHE
        now = time.monotonic()
        with _STATUS_LOCK:
            if _STATUS_CACHE is not None and now - _STATUS_CACHE[0] < _STATUS_TTL:
                return _STATUS_CACHE[1]
        state = config.llm_state()
        payload = {
            "ok": True,
            "aiConfigured": state["configured"],
            "offlineModels": offline_speech.available_models(),
            "narration": narration.available(),
            "voiceEngines": narration.capabilities(),
            "offlineSpeech": offline_speech.source_label(),
            "engine": state["engine"],
            "mockMode": config.MOCK,
            "ffmpeg": bool(config.FFMPEG),
            "font": bool(config.find_font()),
            "render": bool(config.FFMPEG),
            "version": VERSION,
        }
        with _STATUS_LOCK:
            _STATUS_CACHE = (time.monotonic(), payload)
        return payload

    def _studio_size(self) -> tuple[int, int]:
        try:
            width = int((self.headers.get("X-Width") or str(studio_export.DEFAULT_WIDTH)).strip())
            height = int((self.headers.get("X-Height") or str(studio_export.DEFAULT_HEIGHT)).strip())
        except ValueError as exc:
            raise media.MediaError("短片尺寸请求头无效") from exc
        return studio_export.studio_size(width, height)

    def _drain_body(self, length: int) -> None:
        remaining = min(max(0, length), config.MAX_UPLOAD_BYTES)
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 256 * 1024))
            if not chunk:
                break
            remaining -= len(chunk)

    def post_studio_film(self) -> None:
        # Tier 1: Stream 15s PCM + 360 JPEG frames straight into ffmpeg pipe:0 with in-flight validation.
        length = self._content_length()
        if length <= 0:
            raise media.MediaError("上传内容为空")
        if length > config.MAX_UPLOAD_BYTES:
            self.close_connection = True
            raise media.MediaError(f"请求体超过 {self._format_limit(config.MAX_UPLOAD_BYTES)} 上限")
        try:
            width, height = self._studio_size()
        except media.MediaError:
            self._drain_body(length)
            raise
        with tempfile.TemporaryDirectory(prefix="yanhu-studio-") as tmp:
            output = Path(tmp) / "film.mp4"
            studio_export.export_mjpeg_stream(self.rfile, length, output, width=width, height=height)
            return self.send_file(output, "video/mp4")

    def post_studio_film_mux(self) -> None:
        # Tier 2: WebCodecs Annex-B H.264 + PCM -> zero video re-encode (-c:v copy).
        length = self._content_length()
        if length <= 0:
            raise media.MediaError("上传内容为空")
        if length > config.MAX_UPLOAD_BYTES:
            self.close_connection = True
            raise media.MediaError(f"请求体超过 {self._format_limit(config.MAX_UPLOAD_BYTES)} 上限")
        try:
            try:
                audio_bytes = int((self.headers.get("X-Audio-Bytes") or str(studio_export.DEFAULT_AUDIO_BYTES)).strip())
                fps = int((self.headers.get("X-Fps") or str(studio_export.DEFAULT_FPS)).strip())
            except ValueError as exc:
                raise media.MediaError("封装请求头参数无效") from exc
            width, height = self._studio_size()
        except media.MediaError:
            self._drain_body(length)
            raise
        with tempfile.TemporaryDirectory(prefix="yanhu-mux-") as tmp:
            output = Path(tmp) / "film.mp4"
            studio_export.export_mux_stream(self.rfile, length, output, audio_bytes=audio_bytes, fps=fps,
                                            width=width, height=height)
            return self.send_file(output, "video/mp4")

    def post_studio_film_edl(self) -> None:
        # Tier 3: Declarative JSON EDL (up to 24MB for PCM + 5 transparent overlay PNGs).
        payload = self.read_json(limit=24 * 1024 * 1024)
        assets = (config.ROOT.parent / "public" / "assets-webp").resolve()
        with tempfile.TemporaryDirectory(prefix="yanhu-edl-") as tmp:
            output = Path(tmp) / "film.mp4"
            studio_export.export_edl(payload, output, studio_images=STUDIO_IMAGES, assets_root=assets)
            return self.send_file(output, "video/mp4")

    def post_studio_gif(self) -> None:
        # 15 秒短片 MP4 -> GIF：调色板量化，体积超过 10 MB 时自动降档。
        # 先读完请求体再校验参数：否则非法参数的 400 响应会被客户端仍在上传的字节打断
        with tempfile.TemporaryDirectory(prefix="yanhu-gif-") as tmp:
            source = Path(tmp) / "film.mp4"
            self.read_body_to(source)
            try:
                fps = float((self.headers.get("X-Gif-Fps") or str(studio_export.GIF_DEFAULT_FPS)).strip())
                width = int((self.headers.get("X-Gif-Width") or str(studio_export.GIF_DEFAULT_WIDTH)).strip())
            except ValueError as exc:
                raise media.MediaError("GIF 参数无效，请重新选择帧率与尺寸") from exc
            output = Path(tmp) / "film.gif"
            info = studio_export.export_gif(source, output, fps=fps, width=width)
            return self.send_file(output, "image/gif", {"X-Gif-Info": json.dumps(info)})

    def post_offline_transcript(self) -> None:
        model = self.headers.get("X-Whisper-Model", "Basic")
        session = unquote(self.headers.get("X-Session", "")).strip()
        asset = unquote(self.headers.get("X-Asset", "")).strip()
        length = self._content_length()
        if session and asset and length == 0:
            safe_asset = render._safe(asset, 40)
            target = next((render.session_dir(session) / "media").glob(f"{safe_asset}.*"), None)
            if target is None or not target.is_file():
                raise media.MediaError("会话素材不存在，请重新选择视频")
            return self.send_json(200, offline_speech.transcribe_file(target, model))
        with tempfile.TemporaryDirectory(prefix="yanhu-upload-") as tmp:
            source = Path(tmp) / "source"
            self.read_body_to(source)
            return self.send_json(200, offline_speech.transcribe_file(source, model))

    def post_analyze(self) -> None:
        filename = unquote(self.headers.get("X-Filename", "upload.mp4"))
        context = unquote(self.headers.get("X-Project-Context", ""))[:1000]
        with tempfile.TemporaryDirectory(prefix="yanhu-upload-") as tmp:
            source = Path(tmp) / "source"
            self.read_body_to(source)
            result = analyze_mod.analyze_file(source, filename, context)
            return self.send_json(200, result)

    def post_script(self) -> None:
        payload = self.read_json()
        brief = payload.get("brief") or {}
        brand = payload.get("brand") or {}
        store = payload.get("store") or {}
        if not isinstance(brief, dict) or not isinstance(brand, dict) or not isinstance(store, dict):
            raise media.MediaError("brief / brand / store 必须是对象")
        result = script_gen.build(brief, brand, store)
        result["ok"] = True
        return self.send_json(200, result)

    def post_menu(self) -> None:
        payload = self.read_json()
        brand = payload.get("brand") or {}
        store = payload.get("store") or {}
        dishes = payload.get("dishes") or []
        if not isinstance(dishes, list) or not dishes:
            raise media.MediaError("请先填写至少一道菜品")
        dishes = [dish for dish in dishes if isinstance(dish, dict) and (dish.get("name") or "").strip()]
        if not dishes:
            raise media.MediaError("菜品名称不能为空")
        result = menu_gen.build(brand if isinstance(brand, dict) else {}, store if isinstance(store, dict) else {}, dishes)
        result["ok"] = True
        return self.send_json(200, result)

    def post_upload(self) -> None:
        session = unquote(self.headers.get("X-Session", "")).strip()
        asset = unquote(self.headers.get("X-Asset", "")).strip()
        filename = unquote(self.headers.get("X-Filename", "clip.mp4"))
        content_hash = (self.headers.get("X-Content-Hash") or "").strip()
        if not session or not asset:
            raise media.MediaError("缺少会话或素材标识")
        length = self._content_length()
        if length > config.MAX_UPLOAD_BYTES:
            self.close_connection = True
        result = render.save_upload_stream(session, asset, filename, self.rfile, length, content_hash=content_hash)
        result["ok"] = True
        return self.send_json(200, result)

    def post_render(self) -> None:
        payload = self.read_json()
        if not config.FFMPEG:
            raise media.MediaError("未找到 ffmpeg，无法渲染 MP4")
        clips = payload.get("clips") or []
        if not isinstance(clips, list) or not clips:
            raise media.MediaError("时间线为空，请先在剪辑台生成片段再渲染")
        if not payload.get("session"):
            raise media.MediaError("缺少会话标识，请重新导入素材")
        job = render.start(payload)
        return self.send_json(200, {"ok": True, **job})

    def post_render_batch(self) -> None:
        payload = self.read_json()
        if not config.FFMPEG:
            raise media.MediaError("未找到 ffmpeg，无法渲染 MP4")
        session = str(payload.get("session") or "").strip()
        jobs_spec = payload.get("jobs") or []
        jobs = render.start_batch(session, jobs_spec)
        return self.send_json(200, {"ok": True, "jobs": jobs})

    def get_render(self, path: str) -> None:
        parts = [item for item in path.split("/") if item]
        # /api/render/<id> 或 /api/render/<id>/file 或 /api/render/<id>/events
        if len(parts) < 3:
            return self.send_error_json(404, "任务不存在")
        job_id = parts[2]
        if len(parts) >= 4 and parts[3] == "file":
            output = render.output_path(job_id)
            if not output:
                return self.send_error_json(404, "成片尚未生成")
            # HTTP 头只能携带 ASCII，中文文件名必须走 RFC 5987 的 filename*
            encoded = quote(f"盐火成片-{job_id}.mp4")
            return self.send_file(output, "video/mp4", {
                "Content-Disposition": f"attachment; filename=\"yanhu-{job_id}.mp4\"; filename*=UTF-8''{encoded}",
            })
        if len(parts) >= 4 and parts[3] == "events":
            return self._stream_render_events(job_id)
        job = render.get(job_id)
        if not job:
            return self.send_error_json(404, "任务不存在")
        return self.send_json(200, {"ok": True, **job})

    def _stream_render_events(self, job_id: str) -> None:
        job, seq = render.wait_job_update(job_id, 0, timeout=0.0)
        if not job:
            return self.send_error_json(404, "任务不存在")
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.security_headers("no-cache")
        self.end_headers()
        try:
            self.wfile.write(b"data: " + json_bytes({"ok": True, **job}) + b"\n\n")
            self.wfile.flush()
            while job.get("status") in {"queued", "running"}:
                nxt, new_seq = render.wait_job_update(job_id, seq, timeout=15.0)
                if not nxt:
                    break
                if new_seq != seq:
                    seq = new_seq
                    job = nxt
                    self.wfile.write(b"data: " + json_bytes({"ok": True, **job}) + b"\n\n")
                else:
                    self.wfile.write(b": keepalive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass


def presets_payload() -> dict:
    global _PRESETS_CACHE
    preset_path = config.DATA / "presets.json"
    try:
        st = preset_path.stat()
        key: tuple[int, int] | None = (st.st_mtime_ns, st.st_size)
    except OSError:
        key = None
    with _PRESETS_LOCK:
        if key is not None and _PRESETS_CACHE[0] == key:
            return _PRESETS_CACHE[1]
    if key is not None:
        try:
            parsed = json.loads(preset_path.read_text(encoding="utf-8"))
            with _PRESETS_LOCK:
                _PRESETS_CACHE = (key, parsed)
            return parsed
        except (OSError, json.JSONDecodeError):
            pass
    return {"ok": True, "presets": [], "brand": {}, "stores": []}


def main() -> None:
    parser = argparse.ArgumentParser(description="盐火 AI 宣传视频工作台")
    parser.add_argument("--port", type=int, default=config.DEFAULT_PORT)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--allow-network", action="store_true",
                        help="明确允许监听非本机地址（无用户登录，仅限可信局域网）")
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    if args.host not in {"127.0.0.1", "localhost", "::1"} and not args.allow_network:
        parser.error("非本机监听必须同时使用 --allow-network；请仅在可信局域网中使用")

    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:  # noqa: BLE001
        pass

    removed = render.cleanup_all()
    state = config.llm_state()
    url = f"http://{args.host}:{args.port}"

    httpd = None
    try:
        httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as exc:
        print(f"\n端口 {args.port} 无法使用：{exc}")
        print(f"可能已有一个工作台在运行，直接访问 {url} 即可；或用 --port 换一个端口。")
        raise SystemExit(1) from exc
    httpd.daemon_threads = True
    httpd.allow_network = bool(args.allow_network)

    print("=" * 58)
    print(f"  盐火 · AI 宣传视频剪辑工作台  v{VERSION}")
    print("=" * 58)
    print(f"  地址      {url}")
    print(f"  内容引擎  {state['engine']}（{state['reason']}）")
    print(f"  ffmpeg    {config.FFMPEG or '未找到（MP4 渲染与语义分析不可用）'}")
    print(f"  字幕字体  {config.find_font() or '未找到中文字体'}")
    if removed:
        print(f"  已清理    {removed} 个过期渲染任务")
    print("  Ctrl+C 退出")
    print("=" * 58, flush=True)

    if args.open:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    cleanup_stop = threading.Event()
    cleanup_thread = threading.Thread(
        target=render.cleanup_loop, args=(cleanup_stop,), daemon=True, name="yanhu-cleanup"
    )
    cleanup_thread.start()
    if config.FFMPEG:
        threading.Thread(target=media.nvenc_available, daemon=True, name="yanhu-nvenc-probe").start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n正在退出…")
    finally:
        cleanup_stop.set()
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
