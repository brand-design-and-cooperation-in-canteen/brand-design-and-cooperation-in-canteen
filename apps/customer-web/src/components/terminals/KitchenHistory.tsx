import { useEffect, useState } from "react"
import { requestOrder, saveAttempt, savedAttempts, type OrderAttempt } from "@/lib/customerOrders"

export function KitchenHistory({ owner }: { owner: string }) {
  const [history, setHistory] = useState<OrderAttempt[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    let busy = false
    async function refresh() {
      if (!active || busy || document.hidden) return
      busy = true
      try {
        const receipts = savedAttempts(owner).filter(entry => entry.order)
        setHistory(receipts)
        let failed = false
        for (const receipt of receipts) {
          if (!active) return
          if (receipt.order!.status === "已完成" || receipt.order!.status === "已取消") continue
          try {
            const order = await requestOrder(receipt)
            if (active && receipt.order!.status !== order.status) saveAttempt(owner, { ...receipt, order })
          } catch { failed = true }
        }
        if (active) {
          setHistory(savedAttempts(owner).filter(entry => entry.order))
          setError(failed ? "部分订单状态暂时无法更新，显示上次回执。" : "")
        }
      } catch { if (active) setError("本机订单记录暂时无法读取。") }
      finally { busy = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, 5000)
    document.addEventListener("visibilitychange", refresh)
    window.addEventListener("online", refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
      window.removeEventListener("online", refresh)
    }
  }, [owner])
  return (
    <section className="flex-1 min-h-0 overflow-y-auto p-4 md:p-8 space-y-3">
      <h2 className="font-serif text-lg font-bold">门店订单</h2>
      {error && <p role="status" className="text-sm text-[#B53226]">{error}</p>}
      {!error && !history.length && <p>暂无门店订单</p>}
      {history.map(({ order }) => order && <article key={order.id} className="max-w-xl bg-[#FCFBF8] border border-[#DFD3BD] rounded-lg p-4 space-y-2">
        <div className="flex justify-between"><b>{order.storeName}</b><strong className="text-[#B53226]">{order.status}</strong></div>
        <p className="text-sm">{order.diningType} · {order.tableOrCode} · {order.createdAt}</p>
        <p className="text-sm">单号 {order.id}</p>
        {order.items.map((item, index) => <p className="text-sm" key={index}>{item.name} × {item.qty} · {item.spec}</p>)}
        <p>订单金额 ¥{order.total}</p>
      </article>)}
    </section>
  )
}
