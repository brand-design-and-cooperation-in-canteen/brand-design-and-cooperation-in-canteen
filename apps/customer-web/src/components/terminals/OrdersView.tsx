import { Button } from "@/components/ui/button"
import { useStore } from "@/context/StoreContext"
import { cn } from "@/lib/utils"

export function OrdersView() {
  const { orderHistory, member, callService, reviewOrder, showNotice } = useStore()

  return (
    <div className="yb-view-enter flex-1 min-h-0 flex flex-col bg-[#F7F3EB]">
      {/* Centered Header with Symmetrical Cloud Arch Motifs */}
      <div className="shrink-0 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 text-center border-b border-[#E5DCCB] bg-[#FAF6EE] relative overflow-hidden">
        <img
          src="/assets/cloud-arch-left.webp"
          alt=""
          className="pointer-events-none select-none absolute -left-4 -top-2 w-28 md:w-36 opacity-[0.16] mix-blend-multiply"
         decoding="async"  loading="lazy" />
        <img
          src="/assets/cloud-arch-right.webp"
          alt=""
          className="pointer-events-none select-none absolute -right-4 -top-2 w-28 md:w-36 opacity-[0.16] mix-blend-multiply"
         decoding="async"  loading="lazy" />
        <h2 className="font-serif text-base font-bold tracking-[0.2em] text-[#1A1715] relative z-10">订单列表</h2>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2.5 opacity-30 pointer-events-none" />
      </div>

      {/* Order Cards List (1 col on mobile, 2 cols tablet, 3 cols wide desktop) */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 md:p-8 pb-8">
        <div className="max-w-[1440px] mx-auto grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 md:gap-4">
          {orderHistory.map((ord) => (
          <div
            key={ord.id}
            className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-3.5 space-y-2 shadow-xs relative overflow-hidden"
          >
            <img
              src="/assets/patterns/fangsheng-line.webp"
              alt=""
              className="pointer-events-none select-none absolute -right-4 -bottom-4 w-24 opacity-[0.09]"
             decoding="async"  loading="lazy" />
            {/* Top Row: Tag + Store Name + Status */}
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-serif font-bold border border-[#2E7D5B]/50 text-[#2E7D5B] bg-[#E7F3EC]">
                    {ord.diningType}
                  </span>
                  <span className="font-serif font-bold text-sm text-[#1A1715] truncate">
                    {ord.storeName}
                  </span>
                </div>
                <span
                  className={cn(
                    "text-xs shrink-0 font-medium",
                    ord.status === "已完成" ? "text-[#786D61]" : "text-[#B53226]"
                  )}
                >
                  {ord.status}
                </span>
              </div>
              <div className="text-[10px] font-mono tabular-nums text-[#9A8E80]">{ord.createdAt}</div>
            </div>

            {/* Middle Row: Dish Thumbnails + Price & Count */}
            <div className="flex items-center justify-between gap-3 py-1">
              <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
                {ord.items.slice(0, 3).map((it, idx) => (
                  <div key={`${ord.id}-${idx}`} className="flex flex-col items-center gap-1 w-14 shrink-0">
                    <img
                      src={it.photo}
                      alt={it.name}
                      className="w-13 h-13 rounded-t-[5px] rounded-b-none object-cover border border-[#E2D6C1]"
                     decoding="async"  loading="lazy" />
                    <span className="text-[10px] text-[#5C5145] truncate w-full text-center font-serif">
                      {it.name}
                    </span>
                  </div>
                ))}
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono tabular-nums font-bold text-sm text-[#1A1715]">¥{ord.total}</div>
                {ord.savedAmount && ord.savedAmount > 0 ? (
                  <div className="text-[9px] text-[#B53226] font-mono">已省 ¥{ord.savedAmount}</div>
                ) : null}
                <div className="text-[10px] text-[#8E8173]">共 {ord.items.length} 件</div>
              </div>
            </div>

            {/* Bottom Row: Action Pill Buttons (Matches Ref Screenshot 4) */}
            <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#F2ECE0]">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-3.5 rounded-full text-[11px] border-[#D8CCB8] text-[#5C5145] hover:bg-[#EFE8D8]"
                onClick={callService}
              >
                联系门店
              </Button>
              <div className="relative">
                {!member.reviewedOrderIds.includes(ord.id) && (
                  <span className="absolute -top-2 right-1 px-1.5 py-0 rounded-full bg-[#B53226] text-[8px] text-white font-medium shadow-xs">
                    送礼券
                  </span>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={member.reviewedOrderIds.includes(ord.id)}
                  className="h-7 px-4 rounded-full text-[11px] border-[#B68B4C] text-[#1A1715] hover:bg-[#EFE8D8] disabled:opacity-55"
                  onClick={() => reviewOrder(ord.id, ord.storeName)}
                >
                  {member.reviewedOrderIds.includes(ord.id) ? "已评价" : "去评价"}
                </Button>
              </div>
            </div>
          </div>
        ))}
        </div>

        {/* Footer "查看更多" + Subtle Wave-Cliff Line Art */}
        <div className="max-w-[1440px] mx-auto pt-4 pb-4 text-center relative">
          <button
            type="button"
            onClick={() => showNotice("已展示全部历史宴席订单")}
            className="text-xs text-[#8E8173] underline underline-offset-4 hover:text-[#B53226] transition"
          >
            查看更多
          </button>
          <img
            src="/assets/patterns/wave-cliff-line.webp"
            alt=""
            className="pointer-events-none select-none mx-auto mt-3 w-32 opacity-20"
           decoding="async"  loading="lazy" />
        </div>
      </div>
    </div>
  )
}
