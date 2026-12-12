"""可选回归：python tests/story_subtitles_e2e.py（Playwright Chromium、FFmpeg、中文字体）。"""
import json
import os
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import Handler, ThreadingHTTPServer
from yanhu import config


def video(folder, name, color, duration):
    destination = folder / f"{name}.webm"
    subprocess.run([config.FFMPEG, "-v", "error", "-f", "lavfi", "-i",
                    f"color=c={color}:s=320x180:r=30:d={duration}",
                    "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", str(destination)], check=True)
    return str(destination)


def exercise(page, url, folder):
    # 只替代原声识别服务；抽帧、分镜、时间线、预览、上传和渲染走实际实现。
    page.route("**/api/status", lambda route: route.fulfill(json={
        "aiConfigured": False, "offlineModels": ["Basic"]}))
    page.route("**/api/offline-transcript", lambda route: route.fulfill(json={
        "model": "Basic", "segments": [{"start": 0.2, "end": 1, "text": "实录优先"}]}))

    def cut(files):
        page.goto(url)
        page.locator("#filmInterview").fill("不应出现的采访。")
        page.locator("#filmSource").fill("合成用例 00:00")
        page.locator("#filmConsent").check()
        page.locator("#filmUse").click()
        page.locator("#fileInput").set_input_files(files)
        page.wait_for_function("YH.editor.getAssets().every(a => a.duration > 0)")
        page.locator("#autoCutBtn").click()
        page.wait_for_function("YH.editor.getTimeline().length > 0")
        expect(page.locator("#analyzedCount")).to_have_text(str(len(files)))

    def preview(time, text):
        page.locator("#programScrubber").fill(f"{time:g}")
        expect(page.locator("#programSubtitle")).to_have_text(text)

    cut([video(folder, "碗筷", "0x785852", 1.4), video(folder, "后厨", "0x307f47", 2.6),
         video(folder, "门店", "0x3653aa", 2)])
    assert "不应出现的采访" in page.evaluate("YH.editor.getScript().voiceover")
    lines = ["三张台，能走多远？", "自贡盐帮的烈，川味的柔，", "怎么放到一桌？", "看她手里的这一勺。",
             "十三年，从三张台到三家店。", "她把这一桌，", "做成了新派自贡菜。"]
    cues = page.evaluate("YH.editor.getSubtitles()")
    assert [c["text"] for c in cues] == lines
    assert page.locator("#captionTrack .caption-segment").all_text_contents() == lines
    for time, line in zip([0.7, 1.65, 2.8, 3.9, 4.2, 5.1, 5.7], lines):
        preview(time, line)

    page.locator("#promoEnabled").uncheck()
    page.locator("#renderWatermark").fill("")
    with page.expect_request("**/api/render") as request:
        page.locator("#renderBtn").click()
    assert request.value.post_data_json["subtitles"] == cues
    link = page.locator("#renderResult a[download]")
    expect(link).to_be_visible(timeout=120000)
    with page.expect_download() as download:
        link.click()
    target = folder / "result.mp4"
    download.value.save_as(target)
    metadata = json.loads(subprocess.check_output([
        config.FFPROBE, "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=duration,codec_name", "-of", "json", str(target)]))["streams"][0]
    assert metadata["codec_name"] == "h264" and abs(float(metadata["duration"]) - 6) < 0.05
    print("PASS: partial storyboard, track, preview, MP4", metadata)

    # 分割不能把该场的第一句重新播放一遍。
    preview(2.8, lines[2])
    page.locator("#splitBtn").click()
    expect(page.locator(".timeline-clip")).to_have_count(4)
    preview(2.9, lines[2])
    preview(3.9, lines[3])
    page.locator("#undoBtn").click()
    expect(page.locator(".timeline-clip")).to_have_count(3)
    page.locator(".timeline-clip").nth(1).click()
    page.locator("#deleteSelectedBtn").click()
    expect(page.locator(".timeline-clip")).to_have_count(2)
    preview(1.65, lines[4])
    assert [cue["text"] for cue in page.evaluate("YH.editor.getSubtitles()")] == [lines[0], *lines[4:]]
    page.locator("#undoBtn").click()
    expect(page.locator(".timeline-clip")).to_have_count(3)
    page.locator("#speechAsset").select_option(index=1)
    page.locator("#speechRun").click()
    expect(page.locator("#captionTrack")).to_contain_text("实录优先")
    preview(1.7, "实录优先")
    preview(3.0, "")
    preview(4.2, lines[4])
    assert [c["text"] for c in page.evaluate("YH.editor.getSubtitles()")] == [
        lines[0], "实录优先", *lines[4:]]
    print("PASS: split, delete, undo, source transcript and silence")

    cut([video(folder, "无关镜头", "0x735136", 2)])
    assert page.evaluate("YH.editor.getSubtitles()") == []
    expect(page.locator("#captionTrack .caption-segment")).to_have_count(0)
    preview(0.5, "")
    print("PASS: no matches")


def main():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw, \
            ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        folder = Path(tmp)
        config.SESSIONS, config.RENDERS = folder / "sessions", folder / "renders"
        server.allow_network = False
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        try:
            exercise(browser.new_page(), f"http://127.0.0.1:{server.server_port}/", folder)
        finally:
            browser.close()
            server.shutdown()


if __name__ == "__main__":
    main()
