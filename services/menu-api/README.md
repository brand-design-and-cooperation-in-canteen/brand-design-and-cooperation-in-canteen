# 盐之晟餐饮 · 菜单优化组联调说明

这个模块供 UI 组浏览菜单、展示菜品文案和图片、提交订单，也供店长维护分类、价格和上下架状态。第一版按单店菜单实现。演示菜名、文案和价格都是模拟数据。

## 在自己的电脑上演示

1. Windows 下双击 **启动菜单演示.cmd**。本项目已在 Python 3.12 上验证。交给新电脑时，先安装 Python 3.12，并在安装界面勾选将 Python 加入 PATH。新电脑首次启动需要联网安装依赖。
2. 命令窗口会显示两个账号和对应密码。保留窗口，浏览器将自动打开 [Swagger 接口页面](http://127.0.0.1:8765/docs)。没有自动打开时，点击此链接。
3. 展开某个接口后点击 **Try it out**，填好参数，再点 **Execute**。下方 **Response body** 是实际返回值。
4. 结束演示时在命令窗口按 **Ctrl+C**。下次双击启动，菜单和订单会保留。

### 用一笔订单讲清楚你做了什么

| 步骤 | 在 Swagger 里怎么点 | 屏幕上可以看到什么 |
|---|---|---|
| 1. 找菜 | 执行 `GET /categories`，记下“热菜”的 ID。执行 `GET /dishes`，填入这个 `category_id` | 结果里只有热菜。新演示库中的小煎鸡价格为 3880 分，即 38.80 元 |
| 2. 登录 | 执行 `POST /auth/login`，把请求体中的用户名、密码换成窗口显示的 `demo_guest` 和对应密码 | 复制返回的 `access_token` 值，去掉两侧引号。点页面顶部 **Authorize**，粘贴，再点 **Authorize → Close** |
| 3. 下单 | 执行 `POST /orders`，使用下方示例。菜品 ID 换成刚查到的实际值 | 新演示库里，两份小煎鸡加一份椒香拌笋，总价应为 9560 分，即 95.60 元。记下订单的 `id` |
| 4. 改菜单 | 用 `demo_admin` 登录，复制新令牌，在 **Authorize** 中先 **Logout** 再粘贴。用 `GET /admin/dishes` 读取小煎鸡，再用 `PUT /dishes/{dish_id}` 提交完整资料，把价格改为 4500 分 | `GET /dishes` 会显示 45.00 元。整体更新时，请带上原分类、文案、图片和上下架状态，请求体去掉只读的 `id` |
| 5. 核对旧账 | 执行 `GET /orders/{order_id}`，填入第 3 步记下的订单 ID | 旧订单中的小煎鸡仍为 38.80 元，整单仍为 95.60 元。演示结束后可将菜单价改回 3880 分 |

首次初始化时小煎鸡和椒香拌笋的 ID 分别为 1 和 3。下单示例：

```json
{
  "request_id": "8a38e478-203d-4be3-8549-84fdf77fb6b4",
  "items": [
    { "dish_id": 1, "quantity": 2 },
    { "dish_id": 3, "quantity": 1 }
  ]
}
```

同一顾客原样提交两次，会收到同一个订单 ID。演示新一笔订单时请更换 UUID，前端可用 `crypto.randomUUID()` 生成。遇到网络中断，请用原 UUID 和相同菜品数量重试。

## UI 组对接

本机地址为 `http://127.0.0.1:8765`。登录后的请求携带 `Authorization: Bearer <access_token>`。令牌有效期为两小时。界面显示价格时可用 `(price_cents / 100).toFixed(2)`。

| 页面 | 使用的接口 | 前端处理 |
|---|---|---|
| 注册、登录、个人资料 | `POST /users`、`POST /auth/login`、`GET/PATCH/DELETE /users/me` | 注册返回顾客资料；登录返回令牌；注销后退出登录 |
| 菜单 | `GET /categories`、`GET /dishes?category_id=1`、`GET /dishes/{dish_id}` | “全部”省略分类参数，图片地址可为空 |
| 菜单维护 | `GET /admin/dishes`、`POST /dishes`、`PUT/DELETE /dishes/{dish_id}` | 管理员能看见下架菜。删除是下架，整体更新可重新上架 |
| 分类维护 | `POST /categories`、`PUT/DELETE /categories/{category_id}` | 删除前先把该分类下的菜移到其他分类，包括下架菜 |
| 下单、我的订单 | `POST /orders`、`GET /orders`、`GET/DELETE /orders/{order_id}` | 下单只交请求编号、菜品 ID 和数量；删除是取消待确认订单 |
| 店长接单 | `GET /orders`、`POST /orders/{order_id}/confirm` | 管理员可查看全店订单并确认。顾客只可查看、取消自己的订单 |

订单列表按订单 ID 降序返回。连续翻页时先请求 `GET /orders?limit=30`，再把本页最后一条订单的 `id` 作为下一页的 `before_id`。收到空页或不足 30 条时结束，下拉刷新从首页重新读取。接口继续支持 `offset` 跳页；`before_id` 与非零 `offset` 同传会返回 422。

订单状态依次为待确认 `placed` → 已确认 `confirmed`，或待确认 → 已取消 `cancelled`。接口返回 401 时重新登录，403 时提示权限不足，404 时提示记录不可见，409 时显示 `detail` 提示并刷新数据，422 时检查 `detail` 数组里的字段。订单和价格变更同时发生时，本地 SQLite 还可能返回 503，可按响应中的 `Retry-After` 等待后重试。

在线规范为 `/openapi.json`，由接口代码自动生成。随包的 **openapi.json** 是本次交付快照，可以导入 Apifox 或 Postman。修改接口后，在项目目录用 PowerShell 执行以下命令更新快照。

```powershell
Invoke-WebRequest http://127.0.0.1:8765/openapi.json -OutFile openapi.json
```

## 后端组接入 PostgreSQL

演示启动器使用本地 SQLite，路径为 `.menu-local/menu.db`。团队联调使用 PostgreSQL，五张业务表由同一套模型定义：

| 表 | 保存的数据 | 关联 |
|---|---|---|
| users | 唯一用户名、显示名、带盐密码散列、角色、启用状态 | 一个用户对应多笔订单 |
| categories | 唯一分类名 | 一个分类对应多个菜品 |
| dishes | 分类、名称、展示文案、图片地址、菜单价、上下架状态 | 菜单价使用整数分 |
| orders | 下单人、请求编号、订单状态、总金额、创建时间 | 同一用户的请求编号唯一 |
| order_items | 订单、菜品、成交时的菜名和单价、数量 | 同张订单内每种菜一行，小计为成交单价乘以数量 |

准备一个空的 PostgreSQL 数据库和有建表权限的账号。在项目目录打开 PowerShell，按实际连接信息替换示例中的用户名、密码、地址和库名。连接密码若含特殊字符，需要进行 URL 编码。

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
$env:DATABASE_URL = 'postgresql+psycopg://menu_user:YOUR_PASSWORD@127.0.0.1:5432/menu'
# 首次生成后请安全保存，后续启动与其他服务实例复用同一值
$env:MENU_JWT_SECRET = (.\.venv\Scripts\python -c "import secrets; print(secrets.token_hex(32))")
.\.venv\Scripts\python manage.py admin
.\.venv\Scripts\python -m uvicorn main:app --host 127.0.0.1 --port 8765
```

服务启动时会创建缺少的表。**schema.postgresql.sql** 可供审阅，也可在新库中手动执行一次。管理员通过命令行创建，网页注册统一生成顾客账号。接入已有团队登录时，后端同学需要对齐 JWT 的签发方、验证方式、用户 ID 和角色映射。

默认允许本机 5173 端口的 UI 开发服务跨域。UI 在其他地址时，启动前设置 `MENU_UI_ORIGINS`，多个来源用英文逗号隔开。不同电脑联调时，后端将监听地址设为开发机的局域网地址，前端使用该地址访问接口。

## 复验

在项目目录运行 `.\.venv\Scripts\python verify.py`。脚本启动临时 HTTP 服务，在独立 SQLite 测试库里检查角色权限、分类筛选、菜单上下架、金额快照、订单归属和重试。指定 `MENU_TEST_POSTGRES_URL` 可复验 PostgreSQL 和并发重复下单，测试账号需要创建和删除测试 schema 的权限。

**交给组员时，直接发菜单接口联调包.zip。** 包内有业务源码、建表 SQL、Swagger 规范、演示入口和本说明。每位组员首次启动时会生成自己的演示账号密码。
