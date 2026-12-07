# 项目架构

## 分层原则

项目按“浏览器交互、HTTP 接口、业务服务、运行环境适配”分层。外部模型与二进制文件不进入源码目录，通过路径探测或 `.env` 连接。

```text
浏览器页面
  ├─ 页面模块：品牌、菜单、录屏、渲染
  ├─ 主控制器：素材、时间线、播放器、协同建议
  └─ 基础模块：通用工具、本地视觉分析
          ↓ HTTP/JSON
SafeHandler：流式读写、同源校验、静态资源、安全头
          ↓
业务服务：剧本、菜单、素材语义、媒体、渲染、字幕
          ↓
运行适配：FFmpeg、字体、Whisper、FocuSee 外部组件
```

## 后端模块

- `server.py`：进程入口和业务路由，不承担通用 HTTP 实现。
- `yanhu/http_base.py`：安全 HTTP 基类、请求体限制、流式文件传输、静态目录隔离。
- `yanhu/config.py`：读取 `.env`、业务常量和模型配置。
- `yanhu/runtime.py`：查找 FFmpeg、ffprobe、字体和外部 FocuSee 目录。
- `yanhu/speech/service.py`：离线字幕服务和模型选择。
- `yanhu/speech/adapters.py`：标准 whisper.cpp 与 `Fs_whisper.exe` 差异适配。
- `yanhu/offline_speech.py`：保留的兼容入口，新代码不应继续堆入该文件。
- `yanhu/analyze.py`、`script_gen.py`、`menu_gen.py`、`render.py`：领域服务。

## 前端模块

- `web/app.js`：应用状态与主流程协调。
- `web/js/utils.js`：选择器、转义、ID、时间格式等通用工具。
- `web/js/vision-analysis.js`：浏览器抽帧、画质指标和候选片段推荐。
- `web/brand.js`、`menu.js`、`capture.js`、`render.js`：独立功能模块。

新增代码时应优先放入职责相符的小模块，避免再次扩大 `app.js` 或 `server.py`。

## 外部资源边界

`.tools/` 和外部 `FocuSee_Offline_MiaoMiao` 都是运行资源，不属于源码。程序只读取已有模型与组件，不修改外部目录。`.work/` 是临时缓存，也不应进入源码包。
