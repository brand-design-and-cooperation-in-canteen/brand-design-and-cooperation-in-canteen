import type { CartEntry } from "@/context/StoreContext"

export const liveOrders = import.meta.env.VITE_ORDER_MODE !== "demo"

export interface KitchenOrder {
  id: string
  storeId: string
  storeName: string
  diningType: "堂食" | "自提"
  tableOrCode: string
  createdAt: string
  status: "待接单" | "炒制中" | "待取餐" | "已完成" | "已取消"
  total: number
  items: { name: string; spec: string; qty: number; price: number }[]
}

export interface OrderAttempt {
  key: string
  started: number
  entries: CartEntry[]
  body: {
    storeId: string
    diningType: KitchenOrder["diningType"]
    tableOrCode: string
    guestName: string
    items: { dishId: string; spec: string; qty: number; expectedUnitPrice: number }[]
  }
  order?: KitchenOrder
}

export const receiptPrefix = (owner: string) => "hsl_customer_orders_v1/" + encodeURIComponent(owner) + "/"

export function savedAttempts(owner: string): OrderAttempt[] {
  const prefix = receiptPrefix(owner)
  const attempts: OrderAttempt[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i)
    if (name?.startsWith(prefix)) {
      const attempt = JSON.parse(localStorage.getItem(name)!)
      if (!attempt || name !== prefix + attempt.key || !Array.isArray(attempt.entries) || !Array.isArray(attempt.body?.items)) {
        throw new Error("本机订单记录读取失败，请联系门店核对。")
      }
      attempts.push(attempt)
    }
  }
  return attempts.sort((a, b) => b.started - a.started)
}

export function saveAttempt(owner: string, attempt: OrderAttempt) {
  localStorage.setItem(receiptPrefix(owner) + attempt.key, JSON.stringify(attempt))
}

export function createAttempt(entries: CartEntry[], diningType: KitchenOrder["diningType"], tableOrCode: string, guestName: string): OrderAttempt {
  // getRandomValues also works on a shop's local HTTP network.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")
  const key = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
  const items: OrderAttempt["body"]["items"] = []
  for (const entry of entries) {
    const line = items.find(item => item.dishId === entry.dishId && item.spec === entry.spec && item.expectedUnitPrice === entry.price)
    if (line) line.qty++
    else items.push({ dishId: entry.dishId, spec: entry.spec, qty: 1, expectedUnitPrice: entry.price })
  }
  return { key, started: Date.now(), entries, body: { storeId: entries[0].storeId, diningType, tableOrCode, guestName, items } }
}

export class OrderRequestError extends Error {
  rejected: boolean
  constructor(message: string, rejected: boolean) {
    super(message)
    this.rejected = rejected
  }
}

export async function requestOrder(attempt: OrderAttempt): Promise<KitchenOrder> {
  const orderId = attempt.order?.id
  const route = "/api/customer/orders" + (orderId ? "/" + encodeURIComponent(orderId) : "")
  const response = await fetch(route, {
    ...(orderId ? { headers: { Authorization: "Bearer " + attempt.key } } : {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key },
      body: JSON.stringify(attempt.body),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  })
  const data = await response.json()
  if (!response.ok) throw new OrderRequestError(data.error || "门店暂时无法处理订单", [400, 409, 422].includes(response.status))
  const order = data.order
  if (!order?.id || (orderId && order.id !== orderId) || order.storeId !== attempt.body.storeId ||
      !Array.isArray(order.items) || !Number.isFinite(order.total)) throw new Error("门店回执尚未确认")
  return order
}
