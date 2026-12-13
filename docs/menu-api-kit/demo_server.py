import threading
import time
import urllib.request
import webbrowser

import uvicorn


def open_docs():
    url = "http://127.0.0.1:8765/docs"
    for _ in range(40):
        try:
            with urllib.request.urlopen(url, timeout=1):
                webbrowser.open(url)
                return
        except OSError:
            time.sleep(0.25)


if __name__ == "__main__":
    threading.Thread(target=open_docs, daemon=True).start()
    uvicorn.run("main:app", host="127.0.0.1", port=8765)
