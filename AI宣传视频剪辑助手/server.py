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
from urllib.parse import quote, unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

from yanhu import analyze as analyze_mod  # noqa: E402
from yanhu import config, llm, media, menu_gen, narration, offline_speech, render, script_gen  # noqa: E402
from yanhu.http_base import SafeHandler  # noqa: E402
from yanhu.version import VERSION  # noqa: E402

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
                        return self.send_file(target, "image/webp")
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
            if path == "/api/studio/voice":
                metrics = {}
                wav = narration.synthesize(self.read_json(), metrics)
                return self._send(200, wav, "audio/wav", {"X-Voice-Info": json.dumps(metrics)})
            if path == "/api/studio/voice/cancel":
                return self.send_json(200, {"cancelled": narration.cancel(self.read_json().get("jobId"))})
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
                model = self.headers.get("X-Whisper-Model", "Basic")
                with tempfile.TemporaryDirectory(prefix="yanhu-upload-") as tmp:
                    source = Path(tmp) / "source"
                    self.read_body_to(source)
                    return self.send_json(200, offline_speech.transcribe_file(source, model))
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
        self._send(204, b"", "text/plain", {"Allow": "GET, POST, OPTIONS"})

    # ---------- API ----------

    def status_payload(self) -> dict:
        state = config.llm_state()
        return {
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

    def post_studio_film(self) -> None:
        # Fixed 15 s mono PCM followed by 360 browser-rendered JPEG frames.
        audio_bytes = 15 * 24000 * 2
        with tempfile.TemporaryDirectory(prefix="yanhu-studio-") as tmp:
            work = Path(tmp)
            source = work / "film.bin"
            self.read_body_to(source)
            with source.open("rb") as stream:
                (work / "mix.pcm").write_bytes(stream.read(audio_bytes))
                if stream.read(3) != b"\xff\xd8\xff":
                    raise media.MediaError("短片画面不完整，请重新导出")
            output = work / "film.mp4"
            media.check_studio_frames(source, audio_bytes)
            media.run([
                config.FFMPEG, "-v", "error", "-nostdin", "-xerror", "-f", "mjpeg", "-framerate", "24",
                "-skip_initial_bytes", str(audio_bytes), "-i", str(source),
                "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(work / "mix.pcm"),
                "-t", "15", "-c:v", "libx264", "-threads:v", "4", "-preset", "veryfast",
                "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                "-movflags", "+faststart", str(output),
            ])
            media.check_studio_output(output)
            return self.send_file(output, "video/mp4")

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
        if not session or not asset:
            raise media.MediaError("缺少会话或素材标识")
        length = self._content_length()
        if length > config.MAX_UPLOAD_BYTES:
            self.close_connection = True
        result = render.save_upload_stream(session, asset, filename, self.rfile, length)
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

    def get_render(self, path: str) -> None:
        parts = [item for item in path.split("/") if item]
        # /api/render/<id> 或 /api/render/<id>/file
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
        job = render.get(job_id)
        if not job:
            return self.send_error_json(404, "任务不存在")
        return self.send_json(200, {"ok": True, **job})


def presets_payload() -> dict:
    preset_path = config.DATA / "presets.json"
    if preset_path.exists():
        try:
            return json.loads(preset_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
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
