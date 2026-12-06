"""盐火 AI 宣传视频工作台 · 本地服务（纯标准库实现）。

设计目标：
- 零第三方依赖：只需 Python 3.10+ 与 ffmpeg，评委拿到压缩包即可运行；
- 只暴露 web/ 下的静态资源：源码、密钥、素材目录不通过 HTTP 可达；
- 所有 AI 能力都有本地回退，断网也能完整演示。

启动：python server.py [--port 4173] [--open]
"""

from __future__ import annotations

import argparse
import socket
import json
import shutil
from contextlib import contextmanager
import mimetypes
import sys
import threading
import tempfile
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

from yanhu import analyze as analyze_mod  # noqa: E402
from yanhu import config, llm, media, menu_gen, render, script_gen  # noqa: E402

if not config.API_ONLY:
    from yanhu import offline_speech

STATIC_SUFFIXES = {".html", ".css", ".js", ".mjs", ".json", ".svg", ".png", ".jpg", ".ico", ".webmanifest"}


def json_bytes(payload: dict) -> bytes:
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "YanhuWorkbench/0.8.0"
    protocol_version = "HTTP/1.1"

    # ---------- 基础工具 ----------

    def log_message(self, fmt: str, *args) -> None:  # 静默请求日志，保持控制台干净
        if "--verbose" in sys.argv:
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        super().end_headers()

    def _send(self, status: int, body: bytes, content_type: str, extra: dict | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except ConnectionError:
            pass

    def send_json(self, status: int, payload: dict) -> None:
        self._send(status, json_bytes(payload), "application/json; charset=utf-8")

    def send_error_json(self, status: int, message: str) -> None:
        self.send_json(status, {"ok": False, "error": message})

    def parse_request(self):
        if not super().parse_request():
            return False
        host = self.headers.get("Host", "")
        names = {"127.0.0.1", "localhost", "[::1]"}
        if getattr(self.server, "allow_network", False):
            address = self.connection.getsockname()[0]
            names.add(f"[{address}]" if ":" in address else address)
            names.add(self.server.server_name.lower())
        allowed = {f"{name}:{self.server.server_port}" for name in names}
        if self.server.server_port == 80:
            allowed.update(names)
        origin = self.headers.get("Origin")
        if host.lower() not in allowed or (origin and origin.lower() != "http://" + host.lower()):
            self.close_connection = True
            self.send_error_json(403, "请使用工作台所在地址访问")
            return False
        return True

    def body_length(self, limit):
        self.close_connection = True
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise media.MediaError("请求长度无效")
        if self.headers.get("Transfer-Encoding") or not 0 <= length <= limit:
            raise media.MediaError(f"请求长度无效或超过 {limit // (1024 * 1024)} MiB")
        return length

    @contextmanager
    def uploaded_file(self):
        remaining = self.body_length(config.MAX_UPLOAD_BYTES)
        if not remaining:
            raise media.MediaError("上传内容为空")
        with tempfile.TemporaryDirectory(dir=config.WORK) as tmp:
            source = Path(tmp) / "upload"
            with source.open("wb") as output:
                while remaining:
                    chunk = self.rfile.read(min(remaining, 256 * 1024))
                    if not chunk:
                        raise media.MediaError("上传中断，请重试")
                    output.write(chunk)
                    remaining -= len(chunk)
            yield source

    def send_file(self, path, mime, extra=None):
        with path.open("rb") as source:
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(path.stat().st_size))
            for key, value in (extra or {}).items():
                self.send_header(key, value)
            self.end_headers()
            try:
                shutil.copyfileobj(source, self.wfile, 256 * 1024)
            except ConnectionError:
                pass

    def read_json(self) -> dict:
        length = self.body_length(config.MAX_JSON_BYTES)
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise media.MediaError("请求体不完整")
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8", "replace"))
        except json.JSONDecodeError as exc:
            raise media.MediaError("请求体不是合法 JSON") from exc
        if not isinstance(data, dict):
            raise media.MediaError("请求体必须是 JSON 对象")
        return data

    # ---------- 路由 ----------

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            if path == "/api/status":
                return self.send_json(200, self.status_payload())
            if path == "/api/presets":
                return self.send_json(200, presets_payload())
            if path.startswith("/api/render/"):
                return self.get_render(path)
            if path in ("/", "/index.html"):
                return self.serve_static("index.html")
            return self.serve_static(unquote(path.lstrip("/")))
        except media.MediaError as exc:
            return self.send_error_json(400, str(exc))
        except Exception as exc:  # noqa: BLE001
            return self.send_error_json(500, f"服务异常：{exc}")

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            if path == "/api/finalize-recording":
                mime = self.headers.get("Content-Type", "").split(";")[0]
                if mime not in {"video/webm", "video/mp4"}:
                    raise media.MediaError("录屏格式需为 WebM 或 MP4")
                with self.uploaded_file() as source:
                    result = media.finish_recording(source, mime, self.headers)
                    return self.send_file(result, "video/mp4" if result.suffix == ".mp4" else "video/webm")
            if path == "/api/transcript":
                if not config.TRANSCRIBE_KEY or not config.TRANSCRIBE_URL:
                    return self.send_error_json(400, "请先配置字幕 API 地址和密钥")
                with self.uploaded_file() as source:
                    audio = media.extract_audio(source, source.parent)
                    if not audio:
                        raise media.MediaError("未能提取音轨，请检查素材和 FFmpeg")
                    result = llm.transcribe(audio)
                    return self.send_json(200, {"ok": True, "model": "字幕 API", **result})
            if path == "/api/offline-transcript" and not config.API_ONLY:
                model = self.headers.get("X-Whisper-Model", "Basic")
                with self.uploaded_file() as source:
                    return self.send_json(200, offline_speech.transcribe(source, model))
            if path == "/api/waveform":
                with self.uploaded_file() as source:
                    return self.send_json(200, {"peaks": media.waveform(source)})
            if path == "/api/analyze":
                return self.post_analyze()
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
            return self.send_error_json(500, f"服务异常：{exc}")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(204, b"", "text/plain", {"Allow": "GET, POST, OPTIONS"})

    # ---------- 静态资源 ----------

    def serve_static(self, name: str) -> None:
        if not name or "/" in name or "\\" in name or ".." in name:
            return self.send_error_json(404, "资源不存在")
        target = (config.WEB / name).resolve()
        if not str(target).startswith(str(config.WEB.resolve())) or not target.is_file():
            return self.send_error_json(404, "资源不存在")
        if target.suffix.lower() not in STATIC_SUFFIXES:
            return self.send_error_json(404, "资源不存在")
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix == ".js":
            content_type = "text/javascript; charset=utf-8"
        elif content_type.startswith("text/") or content_type.endswith("json"):
            content_type += "; charset=utf-8"
        self._send(200, target.read_bytes(), content_type)

    # ---------- API ----------

    def status_payload(self) -> dict:
        state = config.llm_state()
        return {
            "ok": True,
            "aiConfigured": state["configured"],
            "offlineModels": [] if config.API_ONLY else offline_speech.available_models(),
            "apiOnly": config.API_ONLY,
            "cloudSpeech": bool(config.TRANSCRIBE_KEY and config.TRANSCRIBE_URL),
            "engine": state["engine"],
            "mockMode": config.MOCK,
            "ffmpeg": bool(config.FFMPEG),
            "font": bool(config.find_font()),
            "render": bool(config.FFMPEG),
            "version": "0.8.0",
        }

    def post_analyze(self) -> None:
        filename = unquote(self.headers.get("X-Filename", "upload.mp4"))
        context = unquote(self.headers.get("X-Project-Context", ""))[:1000]
        with self.uploaded_file() as source:
            result = analyze_mod.analyze(source, filename, context)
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
        length = self.body_length(config.MAX_UPLOAD_BYTES)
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
        if len(parts) > 3:
            kind = parts[3]
            output = render.output_path(job_id)
            if not output or len(parts) != 4 or kind not in {"preview", "file", "poster", "gif"}:
                return self.send_error_json(404, "找不到对应成片")
            if kind == "preview":
                return self.send_file(output, "video/mp4")
            if kind == "file":
                return self.send_file(output, "video/mp4", {
                    "Content-Disposition": f'attachment; filename="yanhu-{job_id}.mp4"'
                })
            with tempfile.TemporaryDirectory(dir=config.WORK) as tmp:
                if kind == "gif":
                    target = Path(tmp) / "preview.gif"
                    filters = ("fps=10,scale=480:480:force_original_aspect_ratio=decrease,"
                               "split[a][b];[a]palettegen[p];[b][p]paletteuse")
                    args = ["-t", "6", "-vf", filters, "-loop", "0"]
                    mime = "image/gif"
                else:
                    target = Path(tmp) / "poster.png"
                    args = ["-vf", "thumbnail=15", "-frames:v", "1"]
                    mime = "image/png"
                media.run([config.FFMPEG, "-v", "error", "-i", str(output), "-an", *args, str(target)])
                return self.send_file(target, mime, {
                    "Content-Disposition": f'attachment; filename="yanhu-{job_id}-{target.name}"'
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
    parser.add_argument("--allow-network", action="store_true", help="允许在可信局域网演示")
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost", "::1"} and not args.allow_network:
        parser.error("非本机监听须显式指定 --allow-network")

    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:  # noqa: BLE001
        pass

    removed = render.cleanup()
    state = config.llm_state()
    display_host = f"[{args.host}]" if ":" in args.host else args.host
    url = f"http://{display_host}:{args.port}"

    httpd = None
    try:
        server_class = ThreadingHTTPServer
        if ":" in args.host:
            class IPv6Server(ThreadingHTTPServer):
                address_family = socket.AF_INET6
            server_class = IPv6Server
        httpd = server_class((args.host, args.port), Handler)
        httpd.allow_network = args.allow_network
    except OSError as exc:
        print(f"\n端口 {args.port} 无法使用：{exc}")
        print(f"可能已有一个工作台在运行，直接访问 {url} 即可；或用 --port 换一个端口。")
        raise SystemExit(1) from exc
    httpd.daemon_threads = True

    print("=" * 58)
    print("  盐火 · AI 宣传视频剪辑工作台  v0.8.0")
    print("=" * 58)
    print(f"  地址      {url}")
    print(f"  内容引擎  {state['engine']}（{state['reason']}）")
    print(f"  ffmpeg    {config.FFMPEG or '未找到（MP4 渲染与语义分析不可用）'}")
    print(f"  字幕字体  {config.find_font() or '未找到中文字体'}")
    if removed:
        print(f"  已清理    {removed} 个过期素材会话或渲染任务")
    print("  Ctrl+C 退出")
    print("=" * 58, flush=True)

    if args.open:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    cleanup_stop = threading.Event()
    threading.Thread(target=render.cleanup_loop, args=(cleanup_stop,), daemon=True).start()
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
