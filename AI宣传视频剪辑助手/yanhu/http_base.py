"""HTTP 基础设施：安全响应、流式读写、同源校验和静态资源服务。"""

from __future__ import annotations

import json
import mimetypes
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, urlsplit

from . import config, media

STATIC_SUFFIXES = {".html", ".css", ".js", ".mjs", ".json", ".svg", ".png", ".jpg", ".ico", ".webmanifest"}


def json_bytes(payload: dict) -> bytes:
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


class SafeHandler(BaseHTTPRequestHandler):
    """业务路由可复用的最小安全处理器。"""

    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        if "--verbose" in sys.argv:
            super().log_message(fmt, *args)

    def security_headers(self, cache_control: str = "no-store") -> None:
        if cache_control:
            self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")

    def _send(self, status: int, body: bytes, content_type: str, extra: dict | None = None,
              *, cache_control: str = "no-store") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.security_headers(cache_control)
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            if body:
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_file(self, path: Path, content_type: str, extra: dict | None = None,
                  *, cache_control: str = "no-store") -> None:
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(path.stat().st_size))
        self.security_headers(cache_control)
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            with path.open("rb") as source:
                while chunk := source.read(1024 * 1024):
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_file_cached(self, path: Path, content_type: str, *,
                         cache_control: str = "public, max-age=60", extra: dict | None = None) -> None:
        st = path.stat()
        etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        headers = {"ETag": etag, **(extra or {})}
        inm = (self.headers.get("If-None-Match") or "").strip()
        if inm == etag or inm == "*":
            self.send_response(304)
            self.send_header("Content-Length", "0")
            self.security_headers(cache_control)
            for key, value in headers.items():
                self.send_header(key, value)
            self.end_headers()
            return
        self.send_file(path, content_type, headers, cache_control=cache_control)

    def send_json(self, status: int, payload: dict) -> None:
        self._send(status, json_bytes(payload), "application/json; charset=utf-8")

    def send_error_json(self, status: int, message: str) -> None:
        self.send_json(status, {"ok": False, "error": message})

    def _content_length(self) -> int:
        raw = (self.headers.get("Content-Length") or "").strip()
        if not raw:
            return 0
        try:
            length = int(raw)
        except ValueError as exc:
            raise media.MediaError("请求头 Content-Length 无效") from exc
        if length < 0:
            raise media.MediaError("请求头 Content-Length 无效")
        return length

    def _format_limit(self, maximum: int) -> str:
        if maximum >= 1024 * 1024:
            return f"{maximum // (1024 * 1024)}MB"
        return f"{max(1, maximum // 1024)}KB"

    def read_body(self) -> bytes:
        length = self._content_length()
        if length <= 0:
            return b""
        if length > config.MAX_UPLOAD_BYTES:
            raise media.MediaError(f"请求体超过 {self._format_limit(config.MAX_UPLOAD_BYTES)} 上限")
        chunks, remaining = [], length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 1024 * 256))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def read_body_to(self, target: Path, limit: int | None = None) -> int:
        length = self._content_length()
        maximum = limit or config.MAX_UPLOAD_BYTES
        if length <= 0:
            raise media.MediaError("上传内容为空")
        if length > maximum:
            self.close_connection = True
            raise media.MediaError(f"请求体超过 {self._format_limit(maximum)} 上限")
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

    def read_json(self, limit: int | None = None) -> dict:
        length = self._content_length()
        maximum = limit if limit is not None else config.MAX_JSON_BYTES
        if length > maximum:
            self.close_connection = True
            raise media.MediaError(f"JSON 请求体超过 {self._format_limit(maximum)} 上限")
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

    def require_local_host(self) -> None:
        if getattr(self.server, "allow_network", False):
            return
        host = (self.headers.get("Host") or "").strip()
        if not host:
            return
        try:
            hostname = (urlsplit(f"//{host}").hostname or "").lower()
        except ValueError as exc:
            raise media.MediaError("拒绝非本机 Host 访问") from exc
        if hostname not in {"127.0.0.1", "localhost", "::1"}:
            raise media.MediaError("拒绝非本机 Host 访问，如需局域网访问请显式开启 --allow-network")

    def require_same_origin(self) -> None:
        self.require_local_host()
        origin = self.headers.get("Origin", "").strip()
        if not origin:
            return
        parsed = urlparse(origin)
        if parsed.scheme not in {"http", "https"} or parsed.netloc.lower() != self.headers.get("Host", "").lower():
            raise media.MediaError("拒绝跨站请求，请从工作台页面执行操作")

    def serve_static(self, name: str) -> None:
        if not name or "\\" in name or any(part in {"", ".", ".."} for part in Path(name).parts):
            return self.send_error_json(404, "资源不存在")
        target = (config.WEB / name).resolve()
        try:
            target.relative_to(config.WEB.resolve())
        except ValueError:
            return self.send_error_json(404, "资源不存在")
        if not target.is_file() or target.suffix.lower() not in STATIC_SUFFIXES:
            return self.send_error_json(404, "资源不存在")
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix == ".js":
            content_type = "text/javascript; charset=utf-8"
        elif content_type.startswith("text/") or content_type.endswith("json"):
            content_type += "; charset=utf-8"
        self._send(200, target.read_bytes(), content_type)
