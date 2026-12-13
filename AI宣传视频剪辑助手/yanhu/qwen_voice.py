"""Offline CustomVoice worker supporting both single-shot and idle-timeout daemon mode."""

import json
import os
import queue
import sys
import threading
import time
from pathlib import Path


def _watch_cancel(path: Path, stop_event: threading.Event | None = None):
    while not path.exists():
        if stop_event is not None and stop_event.is_set():
            return
        time.sleep(.15)
    os._exit(2)


def _load_model(model_dir: str):
    import torch
    from qwen_tts import Qwen3TTSModel

    torch.set_num_threads(1)
    device = "cpu"
    cfg = json.loads((Path(model_dir) / "config.json").read_text(encoding="utf-8"))
    minimum = 3 if cfg.get("tts_model_size") == "0b6" else 6
    reason = "cuda-unavailable"
    if torch.cuda.is_available() and torch.cuda.is_bf16_supported():
        if torch.cuda.mem_get_info()[0] >= minimum * 1024**3:
            device, reason = "cuda:0", ""
        else:
            reason = "low-memory"
    model = Qwen3TTSModel.from_pretrained(
        model_dir, device_map=device, dtype=torch.bfloat16, attn_implementation="sdpa",
    )
    torch.set_num_threads(min(6, os.cpu_count() or 1))
    return model, torch, device, reason


def _run_daemon(model_dir: str, idle_seconds: float) -> None:
    import soundfile

    model, torch, device, reason = _load_model(model_dir)
    sys.stdout.write(json.dumps({"ready": True, "device": device, "reason": reason}) + "\n")
    sys.stdout.flush()

    inbox: queue.Queue[str | None] = queue.Queue()

    def _reader() -> None:
        try:
            for line in sys.stdin:
                inbox.put(line)
        finally:
            inbox.put(None)

    threading.Thread(target=_reader, daemon=True).start()

    while True:
        try:
            raw = inbox.get(timeout=idle_seconds)
        except queue.Empty:
            # 空闲超时主动退出，释放模型权重与显存/内存
            return
        if raw is None:
            return
        line = raw.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except ValueError:
            sys.stdout.write(json.dumps({"ok": False, "error": "invalid-json"}) + "\n")
            sys.stdout.flush()
            continue
        if request.get("cmd") == "unload":
            sys.stdout.write(json.dumps({"ok": True, "unloaded": True}) + "\n")
            sys.stdout.flush()
            return

        output = Path(request["output"])
        cancel_path = Path(request["cancel"]) if request.get("cancel") else output.with_suffix(".cancel")
        stop_watch = threading.Event()
        threading.Thread(target=_watch_cancel, args=(cancel_path, stop_watch), daemon=True).start()
        try:
            waves, rate = model.generate_custom_voice(
                text=request["text"], language="Chinese", speaker=request["speaker"],
                instruct=request["style"], max_new_tokens=215,
            )
            soundfile.write(output, waves[0], rate, subtype="PCM_16")
            peak = round(torch.cuda.max_memory_allocated() / 1024**2) if device == "cuda:0" else 0
            info = {"device": device, "peakMiB": peak, "reason": reason}
            output.with_suffix(".json").write_text(json.dumps(info), encoding="utf-8")
            sys.stdout.write(json.dumps({"ok": True, **info}) + "\n")
            sys.stdout.flush()
        except Exception as exc:  # noqa: BLE001
            sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}) + "\n")
            sys.stdout.flush()
        finally:
            stop_watch.set()


def main():
    os.environ["HF_HUB_OFFLINE"] = "1"
    if len(sys.argv) >= 3 and sys.argv[1] == "--daemon":
        model_dir = sys.argv[2]
        idle = float(os.getenv("YANHU_QWEN_IDLE_SECONDS", "300"))
        if "--idle" in sys.argv:
            idx = sys.argv.index("--idle")
            if idx + 1 < len(sys.argv):
                idle = max(10.0, float(sys.argv[idx + 1]))
        _run_daemon(model_dir, idle)
        return

    output = Path(sys.argv[2])
    threading.Thread(target=_watch_cancel, args=(output.with_suffix(".cancel"),), daemon=True).start()
    import soundfile

    request = json.loads(sys.stdin.buffer.read())
    model, torch, device, reason = _load_model(sys.argv[1])
    waves, rate = model.generate_custom_voice(
        text=request["text"], language="Chinese", speaker=request["speaker"],
        instruct=request["style"], max_new_tokens=215,
    )
    soundfile.write(output, waves[0], rate, subtype="PCM_16")
    peak = round(torch.cuda.max_memory_allocated() / 1024**2) if device == "cuda:0" else 0
    output.with_suffix(".json").write_text(json.dumps({"device": device, "peakMiB": peak, "reason": reason}), encoding="utf-8")


if __name__ == "__main__":
    main()
