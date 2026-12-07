"""向后兼容入口；新代码位于 yanhu.speech。"""

from .speech import available_models, executable, model_file, source_label, transcribe, transcribe_file

__all__ = ["available_models", "executable", "model_file", "source_label", "transcribe", "transcribe_file"]
