# 盐火优化方案 · 对标 FocuSee

> 整理日期：2026-12-18　基线：`main@9c95231`
> 现状结论均来自代码（见 [功能说明.md](功能说明.md)）；对标信息来自公开检索，**引用开源项目前请自行核对仓库当前许可证与代码**。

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
| 聚光灯（局部高亮） | 无 | **缺失** | **本轮已实现**（见第五节 P0-1） |
| 标注 / 箭头 / 高亮 / 马赛克 | 无 | **缺失** | P0-3：先做菜品名 + 价格标签 + 箭头三种 |
| 背景 / 边距 / 圆角 / 阴影 / 设备边框 | 仅 `contain` 纯色底、宣传叠加模糊背景 | 部分 | P1-1：竖屏成片包装（圆角 + 阴影 + 品牌底色） |
| 自动字幕 + 字幕样式模板 | 有 SRT、字幕轨、烧录；无样式模板、无动效 | 部分 | P0-2：样式模板 + 逐词高亮 + 安全区 |
| AI 降噪 / 人声增强 | 有轻降噪、波形复听、噪声标记 | 部分 | 保持；把"降噪前后对比"做成默认动作 |
| 去除沉默与语气词 | 有片尾与片中静音检测 | 部分 | P2：扩展为自动剪口播停顿 |
| 提词器 | 无 | **缺失** | P1-4：采访场景高价值，浏览器全屏浮层即可 |
| 摄像头录制 / 画中画 | 只有麦克风录音与屏幕录制 | 部分 | P1-4：摄像头采集 + 小窗布局 |
| 多比例导出 | 五渠道含 9:16 / 4:5 / 16:9 / 1:1 | 存在 | P1-2：短片工作台补"一次导出多比例" |
| GIF 导出 | 无 | **缺失** | P1-3：社群传播用，FFmpeg palettegen 即可 |
| 自定义水印 | 短片只有固定署名角标 | 部分 | P1：与品牌资产打通 |
| 模板 / 预设 | 两套短片预设、四套剧本风格，不可保存 | 部分 | P1-5：工程模板保存与套用 |
| 撤销 / 重做 | 单向撤销，无重做 | 部分 | P1-6：补重做栈 |
| 运动模糊 / 3D 运动 | 无 | 缺失 | P2：收益低、成本高 |
| 链接分享 / 云存储 | 无 | 缺失 | 不做：与"本地处理"定位冲突 |

## 三、优先级路线图

### P0（比赛交付前，直接影响成片质量）

#### P0-1 聚光灯强调 ✅ 本轮已实现

- 现状证据：`web/js/studio.js:142-150` 只有固定上下渐变遮罩，无局部高亮。
- 目标：每个镜头可开启聚光灯，指定区域保持原亮度，其余压暗并羽化；可跟随主体框。
- 验收：预览、浏览器 MJPEG、WebCodecs、服务端 EDL 三条导出链路画面一致；关闭时与现有输出逐像素一致。
- 参考：FocuSee 聚光灯；`web/js/studio.js:draw` 与 `renderOverlayPngBase64` 双出口。
- 实现 PR：[#87](https://github.com/brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen/pull/87)（待评审合入）。

#### P0-2 字幕样式模板与逐词高亮

- 现状证据：成片字幕是静态 drawtext 时间窗（`yanhu/render.py:733-758`），短片标题只有淡入上移（`web/js/studio.js:169-197`）。
- 目标：提供 3~4 套字幕样式（描边、底栏、逐词高亮），并按平台安全区避让。
- 验收：同一文案在四套样式下导出均可读；逐词高亮与配音时间对齐误差 < 1 帧。
- 参考：RushKit 的字幕样式与安全区工具（MIT）。

#### P0-3 标注与价格标签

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

## 五、开源参考清单

| 项目 | 用途 | 许可证（检索所得，需自行核对） | 使用边界 |
| --- | --- | --- | --- |
| [OpenScreen](https://github.com/siddharthvaddem/openscreen) | 自动缩放、背景、运动模糊、标注 | MIT | 可参考实现思路与交互 |
| [Screenize](https://github.com/syi0808/screenize) | 分段缩放、点击效果、圆角阴影背景、多轨时间线 | Apache-2.0 | 可参考时间线与样式 |
| [RushKit](https://github.com/pyyrod/rushkit) | 字幕样式（逐词高亮）、叠加模板、安全区、响度 | MIT | 字幕与安全区首选参考 |
| [Tiramisu](https://github.com/JohnEsleyer/tiramisu) | WebGL + WebCodecs 渲染管线 | MIT | 与盐火现有 WebGL2 / WebCodecs 路线一致 |
| [screen-studio-alternative](https://github.com/connerkward/screen-studio-alternative) | 命令行自动缩放、idle 加速、竖屏导出 | MIT | 思路参考 |
| [Recordly](https://github.com/webadderallorg/Recordly) | 自动缩放建议、圆角阴影画框、MP4/GIF | **AGPL-3.0** | **只参考产品思路，不复制代码** |
| [Cap](https://github.com/CapSoftware/Cap) | 录制 + 自动缩放 + 字幕 | **AGPL-3.0** | 同上 |

## 六、已建 Issue 清单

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

聚光灯（P0-1）本轮已实现，随功能 PR 一并提交，不单独建 issue。

## 七、资料来源

- FocuSee 官方功能列表（App Store）：<https://apps.apple.com/cn/app/focusee-ai%E5%B1%8F%E5%B9%95%E5%BD%95%E5%88%B6/id6472626992>
- FocuSee 功能与版本说明（FileHorse）：<https://www.filehorse.com/download-imobie-focusee>
- FocuSee v2.1.20 功能清单（2026-12-08）：<https://m.crsky.com/mip//soft/1012543.html>
- FocuSee 评测与定价（MakerStack）：<https://makerstack.co/reviews/focusee-review>
- 开源替代品对比：<https://fosshunter.com/alternatives/screen-studio>、<https://www.ossalternatives.org/alternatives-to/screen-studio>

> 以上为公开检索结果，未逐个打开仓库核对代码；落地前请以仓库当前 LICENSE 与源码为准。
