"""导出任务按素材探测，同时保留各片段独立的裁切和顺序。"""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from yanhu import config, media, render


class RenderPlanTests(unittest.TestCase):
    def test_probes_unique_sources_within_each_job(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(config, "SESSIONS", Path(tmp)), \
                patch.object(config, "find_font", return_value=None):
            directory = render.session_dir("test")
            for name in ("a", "b"):
                (directory / "media" / f"{name}.mp4").touch()
            clips = [
                {"asset": "a", "start": 0, "end": 1},
                {"asset": "b", "start": 2, "end": 4},
                {"asset": "a", "start": 5, "end": 6},
            ]
            with patch.object(media, "probe", return_value={"duration": 12, "hasAudio": True}) as probe:
                for run in (1, 2):
                    command, total = render.build_command({"session": "test", "clips": clips}, directory)
                    self.assertEqual(probe.call_count, 2 * run)
                    self.assertEqual(total, 4)
                    inputs = [Path(command[i + 1]).stem for i, arg in enumerate(command) if arg == "-i"]
                    self.assertEqual(inputs, ["a", "b", "a"])
                    self.assertIn("trim=start=5.000:end=6.000", command[command.index("-filter_complex") + 1])
