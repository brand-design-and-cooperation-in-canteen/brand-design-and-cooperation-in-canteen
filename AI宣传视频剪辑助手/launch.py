"""Windows 双击启动入口：选择可用端口并打开浏览器。"""

from __future__ import annotations

import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


def available_port(preferred: int) -> int:
    """优先使用配置端口；被占用时申请一个本机临时端口。"""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind(("127.0.0.1", preferred))
        except OSError:
            probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def main() -> None:
    if sys.version_info < (3, 10):
        raise SystemExit("盐火需要 Python 3.10 或更高版本。")
    port = available_port(server.config.DEFAULT_PORT)
    sys.argv = [sys.argv[0], "--port", str(port), "--open"]
    server.main()


if __name__ == "__main__":
    main()
