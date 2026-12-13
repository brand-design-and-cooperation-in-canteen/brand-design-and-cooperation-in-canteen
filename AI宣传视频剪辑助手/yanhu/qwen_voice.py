"""One offline CustomVoice job per process. Release model memory on exit."""

import json
import os
import sys
import threading
import time
from pathlib import Path


def watch_cancel(path):
    while not path.exists():
        time.sleep(.15)
    os._exit(2)


def main():
    os.environ["HF_HUB_OFFLINE"] = "1"
    output = Path(sys.argv[2])
    threading.Thread(target=watch_cancel, args=(output.with_suffix(".cancel"),), daemon=True).start()
    import soundfile
    import torch
    from qwen_tts import Qwen3TTSModel

    request = json.loads(sys.stdin.buffer.read())
    torch.set_num_threads(1)
    device = "cpu"
    config = json.loads((Path(sys.argv[1]) / "config.json").read_text(encoding="utf-8"))
    minimum = 3 if config.get("tts_model_size") == "0b6" else 6
    reason = "cuda-unavailable"
    if torch.cuda.is_available() and torch.cuda.is_bf16_supported():
        if torch.cuda.mem_get_info()[0] >= minimum * 1024**3:
            device, reason = "cuda:0", ""
        else:
            reason = "low-memory"
    model = Qwen3TTSModel.from_pretrained(
        sys.argv[1], device_map=device, dtype=torch.bfloat16, attn_implementation="sdpa",
    )
    torch.set_num_threads(min(6, os.cpu_count() or 1))
    waves, rate = model.generate_custom_voice(
        text=request["text"], language="Chinese", speaker=request["speaker"],
        instruct=request["style"], max_new_tokens=215,
    )
    soundfile.write(output, waves[0], rate, subtype="PCM_16")
    peak = round(torch.cuda.max_memory_allocated() / 1024**2) if device == "cuda:0" else 0
    output.with_suffix(".json").write_text(json.dumps({"device": device, "peakMiB": peak, "reason": reason}), encoding="utf-8")


if __name__ == "__main__":
    main()
