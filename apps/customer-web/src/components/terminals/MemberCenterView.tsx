import { useLayoutEffect, useRef, useState } from "react"
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  Crown,
  FileText,
  Gift,
  History,
  KeyRound,
  ReceiptText,
  SlidersHorizontal,
  Sparkles,
  Store,
  Ticket,
  User,
  Wallet,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { POINTS_REWARDS, SALT_PLANS, useStore } from "@/context/StoreContext"
import { useCms } from "@/context/CmsContext"
import { type AccountModalTab } from "@/components/terminals/AccountModal"
import { cn } from "@/lib/utils"

export type MemberCenterTab = "plans" | "recharge" | "coupons" | "points" | "benefits"

interface MemberCenterViewProps {
  initialTab?: MemberCenterTab
  initialPlan?: string
  onBack: () => void
  onGoMenu: () => void
  onOpenStoreSheet: () => void
  onOpenAccountModal: (tab?: AccountModalTab) => void
}

const TOPUP_TIERS = [
  { amount: 200, bonus: 20, tag: "日常尝鲜" },
  { amount: 500, bonus: 60, tag: "人气推荐", hot: true },
  { amount: 1000, bonus: 150, tag: "宴席尊享" },
] as const

const TIER_BENEFITS = [
  { level: 1, tier: "盐引初客 V1", threshold: "注册即享", discount: "积分 1:1", perk: "入会赠解辣甜品券" },
  { level: 2, tier: "盐商雅客 V2", threshold: "满 1,000 成长值", discount: "堂食 95 折", perk: "每月 1 张满减礼券" },
  { level: 3, tier: "黑金盐引 V3", threshold: "满 2,000 成长值", discount: "堂食 88 折", perk: "包厢免服务费 · 生日赠菜" },
  { level: 4, tier: "传世盐督 V4", threshold: "满 3,000 成长值", discount: "堂食 85 折", perk: "主厨定制菜单 · 专属茶席" },
] as const

export function MemberCenterView({
  initialTab = "plans",
  initialPlan = "year",
  onBack,
  onGoMenu,
  onOpenStoreSheet,
  onOpenAccountModal,
}: MemberCenterViewProps) {
  const {
    currentStore,
    member,
    memberTier,
    availableCoupons,
    setSelectedCouponId,
    activatePlan,
    rechargeBalance,
    redeemReward,
    playPointsLottery,
    redeemCouponCode,
    redeemRechargeCode,
    toggleCouponReminder,
  } = useStore()
  const { config } = useCms()
  const [activeTab, setActiveTab] = useState<MemberCenterTab>(initialTab)
  const [selectedPlanId, setSelectedPlanId] = useState<"year" | "quarter" | "month">(
    initialPlan === "quarter" || initialPlan === "month" ? initialPlan : "year"
  )
  const [showUsedCoupons, setShowUsedCoupons] = useState(false)
  const [showMobileTiers, setShowMobileTiers] = useState(false)
  const [showCardGuide, setShowCardGuide] = useState(false)
  const [showManageMenu, setShowManageMenu] = useState(false)
  const [showCouponRedeem, setShowCouponRedeem] = useState(false)
  const [couponCode, setCouponCode] = useState("")
  const [showRechargeRedeem, setShowRechargeRedeem] = useState(false)
  const [rechargeCode, setRechargeCode] = useState("")

  const tabRefs = useRef<Partial<Record<MemberCenterTab, HTMLButtonElement | null>>>({})
  const [pillRect, setPillRect] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  })

  useLayoutEffect(() => {
    const updatePill = () => {
      const btn = tabRefs.current[activeTab]
      if (!btn) return
      setPillRect({ left: btn.offsetLeft, width: btn.offsetWidth, ready: true })
    }
    updatePill()
    window.addEventListener("resize", updatePill)
    return () => window.removeEventListener("resize", updatePill)
  }, [activeTab, availableCoupons.length])

  const selectedPlan = SALT_PLANS.find((p) => p.id === selectedPlanId) ?? SALT_PLANS[0]
  const usedCoupons = member.coupons.filter((c) => c.used)
  const pointsLogs = member.logs.filter((l) => l.category === "points")

  const handleUseCoupon = (couponId: string) => {
    setSelectedCouponId(couponId)
    onGoMenu()
  }

  return (
    <div className="yb-view-enter flex-1 min-h-0 flex flex-col bg-[#F7F3EB]">
      {/* Sticky Top Bar with Symmetrical Cloud Arch Motifs (z-30 ensures dropdown always overlays body) */}
      <div className="shrink-0 bg-[#FAF6EE] border-b border-[#E5DCCB] px-3.5 md:px-8 pt-[calc(0.75rem+env(safe-area-inset-top))] md:pt-3.5 pb-3 relative z-30">
        <img
          src="/assets/cloud-arch-left.webp"
          alt=""
          className="pointer-events-none select-none absolute left-0 top-0 h-full w-28 md:w-40 object-contain object-left opacity-[0.16] mix-blend-multiply"
         decoding="async"  loading="lazy" />
        <img
          src="/assets/cloud-arch-right.webp"
          alt=""
          className="pointer-events-none select-none absolute right-0 top-0 h-full w-28 md:w-40 object-contain object-right opacity-[0.16] mix-blend-multiply"
         decoding="async"  loading="lazy" />
        <div className="w-full max-w-[1440px] mx-auto flex items-center justify-between gap-3 relative z-20">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-xs font-serif font-bold text-[#4C3F31] transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>返回</span>
          </button>

          <div className="text-center">
            <h2 className="font-serif text-base md:text-lg font-bold tracking-[0.18em] text-[#1A1715]">
              {config.memberUi.centerTitle}
            </h2>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowManageMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-xs font-serif font-bold text-[#4C3F31] transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#8E6D3B]" />
              <span>管理</span>
            </button>

            {showManageMenu && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setShowManageMenu(false)}
                />
                <div className="yb-view-enter absolute right-0 top-full mt-2 w-44 rounded-t-[8px] rounded-b-[6px] bg-[#FCFBF8] border border-[#DFD3BD] shadow-xl py-1.5 z-50 divide-y divide-[#EFE8D8]">
                  {[
                    {
                      icon: User,
                      label: "会员信息",
                      badge: member.profileCompleted ? "" : "赠礼",
                      action: () => onOpenAccountModal("profile"),
                    },
                    {
                      icon: KeyRound,
                      label: "密码设置",
                      badge: "",
                      action: () => onOpenAccountModal("security"),
                    },
                    {
                      icon: ReceiptText,
                      label: "交易记录",
                      badge: "",
                      action: () => setActiveTab("benefits"),
                    },
                    {
                      icon: Store,
                      label: "适用门店",
                      badge: "",
                      action: onOpenStoreSheet,
                    },
                    {
                      icon: FileText,
                      label: "会员卡说明",
                      badge: "",
                      action: () => setShowCardGuide(true),
                    },
                  ].map((item) => {
                    const Icon = item.icon
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setShowManageMenu(false)
                          item.action()
                        }}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-[#FAF6EE] text-xs font-serif text-[#1A1715] transition text-left"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Icon className="w-3.5 h-3.5 text-[#8E6D3B]" />
                          <span>{item.label}</span>
                        </span>
                        {item.badge && (
                          <span className="px-1.5 py-0 rounded-full bg-[#B53226] text-[9px] text-white font-bold">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        </div>
        <div className="wave-strip absolute top-full left-0 right-0 h-2.5 opacity-30 pointer-events-none z-0" />
      </div>

      {/* Main Scrollable Area — Full-width 12-col Desktop Bento */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 md:px-8 py-4 md:py-6 pb-10">
        <div className="w-full max-w-[1440px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-start">
          {/* LEFT COLUMN (Compact 2-card stack: VIP Card + Tier Roadmap — fits above the fold without scrolling) */}
          <div className="lg:col-span-4 space-y-3.5 md:grid md:grid-cols-2 md:gap-4 md:space-y-0 lg:block lg:space-y-3.5">
            {/* Black-Gold Salt-Pass VIP Card (Sleek horizontal card proportions) */}
            <div className="rounded-t-[8px] rounded-b-none px-4 py-3 md:px-5 md:py-3.5 bg-gradient-to-br from-[#231E1A] via-[#171412] to-[#2C2318] text-[#F5EFE4] border border-[#B68B4C]/50 shadow-xl relative overflow-hidden space-y-2.5">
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
                className="pointer-events-none select-none absolute left-0 top-8 w-44 opacity-15"
               decoding="async"  loading="lazy" />

              <div className="flex items-center justify-between gap-2 relative z-10">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-[#2C2318] text-[#E2C285] border border-[#B68B4C]/70 flex items-center justify-center font-brush text-lg overflow-hidden shrink-0">
                    {member.avatarUrl ? (
                      <img src={member.avatarUrl} alt={member.name} className="w-full h-full object-cover"  decoding="async"  loading="lazy" />
                    ) : (
                      member.avatarChar
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-serif text-sm md:text-base font-bold text-[#E2C285]">{member.name}</span>
                      <span className="px-1.5 py-0 rounded-full bg-[#B68B4C]/25 border border-[#E2C285]/40 text-[9px] text-[#E2C285] font-serif">
                        {memberTier.name} {memberTier.code}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[#A89B8B]">
                      NO. {member.cardNo} · 当前享 {memberTier.discountLabel}
                    </div>
                  </div>
                </div>
              </div>

              {member.activePlan && (
                <div className="relative z-10 px-2.5 py-1 rounded-t-[4px] bg-[#E2C285]/15 border border-[#E2C285]/35 flex items-center justify-between text-[10px]">
                  <span className="text-[#E2C285] font-serif font-bold">已开通：{member.activePlan.name}</span>
                  <span className="text-[#D4C6B4] font-mono">有效期至 {member.activePlan.expireAt}</span>
                </div>
              )}

              {/* Growth Progress Bar */}
              <div className="space-y-1 relative z-10">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-[#D4C6B4]">
                    等级成长值 {member.growth.toLocaleString()}
                    {memberTier.nextThreshold ? ` / ${memberTier.nextThreshold.toLocaleString()}` : "（已满级）"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMobileTiers((v) => !v)}
                    className="lg:pointer-events-none text-[#E2C285] font-serif inline-flex items-center gap-0.5"
                  >
                    <span>
                      {memberTier.nextThreshold && memberTier.nextName
                        ? `距 ${memberTier.nextName} 还差 ${Math.max(0, memberTier.nextThreshold - member.growth)}`
                        : "传世盐督最高礼遇"}
                    </span>
                    <span className="lg:hidden text-[10px] underline underline-offset-2 ml-1">
                      {showMobileTiers ? "收起▴" : "等级▾"}
                    </span>
                  </button>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#B68B4C] via-[#E2C285] to-[#F3D79B] transition-all duration-500"
                    style={{ width: `${memberTier.progressPct}%` }}
                  />
                </div>
              </div>

              {/* 3 Metrics */}
              <div className="grid grid-cols-3 text-center relative z-10 pt-1 border-t border-white/10">
                <button type="button" onClick={() => setActiveTab("coupons")} className="pt-1 space-y-0">
                  <div className="font-mono tabular-nums text-base md:text-lg font-bold text-[#FAF6EE] leading-tight">
                    {availableCoupons.length}
                  </div>
                  <div className="text-[10px] text-[#C9A86A]">优惠券 ›</div>
                </button>
                <button type="button" onClick={() => setActiveTab("recharge")} className="pt-1 space-y-0">
                  <div className="font-mono tabular-nums text-base md:text-lg font-bold text-[#FAF6EE] leading-tight">
                    ¥{Number.isInteger(member.balance) ? member.balance : member.balance.toFixed(1)}
                  </div>
                  <div className="text-[10px] text-[#C9A86A]">余额 ›</div>
                </button>
                <button type="button" onClick={() => setActiveTab("points")} className="pt-1 space-y-0">
                  <div className="font-mono tabular-nums text-base md:text-lg font-bold text-[#E2C285] leading-tight">
                    {member.points}
                  </div>
                  <div className="text-[10px] text-[#C9A86A]">积分 ›</div>
                </button>
              </div>
              <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-35 pointer-events-none" />
            </div>

            {/* Member Tier Roadmap Card (Always shown on desktop; collapsible on mobile/portrait tablet) */}
            <div
              className={cn(
                "rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 space-y-2.5 relative overflow-hidden",
                showMobileTiers ? "block" : "hidden lg:block"
              )}
            >
              <img
                src="/assets/patterns/wave-cliff-line.webp"
                alt=""
                className="pointer-events-none select-none absolute -right-4 -bottom-3 w-32 opacity-[0.13]"
               decoding="async"  loading="lazy" />
              <div className="flex items-center justify-between relative z-10">
                <div className="font-serif text-sm font-bold text-[#1A1715] flex items-center gap-1.5">
                  <Crown className="w-4 h-4 text-[#B68B4C]" />
                  <span>盐引等级成长体系</span>
                </div>
              </div>
              <div className="space-y-2 relative z-10">
                {TIER_BENEFITS.map((t) => {
                  const isCurrent = t.level === memberTier.level
                  return (
                    <div
                      key={t.tier}
                      className={cn(
                        "p-2.5 rounded-t-[5px] rounded-b-none border flex items-center justify-between gap-2 text-xs",
                        isCurrent
                          ? "bg-[#FAF3E4] border-[#B53226]/55"
                          : "bg-[#F7F3EB]/70 border-[#E6DEC9]"
                      )}
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-serif font-bold text-[#1A1715]">{t.tier}</span>
                          {isCurrent && (
                            <span className="px-1.5 py-0 rounded-full bg-[#B53226] text-white text-[9px]">当前</span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#786D61] mt-0.5">{t.perk}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-serif font-bold text-[#B53226] text-xs">{t.discount}</div>
                        <div className="text-[10px] text-[#8E8173]">{t.threshold}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN (lg:col-span-8): Clean Tabs & Workspace */}
          <div className="lg:col-span-8 flex flex-col gap-4">
            {/* Sliding Tabs + Active Tab Workspace */}
            <div className="space-y-4">
            {/* Smooth Sliding Capsule Section Switcher Bar (Zero horizontal scroll on mobile: 5-col fit; full labels on sm+) */}
            <div className="pb-1">
              <div className="relative grid grid-cols-5 w-full sm:inline-flex sm:w-auto items-center py-0.5">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-full bg-[#1A1715] shadow-md shadow-[#1A1715]/20 border border-[#C9A86A]/35 z-0"
                  style={{
                    transform: `translate3d(${pillRect.left}px, 0, 0)`,
                    width: `${pillRect.width}px`,
                    opacity: pillRect.ready ? 1 : 0,
                    transition:
                      "transform 0.45s cubic-bezier(0.34, 0.96, 0.6, 0.99), width 0.45s cubic-bezier(0.34, 0.96, 0.6, 0.99)",
                    willChange: "transform, width",
                  }}
                />
                {(
                  [
                    { key: "plans", label: "盐引雅卡开通", shortLabel: "雅卡", Icon: Crown },
                    { key: "recharge", label: "余额储值", shortLabel: "储值", Icon: Wallet },
                    { key: "coupons", label: `我的优惠券 (${availableCoupons.length})`, shortLabel: "优惠券", Icon: Ticket },
                    { key: "points", label: "积分详情与兑换", shortLabel: "积分", Icon: Gift },
                    { key: "benefits", label: "权益与流水", shortLabel: "流水", Icon: History },
                  ] as const
                ).map(({ key, label, shortLabel, Icon }, idx, arr) => {
                  const isActive = activeTab === key
                  const nextKey = arr[idx + 1]?.key
                  const hideDivider = isActive || activeTab === nextKey
                  return (
                    <div key={key} className="inline-flex items-center justify-center sm:shrink-0">
                      <button
                        ref={(el) => {
                          tabRefs.current[key] = el
                        }}
                        type="button"
                        onClick={() => setActiveTab(key)}
                        className={cn(
                          "relative z-10 w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-4 py-1.5 rounded-full text-[11px] sm:text-xs font-serif font-bold transition-colors duration-300",
                          isActive ? "text-[#E2C285]" : "text-[#6E6050] hover:text-[#1A1715]"
                        )}
                      >
                        <Icon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                        <span className="sm:hidden whitespace-nowrap">{shortLabel}</span>
                        <span className="hidden sm:inline whitespace-nowrap">{label}</span>
                      </button>
                      {idx < arr.length - 1 && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "h-3.5 w-px bg-[#D8CCB8] sm:mx-0.5 shrink-0 transition-opacity duration-300",
                            hideDivider ? "opacity-0" : "opacity-100"
                          )}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* TAB 1: 盐引雅卡开通 */}
            {activeTab === "plans" && (
              <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 md:p-6 space-y-4 relative overflow-hidden">
                <img
                  src="/assets/patterns/keyfret-crest.webp"
                  alt=""
                  className="pointer-events-none select-none absolute right-8 -top-2 w-32 opacity-[0.11]"
                 decoding="async"  loading="lazy" />
                <div className="flex items-center justify-between relative z-10">
                  <div>
                    <h3 className="font-serif text-base md:text-lg font-bold text-[#1A1715]">选择盐引雅卡套餐</h3>
                    <p className="text-xs text-[#786D61] mt-0.5">
                      开通即刻生效，赠券自动存入您的优惠券包，点餐下单自动享会员折扣
                    </p>
                  </div>
                  <span className="hidden sm:inline-flex items-center gap-1 text-xs text-[#B53226] font-serif">
                    <Store className="w-3.5 h-3.5" /> 最高年省 ¥1,460
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 relative z-10">
                  {SALT_PLANS.map((plan) => {
                    const active = plan.id === selectedPlan.id
                    const isOwned = member.activePlan?.id === plan.id
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => setSelectedPlanId(plan.id)}
                        className={cn(
                          "p-4 rounded-t-[6px] rounded-b-none border text-left transition flex flex-col justify-between gap-3 relative",
                          active
                            ? "border-2 border-[#B53226] bg-[#FAF3E4] shadow-sm"
                            : "border-[#DFD3BD] bg-[#F7F3EB]/70 hover:border-[#B68B4C]"
                        )}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-serif text-sm font-bold text-[#1A1715]">{plan.name}</span>
                          <span
                            className={cn(
                              "text-[10px] px-2 py-0.5 rounded-full",
                              isOwned
                                ? "bg-[#2E7D5B] text-white"
                                : plan.hot
                                  ? "bg-[#B53226] text-white"
                                  : "bg-[#E8DEC9] text-[#6B5840]"
                            )}
                          >
                            {isOwned ? "生效中" : plan.badge}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono tabular-nums text-2xl font-bold text-[#B53226]">
                            <span className="text-xs">¥</span>
                            {plan.price}
                          </span>
                          <span className="text-xs font-mono text-[#9A8E80] line-through">¥{plan.origPrice}</span>
                        </div>
                        <ul className="space-y-1.5 text-[11px] text-[#5C5145]">
                          {plan.perks.map((pk) => (
                            <li key={pk} className="flex items-center gap-1.5">
                              <Check className="w-3 h-3 text-[#B53226] shrink-0" />
                              <span>{pk}</span>
                            </li>
                          ))}
                        </ul>
                      </button>
                    )
                  })}
                </div>

                <div className="pt-3 border-t border-[#EFE8D8] flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative z-10">
                  <div>
                    <div className="text-xs text-[#6E6050]">
                      已选：<strong className="font-serif text-[#1A1715]">{selectedPlan.name}</strong>（{selectedPlan.badge}）
                    </div>
                    <div className="text-[11px] text-[#8E8173]">
                      {member.balance >= selectedPlan.price
                        ? `将优先从您的盐引余额（¥${member.balance}）中扣款`
                        : "开通后立即发放对应礼券并累计同等成长值"}
                    </div>
                  </div>
                  <Button
                    className="rounded-full px-7 bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold shadow-md shadow-[#B53226]/25"
                    onClick={() => activatePlan(selectedPlan.id)}
                  >
                    {member.activePlan?.id === selectedPlan.id ? "立即续费" : "立即开通"} · ¥{selectedPlan.price}
                  </Button>
                </div>
              </div>
            )}

            {/* TAB 2: 余额储值 (Matches Ref Screenshot 2: 本金/赠金 + 门店 + 充值兑换码) */}
            {activeTab === "recharge" && (
              <div className="space-y-4">
                <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 md:p-6 space-y-4">
                  {/* Balance Summary Header */}
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#EFE8D8]">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-serif">
                        盐引储值卡
                      </div>
                      <div className="font-serif text-sm text-[#4C3F31] pt-1">
                        总余额 <strong className="font-mono text-2xl text-[#1A1715] ml-1">¥{member.balance}</strong>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-[#786D61] font-mono">
                        <span>本金 ¥{member.principalBalance ?? 0}</span>
                        <span>赠金 ¥{member.bonusBalance ?? 0}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("benefits")}
                      className="text-xs font-serif text-[#8E6D3B] hover:text-[#B53226] inline-flex items-center"
                    >
                      充值消费记录 <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Current Store Strip */}
                  <button
                    type="button"
                    onClick={onOpenStoreSheet}
                    className="inline-flex items-center gap-1.5 text-xs font-serif font-bold text-[#1A1715] hover:text-[#B53226] transition"
                  >
                    <Store className="w-3.5 h-3.5 text-[#8E6D3B]" />
                    <span>{currentStore.name} ▾</span>
                  </button>

                  {/* Recharge Tiers */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {TOPUP_TIERS.map((tier) => (
                      <div
                        key={tier.amount}
                        className={cn(
                          "p-4 rounded-t-[6px] rounded-b-none border flex flex-col justify-between gap-3",
                          "hot" in tier && tier.hot
                            ? "bg-[#FAF3E4] border-[#B53226]/60 shadow-xs"
                            : "bg-[#F7F3EB] border-[#DFD3BD]"
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-serif font-bold text-[#8E6D3B]">{tier.tag}</span>
                          <span className="px-2 py-0.5 rounded-full bg-[#B53226] text-white text-[10px] font-bold">
                            赠 ¥{tier.bonus}
                          </span>
                        </div>
                        <div>
                          <div className="font-mono tabular-nums text-2xl font-bold text-[#1A1715]">¥{tier.amount}</div>
                          <div className="text-[11px] text-[#786D61] mt-0.5">
                            实际到账 ¥{tier.amount + tier.bonus} · +{tier.amount} 成长值
                          </div>
                        </div>
                        <Button
                          size="sm"
                          className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                          onClick={() => rechargeBalance(tier.amount, tier.bonus)}
                        >
                          立即充值 ¥{tier.amount}
                        </Button>
                      </div>
                    ))}
                  </div>

                  {/* 已有充值兑换码？去兑换 */}
                  <div className="pt-3 border-t border-[#EFE8D8] space-y-2">
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => setShowRechargeRedeem((v) => !v)}
                        className="text-xs text-[#6E6050] hover:text-[#B53226] font-serif inline-flex items-center gap-0.5"
                      >
                        <span>已有充值兑换码？去兑换</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {showRechargeRedeem && (
                      <div className="flex items-center gap-2 max-w-md mx-auto">
                        <input
                          value={rechargeCode}
                          onChange={(e) => setRechargeCode(e.target.value)}
                          placeholder="输入充值码（示例：VIP100）"
                          className="flex-1 h-9 px-3 rounded-full bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                        />
                        <Button
                          size="sm"
                          className="h-9 px-4 rounded-full bg-[#1A1715] text-[#E2C285] font-serif"
                          onClick={() => {
                            const res = redeemRechargeCode(rechargeCode)
                            if (res.ok) {
                              setRechargeCode("")
                              setShowRechargeRedeem(false)
                            }
                          }}
                        >
                          立即兑换
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: 我的优惠券 (Matches Ref Screenshot 1: 订阅提醒 + 票券卡 + 无效券 + 兑换优惠券) */}
            {activeTab === "coupons" && (
              <div className="space-y-3">
                {/* 优惠券提醒 Bar */}
                <div className="rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] px-4 py-3 flex items-center justify-between">
                  <div className="inline-flex items-center gap-2 text-xs font-serif font-bold text-[#1A1715]">
                    <Bell className="w-4 h-4 text-[#B68B4C]" />
                    <span>优惠券到期提醒</span>
                  </div>
                  <Button
                    size="sm"
                    onClick={toggleCouponReminder}
                    className={cn(
                      "h-7 px-4 rounded-full text-xs font-serif font-bold",
                      member.couponReminder
                        ? "bg-[#EFE8D8] text-[#6E6050] hover:bg-[#E5DCCB]"
                        : "bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2]"
                    )}
                  >
                    {member.couponReminder ? "已订阅" : "订阅"}
                  </Button>
                </div>

                {/* Coupons List Card */}
                <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 md:p-5 space-y-3">
                  {availableCoupons.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#8E8173]">
                      暂无可用优惠券，可点击下方「兑换优惠券」输入口令 HSL2026 领取
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {availableCoupons.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-t-[6px] rounded-b-none border border-[#E2D6C1] bg-[#FAF6EE] p-3.5 space-y-2.5 shadow-xs"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span className="shrink-0 px-2 py-1.5 rounded-full border border-[#B68B4C]/60 bg-[#FCFBF8] text-[10px] font-serif font-bold text-[#8E6D3B]">
                                堂食可用
                              </span>
                              <div className="min-w-0 space-y-1">
                                <div className="font-serif font-bold text-xs text-[#1A1715] leading-snug">
                                  {c.title}
                                </div>
                                <span className="inline-block px-1.5 py-0 rounded border border-[#B53226]/50 text-[#B53226] text-[9px]">
                                  {c.type === "cash" ? "代金券" : "赠菜券"}
                                </span>
                                <div className="text-[10px] font-mono text-[#8E8173]">{c.expire}</div>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono tabular-nums text-xl font-bold text-[#B53226] leading-none">
                                {c.amountLabel}
                              </div>
                              <div className="text-[10px] text-[#8E8173] mt-1">
                                {c.minSpend > 0 ? `满${c.minSpend}元可用` : "无门槛"}
                              </div>
                            </div>
                          </div>
                          <div className="pt-2 border-t border-dashed border-[#DFD3BD] flex items-center justify-between gap-2">
                            <span className="text-[10px] text-[#8E8173] truncate">限：{c.scope}</span>
                            <Button
                              size="sm"
                              className="h-7 px-4 rounded-full text-[11px] bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold shrink-0"
                              onClick={() => handleUseCoupon(c.id)}
                            >
                              去使用
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Footer Actions: 查看无效券 | 券包记录 + 兑换优惠券 */}
                  <div className="pt-3 border-t border-[#EFE8D8] space-y-3">
                    <div className="flex items-center justify-center gap-4 text-[11px] text-[#6E6050] font-serif">
                      <button
                        type="button"
                        onClick={() => setShowUsedCoupons((v) => !v)}
                        className="hover:text-[#B53226] transition"
                      >
                        {showUsedCoupons ? "收起无效券" : `查看无效券 (${usedCoupons.length})`}
                      </button>
                      <span className="text-[#DFD3BD]">|</span>
                      <button
                        type="button"
                        onClick={() => setActiveTab("benefits")}
                        className="hover:text-[#B53226] transition"
                      >
                        券包记录
                      </button>
                    </div>

                    {showUsedCoupons && usedCoupons.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {usedCoupons.map((c) => (
                          <div
                            key={c.id}
                            className="p-2.5 rounded-t-[5px] bg-[#F2ECE0]/60 border border-[#E5DCCB] flex items-center justify-between text-xs text-[#9A8E80]"
                          >
                            <span className="truncate">{c.title}</span>
                            <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-[#E5DCCB] text-[#786D61]">
                              已核销
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {showCouponRedeem ? (
                      <div className="flex items-center gap-2 max-w-md mx-auto">
                        <input
                          value={couponCode}
                          onChange={(e) => setCouponCode(e.target.value)}
                          placeholder="输入口令码（如 HSL2026 / ZIGONG）"
                          className="flex-1 h-9 px-3 rounded-full bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                        />
                        <Button
                          size="sm"
                          className="h-9 px-4 rounded-full bg-[#1A1715] text-[#E2C285] font-serif"
                          onClick={() => {
                            const res = redeemCouponCode(couponCode)
                            if (res.ok) {
                              setCouponCode("")
                              setShowCouponRedeem(false)
                            }
                          }}
                        >
                          兑换
                        </Button>
                      </div>
                    ) : (
                      <Button
                        className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                        onClick={() => setShowCouponRedeem(true)}
                      >
                        兑换优惠券
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: 积分详情与兑换 (Matches Ref Screenshot 3: 大号积分 + 商城兑换 + 本月积分记录) */}
            {activeTab === "points" && (
              <div className="space-y-4">
                <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 md:p-6 space-y-4">
                  {/* Top Points Hero */}
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-3 border-b border-[#EFE8D8]">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono tabular-nums text-3xl font-bold text-[#B53226]">{member.points}</span>
                        <span className="font-serif text-sm text-[#4C3F31]">盐晶积分</span>
                      </div>
                      <div className="text-[11px] text-[#8E8173] mt-0.5">
                        {member.points} 积分将于 2027年12月30日 到期
                      </div>
                    </div>
                    <Button
                      size="sm"
                      className="rounded-full px-4 bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                      onClick={playPointsLottery}
                    >
                      <Sparkles className="w-3.5 h-3.5 mr-1" />
                      10 积分幸运抽签
                    </Button>
                  </div>

                  {/* Points Mall Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {POINTS_REWARDS.map((r) => {
                      const affordable = member.points >= r.points
                      return (
                        <div
                          key={r.id}
                          className="p-3 rounded-t-[6px] rounded-b-none bg-[#F7F3EB] border border-[#E6DEC9] flex items-center gap-3"
                        >
                          <img
                            src={r.photo}
                            alt={r.name}
                            className="w-18 h-18 rounded-t-[5px] rounded-b-none object-cover border border-[#DFD3BD] shrink-0"
                           decoding="async"  loading="lazy" />
                          <div className="flex-1 min-w-0 space-y-1">
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#EFE8D8] text-[#8E6D3B]">{r.tag}</span>
                            <div className="font-serif font-bold text-xs md:text-sm text-[#1A1715] truncate">{r.name}</div>
                            <div className="flex items-center justify-between pt-0.5">
                              <span className="font-mono tabular-nums text-xs font-bold text-[#B53226]">
                                {r.points} 盐晶
                              </span>
                              <Button
                                size="sm"
                                disabled={!affordable}
                                className="h-6 px-3 rounded-full text-[10px] bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] disabled:opacity-45"
                                onClick={() => redeemReward(r.id)}
                              >
                                {affordable ? "去兑换" : "积分不足"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* 积分记录 | 本月 (Matches Ref Screenshot 3) */}
                <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 md:p-5 space-y-3">
                  <div className="font-serif text-base font-bold text-[#1A1715]">积分记录</div>
                  <div className="flex items-center gap-2 text-xs font-serif font-bold text-[#4C3F31] pb-2 border-b border-[#EFE8D8]">
                    <span className="w-1 h-3.5 rounded-full bg-[#B53226]" />
                    <span>本月</span>
                  </div>
                  <div className="divide-y divide-[#EFE8D8] max-h-56 overflow-y-auto pr-1">
                    {pointsLogs.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[#9A8E80]">暂无本月积分记录</div>
                    ) : (
                      pointsLogs.map((log) => (
                        <div key={log.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-serif font-bold text-xs text-[#1A1715] truncate">{log.title}</div>
                            <div className="text-[10px] font-mono text-[#9A8E80] mt-0.5">{log.time}</div>
                          </div>
                          <span
                            className={cn(
                              "font-mono font-bold text-sm shrink-0",
                              log.delta.startsWith("-") ? "text-[#786D61]" : "text-[#B53226]"
                            )}
                          >
                            {log.delta}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: 权益与全部流水 */}
            {activeTab === "benefits" && (
              <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 md:p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif text-base font-bold text-[#1A1715]">全部交易与资产变动明细</h3>
                  <button
                    type="button"
                    onClick={() => setShowCardGuide(true)}
                    className="text-xs font-serif text-[#8E6D3B] hover:text-[#B53226] transition"
                  >
                    会员卡说明 ›
                  </button>
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {member.logs.map((log) => (
                    <div
                      key={log.id}
                      className="p-2.5 rounded-t-[5px] bg-[#F7F3EB] border border-[#E6DEC9] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-serif font-bold text-[#1A1715] truncate">{log.title}</div>
                        <div className="text-[10px] font-mono text-[#8E8173]">{log.time}</div>
                      </div>
                      <span className="font-mono font-bold text-[#B53226] shrink-0">{log.delta}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      </div>

      {/* Hidden-by-default Card Guide Modal (opened via 「卡说明」) */}
      {showCardGuide && (
        <div
          className="yb-backdrop-enter absolute inset-0 z-40 flex items-end md:items-center md:justify-center md:p-6 bg-[#1A1715]/40 backdrop-blur-md"
          onClick={(e) => e.target === e.currentTarget && setShowCardGuide(false)}
        >
          <div className="yb-sheet-enter w-full md:max-w-md rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#FAF6EE] text-[#1A1715] p-5 space-y-3.5 border-t md:border border-[#DFD3BD] shadow-2xl relative overflow-hidden">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-base font-bold text-[#1A1715]">黑金盐引会员卡说明</h3>
              <button
                type="button"
                onClick={() => setShowCardGuide(false)}
                aria-label="关闭说明"
                className="w-7 h-7 rounded-full bg-[#EAE2D3] hover:bg-[#DFD3BD] flex items-center justify-center text-[#5C5145] transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-2.5">
              {[
                {
                  title: `当前等级享 ${memberTier.discountLabel}`,
                  desc: "旗下自贡宴、拾六井、何世榴·院子堂食点单自动结算会员折扣，可与满减礼券叠加使用。",
                },
                {
                  title: `消费 ${memberTier.multiplier} 倍盐晶积分`,
                  desc: "每笔订单呈单后厨即刻累计盐晶积分与等级成长值。",
                },
              ].map((b) => (
                <div key={b.title} className="p-3.5 rounded-t-[5px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-1">
                  <div className="font-serif text-sm font-bold text-[#B53226]">{b.title}</div>
                  <p className="text-xs text-[#5C5145] leading-relaxed">{b.desc}</p>
                </div>
              ))}
            </div>
            <Button
              size="sm"
              className="w-full rounded-full bg-[#1A1715] text-[#E2C285] font-serif font-bold"
              onClick={() => setShowCardGuide(false)}
            >
              我知道了
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
