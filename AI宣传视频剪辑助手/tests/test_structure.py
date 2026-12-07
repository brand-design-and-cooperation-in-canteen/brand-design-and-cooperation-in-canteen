"""不启动服务的结构与兼容性测试。"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from yanhu import config, offline_speech, runtime
from yanhu.speech import adapters
from yanhu.version import VERSION

ROOT = Path(__file__).resolve().parent.parent


class StructureTests(unittest.TestCase):
    def test_version_is_consistent(self):
        presets = json.loads((ROOT / "data" / "presets.json").read_text(encoding="utf-8"))
        self.assertEqual(presets["version"], VERSION)
        self.assertIn(f'version: "{VERSION}"', (ROOT / "web" / "app.js").read_text(encoding="utf-8"))

    def test_frontend_modules_are_loaded_before_app(self):
        html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
        self.assertLess(html.index("./js/utils.js"), html.index("./app.js"))
        self.assertLess(html.index("./js/vision-analysis.js"), html.index("./app.js"))

    def test_windows_launcher_exists(self):
        self.assertTrue((ROOT / "启动盐火.cmd").is_file())
        self.assertTrue((ROOT / "launch.py").is_file())

    def test_compatibility_speech_entry(self):
        self.assertIsInstance(offline_speech.available_models(), list)
        self.assertIn(offline_speech.source_label(),
                      {"FocuSee 本地组件", "项目本地组件", "系统组件", "未配置"})

    def test_focusee_adapter_selection(self):
        self.assertTrue(adapters.is_focusee_engine("Fs_whisper.exe"))
        self.assertFalse(adapters.is_focusee_engine("whisper-cli.exe"))

    def test_external_runtime_is_read_only_reference(self):
        if config.FOCUSEE_ROOT:
            self.assertTrue(runtime.find_focusee_root(config.ROOT).is_dir())
            self.assertFalse(str(config.FOCUSEE_ROOT).startswith(str(config.ROOT)))


if __name__ == "__main__":
    unittest.main()
