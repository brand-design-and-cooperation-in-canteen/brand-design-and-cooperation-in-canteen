# 使用与来源

盐火是参赛团队的本地视频剪辑工具。源码权利归相应权利人，项目使用许可见 [LICENSE.md](LICENSE.md)。授权事宜请联系项目贡献者。

- Python 从 [Python 官网](https://www.python.org/downloads/) 安装，遵循 PSF 许可及发行包声明。
- FFmpeg 和 ffprobe 从 [FFmpeg](https://ffmpeg.org/download.html) 获取。根据构建配置适用 LGPL 或 GPL 等条款，见[许可说明](https://ffmpeg.org/legal.html)。
- 离线字幕调用 [whisper.cpp](https://github.com/ggml-org/whisper.cpp)，其代码采用 MIT 许可。Whisper 多语言权重来自 [Whisper](https://github.com/openai/whisper)，转换版来源见[模型库](https://huggingface.co/ggerganov/whisper.cpp)。
- 字体由操作系统提供。视频、录屏和企业素材由使用者导入，按各自授权使用。

公开源码包仅分发文本文件。录制、推近和剪辑效果通过浏览器媒体 API 和本机 FFmpeg 实现。
