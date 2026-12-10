# 仓库版本隔离改造与团队协作方案

> 适用仓库：`brand-design-and-cooperation-in-canteen/brand-design-and-cooperation-in-canteen`  
> 编制日期：2026-12-10

---

## 一、现状审计：为什么会频繁发生“覆盖”与冲突？

基于当前 `main` 分支与 GitHub 全部开放 PR 的核查，仓库存在 **5 个结构性隐患**：

### 1. 五个独立子项目平铺混在根目录，职责边界模糊

| 当前路径 | 实际归属模块 | 技术栈 / 形态 | 主要维护者 | 风险点 |
| :--- | :--- | :--- | :--- | :--- |
| 根目录 (`src/`, `server.ts`, `package.json`, `public/`, `.data/`) | **门店运营后台** (`heshiliu-admin-console`) | React 19 + Vite + Express + TS | `@meat-daemon-404` / `@geyadawang-boop` | 占据仓库根目录，极易在 `git add .` 时把其他子目录一起卷入提交 |
| `何世榴顾客端UI与项目交付/` | **顾客端前端 & UI 设计交付** | 2 个 5.5MB `.zip` + `UI_DESIGN_GUIDELINES.md` | `@alynlox-ui` (UI 负责) | 源码被封在二进制 `.zip` 中，无法行级合并 |
| `AI宣传视频剪辑助手/` | **盐火 AI 视频剪辑助手** | Python + 原生 Web | `随枫` / `@geyadawang-boop` | 曾出现后台 commit 误触该目录文件的情况 |
| `菜单接口联调包.zip` | **菜单后端联调服务** | 534KB `.zip`（内含 FastAPI + PostgreSQL 脚本） | `@As-Deep` / `@geyadawang-boop` | Web 直接上传二进制压缩包，后续修改极易整包冲突 |
| `public assets/` | **品牌设计文档与菜品图册** | `design.md` + 5.8MB 单页 HTML | 设计组 | 路径含空格，且与后台 `public/` 容易混淆 |

### 2. 五大核心冲突根源

1. **二进制 `.zip` 充当源码载体（头号雷区）**：Git 只能把 `.zip` 当作不可拆分的整体二进制文件。只要两个分支分别基于不同时间点改完重新打包（例如 PR #37 基于旧版改联调接口并重打 zip，而 PR #38 更新了新版 UI zip），合入必冲突，强行覆盖就会把另一方工作**整包抹掉**。
2. **根目录缺少 `.gitignore`，运行时数据被纳入追踪**：目前仅 `AI宣传视频剪辑助手/` 下有 `.gitignore`，仓库根目录完全裸奔；同时运行时数据库文件 `.data/heshiliu-db.json` 与 `.data/heshiliu-wal.ndjson` 被直接追踪，本地启动服务就会产生脏改动。
3. **主分支 `main` 零保护**：允许直接 `git push origin main`、允许通过 GitHub 网页 `Add files via upload` 直传主分支，导致未经审查的改动和脏文件直接进入 `main`。
4. **跨模块混提交 + 多层链式堆叠 PR**：目前存在 15 个未合入的 `OPEN` PR，部分分支出现 3~4 层链式依赖（如 `#8 -> #33 -> #36 -> #37`），且后端 PR 同时夹带 UI 压缩包，导致评审、回滚与冲突解决成本极高。
5. **前后端联调缺少“契约隔离”**：联调时直接去改他人负责的压缩包，而不是先对齐接口契约（OpenAPI / API 文档），再由各自模块负责人或拆分后的独立 PR 分别合入。

---

## 二、目标架构：单仓分舱（Monorepo Directory Isolation）

对于当前课程/比赛/多端联调团队，**不建议拆成 5 个独立 GitHub 仓库**（会增加跨端联调、提交评审与历史溯源成本），最适合采用 **单仓内按域严格分舱（Monorepo + Path Isolation）**：

```mermaid
flowchart TD
    Root["brand-design-and-cooperation-in-canteen (仓库根目录)"]
    Root --> Apps["apps/ (可独立运行的应用源码)"]
    Root --> Services["services/ (后端与联调服务源码)"]
    Root --> Design["design/ (品牌规范与静态设计交付)"]
    Root --> Docs["docs/ (接口契约与协作文档)"]
    Root --> GH[".github/ (CODEOWNERS 与自动门禁)"]

    Apps --> Admin["apps/admin-console/ (门店运营后台)"]
    Apps --> Customer["apps/customer-web/ (顾客端源码-从zip解压)"]
    Apps --> Video["apps/video-editor/ (盐火AI剪辑助手)"]
    Services --> MenuAPI["services/menu-api/ (菜单联调服务-从zip解压)"]
    Design --> UI["design/ui-guidelines/ & brand-assets/"]
```

### 目录权责与边界矩阵

| 目标目录 | 对应模块 | Code Owner（审批负责人） | 版本隔离规则 |
| :--- | :--- | :--- | :--- |
| `apps/admin-console/` | 门店运营后台（含 Express 后端与 React 前端） | `@meat-daemon-404` `@geyadawang-boop` | 独立 `package.json`、独立构建；运行时 `.data/` 严禁入库 |
| `apps/customer-web/` | 何世榴顾客端（解压原 `heshiliu-customer-app.zip`） | `@alynlox-ui` | **纯文本源码纳入 Git**，按行合并；交付 `.zip` 改由脚本打包发 Release |
| `apps/video-editor/` | 盐火 AI 宣传视频剪辑助手 | `随枫` `@geyadawang-boop` | 独立 Python 环境与测试，严禁与其他应用混在同一 PR |
| `services/menu-api/` | 菜单接口联调服务（解压原 `菜单接口联调包.zip`） | `@As-Deep` `@geyadawang-boop` | 纯文本源码纳入 Git，通过 `openapi.json` 对外暴露契约 |
| `design/` | UI 规范 (`UI_DESIGN_GUIDELINES.md`)、品牌文档 (`design.md`)、画册 | `@alynlox-ui` | 替代 `public assets/` 和 `heshiliu-ui-design-handoff.zip`，统一英文无空格路径 |
| `docs/` & `.github/` | 协作规范、接口文档、门禁配置 | 全体核心维护者 | 架构/契约变更需通知相关端负责人 |

> [!IMPORTANT]
> **关于 `.zip` 交付包的硬性原则**：Git 仓库只存**源码与脚本**，不再存 `.zip` 成品包。需要给评委或合作方提供离线压缩包时，使用打包脚本（如 `scripts/pack-release.ps1`）在本地 `release/`（已加入 `.gitignore`）生成，并上传至 **GitHub Releases** 按版本号（如 `v1.2.0`）分发。

---

## 三、四层工程化防护体系（可直接落地）

单靠群里口头提醒“注意版本隔离”一定会反复失效，必须用工具形成 **四层硬门禁**：

### 第一层：补全根目录 `.gitignore` + 运行时数据解耦

在仓库根目录新增 `.gitignore`（并将当前 `.data/heshiliu-db.json` 另存为 `apps/admin-console/data.seed.json` 作为只读初始种子，取消追踪 `.data/`）：

```gitignore
# 依赖与构建产物
node_modules/
dist/
build/
.vite/
coverage/
*.tsbuildinfo

# Python
__pycache__/
*.py[cod]
.venv/
venv/

# 密钥与本地环境变量（仅保留 .env.example）
.env
.env.local
.env.*.local

# 运行时数据与本地缓存（严禁入库）
.data/
*.wal
*.ndjson
.work/
.tools/

# 禁止将打包后的交付压缩包直接提交进源码仓库
release/
*.zip
*.rar
*.7z

# 系统与编辑器杂项
.DS_Store
Thumbs.db
desktop.ini
.vscode/
.idea/
*.log
```

### 第二层：GitHub 分支保护规则（Branch Protection Rules）

由仓库管理员在 GitHub 打开 `Settings -> Branches -> Add branch protection rule`，针对 `main` 勾选：

- [x] **Require a pull request before merging**（禁止任何人直接 `git push origin main` 或在网页直接上传文件到 `main`）
- [x] **Require approvals: 1**（至少 1 位协作者审核通过）
- [x] **Require review from Code Owners**（改动谁的目录，必须对应负责人点头才能合并）
- [x] **Dismiss stale pull request approvals when new commits are pushed**（追加新提交后重新审核）
- [x] **Require status checks to pass before merging**（接入下方 PR 路径隔离检查）
- [x] **Do not allow bypassing the above settings**（防止误操作绕过）

### 第三层：配置 `.github/CODEOWNERS`

在仓库根目录创建 `.github/CODEOWNERS`，明确每一块地盘的审核人（**迁移过渡期**可先用当前目录名，目录重整后再切换为 `apps/...`）：

```text
# === 过渡期（当前目录结构）===
/何世榴顾客端UI与项目交付/     @alynlox-ui
/public\ assets/               @alynlox-ui
/src/                          @meat-daemon-404 @geyadawang-boop
/server.ts                     @meat-daemon-404 @geyadawang-boop
/package.json                  @meat-daemon-404 @geyadawang-boop
/AI宣传视频剪辑助手/           @geyadawang-boop
/菜单接口联调包.zip            @As-Deep @geyadawang-boop
/.github/                      @meat-daemon-404 @alynlox-ui @geyadawang-boop

# === 改造完成后替换为 ===
# /apps/admin-console/         @meat-daemon-404 @geyadawang-boop
# /apps/customer-web/          @alynlox-ui
# /apps/video-editor/          @geyadawang-boop
# /services/menu-api/          @As-Deep @geyadawang-boop
# /design/                     @alynlox-ui
```

### 第四层：GitHub Actions 自动路径隔离检查（`.github/workflows/pr-scope-guard.yml`）

只要 PR 同时改了多个模块，或者夹带了 `.zip` / `.data/` / `.env`，CI 自动标红拦截，合入按钮变灰：

```yaml
name: PR Scope & Isolation Guard

on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]

jobs:
  scope-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Check modified paths and forbidden files
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          LABELS: ${{ join(github.event.pull_request.labels.*.name, ',') }}
        run: |
          set -e
          FILES=$(git -c core.quotepath=false diff --name-only "$BASE_SHA" "$HEAD_SHA")
          echo "Changed files:"
          echo "$FILES"

          # 1. 禁止提交 .zip / .data/ / .env
          if echo "$FILES" | grep -Eq '\.(zip|rar|7z)$'; then
            if [[ ",$LABELS," != *",allow-archive,"* ]]; then
              echo "::error::禁止在 PR 中直接提交压缩包（.zip/.rar/.7z），防止覆盖他人改动。若确需提交请加标签 allow-archive。"
              exit 1
            fi
          fi

          if echo "$FILES" | grep -Eq '^\.data/'; then
            echo "::error::禁止提交本地运行时数据库文件 (.data/)。"
            exit 1
          fi

          # 2. 检查是否跨模块混提交
          DOMAINS=""
          while IFS= read -r f; do
            [ -z "$f" ] && continue
            case "$f" in
              何世榴顾客端UI与项目交付/*|apps/customer-web/*|"public assets/"*|design/*)
                DOMAINS="$DOMAINS ui-customer" ;;
              AI宣传视频剪辑助手/*|apps/video-editor/*)
                DOMAINS="$DOMAINS video-editor" ;;
              菜单接口联调包.zip|services/menu-api/*)
                DOMAINS="$DOMAINS menu-api" ;;
              src/*|server.ts|public/*|package.json|vite.config.ts|index.html|apps/admin-console/*)
                DOMAINS="$DOMAINS admin-console" ;;
            esac
          done <<< "$FILES"

          UNIQUE_COUNT=$(echo "$DOMAINS" | tr ' ' '\n' | sed '/^$/d' | sort -u | wc -l)
          if [ "$UNIQUE_COUNT" -gt 1 ] && [[ ",$LABELS," != *",cross-module,"* ]]; then
            echo "::error::当前 PR 同时修改了多个独立模块：$(echo "$DOMAINS" | tr ' ' '\n' | sort -u | tr '\n' ' ')。请拆分为独立 PR，或经双方负责人确认后打上 cross-module 标签。"
            exit 1
          fi
```

---

## 四、团队日常 Git 分支与提交规范

### 1. 分支命名与生命周期

- `main`：**只读稳定主线**，严禁本地直接 commit/push。
- 每次新开发**必须从最新 `origin/main` 拉出独立分支**，命名格式：
  - `<类型>/<模块>-<简述>`
  - 示例：`feat/admin-kitchen-board`、`ui/customer-promo-v3`、`fix/video-capture-mute`、`feat/menu-api-cursor`
- **禁止 3 层以上的链式堆叠 PR**（如 A → B → C → D）：前一个 PR 合并或关闭前，尽量独立切分或及时 rebase `origin/main`。
- PR 合并后立刻删除远程特性分支，保持分支列表整洁。

### 2. 跨模块联调标准流程（避免再次出现 PR #37 vs #38 事故）

当“后端新增接口 + 顾客端接入接口”需要联调时：

1. **先定契约**：在 `docs/api/` 或 `openapi.json` 中先确认请求/响应字段（双方对齐）。
2. **拆成 2 个 PR**：
   - PR A（后端负责人）：只改 `apps/admin-console/`（或 `services/menu-api/`）的接口与单测，先合并进 `main`。
   - PR B（顾客端/UI 负责人，或在 `apps/customer-web/` 已解包为纯文本源码的前提下由联调同学基于最新 `main` 发起）：只改 `apps/customer-web/`，并由 `@alynlox-ui` 审核合并。
3. **绝对禁止**：在一个后端 PR 里顺手打包塞入前端 `.zip` 文件。

### 3. 提交前 10 秒自检三步曲

```bash
# 1. 确认不在 main 分支，且只有自己模块的文件被改动
git status -sb

# 2. 检查即将提交的文件清单，确认无他人目录、无 .zip、无 .data/
git diff --cached --stat

# 3. 推送到自己的远程特性分支并发起 PR
git push -u origin <你的分支名>
```

---

## 五、分阶段平滑迁移路线图（P0 → P3）

> [!TIP]
> 改造分四步走，**P0 阶段零代码搬迁、零破坏性**，今天就能立刻止血；目录结构重组放在团队空闲窗口一次完成，避免与现有未合并 PR 大面积冲突。

| 阶段 | 时间建议 | 动作清单 | 风险与前置条件 |
| :--- | :--- | :--- | :--- |
| **P0：立刻止血** | **今天即可执行** | 1. 各成员本地配置独立分支 + pre-commit/pre-push 隔离<br>2. 仓库根目录补充 `.gitignore`<br>3. 管理员开启 `main` 分支保护 + 写入过渡期 `.github/CODEOWNERS`<br>4. 盘点现有 15 个 Open PR，关闭过期重复 PR、拆分夹带 `.zip` 的 PR | **零破坏**：不移动任何已有文件路径 |
| **P1：消灭 `.zip` 雷区** | **1~2 天内** | 1. 基于当前 `main` 最新版（PR #38），把 `heshiliu-customer-app.zip` 解压到 `apps/customer-web/`，把 `菜单接口联调包.zip` 解压到 `services/menu-api/`<br>2. 提供打包脚本按需生成离线 `.zip` 到 `release/`<br>3. 删除仓库内的 3 个旧 `.zip` 文件，并启用 `pr-scope-guard.yml` | 需通知 `@alynlox-ui` 和 `@As-Deep` 暂停提交 30 分钟完成切换 |
| **P2：目录统一分舱** | **本周低峰窗口** | 1. 将根目录门店后台整体迁入 `apps/admin-console/`<br>2. 将 `AI宣传视频剪辑助手/` 迁入 `apps/video-editor/`<br>3. 将 `public assets/` 与 `UI_DESIGN_GUIDELINES.md` 合并至 `design/`<br>4. 剥离 `.data/` 运行时文件，改为只读种子文件 `data.seed.json` | 需所有活跃 PR 先合入或暂停，迁移后各成员统一 `git pull` 并基于新 `main` 开分支 |
| **P3：稳态自动化** | **持续运行** | 为 `apps/admin-console`、`apps/customer-web`、`apps/video-editor` 分别添加按路径触发（`paths:`）的 CI 构建与单元测试工作流 | 哪个目录有改动，只跑哪个模块的 CI，互不干扰 |

---

## 六、可直接转发团队群的简明公告（复制即用）

> **【仓库版本隔离与协作规范｜即刻生效】**
>
> 为了彻底避免 PR 合并互相覆盖（尤其是 `.zip` 整包覆盖 UI 改动），接下来大家统一按以下 4 条规则协作：
>
> 1. **主分支 `main` 只合不直推**：所有人不要直接在 `main` 上改代码或网页直接上传文件，统一从最新 `main` 拉自己的特性分支（如 `feat/admin-xxx`、`ui/customer-xxx`），提 PR 合入。
> 2. **严格按目录隔离，不夹带他人文件**：
>    - 门店运营后台（`src/`、`server.ts`）→ 后台组
>    - 顾客端与 UI（`何世榴顾客端UI与项目交付/`、`public assets/`）→ UI 组
>    - AI 剪辑助手（`AI宣传视频剪辑助手/`）→ 剪辑组
>    - 菜单联调包 → 菜单接口组
>    - 提 PR 前务必执行 `git diff --stat` 自查，**不要把其他模块的改动或 `.data/` 运行脏数据混进同一个 PR**。
> 3. **尽快停止提交 `.zip` 压缩包**：`.zip` 是二进制文件，Git 无法合并只会整包覆盖。下一步会把顾客端和菜单联调包解压成纯文本源码目录纳入管理，后续交付压缩包统一用脚本打包发 GitHub Release。
> 4. **跨模块联调拆成独立 PR**：涉及前后端联调时，先对齐接口字段，后端和前端分别提独立 PR，各自目录由对应负责人确认后再合并。
