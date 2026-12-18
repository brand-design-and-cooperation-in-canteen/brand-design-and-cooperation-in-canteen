# 项目架构

## 分层原则

项目按“浏览器交互、HTTP 接口、业务服务、运行环境适配”分层。外部模型与二进制文件不进入源码目录，通过路径探测或 `.env` 连接。

```text
浏览器页面
  ├─ 页面模块：品牌、菜单、录屏、渲染
  ├─ 工作台模块：品牌短片(studio)、宣传方案(promo)、成长片(founder)、人声(audition)
  ├─ 剪辑辅助模块：导演重排(director)、配画(cutaways)、实拍镜头(live-shots)、字幕(subtitles)、取景与调色(framing)
  ├─ 主控制器：素材、时间线、播放器、协同建议
  └─ 基础模块：通用工具、本地视觉分析
          ↓ HTTP/JSON
SafeHandler：流式读写、同源校验、静态资源、安全头
          ↓
业务服务：剧本、菜单、素材语义、媒体、渲染、短片直出、配音、字幕
          ↓
运行适配：FFmpeg、字体、Whisper、Qwen、FocuSee 外部组件
```

## 后端模块

- `server.py`：进程入口和业务路由，不承担通用 HTTP 实现。
- `yanhu/http_base.py`：安全 HTTP 基类、请求体限制、流式文件传输、静态目录隔离。
- `yanhu/config.py`：读取 `.env`、业务常量和模型配置。
- `yanhu/runtime.py`：查找 FFmpeg、ffprobe、字体和外部 FocuSee 目录。
- `yanhu/media.py`：FFmpeg 封装、NVENC 选择、媒体探针、MJPEG 校验。
- `yanhu/speech/service.py`：离线字幕服务和模型选择。
- `yanhu/speech/adapters.py`：标准 whisper.cpp 与 `Fs_whisper.exe` 差异适配。
- `yanhu/offline_speech.py`：保留的兼容入口，新代码不应继续堆入该文件。
- `yanhu/analyze.py`、`script_gen.py`、`menu_gen.py`、`render.py`：领域服务。
- `yanhu/studio_export.py`：15 秒短片三档直出（MJPEG 流、WebCodecs 封装、EDL 服务端合成）。
- `yanhu/narration.py`、`yanhu/qwen_voice.py`：配音、降噪、复听与 Qwen 常驻进程。

## 前端模块

- `web/app.js`：应用状态与主流程协调。
- `web/js/utils.js`：选择器、转义、ID、时间格式等通用工具。
- `web/js/vision-analysis.js`：浏览器抽帧、画质指标和候选片段推荐。
- `web/js/studio.js`：品牌短片工作台与三档导出。
- `web/js/framing.js`：裁切、主体追踪、取景检查与 WebGL2 调色。
- `web/js/promo.js`、`founder.js`、`audition.js`：宣传方案、主理人成长片与采访授权、人声波形复听。
- `web/js/director.js`、`cutaways.js`、`live-shots.js`、`subtitles.js`：导演重排与配乐、采访配画、实拍镜头、字幕投影。
- `web/brand.js`、`menu.js`、`capture.js`、`render.js`：独立功能模块。

新增代码时应优先放入职责相符的小模块，避免再次扩大 `app.js` 或 `server.py`。

## 短片导出的三个出口

品牌短片固定 1080×1920 / 24fps / 15 秒，按可用性依次降级：

1. **EDL 直出**：浏览器生成逐镜透明叠加 PNG + PCM + 声明式 JSON，服务端 `yanhu/studio_export.py:export_edl` 用 FFmpeg 合成。
2. **WebCodecs**：浏览器编码 Annex-B H.264，服务端 `export_mux_stream` 零重编码封装。
3. **MJPEG 回退**：浏览器逐帧 JPEG + PCM，服务端 `export_mjpeg_stream` 流式合成。

三者共用 `web/js/studio.js` 的 `draw()` 绘制流程；**新增画面装饰类功能（聚光灯、标注、包装）必须同时接入 `draw()` 与 `renderOverlayPngBase64()`**，否则 EDL 档会与预览不一致。

## 外部资源边界

`.tools/` 和外部 `FocuSee_Offline_MiaoMiao` 都是运行资源，不属于源码。程序只读取已有模型与组件，不修改外部目录。`.work/` 是临时缓存，也不应进入源码包。
