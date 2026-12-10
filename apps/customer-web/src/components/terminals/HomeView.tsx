import { useEffect, useRef, useState, type CSSProperties, type UIEvent } from "react"
import { Crown, Gift, MapPin, Sparkles, UtensilsCrossed } from "lucide-react"
import { useStore } from "@/context/StoreContext"
import { useCms } from "@/context/CmsContext"

import { type MemberCenterTab } from "@/components/terminals/MemberCenterView"

const BANNER_THEMES = {
  jade: "from-[#2D4739] via-[#3A5A48] to-[#23382C] border-[#4A6B57]/40",
  amber: "from-[#6E472B] via-[#845534] to-[#4A2E1B] border-[#B68B4C]/40",
  vermilion: "from-[#8F241B] via-[#B53226] to-[#6B1A13] border-[#D76A5C]/40",
  ink: "from-[#26201C] via-[#1A1715] to-[#322821] border-[#B68B4C]/35",
} as const

interface HomeViewProps {
  onGoMenu: () => void
  onOpenMemberCenter: (tab?: MemberCenterTab) => void
  onOpenStoreSheet: () => void
}

export function HomeView({ onGoMenu, onOpenMemberCenter, onOpenStoreSheet }: HomeViewProps) {
  const { currentStore, member, memberTier, availableCoupons, showNotice } = useStore()
  const { config } = useCms()
  const line1Chars = Array.from(config.home.heroLine1 || "千年盐都")
  const line2Chars = Array.from(config.home.heroLine2 || "传世盐帮味")
  const activeQuickActions = config.home.quickActions.filter((a) => a.enabled)
  const activePromoBanners = config.home.promoBanners.filter((b) => b.enabled)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const heroRef = useRef<HTMLDivElement | null>(null)
  const targetRef = useRef(0)
  const currentRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const [mobileScrollLocked, setMobileScrollLocked] = useState(false)

  const tick = () => {
    const diff = targetRef.current - currentRef.current
    if (Math.abs(diff) < 0.0008) {
      currentRef.current = targetRef.current
      heroRef.current?.style.setProperty("--sp", currentRef.current.toFixed(4))
      rafRef.current = null
      return
    }
    // Critically-damped exponential smoothing for silky 60-120fps motion even on discrete mouse wheel steps
    currentRef.current += diff * 0.13
    heroRef.current?.style.setProperty("--sp", currentRef.current.toFixed(4))
    rafRef.current = window.requestAnimationFrame(tick)
  }

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const checkOverflow = () => {
      const isMobile = window.innerWidth < 768
      if (!isMobile) {
        setMobileScrollLocked(false)
        return
      }
      const fitsViewport = el.scrollHeight <= el.clientHeight + 2
      setMobileScrollLocked(fitsViewport)
      if (fitsViewport) {
        if (el.scrollTop !== 0) el.scrollTop = 0
        targetRef.current = 0
        currentRef.current = 0
        heroRef.current?.style.setProperty("--sp", "0")
      }
    }
    checkOverflow()
    const ro = new ResizeObserver(checkOverflow)
    ro.observe(el)
    Array.from(el.children).forEach((child) => ro.observe(child))
    window.addEventListener("resize", checkOverflow)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", checkOverflow)
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    if (mobileScrollLocked) return
    const raw = Math.min(1, Math.max(0, e.currentTarget.scrollTop / 220))
    // Smoothstep easing baked into target
    targetRef.current = raw * raw * (3 - 2 * raw)
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(tick)
    }
  }

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className={`yb-view-enter flex-1 min-h-0 pb-3 md:pb-16 bg-[#F7F3EB] ${
        mobileScrollLocked ? "overflow-y-hidden overscroll-none" : "overflow-y-auto overscroll-y-contain"
      }`}
    >
      {/* Sticky Top Hero Campaign Banner — 100% GPU-composited via CSS var(--sp), zero React re-renders */}
      <div
        ref={heroRef}
        style={{ "--sp": 0 } as CSSProperties}
        className="sticky top-0 z-0 px-5 md:px-10 pt-[calc(2.1rem+env(safe-area-inset-top))] md:pt-12 pb-7 md:pb-20 text-[#FAF6EE] overflow-visible"
      >
        {/* GPU-only Extending Brown Backdrop + Frosted Store Photo + Bottom Wave Strip (ZERO height reflow) */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden"
          style={{ height: "calc(100% + 165px)" }}
        >
          <div
            className="absolute inset-0 bg-gradient-to-br from-[#2B1F19] via-[#1C1613] to-[#3A281D] overflow-hidden"
            style={{
              transform: "translate3d(0, calc((1 - var(--sp)) * -165px), 0)",
              willChange: "transform",
            }}
          >
            {/* Subtle drifting Cloud Ribbon behind Hero calligraphy */}
            <img
              src="/assets/cloud-ribbon.png"
              alt=""
              className="pointer-events-none select-none absolute left-0 bottom-6 w-72 md:w-[420px] opacity-15"
            />
            {/* Right-side Frosted Store Photo — always spans full top-to-bottom of backdrop, zooms & glides right */}
            {currentStore.heroPhoto && (
              <div
                className="pointer-events-none select-none absolute right-0 top-0 bottom-0 w-48 sm:w-64 md:w-[340px] lg:w-[460px] xl:w-[540px] overflow-hidden [mask-image:linear-gradient(to_left,black_58%,transparent)]"
                style={{
                  transform: "translate3d(calc(var(--sp) * 32%), 0, 0) scale(calc(1 + var(--sp) * 0.18))",
                  transformOrigin: "center right",
                  willChange: "transform",
                }}
              >
                <img
                  src={currentStore.heroPhoto}
                  alt={currentStore.name}
                  className="w-full h-full object-cover object-center opacity-55 blur-[2px] scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-l from-[#231A15]/25 via-[#231A15]/42 to-[#231A15]/75" />
              </div>
            )}

            <div className="wave-strip absolute bottom-0 left-0 right-0 h-5 md:h-6 opacity-40 pointer-events-none [background-size:auto_42px] bg-bottom z-10" />
          </div>
        </div>

        <div className="max-w-[1440px] mx-auto relative">
          <div className="relative z-10 flex items-center justify-between gap-3">
            {/* Scroll-driven Calligraphy Headline: fades out on mobile scroll, glides & morphs vertical on tablet/desktop */}
            <div
              className="font-brush relative h-[86px] md:h-[126px] w-[260px] md:w-[360px] text-[28px] md:text-[42px] select-none overflow-visible [--hero-shift:10px] md:[--hero-shift:36px] [--hero-text-fade:1] md:[--hero-text-fade:0] [--line2-indent:0.9em] md:[--line2-indent:0em]"
              style={{
                transform: "translate3d(calc(var(--sp) * -1 * var(--hero-shift)), 0, 0)",
                opacity: "clamp(0, calc(1 - var(--sp) * 1.45 * var(--hero-text-fade)), 1)",
                willChange: "transform, opacity",
              }}
            >
              {/* Line 1: 千年盐都 (Horizontal top row → Left vertical column) */}
              {line1Chars.map((ch, i) => (
                <span
                  key={`l1-${ch}-${i}`}
                  className="absolute top-0 left-0 inline-block leading-none text-[0.92em] text-[#FAF6EE]/95"
                  style={{
                    transform: `translate3d(calc((1 - var(--sp)) * ${i * 0.96}em), calc(var(--sp) * ${i * 0.88}em), 0) scale(calc(1 - var(--sp) * 0.12))`,
                    transformOrigin: "top left",
                    willChange: "transform",
                  }}
                >
                  {ch}
                </span>
              ))}

              {/* Line 2: 传世盐帮味 (Horizontal bottom row → Right vertical column, staggered 1 char lower) */}
              {line2Chars.map((ch, i) => (
                <span
                  key={`l2-${ch}-${i}`}
                  className="absolute top-0 left-0 inline-block leading-none text-[1.16em] text-[#E8C582] drop-shadow-sm"
                  style={{
                    transform: `translate3d(calc((1 - var(--sp)) * (${i * 1.06}em + var(--line2-indent)) + var(--sp) * 1.08em), calc((1 - var(--sp)) * 1.02em + var(--sp) * ${0.88 + i * 0.82}em), 0) scale(calc(1 - var(--sp) * 0.18))`,
                    transformOrigin: "top left",
                    willChange: "transform",
                  }}
                >
                  {ch}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Centered Content Wrapper for Tablet & Desktop (leaves clean left/right corridor so vertical calligraphy is never blocked) */}
      <div className="relative z-10 pt-1">
        <div className="max-w-[1440px] mx-auto sm:px-6 md:px-28 lg:px-32 xl:px-36">
        {/* Overlapping Main Card (Matches Ref Screenshot 1 White Sheet) */}
        <div className="relative z-10 -mt-5 md:-mt-10 mx-3 md:mx-0 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-sm p-3.5 md:p-6 space-y-2 md:space-y-5 overflow-hidden">
          <img
            src="/assets/patterns/keyfret-crest.png"
            alt=""
            className="pointer-events-none select-none absolute right-6 -top-2 w-28 md:w-36 opacity-[0.11]"
          />
          <img
            src="/assets/patterns/fangsheng-line.png"
            alt=""
            className="pointer-events-none select-none absolute -left-5 -bottom-5 w-28 md:w-36 opacity-[0.09]"
          />
          {/* User Greeting + Assets Strip */}
          <div className="flex items-center justify-between gap-2 pb-2.5 md:pb-3.5 border-b border-[#EFE8D8]">
            <div className="flex items-center gap-2 md:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => onOpenMemberCenter("plans")}
                className="w-8 h-8 md:w-10 md:h-10 rounded-full bg-[#1A1715] text-[#E2C285] border border-[#B68B4C]/60 flex items-center justify-center font-brush text-base md:text-xl shrink-0 overflow-hidden"
              >
                {member.avatarUrl ? (
                  <img src={member.avatarUrl} alt={member.name} className="w-full h-full object-cover" />
                ) : (
                  member.avatarChar
                )}
              </button>
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenMemberCenter("plans")}
                  className="font-sans font-bold text-xs md:text-sm text-[#1A1715] hover:text-[#B53226] truncate block transition"
                >
                  Hi {member.name} · {memberTier.name} {memberTier.code} ›
                </button>
                <button
                  type="button"
                  onClick={onOpenStoreSheet}
                  className="text-[10px] md:text-xs text-[#8E6D3B] hover:text-[#B53226] truncate block"
                >
                  当前：{currentStore.shortName} ▾
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2.5 md:gap-5 text-[10px] md:text-xs text-[#6E6050] shrink-0">
              <button type="button" onClick={() => onOpenMemberCenter("recharge")} className="hover:text-[#B53226] transition">
                余额 <strong className="font-mono text-[#1A1715] md:text-sm">{Number.isInteger(member.balance) ? member.balance : member.balance.toFixed(1)}</strong>
              </button>
              <button type="button" onClick={() => onOpenMemberCenter("points")} className="hover:text-[#B53226] transition">
                积分 <strong className="font-mono text-[#1A1715] md:text-sm">{member.points}</strong>
              </button>
              <button type="button" onClick={() => onOpenMemberCenter("coupons")} className="hover:text-[#B53226] transition">
                礼券 <strong className="font-mono text-[#B53226] md:text-sm">{availableCoupons.length}</strong>
              </button>
            </div>
          </div>

          {/* Dynamic Sections inside Main Card (respects dualCardOrder & sectionOrder) */}
          {config.home.sectionOrder
            .filter((k) => k === "dual_cards" || k === "quick_actions")
            .map((sectionKey) => {
              if (sectionKey === "dual_cards") {
                return (
                  <div key="dual_cards" className="grid grid-cols-2 gap-1.5 md:gap-4">
                    {config.home.dualCardOrder.map((cardKey) =>
                      cardKey === "order" ? (
                        <button
                          key="order"
                          type="button"
                          onClick={onGoMenu}
                          className="p-3 md:p-6 rounded-t-[5px] rounded-b-none bg-[#F7F3EB] border border-[#E6DEC9] hover:border-[#B53226]/50 transition text-left flex items-center justify-between gap-1 relative overflow-hidden group"
                        >
                          <img
                            src="/assets/cloud-arch-left.png"
                            alt=""
                            className="pointer-events-none select-none absolute -left-3 -bottom-2 w-24 md:w-32 opacity-20 mix-blend-multiply"
                          />
                          <div className="flex items-start gap-1.5 md:gap-3 relative z-10">
                            <span className="font-brush text-[26px] md:text-[34px] tracking-widest writing-vertical text-[#1A1715] leading-none">
                              {config.home.orderCard.title}
                            </span>
                            <span className="text-[10px] md:text-xs font-sans text-[#786D61] writing-vertical leading-tight pt-0.5">
                              {config.home.orderCard.subtitle}
                            </span>
                          </div>
                          {config.home.orderCard.photo ? (
                            <img
                              src={config.home.orderCard.photo}
                              alt={config.home.orderCard.title}
                              className="w-14 h-14 md:w-22 md:h-22 rounded-full object-cover border-2 border-[#E2D6C1] shadow-sm group-hover:scale-105 transition-transform"
                            />
                          ) : (
                            <div className="w-12 h-12 md:w-18 md:h-18 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] flex items-center justify-center text-[#8E6D3B] relative z-10">
                              <UtensilsCrossed className="w-6 h-6 md:w-8 md:h-8" />
                            </div>
                          )}
                        </button>
                      ) : (
                        <button
                          key="benefit"
                          type="button"
                          onClick={() => onOpenMemberCenter("plans")}
                          className="p-3 md:p-6 rounded-t-[5px] rounded-b-none bg-[#F7F3EB] border border-[#E6DEC9] hover:border-[#B68B4C]/70 transition text-left flex items-center justify-between gap-1 relative overflow-hidden group"
                        >
                          <img
                            src="/assets/patterns/pomegranate-line.png"
                            alt=""
                            className="pointer-events-none select-none absolute -right-2 -bottom-2 w-16 md:w-24 opacity-25"
                          />
                          <div className="flex items-start gap-1.5 md:gap-3 relative z-10">
                            <span className="font-brush text-[26px] md:text-[34px] tracking-widest writing-vertical text-[#B53226] leading-none">
                              {config.home.benefitCard.title}
                            </span>
                            <span className="text-[10px] md:text-xs font-sans text-[#786D61] writing-vertical leading-tight pt-0.5">
                              {config.home.benefitCard.subtitle}
                            </span>
                          </div>
                          {config.home.benefitCard.photo ? (
                            <img
                              src={config.home.benefitCard.photo}
                              alt={config.home.benefitCard.title}
                              className="w-14 h-14 md:w-22 md:h-22 rounded-full object-cover border-2 border-[#E2D6C1] shadow-sm relative z-10 group-hover:scale-105 transition-transform"
                            />
                          ) : (
                            <div className="w-12 h-12 md:w-18 md:h-18 rounded-full bg-gradient-to-br from-[#C83E30]/15 to-[#B68B4C]/25 border border-[#DFD3BD] flex items-center justify-center text-[#B53226] relative z-10 group-hover:scale-105 transition-transform">
                              <Gift className="w-6 h-6 md:w-8 md:h-8" />
                            </div>
                          )}
                        </button>
                      )
                    )}
                  </div>
                )
              }

              if (activeQuickActions.length === 0) return null
              return (
                <div
                  key="quick_actions"
                  className="grid divide-x divide-[#EFE8D8] pt-1 md:pt-2 text-center"
                  style={{ gridTemplateColumns: `repeat(${activeQuickActions.length}, minmax(0, 1fr))` }}
                >
                  {activeQuickActions.map((act) => {
                    const Icon = act.actionType === "notice" ? Crown : act.actionType === "member" ? Sparkles : MapPin
                    const onAct = () => {
                      if (act.actionType === "member") onOpenMemberCenter("plans")
                      else if (act.actionType === "store") onOpenStoreSheet()
                      else showNotice(act.noticeText || `已开启「${act.title}」`)
                    }
                    return (
                      <button key={act.id} type="button" onClick={onAct} className="px-1 md:py-1 space-y-1 group">
                        <Icon className="w-5 h-5 md:w-6 md:h-6 mx-auto text-[#B68B4C] group-hover:text-[#B53226] transition" />
                        <div className="font-serif text-xs md:text-sm font-bold text-[#1A1715]">{act.title}</div>
                        <div className="text-[9px] md:text-xs text-[#8E8173]">{act.subtitle}</div>
                      </button>
                    )
                  })}
                </div>
              )
            })}
        </div>

        {/* Lower Sections on Xuan-Paper Surface (respects sectionOrder) */}
        <div className="bg-[#F7F3EB] pt-2 md:pt-4 pb-2 md:pb-4 space-y-2 md:space-y-4">
          {config.home.sectionOrder
            .filter((k) => k === "promo_banners" || k === "desktop_featured")
            .map((sectionKey) => {
              if (sectionKey === "promo_banners") {
                if (activePromoBanners.length === 0) return null
                return (
                  <div key="promo_banners" className="px-3 md:px-0 grid grid-cols-1 md:grid-cols-2 gap-1.5 md:gap-4">
                    {activePromoBanners.map((b, idx) => {
                      const onBanner = () => {
                        if (b.actionType === "menu") onGoMenu()
                        else if (b.actionType === "member") onOpenMemberCenter("plans")
                        else onOpenStoreSheet()
                      }
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={onBanner}
                          className={`w-full h-22 md:h-28 rounded-t-[6px] rounded-b-none overflow-hidden relative text-left flex items-center justify-between px-4 md:px-6 bg-gradient-to-r ${BANNER_THEMES[b.theme] ?? BANNER_THEMES.jade} text-[#FAF6EE] shadow-sm border hover:brightness-105 transition`}
                        >
                          <img
                            src={idx % 2 === 0 ? "/assets/cloud-ribbon.png" : "/assets/patterns/wave-cliff-line.png"}
                            alt=""
                            className={
                              idx % 2 === 0
                                ? "pointer-events-none select-none absolute -left-4 bottom-0 w-44 opacity-15"
                                : "pointer-events-none select-none absolute left-4 -bottom-3 w-36 opacity-20 invert"
                            }
                          />
                          {b.photo && (
                            <img
                              src={b.photo}
                              alt={b.title}
                              className="absolute right-0 top-0 h-full w-36 md:w-48 object-cover [mask-image:linear-gradient(to_left,black_55%,transparent)]"
                            />
                          )}
                          <div className="relative z-10 space-y-1">
                            <div className="font-sans text-base md:text-lg font-bold tracking-wider">{b.title}</div>
                            <div className="text-[10px] md:text-xs font-sans text-[#FAF6EE]/85">{b.subtitle}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )
              }

              if (!config.home.showDesktopFeatured || config.home.desktopFeatured.length === 0) return null
              return (
                <div key="desktop_featured" className="hidden sm:block mt-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-serif text-base font-bold text-[#1A1715]">{config.home.desktopFeaturedTitle}</span>
                    <button
                      type="button"
                      onClick={onGoMenu}
                      className="text-xs font-serif text-[#B53226] hover:underline"
                    >
                      浏览全部菜品 ›
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 lg:gap-4">
                    {config.home.desktopFeatured.map((dish) => (
                      <button
                        key={dish.id}
                        type="button"
                        onClick={onGoMenu}
                        className="p-3.5 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] hover:border-[#B68B4C] transition flex items-center gap-3.5 text-left group relative overflow-hidden"
                      >
                        {dish.motif && (
                          <img
                            src={dish.motif}
                            alt=""
                            className="pointer-events-none select-none absolute -right-3 -bottom-3 w-20 opacity-[0.09]"
                          />
                        )}
                        {dish.photo ? (
                          <img
                            src={dish.photo}
                            alt={dish.name}
                            className="w-20 h-20 rounded-t-[5px] rounded-b-none object-cover border border-[#E2D6C1] shrink-0 group-hover:scale-105 transition-transform relative z-10"
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-t-[5px] rounded-b-none bg-[#EFE8D8] border border-[#E2D6C1] shrink-0 flex items-center justify-center text-[#9A8E80] relative z-10">
                            <UtensilsCrossed className="w-6 h-6 opacity-40" />
                          </div>
                        )}
                        <div className="min-w-0 space-y-1 relative z-10">
                          <div className="font-serif font-bold text-sm text-[#1A1715] truncate">{dish.name}</div>
                          <div className="text-xs text-[#786D61] truncate">{dish.desc}</div>
                          <div className="font-mono text-sm font-bold text-[#B53226]">¥{dish.price}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}

          {/* Subtle Guofeng Wave-Cliff Divider + Footer Hint */}
          <div className="mt-5 md:mt-7 flex flex-col items-center gap-2 text-[10px] md:text-xs text-[#9A8E80]">
            <img
              src="/assets/patterns/wave-cliff-line.png"
              alt=""
              className="pointer-events-none select-none w-28 opacity-20"
            />
            <div className="flex items-center justify-center gap-1.5">
              <UtensilsCrossed className="w-3 h-3" />
              <span className="font-sans">{config.brand.footerText}</span>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  )
}
