import { useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronRight,
  Coffee,
  Crown,
  Flame,
  Home,
  MapPin,
  QrCode,
  ReceiptText,
  Search,
  ShoppingBag,
  Soup,
  Sparkles,
  Star,
  Trash2,
  User,
  UtensilsCrossed,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SmoothSpiceSwitcher, type SpiceSelection } from "@/components/ui/SmoothSpiceSwitcher"
import { AccountModal, type AccountModalTab } from "@/components/terminals/AccountModal"
import { HomeView } from "@/components/terminals/HomeView"
import { MemberCenterView, type MemberCenterTab } from "@/components/terminals/MemberCenterView"
import { OrdersView } from "@/components/terminals/OrdersView"
import { KitchenHistory } from "@/components/terminals/KitchenHistory"
import { LiveCheckout, type CheckoutDraft } from "@/components/terminals/LiveCheckout"
import { liveOrders, savedAttempts } from "@/lib/customerOrders"
import { ProfileView } from "@/components/terminals/ProfileView"
import { ServiceHalfSheet, type ServiceSheetType } from "@/components/terminals/ServiceHalfSheet"
import {
  type CartEntry,
  useStore,
} from "@/context/StoreContext"
import { useCms, type CategoryIconName, type CmsDish } from "@/context/CmsContext"
import { cn } from "@/lib/utils"

const CATEGORY_ICON_MAP: Record<CategoryIconName, typeof Crown> = {
  crown: Crown,
  flame: Flame,
  soup: Soup,
  coffee: Coffee,
  sparkles: Sparkles,
  utensils: UtensilsCrossed,
}

const DIETARY_CHIPS = [
  { id: "no-garlic", label: "免葱蒜" },
  { id: "less-oil", label: "少油清淡" },
  { id: "serving-chopsticks", label: "配公筷" },
  { id: "serve-first", label: "先上汤菜" },
] as const

export function CustomerTerminal() {
  const { member } = useStore()
  return <CustomerSession key={liveOrders ? member.id : "demo"} />
}

function CustomerSession() {
  const {
    currentStore,
    setStoreId,
    diningMode,
    setDiningMode,
    notice,
    lastReceipt,
    isLoggedIn,
    member,
    memberTier,
    availableCoupons,
    selectedCouponId,
    setSelectedCouponId,
    submitOrder,
    clearNotice,
    showNotice,
    clearReceipt,
  } = useStore()
  const { config } = useCms()

  const [subView, setSubView] = useState<"home" | "menu" | "orders" | "vip" | "member-center">("home")
  const [prevView, setPrevView] = useState<"home" | "menu" | "orders" | "vip">("vip")
  const [memberTab, setMemberTab] = useState<MemberCenterTab>("plans")
  const [memberPlan, setMemberPlan] = useState<string>("year")
  const [category, setCategory] = useState<string>("signature")
  const [sidebarExpanded, setSidebarExpanded] = useState(false)
  const dishScrollRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({})
  const programmaticScrollRef = useRef<number>(0)

  const openMemberCenter = (tab: MemberCenterTab = "plans", planId?: string) => {
    if (subView !== "member-center") {
      setPrevView(subView)
    }
    setMemberTab(tab)
    if (planId) setMemberPlan(planId)
    setSubView("member-center")
  }
  const [searchQuery, setSearchQuery] = useState("")
  const [storeSheetOpen, setStoreSheetOpen] = useState(false)
  const [qrModalOpen, setQrModalOpen] = useState(false)
  const [serviceSheet, setServiceSheet] = useState<ServiceSheetType | null>(null)
  const [accountModalTab, setAccountModalTab] = useState<AccountModalTab | null>(null)
  const [checkout, setCheckout] = useState<CheckoutDraft | null>(null)
  const [menuVersion, setMenuVersion] = useState(0)
  const [catalog, setCatalog] = useState<{storeId: string; dishes: CmsDish[]} | null>(null)
  const [menuError, setMenuError] = useState("")
  const [cart, setCart] = useState<CartEntry[]>(() => {
    if (!liveOrders) return []
    try {
      const submitted = new Set(savedAttempts(member.id).filter(item => item.order).flatMap(item => item.entries.map(entry => entry.uid)))
      const stored: CartEntry[] = JSON.parse(sessionStorage.getItem("hsl_cart_v1/" + member.id) || "[]")
      return stored.filter(entry => !submitted.has(entry.uid))
    } catch { return [] }
  })
  useEffect(() => {
    if (liveOrders) {
      try { sessionStorage.setItem("hsl_cart_v1/" + member.id, JSON.stringify(cart)) } catch { /* The pending order is persisted separately. */ }
    }
  }, [cart, member.id])
  useEffect(() => {
    if (!liveOrders) return
    const ctrl = new AbortController()
    setMenuError("")
    setCatalog(null)
    async function load() {
      try {
        const response = await fetch("/api/customer/menu?storeId=" + encodeURIComponent(currentStore.id), {
          cache: "no-store", signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(12000)]),
        })
        if (!response.ok) throw new Error()
        const { dishes } = await response.json() as { dishes: (CmsDish & { available: boolean })[] }
        const available = dishes.filter(dish => dish.available && dish.storeId === currentStore.id)

        if (!ctrl.signal.aborted) setCatalog({ storeId: currentStore.id, dishes: available })
      } catch { if (!ctrl.signal.aborted) setMenuError("门店菜单暂时无法加载。") }
    }
    void load()
    return () => ctrl.abort()
  }, [currentStore.id, menuVersion])
  const [removingUid, setRemovingUid] = useState<string | null>(null)
  const [cartSheetOpen, setCartSheetOpen] = useState(false)
  const [drawerDish, setDrawerDish] = useState<CmsDish | null>(null)
  const [spice, setSpice] = useState<SpiceSelection>("盐商鲜麻")
  const [ginger, setGinger] = useState("标准嫩仔姜")
  const [selectedChips, setSelectedChips] = useState<string[]>([])
  const [useBalancePay, setUseBalancePay] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [noticeFading, setNoticeFading] = useState(false)

  // Auto fade-out toast notice: starts fading at 0.5s, disappears at 1.0s
  useEffect(() => {
    if (!notice) {
      setNoticeFading(false)
      return
    }
    setNoticeFading(false)
    const fadeTimer = window.setTimeout(() => setNoticeFading(true), 500)
    const clearTimer = window.setTimeout(() => clearNotice(), 1000)
    return () => {
      window.clearTimeout(fadeTimer)
      window.clearTimeout(clearTimer)
    }
  }, [notice, clearNotice])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (accountModalTab) setAccountModalTab(null)
        else if (serviceSheet) setServiceSheet(null)
        else if (drawerDish) setDrawerDish(null)
        else if (cartSheetOpen) setCartSheetOpen(false)
        else if (storeSheetOpen) setStoreSheetOpen(false)
        else if (qrModalOpen) setQrModalOpen(false)
        else if (lastReceipt) clearReceipt()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [accountModalTab, serviceSheet, drawerDish, cartSheetOpen, storeSheetOpen, qrModalOpen, lastReceipt, clearReceipt])

  const storeDishes = useMemo(
    () => {
      const edited = config.dishes.filter(dish => dish.storeId === currentStore.id)
      if (!liveOrders) return edited.filter(dish => !dish.hidden)
      if (catalog?.storeId !== currentStore.id) return []
      const presentation = new Map(edited.map(dish => [dish.id, dish]))
      return catalog.dishes.filter(dish => !presentation.get(dish.id)?.hidden).map(dish => {
        const local = presentation.get(dish.id)
        return { ...dish, category: local?.category ?? dish.category,
          inkImg: local?.inkImg || "/assets/ink-enso.png" }
      })
    },
    [config.dishes, currentStore.id, catalog]
  )

  const dynamicCategories = useMemo(
    () =>
      config.categories.map((c) => ({
        ...c,
        Icon: CATEGORY_ICON_MAP[c.icon] ?? Sparkles,
      })),
    [config.categories]
  )

  const visibleCategories = useMemo(
    () => dynamicCategories.filter((c) => storeDishes.some((d) => d.category === c.key)),
    [dynamicCategories, storeDishes]
  )

  // Ensure active category always exists in the current store
  useEffect(() => {
    if (visibleCategories.length > 0 && !visibleCategories.some((c) => c.key === category)) {
      setCategory(visibleCategories[0].key)
    }
  }, [visibleCategories, category])

  const activeCatIndex = Math.max(
    0,
    visibleCategories.findIndex((c) => c.key === category)
  )

  const groupedDishes = useMemo(
    () =>
      visibleCategories.map((c) => ({
        meta: c,
        dishes: storeDishes.filter((d) => d.category === c.key),
      })),
    [visibleCategories, storeDishes]
  )

  const searchedDishes = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return []
    return storeDishes.filter((d) => d.name.includes(q) || d.tag.includes(q) || d.desc.includes(q))
  }, [storeDishes, searchQuery])

  const handleSelectCategory = (key: string) => {
    setCategory(key)
    const scrollToSection = () => {
      const container = dishScrollRef.current
      const target = sectionRefs.current[key]
      if (!container || !target) return
      const containerRect = container.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const nextTop = container.scrollTop + (targetRect.top - containerRect.top)
      programmaticScrollRef.current = Date.now() + 650
      container.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" })
    }
    if (searchQuery.trim()) {
      setSearchQuery("")
      requestAnimationFrame(() => requestAnimationFrame(scrollToSection))
    } else {
      scrollToSection()
    }
  }

  const handleDishListScroll = () => {
    const isProgrammatic = Date.now() < programmaticScrollRef.current
    if (!isProgrammatic && sidebarExpanded) {
      setSidebarExpanded(false)
    }
    if (isProgrammatic || searchQuery.trim()) return

    const container = dishScrollRef.current
    if (!container || visibleCategories.length === 0) return

    // If reached bottom of scroll container, highlight the last category
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 10) {
      const lastKey = visibleCategories[visibleCategories.length - 1].key
      if (category !== lastKey) setCategory(lastKey)
      return
    }

    const containerTop = container.getBoundingClientRect().top
    let currentKey = visibleCategories[0].key
    for (const c of visibleCategories) {
      const el = sectionRefs.current[c.key]
      if (!el) continue
      const offsetFromTop = el.getBoundingClientRect().top - containerTop
      if (offsetFromTop <= 52) {
        currentKey = c.key
      } else {
        break
      }
    }
    if (currentKey !== category) {
      setCategory(currentKey)
    }
  }

  const storeCart = useMemo(
    () => cart.filter((item) => item.storeId === currentStore.id),
    [cart, currentStore.id]
  )
  const cartTotal = storeCart.reduce((a, b) => a + b.price, 0)
  const eligibleCoupons = useMemo(
    () => availableCoupons.filter((c) => cartTotal >= c.minSpend),
    [availableCoupons, cartTotal]
  )
  const activeCoupon = eligibleCoupons.find((c) => c.id === selectedCouponId) ?? null
  const discountedTotal = liveOrders ? cartTotal : Math.round(cartTotal * memberTier.discount)
  const couponDiscount = !liveOrders && activeCoupon?.type === "cash" ? activeCoupon.amount : 0
  const finalPayTotal = storeCart.length > 0 ? Math.max(0, discountedTotal - couponDiscount) : 0
  const totalSaved = Math.max(0, cartTotal - finalPayTotal)
  const canUseBalance = member.balance >= finalPayTotal && finalPayTotal > 0
  const estimatedPoints = storeCart.length > 0 ? Math.max(10, Math.round(finalPayTotal * memberTier.multiplier)) : 0

  const pointsPreview = `可得 +${estimatedPoints} 盐晶`

  const demoCartNote = <>{totalSaved > 0 ? `已省 ¥${totalSaved} · ` : ""}{pointsPreview}</>
  const memberControls = storeCart.length > 0 && (
    <>
      <div className="flex items-center justify-between text-[#6E6050]">
        <span>{memberTier.name}（{memberTier.discountLabel}）</span>
        <span className="font-mono text-[#B53226]">
          {cartTotal > discountedTotal ? `-¥${cartTotal - discountedTotal}` : "已享积分"}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[#6E6050] shrink-0">礼券抵扣</span>
        <select
          value={activeCoupon?.id ?? ""}
          onChange={(e) => setSelectedCouponId(e.target.value || null)}
          className="max-w-[175px] h-6 px-2 rounded bg-white border border-[#DFD3BD] text-[10px] text-[#1A1715] focus:outline-none focus:border-[#B53226]"
        >
          <option value="">
            {eligibleCoupons.length > 0 ? `可选 ${eligibleCoupons.length} 张礼券` : "暂无可用礼券"}
          </option>
          {eligibleCoupons.map((c) => (
            <option key={c.id} value={c.id}>
              {c.amountLabel} · {c.title}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center justify-between gap-2 pt-0.5 cursor-pointer">
        <span className="text-[#6E6050]">
          盐引余额支付（余 ¥{Number.isInteger(member.balance) ? member.balance : member.balance.toFixed(1)}）
        </span>
        <input
          type="checkbox"
          checked={useBalancePay && canUseBalance}
          disabled={!canUseBalance}
          onChange={(e) => setUseBalancePay(e.target.checked)}
          className="accent-[#B53226]"
        />
      </label>
    </>
  )

  const handleSelectStore = (id: string) => {
    setStoreId(id)
    const nextFirst = dynamicCategories.find((c) => config.dishes.some((d) => d.storeId === id && !d.hidden && d.category === c.key))
    if (nextFirst) setCategory(nextFirst.key)
    setSearchQuery("")
    setStoreSheetOpen(false)
  }

  const toggleChip = (id: string) => {
    setSelectedChips((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleConfirmDrawer = () => {
    if (!drawerDish) return
    const chipLabels = DIETARY_CHIPS.filter((c) => selectedChips.includes(c.id)).map((c) => c.label)
    const specParts = [spice, ginger, ...chipLabels]
    setCart((prev) => [
      ...prev,
      {
        uid: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dishId: drawerDish.id,
        storeId: currentStore.id,
        name: drawerDish.name,
        photo: drawerDish.photo,
        price: drawerDish.price,
        spec: specParts.join(" · "),
      },
    ])
    setSelectedChips([])
    setDrawerDish(null)
  }

  const handleRemoveCartItem = (uid: string) => {
    if (removingUid === uid) return
    setRemovingUid(uid)
    window.setTimeout(() => {
      setCart((prev) => prev.filter((item) => item.uid !== uid))
      setRemovingUid((curr) => (curr === uid ? null : curr))
    }, 180)
  }

  const handleSubmitOrder = () => {
    if (submitting) return
    if (storeCart.length === 0) {
      if (storeDishes[0]) setDrawerDish(storeDishes[0])
      return
    }
    if (liveOrders) {
      if (!catalog || catalog.storeId !== currentStore.id) {
        showNotice("请先加载门店菜单。")
        return
      }
      const unavailable = storeCart.find(entry => !storeDishes.some(dish => dish.id === entry.dishId))
      if (unavailable) {
        showNotice(`请先移除已下架的「${unavailable.name}」。`)
        return
      }
      const prices = new Map(storeDishes.map(dish => [dish.id, dish.price]))
      if (storeCart.some(entry => entry.price !== prices.get(entry.dishId))) {
        setCart(previous => previous.map(entry => entry.storeId === currentStore.id ? { ...entry, price: prices.get(entry.dishId) ?? entry.price } : entry))
        showNotice("门店已调价，托盘金额已更新，请核对后再次呈单。")
        return
      }
      setCartSheetOpen(false)
      setCheckout({ storeId: currentStore.id, diningType: diningMode, entries: [...storeCart] })
      return
    }
    setSubmitting(true)
    setCartSheetOpen(false)
    const snapshot = [...storeCart]
    window.setTimeout(() => {
      submitOrder(snapshot, {
        couponId: activeCoupon?.id ?? null,
        useBalance: useBalancePay && canUseBalance,
      })
      setCart((prev) => prev.filter((item) => item.storeId !== currentStore.id))
      setUseBalancePay(false)
      setSubmitting(false)
    }, 260)
  }

  return (
    <div className="w-full h-[100dvh] max-w-[430px] sm:max-w-none mx-auto bg-[#F7F3EB] text-[#1A1715] relative flex flex-col overflow-hidden">
      {/* Floating Auto-Fade Toast Banner (fades at 0.5s, gone at 1.0s) */}
      {liveOrders && <LiveCheckout owner={member.id} guestName={isLoggedIn ? member.name : "访客"}
        draft={checkout} onClose={() => setCheckout(null)} onHistory={() => setSubView("orders")}
        onConfirmed={attempt => {
          const submitted = new Set(attempt.entries.map(entry => entry.uid))
          setCart(previous => previous.filter(entry => !submitted.has(entry.uid)))
        }}
        onRejected={attempt => {
          setCart(previous => [...previous, ...attempt.entries.filter(entry => !previous.some(item => item.uid === entry.uid))])
          setStoreId(attempt.body.storeId)
          setDiningMode(attempt.body.diningType)
          setSubView("menu")
          setCheckout(null)
          setMenuVersion(version => version + 1)
        }} />}
      {liveOrders && subView === "menu" && (menuError || !storeDishes.length) &&
        <div role="status" className="px-4 py-2 bg-[#FAF6EE] text-sm">
          {menuError || (catalog ? "门店暂无在售菜品。" : "正在加载门店菜单…")}
          {(menuError || catalog) && <button className="ml-2 underline" onClick={() => setMenuVersion(version => version + 1)}>刷新菜单</button>}
        </div>}
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "absolute top-[calc(0.75rem+env(safe-area-inset-top))] md:top-20 left-4 right-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-auto md:min-w-[320px] md:max-w-md z-50 px-3.5 py-2.5 rounded-full bg-[#1A1715]/90 backdrop-blur-md text-[#F7F3EB] text-[11px] md:text-xs flex items-center justify-between gap-2 shadow-lg border border-white/10 transition-all duration-500 ease-out",
            noticeFading ? "opacity-0 -translate-y-1.5 pointer-events-none" : "opacity-100 translate-y-0"
          )}
        >
          <span className="leading-snug truncate">{notice}</span>
          <button onClick={clearNotice} aria-label="关闭提示" className="text-[#C9A86A] shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== TABLET & DESKTOP TOP NAVIGATION BAR (>= 768px, hidden in Member Center) ==================== */}
      {subView !== "member-center" && (
        <header className="hidden md:flex shrink-0 h-15 lg:h-16 bg-[#FAF6EE]/95 backdrop-blur-md border-b border-[#E5DCCB] relative z-25 overflow-hidden">
          <div className="max-w-[1440px] mx-auto w-full px-4 lg:px-8 xl:px-10 flex items-center justify-between gap-2 lg:gap-4 relative z-10">
            {/* Left: Horizontal Ink-Black Calligraphy Logo & Store Switcher */}
            <div className="flex items-center gap-2 lg:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSubView("home")}
                aria-label="返回何世榴首页"
                className="flex items-center shrink-0 group py-1"
              >
                {config.brand.topLogoUrl ? (
                  <img
                    src={config.brand.topLogoUrl}
                    alt={config.brand.brandTitle}
                    className="h-7 lg:h-9 w-auto object-contain group-hover:scale-[1.03] transition-transform"
                  />
                ) : (
                  <span className="font-brush text-xl lg:text-2xl text-[#1A1715] tracking-wider">
                    {config.brand.brandTitle}
                  </span>
                )}
              </button>
              <div className="hidden lg:block h-5 w-px bg-[#DFD3BD] mx-1" />
              <button
                type="button"
                onClick={() => setStoreSheetOpen(true)}
                className="inline-flex items-center gap-1 lg:gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full bg-[#EFE8D8]/80 hover:bg-[#E5DCCB] border border-[#DFD3BD] text-[11px] lg:text-xs text-[#4C3F31] transition truncate max-w-[125px] lg:max-w-[200px]"
              >
                <MapPin className="w-3.5 h-3.5 text-[#B53226] shrink-0" />
                <span className="font-serif font-bold truncate">{currentStore.shortName}</span>
                <ChevronRight className="w-3 h-3 lg:w-3.5 lg:h-3.5 text-[#8E8173] shrink-0" />
              </button>
            </div>

            {/* Center: Sliding Dark-Lacquer Capsule Navigation */}
            <nav className="relative grid grid-cols-4 items-center p-1 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] w-[256px] lg:w-[340px] shrink-0">
              <div className="pointer-events-none absolute inset-1 z-0">
                <div
                  className="yb-dock-pill w-1/4 h-full"
                  style={{
                    transform: `translateX(${
                      subView === "home" ? 0 : subView === "menu" ? 100 : subView === "orders" ? 200 : 300
                    }%)`,
                  }}
                >
                  <div className="w-full h-full rounded-full bg-[#1A1715] shadow-md shadow-[#1A1715]/20 border border-[#C9A86A]/35" />
                </div>
              </div>
              {(
                [
                  { key: "home", label: "首页", Icon: Home },
                  { key: "menu", label: "点餐", Icon: UtensilsCrossed },
                  { key: "orders", label: "订单", Icon: ShoppingBag },
                  { key: "vip", label: "我的", Icon: User },
                ] as const
              ).map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSubView(key)}
                  className={cn(
                    "relative z-10 py-1.5 flex items-center justify-center gap-1 lg:gap-1.5 text-[11px] lg:text-xs font-serif transition-colors duration-300",
                    subView === key
                      ? "text-[#E2C285] font-bold"
                      : "text-[#6E6050] hover:text-[#1A1715]"
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>

            {/* Right: Dining Mode & QR Member Code */}
            <div className="flex items-center gap-1.5 lg:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setDiningMode(diningMode === "堂食" ? "自提" : "堂食")}
                className="px-2.5 lg:px-3.5 py-1.5 rounded-full bg-[#F2ECE0] hover:bg-[#E8DEC9] border border-[#DFD3BD] text-[11px] lg:text-xs font-serif font-bold text-[#4C3F31] transition"
              >
                {diningMode === "堂食" ? config.brand.dineInLabel : config.brand.takeoutLabel}
              </button>
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                className="inline-flex items-center gap-1 lg:gap-1.5 px-2.5 lg:px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-[11px] lg:text-xs font-serif font-bold shadow-sm hover:opacity-95 active:scale-95 transition"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>会员码</span>
              </button>
            </div>
          </div>
          <div className="wave-strip absolute bottom-0 left-0 right-0 h-1.5 opacity-25 pointer-events-none" />
        </header>
      )}

        {/* ==================== PAGE 1: 首页 ==================== */}
        {subView === "home" && (
          <HomeView
            onGoMenu={() => setSubView("menu")}
            onOpenMemberCenter={(tab) => openMemberCenter(tab)}
            onOpenStoreSheet={() => setStoreSheetOpen(true)}
          />
        )}

        {/* ==================== PAGE 2: 点餐 ==================== */}
        {subView === "menu" && (
          <div className="yb-view-enter flex-1 min-h-0 flex flex-col">
            {/* Top Full-Width Search + Store Info Row (Visually vertically centered above wave-strip) */}
            <div className="shrink-0 px-3.5 md:px-6 pt-[calc(0.75rem+env(safe-area-inset-top))] md:pt-3.5 pb-4 md:pb-5 bg-[#FAF6EE] border-b border-[#E5DCCB] relative overflow-hidden">
              <div className="max-w-[1440px] mx-auto w-full md:px-4 space-y-2 md:space-y-2.5 relative z-10">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-4">
                  {/* Search Input (Top on mobile, center/right on tablet & desktop) */}
                  <div className="flex items-center gap-1.5 h-8 md:h-9 px-3 rounded-full bg-[#F2ECE0] border border-[#E2D9C8] md:order-2 md:w-64 lg:w-80 xl:w-96 shrink-0">
                    <Search className="w-3.5 h-3.5 text-[#8E8173] shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={config.brand.searchPlaceholder}
                      className="w-full bg-transparent text-xs text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none"
                    />
                    {searchQuery && (
                      <button type="button" onClick={() => setSearchQuery("")} className="text-[#8E8173]">
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {/* Store Title (Single entry to switch store) + Dining Mode Toggle */}
                  <div className="flex items-center justify-between gap-2 md:order-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setStoreSheetOpen(true)}
                      className="text-left min-w-0"
                    >
                      <div className="flex items-center gap-1">
                        <Star className="w-3.5 h-3.5 text-[#B68B4C] fill-[#B68B4C] shrink-0" />
                        <span className="font-serif font-bold text-sm md:text-base text-[#1A1715] truncate">
                          {currentStore.name}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-[#8E8173] shrink-0" />
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDiningMode(diningMode === "堂食" ? "自提" : "堂食")}
                      className="md:hidden shrink-0 px-3 py-1 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-[11px] font-serif font-bold shadow-xs"
                    >
                      {diningMode === "堂食" ? config.brand.dineInLabel : config.brand.takeoutLabel}
                    </button>
                  </div>
                </div>
              </div>

              <div className="wave-strip absolute bottom-0 left-0 right-0 h-2.5 opacity-35 pointer-events-none" />
            </div>

            {/* Left Concave-Curve Sidebar + Center Dish Grid + Right Persistent Cart (Desktop) */}
            <div className="flex-1 min-h-0 flex relative overflow-hidden max-w-[1440px] mx-auto w-full md:border-x md:border-[#E5DCCB]/70">
              <aside
                onTouchStart={() => setSidebarExpanded(true)}
                onPointerDown={() => setSidebarExpanded(true)}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setSidebarExpanded(true)
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === "mouse") setSidebarExpanded(false)
                }}
                className={cn(
                  "yb-sidebar shrink-0 flex flex-col relative z-10 overflow-hidden",
                  sidebarExpanded && "is-expanded"
                )}
              >
                <div className="flex-1 py-3 overflow-y-auto overflow-x-hidden pb-24">
                  <div className="relative flex flex-col gap-1.5" role="tablist" aria-label="菜品分类">
                    {/* 42px item height + 6px gap = 48px exact step */}
                    <div
                      className="yb-active-pill"
                      style={{ transform: `translateY(${activeCatIndex * 48}px)` }}
                    />
                    {visibleCategories.map((c) => {
                      const active = category === c.key
                      const Icon = c.Icon
                      const count = storeDishes.filter((d) => d.category === c.key).length
                      return (
                        <button
                          key={c.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleSelectCategory(c.key)}
                          className={cn("yb-nav-item w-[calc(100%-5px)] text-left", active && "is-active")}
                        >
                          <span
                            className={cn(
                              "relative z-10 w-7 h-7 rounded-full shrink-0 flex items-center justify-center transition-all duration-300 ease-out",
                              active
                                ? "bg-[#B53226] text-[#FAF7F2] scale-105 shadow-sm shadow-[#B53226]/30"
                                : "bg-transparent text-[#6E6050] scale-100"
                            )}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                          <span className="yb-nav-label ml-2 flex flex-col leading-tight">
                            <span className="font-serif text-xs font-bold tracking-wide">{c.title}</span>
                            <span className={cn("text-[10px]", active ? "text-[#B53226]/75" : "text-[#8E8173]")}>
                              {c.sub} ({count})
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </aside>

              {/* Dish List: All Categories Linked-Scroll (1 col mobile, 2 cols desktop) */}
              <div
                key={currentStore.id}
                ref={dishScrollRef}
                onTouchStart={() => setSidebarExpanded(false)}
                onPointerDown={() => setSidebarExpanded(false)}
                onScroll={handleDishListScroll}
                className="yb-view-enter flex-1 min-w-0 h-full px-3 md:px-5 pt-0 pb-36 lg:pb-24 space-y-5 md:space-y-6 overflow-y-auto scroll-smooth"
              >
                {searchQuery.trim() ? (
                  <div className="space-y-2 md:space-y-3">
                    <div className="flex items-center justify-between px-0.5 py-1">
                      <span className="font-serif text-xs md:text-sm font-bold text-[#6E6050]">
                        搜索「{searchQuery.trim()}」
                      </span>
                      <span className="text-[10px] md:text-xs font-mono tabular-nums text-[#9A8E80]">
                        共 {searchedDishes.length} 道
                      </span>
                    </div>
                    {searchedDishes.length === 0 ? (
                      <div className="py-12 text-center text-xs text-[#8E8173]">未找到相关菜品，换个关键词试试</div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-1.5 md:gap-3">
                        {searchedDishes.map((d) => (
                          <div
                            key={d.id}
                            className="p-2.5 md:p-3 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E6DEC9] hover:border-[#B68B4C]/70 transition shadow-xs flex gap-1.5 md:gap-3 items-center relative overflow-hidden"
                          >
                            {d.inkImg && (
                              <img
                                src={d.inkImg}
                                alt=""
                                className="pointer-events-none select-none absolute -right-4 -bottom-4 w-20 opacity-[0.07]"
                              />
                            )}
                            <div className="w-20 h-20 md:w-18 md:h-18 xl:w-24 xl:h-24 rounded-t-[5px] rounded-b-none shrink-0 overflow-hidden border border-[#E2D6C1] bg-[#EFE8D8] shadow-xs flex items-center justify-center">
                              {d.photo ? (
                                <img src={d.photo} alt={d.name} className="w-full h-full object-cover" loading="lazy" />
                              ) : (
                                <UtensilsCrossed className="w-6 h-6 text-[#9A8E80]/45" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0 space-y-1 relative z-10">
                              <div className="font-serif font-bold text-sm md:text-[15px] truncate text-[#1A1715]">{d.name}</div>
                              <Badge variant="secondary" className="text-[9px] md:text-[10px] px-1.5 py-0 text-[#8E6D3B] bg-[#EFE8D8] max-w-full truncate">
                                {d.tag}
                              </Badge>
                              <p className="text-[10px] md:text-xs text-[#786D61] leading-snug line-clamp-1">{d.desc}</p>
                              <div className="pt-0.5 flex items-center justify-between gap-1">
                                <span className="font-mono tabular-nums font-bold text-sm md:text-base text-[#B53226]">
                                  ¥{d.price}
                                  <span className="text-[9px] md:text-[10px] font-sans font-normal text-[#8E8173]"> /份起</span>
                                </span>
                                <Button
                                  size="sm"
                                  className="h-6 md:h-7 px-2.5 md:px-3 rounded-full text-[10px] md:text-xs bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif hover:opacity-90 active:scale-95 transition-transform"
                                  onClick={() => setDrawerDish(d)}
                                >
                                  选规格
                                </Button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  groupedDishes.map(({ meta, dishes }) => (
                    <section
                      key={meta.key}
                      ref={(el) => {
                        sectionRefs.current[meta.key] = el
                      }}
                      className="space-y-2 md:space-y-3"
                    >
                      <div className="sticky top-0 z-20 -mx-3 md:-mx-5 px-3.5 md:px-5 pt-2.5 pb-1.5 bg-[#F7F3EB] flex items-center justify-between border-b border-[#E8DFCE]/80">
                        <span className="font-serif text-xs md:text-sm font-bold text-[#6E6050]">
                          {meta.title} · {meta.sub}
                        </span>
                        <span className="text-[10px] md:text-xs font-mono tabular-nums text-[#9A8E80]">
                          共 {dishes.length} 道
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-1.5 md:gap-3">
                        {dishes.map((d) => (
                          <div
                            key={d.id}
                            className="p-2.5 md:p-3 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E6DEC9] hover:border-[#B68B4C]/70 transition shadow-xs flex gap-1.5 md:gap-3 items-center relative overflow-hidden"
                          >
                            {d.inkImg && (
                              <img
                                src={d.inkImg}
                                alt=""
                                className="pointer-events-none select-none absolute -right-4 -bottom-4 w-20 opacity-[0.07]"
                              />
                            )}
                            <div className="w-20 h-20 md:w-18 md:h-18 xl:w-24 xl:h-24 rounded-t-[5px] rounded-b-none shrink-0 overflow-hidden border border-[#E2D6C1] bg-[#EFE8D8] shadow-xs flex items-center justify-center">
                              {d.photo ? (
                                <img src={d.photo} alt={d.name} className="w-full h-full object-cover" loading="lazy" />
                              ) : (
                                <UtensilsCrossed className="w-6 h-6 text-[#9A8E80]/45" />
                              )}
                            </div>

                            <div className="flex-1 min-w-0 space-y-1 relative z-10">
                              <div className="font-serif font-bold text-sm md:text-[15px] truncate text-[#1A1715]">{d.name}</div>
                              <Badge variant="secondary" className="text-[9px] md:text-[10px] px-1.5 py-0 text-[#8E6D3B] bg-[#EFE8D8] max-w-full truncate">
                                {d.tag}
                              </Badge>
                              <p className="text-[10px] md:text-xs text-[#786D61] leading-snug line-clamp-1">{d.desc}</p>
                              <div className="pt-0.5 flex items-center justify-between gap-1">
                                <span className="font-mono tabular-nums font-bold text-sm md:text-base text-[#B53226]">
                                  ¥{d.price}
                                  <span className="text-[9px] md:text-[10px] font-sans font-normal text-[#8E8173]"> /份起</span>
                                </span>
                                <Button
                                  size="sm"
                                  className="h-6 md:h-7 px-2.5 md:px-3 rounded-full text-[10px] md:text-xs bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif hover:opacity-90 active:scale-95 transition-transform"
                                  onClick={() => setDrawerDish(d)}
                                >
                                  选规格
                                </Button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </div>

              {/* Landscape Tablet & Desktop Persistent Right Cart Panel (>= 1024px) */}
              <aside className="hidden lg:flex lg:w-72 xl:w-80 shrink-0 flex-col bg-[#FCFBF8] border-l border-[#E5DCCB] relative overflow-hidden">
                <img
                  src="/assets/patterns/pomegranate-line.png"
                  alt=""
                  className="pointer-events-none select-none absolute -right-6 bottom-36 w-32 opacity-[0.10]"
                />
                <div className="px-4 py-3.5 border-b border-[#EFE8D8] flex items-center justify-between relative overflow-hidden">
                  <img
                    src="/assets/patterns/keyfret-crest.png"
                    alt=""
                    className="pointer-events-none select-none absolute right-10 -top-2 w-24 opacity-[0.12]"
                  />
                  <div className="relative z-10">
                    <div className="text-[10px] tracking-widest text-[#8E6D3B]">{diningMode}点单</div>
                    <div className="font-serif text-sm font-bold text-[#1A1715]">
                      点菜托盘（{storeCart.length} 道）
                    </div>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2">
                  {storeCart.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center py-10 space-y-2 text-[#8E8173]">
                      <UtensilsCrossed className="w-8 h-8 opacity-25" />
                      <div className="text-xs font-serif">托盘尚空</div>
                      <div className="text-[11px] text-[#9A8E80]">点击左侧菜品「选规格」加入托盘</div>
                    </div>
                  ) : (
                    storeCart.map((item) => (
                      <div
                        key={item.uid}
                        className={cn(
                          "p-2.5 rounded-t-[5px] rounded-b-none bg-[#F7F3EB] border border-[#E6DEC9] flex items-center justify-between gap-2 transition-all duration-200",
                          removingUid === item.uid && "opacity-0 scale-95"
                        )}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <img src={item.photo} alt={item.name} className="w-10 h-10 rounded-t-[3px] rounded-b-none object-cover shrink-0" />
                          <div className="min-w-0">
                            <div className="font-serif font-bold text-xs truncate text-[#1A1715]">{item.name}</div>
                            <div className="text-[10px] text-[#7A6F63] truncate">{item.spec}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono tabular-nums text-xs font-bold text-[#B53226]">¥{item.price}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveCartItem(item.uid)}
                            aria-label={`移除 ${item.name}`}
                            className="w-6 h-6 rounded-full hover:bg-[#FEE2E2] text-[#8E8173] hover:text-[#B53226] flex items-center justify-center transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-[#E5DCCB] bg-[#FAF6EE] space-y-2.5">
                  {!liveOrders && memberControls && (
                    <div className="space-y-1.5 text-[11px] pb-2 border-b border-[#EFE8D8]">
                      {memberControls}
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-serif text-[#6E6050]">{liveOrders ? "到店应付" : "实付"}</span>
                      {storeCart.length > 0 && (
                        <div className="text-[10px] text-[#8E6D3B]">
                          {liveOrders ? "门店原价 · 到店结算" : demoCartNote}
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      {totalSaved > 0 && (
                        <span className="text-[11px] font-mono text-[#9A8E80] line-through mr-1.5">¥{cartTotal}</span>
                      )}
                      <span className="font-serif text-lg font-bold text-[#B53226]">
                        ¥ <span className="font-mono tabular-nums">{finalPayTotal}</span>
                      </span>
                    </div>
                  </div>
                  <Button
                    disabled={submitting}
                    className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold tracking-wider shadow-md shadow-[#B53226]/25 hover:from-[#D64839] hover:to-[#B53226]"
                    onClick={handleSubmitOrder}
                  >
                    {submitting ? "落单中..." : storeCart.length > 0 ? "呈单后厨" : "快速选味点单"}
                  </Button>
                </div>
              </aside>

              {/* Floating Semi-Transparent Frosted Lacquer Cart Bar (Mobile & Portrait Tablet < 1024px) */}
              <div className="lg:hidden absolute bottom-3 left-3 right-3 md:left-14 md:right-5 z-20">
                <div className="rounded-full bg-[#1A1715]/75 backdrop-blur-md text-[#F7F3EB] pl-2.5 pr-3 py-2 shadow-xl border border-white/15 flex items-center justify-between relative overflow-hidden">
                  <img
                    src="/assets/cloud-ribbon.png"
                    alt=""
                    className="pointer-events-none select-none absolute -left-6 bottom-0 w-44 opacity-20"
                  />
                  <button
                    type="button"
                    onClick={() => storeCart.length > 0 && setCartSheetOpen((o) => !o)}
                    aria-label="查看托盘明细"
                    className="flex items-center gap-3 relative z-10 text-left"
                  >
                    <div className="w-9 h-9 rounded-full bg-[#2A231E]/80 border border-[#C9A86A]/45 text-[#E8CA8C] flex items-center justify-center font-mono tabular-nums font-bold text-sm">
                      {storeCart.length}
                    </div>
                    <div>
                      <div className="text-[10px] text-[#E2C285] tracking-wider">
                        {storeCart.length > 0
                          ? totalSaved > 0
                            ? `已享${memberTier.discountLabel}省¥${totalSaved} · 查看明细 ▴`
                            : "点击查看托盘明细 ▴"
                          : "未选购菜品"}
                      </div>
                      <div className="font-serif text-base font-bold">
                        ¥ <span className="font-mono tabular-nums">{finalPayTotal}</span>
                        {totalSaved > 0 && (
                          <span className="text-[11px] font-mono text-[#A89B8B] line-through ml-1.5">¥{cartTotal}</span>
                        )}
                      </div>
                    </div>
                  </button>
                  <Button
                    size="sm"
                    disabled={submitting}
                    className="relative z-10 rounded-full px-5 bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold tracking-wider shadow-md shadow-[#B53226]/30 hover:from-[#D64839] hover:to-[#B53226] active:scale-95 transition-transform"
                    onClick={handleSubmitOrder}
                  >
                    {submitting ? "落单中..." : "呈单后厨"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== PAGE 3: 订单列表 ==================== */}
        {subView === "orders" && (liveOrders ? <KitchenHistory owner={member.id} /> : <OrdersView />)}

        {/* ==================== PAGE 4: 我的（盐引会员） ==================== */}
        {subView === "vip" && (
          <ProfileView
            onOpenStoreSheet={() => setStoreSheetOpen(true)}
            onOpenServiceSheet={(t) => setServiceSheet(t)}
            onOpenMemberCenter={(tab, planId) => openMemberCenter(tab, planId)}
            onOpenAccountModal={(tab) => setAccountModalTab(tab ?? "profile")}
          />
        )}

        {/* ==================== PAGE 5: 盐引会员中心 ==================== */}
        {subView === "member-center" && (
          <MemberCenterView
            key={`${memberTab}-${memberPlan}`}
            initialTab={memberTab}
            initialPlan={memberPlan}
            onBack={() => setSubView(prevView)}
            onGoMenu={() => setSubView("menu")}
            onOpenStoreSheet={() => setStoreSheetOpen(true)}
            onOpenAccountModal={(tab) => setAccountModalTab(tab ?? "profile")}
          />
        )}

        {/* Half-Screen Service Page with Frosted Glass Upper Half */}
        {serviceSheet && (
          <ServiceHalfSheet type={serviceSheet} onClose={() => setServiceSheet(null)} />
        )}

        {/* Real Multi-Account Management Modal */}
        {accountModalTab && (
          <AccountModal
            initialTab={accountModalTab}
            onClose={() => setAccountModalTab(null)}
          />
        )}

        {/* ==================== OVERLAYS & SHEETS ==================== */}
        {/* Store Switcher Sheet (Bottom sheet on mobile, centered modal on desktop) */}
        {storeSheetOpen && (
          <div
            className="yb-backdrop-enter absolute inset-0 bg-black/50 backdrop-blur-[1px] z-35 flex items-end md:items-center md:justify-center md:p-6"
            onClick={(e) => e.target === e.currentTarget && setStoreSheetOpen(false)}
          >
            <div className="yb-sheet-enter w-full md:max-w-lg rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#FAF6EE] text-[#1A1715] p-5 space-y-2 border-t md:border border-[#DFD3BD] shadow-2xl max-h-[75%] md:max-h-[80vh] flex flex-col relative overflow-hidden">
              <img
                src="/assets/patterns/keyfret-crest.png"
                alt=""
                className="pointer-events-none select-none absolute right-8 -top-2 w-28 opacity-15"
              />
              <div className="flex items-center justify-between relative z-10">
                <div>
                  <div className="text-[10px] tracking-widest text-[#8E6D3B]">共 {config.stores.length} 家直营门店</div>
                  <h4 className="font-serif text-lg font-bold">选择何世榴旗下门店</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setStoreSheetOpen(false)}
                  aria-label="关闭门店选择"
                  className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-1.5 py-1 relative z-10">
                {config.stores.map((st) => {
                  const active = st.id === currentStore.id
                  const dishCount = config.dishes.filter((d) => d.storeId === st.id && !d.hidden).length
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => handleSelectStore(st.id)}
                      className={cn(
                        "w-full text-left p-3.5 rounded-t-[6px] rounded-b-none border transition flex items-center justify-between gap-3",
                        active
                          ? "border-2 border-[#B53226] bg-[#FCFBF8] shadow-sm"
                          : "border-[#E5DCCB] bg-[#F5EFE3] hover:bg-[#FCFBF8]"
                      )}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-serif font-bold text-sm">{st.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFE8D8] text-[#8E6D3B]">
                            {st.city}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#786D61] truncate">{st.tagline}</p>
                        <div className="text-[10px] text-[#8E6D3B] font-mono tabular-nums">
                          已收录 {dishCount} 道门店实拍菜品
                        </div>
                      </div>
                      <div className="shrink-0">
                        {active ? (
                          <span className="w-6 h-6 rounded-full bg-[#B53226] text-white flex items-center justify-center">
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span className="seal-stamp px-1 py-1 text-[10px] text-[#8E6D3B] font-serif">
                            {st.seal}
                          </span>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* Center QR / Member Code Modal */}
        {qrModalOpen && (
          <div
            className="yb-backdrop-enter absolute inset-0 bg-black/55 backdrop-blur-[2px] z-40 flex items-center justify-center p-6"
            onClick={(e) => e.target === e.currentTarget && setQrModalOpen(false)}
          >
            <div className="yb-view-enter w-full max-w-[300px] rounded-t-[8px] rounded-b-none bg-[#FAF6EE] border border-[#DFD3BD] p-5 text-center space-y-4 shadow-2xl relative overflow-hidden">
              <img
                src="/assets/patterns/fangsheng-line.png"
                alt=""
                className="pointer-events-none select-none absolute -right-5 -bottom-5 w-28 opacity-15"
              />
              <div className="flex items-center justify-between">
                <span className="font-serif text-sm font-bold text-[#1A1715]">盐引会员码 · 堂食核销</span>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(false)}
                  className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="p-4 rounded-t-[6px] rounded-b-none bg-white border border-[#E5DCCB] inline-flex flex-col items-center gap-2 shadow-inner">
                <QrCode className="w-36 h-36 text-[#1A1715]" strokeWidth={1.5} />
                <span className="text-[11px] font-mono tabular-nums text-[#8E6D3B]">NO. HSL-8809-2026</span>
              </div>
              <p className="text-[11px] text-[#786D61]">
                {liveOrders ? "此码用于会员功能演示。门店订单请扫描桌牌上的点餐链接或在呈单时填写桌号。" : `向侍者出示此码即可自动积分、核销礼券或同步当前桌台（${currentStore.shortName}）`}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQrModalOpen(false)
                  openMemberCenter("plans")
                }}
                className="w-full py-2 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-xs font-serif font-bold text-[#B53226] transition"
              >
                进入盐引会员中心 ›
              </button>
            </div>
          </div>
        )}

        {/* Cart Detail Sheet (Bottom sheet on mobile, centered modal on desktop) */}
        {cartSheetOpen && (
          <div
            className="yb-backdrop-enter absolute inset-0 bg-black/50 backdrop-blur-[1px] z-30 flex items-end md:items-center md:justify-center md:p-6"
            onClick={(e) => e.target === e.currentTarget && setCartSheetOpen(false)}
          >
            <div className="yb-sheet-enter w-full md:max-w-lg rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#FAF6EE] text-[#1A1715] p-5 space-y-2 border-t md:border border-[#DFD3BD] shadow-2xl max-h-[68%] md:max-h-[76vh] flex flex-col relative overflow-hidden">
              <img
                src="/assets/patterns/fangsheng-line.png"
                alt=""
                className="pointer-events-none select-none absolute right-8 -top-2 w-24 opacity-15"
              />
              <div className="flex items-center justify-between relative z-10">
                <div>
                  <div className="text-[10px] tracking-widest text-[#8E6D3B]">{currentStore.name}</div>
                  <h4 className="font-serif text-base font-bold">已选托盘明细（{storeCart.length} 道）</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setCartSheetOpen(false)}
                  aria-label="关闭托盘明细"
                  className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-2 py-1 relative z-10">
                {storeCart.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#8E8173]">托盘已清空</div>
                ) : (
                  storeCart.map((item) => (
                    <div
                      key={item.uid}
                      className={cn(
                        "p-2.5 rounded-t-[5px] rounded-b-none bg-[#FCFBF8] border border-[#E6DEC9] flex items-center justify-between gap-2 transition-all duration-200",
                        removingUid === item.uid && "opacity-0 scale-95"
                      )}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <img src={item.photo} alt={item.name} className="w-10 h-10 rounded-t-[3px] rounded-b-none object-cover shrink-0" />
                        <div className="min-w-0">
                          <div className="font-serif font-bold text-xs truncate">{item.name}</div>
                          <div className="text-[10px] text-[#7A6F63] truncate">{item.spec}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums text-xs font-bold text-[#B53226]">¥{item.price}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveCartItem(item.uid)}
                          aria-label={`移除 ${item.name}`}
                          className="w-7 h-7 rounded-full hover:bg-[#FEE2E2] text-[#8E8173] hover:text-[#B53226] flex items-center justify-center transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {!liveOrders && memberControls && (
                <div className="pt-2 border-t border-[#EFE8D8] space-y-1.5 text-[11px] relative z-10">
                  {memberControls}
                </div>
              )}
              <div className="pt-2 border-t border-[#E5DCCB] flex items-center justify-between relative z-10">
                <div>
                  <div className="font-serif text-base font-bold">
                    {liveOrders ? "到店应付" : "实付"} <span className="font-mono tabular-nums text-[#B53226]">¥{finalPayTotal}</span>
                  </div>
                  {storeCart.length > 0 && (
                    <div className="text-[10px] text-[#8E6D3B]">
                      {liveOrders ? "门店原价 · 到店结算" : demoCartNote}
                    </div>
                  )}
                </div>
                <Button
                  disabled={storeCart.length === 0 || submitting}
                  className="rounded-full px-5 bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                  onClick={handleSubmitOrder}
                >
                  确认呈单
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Flavor Customization Sheet (Bottom sheet on mobile, centered modal on desktop) */}
        {drawerDish && (
          <div
            className="yb-backdrop-enter absolute inset-0 bg-black/50 backdrop-blur-[1px] z-30 flex items-end md:items-center md:justify-center md:p-6"
            onClick={(e) => e.target === e.currentTarget && setDrawerDish(null)}
          >
            <div className="yb-sheet-enter w-full md:max-w-md rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#FAF6EE] text-[#1A1715] p-5 space-y-4 border-t md:border border-[#DFD3BD] shadow-2xl relative overflow-hidden">
              <img
                src="/assets/cloud-arch-right.png"
                alt=""
                className="pointer-events-none select-none absolute -right-6 -top-4 w-36 opacity-20 mix-blend-multiply"
              />
              <div className="flex justify-between items-start relative z-10">
                <div className="flex items-center gap-3">
                  <img
                    src={drawerDish.photo}
                    alt={drawerDish.name}
                    className="w-14 h-14 rounded-t-[5px] rounded-b-none object-cover border border-[#DFD3BD] shadow-xs"
                  />
                  <div>
                    <div className="text-[10px] tracking-widest text-[#8E6D3B]">{currentStore.shortName}</div>
                    <h4 className="font-serif text-lg font-bold">{drawerDish.name}</h4>
                    <div className="text-[11px] text-[#786D61]">{drawerDish.tag}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerDish(null)}
                  aria-label="关闭选味抽屉"
                  className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-2 relative z-10">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-serif font-bold">辣度雅调</span>
                  <span className="text-[11px] text-[#B53226] font-medium">{spice}</span>
                </div>
                <SmoothSpiceSwitcher value={spice} onChange={setSpice} />
              </div>

              <div className="space-y-2 relative z-10">
                <div className="text-xs font-serif font-bold">嫩仔姜配比</div>
                <div className="relative grid grid-cols-2 p-1 rounded-full bg-[#EFE8D8] border border-[#DFD3BD]">
                  <div
                    className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[#1A1715] shadow-sm transition-transform duration-500 ease-[cubic-bezier(0.34,0.96,0.6,0.99)]"
                    style={{ transform: ginger === "加量双倍嫩姜" ? "translateX(100%)" : "translateX(0)" }}
                  />
                  {["标准嫩仔姜", "加量双倍嫩姜"].map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGinger(g)}
                      className={cn(
                        "relative z-10 py-1.5 rounded-full text-xs font-serif font-medium transition-colors duration-300",
                        ginger === g ? "text-[#F7F3EB]" : "text-[#6E6050]"
                      )}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 relative z-10">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-serif font-bold">席间备注（可多选）</span>
                  <span className="text-[10px] text-[#8E6D3B]">已选 {selectedChips.length} 项</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DIETARY_CHIPS.map((chip) => {
                    const checked = selectedChips.includes(chip.id)
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => toggleChip(chip.id)}
                        className={cn(
                          "inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all duration-200",
                          checked
                            ? "border-[#B53226] bg-[#B53226]/10 text-[#B53226]"
                            : "border-[#DFD3BD] bg-white text-[#6E6050] hover:border-[#B68B4C]"
                        )}
                      >
                        <span
                          className={cn(
                            "inline-flex items-center justify-center overflow-hidden transition-all duration-200",
                            checked ? "w-3.5 mr-1 opacity-100" : "w-0 mr-0 opacity-0"
                          )}
                        >
                          <Check className="w-3 h-3 shrink-0" />
                        </span>
                        <span>{chip.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[#E5DCCB] relative z-10">
                <div className="font-serif text-lg font-bold text-[#B53226]">
                  ¥ <span className="font-mono tabular-nums">{drawerDish.price}</span>
                </div>
                <Button
                  className="rounded-full px-5 bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                  onClick={handleConfirmDrawer}
                >
                  加入托盘
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Paper Receipt Print Modal */}
        {lastReceipt && (
          <div className="yb-backdrop-enter absolute inset-0 bg-black/55 backdrop-blur-[2px] z-40 flex flex-col items-center justify-center p-6">
            <div className="w-full max-w-[308px]">
              <div className="h-3.5 rounded-full bg-[#1A1715] border border-[#4A4038] shadow-inner relative z-20 mx-1" />
              <div className="overflow-hidden -mt-1.5 pt-1.5 px-2.5">
                <div className="yb-receipt-paper bg-[#FAF6EE] text-[#1A1715] shadow-2xl border-x border-[#E2D9C8] px-5 pt-5 pb-4 space-y-2 relative overflow-hidden">
                  <img
                    src="/assets/patterns/pomegranate-line.png"
                    alt=""
                    className="pointer-events-none select-none absolute -right-3 bottom-8 w-24 opacity-15"
                  />
                  <div className="text-center space-y-1 border-b border-dashed border-[#D4C8B4] pb-3 relative z-10">
                    <div className="inline-flex items-center gap-1.5 text-[10px] text-[#8E6D3B] tracking-widest">
                      <ReceiptText className="w-3.5 h-3.5 text-[#B53226]" />
                      <span>{lastReceipt.storeName} · 落单凭证</span>
                    </div>
                    <div className="font-serif text-lg font-bold tracking-widest">已呈单后厨</div>
                    <div className="text-[11px] font-mono tabular-nums text-[#786D61]">
                      单号 {lastReceipt.orderNo} · {lastReceipt.time} · {lastReceipt.table}
                    </div>
                  </div>
                  <div className="space-y-2 max-h-40 overflow-y-auto text-xs relative z-10">
                    {lastReceipt.items.map((it) => (
                      <div key={it.uid} className="flex justify-between items-start gap-2">
                        <div className="min-w-0">
                          <div className="font-serif font-bold truncate">{it.name}</div>
                          <div className="text-[10px] text-[#7A6F63] truncate">{it.spec}</div>
                        </div>
                        <span className="font-mono tabular-nums text-[#B53226] shrink-0">¥{it.price}</span>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-dashed border-[#D4C8B4] pt-2.5 space-y-1 text-xs relative z-10">
                    {lastReceipt.savedAmount > 0 && (
                      <div className="flex justify-between text-[#8E6D3B]">
                        <span>会员折扣{lastReceipt.couponTitle ? " + 礼券" : ""}</span>
                        <span className="font-mono">-¥{lastReceipt.savedAmount}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center text-sm">
                      <span className="font-serif text-[#5C5145]">
                        实付合计（{lastReceipt.items.length} 道{lastReceipt.paidByBalance ? " · 余额已付" : ""}）
                      </span>
                      <span className="font-mono tabular-nums font-bold text-[#B53226]">¥{lastReceipt.total}</span>
                    </div>
                    <div className="text-[10px] text-[#2E7D5B] text-right font-mono">
                      本单已累计 +{lastReceipt.earnedPoints} 盐晶积分
                    </div>
                  </div>
                  <div className="pt-1 flex gap-2 relative z-10">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 rounded-full text-xs border-[#D8CCB8]"
                      onClick={clearReceipt}
                    >
                      继续点菜
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1 rounded-full text-xs bg-[#1A1715] text-[#E2C285] hover:bg-[#2E2824]"
                      onClick={() => {
                        clearReceipt()
                        setSubView("orders")
                      }}
                    >
                      查看订单
                    </Button>
                  </div>
                </div>
                <div className="yb-receipt-edge h-1.5 w-full" />
              </div>
            </div>
          </div>
        )}

        {/* ==================== FIXED 5-SLOT BOTTOM DOCK (Mobile < 768px) WITH CENTER ARCH ==================== */}
        <div className="md:hidden shrink-0 mt-auto bg-[#FAF6EE] border-t border-[#E5DCCB] pt-1 pb-[calc(0.45rem+env(safe-area-inset-bottom))] px-2 relative z-20">
          {/* Smooth Convex Center Arch seamlessly hugging the circular QR button */}
          <svg
            aria-hidden="true"
            viewBox="0 0 112 18"
            className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-[14px] w-[112px] h-[18px] z-0"
          >
            <path
              d="M 0,14 C 22,14 27,1.5 56,1.5 C 85,1.5 90,14 112,14 L 112,18 L 0,18 Z"
              fill="#FAF6EE"
            />
            <path
              d="M 0,14 C 22,14 27,1.5 56,1.5 C 85,1.5 90,14 112,14"
              fill="none"
              stroke="#E5DCCB"
              strokeWidth="1"
            />
          </svg>

          <div className="relative grid grid-cols-5 items-center text-[10px]">
            {/* Persistent Sliding Dark-Lacquer Capsule Indicator (0:首页, 1:点餐, 3:订单, 4:我的) */}
            <div className="pointer-events-none absolute inset-y-0 left-0 right-0 z-0">
              <div
                className="yb-dock-pill w-1/5 h-full px-1"
                style={{
                  transform: `translateX(${
                    subView === "home" ? 0 : subView === "menu" ? 100 : subView === "orders" ? 300 : 400
                  }%)`,
                }}
              >
                <div className="w-full h-full rounded-full bg-[#1A1715] shadow-md shadow-[#1A1715]/20 border border-[#C9A86A]/35" />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSubView("home")}
              className={cn(
                "relative z-10 py-1 flex flex-col items-center gap-0.5 transition-colors duration-300",
                subView === "home" ? "text-[#E2C285] font-bold" : "text-[#7A6F63]"
              )}
            >
              <Home className="w-4 h-4" />
              <span className="font-serif leading-none">首页</span>
            </button>

            <button
              type="button"
              onClick={() => setSubView("menu")}
              className={cn(
                "relative z-10 py-1 flex flex-col items-center gap-0.5 transition-colors duration-300",
                subView === "menu" ? "text-[#E2C285] font-bold" : "text-[#7A6F63]"
              )}
            >
              <UtensilsCrossed className="w-4 h-4" />
              <span className="font-serif leading-none">点餐</span>
            </button>

            {/* Center Circular Vermilion QR Button (Concentric with dock center arch) */}
            <div className="relative z-10 flex justify-center">
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                aria-label="打开盐引会员码"
                className="-mt-3.5 w-11 h-11 rounded-full bg-gradient-to-b from-[#C83E30] to-[#A6281D] text-[#FAF7F2] shadow-md shadow-[#B53226]/30 flex items-center justify-center hover:scale-105 active:scale-95 transition-transform"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6">
                  <rect x="3" y="3" width="7" height="7" rx="1.2" />
                  <rect x="14" y="3" width="7" height="7" rx="1.2" />
                  <rect x="3" y="14" width="7" height="7" rx="1.2" />
                  <rect x="5.5" y="5.5" width="2" height="2" fill="currentColor" stroke="none" />
                  <rect x="16.5" y="5.5" width="2" height="2" fill="currentColor" stroke="none" />
                  <rect x="5.5" y="16.5" width="2" height="2" fill="currentColor" stroke="none" />
                  <path d="M14 14h2.5v2.5H14z" fill="currentColor" stroke="none" />
                  <path d="M19 14h2v2h-2z" fill="currentColor" stroke="none" />
                  <path d="M14 19h2v2h-2z" fill="currentColor" stroke="none" />
                  <path d="M18.5 18.5h2.5v2.5h-2.5z" fill="currentColor" stroke="none" />
                </svg>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSubView("orders")}
              className={cn(
                "relative z-10 py-1 flex flex-col items-center gap-0.5 transition-colors duration-300",
                subView === "orders" ? "text-[#E2C285] font-bold" : "text-[#7A6F63]"
              )}
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="font-serif leading-none">订单</span>
            </button>

            <button
              type="button"
              onClick={() => setSubView("vip")}
              className={cn(
                "relative z-10 py-1 flex flex-col items-center gap-0.5 transition-colors duration-300",
                subView === "vip" || subView === "member-center" ? "text-[#E2C285] font-bold" : "text-[#7A6F63]"
              )}
            >
              <User className="w-4 h-4" />
              <span className="font-serif leading-none">我的</span>
            </button>
          </div>
        </div>
    </div>
  )
}
