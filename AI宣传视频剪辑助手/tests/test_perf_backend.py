"""服务端性能优化与三档短片直出/批量并行渲染单元测试。"""

from __future__ import annotations

import http.client
import io
import json
import math
import os
import struct
import subprocess
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import server
from yanhu import config, media, narration, render, studio_export
from yanhu.speech import adapters


def _fake_jpeg(width: int = 1080, height: int = 1920, extra_app_payload: bytes = b"") -> bytes:
    """构造最小合法 JPEG（SOI + 可选 APP0 + SOF0 + SOS + 熵数据 + EOI）。"""
    parts = [b"\xff\xd8"]
    if extra_app_payload:
        seg = extra_app_payload
        parts.append(b"\xff\xe0" + struct.pack(">H", len(seg) + 2) + seg)
    # SOF0: precision=8, height, width, components=3
    sof_body = struct.pack(">BHHB", 8, height, width, 3) + b"\x01\x11\x00\x02\x11\x00\x03\x11\x00"
    parts.append(b"\xff\xc0" + struct.pack(">H", len(sof_body) + 2) + sof_body)
    sos_body = b"\x01\x01\x00\x00\x3f\x00"
    parts.append(b"\xff\xda" + struct.pack(">H", len(sos_body) + 2) + sos_body)
    # 扫描流中含 0xFF 0x00 字节填充，验证扫描器不会误判结束
    parts.append(b"\x12\x34\xff\x00\x56\x78\xff\xd9")
    return b"".join(parts)


class PerfBackendUnitTests(unittest.TestCase):
    def test_mjpeg_validator_streaming_and_exif_eoi_safety(self):
        # 在 APP0 段中故意塞入 0xFF 0xD9，验证流式解析器正确跳过段长
        frame = _fake_jpeg(1080, 1920, extra_app_payload=b"EXIF\xff\xd9DATA")
        validator = media.MjpegValidator(1080, 1920)
        blob = frame * 3
        for i in range(0, len(blob), 7):
            validator.feed(blob[i:i + 7])
        validator.finish(expected_frames=3)
        self.assertEqual(validator.count, 3)

        bad_dim = media.MjpegValidator(1080, 1920)
        with self.assertRaises(media.MediaError):
            bad_dim.feed(_fake_jpeg(720, 1280))

        short = media.MjpegValidator(1080, 1920)
        short.feed(frame)
        with self.assertRaises(media.MediaError):
            short.finish(expected_frames=360)

    def test_nvenc_fallback_to_multicore_libx264(self):
        with patch.dict(os.environ, {"YANHU_NO_NVENC": "1"}):
            self.assertFalse(media.nvenc_available(force_reprobe=True))
            args, held = media.video_encoder_args(crf=20, prefer_nvenc=True)
            self.assertFalse(held)
            self.assertIn("libx264", args)
            self.assertIn("-threads:v", args)
            self.assertEqual(args[args.index("-threads:v") + 1], "0")

    def test_render_input_seeking_and_premixed_audio_copy(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(config, "SESSIONS", Path(tmp)), \
                patch.object(config, "find_font", return_value=None):
            directory = render.session_dir("seek")
            (directory / "media" / "v.mp4").touch()
            master_m4a = Path(tmp) / "master.m4a"
            master_m4a.touch()
            payload = {
                "session": "seek",
                "ratio": "16:9",
                "promotion": {
                    "title": "招牌鲜锅兔", "action": "欢迎入席", "store": "何世榴温江店",
                },
                "clips": [{"asset": "v", "start": 18.0, "end": 20.5}],
            }
            with patch.object(media, "probe", return_value={"duration": 30.0, "hasAudio": True, "width": 1080, "height": 1920}), \
                    patch.object(render, "_font_for_job", return_value="font.ttc"):
                cmd, total = render.build_command(payload, directory, premixed_audio=master_m4a)
            self.assertAlmostEqual(total, 2.5)
            self.assertIn("-copyts", cmd)
            self.assertIn("-ss", cmd)
            self.assertEqual(cmd[cmd.index("-ss") + 1], "17.500")
            self.assertIn("copy", cmd)
            fc = cmd[cmd.index("-filter_complex") + 1]
            self.assertIn("boxblur=6:2", fc)
            self.assertNotIn("gblur=", fc)
            self.assertIn("trim=start=18.000:end=20.500", fc)

    def test_upload_hash_dedup_and_probe_cache(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(config, "SESSIONS", Path(tmp)):
            fake_info = {"duration": 10.0, "width": 1080, "height": 1920, "fps": 30.0, "hasAudio": True}
            with patch.object(media, "probe", return_value=fake_info) as probe_mock:
                res = render.save_upload_stream(
                    "sess1", "clip1", "a.mp4", io.BytesIO(b"12345678"), 8, content_hash="abc123def",
                )
                self.assertEqual(res["assetId"], "clip1")
                self.assertEqual(probe_mock.call_count, 1)
                self.assertEqual(render.find_by_hash("sess1", "abc123def"), "clip1")
                self.assertIsNone(render.find_by_hash("sess1", "missing"))
                # 构建命令应命中 index.json 探测缓存，不再调用 media.probe
                with patch.object(config, "find_font", return_value=None):
                    render.build_command(
                        {"session": "sess1", "clips": [{"asset": "clip1", "start": 0, "end": 2}]},
                        Path(tmp),
                    )
                self.assertEqual(probe_mock.call_count, 1)

    def test_narration_clean_numpy_stdlib_parity(self):
        # 2 秒 24kHz 正弦波 + 静音段，校验 NumPy 快速路径与标准库参考实现逐样本误差 <= 1/32767
        n = 2 * 24000
        samples = [
            (0.45 * math.sin(2 * math.pi * 260 * i / 24000)) if 4800 <= i < 40000 else 0.0
            for i in range(n)
        ]
        ref = narration._clean_stdlib(list(samples))
        fast = narration._clean_numpy(list(samples))
        if fast is not None:
            self.assertEqual(len(ref), len(fast))
            max_diff = 0
            for i in range(0, len(ref), 2):
                a = struct.unpack_from("<h", ref, i)[0]
                b = struct.unpack_from("<h", fast, i)[0]
                diff = abs(a - b)
                if diff > max_diff:
                    max_diff = diff
            self.assertLessEqual(max_diff, 1)

    def test_edl_grade_formula_matches_framing_js(self):
        # framing.js:116-117: gain = 2 ** (ev / 2.2); r = gain*(1 + warm/100); b = gain*(1 - warm/100)
        flt = studio_export._grade_filter({"ev": 0.44, "warm": 20})
        g = 2.0 ** (0.44 / 2.2)
        self.assertIn(f"rr={g * 1.2:.6f}", flt)
        self.assertIn(f"gg={g:.6f}", flt)
        self.assertIn(f"bb={g * 0.8:.6f}", flt)
        # 极端值应钳位在 FFmpeg colorchannelmixer 合法区间 [0, 2]
        extreme = studio_export._grade_filter({"ev": 4.0, "warm": 50})
        self.assertIn("rr=2.000000", extreme)
        self.assertIn("gg=2.000000", extreme)
        self.assertEqual(studio_export._grade_filter({"ev": 0, "warm": 0}), "")

    def test_whisper_adapter_gpu_flag(self):
        cmd_gpu = adapters.command("whisper-cli.exe", Path("m.bin"), Path("a.wav"), Path("out"), 8, use_gpu=True)
        cmd_cpu = adapters.command("whisper-cli.exe", Path("m.bin"), Path("a.wav"), Path("out"), 8, use_gpu=False)
        self.assertNotIn("-ng", cmd_gpu)
        self.assertIn("-ng", cmd_cpu)

    def test_http_endpoints_head_etag_cache_and_batch(self):
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(config, "SESSIONS", Path(tmp) / "sessions"), \
                patch.object(config, "RENDERS", Path(tmp) / "renders"):
            config.SESSIONS.mkdir(parents=True, exist_ok=True)
            config.RENDERS.mkdir(parents=True, exist_ok=True)
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                # 1. HEAD /api/upload miss -> 404
                conn.request("HEAD", "/api/upload?session=s1&hash=deadbeef")
                r = conn.getresponse()
                r.read()
                self.assertEqual(r.status, 404)

                # 2. POST /api/upload with X-Content-Hash -> HEAD hit 200 + X-Asset-Id
                fake_info = {"duration": 5.0, "width": 1080, "height": 1920, "fps": 30.0, "hasAudio": True}
                with patch.object(media, "probe", return_value=fake_info):
                    conn.request("POST", "/api/upload", body=b"fakevideo", headers={
                        "Origin": f"http://127.0.0.1:{port}",
                        "X-Session": "s1",
                        "X-Asset": "a1",
                        "X-Filename": "demo.mp4",
                        "X-Content-Hash": "deadbeef",
                    })
                    r = conn.getresponse()
                    r.read()
                    self.assertEqual(r.status, 200)

                conn.request("HEAD", "/api/upload?session=s1&hash=deadbeef")
                r = conn.getresponse()
                r.read()
                self.assertEqual(r.status, 200)
                self.assertEqual(r.getheader("X-Asset-Id"), "a1")

                # 3. GET /api/studio/image/seal ETag -> If-None-Match 304
                conn.request("GET", "/api/studio/image/seal")
                r = conn.getresponse()
                body = r.read()
                if r.status == 200:
                    etag = r.getheader("ETag")
                    self.assertTrue(etag)
                    self.assertIn("max-age=60", r.getheader("Cache-Control") or "")
                    self.assertGreater(len(body), 0)
                    conn.request("GET", "/api/studio/image/seal", headers={"If-None-Match": etag})
                    r304 = conn.getresponse()
                    r304.read()
                    self.assertEqual(r304.status, 304)

                # 4. POST /api/studio/voice/unload
                conn.request("POST", "/api/studio/voice/unload", body=b"{}", headers={
                    "Origin": f"http://127.0.0.1:{port}",
                    "Content-Type": "application/json",
                })
                r = conn.getresponse()
                data = json.loads(r.read().decode("utf-8"))
                self.assertEqual(r.status, 200)
                self.assertTrue(data["ok"])
                conn.close()
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_probe_parses_non_square_sar(self):
        fake_out = json.dumps({
            "format": {"duration": "4.0"},
            "streams": [{"codec_type": "video", "width": 1080, "height": 1920,
                         "avg_frame_rate": "24/1", "sample_aspect_ratio": "16:9", "codec_name": "h264"}],
        }).encode("utf-8")
        with patch.object(config, "FFPROBE", "ffprobe"), \
                patch("subprocess.run", return_value=subprocess.CompletedProcess([], 0, stdout=fake_out, stderr=b"")):
            info = media.probe(Path("sar.mp4"))
        self.assertEqual(info["sar"], "16:9")
        self.assertAlmostEqual(info["sarRatio"], 16 / 9, places=4)

    def test_film_mux_uses_setts_bsf_and_fixed_timescale(self):
        captured: list[list[str]] = []
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "film.mp4"
            pcm = bytes(15 * 24000 * 2)
            stream = io.BytesIO(pcm + b"\x00\x00\x00\x01\x67\x64\x00\x28")
            with patch.object(config, "FFMPEG", "ffmpeg"), \
                    patch.object(media, "run", side_effect=lambda args, **_: captured.append(args)), \
                    patch.object(media, "check_studio_output"):
                studio_export.export_mux_stream(stream, len(pcm) + 8, out, fps=24, width=1080, height=1920)
        self.assertEqual(len(captured), 1)
        cmd = captured[0]
        self.assertIn("-bsf:v", cmd)
        self.assertIn("setts=dts=N/24/TB:pts=N/24/TB", cmd)
        self.assertIn("-video_track_timescale", cmd)
        self.assertEqual(cmd[cmd.index("-video_track_timescale") + 1], "24000")
        self.assertNotIn("-probesize", cmd)


if __name__ == "__main__":
    unittest.main()
