"""离线字幕能力入口。"""

from .service import available_models, executable, model_file, source_label, transcribe, transcribe_file

__all__ = ["available_models", "executable", "model_file", "source_label", "transcribe", "transcribe_file"]
