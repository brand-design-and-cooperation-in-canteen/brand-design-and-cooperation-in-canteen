"""One offline CustomVoice job per process. Release model memory on exit."""

import json
import os
import sys


def main():
    os.environ["HF_HUB_OFFLINE"] = "1"
    import soundfile
    import torch
    from qwen_tts import Qwen3TTSModel

    request = json.loads(sys.stdin.buffer.read())
    torch.set_num_threads(1)
    device = "cpu"
    if torch.cuda.is_available() and torch.cuda.is_bf16_supported() and torch.cuda.mem_get_info()[0] >= 6 * 1024**3:
        device = "cuda:0"
    model = Qwen3TTSModel.from_pretrained(
        sys.argv[1], device_map=device, dtype=torch.bfloat16, attn_implementation="sdpa",
    )
    torch.set_num_threads(min(6, os.cpu_count() or 1))
    waves, rate = model.generate_custom_voice(
        text=request["text"], language="Chinese", speaker=request["speaker"],
        instruct=request["style"], max_new_tokens=215,
    )
    soundfile.write(sys.argv[2], waves[0], rate, subtype="PCM_16")


if __name__ == "__main__":
    main()
