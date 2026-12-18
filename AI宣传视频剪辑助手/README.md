# 盐火 · AI 宣传视频剪辑工作台

面向餐饮品牌内容生产的本地 H5 工作台。它将品牌策划、剧本和分镜、视频素材分析、自动粗剪、人工协同编辑、菜单文案与真实 MP4 导出放在一条工作流中。

当前版本：`0.4.1`

项目默认使用虚构的“示例餐馆”和演示价格，不包含真实客户数据。没有云端模型密钥时，剧本、菜单、本地画质分析、人工剪辑和 MP4 导出仍可运行；配置兼容的多模态模型后，可增加菜品、人物、动作、精彩时刻和语音内容理解。

架构说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，安全边界见 [docs/SECURITY.md](docs/SECURITY.md)，版本变化见 [docs/CHANGELOG.md](docs/CHANGELOG.md)。

按当前代码整理的功能清单、模块地图、导出链路与能力边界见 [docs/功能说明.md](docs/功能说明.md)；后续优化路线与实现参考模板见 [docs/优化方案-FocuSee对标.md](docs/优化方案-FocuSee对标.md)。

## 一、主要功能

### 1. 策划与剧本

- 根据主题、平台、成片时长、画幅和内容风格生成短视频方案。
- 输出开场钩子、旁白、字幕、分镜、运镜、光线、声音和拍摄清单。
- 为各分镜生成可供视频生成平台使用的提示词。
- 检查广告法常见极限词，并给出发布标题和内容建议。
- 未连接云端模型时自动使用本地模板，不影响现场演示。

### 2. 素材导入与内容分析

- 支持导入 MP4、MOV、M4V、WebM、MKV、AVI 等常见视频。
- 在浏览器本地计算曝光、清晰度、饱和度和运动强度，推荐画面质量较好的区间。
- 配置多模态 AI 后，可识别菜品、烹饪、人物、门店、顾客、精彩动作和叙事用途。
- 支持浏览器录制屏幕或应用窗口并作为新素材导入。
- 支持可选的本地离线语音识别，按原声字幕挑选片段。

### 3. 自动粗剪与人机协同

- 综合画质、运动强度、AI 精彩时刻和所选风格生成第一版时间线。
- 支持连续预览多个片段组成的成片，而不只是预览单段素材。
- 支持片段排序、起止点调整、播放头分割、复制、删除、锁定和撤销。
- 支持字幕预览以及“采纳/忽略”剪辑建议。
- 可用自然语言提交“加快节奏”“保留/锁定镜头”“增强烟火气”等基础修改意图。
- 可将当前策划、素材分析结果和剪辑决策导出为 JSON 工程数据。

> 当前自动剪辑属于“视觉质量分析 + 可选多模态语义理解 + 规则化剪辑决策”。它能生成可继续编辑的智能粗剪，但不等同于专业剪辑软件的完整音视频轨道，也不会保证一次生成即为最终商业成片。

### 4. 品牌与多门店

- 维护品牌名、主理人、口号、内容调性、人格关键词和核心卖点。
- 保存多家门店的城市、差异化卖点、目标客群和招牌菜。
- 剧本、菜单、字幕和水印可复用同一份品牌资产。
- 品牌配置保存在当前浏览器的本地存储中。

### 5. 菜单与文案

- 逐道生成菜单卡文案、社交媒体文案、拍摄建议和定价区间建议。
- 统计菜单分类与价格结构，提示缺少的品类和结构问题。
- 支持生成多门店内容包并导出 JSON。

### 6. MP4 成片交付

- 将浏览器时间线交给本机 FFmpeg 进行真实渲染。
- 支持 9:16、16:9、1:1 和 4:5 画幅。
- 支持片段裁切、尺寸统一、拼接、音轨对齐、字幕烧录和品牌水印。
- 输出 H.264/AAC MP4，可直接预览或下载。

## 二、运行要求

基础运行需要：

- Windows、macOS 或 Linux；当前一键启动脚本面向 Windows。
- Python 3.10 或更高版本。
- Chrome、Edge 等较新的 Chromium 浏览器。

推荐安装：

- FFmpeg 和 ffprobe：用于视频探测、AI 抽帧、录屏整理和 MP4 导出。
- whisper.cpp 与多语言 GGML 模型：仅在需要完全离线字幕时使用。
- 兼容的云端模型 API：仅在需要多模态语义理解和大模型文案改写时使用。

Python 后端只使用标准库，不要求执行 `pip install`。

## 三、快速启动

### Windows 一键启动

直接双击根目录中的：

```text
启动盐火.cmd
```

启动器会优先使用 `.tools/python/python.exe`；如果项目没有附带便携 Python，则自动寻找系统中的 `py` 或 `python`。默认端口被占用时会自动选择其他可用端口，并打开浏览器。黑色服务窗口需要在使用期间保持开启，关闭窗口即停止工作台。

也可以在项目目录打开 PowerShell 后运行：

```powershell
.\start.ps1
```

如果 PowerShell 阻止脚本执行，可以直接使用 Python：

```powershell
python server.py --open
```

启动成功后访问：

```text
http://127.0.0.1:4173
```

### macOS / Linux

```bash
python3 server.py --open
```

如果端口 4173 已被占用，可改用其他端口：

```powershell
python server.py --port 4188 --open
```

## 四、FFmpeg 配置

从 FFmpeg 官方渠道安装 FFmpeg 和 ffprobe，并将其所在目录加入系统 `PATH`。重启终端后检查：

```powershell
ffmpeg -version
ffprobe -version
```

也可以在 `.env` 中填写明确路径：

```dotenv
YANHU_FFMPEG=C:\path\to\ffmpeg.exe
YANHU_FFPROBE=C:\path\to\ffprobe.exe
```

项目也会检查以下本地位置：

```text
.tools/ffmpeg/bin/ffmpeg.exe
.tools/ffmpeg/bin/ffprobe.exe
```

未安装 FFmpeg 时，剧本、品牌、菜单和部分前端编辑能力仍可使用，但视频抽帧分析、录屏整理和 MP4 导出不可用。

## 五、云端 AI 配置

复制 `.env.example` 为 `.env`：

```powershell
Copy-Item .env.example .env
```

推荐使用中性的配置名：

```dotenv
AI_API_KEY=你的密钥
AI_BASE_URL=https://你的服务地址/v1

YANHU_TEXT_MODEL=服务支持的文本模型
YANHU_VISION_MODEL=服务支持的视觉模型
YANHU_TRANSCRIBE_MODEL=服务支持的转写模型
```

系统可适配常见的 Chat Completions、Responses 和 Messages 风格接口。模型名、接口能力和费用以实际服务商为准。

旧版配置名仍可使用：

```dotenv
OPENAI_API_KEY=
OPENAI_BASE_URL=
```

新旧配置同时存在时，优先使用 `AI_API_KEY` 和 `AI_BASE_URL`。不要把真实 `.env`、密钥或服务地址提交到仓库或发给他人。

### 无密钥联调

需要测试 AI 操作流程但暂时没有模型服务时，可在 `.env` 中设置：

```dotenv
YANHU_AI_MOCK=1
```

联调模式仍会真实执行 FFmpeg 抽帧，但语义标签和字幕为模拟结果，只应用于功能演示，不能用于评价真实识别质量。

## 六、离线字幕配置

离线字幕使用 whisper.cpp 的 `whisper-cli` 和多语言 GGML 模型。

### 直接复用现有 FocuSee 离线组件

如果项目与 `FocuSee_Offline_MiaoMiao` 都放在桌面，工作台会自动寻找其中的：

```text
FocuSee_Offline_MiaoMiao/app/FFmpeg/Fs_whisper.exe
FocuSee_Offline_MiaoMiao/app/FFmpeg/ffmpeg.exe
FocuSee_Offline_MiaoMiao/app/FFmpeg/ffprobe.exe
FocuSee_Offline_MiaoMiao/app/config-data/iMobie/FocuSee/SubtitleModel/Nano.bin
FocuSee_Offline_MiaoMiao/app/config-data/iMobie/FocuSee/SubtitleModel/Basic.bin
FocuSee_Offline_MiaoMiao/app/config-data/iMobie/FocuSee/SubtitleModel/Pro.bin
```

程序只读取这些文件，不会复制、改名或修改 2GB 左右的模型资源。界面会显示“FocuSee 本地组件”以及实际可用的 Nano、Basic、Pro 档位。

如果目录不在项目附近，可在 `.env` 中指定：

```dotenv
YANHU_FOCUSEE_DIR=D:\path\to\FocuSee_Offline_MiaoMiao
```

也可以分别指定字幕引擎和模型目录：

```dotenv
YANHU_WHISPER=D:\path\to\Fs_whisper.exe
YANHU_MODEL_DIR=D:\path\to\SubtitleModel
```

只有在你对该离线包、程序和模型拥有合法使用权限时才应启用这种复用方式。盐火项目不会把这些外部二进制文件或模型重新打包。

### 使用标准 whisper.cpp

1. 从 [whisper.cpp 发布页](https://github.com/ggml-org/whisper.cpp/releases) 获取适合当前系统的程序。
2. 将 `whisper-cli` 加入 `PATH`，或在 Windows 下放到：

```text
.tools/whisper/Release/whisper-cli.exe
```

3. 从 [whisper.cpp 模型库](https://huggingface.co/ggerganov/whisper.cpp/tree/main) 获取相应多语言模型，并按下面的文件名放入 `.tools/models/`：

| 界面档位 | 对应模型 | 本地文件名 |
| --- | --- | --- |
| Nano | base | `Nano.bin` |
| Basic | small | `Basic.bin` |
| Pro | medium | `Pro.bin` |

档位越高通常识别效果越好，但需要更多内存和处理时间。请自行核对 whisper.cpp 与模型文件的许可证。

## 七、推荐操作流程

1. 在“策划与剧本”中填写主题、平台、时长、画幅、风格和卖点，生成剧本及分镜。
2. 在“素材导入”中添加多个视频，先执行本地内容分析。
3. 如果已配置云端模型，再执行“AI 理解”，获得菜品、人物、动作和精彩时刻标签。
4. 点击自动成片，生成第一版粗剪时间线。
5. 在成片监看器中连续播放，检查镜头顺序、节奏和字幕。
6. 通过拖动排序、起止时间、分割、删除、复制和锁定进行人工调整。
7. 审核 AI 建议，只采纳符合实际内容的修改。
8. 在“MP4 成片交付”中选择画幅、字幕和水印，渲染并下载成片。
9. 如需保留剪辑决策，可同时导出 JSON 工程数据。

为了获得较好的自动粗剪效果，建议导入多个内容明确的短素材，例如食材准备、下锅动作、厨师人物、成品特写、门店环境和顾客互动。单个长视频只抽取有限数量的采样帧，可能错过极短动作。

## 八、当前限制

- 单个上传视频最大 200MB。
- 单条成片最长 180 秒；编辑操作也会限制过多的时间线片段。
- 刷新页面后，浏览器不能恢复已导入视频文件，需重新选择素材。
- 当前没有完整的音乐节拍分析、独立音频轨、关键帧运镜编辑、字幕样式模板、标注与画面包装；运动模糊与 GIF 导出也尚未提供。
- 品牌短片三档导出固定为 1080×1920 / 24fps / 15 秒，没有独立字幕轨与自定义水印控件。
- 主体追踪与自动取景只在受控素材上验证过，真实厨房蒸汽与多人遮挡场景仍需实测。
- 自然语言剪辑只支持有限意图，未识别的指令会转换为人工建议，不会任意修改时间线。
- 自动分析结果可能出错，涉及人物授权、菜品信息、价格、广告法和品牌事实时必须人工复核。
- 本项目是单机演示和比赛原型，不是带账号、权限、审计和任务队列的多用户生产系统。

## 九、数据、隐私与安全

### 本地处理

- 浏览器预览、本地画质分析、时间线编辑和品牌配置在本机完成。
- 导入的原始素材与渲染结果存入项目下的 `.work/`。
- `.work/sessions/` 保存当前会话上传的素材。
- `.work/renders/` 保存渲染任务与 MP4。
- 缓存默认保留约 12 小时，服务启动时和运行期间会定时清理。

### 云端处理

启用云端 AI 理解后，系统会向所配置的服务发送抽取的视频帧；在接口支持时，也可能发送音频用于语音转写。上传真实顾客、员工、未公开菜品或经营信息前，应取得必要授权，并确认模型服务商的数据处理政策。

### 网络边界

默认只监听 `127.0.0.1`，仅当前电脑可访问。不要把端口直接映射到公网。

确需在可信局域网临时演示时，必须显式运行：

```powershell
python server.py --host 你的局域网地址 --port 4173 --allow-network
```

局域网模式没有账号登录和用户鉴权，其他可访问该地址的人可能上传视频、触发渲染或消耗 AI 额度。演示结束后应立即关闭服务。

打包、提交或分享源码前，请确认未包含：

```text
.env
.env.local
.work/
.tools/
```

上述内容已加入 `.gitignore`，但制作压缩包时仍应人工复核。

## 十、项目目录

```text
.
├─ server.py                 本地 HTTP 服务与 API 路由
├─ launch.py                 双击启动时的端口选择与浏览器启动
├─ 启动盐火.cmd              Windows 双击启动入口
├─ start.ps1                 Windows 一键启动脚本
├─ .env.example              AI、FFmpeg 与字体配置示例
├─ data/
│  └─ presets.json           虚构品牌、门店和菜品演示数据
├─ yanhu/
│  ├─ config.py              配置加载与业务常量
│  ├─ runtime.py             FFmpeg、字体与外部资源探测
│  ├─ http_base.py           安全 HTTP、流式读写和静态资源服务
│  ├─ version.py             后端统一版本号
│  ├─ llm.py                 兼容模型接口的最小客户端
│  ├─ analyze.py             视频抽帧、多模态理解和语音转写
│  ├─ media.py               FFmpeg/ffprobe 媒体处理、NVENC 选择与 MJPEG 校验
│  ├─ offline_speech.py      离线字幕兼容入口
│  ├─ speech/
│  │  ├─ service.py          模型发现与字幕推理服务
│  │  └─ adapters.py         whisper-cli/Fs_whisper 差异适配
│  ├─ script_gen.py          剧本、分镜和合规检查
│  ├─ menu_gen.py            菜单文案与结构诊断
│  ├─ narration.py           配音、降噪与复听
│  ├─ qwen_voice.py          Qwen3-TTS 常驻进程
│  ├─ render.py              时间线到 MP4 的后台渲染
│  └─ studio_export.py       15 秒短片三档直出（MJPEG / WebCodecs / EDL）
├─ web/
│  ├─ index.html             工作台页面
│  ├─ app.js                 素材分析、自动粗剪和剪辑器
│  ├─ js/
│  │  ├─ utils.js            前端通用工具
│  │  ├─ vision-analysis.js  浏览器本地视觉分析
│  │  ├─ studio.js           品牌短片工作台与三档导出
│  │  ├─ framing.js          裁切、主体追踪、取景检查与 WebGL2 调色
│  │  ├─ promo.js            五渠道宣传方案与封面
│  │  ├─ founder.js          主理人成长片与采访授权
│  │  ├─ audition.js         人声波形与循环复听
│  │  ├─ director.js         导演重排、采访亮点与配乐
│  │  ├─ cutaways.js         采访配画登记与撤回
│  │  ├─ live-shots.js       实拍镜头缓存与预览混音
│  │  └─ subtitles.js        SRT 解析与字幕时间投影
│  ├─ brand.js               品牌及多门店资产
│  ├─ menu.js                菜单模块
│  ├─ render.js              MP4 渲染交互
│  ├─ capture.js             屏幕录制
│  └─ styles.css             页面样式
├─ scripts/
│  └─ smoke_test.py          后端接口冒烟测试（需先启动服务）
├─ tests/
│  ├─ test_structure.py      模块结构与兼容性测试
│  ├─ test_render_plan.py    渲染任务计划测试
│  └─ test_perf_backend.py   导出链路与性能回归测试
├─ docs/
│  ├─ ARCHITECTURE.md        分层和模块职责
│  ├─ SECURITY.md            安全边界
│  ├─ CHANGELOG.md           版本变化
│  ├─ 功能说明.md            按代码事实整理的功能与能力边界
│  └─ 优化方案-FocuSee对标.md 对标分析、路线图与实现参考模板
├─ LICENSE.md                项目自身使用许可
├─ THIRD_PARTY_NOTICES.md    外部程序、模型和字体说明
└─ FIXES-2026-12-06.md       安全与交付修订记录
```

## 十一、测试

先启动服务，再在另一个终端运行：

```powershell
python scripts/smoke_test.py
```

不启动服务也可以先运行模块结构测试：

```powershell
python -m unittest discover -s tests -v
```

使用其他端口时：

```powershell
python scripts/smoke_test.py --base http://127.0.0.1:4188
```

测试覆盖模块加载与版本一致性、健康状态、静态目录隔离、跨站请求防护、剧本与分镜、菜单结构以及渲染错误处理。测试通过不代表具体模型的识别质量已经得到验证；真实模型仍需用实际餐饮素材单独评估。

## 十二、常见问题

### 页面能打开，但不能导出 MP4

检查启动窗口是否识别到 FFmpeg 和 ffprobe。确认 `ffmpeg -version`、`ffprobe -version` 可以在同一终端运行，然后重启工作台。

### “AI 理解”按钮不可用

检查 `.env` 是否位于 `server.py` 同级目录，是否填写了 `AI_API_KEY`、`AI_BASE_URL` 和服务支持的视觉模型名。修改配置后需要重启服务。

### 页面提示“本机尚未配置离线转写组件”

确认 FocuSee 离线目录位于桌面且名称仍为 `FocuSee_Offline_MiaoMiao`，或者在 `.env` 中设置 `YANHU_FOCUSEE_DIR`。如果使用标准 whisper.cpp，则检查 `whisper-cli`、FFmpeg、ffprobe 和至少一个模型文件是否都能找到。

### 云端模型返回 401、403、404 或 429

- 401：通常是密钥错误。
- 403：通常是模型或接口权限不足。
- 404：通常是服务地址、接口路径或模型名不正确。
- 429：通常是额度不足或请求频率受限。

### 导入视频后浏览器无法播放

浏览器对某些 MOV、MKV 或专业编码支持有限。可以先转为 H.264/AAC MP4 再导入。服务端能识别某个容器，不代表浏览器一定能直接预览其编码。

### 字幕出现方框或乱码

系统会自动查找常见中文字体。也可以在 `.env` 中指定：

```dotenv
YANHU_FONT=C:\Windows\Fonts\msyh.ttc
```

### 刷新后素材不见了

浏览器安全机制不允许网页在刷新后重新获得本地文件访问权。当前版本只自动保存部分策划与品牌数据，视频素材需要重新导入。

### 端口被占用

关闭旧的工作台进程，或使用其他端口：

```powershell
python server.py --port 4188 --open
```

## 十三、许可证与第三方说明

本项目当前用于团队内部开发、教学展示和赛事评审，项目自身许可见 [LICENSE.md](LICENSE.md)。未经权利人确认，不应擅自公开发布或改成其他开源许可证。

FFmpeg、whisper.cpp、语音模型、系统字体和云端模型服务不属于本项目自有代码，各自适用独立许可证或服务条款，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

安全与交付修订详情见 [FIXES-2026-12-06.md](FIXES-2026-12-06.md)。

## 十四、开发维护约定

- 新增前端基础能力优先放入 `web/js/`，`app.js` 只负责协调应用状态和模块调用。
- 新增媒体工具或外部资源探测放入 `yanhu/runtime.py`，不要混入模型业务配置。
- 新增字幕引擎在 `yanhu/speech/adapters.py` 适配，对外保持统一结果结构。
- 通用 HTTP、安全或流式传输逻辑放入 `yanhu/http_base.py`，业务接口留在 `server.py`。
- 修改版本时同步更新 `yanhu/version.py`、前端工程导出版本、展示版本和 `data/presets.json`，并运行结构测试。
- 不把 `.work/`、`.tools/`、外部模型或真实 `.env` 放入源码包。
