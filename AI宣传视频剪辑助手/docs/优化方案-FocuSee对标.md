# 盐火优化方案 · 对标 FocuSee

> 整理日期：2026-12-18（第二轮扩充）　基线：`main@9c95231`
> 现状结论均来自代码（见 [功能说明.md](功能说明.md)）；开源项目的 star、许可证、最近推送时间均为 2026-12-18 用 `gh api repos/<owner>/<repo>` 实测；**落地前仍请自行核对仓库当前 LICENSE 与源码**。

## 一、为什么要对标 FocuSee

盐火和 FocuSee 面向的场景不同（餐饮宣传片 vs 录屏演示），但"**录完不用怎么动手就能出片**"的产品逻辑是同一类：自动缩放、聚光灯、字幕、背景包装、多比例导出。FocuSee 已经把这套交互验证过，盐火可以直接搬**交互与算法思路**，不必照搬实现。

FocuSee 公开能力（来源见文末）：

- 录制：全屏 / 窗口 / 自定义区域，摄像头 + 麦克风 + 系统声音，内置提词器，手机 USB 录制，4K 60fps。
- 智能：自动缩放（跟随点击，可手动增删改）、光标效果、自动字幕（50+ 语言，可改文字/时间/样式）、AI 降噪、去除沉默与语气词、AI 虚拟形象、AI 背景移除。
- 编辑：裁剪拆分、背景/边距/圆角/阴影/设备边框、文字/形状/箭头/马赛克/高亮标注、**聚光灯**、快捷键显示、摄像头与屏幕布局、背景音乐、字幕样式模板、摄像头美颜、3D 运动。
- 导出：16:9 / 9:16 / 1:1 / 4:3 与自定义比例、MP4 + GIF、自定义水印、链接分享。

## 二、能力对标矩阵

| FocuSee 能力 | 盐火现状 | 判定 | 搬入建议 |
| --- | --- | --- | --- |
| 自动缩放 / 平滑推拉 | 短片工作台有 in/out/pan/still + 余弦缓动、主体框跟随 | 部分 | 已有基础，缺**关键帧编辑**；优先做"跟随主体"而非完整关键帧 |
| 聚光灯（局部高亮） | 已实现 | **已实现** | 随 PR #87 合入（见第三节 P0-1） |
| 标注 / 箭头 / 高亮 / 马赛克 | 已实现（三类） | **已实现** | 随 PR #92 合入：菜品名 + 价格标签 + 箭头（见 P0-3） |
| 背景 / 边距 / 圆角 / 阴影 / 设备边框 | 仅 `contain` 纯色底、宣传叠加模糊背景 | 部分 | P1-1：竖屏成片包装（需求见 #78） |
| 自动字幕 + 字幕样式模板 | 有 SRT、字幕轨、烧录；无样式模板、无动效 | 部分 | P0-2：样式模板 + 逐词高亮 + 安全区（需求见 #75） |
| AI 降噪 / 人声增强 | 有轻降噪、波形复听、噪声标记 | 部分 | 保持；把"降噪前后对比"做成默认动作 |
| 去除沉默与语气词 | 有片尾与片中静音检测 | 部分 | P2：扩展为自动剪口播停顿 |
| 提词器 | 已实现 | **已实现** | 随 PR #100 合入：浏览器浮层不入采集流 |
| 摄像头录制 / 画中画 | 摄像头采集与提词已实现，小窗画中画待补 | 部分 | 随 PR #100 合入摄像头采集 |
| 多比例导出 | 五渠道 + 短片工作台四比例一次导出 | **已实现** | 随 PR #102 合入 |
| GIF 导出 | 调色板量化 + 自动降档（≤10 MB） | **已实现** | 随 PR #91 合入 |
| 自定义水印 | 短片只有固定署名角标 | 部分 | P1：与品牌资产打通 |
| 模板 / 预设 | 支持自定义工程模板保存/套用/导入导出 | **已实现** | 随 PR #94 合入 |
| 撤销 / 重做 | 时间线成对撤销与重做 | **已实现** | 随 PR #89 合入 |
| 运动模糊 / 3D 运动 | 无 | 缺失 | P2：收益低、成本高 |
| 链接分享 / 云存储 | 无 | 缺失 | 不做：与"本地处理"定位冲突 |

## 三、优先级路线图

### P0（比赛交付前，直接影响成片质量）

#### P0-1 聚光灯强调 ✅ 已实现（随 PR #87 合入）

- 现状证据：`web/js/studio.js:142-150` 只有固定上下渐变遮罩，无局部高亮。
- 目标：每个镜头可开启聚光灯，指定区域保持原亮度，其余压暗并羽化；可跟随主体框。
- 验收：预览、浏览器 MJPEG、WebCodecs、服务端 EDL 三条导出链路画面一致；关闭时与现有输出逐像素一致。
- 参考：FocuSee 聚光灯；`web/js/studio.js:draw` 与 `renderOverlayPngBase64` 双出口。
- 实现 PR：[#87](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/pull/87)（已合入）。

#### P0-2 字幕样式模板与逐词高亮

- 现状证据：成片字幕是静态 drawtext 时间窗（`yanhu/render.py:733-758`），短片标题只有淡入上移（`web/js/studio.js:169-197`）。
- 目标：提供 3~4 套字幕样式（描边、底栏、逐词高亮），并按平台安全区避让。
- 验收：同一文案在四套样式下导出均可读；逐词高亮与配音时间对齐误差 < 1 帧。
- 参考：RushKit 的字幕样式与安全区工具（MIT）。

#### P0-3 标注与价格标签 ✅ 已实现（随 PR #92 合入）

- 现状证据：全仓无标注/贴纸/箭头实现。
- 目标：镜头内可添加菜品名、价格、箭头三类标注，随镜头移动并参与导出。
- 验收：标注在三条导出链路一致；撤回采访授权时关联标注一并清除。
- 参考：FocuSee 文字/形状/箭头；实现上复用 P0-1 的 overlay 通道。

#### P0-4 真实素材验收清单

- 现状证据：追踪与调色只在受控素材与样片上验证。
- 目标：把企业实拍素材的验收项（蒸汽、多人遮挡、方言口播、门店环境声）写成清单并逐项实测。
- 验收：每项有实测记录与结论；不通过项进入补拍清单。

### P1（明显提升体验与效率）

| 编号 | 项目 | 现状 | 验收标准 |
| --- | --- | --- | --- |
| P1-1 | 画面包装（背景 / 圆角 / 阴影） | 仅纯色底 | 竖屏成片可套品牌底色 + 圆角 + 阴影，三档导出一致 |
| P1-2 | 短片多比例一次导出 | 仅五渠道方案层 | 一次操作产出 9:16 / 1:1 / 16:9 / 4:5 四份成片 |
| P1-3 | GIF 导出 | 无 | 15 秒短片可导出 ≤ 10MB GIF，色彩可接受 |
| P1-4 | 摄像头采集 + 提词器 | 无 | 可录制主理人口播；提词浮层不影响录制画面 |
| P1-5 | 工程模板保存与套用 | 不可保存 | 可把当前五镜配置存为模板并一键套用 |
| P1-6 | 撤销重做 | 无重做 | 撤销/重做成对，且与配画、授权撤回逻辑不冲突 |
| P1-7 | 工程 JSON 导入 | 只能导出 | 导出的 JSON 可原样导入并还原时间线 |
| P1-8 | 界面可读性与移动端导航 | 小字 7~9px、对比度约 3.5:1、移动端末两项步骤不可见 | 小字 ≥10/11px、次要文字 ≥4.5:1、键盘焦点可见、移动端 7 个步骤全部可达 |

#### P1-8 界面可读性与移动端导航 ✅ 本轮已实现

- 现状证据：`web/styles.css` 中时间线、素材理解、剪辑搭档、素材卡等区域大量 `font-size: 7px~9px`；次要文字用 `#8f8479` / `#9a8e83` 等浅灰；≤760px 时 `.steps` 被 flex 压缩导致折行，「菜单与文案」「成片交付」落在视口外。
- 目标：小字下限（说明类 ≥11px、标注类 ≥10px）、次要文字统一到 `--ink-muted`、统一 `:focus-visible` 描边、尊重 `prefers-reduced-motion`、移动端步骤导航可横向滑动并给出渐隐提示。
- 验收：六档视口无未被裁切的横向溢出；390 视口下 7 个步骤等高且末项可滑到；改色选择器实测对比度 ≥4.5:1。
- 实现 PR：[#88](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/pull/88)（待评审合入）。

### P2（有余力再做）

- 关键帧运镜编辑器、时间线调色（当前只有短片工作台有调色）、LUT 导入。
- 口播停顿与语气词自动剪。
- 运动模糊、行业标准 EDL / FCPXML 导出。

## 四、可直接复用的实现参考模板

### 模板 A：画面装饰层统一约定（聚光灯 / 标注 / 包装都用它）

```js
// web/js/studio.js —— 新增装饰层必须同时接三个出口
function drawDecoration(scene, target) {
  if (!scene.spot || !scene.spot.on) return;      // 关闭时零绘制，保证老工程输出不变
  // 1) 在 draw(t, target) 中：镜头画面之后、drawStaticOverlay / lettering 之前
  // 2) 在 renderOverlayPngBase64(scene, closing) 中：与标题层画进同一张透明 PNG
}
```

规则：

1. 装饰层只能画在**镜头画面与标题层之间**，标题与字幕不被压暗。
2. 任何新增镜头级字段都要给默认值，老工程（`localStorage` 里没有该字段）按关闭处理。
3. EDL 档走逐镜透明 PNG（`yanhu/studio_export.py:425-445` 的 `overlay`），**不要**为装饰层改服务端合成逻辑。
4. 转场期间（`blend`）只允许一层装饰，避免叠两层压暗。

### 模板 B：新增镜头字段的兼容约定

```js
const DEFAULT_SPOT = {on: false, x: .5, y: .5, w: .5, h: .35, dim: .55, feather: .08, shape: "rounded"};
scene.spot = Object.assign({}, DEFAULT_SPOT, scene.spot || {});
```

- 坐标与尺寸一律用 0..1 归一化值（相对成片画面），不要存像素。
- 进入撤销历史与本地自动保存时按现有 scene 序列化方式处理。

### 模板 C：验证清单（每个画面类功能都要跑）

| 步骤 | 命令 / 动作 | 期望 |
| --- | --- | --- |
| 1 | `python -m unittest discover -s tests -v` | 全绿 |
| 2 | `node --check <改动的 js>` | 无语法错误 |
| 3 | `python server.py --port 4399` + `python scripts/smoke_test.py --base http://127.0.0.1:4399` | 通过后关闭服务 |
| 4 | 浏览器预览短片 | 装饰层位置、羽化、压暗符合预期 |
| 5 | 实际导出 MP4（尽量覆盖三档） | 导出文件与预览一致 |
| 6 | 关闭装饰层再导出 | 与改动前输出逐像素一致 |

### 模板 D：Issue 与 PR

仓库已提供模板：`.github/ISSUE_TEMPLATE/{bug_report,feature_request}.md` 与 `.github/pull_request_template.md`。提 PR 前先看 `docs/VERSION_ISOLATION_PLAN.md` 的分支命名与单模块隔离规则。

## 五、开源参考清单（2026-12-18 实测）

star、许可证、最近推送均为 `gh api repos/<owner>/<repo>` 实测值。**许可证为 NONE（仓库无 LICENSE）等于保留所有权利，不可复用代码。**

### 5.1 可参考实现（宽松许可证）

| 项目 | star | 许可证 | 最近推送 | 用途 | 盐火可参考点 |
| --- | --- | --- | --- | --- | --- |
| [OpenCut](https://github.com/OpenCut-app/OpenCut) | 100684 | MIT | 2026-09-24 | Web 端开源 CapCut 替代 | 多轨时间轴与剪辑点抽象 |
| [OpenScreen](https://github.com/siddharthvaddem/openscreen) | 40039 | MIT（**仓库已归档**，不再维护） | 2026-10-17 | Screen Studio 开源替代 | 自动缩放、背景包装、运动模糊（只读参考，不作为依赖） |
| [motion-canvas](https://github.com/motion-canvas/motion-canvas) | 21343 | MIT | 2026-07-02 | 代码驱动的可视化动画 | 时间轴与关键帧模型 |
| [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) | 18041 | MIT | 2026-09-29 | 浏览器内 FFmpeg | 浏览器端预览档 |
| [fframes](https://github.com/dmtrKovalenko/fframes) | 7303 | MIT | 2026-12-17 | 编程式视频渲染框架 | 声明式 JSON → 成片 |
| [editly](https://github.com/mifi/editly) | 5681 | MIT | 2025-05-12 | 声明式 CLI + FFmpeg 合成 | 「模板 + 数据 → 成片」模型（已停更） |
| [html-video](https://github.com/nexu-io/html-video) | 5035 | Apache-2.0 | 2026-11-17 | HTML → MP4 本地渲染 | 门店模板渲染备选 |
| [WebAV](https://github.com/WebAV-Tech/WebAV) | 2108 | MIT | 2026-01-10 | WebCodecs 网页剪辑 SDK | 与现有 WebCodecs 链路一致 |
| [capptivo](https://github.com/SECHAK-AG/capptivo) | 1205 | MIT | 2026-10-13 | 跨平台演示视频工具 | 聚光灯与演示包装 |
| [screenshot-studio](https://github.com/opennookorg/screenshot-studio) | 1111 | Apache-2.0 | 2026-12-09 | 浏览器端截图 / 视觉编辑器 | 标注与画面包装交互 |
| [screenize](https://github.com/syi0808/screenize) | 625 | Apache-2.0 | 2026-12-12 | 分段缩放、点击效果、多轨时间线 | 时间线与样式 |
| [kinetograph](https://github.com/0xS4N4TG/kinetograph) | 584 | Apache-2.0 | 2026-12-13 | 高速编程视频引擎 | 模板渲染备选 |
| [glide](https://github.com/michaelshimeles/glide) | 301 | Apache-2.0 | 2026-10-22 | Rust 版 Screen Studio 类 | 自动缩放算法思路 |
| [screenstudio-alt-skill](https://github.com/connerkward/screenstudio-alt-skill) | 11 | MIT | 2026-06-23 | 命令行自动缩放、竖屏导出 | 思路参考 |
| [mediabunny](https://github.com/Vanilagy/mediabunny) | 7667 | MPL-2.0 | 2026-12-16 | TS 媒体读写与转封装 | 浏览器端预览（文件级 copyleft） |
| [diffusionstudio/core](https://github.com/diffusionstudio/core) | 1254 | MPL-2.0 | 2025-11-18 | 浏览器 WebCodecs 合成引擎 | 合成引擎思路（文件级 copyleft） |

### 5.2 字幕与逐词时间戳

| 项目 | star | 许可证 | 最近推送 | 用途 |
| --- | --- | --- | --- | --- |
| [whisper](https://github.com/openai/whisper) | 115072 | MIT | 2026-08-31 | ASR 基座 |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | 56234 | MIT | 2026-12-11 | 本机 C++ 推理 |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | 27606 | MIT | 2026-12-17 | 加速推理 |
| [whisperX](https://github.com/m-bain/whisperX) | 26932 | BSD-2-Clause | 2026-11-21 | **词级时间戳** + 说话人分离 |
| [buzz](https://github.com/chidiwilliams/buzz) | 23537 | MIT | 2026-12-18 | 桌面转写 |
| [SubtitleEdit](https://github.com/SubtitleEdit/subtitleedit) | 15379 | MIT | 2026-12-18 | 字幕编辑器交互 |
| [stable-ts](https://github.com/jianfch/stable-ts) | 2293 | MIT | 2026-05-30 | 强制对齐 / 词级时间 |
| [moviepy](https://github.com/Zulko/moviepy) | 15345 | MIT | 2026-08-26 | Python 视频编辑 |
| [auto-editor](https://github.com/WyattBlue/auto-editor) | 6495 | Unlicense | 2026-12-18 | 静音自动剪辑 |

### 5.3 只参考思路，不可复制代码

| 项目 | star | 许可证 | 最近推送 | 原因 |
| --- | --- | --- | --- | --- |
| [Recordly](https://github.com/webadderallorg/Recordly) | 38565 | **AGPL-3.0** | 2026-12-18 | B站热推的「Screen Studio 开源平替」，AGPL 传染性最强 |
| [Cap](https://github.com/CapSoftware/Cap) | 26775 | **AGPLv3**（仅 `cap-camera*` / `scap-*` 两个 crate 族为 MIT） | 2026-12-18 | 其余全部 AGPLv3 |
| [clipforge](https://github.com/xixihhhh/clipforge) | 1711 | **AGPL-3.0** | 2026-12-18 | 「商品图 → 带货短视频」流程与盐火门店场景高度重合 |
| [whisper-timestamped](https://github.com/linto-ai/whisper-timestamped) | 2867 | **AGPL-3.0** | 2026-09-28 | 词级时间戳 |
| [screenity](https://github.com/alyssaxuu/screenity) | 19070 | **GPL-3.0** | 2026-11-25 | Chrome 录屏扩展 |
| [lossless-cut](https://github.com/mifi/lossless-cut) | 47251 | **GPL-2.0** | 2026-12-16 | 无损剪辑 GUI |
| [remotion](https://github.com/remotion-dev/remotion) | 80222 | **定制许可**（GitHub 未识别为 SPDX） | 2026-12-18 | 4 人以上公司需 Company License，不建议作为底座 |
| [tiramisu](https://github.com/JohnEsleyer/tiramisu) | 3 | **无 LICENSE** | 2026-02-13 | 上一轮文档记为 MIT，实测仓库无许可证 |

### 5.4 对上一轮清单的更正

| 项目 | 上一轮写法 | 本轮实测 | 处理 |
| --- | --- | --- | --- |
| [tiramisu](https://github.com/JohnEsleyer/tiramisu) | MIT，「与盐火现有 WebGL2 / WebCodecs 路线一致」 | 3 star，**无 LICENSE** | 从推荐位移出，归入 5.3 |
| [RushKit](https://github.com/pyyrod/rushkit) | MIT，「字幕与安全区首选参考」 | **0 star**，MIT | 降级为思路参考；字幕方向改用 whisperX / stable-ts / SubtitleEdit |
| [screen-studio-alternative](https://github.com/connerkward/screenstudio-alt-skill) | 仓库名 `screen-studio-alternative` | 仓库已改名为 `screenstudio-alt-skill`，11 star，MIT | 更新链接与 star |

> 教训：许可证与 star 必须按仓库当前状态实测，不能沿用检索摘要。

## 六、B站 生态对比（2026-12-18 检索）

数据来自 B站 搜索接口与 `x/web-interface/view` 详情接口实测（播放、点赞为接口返回值，日期为发布时间）。
B站 播放量反映的是**教程/测评内容供给量**，不等于产品好用程度，只用来判断「用户在跟谁学」。

### 6.1 录屏 + 自动缩放赛道

| 视频 | UP | 播放 | 点赞 | 发布 | 指向 |
| --- | --- | --- | --- | --- | --- |
| [什么神仙录屏软件，也太高级了！Screen Studio](https://www.bilibili.com/video/BV1AL411v79g) | Xuan_酱 | 34792 | — | 2023-04-19 | Screen Studio |
| [这款录屏软件简直太过好用，终于可以卸载其他软件了！](https://www.bilibili.com/video/BV1UouL6QE6U) | 星之墨辰 | 24059 | 346 | 2026-08-08 | FocuSee |
| [夯到爆！Github又出狠活神器！斩获36.9k Stars](https://www.bilibili.com/video/BV1ZVsu6QEC4) | 小锅饭Official | 15053 | 576 | 2026-11-17 | **Recordly（AGPL-3.0）** |
| [为什么你的录屏看起来很业余？缺了这三样东西](https://www.bilibili.com/video/BV1k5hu6kEfu) | Tech指南 | 12980 | — | 2026-08-24 | 免费录屏工具 |
| [Windows终于有了全能录屏神器！FocuSee全方位测评！](https://www.bilibili.com/video/BV18EhGzmErz) | TK讲科技 | 12714 | 184 | 2025-08-03 | FocuSee |
| [Screen Studio 太贵？开源平替来了](https://www.bilibili.com/video/BV1SiA3zMEyL) | 资源汇社区 | 6182 | 196 | 2026-03-22 | **Recordly（AGPL-3.0）** |
| [Windows录屏神器来了！](https://www.bilibili.com/video/BV1gjgH6MEiQ) | 资源汇社区 | 5929 | — | 2026-08-13 | 录屏 + 自动缩放 |
| [自用了超365天！最适合教程和产品演示录制的工具](https://www.bilibili.com/video/BV1NZk9zHEZx) | 资源汇社区 | 5843 | — | 2026-12-09 | FocuSee |
| [FocuSee与ScreenStudio横向测评](https://www.bilibili.com/video/BV1xUarePEwk) | 创意树莓君 | 5354 | 46 | 2024-08-06 | FocuSee vs Screen Studio |
| [一键创建惊艳的屏幕录制！全自动变焦录制](https://www.bilibili.com/video/BV1UHd5BZEXW) | 资源汇社区 | 5029 | — | 2026-04-17 | 开源录屏 |
| [开源神器系列03：Screen Studio 开源平替 OpenScreen](https://www.bilibili.com/video/BV1uDkWBRERw) | T8star-Aix | 4598 | — | 2026-01-17 | OpenScreen（MIT） |
| [3万人点赞的开源录屏软件 OpenScreen](https://www.bilibili.com/video/BV1AsRwBjEAw) | 快乐小门马 | 4597 | — | 2026-05-03 | OpenScreen（MIT） |
| [GitHub 上的超新星开源APP，Capptivo](https://www.bilibili.com/video/BV1acgK6AE71) | 网络宝藏社 | 4204 | 90 | 2026-08-14 | capptivo（MIT，1205 star） |
| [FocuSee录屏软件深度体验与测评，是否可以平替ScreenStudio？](https://www.bilibili.com/video/BV14qgezHEb4) | 创意树莓君 | 4141 | — | 2025-07-20 | FocuSee vs Screen Studio |

**关键结论：B站 上被叫作「开源平替」的头部视频，多数指向 Recordly（AGPL-3.0，实测 38565 star），不是 OpenScreen。**
照着这些视频去抄实现会直接踩到 AGPL；盐火只能借产品思路。真正可复用的是 OpenScreen（MIT，但仓库已归档、不再维护）与 capptivo（MIT）。

### 6.2 国内剪辑软件

| 视频 | UP | 播放 | 发布 | 说明 |
| --- | --- | --- | --- | --- |
| [最系统的剪映电脑版教程【2026】](https://www.bilibili.com/video/BV1oM4y1x7KJ) | 崔老师课堂 | 2045080 | 2023-07-14 | 剪映教程生态量级最大 |
| [【全289集】2026剪映专业版教程](https://www.bilibili.com/video/BV1Zi421e7s8) | PR教程岁岁 | 1276875 | 2024-06-30 | 同上 |
| [【吊打付费】最完整的剪映专业版教程](https://www.bilibili.com/video/BV1EeQ4BiEC6) | 剪辑教程寒林 | 1218157 | 2026-04-13 | 同上 |
| [业余视频创作者建议用哪个剪辑软件？](https://www.bilibili.com/video/BV1ZJ4m1g7GY) | New神小赵Prime | 161395 | 2024-06-14 | 软件横评 |
| [喵影工厂【万兴神剪手】教程全套](https://www.bilibili.com/video/BV1ro4y1R7Tt) | 柔石SRTV | 154738 | 2021-01-23 | 万兴喵影 |
| [【模板】60款商务宣传视频剪映模板](https://www.bilibili.com/video/BV1hu4y1T7Zv) | 醉清风影视传媒 | 1915 | 2023-12-14 | 商务宣传模板 |
| [电脑版剪映草稿模板企业宣传短视频](https://www.bilibili.com/video/BV1Ts4y1g7iu) | 悦音视频素材 | 1548 | 2023-05-11 | 企业宣传模板 |
| [剪映会员值不值？免费·VIP·SVIP·团队版全对比](https://www.bilibili.com/video/BV1tZnJ6oEKE) | 成都赵赵 | 1345 | 2026-10-19 | 剪映分层定价 |

- **剪映**在 B站 的教程供给量是绝对第一（百万级播放的整套教程多条），并已形成「商务宣传模板 / 企业宣传草稿」的交易与分享生态。
- **万兴喵影**仍有稳定教程存量，但集中在 2019–2021 年，新内容明显少于剪映。
- **必剪 / 快影**：本轮用「必剪 教程」「快影 剪辑」「必剪 电脑版 使用教程」「快影 电脑版 剪辑教程」四组关键词检索，结果均被无关高播放视频占据，**未取得可用证据**，不做结论。

### 6.3 门店宣传片场景

| 视频 | UP | 播放 | 发布 |
| --- | --- | --- | --- |
| [几招教你，餐饮门店宣传片怎么拍？](https://www.bilibili.com/video/BV1pj411K7qv) | 追風少年欧巴 | 34036 | 2023-02-08 |
| [门店宣传快剪](https://www.bilibili.com/video/BV11z4y1y7Qg) | 全能水桶 | 30587 | 2020-11-16 |
| [【39个素材，59秒】#开业 #活动 #门店宣传片](https://www.bilibili.com/video/BV1L14y1c7Eg) | 云樱剪辑 | 22385 | 2023-02-11 |
| [餐饮门店视频怎么拍](https://www.bilibili.com/video/BV1U9nB6GEyv) | 浩然实体短视频 | 1642 | 2026-10-21 |

门店宣传片内容以「怎么拍」为主，**几乎没有「怎么把已有素材快速剪成片」的工具型内容**——这正是盐火要占的位置。

## 七、商业竞品扩展对比

| 产品 | 平台 | 自动缩放 | 关键能力 | 定价 | 来源 |
| --- | --- | --- | --- | --- | --- |
| FocuSee 2.x | Win / Mac | ✅ 点击 + 打字 | 光标聚光灯、标注、3D 动效、提词器、AI 头像、手机 USB 录屏、AI 字幕、去口癖 / 静音、人声增强、GIF | Standard $19.99/月、$49.99/年；Advanced $24.99/月、$79.99/年（3 台 + 3600 credits/年）；Advanced 终身 $199.99（5 台 + 1000 credits，限 2.x，可免费升 3.x） | [官网定价页](https://focusee.ai/pricing.htm)（本轮直接抓取核实） |
| Matte | Mac | ✅ | 设备框、Simulator 录屏、按键动画、端侧字幕、3D 画布、GIF、透明导出 | $10/月、$96/年、$199 终身（3 Mac） | 厂商对比页，**本轮未复核** |
| Cursorful | Chrome 系 + Win / Mac | ✅ 点击跟随 | 本地离线渲染、多比例导出、隐藏浏览器框 | 免费版仅非商用；Pro 买断（$79 与 $119 两个第三方口径冲突） | 官网首页 + 第三方对比页，**本轮未复核** |
| Tella | Mac / Win / Web / Chrome | ✅ + 动画光标 | AI Agent 剪辑、Auto Capture（beta）、blur / highlight、托管页 + 分析、106 语言转写 | Pro $16/人/月、Premium $24（年付） | 官网定价页，**本轮未复核** |
| Camtasia 2026 | Win / Mac | ✅ SmartFocus | AI 字幕 / 脚本 / 语音 / 头像 / 翻译、去口癖、背景移除、SCORM | 官网定价由 JS 渲染未抓到；第三方口径 Starter $39.84/年（带水印）、Essentials $179.88/年（去水印） | **本轮未复核** |
| OBS Studio | Win / Mac / Linux | ❌ | 仅录制 / 直播，无编辑器 | 免费，GPL-2.0 | **本轮未复核** |

**对盐火的直接含义**

1. **不要跟着做「录屏 + 自动缩放」**：FocuSee / Matte / glide 都是客户端采集路线（ScreenCaptureKit / Rust），盐火是 Web 上传剪辑，技术栈与用户路径都不匹配。
2. **FocuSee 的分层定价值得参考**：基础剪辑免费，AI 能力按 credits 扣（字幕、去口癖、人声增强、头像分别计价）。盐火若要做「基础免费 + AI 按量」，可参照这个结构（仅策略参考）。
3. **国内对手的护城河是模板库与教程生态**，不是功能。盐火的差异化应落在「门店/品牌场景的结构化数据 → 成片」上，而不是拼剪辑功能数量。

## 八、已建 Issue 清单

按本方案逐条建 issue，编号已回填：

| 编号 | Issue | 优先级 | 对应条目 |
| --- | --- | --- | --- |
| [#75](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/75) | 短片字幕样式模板与逐词高亮 | P0 | P0-2 |
| [#76](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/76) | 镜头内标注与价格标签 | P0 | P0-3 |
| [#77](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/77) | 企业实拍素材验收清单与实测记录 | P0 | P0-4 |
| [#78](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/78) | 竖屏成片画面包装（背景 / 圆角 / 阴影） | P1 | P1-1 |
| [#79](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/79) | 短片多比例一次导出 | P1 | P1-2 |
| [#80](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/80) | GIF 导出 | P1 | P1-3 |
| [#81](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/81) | 摄像头采集与采访提词器 | P1 | P1-4 |
| [#82](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/82) | 工程模板保存与套用 | P1 | P1-5 |
| [#83](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/83) | 撤销与重做 | P1 | P1-6 |
| [#84](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/issues/84) | 工程 JSON 导入 | P1 | P1-7 |

聚光灯（P0-1）与界面可读性（P1-8）本轮已实现，随功能 PR 一并提交，不单独建 issue。

## 九、资料来源

### 本轮直接核实（2026-12-18）

- FocuSee 官网定价页（直接抓取）：<https://focusee.ai/pricing.htm>
- 开源项目 star / 许可证 / 最近推送：`gh api repos/<owner>/<repo>`，共 40+ 仓库，表中数值即实测值
- B站 视频标题 / UP / 播放 / 点赞 / 发布时间：`api.bilibili.com/x/web-interface/search/type` 与 `x/web-interface/view` 实测

### 上一轮检索（本轮未逐条复核）

- FocuSee 官方功能列表（App Store）：<https://apps.apple.com/cn/app/focusee-ai%E5%B1%8F%E5%B9%95%E5%BD%95%E5%88%B6/id6472626992>
- FocuSee 功能与版本说明（FileHorse）：<https://www.filehorse.com/download-imobie-focusee>
- FocuSee v2.1.20 功能清单（2026-12-08）：<https://m.crsky.com/mip//soft/1012543.html>
- FocuSee 评测与定价（MakerStack）：<https://makerstack.co/reviews/focusee-review>
- 开源替代品对比：<https://fosshunter.com/alternatives/screen-studio>、<https://www.ossalternatives.org/alternatives-to/screen-studio>

### 未取得证据

- 必剪 / 快影 的 B站 对比内容（四组关键词检索均被无关高播放视频占据）
- Matte / Cursorful / Tella / Camtasia / OBS 的定价（表中已标注「本轮未复核」）
- 万兴喵影桌面端定价（多个来源互相冲突，仅取 App Store 内购口径）

> 落地前请以仓库当前 LICENSE 与源码为准；表中的 star 与许可证会随时间变化，建议复核时重新跑 `gh api`。
