# 何世榴（He Shi Liu）全项目视觉与设计规范宪法（v2.1）

> **权威状态**：本文件为「何世榴 · He Shi Liu」品牌数字中台（运营后台、品牌演示门户、顾客端交付规范与官方 27 页菜谱 VI）的**唯一权威设计宪法**，综合四模型（Frontend / Muse / Kimi / Qwen）实测双审结论定稿。  
> **适用范围**：运营后台（`src/`）、品牌演示门户（`pages-portal/`）、顾客端交付规范对照（`何世榴顾客端UI与项目交付/UI_DESIGN_GUIDELINES.md`，只读）、官方 27 页黑金菜谱档案（`docs/OFFICIAL_BRAND_MENU_SPEC.md`）。

---

## 一、双轨色彩宪法（Strict Dual-Track Color System）

为兼顾**官方印刷/宴席黑金气韵**与**高频屏幕操作的 WCAG AA/AAA 可读性**，全项目严格划分为两条色彩轨道，禁止混用：

### 1. 轨道 A：屏幕交互规范（运营后台 & 顾客端亮底 UI）
- **画布阶梯（宣纸暖白）**：主底 `#F7F3EB`（`--color-xuan`）、卡片亮白 `#FCFBF8`（`--color-xuan-paper`）、暖宣 `#FAF6EE`（`--color-xuan-warm`）、盐霜 `#EFE8D8`（`--color-xuan-sand`）、描边 `#E5DCCB` / `#DFD3BD`。
- **深色锚点（暖乌漆）**：`#1A1715`（`--color-lacquer`）、深漆 `#161311`、抬升漆 `#29231E`；暗底正文 `#FAF7F2`（`--color-on-lacquer`）。
- **核心点睛（灶火朱砂 ≤ 10% 视口面积）**：`#B53226`（`--color-vermilion`），仅用于核心 CTA、价格、选中态与超时急单；严禁大面积鲜红快餐式通栏。
- **辅助与状态色**：盐商鎏金 `#B68B4C` / `#E2C285` / `#8C6429`；卤水竹青 `#2E7D5B` / `#1E5B41`（健康/在售/完成）；琥珀预警 `#B45309`。

### 2. 轨道 B：官方印刷与黑金展示规范（27 页菜谱档案、黑金水牌、演示门户）
- **纯黑墨底**：`#010101`（P2–P27 精装内页、`StoresViView` 品牌档案卡、`pages-portal/index.html`）。
- **封面酱褐**：`#432B27`（WCAG AAA ≥ 11.6:1，已收录为后台官方预设）。
- **印章朱红（≤ 5% 视口面积）**：`#EB1D25`，**仅限八瓣海棠「榴」印章点睛**；亮底交互按钮一律降级为 `#B53226` 保 WCAG AA 对比度。
- **鎏金与古铜**：书法金 `#D1AB66`（黑底标题与线描）、匾额古铜金 `#8C7240`（亮底安全衍生色 `#7A5E2E` 盐商古铜）、正文淡金 `#847554`。

### 3. WCAG 无障碍门禁（强制）
- 所有官方 `VI_PRESETS`（6 组：`#B53226` / `#432B27` / `#7A5E2E` / `#6D2D17` / `#2E5A44` / `#A63A14`）及企业自定义种子色，必须同时满足：
  - 对宣纸亮底 `#F7F3EB` 对比度 **`>= 4.5:1`**（WCAG AA）；
  - 对按钮白字 `#FFFDF8` 对比度 **`>= 4.5:1`**（WCAG AA）；
  - 封底酱褐 `#432B27` 满足 **WCAG AAA (`>= 7.0:1`)**。
- 前后端双端拦截：`StoresViView` 输入 `#vi-hex` 时实时预检并拦截不达标色值；服务端 `PUT /api/v1/theme-spec` 强制校验并返回 `400`。

---

## 二、官方八瓣海棠「榴」印章与标识规范

- **几何组件**：`src/components/HeShiLiuSeal.tsx`（`viewBox="0 0 64 64"`，默认尺寸 `w-11 h-11` / 44px，默认色 `#EB1D25`）。外框为八瓣海棠窗格，内置几何化「榴」字（左木纵直、右留分室）。
- **标准竖排组合**：顶部八瓣「榴」印章 → 居中行草/宋体 `何世榴` → 底部宽字距衬线 `He Shi Liu`。
- **水牌双版式**：`ContentCollabView` 统一提供 `宣纸雅集`（轨道 A）与 `黑金精装`（轨道 B）双模板切换。

---

## 三、中英字体与英文副标策略

| 层级 | 字体族 | 适用规范 |
| :--- | :--- | :--- |
| **衬线标题 / 菜名** | `"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif`（`.font-serif-sc`） | 区块标题、菜品名、卡片主标、门店名 |
| **正文说明** | `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif` | 表单、菜品简介、运营说明 |
| **数字与金额** | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` + `font-variant-numeric: tabular-nums`（`.font-mono-num`） | 价格、单量、负载百分比、倒计时、订单号 |
| **书法主标** | `.font-brush`（仅顾客端宣传页/首页使用） | 顾客端「千年盐都 / 传世盐帮味」；后台与门户以 `.font-serif-sc` 保持轻量与加载速度 |

- **英文副标边界**：顾客端面向点餐效率遵循「去冗余文案与英文副标」；官方黑金水牌、VI 档案与品牌演示门户保留英文副标（`He Shi Liu`、`Delicious food on the tip of the tongue`）。严禁照搬 PDF 印刷误译（如 `Mouth Chicken`、`hair and blood`）。

---

## 四、质感、纯 CSS 毛玻璃与 0 空闲重绘约束

- **纯 CSS 毛玻璃**：严禁使用 Chromium 下会产生竖向条纹的 SVG `<feDisplacementMap>`；后台 `src/index.css` 仅保留实际生效令牌 `--yb-glass-blur: 18px` 与 `--yb-glass-saturate: 135`。
- **门店图卡零 `backdrop-filter`**：`StoresViView` 卡片内浮层统一采用高对比暗漆 scrim（`rgba(22,18,15,0.82)`），全页 `backdropCount <= 2`。
- **圆角与阴影阶梯**：`control: 8px`、`segmented: 12px/8px`、`card: 14px`、`panel: 16px`、`dialog: 22px`；宣纸/乌漆三层触感阴影（`--shadow-xuan-sm/md/lg`、`--shadow-lacquer-md/lg`）。
- **0 空闲重绘与合成层动效**：`.yb-live-dot::after` 仅动画 `transform + opacity`（5×2.4s 打包为 12s 单周期，`contain: layout style`）；图表 Tooltip 仅用 `transform: translate3d(...)` 定位且 `hoveredIdx === null` 时卸载，确保 40 步悬浮 `Layout <= 1`、3 秒空闲 `Layout = 0 / Recalc = 0`。

---

## 五、摄影与 83 张 WebP 素材规范

- **物理归档与访问路径**：83 张去重高清 WebP（原始 84 张 `260.4 MB` → `4.55 MB`，压缩 **57.3×**）存放于 `public/assets-webp/`，统一通过 `/assets/<子目录>/<slug>.webp` 引用（静态子路径部署经 `resolveAssetUrl` 自动补齐 `BASE_URL`）。
- **三类用途严格区分**：
  1. `dishes-studio/`（**66 张**，`960×539` / `960×720` / `960×825`）：黑石棚拍纯图，无文案遮挡，用于菜品主图、点餐卡与弹窗；
  2. `dish-cards/`（**16 张**，`1200×674`）：官方带排版菜名图卡，仅用于水牌与招牌画廊；
  3. `promo/`（**1 张**，`1200×1600`）：竖版堂焯烧椒 M9 和牛主视觉海报。

---

## 六、信息架构、布局密度与工程红线

1. **导航与键盘流**：6 槽导航胶囊（总览 / 订单 / 菜品 / 会员 / 水牌 / 门店）对应 `1–6`；`Cmd/Ctrl+K` 呼出命令面板；`Esc` 逐层关闭模态框；焦点在输入框/文本域/下拉框时禁止抢先触发 `Alt+E`、`Alt+0..5` 及单键快捷键。
2. **视口密度预算**：总览页 `1440×900` 高度 `<= 1,350px`（实测 `900px`），`实时出菜队列` 首屏可见（`top < 850px`）；订单 KDS 首卡 `top <= 200px`、`1440×900` 与 `1024×768` 均 `lg:` 双栏不堆叠且首屏 `>= 4` 张卡片；两步撤单保留 `data-testid="confirm-cancel-order"`。
3. **过载阈值与静音**：滑杆与逻辑统一钳制 **`70%–140%`**（默认 `85%`），静音固定 `15 分钟`，迟滞释放线 `max(50, 触发线 - 10)`。
4. **双价格体系隔离**：3 家主品牌「何世榴」（宴席价）与 2 家子品牌「拾六井」（高频鲜炒独立价目）严格按 `dish.id` 单店价格隔离；`priceVerified` 按是否经官方 27 页菜谱/门店实核如实标注。
5. **版本隔离红线**：遵循 `docs/VERSION_ISOLATION_PLAN.md`，严禁在同一 PR 混改其他协作组目录（`何世榴顾客端UI与项目交付/`、`AI宣传视频剪辑助手/`、`public assets/`），严禁向主干提交 `.zip` 或运行期 `.data/*.ndjson` / `.data/*.tmp`。
