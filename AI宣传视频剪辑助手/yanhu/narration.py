"""Local and opt-in remote narration for the five-shot studio."""

import hashlib
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
import wave
from array import array
from pathlib import Path

from . import config, llm, media, runtime

_engine = None
_engine_locks = {
    "kokoro": threading.Lock(),
    "qwen": threading.Lock(),
    "api": threading.Lock(),
}
_TAKES_LIMIT = 16
_takes: dict[bytes, tuple[bytes, dict]] = {}
_jobs: dict[str, Path] = {}
_procs: dict[str, subprocess.Popen] = {}
_early_cancels: dict[str, float] = {}
_jobs_lock = threading.Lock()
_rate = 24000
_api_model = os.getenv("YANHU_SPEECH_MODEL", "").strip()
_api_voice = os.getenv("YANHU_SPEECH_VOICE", "").strip()
_speakers = {"Eric": "Eric · 成都男声", "Serena": "Serena · 普通话女声", "Vivian": "Vivian · 普通话女声", "Ryan": "Ryan · 男声"}


class _QwenDaemon:
    """持久化 Qwen3-TTS 工作进程，带空闲自动退出与显式 unload 能力。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._key: tuple[str, str] | None = None

    def _stop_locked(self) -> None:
        proc = self._proc
        self._proc = None
        self._key = None
        if proc and proc.poll() is None:
            try:
                if proc.stdin:
                    proc.stdin.write(b'{"cmd":"unload"}\n')
                    proc.stdin.flush()
                    proc.stdin.close()
                proc.wait(timeout=3)
            except (OSError, subprocess.TimeoutExpired):
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()

    def unload(self) -> bool:
        with self._lock:
            was_running = self._proc is not None and self._proc.poll() is None
            self._stop_locked()
            return was_running

    def _ensure_locked(self, python: Path, root: Path) -> subprocess.Popen:
        key = (str(python), str(root))
        if self._proc is not None and self._proc.poll() is None and self._key == key:
            return self._proc
        self._stop_locked()
        idle = os.getenv("YANHU_QWEN_IDLE_SECONDS", "300")
        proc = subprocess.Popen(
            [str(python), "-B", "-X", "utf8", str(Path(__file__).with_name("qwen_voice.py")),
             "--daemon", str(root), "--idle", str(idle)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        assert proc.stdout is not None
        ready_line = proc.stdout.readline()
        if not ready_line:
            stderr = (proc.stderr.read() if proc.stderr else b"")
            proc.wait(timeout=5)
            self._raise_stderr(stderr, proc.returncode)
        info = json.loads(ready_line.decode("utf-8", "replace"))
        if not info.get("ready"):
            proc.kill()
            raise media.MediaError("Qwen 常驻进程初始化失败")
        self._proc = proc
        self._key = key
        return proc

    @staticmethod
    def _raise_stderr(stderr: bytes, code: int | None) -> None:
        if b"1455" in stderr:
            raise media.MediaError("Windows 可用虚拟内存不足，请使用分片模型或换用 Kokoro")
        if b"out of memory" in stderr.lower() or b"MemoryError" in stderr:
            raise media.MediaError("内存不足，请释放内存或换用 Kokoro")
        raise media.MediaError(f"Qwen 推理进程退出（{code}），请检查独立环境和模型文件")

    def request(self, python: Path, root: Path, job_dict: dict, output: Path,
                cancel_path: Path, job_id: str) -> dict:
        with self._lock:
            proc = self._ensure_locked(python, root)
            with _jobs_lock:
                if job_id:
                    _procs[job_id] = proc
            if cancel_path.exists():
                self._stop_locked()
                raise media.MediaError("已取消配音")
            payload = json.dumps({
                **job_dict, "output": str(output), "cancel": str(cancel_path),
            }, ensure_ascii=False).encode("utf-8") + b"\n"
            assert proc.stdin is not None and proc.stdout is not None
            try:
                proc.stdin.write(payload)
                proc.stdin.flush()
            except OSError:
                # 若旧进程刚好因空闲超时退出，自动拉起一次重试
                proc = self._ensure_locked(python, root)
                assert proc.stdin is not None and proc.stdout is not None
                proc.stdin.write(payload)
                proc.stdin.flush()

            result_box: list[bytes] = []

            def _read_reply() -> None:
                assert proc.stdout is not None
                result_box.append(proc.stdout.readline())

            reader = threading.Thread(target=_read_reply, daemon=True)
            reader.start()
            reader.join(timeout=420)
            if reader.is_alive():
                self._stop_locked()
                raise media.MediaError("Qwen 配音超时，请缩短文案或换用轻量音色")
            reply = result_box[0] if result_box else b""
            if not reply:
                stderr = (proc.stderr.read() if proc.stderr else b"")
                code = proc.poll()
                self._stop_locked()
                if cancel_path.exists():
                    raise media.MediaError("已取消配音")
                self._raise_stderr(stderr, code)
            data = json.loads(reply.decode("utf-8", "replace"))
            if not data.get("ok"):
                if cancel_path.exists():
                    raise media.MediaError("已取消配音")
                raise media.MediaError(f"Qwen 推理失败：{data.get('error') or '未知错误'}")
            return {k: v for k, v in data.items() if k in {"device", "peakMiB", "reason"}}


_qwen_daemon = _QwenDaemon()


def unload() -> bool:
    """显式卸载常驻 Qwen 推理进程并释放显存/内存。"""
    return _qwen_daemon.unload()


def available() -> bool:
    return runtime.kokoro_model(config.TOOLS) is not None


def _speech_url() -> str:
    base = config.API_BASE_VALUE.strip()
    if not base or not _api_model or not _api_voice or not llm.available() or not config.FFMPEG:
        return ""
    try:
        parsed = urlsplit(base)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None:
            return ""
        if parsed.query or parsed.fragment or parsed.port == 0 or any(c.isspace() for c in base):
            return ""
    except ValueError:
        return ""
    return config.normalize_base(base).removesuffix("/audio/speech") + "/audio/speech"


def capabilities() -> dict:
    engines = {}
    if available():
        engines["kokoro"] = {"label": "Kokoro · 本机"}
    qwen = runtime.qwen_custom_voice(config.TOOLS)
    if qwen:
        engines["qwen"] = {"label": "Qwen3 · 本机", "speakers": _speakers, "style": qwen[2]}
    if _speech_url():
        engines["api"] = {"label": "语音 API · 联网", "speakers": {"configured": _api_voice}}
    return engines


def _remote_voice(text: str, output: Path) -> None:
    body = {"model": _api_model, "input": text, "voice": _api_voice, "response_format": "wav"}
    url = _speech_url()
    if not url:
        raise media.MediaError("请显式配置语音服务地址、模型与音色")
    request = urllib.request.Request(url,
        data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "Authorization": f"Bearer {config.API_KEY}"})
    try:
        with llm._client.open(request, timeout=90) as response:
            data = response.read(8 * 1024 * 1024 + 1)
    except urllib.error.HTTPError as exc:
        messages = {401: "语音接口鉴权失败", 403: "语音接口拒绝访问", 429: "语音接口限流，请稍后重试"}
        raise media.MediaError(messages.get(exc.code, f"语音接口返回 HTTP {exc.code}")) from exc
    except (OSError, ValueError) as exc:
        raise media.MediaError("语音接口连接失败或超时") from exc
    if not data or len(data) > 8 * 1024 * 1024 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise media.MediaError("语音接口需返回有效 WAV，最大 8 MB")
    output.write_bytes(data)


def cancel(job_id: str) -> bool:
    if not isinstance(job_id, str) or not 1 <= len(job_id) <= 64:
        return False
    proc = None
    with _jobs_lock:
        path = _jobs.get(job_id)
        if path:
            path.touch()
            proc = _procs.get(job_id)
        else:
            # The browser can cancel before the synthesis request is registered.
            _early_cancels.pop(job_id, None)
            if len(_early_cancels) >= 128:
                _early_cancels.pop(next(iter(_early_cancels)))
            _early_cancels[job_id] = time.monotonic() + 60
    if proc and proc.poll() is None:
        try:
            proc.terminate()
        except OSError:
            pass
    return True


def _external(payload: dict, engine: str, text: str, metrics: dict) -> bytes:
    spec = capabilities().get(engine)
    speaker = payload.get("speaker")
    style = payload.get("style", "")
    if not spec or not isinstance(speaker, str) or speaker not in spec["speakers"]:
        raise media.MediaError("请检查所选配音引擎和音色配置")
    if not isinstance(style, str) or len(style) > 100 or (style and not spec.get("style")):
        raise media.MediaError("请检查当前模型的语气设置")
    with tempfile.TemporaryDirectory(prefix="yanhu-speech-") as tmp:
        path = Path(tmp) / "speech.wav"
        if engine == "api":
            _remote_voice(text, path)
            data = media.run([config.FFMPEG, "-v", "error", "-f", "wav", "-i", str(path), "-t", "16",
                              "-ar", "24000", "-ac", "1", "-f", "s16le", "pipe:1"], timeout=20).stdout
        else:
            runtime_info = runtime.qwen_custom_voice(config.TOOLS)
            if not runtime_info:
                raise media.MediaError("请检查 Qwen 模型目录和独立环境")
            root, python, _ = runtime_info
            job = json.dumps({"text": text, "style": style, "speaker": speaker}).encode()
            files = [f for folder in (root, root / "speech_tokenizer") for f in folder.iterdir()
                     if f.suffix in {".json", ".safetensors", ".txt"}]
            version = [(str(f), f.stat().st_mtime_ns) for f in sorted(files)]
            key = hashlib.sha256(job + json.dumps(version).encode()).digest()
            job_id = payload.get("jobId", "")
            if not isinstance(job_id, str) or len(job_id) > 64:
                raise media.MediaError("无效的配音任务编号")
            cancelled = path.with_suffix(".cancel")
            with _jobs_lock:
                if _early_cancels.pop(job_id, 0) > time.monotonic():
                    raise media.MediaError("已取消配音")
                if key in _takes and payload.get("regenerate") is not True:
                    data, info = _takes.pop(key)
                    _takes[key] = (data, info)
                    metrics.update(info, cached=True)
                    return data
                if job_id:
                    _jobs[job_id] = cancelled
            try:
                job_dict = {"text": text, "style": style, "speaker": speaker}
                info = _qwen_daemon.request(python, root, job_dict, path, cancelled, job_id)
                metrics.update(info)
            except OSError as exc:
                raise media.MediaError("Qwen 推理失败，请检查独立环境、模型和可用内存") from exc
            finally:
                with _jobs_lock:
                    _jobs.pop(job_id, None)
                    _procs.pop(job_id, None)
            if cancelled.exists():
                raise media.MediaError("已取消配音")
            with wave.open(str(path), "rb") as result:
                if result.getparams()[:3] != (1, 2, _rate):
                    raise media.MediaError("Qwen 输出格式不匹配")
                data = result.readframes(16 * _rate)
    if not data or not any(data):
        raise media.MediaError("引擎返回了空白音频")
    if len(data) > 30 * _rate:
        raise media.MediaError("口播超过 15 秒，请精简后重试")
    if engine == "qwen":
        with _jobs_lock:
            _takes.pop(key, None)
            if len(_takes) >= _TAKES_LIMIT:
                _takes.pop(next(iter(_takes)))
            _takes[key] = (data, metrics.copy())
    return data


def _load():
    import sherpa_onnx as speech

    path = runtime.kokoro_model(config.TOOLS)
    if not path:
        raise media.MediaError("请检查 Kokoro 模型目录")
    model = speech.OfflineTtsKokoroModelConfig(
        model=str(path), voices=str(path.parent / "voices.bin"),
        tokens=str(path.parent / "tokens.txt"), lexicon=str(path.parent / "lexicon-zh.txt"), lang="zh",
    )
    threads = min(8, max(2, (os.cpu_count() or 4) // 2))
    return speech.OfflineTts(speech.OfflineTtsConfig(
        model=speech.OfflineTtsModelConfig(kokoro=model, num_threads=threads)))


def spoken_text(text: str) -> str:
    text = text.strip().translate(str.maketrans("０１２３４５６７８９．％", "0123456789.%"))
    # Keep lists separate. Multiple thousands groups need an explicit currency sign.
    text = re.sub(r"([¥￥]\s*\d{1,3}(?:,\d{3})+|(?<![\d,])\d{1,2},\d{3}(?!,\d))(?!\d)",
                  lambda match: match[0].replace(",", ""), text)
    return re.sub(r"([¥￥]?)\s*(\d+)(?:\.(\d+))?(%?)", _spoken_number, text)


def _spoken_number(match: re.Match) -> str:
    # The Mandarin lexicon silently skips Arabic numerals. Keep identifiers
    # and calendar years digit-by-digit, and read menu amounts as quantities.
    currency, whole, fraction, percent = match.groups()
    digits = "零一二三四五六七八九"
    after = match.string[match.end():]
    year = len(whole) == 4 and after.startswith("年")
    if year or (len(whole) > 4 and not (currency or after.startswith("元"))) or whole.startswith("0"):
        spoken = "".join(digits[int(d)] for d in whole)
    else:
        spoken = _quantity(int(whole))
    if fraction:
        spoken += "点" + "".join(digits[int(d)] for d in fraction)
    if currency and not after.startswith("元"):
        spoken += "元"
    return "百分之" + spoken if percent else spoken


def _quantity(value: int) -> str:
    digits = "零一二三四五六七八九"
    if value < 10:
        return digits[value]
    for scale, unit in ((100000000, "亿"), (10000, "万"), (1000, "千"), (100, "百"), (10, "十")):
        if value >= scale:
            high, low = divmod(value, scale)
            prefix = "" if value < 20 else _quantity(high)
            if not low:
                return prefix + unit
            zero = "零" if low * 10 < scale else ""
            one = "一" if 10 <= low < 20 else ""
            return prefix + unit + zero + one + _quantity(low)


def audition(source: Path) -> tuple[bytes, dict]:
    """Compare two mono PCM takes in a single piped FFmpeg pass (zero temp files)."""
    raw_bytes = source.read_bytes()
    size = len(raw_bytes)
    if size % 2 or size < _rate:
        raise media.MediaError("请使用至少半秒的完整人声")
    media.ensure_tools()
    fmt = ["-f", "s16le", "-ar", str(_rate), "-ac", "1"]
    fc = (
        "[0:a]asplit=2[raw][pre];"
        "[raw]loudnorm=print_format=json[rn];"
        "[pre]apad=pad_len=1200,highpass=f=70,afftdn=nr=6:nf=-48:gs=5,"
        f"atrim=start_sample=600:end_sample={600 + size // 2},asplit=2[out][cl];"
        "[cl]loudnorm=print_format=json[cn]"
    )
    try:
        proc = subprocess.run(
            [config.FFMPEG, "-hide_banner", "-nostdin", "-threads", "1", *fmt, "-i", "pipe:0",
             "-filter_complex", fc,
             "-map", "[out]", *fmt, "pipe:1",
             "-map", "[rn]", "-f", "null", "-",
             "-map", "[cn]", "-f", "null", "-"],
            input=raw_bytes, capture_output=True, check=True, timeout=15,
        )
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise media.MediaError("人声试听处理失败，可继续使用原声") from exc

    log = proc.stderr.decode("utf-8", "replace")
    matches = re.findall(r"\[Parsed_loudnorm_(\d+)[^\]]*\]\s*(\{.*?\})", log, flags=re.S)
    if len(matches) < 2:
        raise media.MediaError("响度测量失败，可继续使用原声")
    matches.sort(key=lambda pair: int(pair[0]))
    levels = {}
    for key, (_, blob) in zip(("raw", "clean"), matches[:2]):
        try:
            stats = json.loads(blob)
            loudness, peak = float(stats["input_i"]), float(stats["input_tp"])
        except (ValueError, KeyError) as exc:
            raise media.MediaError("响度测量失败，可继续使用原声") from exc
        if not math.isfinite(loudness) or not math.isfinite(peak):
            raise media.MediaError("音量过低，已保留原声")
        levels[key] = {"lufs": loudness, "peak": peak}
    # Use the same reachable loudness for both takes with 2 dB true-peak headroom.
    target = min(-22, *(v["lufs"] + min(12, -2 - v["peak"]) for v in levels.values()))
    for values in levels.values():
        values["gain"] = target - values["lufs"]
    return proc.stdout[:size].ljust(size, b"\0"), levels


def _clean_numpy(samples: list[float]) -> bytes | None:
    try:
        import numpy as np
        from scipy.ndimage import maximum_filter1d
        from scipy.signal import lfilter
    except ImportError:
        return None
    if not samples:
        raise media.MediaError("没有识别到可朗读的文字，请检查配音稿")
    block = _rate // 100
    x = np.asarray(samples, dtype=np.float64)
    low = lfilter([0.017], [1.0, -0.983], x)
    hp = x - low
    n_samples = len(hp)
    n_blocks = (n_samples + block - 1) // block
    pad_len = n_blocks * block - n_samples
    padded = np.pad(hp, (0, pad_len)) if pad_len else hp
    peaks = np.abs(padded.reshape(n_blocks, block)).max(axis=1)
    peak = float(peaks.max())
    if peak < .01:
        raise media.MediaError("没有识别到可朗读的文字，请检查配音稿")
    scale = min(2.0, .68 / peak) * 32767.0
    nearby = maximum_filter1d(peaks, size=7, mode="nearest")
    targets = np.minimum(1.0, nearby / .006)
    gains_prev = np.concatenate(([0.0], targets[:-1]))
    ramp = (np.arange(1, block + 1, dtype=np.float64) / block)[None, :]
    levels = (gains_prev[:, None] + (targets - gains_prev)[:, None] * ramp).ravel()[:n_samples]
    fade = np.minimum(1.0, (n_samples - np.arange(n_samples, dtype=np.float64) - 1.0) / block)
    out = np.rint(hp * scale * levels * fade).astype("<i2")
    return out.tobytes()


def _clean_stdlib(samples: list[float]) -> bytes:
    # One-pole 65 Hz high-pass. Suppress quiet gaps with 10 ms ramps and
    # 30 ms lookahead / hold so soft consonants survive the gain change.
    block = _rate // 100
    low = 0.0
    for i, value in enumerate(samples):
        low += .017 * (value - low)
        samples[i] = value - low
    peaks = [max(map(abs, samples[i:i + block])) for i in range(0, len(samples), block)]
    peak = max(peaks)
    if peak < .01:
        raise media.MediaError("没有识别到可朗读的文字，请检查配音稿")
    scale = min(2.0, .68 / peak) * 32767
    pcm = array("h")
    gain = 0.0
    for i in range(len(peaks)):
        nearby = max(peaks[max(0, i - 3):i + 4])
        target = min(1.0, nearby / .006)
        frame = samples[i * block:(i + 1) * block]
        for n, value in enumerate(frame):
            level = gain + (target - gain) * (n + 1) / block
            fade = min(1, (len(samples) - i * block - n - 1) / block)
            pcm.append(round(value * scale * level * fade))
        gain = target
    if sys.byteorder != "little":
        pcm.byteswap()
    return pcm.tobytes()


def _clean(samples: list[float]) -> bytes:
    fast = _clean_numpy(samples)
    if fast is not None:
        return fast
    return _clean_stdlib(samples)


def synthesize(payload: dict, metrics: dict | None = None) -> bytes:
    global _engine
    engine = payload.get("engine", "kokoro")
    if engine not in ("kokoro", "qwen", "api"):
        raise media.MediaError("未知配音引擎")
    lines, speaker = payload.get("lines"), payload.get("speaker")
    continuous = "text" in payload
    speed = payload.get("speed", 1.0)
    if type(speed) not in (int, float) or not .9 <= speed <= 1.1:
        raise media.MediaError("语速应在 0.9 到 1.1 倍之间")
    if continuous:
        text = payload["text"]
        if not isinstance(text, str) or not text.strip() or len(text) > 96 or "lines" in payload:
            raise media.MediaError("请填写一段 96 字以内的旁白")
        lines = [" ".join(text.split())]
        boundaries = [0, 15]
    elif not isinstance(lines, list) or len(lines) != 5 or any(
        not isinstance(line, str) or len(line) > 32 for line in lines
    ) or not any(line.strip() for line in lines):
        raise media.MediaError("请填写五镜旁白，每镜最多 32 字，允许留空")
    else:
        boundaries = [0, 2.5, 5.5, 8.5, 12, 15] if payload.get("preset") == "gather" else [0, 3, 6.5, 9.5, 12, 15]
    if engine == "kokoro":
        if type(speaker) is not int or speaker not in (3, 16, 31, 58, 68):
            raise media.MediaError("请选择可用音色")
        if not available():
            raise media.MediaError("当前环境缺少 sherpa-onnx 或中文配音模型")
    elif not continuous or speed != 1:
        raise media.MediaError("该引擎仅支持整段原速朗读")
    slot = _engine_locks[engine]
    if not slot.acquire(blocking=False):
        raise media.MediaError("正在处理另一条旁白，请稍后重试")
    try:
        if engine == "kokoro" and _engine is None:
            _engine = _load()
        pcm = bytearray(15 * _rate * 2)
        for i, text in enumerate(lines):
            if not text.strip():
                continue
            limit = boundaries[i + 1] - boundaries[i] - .2
            text = spoken_text(text)
            if engine != "kokoro":
                pcm = _external(payload, engine, text, metrics if metrics is not None else {})
                break
            audio = _engine.generate(text, sid=speaker, speed=speed)
            samples = audio.samples
            if not continuous and "speed" not in payload and len(samples) > _rate * limit:
                audio = _engine.generate(text, sid=speaker, speed=1.08)
                samples = audio.samples
            if audio.sample_rate != _rate or not samples:
                raise media.MediaError("生成失败，请检查配音稿")
            if len(samples) > _rate * limit:
                if continuous:
                    raise media.MediaError(f"旁白约 {len(samples) / _rate:.1f} 秒，请缩短文案或调快语速，留出片尾")
                raise media.MediaError(f"第 {i+1} 镜读不完，请缩短这句或留空")
            start = round((boundaries[i] + .12) * _rate) * 2
            if payload.get("raw") is True:
                raw = array("h", (round(max(-1, min(1, x)) * 32767) for x in samples))
                if sys.byteorder != "little":
                    raw.byteswap()
                data = raw.tobytes()
            else:
                data = _clean(samples)
            pcm[start:start + len(data)] = data
            if continuous:
                del pcm[start + len(data):]
        result = io.BytesIO()
        with wave.open(result, "wb") as output:
            output.setparams((1, 2, _rate, 0, "NONE", "NONE"))
            output.writeframes(pcm)
        return result.getvalue()
    finally:
        slot.release()
