import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { AnimatePresence, m, useInView, useScroll, useSpring, useTransform } from "motion/react"
import {
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Flame,
  MapPin,
  QrCode,
  Sparkles,
  Store,
  UtensilsCrossed,
} from "lucide-react"
import { useCms } from "@/context/CmsContext"
import { cn } from "@/lib/utils"
import { LiquidGlassSurface } from "./LiquidGlassSurface"

interface PromoLandingPageProps {
  onEnterOrder: () => void
}

const APPLE_EASE = [0.22, 1, 0.36, 1] as const

/** Smooth count-up number that replays cleanly whenever scrolled into view */
function AnimatedCounter({
  value,
  containerRef,
  className,
}: {
  value: number
  containerRef: React.RefObject<HTMLDivElement | null>
  className?: string
}) {
  const spanRef = useRef<HTMLSpanElement | null>(null)
  const isInView = useInView(spanRef, { root: containerRef, once: false, amount: 0.4 })
  const [display, setDisplay] = useState(value)

  useEffect(() => {
    if (!isInView) return
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setDisplay(value)
      return
    }
    let rafId = 0
    const duration = 760
    const startTs = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - startTs) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setDisplay(Math.max(1, Math.round(eased * value)))
      if (p < 1) rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [isInView, value])

  return (
    <span ref={spanRef} className={className}>
      {display}
    </span>
  )
}

/** Crisp brand-styled QR card with Xuan-paper surface & vermilion seal center */
function BrandQrGraphic({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "bg-[#FCFBF8] p-2 rounded-t-[6px] rounded-b-none border border-[#DFD3BD] shadow-md flex items-center justify-center relative",
        className
      )}
    >
      <QrCode className="w-full h-full text-[#1A1715]" strokeWidth={1.6} />
      <span className="absolute inset-0 m-auto w-5 h-5 rounded-[3px] bg-[#B53226] text-[#FAF7F2] font-brush text-[11px] flex items-center justify-center shadow-xs">
        榴
      </span>
    </div>
  )
}

const CRAFT_PILLARS = [
  {
    no: "01",
    tag: "自贡井盐",
    title: "自流井盐 · 清鲜立骨",
    desc: "沿袭千年盐都古法调味脉络，以清鲜井盐勾勒山珍河鲜本味，鲜醇回甘而不燥口。",
    motif: "/assets/ink-splash.webp",
    photo: "/assets/stores/store-shiyuan-gate.webp",
    metricValue: "千年古法",
    metricLabel: "井盐提鲜 · 清醇立骨",
  },
  {
    no: "02",
    tag: "川南时鲜",
    title: "仔姜鲜椒 · 90秒锁鲜",
    desc: "每日现采川南嫩仔姜与二荆条鲜椒，猛火急烹锁住饱满锅气，还原地道盐帮鲜麻。",
    motif: "/assets/ink-bamboo.webp",
    photo: "/assets/stores/store-courtyard.webp",
    metricValue: "90秒急烹",
    metricLabel: "猛火锁鲜 · 鲜辣透骨",
  },
  {
    no: "03",
    tag: "双线席韵",
    title: "雅席烟火 · 一脉双韵",
    desc: "既有国宴开水白菜、古法坛子肉的官府雅致，亦有鲜锅兔、火爆脆鳝的市井热辣。",
    motif: "/assets/ink-lotus.webp",
    photo: "/assets/stores/store-yazhouwan.webp",
    metricValue: "一脉双韵",
    metricLabel: "官府雅席 · 市井烟火",
  },
] as const

const VIP_HIGHLIGHTS = ["新客赠 ¥20 礼券", "堂食低至 85 折", "包厢免服务费", "储值最高赠 ¥150"] as const

export function PromoLandingPage({ onEnterOrder }: PromoLandingPageProps) {
  const { config } = useCms()
  const promo = config.promo
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const programmaticScrollRef = useRef<number>(0)
  const storeElapsedRef = useRef<number>(0)
  const storeBarRef = useRef<HTMLDivElement | null>(null)
  const pillarElapsedRef = useRef<number>(0)
  const pillarBarRef = useRef<HTMLDivElement | null>(null)
  const [showBackTop, setShowBackTop] = useState(false)
  const [activeNav, setActiveNav] = useState<"hero" | "overview" | "menu" | "stores" | "app">("hero")
  const [activePillarIdx, setActivePillarIdx] = useState(0)
  const [activeStoreIdx, setActiveStoreIdx] = useState(0)
  const [storeCarouselPaused, setStoreCarouselPaused] = useState(false)
  const [activeCatKey, setActiveCatKey] = useState<string>("all")
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  )
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  )
  const [visibleSections, setVisibleSections] = useState({
    overview: false,
    menu: false,
    stores: false,
    app: false,
  })

  // Pause all background rAF & GPU blur loops when tab is hidden, off-screen, or prefers-reduced-motion is active
  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden)
    document.addEventListener("visibilitychange", onVis)
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)")
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq?.addEventListener?.("change", onMq)
    return () => {
      document.removeEventListener("visibilitychange", onVis)
      mq?.removeEventListener?.("change", onMq)
    }
  }, [])

  useEffect(() => {
    const root = scrollContainerRef.current
    if (!root || typeof IntersectionObserver === "undefined") return
    const idToKey: Record<string, keyof typeof visibleSections> = {
      "brand-overview": "overview",
      "tasting-menu": "menu",
      "store-gallery": "stores",
      "app-showcase": "app",
    }
    const io = new IntersectionObserver(
      (entries) => {
        setVisibleSections((prev) => {
          let changed = false
          const next = { ...prev }
          for (const entry of entries) {
            const key = idToKey[entry.target.id]
            if (key && next[key] !== entry.isIntersecting) {
              next[key] = entry.isIntersecting
              changed = true
            }
          }
          return changed ? next : prev
        })
      },
      { root, threshold: 0.01 }
    )
    for (const id of Object.keys(idToKey)) {
      const el = root.querySelector(`#${id}`)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [])

  // Continuous 120fps scroll-driven Apple parallax & progress hairline
  const { scrollYProgress, scrollY } = useScroll({ container: scrollContainerRef })
  const smoothProgress = useSpring(scrollYProgress, { stiffness: 180, damping: 28, restDelta: 0.001 })
  const heroImgScale = useTransform(scrollY, [0, 580], [1, 1.12])
  const heroImgY = useTransform(scrollY, [0, 580], [0, 72])
  const heroCopyY = useTransform(scrollY, [0, 480], [0, -38])
  const heroCopyOpacity = useTransform(scrollY, [0, 440], [1, 0.28])
  const heroSealY = useTransform(scrollY, [0, 480], [0, -64])

  const visibleDishes = useMemo(() => config.dishes.filter((d) => !d.hidden), [config.dishes])
  const stores = config.stores
  const activeStore = stores[activeStoreIdx % Math.max(1, stores.length)] ?? stores[0]

  const STORE_SLIDE_MS = 4500

  const selectStoreSlide = (idx: number) => {
    storeElapsedRef.current = 0
    if (storeBarRef.current) storeBarRef.current.style.transform = "scaleX(0)"
    setActiveStoreIdx(idx)
  }

  // True pause-and-resume rAF progress loop (gated by viewport visibility, tab visibility & reduced-motion)
  useEffect(() => {
    if (storeCarouselPaused || stores.length <= 1 || !visibleSections.stores || !pageVisible || reducedMotion) return
    let rafId = 0
    let lastTs = performance.now()

    const step = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs))
      lastTs = now
      storeElapsedRef.current += dt
      const ratio = Math.min(1, storeElapsedRef.current / STORE_SLIDE_MS)
      if (storeBarRef.current) {
        storeBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`
      }
      if (storeElapsedRef.current >= STORE_SLIDE_MS) {
        storeElapsedRef.current = 0
        if (storeBarRef.current) storeBarRef.current.style.transform = "scaleX(0)"
        setActiveStoreIdx((prev) => (prev + 1) % stores.length)
      }
      rafId = window.requestAnimationFrame(step)
    }

    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [storeCarouselPaused, stores.length, visibleSections.stores, pageVisible, reducedMotion])

  const PILLAR_SLIDE_MS = 5200

  const selectPillar = (idx: number) => {
    pillarElapsedRef.current = 0
    if (pillarBarRef.current) pillarBarRef.current.style.transform = "scaleX(0)"
    setActivePillarIdx(idx)
  }

  // Auto-progress accordion for Brand Craft Pillars (gated by viewport/tab visibility & reduced-motion)
  useEffect(() => {
    if (!visibleSections.overview || !pageVisible || reducedMotion) return
    let rafId = 0
    let lastTs = performance.now()
    const step = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs))
      lastTs = now
      pillarElapsedRef.current += dt
      const ratio = Math.min(1, pillarElapsedRef.current / PILLAR_SLIDE_MS)
      if (pillarBarRef.current) {
        pillarBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`
      }
      if (pillarElapsedRef.current >= PILLAR_SLIDE_MS) {
        pillarElapsedRef.current = 0
        if (pillarBarRef.current) pillarBarRef.current.style.transform = "scaleX(0)"
        setActivePillarIdx((prev) => (prev + 1) % CRAFT_PILLARS.length)
      }
      rafId = window.requestAnimationFrame(step)
    }
    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [visibleSections.overview, pageVisible, reducedMotion])

  const activePillar = CRAFT_PILLARS[activePillarIdx] ?? CRAFT_PILLARS[0]

  const tastingDishes = useMemo(() => {
    const pool =
      activeCatKey === "all"
        ? visibleDishes
        : visibleDishes.filter((d) => d.category === activeCatKey)
    const seen = new Set<string>()
    const list = []
    for (const d of pool) {
      if (!seen.has(d.name) && d.photo) {
        seen.add(d.name)
        list.push(d)
      }
      if (list.length >= 12) break
    }
    if (list.length === 0) return []
    // Ensure at least 6 items in each half-track so wide viewports never show gaps
    const padded = [...list]
    while (padded.length < 6) {
      padded.push(...list)
    }
    return padded.slice(0, Math.max(6, list.length))
  }, [visibleDishes, activeCatKey])

  const previewDishes = useMemo(() => {
    const picks = config.home.desktopFeatured.filter((f) => Boolean(f.photo))
    if (picks.length >= 3) return picks.slice(0, 3)
    return visibleDishes.slice(0, 3).map((d) => ({
      id: d.id,
      name: d.name,
      desc: d.desc,
      price: d.price,
      photo: d.photo,
      motif: d.inkImg,
    }))
  }, [config.home.desktopFeatured, visibleDishes])

  const scrollToSection = (id: string, navKey: typeof activeNav) => {
    setActiveNav(navKey)
    programmaticScrollRef.current = Date.now() + 750
    const container = scrollContainerRef.current
    if (!container) return
    if (id === "top") {
      container.scrollTo({ top: 0, behavior: "smooth" })
      return
    }
    const el = document.getElementById(id)
    if (!el) return
    const containerRect = container.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    // Offset by sticky header height (64px) so section heading lands cleanly below top bar
    const nextTop = container.scrollTop + (elRect.top - containerRect.top) - 64
    container.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" })
  }

  const enterOrderForStore = (targetStoreId?: string) => {
    if (targetStoreId) {
      try {
        window.sessionStorage.setItem("heshiliu_entry_store", targetStoreId)
      } catch {
        // ignore
      }
    }
    onEnterOrder()
  }

  const handleContainerScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const container = e.currentTarget
    const top = container.scrollTop
    setShowBackTop(top > 260)

    if (Date.now() < programmaticScrollRef.current) return

    // If scrolled near the bottom, always highlight the final section ("盐引雅集")
    if (top + container.clientHeight >= container.scrollHeight - 24) {
      if (activeNav !== "app") setActiveNav("app")
      return
    }

    const sections: { id: string; key: typeof activeNav }[] = [
      { id: "app-showcase", key: "app" },
      { id: "store-gallery", key: "stores" },
      { id: "tasting-menu", key: "menu" },
      { id: "brand-overview", key: "overview" },
    ]
    const containerTop = container.getBoundingClientRect().top
    // Use upper-middle viewport line (~36% from top) so active pill matches what the user is looking at
    const triggerLine = Math.max(180, container.clientHeight * 0.36)
    for (const s of sections) {
      const el = document.getElementById(s.id)
      if (el && el.getBoundingClientRect().top - containerTop <= triggerLine) {
        if (activeNav !== s.key) setActiveNav(s.key)
        return
      }
    }
    if (activeNav !== "hero") setActiveNav("hero")
  }

  const heroImageUrl = promo.heroPhoto || activeStore?.heroPhoto || "/assets/stores/store-shiyuan-gate.webp"
  const navOrder: (typeof activeNav)[] = ["hero", "overview", "menu", "stores", "app"]
  const navIndex = Math.max(0, navOrder.indexOf(activeNav))

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleContainerScroll}
      className="w-full h-[100dvh] overflow-y-auto overflow-x-hidden bg-[#F7F3EB] text-[#1A1715] scroll-smooth relative"
      style={
        {
          "--yb-glass-blur": `${promo.glassBlur ?? 18}px`,
          "--yb-glass-tint": promo.glassTint ?? 68,
          "--yb-glass-brightness": promo.glassBrightness ?? 88,
          "--yb-glass-saturate": promo.glassSaturate ?? 130,
        } as CSSProperties
      }
    >
      {/* ==================== BAND 0: 宣纸液体玻璃顶栏 + 鎏金滚动进度细线 ==================== */}
      <header className="sticky top-0 z-30 w-full yb-liquid-glass border-x-0 border-t-0 border-b border-[#E5DCCB]/80 relative">
        <div className="max-w-[1280px] mx-auto px-4 md:px-8 h-15 md:h-16 flex items-center justify-between gap-4 relative z-10">
          <button
            type="button"
            onClick={() => scrollToSection("top", "hero")}
            className="flex items-center gap-2.5 shrink-0 group text-left"
          >
            {config.brand.topLogoUrl ? (
              <img
                src={config.brand.topLogoUrl}
                alt={config.brand.brandTitle}
                className="h-7 md:h-9 w-auto object-contain group-hover:scale-[1.02] transition-transform"
               decoding="async" />
            ) : (
              <span className="font-brush text-2xl md:text-3xl text-[#1A1715]">{config.brand.brandTitle}</span>
            )}
            <span className="hidden sm:inline-block h-4 w-px bg-[#DFD3BD]" />
            <span className="hidden sm:inline-block text-xs font-serif tracking-[0.2em] text-[#8E6D3B]">
              自贡宴 · 拾六井
            </span>
          </button>

          {/* Center: 5-Slot Sliding Liquid Glass Capsule Navigation */}
          <LiquidGlassSurface
            variant="light"
            radius={999}
            bezelWidth={16}
            refractionScale={18}
            blur={1.8}
            aberration={0.2}
            className="hidden md:block rounded-full w-[420px] shrink-0"
          >
            <nav className="relative grid grid-cols-5 items-center p-1 w-full">
              <div className="pointer-events-none absolute inset-1 z-0">
                <div
                  className="yb-dock-pill w-1/5 h-full"
                  style={{ transform: `translateX(${navIndex * 100}%)` }}
                >
                  <div className="w-full h-full rounded-full bg-[#1A1715] shadow-md shadow-[#1A1715]/25 border border-[#C9A86A]/40" />
                </div>
              </div>
              {(
                [
                  { key: "hero", label: "首页", target: "top" },
                  { key: "overview", label: "品牌序章", target: "brand-overview" },
                  { key: "menu", label: "时令食单", target: "tasting-menu" },
                  { key: "stores", label: "五店空间", target: "store-gallery" },
                  { key: "app", label: "盐引雅集", target: "app-showcase" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => scrollToSection(item.target, item.key)}
                  className={cn(
                    "relative z-10 py-1.5 text-xs font-serif transition-colors duration-300",
                    activeNav === item.key ? "text-[#E2C285] font-bold" : "text-[#4E4237] hover:text-[#1A1715]"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </LiquidGlassSurface>

          {/* Right: Single Vermilion CTA */}
          <button
            type="button"
            onClick={onEnterOrder}
            className="inline-flex items-center gap-1.5 px-4 md:px-5 py-1.5 md:py-2 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-xs font-serif font-bold tracking-wider shadow-sm shadow-[#B53226]/25 hover:opacity-95 active:scale-95 transition shrink-0"
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>立即点餐</span>
          </button>
        </div>

        {/* Apple-Style Smooth Scroll Progress Hairline */}
        <m.div
          style={{ scaleX: smoothProgress }}
          className="origin-left absolute bottom-0 left-0 right-0 h-[2px] bg-gradient-to-r from-[#B68B4C] via-[#C83E30] to-[#E2C285] z-20 pointer-events-none"
        />
      </header>

      {/* ==================== BAND 1: 沉浸式东方门庭首屏（Apple 连续滚动视差 + 阶梯浮现） ==================== */}
      <section className="relative w-full min-h-[500px] md:min-h-[600px] flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#2B1F19] via-[#1C1613] to-[#3A281D] text-[#FAF6EE]">
        <img
          src="/assets/cloud-ribbon.webp"
          alt=""
          className="pointer-events-none select-none absolute -left-8 bottom-12 w-80 md:w-[460px] opacity-15"
         decoding="async"  loading="lazy" />

        {/* Scroll-Driven Parallax Store Gate Photo */}
        {heroImageUrl && (
          <m.div
            style={{ scale: heroImgScale, y: heroImgY }}
            className="pointer-events-none select-none absolute right-0 top-0 bottom-0 w-full md:w-[68%] lg:w-[64%] overflow-hidden [mask-image:linear-gradient(to_left,black_54%,transparent)] will-change-transform"
          >
            <img
              src={heroImageUrl}
              alt={activeStore?.name || "何世榴门店"}
              className="w-full h-full object-cover object-center opacity-60 md:opacity-78"
             decoding="async"  loading="lazy" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#1C1613] via-[#1C1613]/45 to-[#1C1613]/18" />
          </m.div>
        )}

        {/* Right Floating Vertical Poetic Seal — Snell's Law Dark Liquid Glass */}
        <m.div
          initial={{ opacity: 0, x: 24 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: false, amount: 0.1, root: scrollContainerRef }}
          transition={{ duration: 0.78, delay: 0.15, ease: APPLE_EASE }}
          style={{ y: heroSealY }}
          className="hidden lg:block select-none absolute right-10 top-1/2 -translate-y-1/2 z-10 will-change-transform"
          aria-hidden="true"
        >
          <LiquidGlassSurface
            variant="dark"
            radius={12}
            bezelWidth={20}
            refractionScale={28}
            blur={2.2}
            aberration={0.24}
            className="rounded-[12px]"
          >
            <div className="flex flex-col items-center gap-3 px-3.5 py-5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#B53226]" />
              <span className="writing-vertical font-serif text-xs tracking-[0.42em] text-[#E8C582]">
                融古创新 · 雅烈并蓄
              </span>
              <span className="w-px h-6 bg-[#E2C285]/35" />
              <span className="writing-vertical text-[10px] tracking-[0.3em] text-[#D4C6B4]">
                川南盐帮宴席
              </span>
            </div>
          </LiquidGlassSurface>
        </m.div>

        {/* Left Hero Editorial Copy (Staggered Float-In + Scroll Parallax) */}
        <m.div
          style={{ y: heroCopyY, opacity: heroCopyOpacity }}
          className="relative z-10 max-w-[1280px] w-full mx-auto px-5 md:px-8 pt-12 md:pt-16 pb-14 flex-1 flex flex-col justify-center will-change-transform"
        >
          <div className="max-w-lg space-y-6">
            <m.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: false, amount: 0.1, root: scrollContainerRef }}
              transition={{ duration: 0.6, ease: APPLE_EASE }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full yb-liquid-glass-dark text-[11px] font-serif text-[#E2C285] tracking-widest"
            >
              <Sparkles className="w-3 h-3" />
              <span>千年盐都 · 五店直营现烹</span>
            </m.div>

            <div className="font-brush leading-[1.08] select-none">
              <m.div
                initial={{ opacity: 0, y: 26 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: false, amount: 0.1, root: scrollContainerRef }}
                transition={{ duration: 0.72, delay: 0.06, ease: APPLE_EASE }}
                className="text-[40px] sm:text-[50px] md:text-[60px] text-[#FAF6EE]/95"
              >
                {promo.heroLine1}
              </m.div>
              <m.div
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: false, amount: 0.1, root: scrollContainerRef }}
                transition={{ duration: 0.78, delay: 0.14, ease: APPLE_EASE }}
                className="text-[48px] sm:text-[60px] md:text-[72px] text-[#E8C582] pl-5 md:pl-8 drop-shadow-sm"
              >
                {promo.heroLine2}
              </m.div>
            </div>

            <m.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: false, amount: 0.1, root: scrollContainerRef }}
              transition={{ duration: 0.72, delay: 0.22, ease: APPLE_EASE }}
              className="flex flex-col sm:flex-row sm:items-center gap-4 pt-1"
            >
              <button
                type="button"
                onClick={onEnterOrder}
                title="点击或扫码进入何世榴点餐端"
                className="w-24 h-24 md:w-26 md:h-26 shrink-0 hover:scale-[1.03] transition-transform"
              >
                <BrandQrGraphic className="w-full h-full" />
              </button>

              <div className="flex flex-col gap-2.5 w-full sm:w-52">
                <button
                  type="button"
                  onClick={onEnterOrder}
                  className="h-11 px-6 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] hover:brightness-105 active:scale-[0.98] text-[#FAF7F2] font-serif text-sm font-bold tracking-wider shadow-lg shadow-[#B53226]/30 flex items-center justify-center gap-2 transition"
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>{promo.heroPrimaryCta}</span>
                </button>
                <LiquidGlassSurface
                  as="button"
                  type="button"
                  variant="dark"
                  radius={999}
                  bezelWidth={16}
                  refractionScale={24}
                  blur={2.0}
                  aberration={0.22}
                  onClick={() => scrollToSection("tasting-menu", "menu")}
                  className="h-11 rounded-full hover:brightness-110 active:scale-[0.98] transition"
                >
                  <span className="w-full h-full px-6 text-[#E8C582] font-serif text-sm font-bold tracking-wider flex items-center justify-center gap-2">
                    <Flame className="w-4 h-4" />
                    <span>{promo.heroSecondaryCta}</span>
                  </span>
                </LiquidGlassSurface>
              </div>
            </m.div>
          </div>
        </m.div>

        {/* Bottom-Left Snell's Law Liquid Glass Xuan-Paper Milestone Tab */}
        <m.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.1, root: scrollContainerRef }}
          transition={{ duration: 0.72, delay: 0.18, ease: APPLE_EASE }}
          className="relative z-10 max-w-[1280px] w-full mx-auto px-4 md:px-8 flex items-end"
        >
          <LiquidGlassSurface
            variant="light"
            radius={14}
            bezelWidth={20}
            refractionScale={26}
            blur={2.4}
            aberration={0.2}
            className="rounded-t-[14px] rounded-b-none border-b-0 border-t-2 border-t-[#C9A86A]"
          >
            <div className="text-[#1A1715] px-5 sm:px-7 py-3 md:py-3.5 flex items-center gap-4 md:gap-6">
              <div className="flex items-baseline gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-[#B53226] animate-pulse mr-0.5 self-center" />
                <span className="text-xs font-serif text-[#3D342B]">直营</span>
                <AnimatedCounter
                  value={stores.length}
                  containerRef={scrollContainerRef}
                  className="font-mono text-2xl md:text-3xl font-bold tabular-nums text-[#B53226]"
                />
                <span className="text-xs font-serif text-[#3D342B]">店 ·</span>
                <AnimatedCounter
                  value={visibleDishes.length}
                  containerRef={scrollContainerRef}
                  className="font-mono text-2xl md:text-3xl font-bold tabular-nums text-[#1A1715]"
                />
                <span className="text-xs font-serif text-[#3D342B]">道实拍菜</span>
              </div>
              <div className="hidden sm:block h-7 w-px bg-[#1A1715]/15" />
              <div className="hidden sm:block text-[11px] leading-snug text-[#3D342B] font-serif">
                <div className="text-[#1A1715] font-bold">{promo.milestoneRightTop}</div>
                <div className="text-[#7A5B2A]">{promo.milestoneRightBottom}</div>
              </div>
            </div>
          </LiquidGlassSurface>
        </m.div>

        <div className="wave-strip absolute bottom-0 left-0 right-0 h-5 opacity-35 pointer-events-none [background-size:auto_42px] bg-bottom" />
      </section>

      {/* ==================== BAND 2: 品牌序章 · 腾讯会议式交互手风琴 + 联动实景舞台 ==================== */}
      <section
        id="brand-overview"
        className="relative w-full bg-[#F7F3EB] border-b border-[#E5DCCB] overflow-hidden"
      >
        {promo.overviewBgPhoto && (
          <div className="pointer-events-none select-none absolute inset-y-0 left-[22%] right-[22%] hidden lg:block overflow-hidden">
            <img
              src={promo.overviewBgPhoto}
              alt=""
              className="w-full h-full object-cover grayscale opacity-[0.06] [mask-image:linear-gradient(to_right,transparent,black_25%,black_75%,transparent)]"
             decoding="async"  loading="lazy" />
          </div>
        )}

        <div className="max-w-[1280px] mx-auto px-5 md:px-8 py-16 md:py-24 relative z-10 space-y-10">
          {/* Centered Tencent-Meeting-Style Two-Tone Section Header */}
          <m.div
            initial={{ opacity: 0, y: 28 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
            transition={{ duration: 0.72, ease: APPLE_EASE }}
            className="text-center max-w-2xl mx-auto space-y-2.5"
          >
            <div className="text-xs font-serif tracking-[0.26em] text-[#8E6D3B]">{promo.overviewSub}</div>
            <h2 className="font-serif text-3xl md:text-4xl font-bold text-[#1A1715] tracking-wider">
              {promo.overviewTitle} · <span className="text-[#B53226]">{promo.overviewHeading}</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#5C5145] leading-relaxed">{promo.overviewPara1}</p>
          </m.div>

          {/* Left Interactive Progress Accordion + Right Synchronized Visual Showcase Stage */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-stretch">
            <div className="lg:col-span-5 flex flex-col justify-between gap-3.5">
              {CRAFT_PILLARS.map((item, idx) => {
                const isActive = idx === activePillarIdx
                return (
                  <m.button
                    key={item.no}
                    type="button"
                    onClick={() => selectPillar(idx)}
                    initial={{ opacity: 0, x: -24 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
                    transition={{ duration: 0.62, delay: idx * 0.09, ease: APPLE_EASE }}
                    className={cn(
                      "w-full text-left p-5 rounded-[12px] border transition-all duration-300 relative overflow-hidden",
                      isActive
                        ? "bg-[#FCFBF8] border-[#B68B4C] shadow-md"
                        : "bg-[#F2ECE0]/70 border-[#E5DCCB] hover:bg-[#FCFBF8] hover:border-[#D4C5AE]"
                    )}
                  >
                    <img
                      src={item.motif}
                      alt=""
                      className="pointer-events-none select-none absolute -right-4 -bottom-4 w-24 opacity-[0.07]"
                     decoding="async"  loading="lazy" />
                    <div className="flex items-start gap-3.5 relative z-10">
                      <span
                        className={cn(
                          "font-mono text-xl font-bold leading-none pt-0.5 shrink-0 transition-colors",
                          isActive ? "text-[#B53226]" : "text-[#B68B4C]/70"
                        )}
                      >
                        {item.no}
                      </span>
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-serif text-base font-bold text-[#1A1715]">{item.title}</span>
                          <span
                            className={cn(
                              "px-2 py-0.5 rounded-full text-[10px] font-serif transition-colors",
                              isActive ? "bg-[#B53226]/10 text-[#B53226] font-bold" : "bg-[#EFE8D8] text-[#8E6D3B]"
                            )}
                          >
                            {item.tag}
                          </span>
                        </div>
                        <p className="text-xs text-[#6E6050] leading-relaxed">{item.desc}</p>
                      </div>
                    </div>

                    {/* Auto-advancing bottom progress bar on active pillar */}
                    {isActive && (
                      <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-[#EFE8D8] overflow-hidden">
                        <div
                          ref={pillarBarRef}
                          style={{
                            transform: `scaleX(${Math.min(1, pillarElapsedRef.current / PILLAR_SLIDE_MS).toFixed(4)})`,
                          }}
                          className="origin-left w-full h-full bg-gradient-to-r from-[#B53226] to-[#C9A86A] will-change-transform"
                        />
                      </div>
                    )}
                  </m.button>
                )
              })}

              <p className="text-[11px] text-[#786D61] leading-relaxed px-1 pt-1">{promo.overviewPara2}</p>
            </div>

            {/* Right Synchronized Feature Visual Stage */}
            <m.div
              initial={{ opacity: 0, x: 28 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
              transition={{ duration: 0.75, ease: APPLE_EASE }}
              className="lg:col-span-7 relative rounded-[16px] overflow-hidden border border-[#E5DCCB] bg-[#1C1613] shadow-xl min-h-[340px] md:min-h-[400px] flex items-end"
            >
              <AnimatePresence mode="wait">
                <m.div
                  key={activePillar.no}
                  initial={{ opacity: 0, scale: 1.06 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.55, ease: APPLE_EASE }}
                  className="absolute inset-0"
                >
                  <img
                    src={activePillar.photo}
                    alt={activePillar.title}
                    className="w-full h-full object-cover"
                   decoding="async"  loading="lazy" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#16110E]/90 via-[#16110E]/25 to-transparent" />
                </m.div>
              </AnimatePresence>

              {/* Floating Top-Right Frosted Metric Chip */}
              <AnimatePresence mode="wait">
                <m.div
                  key={`chip-${activePillar.no}`}
                  initial={{ opacity: 0, y: -12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ duration: 0.36, ease: APPLE_EASE }}
                  className="absolute top-5 right-5 z-20"
                >
                  <LiquidGlassSurface variant="dark" className="rounded-[12px]">
                    <div className="px-4 py-2.5 text-right">
                      <div className="font-serif text-base font-bold text-[#E8C582]">{activePillar.metricValue}</div>
                      <div className="text-[10px] font-serif text-[#E2D4C0]/90">{activePillar.metricLabel}</div>
                    </div>
                  </LiquidGlassSurface>
                </m.div>
              </AnimatePresence>

              {/* Bottom Synchronized Editorial Overlay */}
              <AnimatePresence mode="wait">
                <m.div
                  key={`caption-${activePillar.no}`}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.38, ease: APPLE_EASE }}
                  className="relative z-10 w-full p-6 md:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-4"
                >
                  <div className="space-y-1.5 max-w-md">
                    <div className="inline-flex items-center gap-2 text-[11px] font-serif text-[#E2C285]">
                      <span className="font-mono font-bold">{activePillar.no}</span>
                      <span>·</span>
                      <span>{activePillar.tag}</span>
                    </div>
                    <h3 className="font-serif text-xl md:text-2xl font-bold text-[#FAF6EE]">{activePillar.title}</h3>
                    <p className="text-xs text-[#DFD3BD]/90 leading-relaxed">{activePillar.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={onEnterOrder}
                    className="shrink-0 inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-xs font-serif font-bold shadow-md hover:brightness-110 active:scale-95 transition"
                  >
                    <span>立即品鉴</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </m.div>
              </AnimatePresence>
            </m.div>
          </div>
        </div>
      </section>

      {/* ==================== BAND 3: 时令食单 · 全幅流动菜品画廊（悬停无重置暂停） ==================== */}
      <section id="tasting-menu" className="w-full bg-[#FAF6EE] border-b border-[#E5DCCB] py-16 md:py-22 overflow-hidden">
        <div className="max-w-[1280px] mx-auto px-5 md:px-8 space-y-6">
          <m.div
            initial={{ opacity: 0, y: 28 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
            transition={{ duration: 0.72, ease: APPLE_EASE }}
            className="text-center space-y-3"
          >
            <div className="text-xs font-serif tracking-[0.26em] text-[#8E6D3B]">时令赏味 · 现点现烹</div>
            <h2 className="font-serif text-3xl md:text-4xl font-bold tracking-wider text-[#1A1715]">
              <span className="text-[#B53226]">盐帮</span>时令食单
            </h2>
            <p className="text-xs md:text-sm text-[#6E6050] font-serif">
              悬停任意菜品即可驻足细赏，点击直达对应门店点餐
            </p>

            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
              {[{ key: "all", title: "全部星品" }, ...config.categories.map((c) => ({ key: c.key, title: c.title }))].map(
                (tab) => {
                  const active = activeCatKey === tab.key
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setActiveCatKey(tab.key)}
                      className={cn(
                        "relative px-4 py-1.5 rounded-full text-xs font-serif font-bold border transition-colors",
                        active
                          ? "text-[#E2C285] border-transparent"
                          : "bg-[#FCFBF8] text-[#5C5145] border-[#DFD3BD] hover:border-[#B68B4C]"
                      )}
                    >
                      {active && (
                        <m.span
                          layoutId="menuCatPill"
                          transition={{ type: "spring", stiffness: 360, damping: 30 }}
                          className="absolute inset-0 rounded-full bg-[#1A1715] shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{tab.title}</span>
                    </button>
                  )
                }
              )}
            </div>
          </m.div>
        </div>

        {/* Full-Bleed Continuous Horizontal Flowing Dish Marquee */}
        {tastingDishes.length > 0 && (
          <m.div
            initial={{ opacity: 0, y: 32 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.12, root: scrollContainerRef }}
            transition={{ duration: 0.78, ease: APPLE_EASE }}
            className="yb-dish-marquee-wrap mt-10 w-full overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_5%,black_95%,transparent)]"
          >
            <div
              key={activeCatKey}
              className="yb-dish-marquee-track py-3"
              style={
                {
                  "--yb-marquee-duration": `${Math.max(8, promo.dishMarqueeSeconds ?? 22)}s`,
                  animationPlayState:
                    visibleSections.menu && pageVisible && !reducedMotion ? undefined : "paused",
                } as CSSProperties
              }
            >
              {[0, 1].map((loopIdx) => (
                <div key={loopIdx} className="flex items-stretch gap-5 pr-5 shrink-0" aria-hidden={loopIdx === 1}>
                  {tastingDishes.map((dish, idx) => {
                    const storeName = stores.find((s) => s.id === dish.storeId)?.shortName ?? "直营门店"
                    return (
                      <button
                        key={`${loopIdx}-${dish.id}-${idx}`}
                        type="button"
                        onClick={() => enterOrderForStore(dish.storeId)}
                        className="group w-[252px] sm:w-[274px] shrink-0 rounded-[16px] bg-[#FCFBF8] border border-[#E5DCCB] hover:border-[#B68B4C] shadow-sm hover:shadow-xl hover:-translate-y-1.5 transition-all duration-300 overflow-hidden text-left flex flex-col"
                      >
                        {/* Top Edge-to-Edge Real Dish Photo */}
                        <div className="relative h-44 w-full bg-[#EFE8D8] overflow-hidden shrink-0">
                          <img
                            src={dish.photo}
                            alt={dish.name}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                           decoding="async" />
                          <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#1A1715]/35 to-transparent pointer-events-none" />
                          {dish.tag && (
                            <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-[#1A1715]/75 backdrop-blur-sm text-[#E2C285] text-[10px] font-serif tracking-wider">
                              {dish.tag}
                            </span>
                          )}
                        </div>

                        {/* Bottom Spacious Xuan-Paper Editorial Card Body */}
                        <div className="relative -mt-3 rounded-t-[14px] bg-[#FCFBF8] px-5 pt-4 pb-5 flex-1 flex flex-col justify-between gap-4">
                          <div className="space-y-2.5">
                            <div className="flex items-baseline justify-between gap-2">
                              <h3 className="font-serif text-lg font-bold text-[#1A1715] truncate group-hover:text-[#B53226] transition-colors">
                                {dish.name}
                              </h3>
                              <span className="font-mono tabular-nums text-base font-bold text-[#B53226] shrink-0">
                                ¥{dish.price}
                              </span>
                            </div>
                            <p className="text-xs text-[#6E6050] leading-relaxed line-clamp-3 min-h-[3.6em]">
                              {dish.desc}
                            </p>
                          </div>

                          <div className="pt-3 border-t border-[#EFE8D8] flex items-center justify-between text-[11px] font-serif">
                            <span className="text-[#8E6D3B]">{storeName} · 现烹</span>
                            <span className="inline-flex items-center gap-0.5 text-[#B53226] font-bold group-hover:translate-x-0.5 transition-transform">
                              <span>去点这道菜</span>
                              <ArrowRight className="w-3 h-3" />
                            </span>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </m.div>
        )}
      </section>

      {/* ==================== BAND 4: 五店空间 · 移步换景（自动流播 + 悬停暂停 + Apple 宽幕画廊） ==================== */}
      <section id="store-gallery" className="w-full bg-[#F7F3EB] border-b border-[#E5DCCB] py-16 md:py-22">
        <div
          onMouseEnter={() => setStoreCarouselPaused(true)}
          onMouseLeave={() => setStoreCarouselPaused(false)}
          className="max-w-[1280px] mx-auto px-5 md:px-8 space-y-6"
        >
          <m.div
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
            transition={{ duration: 0.72, ease: APPLE_EASE }}
            className="flex flex-col md:flex-row md:items-end justify-between gap-4"
          >
            <div className="space-y-1">
              <div className="text-xs font-serif tracking-[0.22em] text-[#8E6D3B]">川南五店 · 实地实景</div>
              <h2 className="font-serif text-3xl md:text-4xl font-bold text-[#1A1715] tracking-wider">
                五店空间风物
              </h2>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {stores.map((st, idx) => {
                const active = idx === activeStoreIdx % stores.length
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => selectStoreSlide(idx)}
                    className={cn(
                      "relative px-3.5 py-1.5 rounded-full text-xs font-serif font-bold border transition-colors",
                      active
                        ? "text-[#E2C285] border-transparent"
                        : "bg-[#FCFBF8] text-[#5C5145] border-[#DFD3BD] hover:border-[#B68B4C]"
                    )}
                  >
                    {active && (
                      <m.span
                        layoutId="storeTabPill"
                        transition={{ type: "spring", stiffness: 360, damping: 30 }}
                        className="absolute inset-0 rounded-full bg-[#1A1715] shadow-xs"
                      />
                    )}
                    <span className="relative z-10">{st.shortName}</span>
                  </button>
                )
              })}
            </div>
          </m.div>

          {activeStore && (
            <m.div
              initial={{ opacity: 0, y: 36 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: false, amount: 0.16, root: scrollContainerRef }}
              transition={{ duration: 0.8, ease: APPLE_EASE }}
              className="rounded-t-[6px] rounded-b-none overflow-hidden border border-[#E5DCCB] bg-[#1C1613] relative min-h-[320px] md:min-h-[430px] flex items-end shadow-lg"
            >
              <AnimatePresence mode="wait">
                <m.div
                  key={activeStore.id}
                  initial={{ opacity: 0, scale: 1.07 }}
                  animate={{ opacity: 1, scale: storeCarouselPaused ? 1.02 : 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.75, ease: APPLE_EASE }}
                  className="absolute inset-0"
                >
                  {activeStore.heroPhoto && (
                    <img
                      src={activeStore.heroPhoto}
                      alt={activeStore.name}
                      className="w-full h-full object-cover"
                     decoding="async"  loading="lazy" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#16110E]/90 via-[#16110E]/30 to-transparent" />
                </m.div>
              </AnimatePresence>

              <AnimatePresence mode="wait">
                <m.div
                  key={`plaque-${activeStore.id}`}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.38, ease: APPLE_EASE }}
                  className="relative z-10 m-4 md:m-7 max-w-lg"
                >
                  <LiquidGlassSurface
                    variant="light"
                    radius={14}
                    bezelWidth={26}
                    refractionScale={30}
                    blur={2.8}
                    aberration={0.22}
                    className="rounded-t-[14px] rounded-b-[6px]"
                  >
                    <div className="p-5 md:p-6 space-y-2.5 relative">
                      <img
                        src="/assets/patterns/keyfret-crest.webp"
                        alt=""
                        className="pointer-events-none select-none absolute right-3 -top-2 w-24 opacity-[0.1]"
                       decoding="async"  loading="lazy" />
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-serif text-[#6B4E23] relative z-10">
                        <MapPin className="w-3.5 h-3.5 text-[#B53226]" />
                        <span>
                          {activeStore.city} · {activeStore.tableLabel} · 收录{" "}
                          {visibleDishes.filter((d) => d.storeId === activeStore.id).length} 道实拍菜
                        </span>
                      </div>
                      <h3 className="font-serif text-xl md:text-2xl font-bold text-[#1A1715] relative z-10">
                        {activeStore.name}
                      </h3>
                      <p className="text-xs md:text-sm text-[#2F2720] leading-relaxed relative z-10">
                        {activeStore.tagline} — {activeStore.welcome}
                      </p>
                      <div className="pt-1 relative z-10">
                        <button
                          type="button"
                          onClick={() => enterOrderForStore(activeStore.id)}
                          className="inline-flex items-center gap-1 text-xs md:text-sm font-serif font-bold text-[#B53226] hover:underline"
                        >
                          <span>前往「{activeStore.shortName}」在线点单</span>
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </LiquidGlassSurface>
                </m.div>
              </AnimatePresence>

              {/* Bottom-Right Snell's Law Liquid Glass Auto-Play Indicator Pill */}
              <LiquidGlassSurface
                variant="dark"
                radius={999}
                bezelWidth={14}
                refractionScale={22}
                blur={1.8}
                aberration={0.22}
                className="absolute bottom-5 right-5 z-20 hidden sm:block rounded-full"
              >
                <div className="flex items-center gap-2 px-3 py-1.5">
                  <div className="flex items-center gap-1.5">
                    {stores.map((st, idx) => {
                      const isActive = idx === activeStoreIdx % stores.length
                      return (
                        <button
                          key={`dot-${st.id}`}
                          type="button"
                          aria-label={`切换到${st.shortName}`}
                          onClick={() => selectStoreSlide(idx)}
                          className={cn(
                            "h-1.5 rounded-full overflow-hidden transition-all duration-300",
                            isActive ? "w-7 bg-white/30" : "w-1.5 bg-white/35 hover:bg-white/60"
                          )}
                        >
                          {isActive && (
                            <div
                              ref={storeBarRef}
                              style={{
                                transform: `scaleX(${Math.min(1, storeElapsedRef.current / STORE_SLIDE_MS).toFixed(4)})`,
                              }}
                              className="origin-left w-full h-full bg-[#E2C285] will-change-transform"
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>
                  <span className="text-[10px] font-serif text-[#E2D4C0]/95 pl-1 border-l border-white/15">
                    {storeCarouselPaused ? "已暂停" : "自动流播"}
                  </span>
                </div>
              </LiquidGlassSurface>
            </m.div>
          )}
        </div>
      </section>

      {/* ==================== BAND 5: 乌漆黑金 · 盐引雅集通栏 + 丝滑浮现探出手机框 ==================== */}
      <section
        id="app-showcase"
        className="relative w-full bg-gradient-to-br from-[#231D19] via-[#171412] to-[#2C2318] text-[#FAF6EE] overflow-hidden"
      >
        <div
          className="pointer-events-none select-none absolute top-0 left-6 md:left-14 flex gap-2.5 opacity-45"
          aria-hidden="true"
        >
          <div className="w-[2px] h-16 md:h-24 bg-gradient-to-b from-[#E2C285] to-transparent" />
          <div className="w-[2px] h-12 md:h-18 bg-gradient-to-b from-[#E2C285]/70 to-transparent" />
          <div className="w-[2px] h-8 md:h-12 bg-gradient-to-b from-[#E2C285]/45 to-transparent" />
        </div>

        {config.memberUi.cardBgImage && (
          <img
            src={config.memberUi.cardBgImage}
            alt=""
            className="pointer-events-none select-none absolute right-0 top-0 h-full w-72 md:w-[460px] object-cover opacity-22 mix-blend-lighten [mask-image:linear-gradient(to_left,black_45%,transparent)]"
           decoding="async"  loading="lazy" />
        )}
        <img
          src="/assets/cloud-ribbon.webp"
          alt=""
          className="pointer-events-none select-none absolute -left-8 bottom-8 w-80 opacity-12"
         decoding="async"  loading="lazy" />
        <div
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center font-brush text-[90px] md:text-[148px] text-[#E2C285]/[0.04] whitespace-nowrap"
          aria-hidden="true"
        >
          {promo.appWatermark}
        </div>

        <div className="max-w-[1280px] mx-auto px-5 md:px-8 pt-16 md:pt-20 pb-0 relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-end">
          <m.div
            initial={{ opacity: 0, y: 34 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
            transition={{ duration: 0.78, ease: APPLE_EASE }}
            className="lg:col-span-6 pb-12 lg:pb-16 space-y-5"
          >
            <div className="space-y-1">
              <h2 className="font-serif text-3xl md:text-4xl font-bold text-[#E8C582] tracking-wider">
                {promo.appTitle}
              </h2>
              <div className="text-xs font-serif tracking-[0.22em] text-[#C8B9A6]">{promo.appSub}</div>
            </div>

            <div className="flex flex-col items-start gap-2 pl-1 py-0.5" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-[#E2C285]" />
              <span className="w-2 h-2 rounded-full bg-[#E2C285]/65 ml-[1px]" />
              <span className="w-1.5 h-1.5 rounded-full bg-[#E2C285]/35 ml-[2px]" />
            </div>

            <div className="flex items-center gap-4 pt-1">
              <button
                type="button"
                onClick={onEnterOrder}
                className="w-24 h-24 md:w-26 md:h-26 shrink-0 hover:scale-[1.03] transition-transform"
              >
                <BrandQrGraphic className="w-full h-full" />
              </button>
              <div className="space-y-1.5">
                <div className="font-serif text-base md:text-lg font-bold text-[#FAF6EE]">
                  {promo.appPromoHeadline}
                </div>
                <p className="text-xs text-[#C8B9A6] leading-relaxed max-w-xs">{promo.appPromoDesc}</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {VIP_HIGHLIGHTS.map((perk, idx) => (
                <m.span
                  key={perk}
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: false, amount: 0.2, root: scrollContainerRef }}
                  transition={{ duration: 0.5, delay: 0.1 + idx * 0.07, ease: APPLE_EASE }}
                  className="px-3 py-1 rounded-full yb-liquid-glass-dark text-[11px] font-serif text-[#F5E6D3]"
                >
                  {perk}
                </m.span>
              ))}
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={onEnterOrder}
                className="px-7 py-2.5 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] hover:brightness-105 active:scale-95 font-serif text-xs md:text-sm font-bold shadow-lg shadow-[#B53226]/30 inline-flex items-center gap-2 transition"
              >
                <UtensilsCrossed className="w-4 h-4" />
                <span>{promo.appCtaText}</span>
              </button>
            </div>
          </m.div>

          {/* Rising Smartphone Mockup with Tencent-Meeting-Style Levitating Ambient Chips */}
          <m.div
            initial={{ opacity: 0, y: 76 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.15, root: scrollContainerRef }}
            transition={{ duration: 0.88, ease: APPLE_EASE }}
            className="lg:col-span-6 flex justify-center lg:justify-end relative"
          >
            {/* Subtle Ambient Gold Aura */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-10 right-8 w-72 h-72 rounded-full bg-[#E2C285]/12 blur-3xl"
            />

            {/* Floating Ambient Chip 1 (Top-Left of Phone; gated to viewport + visible tab) */}
            <m.div
              animate={visibleSections.app && pageVisible && !reducedMotion ? { y: [0, -8, 0] } : { y: 0 }}
              transition={
                visibleSections.app && pageVisible && !reducedMotion
                  ? { duration: 4.2, repeat: Infinity, ease: "easeInOut" }
                  : { duration: 0.2 }
              }
              className="hidden sm:block absolute left-2 lg:left-6 top-10 z-20 pointer-events-none"
            >
              <LiquidGlassSurface variant="dark" className="rounded-[12px]">
                <div className="px-3.5 py-2.5 flex items-center gap-2.5">
                  <span className="w-2 h-2 rounded-full bg-[#B53226]" />
                  <div>
                    <div className="text-[11px] font-serif font-bold text-[#FAF6EE]">新客专享礼遇</div>
                    <div className="text-[10px] font-mono text-[#E2C285]">¥20 无门槛立减券</div>
                  </div>
                </div>
              </LiquidGlassSurface>
            </m.div>

            {/* Floating Ambient Chip 2 (Bottom-Left of Phone; gated to viewport + visible tab) */}
            <m.div
              animate={visibleSections.app && pageVisible && !reducedMotion ? { y: [0, 7, 0] } : { y: 0 }}
              transition={
                visibleSections.app && pageVisible && !reducedMotion
                  ? { duration: 4.8, delay: 0.8, repeat: Infinity, ease: "easeInOut" }
                  : { duration: 0.2 }
              }
              className="hidden sm:block absolute left-0 lg:left-4 bottom-12 z-20 pointer-events-none"
            >
              <LiquidGlassSurface variant="dark" className="rounded-[12px]">
                <div className="px-3.5 py-2.5 flex items-center gap-2.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#E2C285]" />
                  <div>
                    <div className="text-[11px] font-serif font-bold text-[#FAF6EE]">黑金盐引会员</div>
                    <div className="text-[10px] font-serif text-[#E2C285]">堂食尊享 85 折</div>
                  </div>
                </div>
              </LiquidGlassSurface>
            </m.div>

            <button
              type="button"
              onClick={onEnterOrder}
              title="点击进入用户端点餐"
              className="group relative z-10 w-[300px] sm:w-[330px] rounded-t-[30px] border-t-[7px] border-x-[7px] border-[#332922] ring-1 ring-[#B68B4C]/45 bg-[#F7F3EB] text-[#1A1715] shadow-2xl overflow-hidden text-left transition-transform duration-300 hover:-translate-y-1.5"
            >
              <div className="bg-gradient-to-br from-[#2B1F19] via-[#1C1613] to-[#3A281D] px-5 pt-5 pb-5 text-[#FAF6EE] relative overflow-hidden">
                <div className="w-14 h-1 rounded-full bg-white/20 mx-auto mb-3.5" />
                <div className="font-brush text-2xl leading-tight">
                  <div>{config.home.heroLine1}</div>
                  <div className="text-[#E8C582] pl-3">{config.home.heroLine2}</div>
                </div>
              </div>

              <div className="p-3.5 space-y-2.5 bg-[#F7F3EB]">
                <div className="flex items-center justify-between text-[11px] font-serif font-bold text-[#6E6050]">
                  <span>当季盐帮招牌</span>
                  <span className="text-[#B53226]">点击进入点餐 ›</span>
                </div>
                {previewDishes.map((d) => (
                  <div
                    key={d.id}
                    className="p-2 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] flex items-center gap-2.5 shadow-xs"
                  >
                    <img
                      src={d.photo}
                      alt={d.name}
                      className="w-14 h-14 rounded-t-[4px] rounded-b-none object-cover border border-[#E2D6C1] shrink-0"
                     decoding="async"  loading="lazy" />
                    <div className="flex-1 min-w-0">
                      <div className="font-serif text-xs font-bold text-[#1A1715] truncate">{d.name}</div>
                      <div className="text-[10px] text-[#786D61] truncate">{d.desc}</div>
                      <div className="font-mono tabular-nums text-xs font-bold text-[#B53226] mt-0.5">
                        ¥{d.price}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </button>
          </m.div>
        </div>
      </section>

      {/* ==================== BAND 6: 极简墨黑页脚 ==================== */}
      <footer className="w-full bg-[#151210] text-[#A89B8B] border-t border-[#B68B4C]/25">
        <div className="max-w-[1280px] mx-auto px-5 md:px-8 pt-10 pb-8 flex flex-col items-center gap-5">
          <img
            src="/assets/patterns/wave-cliff-line.webp"
            alt=""
            className="w-28 opacity-20 invert pointer-events-none"
           decoding="async"  loading="lazy" />
          <div className="flex flex-col items-center gap-1">
            <div className="font-brush text-3xl text-[#E2C285] tracking-widest">何世榴</div>
            <div className="text-[11px] font-serif tracking-[0.28em] text-[#8E8173]">
              自贡宴 · 拾六井 · 千年盐都传世盐帮味
            </div>
          </div>

          <div className="w-full h-px bg-white/10" />

          <div className="flex flex-wrap items-center justify-center gap-6 text-xs font-serif text-[#C8B9A6]">
            <button type="button" onClick={onEnterOrder} className="hover:text-[#E2C285] transition">
              在线点餐
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("brand-overview", "overview")}
              className="hover:text-[#E2C285] transition"
            >
              品牌序章
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("tasting-menu", "menu")}
              className="hover:text-[#E2C285] transition"
            >
              时令食单
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("store-gallery", "stores")}
              className="hover:text-[#E2C285] transition"
            >
              五店空间
            </button>
          </div>

          <div className="text-center text-[11px] text-[#786D61] space-y-1">
            <div>
              {config.brand.footerText} · {promo.footerCopyright}
            </div>
            <div>{promo.footerStoresLine}</div>
          </div>
        </div>
      </footer>

      {/* Tencent-Meeting-Style Floating Right Quick-Action Capsule Dock */}
      <div className="fixed bottom-6 right-5 z-40 flex flex-col items-center gap-2">
        <LiquidGlassSurface variant="light" className="rounded-2xl shadow-xl">
          <div className="flex flex-col items-center p-1.5 gap-1">
            <button
              type="button"
              onClick={onEnterOrder}
              title="立即点餐"
              className="w-12 py-2 rounded-xl bg-gradient-to-b from-[#C83E30] to-[#A6281D] text-[#FAF7F2] hover:brightness-110 active:scale-95 transition flex flex-col items-center gap-1 shadow-sm"
            >
              <UtensilsCrossed className="w-4 h-4" />
              <span className="text-[10px] font-serif font-bold leading-none">点餐</span>
            </button>

            <button
              type="button"
              onClick={() => scrollToSection("store-gallery", "stores")}
              title="五店实景"
              className="w-12 py-2 rounded-xl text-[#3D342B] hover:bg-[#1A1715]/8 hover:text-[#B53226] active:scale-95 transition flex flex-col items-center gap-1"
            >
              <Store className="w-4 h-4" />
              <span className="text-[10px] font-serif leading-none">门店</span>
            </button>

            <AnimatePresence>
              {showBackTop && (
                <m.button
                  type="button"
                  initial={{ opacity: 0, height: 0, scale: 0.85 }}
                  animate={{ opacity: 1, height: "auto", scale: 1 }}
                  exit={{ opacity: 0, height: 0, scale: 0.85 }}
                  transition={{ duration: 0.24, ease: APPLE_EASE }}
                  onClick={() => scrollToSection("top", "hero")}
                  aria-label="回到顶部"
                  title="回到顶部"
                  className="w-12 py-2 rounded-xl text-[#3D342B] hover:bg-[#1A1715]/8 hover:text-[#1A1715] active:scale-95 transition flex flex-col items-center gap-1 border-t border-[#DFD3BD]/70 overflow-hidden"
                >
                  <ArrowUp className="w-4 h-4" />
                  <span className="text-[10px] font-serif leading-none">顶部</span>
                </m.button>
              )}
            </AnimatePresence>
          </div>
        </LiquidGlassSurface>
      </div>
    </div>
  )
}

export default PromoLandingPage
