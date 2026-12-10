import { useState } from "react"
import { Building2, Check, Copy, FileText, Headphones, Phone, Send, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { STORES, useStore } from "@/context/StoreContext"
import { cn } from "@/lib/utils"

export type ServiceSheetType =
  | "cooperation"
  | "agreement"
  | "phone"
  | "concierge"
  | "vip-rules"
  | "banquet"
  | "profile-edit"
  | "souvenir"

interface ServiceHalfSheetProps {
  type: ServiceSheetType
  onClose: () => void
}

const SHEET_META: Record<ServiceSheetType, { title: string; en: string; icon: typeof Building2 }> = {
  cooperation: { title: "品牌合作", en: "BRAND COOPERATION", icon: Building2 },
  agreement: { title: "相关协议", en: "TERMS & PRIVACY", icon: FileText },
  phone: { title: "电话客服", en: "STORE HOTLINE", icon: Phone },
  concierge: { title: "在线侍者", en: "ONLINE CONCIERGE", icon: Headphones },
  "vip-rules": { title: "盐引会员权益", en: "SALT-PASS BENEFITS", icon: Sparkles },
  banquet: { title: "宴席包厢预约", en: "BANQUET RESERVATION", icon: Sparkles },
  "profile-edit": { title: "完善食客资料", en: "MEMBER PROFILE", icon: Sparkles },
  souvenir: { title: "盐引伴手礼", en: "ZIGONG SOUVENIRS", icon: Sparkles },
}

export function ServiceHalfSheet({ type, onClose }: ServiceHalfSheetProps) {
  const { currentStore, member, memberTier, updateMemberProfile, redeemReward, showNotice } = useStore()
  const [agreeTab, setAgreeTab] = useState<"service" | "vip" | "privacy">("service")
  const [coopName, setCoopName] = useState("")
  const [coopPhone, setCoopPhone] = useState("")
  const [editName, setEditName] = useState(member.name)
  const [editPhone, setEditPhone] = useState(member.phone)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [chatInput, setChatInput] = useState("")
  const [messages, setMessages] = useState<{ from: "staff" | "user"; text: string }[]>([
    { from: "staff", text: `您好，这里是「${currentStore.name}」专属在线侍者，请问有什么可以为您效劳？` },
  ])

  const meta = SHEET_META[type]
  const Icon = meta.icon

  const sendChat = (text: string) => {
    const clean = text.trim()
    if (!clean) return
    setMessages((prev) => [
      ...prev,
      { from: "user", text: clean },
      { from: "staff", text: `已收到您的需求「${clean}」，已安排当班侍者前往 ${currentStore.tableLabel}，请稍候。` },
    ])
    setChatInput("")
  }

  return (
    /* Full-screen wrapper: upper half frosted glass on mobile; centered frosted modal on desktop */
    <div
      className="yb-backdrop-enter absolute inset-0 z-40 flex flex-col justify-end md:justify-center md:items-center md:p-6 bg-[#1A1715]/30 backdrop-blur-md"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* Dedicated Half-Screen Page on mobile, centered modal on desktop */}
      <div className="yb-sheet-enter h-[54%] md:h-auto md:max-h-[76vh] w-full md:max-w-lg rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#FAF6EE] text-[#1A1715] border-t md:border border-[#DFD3BD] shadow-2xl flex flex-col relative overflow-hidden">
        <img
          src="/assets/patterns/keyfret-crest.png"
          alt=""
          className="pointer-events-none select-none absolute right-10 -top-2 w-28 opacity-15"
        />

        {/* Drag Handle + Header */}
        <div className="shrink-0 pt-2.5 pb-3 px-5 border-b border-[#E6DEC9] relative z-10">
          <div className="w-10 h-1 rounded-full bg-[#D8CCB8] mx-auto mb-2.5" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <div className="w-8 h-8 rounded-t-[5px] rounded-b-none bg-[#EFE8D8] text-[#B53226] flex items-center justify-center">
                <Icon className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif text-base font-bold leading-tight">{meta.title}</h3>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭半屏页"
              className="w-7 h-7 rounded-full bg-[#EAE2D3] hover:bg-[#DFD3BD] flex items-center justify-center text-[#5C5145] transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Dedicated Half-Screen Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-2 relative z-10 text-xs">
          {type === "cooperation" && (
            <>
              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { t: "城市联营", d: "区域品牌共建" },
                  { t: "宴席团餐", d: "政企定制专席" },
                  { t: "礼盒集采", d: "冷吃/千层糕" },
                ].map((m) => (
                  <div key={m.t} className="p-2.5 rounded-t-[5px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB]">
                    <div className="font-serif font-bold text-[#1A1715]">{m.t}</div>
                    <div className="text-[10px] text-[#8E8173] mt-0.5">{m.d}</div>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <input
                  value={coopName}
                  onChange={(e) => setCoopName(e.target.value)}
                  placeholder="您的称呼（如：张先生）"
                  className="w-full h-9 px-3 rounded-t-[5px] rounded-b-none bg-white border border-[#DFD3BD] text-xs focus:outline-none focus:border-[#B53226]"
                />
                <input
                  value={coopPhone}
                  onChange={(e) => setCoopPhone(e.target.value)}
                  placeholder="联系电话 / 微信号"
                  className="w-full h-9 px-3 rounded-t-[5px] rounded-b-none bg-white border border-[#DFD3BD] text-xs focus:outline-none focus:border-[#B53226]"
                />
              </div>
              <Button
                className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                onClick={() => {
                  showNotice("已收到您的合作意向，何世榴品牌招商顾问将在 24 小时内联系您")
                  onClose()
                }}
              >
                提交合作意向
              </Button>
            </>
          )}

          {type === "agreement" && (
            <>
              <div className="flex gap-1.5">
                {[
                  { k: "service", l: "用户协议" },
                  { k: "vip", l: "盐引章程" },
                  { k: "privacy", l: "隐私政策" },
                ].map((t) => (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => setAgreeTab(t.k as "service" | "vip" | "privacy")}
                    className={cn(
                      "px-3 py-1 rounded-full text-[11px] font-serif transition",
                      agreeTab === t.k ? "bg-[#1A1715] text-[#FAF6EE] font-bold" : "bg-[#EFE8D8] text-[#6E6050]"
                    )}
                  >
                    {t.l}
                  </button>
                ))}
              </div>
              <div className="p-3.5 rounded-t-[5px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] space-y-2 text-[11px] text-[#5C5145] leading-relaxed">
                {agreeTab === "service" && (
                  <>
                    <div className="font-serif font-bold text-[#1A1715]">何世榴顾客端用户服务协议（2026版）</div>
                    <p>1. 本程序由自贡何世榴餐饮管理有限公司提供，适用于旗下「自贡宴」「拾六井」「何世榴·院子」等直营门店堂食点单与自提服务。</p>
                    <p>2. 现杀急炒类菜品呈单后厨即刻下锅，如需退改菜品请及时呼叫当班侍者协助处理。</p>
                  </>
                )}
                {agreeTab === "vip" && (
                  <>
                    <div className="font-serif font-bold text-[#1A1715]">盐引黑金会员章程</div>
                    <p>1. 堂食每消费 1 元累计 1 盐晶积分，积分可在旗下 5 家门店通用兑换伴手礼、满减券及抽签礼遇。</p>
                    <p>2. 黑金席籍享有自贡宴包厢优先留位与免服务费权益。</p>
                  </>
                )}
                {agreeTab === "privacy" && (
                  <>
                    <div className="font-serif font-bold text-[#1A1715]">隐私与数据保护说明</div>
                    <p>1. 我们仅在点单、积分累计及门店预约必要范围内收集您的手机号与口味偏好。</p>
                    <p>2. 您可随时在「完善资料」或联系客服申请查询、更正或注销个人会员信息。</p>
                  </>
                )}
              </div>
            </>
          )}

          {type === "phone" && (
            <div className="space-y-1.5">
              {STORES.map((st, idx) => {
                const phone = st.city === "自贡" ? `0813-8809-20${idx + 1}6` : `028-8276-60${idx + 1}8`
                return (
                  <div
                    key={st.id}
                    className="p-3 rounded-t-[5px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-serif font-bold text-xs truncate">{st.name}</div>
                      <div className="text-[10px] font-mono tabular-nums text-[#8E6D3B] mt-0.5">
                        {phone} · 10:30–22:00
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(phone).catch(() => {})
                        setCopiedId(st.id)
                        showNotice(`已复制「${st.shortName}」专线：${phone}`)
                      }}
                      className="shrink-0 px-2.5 py-1 rounded-full bg-[#EFE8D8] hover:bg-[#B53226] hover:text-white text-[#5C5145] text-[10px] inline-flex items-center gap-1 transition"
                    >
                      {copiedId === st.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedId === st.id ? "已复制" : "拨打/复制"}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {type === "concierge" && (
            <div className="flex flex-col h-full justify-between gap-3">
              <div className="space-y-2">
                {messages.map((m, i) => (
                  <div key={i} className={cn("flex", m.from === "user" ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[82%] px-3 py-2 rounded-t-[6px] rounded-b-none text-[11px] leading-relaxed",
                        m.from === "user"
                          ? "bg-[#B53226] text-[#FAF7F2] rounded-br-xs"
                          : "bg-[#FCFBF8] border border-[#E5DCCB] text-[#1A1715] rounded-bl-xs"
                      )}
                    >
                      {m.text}
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {["续桂花乌龙茶", "加老坛泡菜", "更换骨碟", "呼叫买单"].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendChat(q)}
                      className="px-2.5 py-1 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-[10px] text-[#5C5145] transition"
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendChat(chatInput)}
                    placeholder="输入您的桌边需求..."
                    className="flex-1 h-9 px-3 rounded-full bg-white border border-[#DFD3BD] text-xs focus:outline-none focus:border-[#B53226]"
                  />
                  <Button
                    size="sm"
                    className="h-9 px-3.5 rounded-full bg-[#1A1715] text-[#E2C285]"
                    onClick={() => sendChat(chatInput)}
                  >
                    <Send className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          )}

          {type === "souvenir" && (
            <div className="space-y-2.5">
              <div className="p-3 rounded-t-[5px] bg-[#FAF3E4] border border-[#DFD3BD] flex items-center justify-between gap-2 text-[11px]">
                <span className="font-serif text-[#4C3F31]">
                  {memberTier.name} {memberTier.code} 尊享：堂食满 ¥388 赠伴手礼或 88 折加购
                </span>
                <span className="font-mono text-[#B53226] font-bold shrink-0">{member.points} 盐晶</span>
              </div>
              {[
                {
                  id: "p2",
                  name: "自贡冷吃兔非遗礼盒",
                  desc: "现炒冷吃鲜兔 · 真空锁鲜 320g · 送礼佳选",
                  price: "¥98",
                  points: 1200,
                  photo: "/assets/dishes/hsl-08.jpg",
                },
                {
                  id: "p1",
                  name: "古法黑芝麻莲子千层糕礼盒",
                  desc: "手工九层蒸制 · 低糖绵密 · 当日现做",
                  price: "¥58",
                  points: 480,
                  photo: "/assets/dishes/hsl-40.jpg",
                },
                {
                  id: "",
                  name: "盐商私房鲜椒蘸水礼盒",
                  desc: "自贡二荆条与子姜秘制 · 2 瓶装",
                  price: "¥68",
                  points: 0,
                  photo: "/assets/dishes/hsl-06.jpg",
                },
              ].map((gift) => (
                <div
                  key={gift.name}
                  className="p-3 rounded-t-[5px] bg-[#FCFBF8] border border-[#E5DCCB] flex items-center gap-3"
                >
                  <img
                    src={gift.photo}
                    alt={gift.name}
                    className="w-16 h-16 rounded-t-[5px] object-cover border border-[#DFD3BD] shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="font-serif font-bold text-xs text-[#1A1715] truncate">{gift.name}</div>
                    <div className="text-[10px] text-[#786D61] truncate">{gift.desc}</div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="font-mono text-xs font-bold text-[#B53226]">
                        {gift.price}
                        {gift.points > 0 && (
                          <span className="text-[10px] text-[#8E6D3B] font-normal ml-1.5">或 {gift.points} 盐晶</span>
                        )}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {gift.id && (
                          <button
                            type="button"
                            onClick={() => {
                              if (redeemReward(gift.id)) onClose()
                            }}
                            className="px-2.5 py-1 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-[10px] font-serif text-[#4C3F31] transition"
                          >
                            积分兑
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            showNotice(`已为您在「${currentStore.shortName}」预留「${gift.name}」，离店时向前台领取`)
                            onClose()
                          }}
                          className="px-2.5 py-1 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-white text-[10px] font-serif font-bold"
                        >
                          到店预留
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {type === "profile-edit" && (
            <div className="p-4 rounded-t-[5px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] space-y-3 text-xs text-[#5C5145]">
              <div className="flex items-center justify-between">
                <div className="font-serif font-bold text-sm text-[#1A1715]">编辑食客资料</div>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FAF3E4] text-[#B53226] font-bold">
                  {member.profileCompleted ? "已领取 100 盐晶" : "首次保存赠 100 盐晶"}
                </span>
              </div>
              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E6050]">尊称 / 姓名</span>
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="请输入您的称呼"
                    className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs focus:outline-none focus:border-[#B53226]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E6050]">绑定手机号</span>
                  <input
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="请输入手机号"
                    className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                  />
                </label>
              </div>
              <Button
                size="sm"
                className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                onClick={() => {
                  updateMemberProfile({ name: editName, phone: editPhone })
                  onClose()
                }}
              >
                保存资料{!member.profileCompleted ? "并领取 100 盐晶" : ""}
              </Button>
            </div>
          )}

          {(type === "vip-rules" || type === "banquet") && (
            <div className="p-4 rounded-t-[5px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] space-y-1.5 text-[11px] text-[#5C5145] leading-relaxed">
              <div className="font-serif font-bold text-sm text-[#1A1715]">{meta.title}</div>
              <p>当前归属门店：{currentStore.name}（{currentStore.tableLabel}）</p>
              <p>尊享盐引黑金席籍礼遇：旗下 5 家门店通用积分、自贡宴包厢免服务费、生辰赠古法长寿面与伴手礼。</p>
              <Button
                size="sm"
                className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif"
                onClick={() => {
                  showNotice(`已确认「${meta.title}」服务请求`)
                  onClose()
                }}
              >
                确认并关闭
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
