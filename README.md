# 盐火 · AI 宣传视频剪辑工作台

比赛团队的餐饮宣传视频剪辑工具。导入自有素材后，可安排分镜、调整时间线、制作字幕并导出成片。公开演示使用虚构门店和示例价格。

## 在本机启动

安装 Python 3.10 或更新版本。解压下载包，在含有 server.py 的目录打开终端，运行：

    python server.py --open

浏览器会打开 http://127.0.0.1:4173 。剧本和菜单可以使用本地规则生成。要使用云端模型，可把 .env.example 复制为 .env，填写服务方提供的密钥、地址和模型名称，然后重启服务。

## 视频导出与离线字幕

- 抽帧和导出需要 FFmpeg 与 ffprobe。安装后将两者所在目录加入 PATH，再重启工作台。[FFmpeg 下载](https://ffmpeg.org/download.html)
- 离线字幕另需 whisper-cli，将其加入 PATH。从模型库选一个多语言 GGML 权重，并存入项目的 .tools/models/ 目录。ggml-base.bin 对应 Nano.bin，ggml-small.bin 对应 Basic.bin，ggml-medium.bin 对应 Pro.bin。使用相应名称保存后重启服务。[whisper.cpp 发布页](https://github.com/ggml-org/whisper.cpp/releases) · [模型库](https://huggingface.co/ggerganov/whisper.cpp/tree/main)

本包提供比赛团队的工作台源码。外部程序和模型通过各自的发布渠道获取，依其许可使用。


## 录屏和剪辑

录制前可勾选麦克风和三秒倒数。录制中可暂停、继续，结束后素材进入剪辑台。选择时间线片段，拖动两端调整入点和出点。在片段检查器可查看原声波形，选择焦点、平滑推近、淡入淡出与原声音量。“按画面运动推荐焦点”会比较片段采样帧，选择运动较明显的一侧。配乐轨支持导入一段音频、调音量与首尾淡化。

“保存本机剪辑”会把素材、时间线、字幕识别结果和配乐保存到当前浏览器。通过相同地址和端口打开，点击“恢复本机剪辑”继续编辑。每次手动保存会更新当前存档。单文件上限 200 MiB。服务绑定本机，启动时清理超过 12 小时的临时会话与成片。

配置文件支持 AI_API_KEY、AI_BASE_URL 和 AI_*_MODEL，兼容旧变量名。组件来源和许可见 [RIGHTS.md](RIGHTS.md)。
