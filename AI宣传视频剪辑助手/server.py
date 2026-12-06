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
import mimetypes
import sys
import threading
import tempfile
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

from yanhu import analyze as analyze_mod  # noqa: E402
from yanhu import config, llm, media, menu_gen, offline_speech, render, script_gen  # noqa: E402

STATIC_SUFFIXES = {".html", ".css", ".js", ".mjs", ".json", ".svg", ".png", ".jpg", ".ico", ".webmanifest"}


def json_bytes(payload: dict) -> bytes:
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "YanhuWorkbench/0.4"
    protocol_version = "HTTP/1.1"

    # ---------- 基础工具 ----------

    def log_message(self, fmt: str, *args) -> None:  # 静默请求日志，保持控制台干净
        if "--verbose" in sys.argv:
            super().log_message(fmt, *args)

    def _send(self, status: int, body: bytes, content_type: str, extra: dict | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_file(self, path: Path, content_type: str, extra: dict | None = None) -> None:
        """分块发送媒体文件，避免成片整体读入内存。"""
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(path.stat().st_size))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            with path.open("rb") as source:
                while chunk := source.read(1024 * 1024):
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_json(self, status: int, payload: dict) -> None:
        self._send(status, json_bytes(payload), "application/json; charset=utf-8")

    def send_error_json(self, status: int, message: str) -> None:
        self.send_json(status, {"ok": False, "error": message})

    def read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return b""
        if length > config.MAX_UPLOAD_BYTES:
            raise media.MediaError(f"请求体超过 {config.MAX_UPLOAD_BYTES // (1024 * 1024)}MB 上限")
        chunks = []
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 1024 * 256))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def read_body_to(self, target: Path, limit: int | None = None) -> int:
        """把请求体分块写入磁盘，避免视频整体驻留内存。"""
        length = int(self.headers.get("Content-Length") or 0)
        maximum = limit or config.MAX_UPLOAD_BYTES
        if length <= 0:
            raise media.MediaError("上传内容为空")
        if length > maximum:
            self.close_connection = True
            raise media.MediaError(f"请求体超过 {maximum // (1024 * 1024)}MB 上限")
        written = 0
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("wb") as output:
            while written < length:
                chunk = self.rfile.read(min(length - written, 1024 * 1024))
                if not chunk:
                    break
                output.write(chunk)
                written += len(chunk)
        if written != length:
            target.unlink(missing_ok=True)
            raise media.MediaError("上传中断，请重新选择素材")
        return written

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length > config.MAX_JSON_BYTES:
            self.close_connection = True
            raise media.MediaError("JSON 请求体超过 2MB 上限")
        raw = self.read_body()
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
            self.require_same_origin()
            if path == "/api/finalize-recording":
                mime = self.headers.get("Content-Type", "").split(";")[0]
                if mime not in {"video/webm", "video/mp4"}:
                    raise media.MediaError("录屏格式需为 WebM 或 MP4")
                with tempfile.TemporaryDirectory(prefix="yanhu-capture-") as tmp:
                    source = Path(tmp) / "input"
                    self.read_body_to(source)
                    target = Path(tmp) / ("take.mp4" if mime == "video/mp4" else "take.webm")
                    media.run([config.FFMPEG, "-v", "error", "-i", str(source), "-map", "0:v:0",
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
        try:
            self.require_same_origin()
        except media.MediaError as exc:
            return self.send_error_json(403, str(exc))
        self._send(204, b"", "text/plain", {"Allow": "GET, POST, OPTIONS"})

    def require_same_origin(self) -> None:
        """拒绝来自其他网页的浏览器请求，命令行和同源页面不受影响。"""
        origin = self.headers.get("Origin", "").strip()
        if not origin:
            return
        origin_host = urlparse(origin).netloc.lower()
        request_host = self.headers.get("Host", "").lower()
        if not origin_host or origin_host != request_host:
            raise media.MediaError("拒绝跨站请求，请从工作台页面执行操作")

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
            "offlineModels": offline_speech.available_models(),
            "engine": state["engine"],
            "mockMode": config.MOCK,
            "ffmpeg": bool(config.FFMPEG),
            "font": bool(config.find_font()),
            "render": bool(config.FFMPEG),
            "version": "0.4.0",
        }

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
        length = int(self.headers.get("Content-Length") or 0)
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
    print("  盐火 · AI 宣传视频剪辑工作台  v0.4")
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
