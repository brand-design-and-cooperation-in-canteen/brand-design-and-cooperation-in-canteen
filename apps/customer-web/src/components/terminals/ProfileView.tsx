import {
  ArrowLeftRight,
  Building2,
  ChevronRight,
  Crown,
  FileText,
  Gift,
  Headphones,
  KeyRound,
  LogIn,
  LogOut,
  Phone,
  Sparkles,
  Store,
  Ticket,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { maskPhone, useStore } from "@/context/StoreContext"
import { useCms } from "@/context/CmsContext"
import { type ServiceSheetType } from "@/components/terminals/ServiceHalfSheet"
import { type MemberCenterTab } from "@/components/terminals/MemberCenterView"
import { type AccountModalTab } from "@/components/terminals/AccountModal"

interface ProfileViewProps {
  onOpenStoreSheet: () => void
  onOpenServiceSheet: (type: ServiceSheetType) => void
  onOpenMemberCenter: (tab?: MemberCenterTab, planId?: string) => void
  onOpenAccountModal: (tab?: AccountModalTab) => void
}

export function ProfileView({
  onOpenStoreSheet,
  onOpenServiceSheet,
  onOpenMemberCenter,
  onOpenAccountModal,
}: ProfileViewProps) {
  const { currentStore, isLoggedIn, member, memberTier, availableCoupons, logoutAccount } = useStore()
  const { config } = useCms()

  const handleMemberNav = (tab?: MemberCenterTab, planId?: string) => {
    if (!isLoggedIn) {
      onOpenAccountModal("auth")
      return
    }
    onOpenMemberCenter(tab, planId)
  }

  const benefits = [
    { icon: Ticket, title: "升级礼券", sub: "消费升级好礼", badge: "", action: () => handleMemberNav("coupons") },
    { icon: Crown, title: "会员专享价", sub: "宴席低至88折", badge: "", action: () => handleMemberNav("plans") },
    { icon: Gift, title: "盐引伴手礼", sub: "礼盒预留/兑换", badge: "", action: () => onOpenServiceSheet("souvenir") },
    { icon: Sparkles, title: "最新活动", sub: "储值最高赠¥150", badge: "新", action: () => handleMemberNav("recharge") },
  ]

  const services = [
    { icon: Crown, title: "积分商城", pill: true, sub: "", action: () => handleMemberNav("points") },
    { icon: Store, title: "切换门店", pill: false, sub: "", action: onOpenStoreSheet },
    { icon: Sparkles, title: "宴席预约", pill: false, sub: "免服务费", action: () => onOpenServiceSheet("banquet") },
    {
      icon: KeyRound,
      title: "账户安全",
      pill: false,
      sub: isLoggedIn ? "改密/切换" : "登录/注册",
      action: () => onOpenAccountModal(isLoggedIn ? "security" : "auth"),
    },
    { icon: Building2, title: "品牌合作", pill: false, sub: "", action: () => onOpenServiceSheet("cooperation") },
    { icon: FileText, title: "相关协议", pill: false, sub: "", action: () => onOpenServiceSheet("agreement") },
    { icon: Phone, title: "电话客服", pill: false, sub: "", action: () => onOpenServiceSheet("phone") },
    { icon: Headphones, title: "在线侍者", pill: false, sub: "", action: () => onOpenServiceSheet("concierge") },
  ]

  return (
    <div className="yb-view-enter flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 md:px-6 lg:px-8 xl:px-10 pt-[calc(1rem+env(safe-area-inset-top))] md:py-5 lg:py-6 pb-8 bg-[#F7F3EB]">
      <div className="w-full max-w-[1440px] mx-auto md:min-h-full grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-5 items-stretch">
        {/* Left Column on Desktop: Account Identity Card + VIP Card + Promo + Quick Coupons */}
        <div className="md:col-span-5 lg:col-span-4 flex flex-col gap-2 md:gap-4">
          {/* Minimal Open User Header Row (No duplicate boxed card above Black-Gold VIP Card) */}
          <div className="flex items-center justify-between gap-2 pt-1 px-0.5">
            {isLoggedIn ? (
              <>
                <button
                  type="button"
                  onClick={() => onOpenAccountModal("profile")}
                  className="flex items-center gap-3 min-w-0 text-left group"
                >
                  <div className="w-12 h-12 rounded-full bg-[#1A1715] text-[#E2C285] border-2 border-[#B68B4C]/60 flex items-center justify-center font-serif text-xl font-bold shadow-sm shrink-0 overflow-hidden group-hover:scale-105 transition-transform">
                    {member.avatarUrl ? (
                      <img src={member.avatarUrl} alt={member.name} className="w-full h-full object-cover"  decoding="async"  loading="lazy" />
                    ) : (
                      member.avatarChar
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-serif text-base lg:text-lg font-bold text-[#1A1715] truncate group-hover:text-[#B53226] transition">
                        {member.name}
                      </span>
                      <span className="px-1.5 py-0 rounded-full bg-[#FAF3E4] border border-[#B68B4C]/40 text-[9px] text-[#8E6D3B] font-serif shrink-0">
                        {memberTier.name} {memberTier.code}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#8E8173] mt-0.5">
                      {maskPhone(member.phone)} · 编辑资料 ›
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenAccountModal("switch")}
                    title="切换账号"
                    className="px-2.5 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-[11px] font-serif text-[#4C3F31] inline-flex items-center gap-1 transition"
                  >
                    <ArrowLeftRight className="w-3 h-3 text-[#8E6D3B]" />
                    <span>切换</span>
                  </button>
                  <button
                    type="button"
                    onClick={logoutAccount}
                    title="退出登录"
                    className="w-7 h-7 rounded-full bg-[#EFE8D8] hover:bg-[#FEE2E2] text-[#786D61] hover:text-[#B53226] inline-flex items-center justify-center transition"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            ) : (
              <div className="w-full flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-full bg-[#EFE8D8] text-[#8E6D3B] border border-[#DFD3BD] flex items-center justify-center font-serif text-lg font-bold shrink-0">
                    客
                  </div>
                  <div className="min-w-0">
                    <div className="font-serif text-base font-bold text-[#1A1715]">访客模式</div>
                    <div className="text-[11px] text-[#8E8173]">登录同步盐引折扣、礼券与积分</div>
                  </div>
                </div>
                <Button
                  size="sm"
                  className="rounded-full px-4 bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold shrink-0"
                  onClick={() => onOpenAccountModal("auth")}
                >
                  <LogIn className="w-3.5 h-3.5 mr-1" />
                  登录 / 注册
                </Button>
              </div>
            )}
          </div>

          {/* Black-Gold Salt-Pass VIP Card (Clicks navigate to Member Center or Login) */}
          <div className="rounded-t-[6px] rounded-b-none p-4 md:p-5 bg-gradient-to-br from-[#231E1A] via-[#171412] to-[#2C2318] text-[#F5EFE4] border border-[#B68B4C]/50 shadow-xl relative overflow-hidden space-y-4">
            {config.memberUi.cardBgImage && (
              <img
                src={config.memberUi.cardBgImage}
                alt=""
                className="pointer-events-none select-none absolute right-0 top-0 h-full w-44 object-cover opacity-30 mix-blend-lighten [mask-image:linear-gradient(to_left,black_45%,transparent)]"
               decoding="async"  loading="lazy" />
            )}
            <img
              src="/assets/cloud-ribbon.webp"
              alt=""
              className="pointer-events-none select-none absolute left-0 top-10 w-44 opacity-15"
             decoding="async"  loading="lazy" />

            <button
              type="button"
              onClick={() => handleMemberNav("benefits")}
              className="w-full flex justify-between items-start relative z-10 text-left group"
            >
              <div>
                <div className="font-serif text-sm md:text-base font-bold text-[#E2C285] tracking-wider flex items-center gap-1">
                  <span>{isLoggedIn ? config.memberUi.cardTitle : "加入何世榴 · 盐引会员"}</span>
                  <ChevronRight className="w-3.5 h-3.5 opacity-80 group-hover:translate-x-0.5 transition-transform" />
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[#A89B8B] mt-0.5">
                  {isLoggedIn
                    ? `NO. ${member.cardNo} · ${
                        member.activePlan ? `${member.activePlan.name}生效中` : `${memberTier.discountLabel} · ${currentStore.shortName}`
                      }`
                    : "注册即赠 100 盐晶积分与 ¥20 新客礼券"}
                </div>
              </div>
            </button>

            {/* Desktop Growth Progress Bar */}
            <div className="hidden md:block space-y-1 relative z-10">
              <div className="flex items-center justify-between text-[10px] text-[#D4C6B4]">
                <span>
                  等级成长值 {member.growth.toLocaleString()}
                  {memberTier.nextThreshold ? ` / ${memberTier.nextThreshold.toLocaleString()}` : "（满级）"}
                </span>
                <span className="text-[#E2C285]">
                  {isLoggedIn ? (memberTier.nextName ? `升级 ${memberTier.nextName}` : "传世盐督 85 折") : "登录后累计"}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#B68B4C] to-[#E2C285] transition-all duration-500"
                  style={{ width: `${isLoggedIn ? memberTier.progressPct : 0}%` }}
                />
              </div>
            </div>

            {/* 3 Metrics Row Inside Card */}
            <div className="grid grid-cols-3 text-center relative z-10 pt-1">
              <button
                type="button"
                onClick={() => handleMemberNav("coupons")}
                className="space-y-0.5 hover:opacity-90 transition"
              >
                <div className="font-mono tabular-nums text-lg md:text-xl font-bold text-[#FAF6EE]">
                  {availableCoupons.length}
                </div>
                <div className="text-[10px] md:text-xs text-[#C9A86A]">礼券 ›</div>
              </button>
              <button
                type="button"
                onClick={() => handleMemberNav("recharge")}
                className="space-y-0.5 hover:opacity-90 transition"
              >
                <div className="font-mono tabular-nums text-lg md:text-xl font-bold text-[#FAF6EE]">
                  {Number.isInteger(member.balance) ? member.balance : member.balance.toFixed(1)}
                </div>
                <div className="text-[10px] md:text-xs text-[#C9A86A]">余额 ›</div>
              </button>
              <button
                type="button"
                onClick={() => handleMemberNav("points")}
                className="space-y-0.5 hover:opacity-90 transition"
              >
                <div className="font-mono tabular-nums text-lg md:text-xl font-bold text-[#E2C285]">
                  {member.points}
                </div>
                <div className="text-[10px] md:text-xs text-[#C9A86A]">积分 ›</div>
              </button>
            </div>
            <div className="wave-strip absolute bottom-0 left-0 right-0 h-2.5 opacity-35 pointer-events-none" />
          </div>

          {/* Horizontal Promo Banner */}
          <button
            type="button"
            onClick={() => handleMemberNav("points")}
            className="w-full rounded-t-[6px] rounded-b-none p-4 md:p-5 bg-gradient-to-r from-[#B53226] via-[#C84B31] to-[#D48A3B] text-[#FAF7F2] relative overflow-hidden flex items-center justify-between text-left shadow-sm hover:brightness-105 transition"
          >
            <img
              src="/assets/cloud-arch-right.webp"
              alt=""
              className="pointer-events-none select-none absolute right-14 -top-2 w-28 opacity-20"
             decoding="async"  loading="lazy" />
            <div className="relative z-10 space-y-1">
              <div className="font-serif text-base font-bold leading-snug">
                10积分抽古法千层糕
                <br />
                <span className="text-xs font-normal text-[#FDE8C8]">/ 定制盐帮伴手礼盒</span>
              </div>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#FAF6EE] text-[#B53226] text-[10px] font-bold">
                {isLoggedIn ? "进入会员中心" : "登录后参与"} <ChevronRight className="w-3 h-3" />
              </span>
            </div>
            <img
              src="/assets/dishes/hsl-40.webp"
              alt="古法黑芝麻莲子千层糕"
              className="w-16 h-16 rounded-t-[5px] rounded-b-none object-cover border-2 border-[#FAF6EE]/60 shadow-md relative z-10"
             decoding="async"  loading="lazy" />
          </button>

          {/* Desktop-Only Quick Coupons Wallet */}
          <div className="hidden md:flex flex-1 flex-col justify-between rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-5 space-y-3 relative overflow-hidden">
            <img
              src="/assets/cloud-ribbon.webp"
              alt=""
              className="pointer-events-none select-none absolute -right-6 -top-2 w-36 opacity-[0.16] mix-blend-multiply"
             decoding="async"  loading="lazy" />
            <div className="flex items-center justify-between relative z-10">
              <div className="font-serif text-sm font-bold text-[#1A1715]">我的待用礼券（{availableCoupons.length}）</div>
              <button
                type="button"
                onClick={() => handleMemberNav("coupons")}
                className="text-xs text-[#B53226] hover:underline font-serif inline-flex items-center"
              >
                全部礼券 <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-2 flex-1 flex flex-col justify-center relative z-10">
              {availableCoupons.length === 0 ? (
                <div className="text-center text-xs text-[#8E8173] py-6">
                  {isLoggedIn ? "暂无待用礼券，前往会员中心领取" : "登录账号后查看可用礼券"}
                </div>
              ) : (
                availableCoupons.slice(0, 3).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleMemberNav("coupons")}
                    className="w-full p-2.5 rounded-t-[5px] rounded-b-none bg-[#F7F3EB] border border-[#E6DEC9] hover:border-[#B53226]/50 transition flex items-center justify-between gap-3 text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-12 py-1 rounded-t-[4px] bg-[#B53226] text-white text-center font-mono text-xs font-bold shrink-0">
                        {c.amountLabel}
                      </span>
                      <div className="min-w-0">
                        <div className="font-serif text-xs font-bold text-[#1A1715] truncate">{c.title}</div>
                        <div className="text-[10px] text-[#8E8173] font-mono">{c.expire}</div>
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#8E8173] shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right Column on Desktop: Salt-Pass Plans + Benefits + Services */}
        <div className="md:col-span-7 lg:col-span-8 flex flex-col gap-2 md:gap-4">
          {/* 盐引雅卡套餐 */}
          <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-3.5 md:p-5 space-y-1.5 md:space-y-3 relative overflow-hidden">
            <img
              src="/assets/patterns/keyfret-crest.webp"
              alt=""
              className="pointer-events-none select-none absolute right-6 -top-2 w-28 opacity-[0.12]"
             decoding="async"  loading="lazy" />
            <div className="flex items-center justify-between relative z-10">
              <div className="font-serif text-sm md:text-base font-bold text-[#1A1715]">
                盐引雅卡 · 最高年省 1,460 元
              </div>
              <button
                type="button"
                onClick={() => handleMemberNav("plans")}
                className="text-[10px] md:text-xs text-[#B53226] font-serif inline-flex items-center hover:underline"
              >
                前往会员中心开通 <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 md:gap-4 relative z-10">
              {[
                { id: "year", name: "年卡", price: "198", badge: "赠50元无门槛券", hot: true },
                { id: "quarter", name: "季卡", price: "68", badge: "加赠10元礼券", hot: false },
                { id: "month", name: "月卡", price: "29.9", badge: "限时尝鲜价", hot: false },
              ].map((plan) => (
                <button
                  key={plan.name}
                  type="button"
                  onClick={() => handleMemberNav("plans", plan.id)}
                  className={`p-2.5 md:p-3.5 lg:p-5 rounded-t-[5px] rounded-b-none border text-center transition flex flex-col items-center justify-between gap-1 md:gap-2 ${
                    plan.hot
                      ? "bg-[#FAF3E4] border-[#B53226]/60 shadow-xs hover:border-[#B53226]"
                      : "bg-[#F7F2E6] border-[#DFD3BD] hover:border-[#B68B4C]"
                  }`}
                >
                  <span className="text-[11px] md:text-xs lg:text-sm font-serif font-bold text-[#8E6D3B]">{plan.name}</span>
                  <div className={`font-mono tabular-nums text-base md:text-xl lg:text-2xl font-bold leading-none ${plan.hot ? "text-[#B53226]" : "text-[#1A1715]"}`}>
                    <span className="text-[10px] md:text-xs">¥</span>
                    {plan.price}
                  </div>
                  <span
                    className={`text-[8px] md:text-[9px] lg:text-[11px] px-1.5 lg:px-2.5 py-0.5 rounded-full leading-tight whitespace-nowrap ${
                      plan.hot ? "bg-[#B53226] text-white" : "bg-[#E8DEC9] text-[#6B5840]"
                    }`}
                  >
                    {plan.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* 会员尊享权益 */}
          <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-3.5 md:p-5 space-y-2 md:space-y-3 relative overflow-hidden">
            <img
              src="/assets/patterns/pomegranate-line.webp"
              alt=""
              className="pointer-events-none select-none absolute -right-4 -bottom-4 w-28 opacity-[0.12]"
             decoding="async"  loading="lazy" />
            <div className="flex items-center justify-between relative z-10">
              <div className="font-serif text-sm md:text-base font-bold text-[#1A1715]">会员尊享权益</div>
              <button
                type="button"
                onClick={() => handleMemberNav("benefits")}
                className="hidden md:inline-flex items-center text-xs text-[#8E6D3B] hover:text-[#B53226] font-serif"
              >
                查看全部权益 <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5 md:gap-4 text-center relative z-10">
              {benefits.map((b) => {
                const Icon = b.icon
                return (
                  <button
                    key={b.title}
                    type="button"
                    onClick={b.action}
                    className="flex flex-col items-center gap-1 md:gap-1.5 relative py-1 md:py-3 rounded-t-[5px] rounded-b-none md:bg-[#F7F3EB]/60 md:border md:border-[#EFE8D8] hover:bg-[#F7F3EB] hover:border-[#B68B4C]/60 transition"
                  >
                    {b.badge && (
                      <span className="absolute -top-0.5 right-1 md:top-1.5 md:right-2 px-1.5 rounded-full bg-[#B53226] text-[8px] md:text-[9px] text-white font-bold">
                        {b.badge}
                      </span>
                    )}
                    <div className="w-9 h-9 md:w-11 md:h-11 rounded-t-[5px] rounded-b-none bg-[#EFE8D8] text-[#8E6D3B] flex items-center justify-center">
                      <Icon className="w-4 h-4 md:w-5 md:h-5" />
                    </div>
                    <div className="text-[11px] md:text-sm font-serif font-bold text-[#1A1715] leading-tight">{b.title}</div>
                    <div className="text-[9px] md:text-xs text-[#8E8173] leading-tight">{b.sub}</div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 我的服务 */}
          <div className="md:flex-1 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-3.5 md:p-5 flex flex-col justify-between gap-2 md:gap-4 relative overflow-hidden">
            <img
              src="/assets/patterns/fangsheng-line.webp"
              alt=""
              className="pointer-events-none select-none absolute -right-4 -bottom-4 w-28 md:w-40 opacity-15"
             decoding="async"  loading="lazy" />
            <div className="font-serif text-sm md:text-base font-bold text-[#1A1715] relative z-10">我的服务</div>
            <div className="grid grid-cols-4 gap-y-3.5 md:gap-y-5 gap-x-1 md:gap-x-4 text-center relative z-10 my-auto">
              {services.map((s) => {
                const Icon = s.icon
                return (
                  <button
                    key={s.title}
                    type="button"
                    onClick={s.action}
                    className="flex flex-col items-center gap-1 md:gap-1.5 group py-1 md:py-2.5 rounded-t-[5px] hover:bg-[#F7F3EB]/80 transition"
                  >
                    <div className="w-8 h-8 md:w-10 md:h-10 rounded-full bg-[#F7F3EB] group-hover:bg-[#EFE8D8] text-[#6E6050] group-hover:text-[#B53226] flex items-center justify-center transition">
                      <Icon className="w-4 h-4 md:w-5 md:h-5" />
                    </div>
                    {s.pill ? (
                      <span className="px-2 md:px-2.5 py-0.5 rounded-full bg-[#B53226] text-white text-[10px] md:text-xs font-medium">
                        {s.title}
                      </span>
                    ) : (
                      <span className="text-[11px] md:text-sm font-serif text-[#1A1715]">{s.title}</span>
                    )}
                    {s.sub && <span className="text-[9px] md:text-[11px] text-[#8E6D3B] leading-none">{s.sub}</span>}
                  </button>
                )
              })}
            </div>
            <div className="hidden md:flex items-center justify-between pt-3 border-t border-[#EFE8D8] text-xs text-[#8E8173] relative z-10">
              <span>当前服务门店：{currentStore.name}</span>
              <span>营业时间 10:30 – 22:00</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
