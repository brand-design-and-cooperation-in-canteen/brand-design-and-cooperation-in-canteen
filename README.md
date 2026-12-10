# brand-design-and-cooperation-in-canteen

## 顾客点餐接口

顾客端向门店后端提交订单后，后厨从现有订单看板接单和更新状态。部署时可在顾客站点的同源 HTTPS 网关转发以下三条路由，并将管理界面和 `/api/v1/` 放在员工入口。

| 方法 | 路径 | 调用方式 |
| --- | --- | --- |
| GET | `/api/customer/menu?storeId=...` | 返回本店菜单 `{ dishes }`，含价格和在售状态。 |
| POST | `/api/customer/orders` | 每次新订单使用随机 UUID v4 做 `Idempotency-Key`。同一操作重试时复用它。返回 201 和 `{ order }`。 |
| GET | `/api/customer/orders/{id}` | 设置 `Authorization: Bearer <该单 UUID>`，返回该订单的当前状态。 |

下单正文包含 `storeId`、`diningType`（堂食或自提）、`tableOrCode`、`guestName`，以及 `items`。每项提供 `dishId`、`spec`、`qty` 和以元计的 `expectedUnitPrice`。服务端使用本店目录价格按分计算，顾客到店结算。菜品价格变化、停售、门店关闭对应服务，或同一操作键提交不同订单内容，返回 409。

凭证在订单保留期间可用于查询和重试。客户端应与该订单一起保存 UUID；查询缺少凭证返回 401，订单已归档或凭证不匹配返回 404。部署代理需保留上述两个请求头。

### 字段和状态码

菜单查询的 `storeId` 为已配置的门店 ID。成功返回 200。每个菜品含字符串 `id`、`storeId`、`name`、`category`、`desc`、`photo`、`tag`，数字 `price`（人民币元）和布尔值 `available`。停售品仍可出现在菜单中。

下单发送 `Content-Type: application/json`。桌号或取餐码与称呼分别为 1–40 个字符，`items` 含 1–60 项。`spec` 为最多 60 个字符的字符串，`qty` 为 1–99 的整数，`expectedUnitPrice` 为非负的人民币元数值，最多两位小数。客户端可同时发送 Bearer 凭证，此时须与此次下单键一致。

```json
{
  "storeId": "zigong-yan",
  "diningType": "堂食",
  "tableOrCode": "A06",
  "guestName": "李女士",
  "items": [{ "dishId": "zigong-yan-01", "spec": "标准份", "qty": 2, "expectedUnitPrice": 118 }]
}
```

首次下单和重试都返回 201。幂等重放额外返回 `X-Idempotent-Replay: true`。比较字段为门店、就餐方式、桌号或取餐码、称呼，以及按提交顺序排列的菜品 ID、规格、数量和预期单价。重试与单笔查询返回后厨当前订单状态。每笔新订单应独立生成 UUID。

`order` 的结构与后厨订单相同。基础字段为 `id`、`storeId`、`storeName`、`tableOrCode`、`diningType`、`guestName`、`status`、`createdAt`、`createdAtIso`、`originalTotal`、`savedAmount`、`total`、`paidByBalance`、`earnedPoints` 和 `items`。金额单位均为元；顾客到店结算单的 `savedAmount` 和 `earnedPoints` 为 0，`paidByBalance` 为 false。每条订单明细含 `dishId`、`name`、`photo`、`spec`、`price`、`qty`。状态取值为「待接单」「炒制中」「待取餐」「已完成」「已取消」。后厨可补充预计制作分钟数及接单、出菜、完成或催单时间。单笔查询成功返回 200。

错误体为 `{ "error": "原因" }`。400 表示门店、请求格式或下单凭证无效；401 表示查询凭证缺失或格式无效；404 表示凭证与订单不匹配或订单已移出保留列表；409 表示菜单、营业状态或重试内容冲突；500 表示服务端处理失败。下单回执丢失时保留原键重试。订单和私有查询凭证随同一条预写日志（WAL）落盘后才返回成功。凭证随订单保留，可在服务重启和快照压缩后继续使用。
