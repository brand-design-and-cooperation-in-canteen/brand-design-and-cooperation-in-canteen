# 何世榴（He Shi Liu · 自贡宴 / 拾六井）顾客端 UI 设计规范与交付说明

> **适用范围**：何世榴旗下 5 家直营门店（自贡宴、温江亚洲湾店、何世榴·院子、温江拾六井、自贡拾六井）全端响应式顾客点餐与盐引会员系统（手机端 / 平板端 / 桌面端）  
> **技术栈**：React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + shadcn/ui (Base UI) + Lucide Icons  
> **配套交付包**：
> 1. `heshiliu-customer-app.zip` — 完整可运行与可构建的顾客端前端源码工程包
> 2. `heshiliu-ui-design-handoff.zip` — UI 设计规范文档、设计令牌（Tokens）、样式表、门店菜品数据、全套视觉素材与核心页面组件包

---

## 1. 品牌视觉基因与设计原则

围绕自贡「千年盐都」文化与**何世榴**“融古创新、雅烈并蓄”的品牌气质，遵循以下核心原则：

1. **宣纸为底，纯净留白**：主画布统一采用纯净宣纸暖白 `#F7F3EB`，不铺满屏高噪点底纹，让菜品实拍图与文字层级清晰通透。
2. **乌漆压舱，朱砂点睛**：高饱和「灶火朱砂 `#B53226`」仅用于核心行动点（选规格/呈单按钮、价格、底部中央会员码圆钮、选中态标识），每屏高饱和色占比严格克制。
3. **国风纹样克制点缀**：祥云、海浪、回纹、方胜、石榴线稿、水墨环、海水江崖等素材仅作边角与卡片局部氛围（透明度 `7%–35%`），顶部桌面导航栏与点餐搜索头保持干净不叠云纹，黑金卡面不贴多余红色印章。
4. **去冗余文案与英文副标**：去除非必要英文副标题与重复性“5店通用”等噪音文案，文案简洁克制、直达操作。
5. **先定结构与可用性，再做丝滑微动效**：所有滚动、切换、弹层均优先保障触屏可达、层级清晰（不遮挡、不串层）、无横向溢出，再辅以 120fps GPU 合成动效。

---

## 2. 色彩系统（Color System）

| 色彩名称 | Hex 值 | CSS 变量 / 用途 | 使用规范 |
| :--- | :--- | :--- | :--- |
| **宣纸暖白** | `#F7F3EB` | `--background` | 全局主底色、点餐分类吸顶标题实底、全局纯色滚动条轨道 |
| **宣纸亮白** | `#FCFBF8` | `--card` | 菜品卡片、首页主卡片、表单与弹窗内容面 |
| **浅宣茶米** | `#EBE3D5` | `--yb-sidebar-bg` | 点餐页左侧可收起内凹分类栏底色 |
| **盐霜暖灰** | `#EFE8D8` / `#F2ECE0` | `--secondary` | 搜索框、未选中胶囊底、标签与次级按钮底 |
| **淡雅描边** | `#E5DCCB` / `#E2D9C8` | `--border` | 卡片描边、区域分隔线、底部 Dock 顶弧线 |
| **滚动条滑块** | `#D4C5AE` / `#B68B4C` | `::-webkit-scrollbar-thumb` | 6px 极简纯色圆角细条（无上下箭头，悬停转古金） |
| **乌漆墨黑** | `#1A1715` | `--foreground` | 主标题、导航滑动黑胶囊、黑金会员卡基底、半透明悬浮托盘（`75%` 毛玻璃） |
| **暖墨正文** | `#6E6050` / `#786D61` | `--muted-foreground` | 菜品描述、未选中导航图标与辅助说明 |
| **灶火朱砂** | `#B53226` | `--primary` | 价格、选中态、核心 CTA 渐变（`#C83E30` → `#A6281D`）、中央二维码圆钮 |
| **盐商鎏金** | `#B68B4C` / `#E2C285` | `--yb-gold` | 暗底品牌副色、等级徽章、积分与成长值高光 |
| **卤水竹青** | `#2E7D5B` / `#E7F3EC` | `--yb-success` | 已上桌/完成状态标识、正向提示 |

---

## 3. 字体与排版规范（Typography）

| 层级 | 字体族 | 字号 / 字重 | 排版特征 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **书法主标** | 书法毛笔体（`.font-brush`） | `28px`（手机）/ `42px`（平板桌面） | 手机端第二行右缩进 `0.9em` 错落排布；平板/桌面滚动变形为两列错落竖排 | 首页顶部「千年盐都 / 传世盐帮味」、首页「点餐」「福利」大字 |
| **衬线标题** | `Songti SC / Noto Serif SC` | `14px–20px / 700` | 适度字距，清晰优雅 | 菜品名、卡片标题、弹窗标题、分类名、导航文案 |
| **正文说明** | `PingFang SC / Microsoft YaHei` | `10px–13px / 400` | 单行或双行截断（`truncate` / `line-clamp-1`） | 菜品简介、地址时间、说明文本 |
| **数字与金额** | 等宽字体 `ui-monospace` | `12px–24px / 700` | 强制 `tabular-nums` 等宽对齐 | 菜品价格、合计金额、优惠省额、余额、积分、订单号 |

---

## 4. 三端响应式布局规范（Mobile / Tablet / Desktop）

容器统一采用 `h-[100dvh] flex flex-col overflow-hidden`，所有页面内容区使用 `flex-1 min-h-0` 独立滚动，确保零横向溢出：

| 断点 | 设备类型 | 导航形态 | 核心布局特征 |
| :--- | :--- | :--- | :--- |
| `< 768px` | **手机端** | 底部 5 槽固定 Dock 栏（首页 / 点餐 / 中央朱砂二维码圆钮 / 订单 / 我的） | Dock 顶部居中带平滑凸起 SVG 圆弧与 44px 无描边二维码圆钮同心贴合；黑色滑动胶囊指示器；点餐页单列菜品 + 全圆角半透明悬浮托盘 |
| `768px–1023px` | **竖屏平板** | 顶部半透明毛玻璃导航栏（左：墨黑横版书法 Logo + 门店切换；中：4 栏黑胶囊导航；右：堂食/自提 + 会员码） | 隐藏底部 Dock；点餐页 2 列菜品网格 + 全圆角悬浮托盘；首页两侧留出竖排书法走廊 |
| `≥ 1024px` / `≥ 1280px` | **横屏平板 / 桌面端** | 同上（进入会员中心时自动隐藏顶栏） | 内容居中限宽 `max-w-[1440px]`；点餐页三栏布局（左内凹分类栏 + 中 2~3 列菜品网格 + 右 `288px/320px` 常驻点菜托盘） |

---

## 5. 核心页面与交互动效规范

### 5.1 首页（`HomeView.tsx`）
- **实景 Hero 动效**：右侧展示当前所选门店的实拍毛玻璃照片（5 家门店各自独立实景图），全高度铺底，随滚动平滑右移并放大（纯 GPU `translate3d` + `scale`，通过 `requestAnimationFrame` 阻尼循环驱动 CSS 变量 `--sp`，零 React 重渲染）。
- **书法标题双端适配**：
  - **手机端**：标题略微下移且两行错落（第二行右缩进 `0.9em`）；当首页内容未填满可视区时自动锁定不可滑动（`overflow-y-hidden`）；若较矮屏幕允许滑动，左侧书法随滚动自然淡出。
  - **平板/桌面端**：滚动时左侧书法整体左移至侧廊并逐字平滑变形为错落双列竖排，同时深棕底板向下纯 GPU 延伸。
- **核心模块**：顶部会员欢迎与资产速览（余额/积分/礼券直达会员中心）→「点餐」「福利」双大卡 →「宴席预约 / 何氏礼卡 / 五店导航」快捷栏 →「爆品资讯 / 品牌资讯」双推广横幅 → 桌面端当季招牌推荐。

### 5.2 点餐页（`CustomerTerminal.tsx`）
- **顶部搜索与门店栏**：去除多余距离与菜品数副信息，居中紧凑排布门店切换入口与菜品搜索框。
- **全分类合并 + 左右双向联动**：
  - 右侧菜品按左侧分类顺序连续排布在同一滚动容器内，每组顶部带纯宣纸底色吸顶标题（`sticky top-0 z-20 bg-[#F7F3EB]`），完整遮挡下方滚动经过的菜品卡片。
  - 点击左侧分类平滑滚动至对应分类区块；手动上下滚动右侧菜品列表时，左侧分类高亮胶囊自动同步切换。
- **左侧内凹分类栏触控规范**：
  - 默认 `44px` 图标窄栏，展开为 `104px`（手机）/ `124px`（平板桌面）。
  - 仅在桌面鼠标环境（`@media (hover: hover) and (pointer: fine)`）启用 `:hover`；触屏端点击/触摸左侧栏展开，**手指触碰到右侧菜品区瞬间（`onTouchStart` / `onPointerDown` / 手动 `onScroll`）立即平滑收回**，杜绝触屏 `:hover` 粘滞。
- **选味与结算闭环**：
  - 双层嵌套辣度切换器（`SmoothSpiceSwitcher`：清鲜微辛 ↔ 盐帮鲜辣 [鲜麻/爆辣]）、仔姜规格与多选备注标签。
  - 结算自动联动会员等级折扣、可用满减礼券下拉选择、盐引储值余额抵扣开关与预计获赠积分；下单后出票口以纯 `translateY` 送出纸质落单小票。

### 5.3 订单页（`OrdersView.tsx`）与我的/会员中心（`ProfileView.tsx` / `MemberCenterView.tsx` / `AccountModal.tsx`）
- **真实多账号持久化**（`StoreContext.tsx`）：支持 `localStorage` 本地持久化、注册新账号、密码登录、切换账号、退出访客态、修改密码、自定义头像上传（自动压缩 160×160 JPEG）、资料完善赠 100 盐晶积分与会员信息 JSON 导出。
- **盐引会员中心**：顶部左侧返回、右侧「管理」下拉菜单（`z-30` 顶栏 / `z-50` 菜单，优先覆盖纹样与黑金卡），支持会员信息、密码设置、交易记录、适用门店与会员卡说明弹窗；手机端 5 栏导航（雅卡 / 储值 / 优惠券 / 积分 / 流水）零横向滚动自适应铺满，带黑色滑动胶囊与竖向分隔线；区分「等级成长值」与「盐晶积分」。

---

## 6. 多门店数据规范（5 店 73 菜）

| 门店 ID | 门店名称 | 城市 | 专属 Hero 实景图 | 收录菜品数 |
| :--- | :--- | :--- | :--- | :--- |
| `zigong-yan` | 何世榴 · 自贡宴 | 自贡 | `assets/stores/store-shiyuan-gate.jpg` | 19 道 |
| `wenjiang-yazhouwan` | 何世榴 · 温江亚洲湾店 | 成都温江 | `assets/stores/store-yazhouwan.jpg` | 25 道 |
| `wenjiang-yuanzi` | 何世榴 · 院子 | 成都温江 | `assets/stores/store-courtyard.jpg` | 9 道 |
| `wenjiang-shiliujing` | 温江 · 拾六井 | 成都温江 | `assets/stores/store-wood-door.jpg` | 10 道 |
| `zigong-shiliujing` | 自贡 · 拾六井 | 自贡 | `assets/stores/store-zigong.jpg` | 10 道 |

---

## 7. 所需文件清单（Required Files Manifest）

### 7.1 UI 设计规范与素材交付包（`heshiliu-ui-design-handoff.zip`）

| 路径 | 说明 |
| :--- | :--- |
| `UI_DESIGN_GUIDELINES.md` | 本 UI 设计要求与规范文档（颜色、字体、三端布局、动效、交互与文件清单） |
| `design-tokens.json` | 结构化设计令牌（色板、圆角、阴影、缓动曲线、断点） |
| `tokens.css` | 全局 CSS 变量、内凹侧栏、滑动胶囊、辣度切换器、纸质小票与纯色滚动条样式 |
| `stores-and-dishes.json` | 5 店 73 菜完整结构化 JSON 数据 |
| `StoreContext.tsx` | 门店切换、购物车隔离、多账号持久化、会员等级/积分/礼券/储值/订单状态管理 |
| `components/CustomerTerminal.tsx` | 顾客端主框架（三端导航、点餐联动列表、悬浮/常驻托盘、选味抽屉、结算与小票） |
| `components/HomeView.tsx` | 首页（门店实景 Hero、120fps 滚动书法动效、手机端锁定与淡出逻辑） |
| `components/OrdersView.tsx` | 订单列表、出品进度与评价 |
| `components/ProfileView.tsx` | 「我的」页面（精简账号头、黑金卡、尊享权益、我的服务） |
| `components/MemberCenterView.tsx` | 盐引会员中心（雅卡、储值、优惠券、积分商城/抽奖、账单流水、管理下拉） |
| `components/AccountModal.tsx` | 会员信息编辑（头像上传/下载）、账户安全、多账号切换与登录注册 |
| `components/ServiceHalfSheet.tsx` | 半屏服务弹层（伴手礼、社群、客服、协议等） |
| `components/SmoothSpiceSwitcher.tsx` | 双层嵌套平滑辣度切换器组件 |
| `components/storesAndDishes.ts` | TypeScript 强类型门店与菜品数据源 |
| `assets/heshiliu-gold-horizontal.png` | 墨黑横版「何世榴」书法 Logo（顶栏使用） |
| `assets/stores/*.jpg` | 5 张门店实景照片（Hero 右侧毛玻璃背景） |
| `assets/dishes/hsl-*.jpg` | 菜品实拍图集（1:1 裁切） |
| `assets/patterns/*` | 国风纹样素材（回纹、方胜、石榴线稿、石榴织锦、海水江崖等） |
| `assets/cloud-*.png` / `assets/wave-border.png` / `assets/ink-*.png` | 祥云、手绘海浪分隔条与 8 款水墨环角饰 |

### 7.2 完整前端源码工程包（`heshiliu-customer-app.zip`）
包含完整 Vite + React + TypeScript + Tailwind CSS v4 工程文件（`package.json`、`vite.config.ts`、`tsconfig*.json`、`index.html`、`netlify.toml`、`src/`、`public/assets/`），不含 `node_modules` 与临时构建产物。本地启动方式：

```bash
npm install
npm run dev      # 本地开发预览（默认 http://localhost:5173）
npm run build    # TypeScript 类型检查 + 生产构建（输出至 dist/）
```
