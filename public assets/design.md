# 何世榴 · Material Design 3 总体视觉设计方案（design.md）

> **适用项目**：WJ-2026-07 成都盐之晟餐饮管理有限公司（何世榴）餐饮品牌内容生产与前厅后厨协同系统
> **核心理念**：隐形 AI · 紧跟企业 VI · 把界面还给食材、灶头与人情味（借鉴深圳蛇口「AI 菜市场」的烟火气落地方法论）
> **设计体系**：Material Design 3（覆盖 Web 协同中台、包间平板图册、门头水牌电子屏与移动端现场助手）
> **后端架构**：Kotlin 2.1 + Ktor 3.0（统一向下游各端下发企业主题令牌、门店数据与实体牌面产出）

---

## 一、核心设计立场：让 AI 退到幕后，把「AI 味」降到最低

餐饮人（尤其是主打盐帮解构与私房人情味的「何世榴」）不需要一个充满科技感与术语的 AI 后台。就像深圳蛇口菜市场用「一部老式电话」让不会打字的档口老板张口就能做出塑封菜牌、用「重新点亮的电子屏」同时装下生意与生活一样，本系统的第一原则是：**技术隐形、门槛归零、紧贴企业原有审美与现场习惯**。

由此确立 **六条反 AI 味硬红线**：

1. **听懂餐饮人平常说的话，绝不教厨师和店长写提示词**
   主工作流不出现「Prompt 工程」「模型参数」等科技表单。厨师长或店长只需像打电话一样说/敲一句大白话（例如：「今天温江拾六井嫩仔姜刚到，鲜锅兔特别脆，顺带提醒客人现炒要等十分钟」），系统自动将其转化为可直接上屏或打印塑封的**门店水牌、菜单简介、前厅 3 秒说菜词**；面向视频制作的英文 AI 提示词默认收起在折叠栏中，按需展开。
2. **色调完全跟着企业真实 Logo 与 VI 走，不硬造科技色**
   拒绝泛科技蓝紫渐变与赛博暗黑。系统默认直接承接何世榴现有菜品图册中的真实基调——**枣木红褐 `#6D2D17`、素纸底 `#F7F3EB`、墨褐正文 `#272016`、麻纸细线 `#DFD6C7`**；入企拿到正式 Logo 后，只需上传 Logo 或录入品牌 VI 主色，即可按 Material Design 3 色调算法自动重算全套浅色/深色语义角色，Web 与 Kotlin 后端同步生效。
3. **一块牌面，装得下生意，也装得下生活**
   除了常规菜品图册与点单价目，系统内置**「门店水牌与闲置电子屏焕新」**模板：既能推今日时令鲜货（如「今日嫩仔姜刚到 · 鲜锅兔最嫩」），也能发充满人情味的生活告示（如「立冬降温，进店先喝一碗热鸡汤」「今儿包间办寿宴，现炒稍候谢绝久等」），让屏幕和桌牌真正长出烟火气。
4. **菜品写真不压字、不加花哨角标，兼顾双语指物体验**
   食物实拍图保持 100% 干净画幅，菜名、核实单价与风味说明安静排在照片下方留白区；不盖半透明黑框、不做高饱和糖水滤镜。同时参考一线餐饮/市集「中英双语食材图册」思路，为宴请型门店（亚洲湾店、自贡宴）提供**一键双语指物卡**，清楚标明食材构成、辣度与地道吃法，外地或外宾翻一翻、指一指就能点菜。
5. **单层素纸海拔与去胶囊化（Zero-Pill Metadata）**
   遵循 Material Design 3 色调容器（Tonal Elevation）原则，仅靠 `24px–40px` 留白与 `1px` 素色细线区隔信息层，废除卡片套卡片、阴影套娃与五颜六色的圆角胶囊标签。门店名、人均、分类、时间码一律用素净文本加间隔符（`·` / `/`）表达。
6. **严守单店价格隔离与先定卖相再试菜**
   何世榴 5 家门店人均跨度大（50 元至 238 元），界面与 Kotlin 后端在数据结构层面强制隔离单店价格；未核实单价明确标注「以门店菜单为准」，绝不跨店套用同名菜标价。新品研发协同沿用「**先定卖相与卖点 → 后厨按图试菜 → 前厅试吃记说菜词 → 门店水牌与实拍成片同步**」四段流转，把时间省下来还给灶头和生活。

---

## 二、企业 Logo / VI 驱动的 Material Design 3 色彩规范

### 2.1 色彩派生机制（Enterprise Logo → Seed Color → MD3 语义角色）

系统不在业务组件中写死色值，而是通过单一种子色（Seed Hex）结合 WCAG AA 对比度守护算法动态生成全部 20+ 个 MD3 语义角色：

- **默认企业基线（提取自何世榴现有菜品图册）**：
  - `Primary`：`#6D2D17`（枣木石榴褐 — 仅用于页面唯一主操作与激活强调）
  - `Surface`：`#F7F3EB`（素纸米白 — 占界面 60% 以上面积，衬托食材原色）
  - `Surface Container Lowest`：`#FFFDF8`（菜品图册卡片、水牌画布、输入框底）
  - `Surface Container Low`：`#F1ECE2`（左侧导航栏、次级工作区）
  - `On Surface`：`#272016`（墨褐正文 — 与 `#F7F3EB` 对比度 > 13:1，远超 WCAG AAA）
  - `On Surface Variant`：`#595044`（次级注释与价目说明 — 对比度 > 6.5:1）
  - `Outline Variant`：`#DFD6C7`（`1px` 素麻细线，替代厚重投影）
- **五店克制分化（同一组件体系，仅切换企业/门店种子色）**：
  - **温江亚洲湾店 / 何世榴自贡店（自贡宴，人均 120–238 元）**：沿用主品牌 **枣木红褐 `#6D2D17`**，稳重克制，强调礼宴感。
  - **温江何世榴·院子（人均 120 元）**：派生 **竹韵青石 `#2E5A44`**，呼应川西庭院与竹影天光。
  - **温江拾六井 / 自贡拾六井（人均 50 元）**：派生 **井盐烟火 `#A63A14`**，贴合高频市井鲜炒与热辣锅气。
- **任意企业正式 Logo 即插即用**：
  内置浏览器本地 Logo 取色器与 Hex 录入工具，上传 PNG/JPG/SVG 后自动采样品牌主色并实时重算 Light/Dark 双模式色盘，保证主按钮对比度 ≥ 4.5:1、正文对比度 ≥ 7.0:1。

### 2.2 60-30-10 视觉面积纪律

| 占比 | 对应 MD3 角色 | 视觉职责 |
| :--- | :--- | :--- |
| **60%** | `Surface` / `SurfaceContainerLowest` | 素纸主画布、菜品图册留白、水牌背景，确保菜品显色真实 |
| **30%** | `SurfaceContainerLow` / `OutlineVariant` / `OnSurface` | 导航区、1px 细线分隔、墨褐正文与清晰信息层级 |
| **10%** | `Primary` / `SecondaryContainer` | 仅聚焦于唯一主操作按钮、激活导航指示与关键灶头提示 |

---

## 三、字体排版与数值规范（2+1 字体架构）

| 层级（M3 Role） | 字体与字重 | 尺寸 / 行高 | 典型落地场景 |
| :--- | :--- | :--- | :--- |
| **Display Small** | `Noto Serif SC` · 600 | `32px / 42px` | 总体视觉标题、门店水牌主标语、菜单封面 |
| **Headline Medium** | `Noto Serif SC` · 600 | `24px / 32px` | 页面章节标题、单道菜品主标题 |
| **Title Medium** | `Noto Sans SC` · 600 | `16px / 24px` | 菜品图册卡名、分镜场次名、协同交接项 |
| **Body Medium** | `Noto Sans SC` · 400 | `14px / 22px` | 菜单简介、前厅 3 秒说菜词、厨房大白话备注 |
| **Label / Numeric** | `JetBrains Mono` · 500 | `12px / 18px` | 核实单价、套餐价目、分镜时间码、Kotlin 源码（强制 `tabular-nums` 等宽对齐） |

---

## 四、Material Design 3 形状、海拔与多端窗口规范

### 4.1 克制圆角与无阴影海拔

- **4dp (`ExtraSmall`)**：代码片段、细微聚焦态
- **8dp (`Small`)**：门店筛选切换、输入框、辅助按钮、水牌内部分隔
- **12dp (`Medium`)**：菜品图册卡片、水牌画布、分镜单、协同交接卡（全站主力圆角）
- **24dp–28dp (`ExtraLarge`)**：M3 弹窗对话框；全圆角仅保留给主操作按钮与 M3 导航激活项
- **海拔纪律**：用 `Surface` → `SurfaceContainerLow` → `SurfaceContainer` 的明度阶梯 + `1px solid OutlineVariant` 区分层级，禁用厚重阴影与发光特效。

### 4.2 多端窗口自适应（M3 Window Size Classes）

| 窗口分类 | 宽度范围 | 门店实际场景 | 布局与导航范式 |
| :--- | :--- | :--- | :--- |
| **Compact（手机）** | `0 – 599dp` | 厨师长出锅口述出今日水牌；前厅上菜前速看 3 秒说菜词 | 底部 Navigation Bar（高度 `60px`，占屏 < 15%），4 列栅格 |
| **Medium（平板）** | `600 – 839dp` | 包间递给客人翻阅真实菜品图册与中英双语指物卡 | 左侧 `80dp` Navigation Rail，8 列双栏图册 |
| **Expanded（桌面）** | `840dp+` | 品牌团队统筹五店菜单换版、水牌下发、拍片分镜与交接排期 | 左侧 `240px` 固定导航栏 + 顶部单行面包屑，12 列内容区（最大宽 `1200px`） |

---

## 五、五大业务模块与「隐形 AI」现场闭环

1. **视觉方案与企业 VI（Design & VI）**：集中呈现「隐形 AI + 烟火气」设计立场、企业 Logo 取色与 MD3 色盘实时重算、多端适配规范及可在线阅读/下载的本 `design.md`。
2. **菜品图册、说菜词与大白话出牌（Menu, Signage & Bilingual）**：
   - **真实菜品图册**：覆盖何世榴 5 店真实菜品照片，按单店价格隔离展示。
   - **中英双语指物卡**：一键切换为面向宴请与外宾的中英双语菜品卡（英文菜名、核心风味/辣度、地道吃法指引）。
   - **大白话出门店水牌 / 电子屏（听筒思路）**：不用写提示词，只需输入或选用一句后厨/店长日常口述，即刻生成可直接投屏或打印的「今日灶头推荐 / 暖心生活告示」实体水牌，并附带前厅 3 秒口播与小巧思角注。
3. **餐厅实拍分镜单（Storyboard）**：把一条 30 秒短片拆解为「后厨起锅 → 传菜动线 → 桌边夹菜 → 器皿落版」4 镜实拍清单与前厅/后厨分工；AI 图生视频提示词默认折叠，按需展开。
4. **前厅后厨协同看板（FOH/BOH Sync）**：以五店真实客单与套餐为底账，按「先定卖相与卖点 → 后厨按图试菜 → 前厅试吃记说菜词 → 水牌与成片发布」四段流转，明确每个环节的人工交接动作。
5. **Kotlin 后端架构与接口联调（Kotlin Backend）**：提供完整可落地的 Ktor 3.0 工程源码及在线接口模拟调试台。

---

## 六、Kotlin 后端架构与接口契约（`backend-kotlin/`）

后端采用 **Kotlin 2.1 + Ktor 3.0 + kotlinx.coroutines + kotlinx.serialization + Exposed ORM**：

- `Application.kt`：Ktor Netty 入口、JSON 序列化、CORS 及领域异常拦截（`DomainValidationException`）。
- `domain/Models.kt`：强类型模型（`StoreProfile`、`DishRecord`、`SpokenSignageRequest`、`StoreSignageResponse`、`BilingualDishGuide`、`StoryboardScript`、`CollabTask`、`Md3ColorRoles`）。
- `service/Md3ThemeService.kt`：根据企业 Logo 种子色或门店配置统一下发 MD3 语义色盘（`GET /api/v1/theme-spec`）。
- `service/BrandContentService.kt`：
  - `POST /api/v1/dishes/rewrite`：并行生成菜单简介、前厅 3 秒说菜词、摆盘指引与中英双语指物卡。
  - `POST /api/v1/signage/from-speech`：接收厨师/店长自然口述（大白话），输出门店电子屏/水牌排版数据（主标题、生活告示、副标、价签说明与食材巧思语）。
  - `POST /api/v1/storyboards/generate`：按门店空间光线与动线生成 4 镜实拍分镜单。
- `service/StoreCollaborationService.kt`：管理五店配置、单店价格隔离校验以及四阶段前厅后厨协同状态机（`GET/POST/PATCH /api/v1/collab/tasks`）。
- `routes/ApiRoutes.kt`：完整 RESTful 路由映射与标准 JSON 规范输出。

---

## 七、像素级工艺规范与视觉审计清单（Jakub's Skills + Hallmark 基准）

为确保何世榴系统不仅「去 AI 味」，更达到设计工坊级的像素克制与微交互质感，前端实现严格落地 **Jakub's Skills（`better-ui` / `better-motion` / `better-typography`）** 与 **Hallmark** 工艺标准：

### 7.1 同心圆角与 MD3 嵌套几何比例（Nested Concentric Geometry）

所有容器圆角统一由 `index.css` 的 MD3 Shape Scale 派生，严格遵守 `R_outer = R_inner + padding`，消除内外圆弧中心错位产生的「视觉挤压感」：

| 嵌套结构 | CSS 变量 / 外圆角 (`R_outer`) | 内边距 (`padding`) | 内嵌子项圆角 (`R_inner`) | 应用位置 |
| :--- | :--- | :--- | :--- | :--- |
| 紧凑模式切换（说菜词 / 双语卡） | `--radius-segmented-compact` (`10px`) | `2px` (`p-0.5`) | `--radius-segmented-inner` (`8px`) | 菜品详情栏切换开关 |
| 分段控制器（日/夜、三端规格） | `--radius-segmented-outer` (`12px`) | `4px` (`p-1`) | `--radius-segmented-inner` (`8px`) | 视觉方案页主题与多端切换器 |
| 标准卡片（MD3 Medium） | `--radius-card` (`12px`) | `8px` 色块内缩 | `--radius-swatch` (`4px`) | 菜品实拍卡、配色卡片（配 `0.5px` 内描边） |
| 面板容器（MD3 Large） | `--radius-panel` (`16px`) | `8px` / `4px` 嵌套 | `8px` 控件 / `12px` 卡片 | 多端规格面板、`design.md` 阅读面板 |
| 宽松面板（MD3 Large-Increased） | `--radius-panel-spacious` (`20px`) | `12px` (`p-3`) | `--radius-control` (`8px`) | 侧栏企业 VI 卡片、Logo 取色面板 |
| 模态弹窗（MD3 Extra-Large） | `--radius-dialog` (`28px`) | `20px` (`p-5`) | `--radius-control` (`8px`) | 新增菜品与协同单弹窗 |

> **配色卡片 `0.5px` 内描边规范**：`DesignSystemView` 中的品牌种子卡与 MD3 派生色阶卡均挂载 `.craft-palette-card`（日间 `inset 0 0 0 0.5px oklch(0 0 0 / 0.12)`，夜间 `oklch(1 0 0 / 0.14)`）及色块 `.craft-swatch-well` 细线，确保浅素纸色阶（如 `#FFFDF8`、`#F7F3EB`）与卡片基底之间保持细腻清晰的层次边界。

### 7.2 单层容器与「去盒中盒」铁律（Hallmark #9 & #11）

- **零 Hero 眉标（No Eyebrows Above H1）**：首页主标题上方严禁堆砌装饰性小标签或大写英文眉标，直接以大字号中文字体与 3 张真实菜品实拍图建立首屏秩序。
- **杜绝卡片套卡片（Never a Card Inside a Card）**：菜品详情侧栏、门店水牌预览区、前厅/后厨任务卡均采用单层 `surface-container-lowest` 容器，内部区块改以 `1px` `outline-variant` 细分割线与留白分层，不再嵌套带边框的二级小盒。

### 7.3 真实菜品摄影中性内描边（Pure Neutral 1px Inset Outline）

- 所有实拍菜品照片统一应用 `.craft-photo-frame`：
  - 日间宣纸白模式：`outline: 1px solid oklch(0 0 0 / 0.1); outline-offset: -1px;`
  - 夜间老瓦灰模式：`outline: 1px solid oklch(1 0 0 / 0.1); outline-offset: -1px;`
- 严禁使用带色调的中性边框或品牌主色描边，防止浅瓷盘菜品（如惠灵顿兔卷、开水白菜）在 `#FFFDF8` 卡片上出现边缘色晕或白边融化。

### 7.4 微交互与动效契约（Zero-Bounce Micro-Motion）

- **全局无回弹弹簧**：应用根节点配置 `<MotionConfig reducedMotion="user" transition={{ type: "spring", duration: 0.36, bounce: 0 }}>`，动效利落克制、绝不 Q 弹。
- **共享布局导航高亮**：桌面侧边栏使用 Framer Motion `layoutId="md3-desktop-nav-pill"`，模块切换时激活态指示条平滑跟随。
- **8px 轻量切页**：模块间切换采用 `y: 8px → 0`、`160ms`、`cubic-bezier(0.2, 0, 0, 1)`，避免大位移炫技。
- **按压触感与纯指针悬停**：交互按钮统一挂载 `.craft-press`（`active:scale(0.98)`，`120ms` 阻尼；`-webkit-tap-highlight-color: transparent`），且所有 hover 样式严格包裹于 `@media (hover: hover)` 内，防止触屏设备残留悬停态。
- **减弱动态兼容**：完整遵循 `prefers-reduced-motion: reduce`，开启系统减弱动效时关闭位移与缩放。

### 7.5 视觉对齐、排版与无障碍细节

- **光学内边距补偿**：带前导图标的按钮与导航项，图标侧内边距比文字侧缩减 `2px`（如 `pl-3.5 pr-4`、`pl-4 pr-5`），图标描边统一 `strokeWidth={1.75}` 与中粗中文笔画匹配。
- **排版微调**：大标题应用 `-0.015em` 字距、无单位 `1.2` 行高与 `text-wrap: balance`；正文段落应用 `1.6` 行高与 `text-wrap: pretty`；所有价格、分镜秒数与门店指标启用 `font-variant-numeric: tabular-nums`。
- **移动端零误放大**：所有表单输入框与文本域在移动端使用 `16px`（`text-base sm:text-sm`），杜绝 iOS Safari 聚焦时页面自动放大。
- **滚动隔离与瞬时焦点环**：所有代码区、弹窗与 `design.md` 阅读器启用 `overscroll-behavior: contain`；键盘 `:focus-visible` 外框设置为瞬时显示（`transition: none`），兼顾键盘导航精准度与视觉克制。
