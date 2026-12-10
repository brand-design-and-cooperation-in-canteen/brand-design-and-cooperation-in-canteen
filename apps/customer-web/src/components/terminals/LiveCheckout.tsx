import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { type CartEntry } from "@/context/StoreContext"
import { createAttempt, OrderRequestError, receiptPrefix, requestOrder, saveAttempt, savedAttempts, type KitchenOrder, type OrderAttempt } from "@/lib/customerOrders"

import { useCms } from "@/context/CmsContext"

export interface CheckoutDraft {
  storeId: string
  entries: CartEntry[]
  diningType: KitchenOrder["diningType"]
}

interface Props {
  owner: string
  guestName: string
  draft: CheckoutDraft | null
  onClose: () => void
  onConfirmed: (attempt: OrderAttempt) => void
  onRejected: (attempt: OrderAttempt) => void
  onHistory: () => void
}

function loadPending(owner: string) {
  try { return savedAttempts(owner).find(attempt => !attempt.order) || null }
  catch { return null }
}

export function LiveCheckout({ owner, guestName, draft, onClose, onConfirmed, onRejected, onHistory }: Props) {
  const { config } = useCms()
  const [pending, setPending] = useState(() => loadPending(owner))
  const [receipt, setReceipt] = useState<KitchenOrder | null>(null)
  const [label, setLabel] = useState("")
  const [message, setMessage] = useState("")
  const [sending, setSending] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const lock = useRef(false)
  const selectedStore = draft?.storeId
  const selectedType = draft?.diningType

  useEffect(() => {
    const query = new URLSearchParams(location.search)
    setLabel(selectedType === "堂食" && selectedStore === query.get("storeId") ? (query.get("table") || "").slice(0, 40) : "")
    if (selectedStore) setMessage("")
  }, [selectedStore, selectedType])

  async function send() {
    if (lock.current) return
    lock.current = true
    setSending(true)
    setMessage("")
    let attempt: OrderAttempt | undefined
    try {
      // Persist the operation before contacting the kitchen, even when storage is full.
      const attempts = savedAttempts(owner)
      const entryIds = new Set(draft?.entries.map(entry => entry.uid))
      const existing = pending
        ? attempts.find(record => record.key === pending.key)
        : attempts.find(record => record.entries.some(entry => entryIds.has(entry.uid)))
      if (existing?.order) {
        setReceipt(existing.order)
        setPending(null)
        onConfirmed(existing)
        onClose()
        return
      }
      attempt = existing || pending || undefined
      if (!pending && attempt) {
        setPending(attempt)
        setMessage("这份托盘已有待核对的呈单，请确认后重试。")
        return
      }
      if (!attempt) {
        if (!draft || !label.trim()) return
        if (draft.entries.some(entry => !entry.dishId)) throw new Error("请重新选择菜品")
        attempt = createAttempt(draft.entries, draft.diningType, label.trim(), guestName)
        saveAttempt(owner, attempt)
      }
      setPending(attempt)
      const order = await requestOrder(attempt)
      saveAttempt(owner, { ...attempt, order })
      setPending(null)
      setReceipt(order)
      onConfirmed(attempt)
      onClose()
    } catch (error) {
      if (error instanceof OrderRequestError && error.rejected && attempt) {
        localStorage.removeItem(receiptPrefix(owner) + attempt.key)
        setPending(null)
        onRejected(attempt)
        setMessage(error.message + "。托盘已保留，请返回菜单核对。")
      } else {
        setMessage(attempt ? "门店回执尚未确认，请重试本单。" : "订单记录无法保存，请检查浏览器存储后重试。")
      }
    } finally {
      lock.current = false
      setSending(false)
    }
  }

  if (!draft && !pending && !receipt && !message) return null
  if (pending && !draft && minimized && !receipt) {
    return <button className="text-sm px-3 py-2 text-[#B53226] bg-[#FAF6EE]" onClick={() => setMinimized(false)}>核对待确认的门店订单</button>
  }
  const store = config.stores.find(store => store.id === (pending?.body.storeId || draft?.storeId))
  const dining = pending?.body.diningType || draft?.diningType
  const entries = pending?.entries || draft?.entries || []
  const total = entries.reduce((sum, item) => sum + item.price, 0)
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/50 p-4">
      <section role="dialog" aria-modal="true" aria-label={receipt ? "门店回执" : "确认门店订单"}
        className="w-full max-w-sm rounded-lg border border-[#DFD3BD] bg-[#FAF6EE] p-5 shadow-xl space-y-3 text-sm max-h-[90dvh] overflow-auto">
        {receipt ? <>
          <h2 className="font-serif text-lg font-bold">已呈单后厨</h2>
          <p>{receipt.storeName} · {receipt.diningType} · {receipt.tableOrCode}</p>
          <p>单号 {receipt.id} · {receipt.status}</p>
          {receipt.items.map((item, i) => <p key={i}>{item.name} × {item.qty} · {item.spec}</p>)}
          <p>到店应付 ¥{receipt.total}</p>
          <div className="flex gap-2"><Button onClick={() => setReceipt(null)}>继续点菜</Button>
            <Button onClick={() => { setReceipt(null); onHistory() }}>查看订单</Button></div>
        </> : <>
          <h2 className="font-serif text-lg font-bold">{pending ? "核对上次呈单" : "确认门店订单"}</h2>
          {dining && <p>{store?.name} · {dining}</p>}
          {entries.map(entry => <p key={entry.uid}>{entry.name} · {entry.spec} · ¥{entry.price}</p>)}
          {entries.length > 0 && <p>到店应付 ¥{total}，按门店菜单原价结算。</p>}
          <p>本次呈单不扣余额和礼券，不累计本机演示积分。</p>
          {pending ? <p>{pending.body.diningType === "堂食" ? "桌号" : "取餐标识"} · {pending.body.tableOrCode}</p>
            : draft && <label className="block">{dining === "堂食" ? "桌号" : "取餐标识"}
              <input className="mt-1 block w-full border rounded p-2 bg-white" value={label}
                placeholder={dining === "堂食" ? "请输入桌牌上的桌号" : "输入到店取餐时使用的称呼或编号"}
                onChange={event => setLabel(event.target.value)} maxLength={40} />
            </label>}
          {message && <p role="alert" className="text-[#B53226]">{message}</p>}
          <div className="flex gap-2">
            {pending && <Button disabled={sending} variant="outline" onClick={() => { setMinimized(true); onClose() }}>稍后核对</Button>}
            {!pending && <Button disabled={sending} variant="outline" onClick={() => { setMessage(""); onClose() }}>返回菜单</Button>}
            {(draft || pending) && <Button disabled={sending || (!pending && !label.trim())} onClick={send}>
              {sending ? "正在呈单" : pending ? "重试本单" : "确认提交"}
            </Button>}
          </div>
        </>}
      </section>
    </div>
  )
}
