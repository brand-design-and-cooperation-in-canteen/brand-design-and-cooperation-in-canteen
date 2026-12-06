"""最小化的大模型客户端：只用标准库，不依赖 openai SDK。

设计原则：
1. 没有密钥 / mock 模式 / 调用失败时，一律回退到本地规则引擎，绝不让演示中断；
2. 只接受 JSON 输出，解析失败时降级而不是抛给前端；
3. 密钥永远只存在于后端环境变量，不写日志、不回传浏览器。
"""

from __future__ import annotations

import json
import math
import uuid
from pathlib import Path
import re
import urllib.error
import urllib.request

from . import config


class LLMError(RuntimeError):
    pass


def available() -> bool:
    return bool(config.API_KEY) and not config.MOCK


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_client = urllib.request.build_opener(_NoRedirect())


def _post(payload: dict, timeout: int = 120) -> dict:
    auth = {"Authorization": f"Bearer {config.API_KEY}"}
    if config.API_ROUTE == "/messages":
        auth = {"x-api-key": config.API_KEY, "anthropic-version": "2023-06-01"}
    request = urllib.request.Request(
        config.API_BASE + config.API_ROUTE,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            **auth,
        },
        method="POST",
    )
    try:
        with _client.open(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        detail = exc.read(8192).decode("utf-8", "replace").lower()
        if exc.code in (400, 422):
            optional = [field for field in ("response_format", "temperature")
                        if field in payload and field in detail]
            if optional:
                return _post({k: v for k, v in payload.items() if k not in optional}, timeout)
        reason = {401: "请核对 API Key", 403: "请核对模型权限", 404: "请核对服务地址和模型名",
                  429: "服务限流或额度不足"}.get(exc.code, "请核对模型及接口能力")
        raise LLMError(f"模型服务返回 {exc.code}，{reason}") from exc
    except (ValueError, UnicodeError) as exc:
        raise LLMError("请核对 Base URL，服务需返回 JSON") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise LLMError(f"无法连接模型接口：{exc}") from exc


def _generate(system: str, user: str | list[dict], model: str, temperature: float) -> dict:
    if not available():
        raise LLMError("未配置模型密钥")
    route = config.API_ROUTE
    content = user
    if isinstance(user, list) and route != "/chat/completions":
        content = []
        for block in user:
            if block["type"] == "text":
                kind = "input_text" if route == "/responses" else "text"
                content.append({"type": kind, "text": block["text"]})
            elif route == "/responses":
                image = block["image_url"]
                content.append({"type": "input_image", "image_url": image["url"],
                                "detail": image.get("detail", "auto")})
            else:
                prefix, encoded = block["image_url"]["url"].split(",", 1)
                content.append({"type": "image", "source": {"type": "base64",
                                "media_type": prefix[5:].split(";")[0], "data": encoded}})
    messages = [{"role": "user", "content": content}]
    if route == "/responses":
        payload = {"model": model, "input": messages, "store": False, "stream": False}
        if system:
            payload["instructions"] = system
    elif route == "/messages":
        payload = {"model": model, "messages": messages, "max_tokens": 4096}
        if system:
            payload["system"] = system
    else:
        payload = {"model": model, "messages": messages, "temperature": temperature}
        if system:
            messages.insert(0, {"role": "system", "content": system})
            payload["response_format"] = {"type": "json_object"}
    data = _post(payload)
    try:
        if route == "/responses":
            text = data.get("output_text") or [part for item in data["output"] if item.get("type") == "message"
                                                for part in item["content"] if part.get("type") == "output_text"]
        elif route == "/messages":
            text = [part for part in data["content"] if part.get("type") == "text"]
        else:
            text = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise LLMError("模型返回结构异常") from exc
    return parse_json_text(text or "")


def json_chat(system: str, user: str, model: str | None = None, temperature: float = 0.7) -> dict:
    return _generate(system, user, model or config.TEXT_MODEL, temperature)


def vision_chat(content: list[dict], model: str | None = None) -> dict:
    """多模态调用：content 由文本与 data URL 图片块组成。"""
    return _generate("", content, model or config.VISION_MODEL, 0.2)


def parse_json_text(text: str) -> dict:
    if isinstance(text, list):
        text = "".join(block["text"] for block in text if isinstance(block, dict)
                       and isinstance(block.get("text"), str))
    if not isinstance(text, str):
        raise LLMError("模型返回的内容不是文本")
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.I | re.S)
    try:
        result = json.loads(cleaned)
        if not isinstance(result, dict):
            raise LLMError("模型结果应为 JSON 对象")
        return result
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, flags=re.S)
        if not match:
            raise LLMError("模型没有返回可解析的 JSON")
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError as exc:
            raise LLMError("模型返回的 JSON 无法解析") from exc


def transcribe(path, model: str | None = None, timeout: int = 240) -> dict:
    """语音转写。标准库实现 multipart/form-data，避免依赖 requests。"""
    if not config.TRANSCRIBE_URL or not config.TRANSCRIBE_KEY:
        raise LLMError("请配置转写地址 AI_TRANSCRIBE_URL 和对应密钥 AI_TRANSCRIBE_KEY")
    path = Path(path)
    boundary = "----yanhu" + uuid.uuid4().hex
    body = bytearray()
    for name, value in (
        ("model", model or config.TRANSCRIBE_MODEL),
        ("response_format", "verbose_json"),
        ("timestamp_granularities[]", "segment"),
    ):
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    body += (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.mp3"\r\n'
        "Content-Type: audio/mpeg\r\n\r\n"
    ).encode()
    if path.stat().st_size > 24 * 1024 * 1024:
        raise LLMError("提取的音频超过 24 MiB，请拆分素材后转写")
    body += path.read_bytes()
    body += f"\r\n--{boundary}--\r\n".encode()

    request = urllib.request.Request(
        config.TRANSCRIBE_URL,
        data=bytes(body),
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Authorization": f"Bearer {config.TRANSCRIBE_KEY}",
        },
        method="POST",
    )
    try:
        with _client.open(request, timeout=timeout) as response:
            raw = json.loads(response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        raise LLMError(f"转写接口返回 {exc.code}") from exc
    except ValueError as exc:
        raise LLMError("转写接口未返回 JSON") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise LLMError(f"无法连接转写接口：{exc}") from exc

    if not isinstance(raw, dict) or not isinstance(raw.get("segments"), list):
        raise LLMError("服务未提供带时间戳的字幕")
    segments = []
    for item in raw["segments"]:
        if not isinstance(item, dict) or not isinstance(item.get("text"), str):
            continue
        try:
            start, end = float(item["start"]), float(item["end"])
        except (KeyError, ValueError, TypeError):
            continue
        text = item["text"].strip()
        if math.isfinite(start) and math.isfinite(end) and end > max(start, 0) and text:
            segments.append({"start": round(max(start, 0), 3), "end": round(end, 3), "text": text})
    if raw["segments"] and not segments:
        raise LLMError("转写服务返回了无效的分段时间码")
    return {"text": raw.get("text", ""), "language": raw.get("language", "unknown"), "segments": segments}
