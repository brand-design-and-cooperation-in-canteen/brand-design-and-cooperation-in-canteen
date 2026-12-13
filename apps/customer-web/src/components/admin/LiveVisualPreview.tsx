import { useEffect, useState } from "react"
import {
  ChevronRight,
  Crown,
  Gift,
  GripVertical,
  Home,
  MapPin,
  Monitor,
  Move,
  QrCode,
  Search,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Star,
  User,
  UtensilsCrossed,
} from "lucide-react"
import {
  reorderList,
  useCms,
  type DualCardKey,
  type HomeSectionKey,
} from "@/context/CmsContext"
import { cn } from "@/lib/utils"

export type PreviewPage = "home" | "menu" | "orders" | "vip" | "stores"
export type PreviewViewport = "desktop" | "mobile"

const BANNER_THEMES = {
  jade: "from-[#2D4739] via-[#3A5A48] to-[#23382C] border-[#4A6B57]/40",
  amber: "from-[#6E472B] via-[#845534] to-[#4A2E1B] border-[#B68B4C]/40",
  vermilion: "from-[#8F241B] via-[#B53226] to-[#6B1A13] border-[#D76A5C]/40",
  ink: "from-[#26201C] via-[#1A1715] to-[#322821] border-[#B68B4C]/35",
} as const

interface LiveVisualPreviewProps {
  defaultViewport?: PreviewViewport
  allowViewportSwitch?: boolean
  syncPage?: PreviewPage
  syncStoreId?: string
  onNotify: (msg: string) => void
  onSelectAdminTab?: (tab: "dishes" | "home" | "stores" | "brand") => void
}

type PreviewDragGroup = "dual" | "quick" | "banner" | "featured" | "section_top" | "section_bottom" | "dish"

export function LiveVisualPreview({
  defaultViewport = "desktop",
  allowViewportSwitch = true,
  syncPage,
  syncStoreId,
  onNotify,
  onSelectAdminTab,
}: LiveVisualPreviewProps) {
  const { config, updateConfig, reorderDishes } = useCms()
  const [page, setPage] = useState<PreviewPage>(syncPage ?? "home")
  const [viewport, setViewport] = useState<PreviewViewport>(defaultViewport)
  const [dragEditEnabled, setDragEditEnabled] = useState(true)
  const [previewStoreId, setPreviewStoreId] = useState<string>(() => syncStoreId ?? config.stores[0]?.id ?? "zigong-yan")

  useEffect(() => {
    if (syncPage) setPage(syncPage)
  }, [syncPage])

  useEffect(() => {
    if (syncStoreId) setPreviewStoreId(syncStoreId)
  }, [syncStoreId])

  const [dragItem, setDragItem] = useState<{ group: PreviewDragGroup; id: string } | null>(null)
  const [dragOver, setDragOver] = useState<{ group: PreviewDragGroup; id: string } | null>(null)

  const activeStore = config.stores.find((s) => s.id === previewStoreId) ?? config.stores[0]
  const storeDishes = config.dishes.filter((d) => d.storeId === activeStore?.id && !d.hidden)
  const activeQuickActions = config.home.quickActions.filter((a) => a.enabled)
  const activePromoBanners = config.home.promoBanners.filter((b) => b.enabled)
  const isDesktop = viewport === "desktop"

  const dragProps = (
    group: PreviewDragGroup,
    id: string,
    onReorder: (srcId: string, tgtId: string) => void
  ) => {
    if (!dragEditEnabled) return {}
    return {
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        e.stopPropagation()
        setDragItem({ group, id })
        e.dataTransfer.effectAllowed = "move"
        e.dataTransfer.setData("text/plain", `${group}:${id}`)
      },
      onDragOver: (e: React.DragEvent) => {
        if (dragItem?.group !== group) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = "move"
        if (dragOver?.group !== group || dragOver?.id !== id) {
          setDragOver({ group, id })
        }
      },
      onDragLeave: (e: React.DragEvent) => {
        e.stopPropagation()
        if (dragOver?.group === group && dragOver?.id === id) {
          setDragOver(null)
        }
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault()
        e.stopPropagation()
        if (dragItem && dragItem.group === group && dragItem.id !== id) {
          onReorder(dragItem.id, id)
          onNotify("已在预览画布中拖动换位，并实时同步至用户端")
        }
        setDragItem(null)
        setDragOver(null)
      },
      onDragEnd: () => {
        setDragItem(null)
        setDragOver(null)
      },
    }
  }

  const dragClass = (group: PreviewDragGroup, id: string) => {
    if (!dragEditEnabled) return ""
    return cn(
      "cursor-grab active:cursor-grabbing select-none",
      dragItem?.group === group && dragItem.id === id && "opacity-45 scale-[0.98]",
      dragOver?.group === group &&
        dragOver.id === id &&
        dragItem?.id !== id &&
        "ring-2 ring-[#B53226] ring-offset-2 ring-offset-[#F7F3EB]"
    )
  }

  const pageTabs: { key: PreviewPage; label: string; Icon: typeof Home }[] = [
    { key: "home", label: "首页", Icon: Home },
    { key: "menu", label: "点餐", Icon: UtensilsCrossed },
    { key: "stores", label: "门店", Icon: MapPin },
    { key: "orders", label: "订单", Icon: ShoppingBag },
    { key: "vip", label: "会员", Icon: User },
  ]

  return (
    <div className="w-full h-full flex flex-col gap-3">
      {/* Top Canvas Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB]">
        <div className="flex flex-wrap items-center gap-2">
          {/* Page Switcher */}
          <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD]">
            {pageTabs.map(({ key, label, Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setPage(key)}
                className={cn(
                  "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-serif font-bold transition",
                  page === key
                    ? "bg-[#1A1715] text-[#E2C285] shadow-xs"
                    : "text-[#5C5145] hover:text-[#1A1715]"
                )}
              >
                <Icon className="w-3 h-3" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Desktop / Mobile Viewport Switch */}
          {allowViewportSwitch && (
            <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD]">
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                className={cn(
                  "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-serif font-bold transition",
                  isDesktop ? "bg-[#1A1715] text-[#E2C285]" : "text-[#5C5145] hover:text-[#1A1715]"
                )}
              >
                <Monitor className="w-3 h-3" />
                <span>桌面端视图</span>
              </button>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                className={cn(
                  "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-serif font-bold transition",
                  !isDesktop ? "bg-[#1A1715] text-[#E2C285]" : "text-[#5C5145] hover:text-[#1A1715]"
                )}
              >
                <Smartphone className="w-3 h-3" />
                <span>手机端视图</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden xl:inline text-[11px] text-[#786D61]">
            {page === "home" && "直接拖动画面中的双大卡、快捷入口、资讯横幅或招牌推荐即可换位"}
            {page === "menu" && "直接拖动画面中的菜品卡片即可调整排序"}
            {page === "stores" && "实时预览门店实景图与门店切换列表"}
            {page === "orders" && "实时预览用户端订单页"}
            {page === "vip" && "实时预览用户端会员黑金卡页"}
          </span>
          <button
            type="button"
            onClick={() => setDragEditEnabled((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-serif font-bold border transition shrink-0",
              dragEditEnabled
                ? "bg-[#B53226] text-[#FAF7F2] border-[#B53226] shadow-xs"
                : "bg-[#FAF6EE] text-[#5C5145] border-[#DFD3BD]"
            )}
          >
            <Move className="w-3 h-3" />
            <span>{dragEditEnabled ? "画布拖拽：开" : "纯预览模式"}</span>
          </button>
        </div>
      </div>

      {/* Preview Canvas Frame (Desktop Full-Width or 390px Mobile Bezel) */}
      <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
        <div
          className={cn(
            "h-full bg-[#F7F3EB] flex flex-col overflow-hidden transition-all duration-300",
            isDesktop
              ? "w-full rounded-t-[8px] border border-[#DFD3BD] shadow-lg"
              : "w-[390px] max-w-full rounded-[28px] border-[6px] border-[#1A1715] shadow-2xl"
          )}
        >
          {/* Desktop Top Frosted Navigation Bar (matches Customer End desktop view) */}
          {isDesktop && (
            <div className="shrink-0 h-14 bg-[#FAF6EE]/95 border-b border-[#E5DCCB] px-5 flex items-center justify-between gap-3 relative">
              <div className="flex items-center gap-2.5 min-w-0">
                {config.brand.topLogoUrl ? (
                  <img
                    src={config.brand.topLogoUrl}
                    alt={config.brand.brandTitle}
                    className="h-7 w-auto object-contain"
                   decoding="async"  loading="lazy" />
                ) : (
                  <span className="font-brush text-xl text-[#1A1715]">{config.brand.brandTitle}</span>
                )}
                <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EFE8D8]/85 border border-[#DFD3BD] text-[11px] text-[#4C3F31]">
                  <MapPin className="w-3 h-3 text-[#B53226] shrink-0" />
                  <select
                    value={activeStore?.id}
                    onChange={(e) => setPreviewStoreId(e.target.value)}
                    className="font-serif font-bold bg-transparent focus:outline-none cursor-pointer"
                  >
                    {config.stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.shortName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-4 items-center p-1 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] w-[260px] shrink-0">
                {pageTabs
                  .filter((t) => t.key !== "stores")
                  .map(({ key, label, Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPage(key)}
                    className={cn(
                      "py-1 rounded-full flex items-center justify-center gap-1 text-[11px] font-serif transition",
                      page === key
                        ? "bg-[#1A1715] text-[#E2C285] font-bold shadow-xs"
                        : "text-[#6E6050] hover:text-[#1A1715]"
                    )}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="px-3 py-1 rounded-full bg-[#F2ECE0] border border-[#DFD3BD] text-[11px] font-serif font-bold text-[#4C3F31]">
                  {config.brand.dineInLabel}
                </span>
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-[11px] font-serif font-bold">
                  <QrCode className="w-3 h-3" />
                  <span>会员码</span>
                </span>
              </div>
            </div>
          )}

          {/* ==================== PAGE 1: 首页（支持桌面端 & 手机端直接拖拽） ==================== */}
          {page === "home" && (
            <div className="flex-1 min-h-0 overflow-y-auto bg-[#F7F3EB] pb-6">
              {/* Hero */}
              <div
                className={cn(
                  "relative text-[#FAF6EE] bg-gradient-to-br from-[#2B1F19] via-[#1C1613] to-[#3A281D] overflow-hidden",
                  isDesktop ? "px-10 pt-10 pb-16" : "px-5 pt-7 pb-7"
                )}
              >
                <img
                  src="/assets/cloud-ribbon.webp"
                  alt=""
                  className="pointer-events-none select-none absolute left-0 bottom-4 w-72 opacity-15"
                 decoding="async"  loading="lazy" />
                {activeStore?.heroPhoto && (
                  <div
                    className={cn(
                      "pointer-events-none absolute right-0 top-0 bottom-0 overflow-hidden [mask-image:linear-gradient(to_left,black_58%,transparent)]",
                      isDesktop ? "w-[420px]" : "w-44"
                    )}
                  >
                    <img
                      src={activeStore.heroPhoto}
                      alt={activeStore.name}
                      className="w-full h-full object-cover opacity-55 blur-[1.5px]"
                     decoding="async"  loading="lazy" />
                    <div className="absolute inset-0 bg-gradient-to-l from-[#231A15]/25 via-[#231A15]/45 to-[#231A15]/75" />
                  </div>
                )}
                <div
                  onClick={() => onSelectAdminTab?.("home")}
                  className="relative z-10 font-brush leading-tight select-none cursor-pointer"
                >
                  <div className={cn("text-[#FAF6EE]/95", isDesktop ? "text-[36px]" : "text-[24px]")}>
                    {config.home.heroLine1}
                  </div>
                  <div className={cn("text-[#E8C582]", isDesktop ? "text-[44px]" : "text-[30px] pl-5")}>
                    {config.home.heroLine2}
                  </div>
                </div>
                <div className="wave-strip absolute bottom-0 left-0 right-0 h-5 opacity-40 pointer-events-none" />
              </div>

              {/* Main Content Container */}
              <div className={cn("relative z-10", isDesktop ? "max-w-[960px] mx-auto px-8" : "px-3")}>
                {/* Overlapping White Card */}
                <div
                  className={cn(
                    "relative z-10 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] shadow-sm overflow-hidden",
                    isDesktop ? "-mt-9 p-6 space-y-5" : "-mt-4 p-3 space-y-2.5"
                  )}
                >
                  <img
                    src="/assets/patterns/keyfret-crest.webp"
                    alt=""
                    className="pointer-events-none select-none absolute right-6 -top-2 w-28 opacity-[0.11]"
                   decoding="async"  loading="lazy" />
                  {/* Greeting Strip */}
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#EFE8D8] relative z-10">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={cn(
                          "rounded-full bg-[#1A1715] text-[#E2C285] border border-[#B68B4C]/60 flex items-center justify-center font-brush shrink-0",
                          isDesktop ? "w-10 h-10 text-xl" : "w-7 h-7 text-sm"
                        )}
                      >
                        何
                      </div>
                      <div className="min-w-0">
                        <div className={cn("font-sans font-bold text-[#1A1715] truncate", isDesktop ? "text-sm" : "text-[11px]")}>
                          Hi 林先生 · 传世盐督 V4 ›
                        </div>
                        <div className="text-[11px] text-[#8E6D3B]">当前：{activeStore?.shortName} ▾</div>
                      </div>
                    </div>
                    <div className={cn("flex items-center text-[#6E6050] shrink-0 font-mono", isDesktop ? "gap-5 text-xs" : "gap-2 text-[10px]")}>
                      <span>余额 <strong className="text-[#1A1715]">1980</strong></span>
                      <span>积分 <strong className="text-[#1A1715]">3130</strong></span>
                      <span>礼券 <strong className="text-[#B53226]">6</strong></span>
                    </div>
                  </div>

                  {/* Main Card Sections (Draggable Dual Cards & Quick Strip) */}
                  {config.home.sectionOrder
                    .filter((k) => k === "dual_cards" || k === "quick_actions")
                    .map((sectionKey) => {
                      if (sectionKey === "dual_cards") {
                        return (
                          <div
                            key="dual_cards"
                            {...dragProps("section_top", "dual_cards", (src, tgt) => {
                              updateConfig((prev) => {
                                const f = prev.home.sectionOrder.indexOf(src as HomeSectionKey)
                                const t = prev.home.sectionOrder.indexOf(tgt as HomeSectionKey)
                                return { ...prev, home: { ...prev.home, sectionOrder: reorderList(prev.home.sectionOrder, f, t) } }
                              })
                            })}
                            className={cn(
                              "rounded-t-[6px] transition relative z-10",
                              dragEditEnabled && "p-1 -m-1 border border-dashed border-transparent hover:border-[#B68B4C]/70",
                              dragClass("section_top", "dual_cards")
                            )}
                          >
                            <div className={cn("grid grid-cols-2", isDesktop ? "gap-4" : "gap-1.5")}>
                              {config.home.dualCardOrder.map((cardKey) =>
                                cardKey === "order" ? (
                                  <div
                                    key="order"
                                    {...dragProps("dual", "order", (src, tgt) => {
                                      updateConfig((prev) => {
                                        const f = prev.home.dualCardOrder.indexOf(src as DualCardKey)
                                        const t = prev.home.dualCardOrder.indexOf(tgt as DualCardKey)
                                        return {
                                          ...prev,
                                          home: { ...prev.home, dualCardOrder: reorderList(prev.home.dualCardOrder, f, t) },
                                        }
                                      })
                                    })}
                                    className={cn(
                                      "rounded-t-[5px] bg-[#F7F3EB] border border-[#E6DEC9] flex items-center justify-between gap-2 relative overflow-hidden transition",
                                      isDesktop ? "p-6" : "p-2.5",
                                      dragEditEnabled && "hover:border-[#B53226]/70",
                                      dragClass("dual", "order")
                                    )}
                                  >
                                    {dragEditEnabled && (
                                      <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FAF6EE]/90 border border-[#DFD3BD] text-[9px] text-[#8E6D3B] font-serif">
                                        <GripVertical className="w-2.5 h-2.5" />
                                        拖动
                                      </span>
                                    )}
                                    <div className="flex items-start gap-2 relative z-10">
                                      <span
                                        className={cn(
                                          "font-brush tracking-widest writing-vertical text-[#1A1715] leading-none",
                                          isDesktop ? "text-[34px]" : "text-[22px]"
                                        )}
                                      >
                                        {config.home.orderCard.title}
                                      </span>
                                      <span
                                        className={cn(
                                          "text-[#786D61] writing-vertical leading-tight pt-0.5",
                                          isDesktop ? "text-xs" : "text-[9px]"
                                        )}
                                      >
                                        {config.home.orderCard.subtitle}
                                      </span>
                                    </div>
                                    {config.home.orderCard.photo ? (
                                      <img
                                        src={config.home.orderCard.photo}
                                        alt=""
                                        className={cn(
                                          "rounded-full object-cover border-2 border-[#E2D6C1] shadow-sm shrink-0 pointer-events-none",
                                          isDesktop ? "w-22 h-22" : "w-12 h-12"
                                        )}
                                       decoding="async"  loading="lazy" />
                                    ) : (
                                      <div className="w-16 h-16 rounded-full bg-[#EFE8D8] flex items-center justify-center text-[#8E6D3B] shrink-0">
                                        <UtensilsCrossed className="w-6 h-6" />
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div
                                    key="benefit"
                                    {...dragProps("dual", "benefit", (src, tgt) => {
                                      updateConfig((prev) => {
                                        const f = prev.home.dualCardOrder.indexOf(src as DualCardKey)
                                        const t = prev.home.dualCardOrder.indexOf(tgt as DualCardKey)
                                        return {
                                          ...prev,
                                          home: { ...prev.home, dualCardOrder: reorderList(prev.home.dualCardOrder, f, t) },
                                        }
                                      })
                                    })}
                                    className={cn(
                                      "rounded-t-[5px] bg-[#F7F3EB] border border-[#E6DEC9] flex items-center justify-between gap-2 relative overflow-hidden transition",
                                      isDesktop ? "p-6" : "p-2.5",
                                      dragEditEnabled && "hover:border-[#B53226]/70",
                                      dragClass("dual", "benefit")
                                    )}
                                  >
                                    {dragEditEnabled && (
                                      <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FAF6EE]/90 border border-[#DFD3BD] text-[9px] text-[#8E6D3B] font-serif">
                                        <GripVertical className="w-2.5 h-2.5" />
                                        拖动
                                      </span>
                                    )}
                                    <div className="flex items-start gap-2 relative z-10">
                                      <span
                                        className={cn(
                                          "font-brush tracking-widest writing-vertical text-[#B53226] leading-none",
                                          isDesktop ? "text-[34px]" : "text-[22px]"
                                        )}
                                      >
                                        {config.home.benefitCard.title}
                                      </span>
                                      <span
                                        className={cn(
                                          "text-[#786D61] writing-vertical leading-tight pt-0.5",
                                          isDesktop ? "text-xs" : "text-[9px]"
                                        )}
                                      >
                                        {config.home.benefitCard.subtitle}
                                      </span>
                                    </div>
                                    {config.home.benefitCard.photo ? (
                                      <img
                                        src={config.home.benefitCard.photo}
                                        alt=""
                                        className={cn(
                                          "rounded-full object-cover border-2 border-[#E2D6C1] shadow-sm shrink-0 pointer-events-none",
                                          isDesktop ? "w-22 h-22" : "w-12 h-12"
                                        )}
                                       decoding="async"  loading="lazy" />
                                    ) : (
                                      <div
                                        className={cn(
                                          "rounded-full bg-[#C83E30]/15 border border-[#DFD3BD] flex items-center justify-center text-[#B53226] shrink-0",
                                          isDesktop ? "w-18 h-18" : "w-11 h-11"
                                        )}
                                      >
                                        <Gift className={isDesktop ? "w-8 h-8" : "w-5 h-5"} />
                                      </div>
                                    )}
                                  </div>
                                )
                              )}
                            </div>
                          </div>
                        )
                      }

                      if (activeQuickActions.length === 0) return null
                      return (
                        <div
                          key="quick_actions"
                          {...dragProps("section_top", "quick_actions", (src, tgt) => {
                            updateConfig((prev) => {
                              const f = prev.home.sectionOrder.indexOf(src as HomeSectionKey)
                              const t = prev.home.sectionOrder.indexOf(tgt as HomeSectionKey)
                              return { ...prev, home: { ...prev.home, sectionOrder: reorderList(prev.home.sectionOrder, f, t) } }
                            })
                          })}
                          className={cn(
                            "grid divide-x divide-[#EFE8D8] pt-1 text-center rounded-t-[5px] transition relative z-10",
                            dragEditEnabled && "border border-dashed border-transparent hover:border-[#B68B4C]/70",
                            dragClass("section_top", "quick_actions")
                          )}
                          style={{ gridTemplateColumns: `repeat(${activeQuickActions.length}, minmax(0, 1fr))` }}
                        >
                          {activeQuickActions.map((act) => {
                            const Icon = act.actionType === "notice" ? Crown : act.actionType === "member" ? Sparkles : MapPin
                            return (
                              <div
                                key={act.id}
                                {...dragProps("quick", act.id, (src, tgt) => {
                                  updateConfig((prev) => {
                                    const f = prev.home.quickActions.findIndex((a) => a.id === src)
                                    const t = prev.home.quickActions.findIndex((a) => a.id === tgt)
                                    return {
                                      ...prev,
                                      home: { ...prev.home, quickActions: reorderList(prev.home.quickActions, f, t) },
                                    }
                                  })
                                })}
                                className={cn(
                                  "px-2 py-1.5 space-y-1 rounded transition relative",
                                  dragEditEnabled && "hover:bg-[#F7F3EB]",
                                  dragClass("quick", act.id)
                                )}
                              >
                                <Icon className={cn("mx-auto text-[#B68B4C]", isDesktop ? "w-6 h-6" : "w-4 h-4")} />
                                <div className={cn("font-serif font-bold text-[#1A1715]", isDesktop ? "text-sm" : "text-[11px]")}>
                                  {act.title}
                                </div>
                                <div className={cn("text-[#8E8173] truncate", isDesktop ? "text-xs" : "text-[9px]")}>
                                  {act.subtitle}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )
                    })}
                </div>

                {/* Lower Sections: Promo Banners & Desktop Featured (Draggable sections + draggable inner cards!) */}
                <div className="pt-4 space-y-4">
                  {config.home.sectionOrder
                    .filter((k) => k === "promo_banners" || k === "desktop_featured")
                    .map((sectionKey) => {
                      if (sectionKey === "promo_banners") {
                        if (activePromoBanners.length === 0) return null
                        return (
                          <div
                            key="promo_banners"
                            {...dragProps("section_bottom", "promo_banners", (src, tgt) => {
                              updateConfig((prev) => {
                                const f = prev.home.sectionOrder.indexOf(src as HomeSectionKey)
                                const t = prev.home.sectionOrder.indexOf(tgt as HomeSectionKey)
                                return { ...prev, home: { ...prev.home, sectionOrder: reorderList(prev.home.sectionOrder, f, t) } }
                              })
                            })}
                            className={cn(
                              "grid transition rounded-t-[6px]",
                              isDesktop ? "grid-cols-2 gap-4" : "grid-cols-1 gap-2",
                              dragEditEnabled && "p-1 -m-1 border border-dashed border-transparent hover:border-[#B68B4C]/70",
                              dragClass("section_bottom", "promo_banners")
                            )}
                          >
                            {activePromoBanners.map((b) => (
                              <div
                                key={b.id}
                                {...dragProps("banner", b.id, (src, tgt) => {
                                  updateConfig((prev) => {
                                    const f = prev.home.promoBanners.findIndex((x) => x.id === src)
                                    const t = prev.home.promoBanners.findIndex((x) => x.id === tgt)
                                    return {
                                      ...prev,
                                      home: { ...prev.home, promoBanners: reorderList(prev.home.promoBanners, f, t) },
                                    }
                                  })
                                })}
                                className={cn(
                                  `w-full rounded-t-[6px] overflow-hidden relative flex items-center justify-between px-5 bg-gradient-to-r ${BANNER_THEMES[b.theme] ?? BANNER_THEMES.jade} text-[#FAF6EE] shadow-sm border transition`,
                                  isDesktop ? "h-28" : "h-20",
                                  dragClass("banner", b.id)
                                )}
                              >
                                {b.photo && (
                                  <img
                                    src={b.photo}
                                    alt={b.title}
                                    className="absolute right-0 top-0 h-full w-44 object-cover [mask-image:linear-gradient(to_left,black_55%,transparent)] pointer-events-none"
                                   decoding="async"  loading="lazy" />
                                )}
                                <div className="relative z-10 space-y-1">
                                  <div className={cn("font-sans font-bold tracking-wider flex items-center gap-1", isDesktop ? "text-lg" : "text-sm")}>
                                    {dragEditEnabled && <GripVertical className="w-4 h-4 opacity-75" />}
                                    <span>{b.title}</span>
                                  </div>
                                  <div className={cn("text-[#FAF6EE]/85", isDesktop ? "text-xs" : "text-[10px]")}>
                                    {b.subtitle}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )
                      }

                      if (!isDesktop || !config.home.showDesktopFeatured || config.home.desktopFeatured.length === 0) {
                        return null
                      }
                      return (
                        <div
                          key="desktop_featured"
                          {...dragProps("section_bottom", "desktop_featured", (src, tgt) => {
                            updateConfig((prev) => {
                              const f = prev.home.sectionOrder.indexOf(src as HomeSectionKey)
                              const t = prev.home.sectionOrder.indexOf(tgt as HomeSectionKey)
                              return { ...prev, home: { ...prev.home, sectionOrder: reorderList(prev.home.sectionOrder, f, t) } }
                            })
                          })}
                          className={cn(
                            "space-y-3 rounded-t-[6px] transition",
                            dragEditEnabled && "p-1 -m-1 border border-dashed border-transparent hover:border-[#B68B4C]/70",
                            dragClass("section_bottom", "desktop_featured")
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-serif text-base font-bold text-[#1A1715] flex items-center gap-1">
                              {dragEditEnabled && <GripVertical className="w-4 h-4 text-[#9A8E80]" />}
                              <span>{config.home.desktopFeaturedTitle}</span>
                            </span>
                            <span className="text-xs font-serif text-[#B53226]">浏览全部菜品 ›</span>
                          </div>
                          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                            {config.home.desktopFeatured.map((dish) => (
                              <div
                                key={dish.id}
                                {...dragProps("featured", dish.id, (src, tgt) => {
                                  updateConfig((prev) => {
                                    const f = prev.home.desktopFeatured.findIndex((x) => x.id === src)
                                    const t = prev.home.desktopFeatured.findIndex((x) => x.id === tgt)
                                    return {
                                      ...prev,
                                      home: { ...prev.home, desktopFeatured: reorderList(prev.home.desktopFeatured, f, t) },
                                    }
                                  })
                                })}
                                className={cn(
                                  "p-3.5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] flex items-center gap-3 relative overflow-hidden transition",
                                  dragEditEnabled && "hover:border-[#B53226]/70",
                                  dragClass("featured", dish.id)
                                )}
                              >
                                {dragEditEnabled && (
                                  <GripVertical className="w-3.5 h-3.5 text-[#B5A99B] absolute top-2 right-2" />
                                )}
                                {dish.photo ? (
                                  <img
                                    src={dish.photo}
                                    alt={dish.name}
                                    className="w-18 h-18 rounded-t-[5px] object-cover border border-[#E2D6C1] shrink-0 pointer-events-none"
                                   decoding="async"  loading="lazy" />
                                ) : (
                                  <div className="w-18 h-18 rounded-t-[5px] bg-[#EFE8D8] shrink-0 flex items-center justify-center text-[#9A8E80]">
                                    <UtensilsCrossed className="w-5 h-5 opacity-45" />
                                  </div>
                                )}
                                <div className="min-w-0 space-y-1">
                                  <div className="font-serif font-bold text-sm text-[#1A1715] truncate">{dish.name}</div>
                                  <div className="text-xs text-[#786D61] truncate">{dish.desc}</div>
                                  <div className="font-mono text-sm font-bold text-[#B53226]">¥{dish.price}</div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                </div>

                {/* Footer */}
                <div className="mt-6 flex flex-col items-center gap-1.5 text-xs text-[#9A8E80]">
                  <img src="/assets/patterns/wave-cliff-line.webp" alt="" className="w-28 opacity-20 pointer-events-none"  decoding="async"  loading="lazy" />
                  <span>{config.brand.footerText}</span>
                </div>
              </div>
            </div>
          )}

          {/* ==================== PAGE 2: 点餐（桌面双列 / 手机单列，直接拖动菜品排序） ==================== */}
          {page === "menu" && (
            <div className="flex-1 min-h-0 flex flex-col bg-[#F7F3EB]">
              <div className="shrink-0 px-4 py-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Star className="w-3.5 h-3.5 text-[#B68B4C] fill-[#B68B4C] shrink-0" />
                  <select
                    value={activeStore?.id}
                    onChange={(e) => setPreviewStoreId(e.target.value)}
                    className="font-serif font-bold text-sm text-[#1A1715] bg-transparent focus:outline-none"
                  >
                    {config.stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#F2ECE0] border border-[#E2D9C8] text-xs text-[#9A8E80] w-56">
                  <Search className="w-3.5 h-3.5" />
                  <span className="truncate">{config.brand.searchPlaceholder}</span>
                </div>
              </div>

              <div className="flex-1 min-h-0 flex overflow-hidden">
                <div className="w-11 shrink-0 bg-[#EBE3D5] py-3 flex flex-col items-center gap-2.5">
                  {config.categories.filter((c) => storeDishes.some((d) => d.category === c.key)).map((c, idx) => (
                    <div
                      key={c.key}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-serif font-bold",
                        idx === 0 ? "bg-[#B53226] text-[#FAF7F2]" : "text-[#6E6050]"
                      )}
                      title={c.title}
                    >
                      {c.title.slice(0, 1)}
                    </div>
                  ))}
                </div>

                <div className="flex-1 min-w-0 overflow-y-auto px-4 pb-16 space-y-4">
                  {config.categories.map((cat) => {
                    const dishesInCat = storeDishes.filter((d) => d.category === cat.key)
                    if (dishesInCat.length === 0) return null
                    return (
                      <div key={cat.key} className="space-y-2">
                        <div className="sticky top-0 z-20 -mx-4 px-4 py-2 bg-[#F7F3EB] border-b border-[#E8DFCE]/80 flex items-center justify-between">
                          <span className="font-serif text-xs font-bold text-[#6E6050]">
                            {cat.title} · {cat.sub}
                          </span>
                          <span className="text-[11px] font-mono text-[#9A8E80]">共 {dishesInCat.length} 道</span>
                        </div>
                        <div className={cn("grid gap-2.5", isDesktop ? "grid-cols-2" : "grid-cols-1")}>
                          {dishesInCat.map((d) => (
                            <div
                              key={d.id}
                              {...dragProps("dish", d.id, reorderDishes)}
                              className={cn(
                                "p-2.5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E6DEC9] flex gap-2.5 items-center relative transition",
                                dragEditEnabled && "hover:border-[#B53226]/70",
                                dragClass("dish", d.id)
                              )}
                            >
                              {dragEditEnabled && <GripVertical className="w-4 h-4 text-[#B5A99B] shrink-0" />}
                              <div className="w-16 h-16 rounded-t-[5px] shrink-0 bg-[#EFE8D8] border border-[#E2D6C1] overflow-hidden flex items-center justify-center">
                                {d.photo ? (
                                  <img src={d.photo} alt={d.name} className="w-full h-full object-cover pointer-events-none"  decoding="async"  loading="lazy" />
                                ) : (
                                  <UtensilsCrossed className="w-5 h-5 text-[#9A8E80]/45" />
                                )}
                              </div>
                              <div className="flex-1 min-w-0 space-y-1">
                                <div className="font-serif font-bold text-sm text-[#1A1715] truncate">{d.name}</div>
                                <div className="text-[10px] text-[#786D61] truncate">{d.desc}</div>
                                <div className="flex items-center justify-between">
                                  <span className="font-mono font-bold text-sm text-[#B53226]">¥{d.price}</span>
                                  <span className="px-2.5 py-0.5 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-[10px] font-serif">
                                    选规格
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ==================== PAGE 2.5: 门店（实景头图 + 门店切换弹窗预览） ==================== */}
          {page === "stores" && (
            <div className="flex-1 min-h-0 overflow-y-auto bg-[#F7F3EB] pb-6">
              {/* Selected Store Hero Photo Preview */}
              <div className="relative h-36 px-5 py-5 text-[#FAF6EE] bg-gradient-to-br from-[#2B1F19] via-[#1C1613] to-[#3A281D] overflow-hidden flex flex-col justify-end">
                {activeStore?.heroPhoto && (
                  <img
                    src={activeStore.heroPhoto}
                    alt={activeStore.name}
                    className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-55"
                   decoding="async"  loading="lazy" />
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1C1613]/90 via-[#1C1613]/35 to-transparent" />
                <div className="relative z-10 space-y-0.5">
                  <div className="text-[10px] text-[#E2C285] font-serif">{activeStore?.city} · {activeStore?.tableLabel}</div>
                  <div className="font-serif text-base font-bold">{activeStore?.name}</div>
                  <div className="text-[10px] text-[#FAF6EE]/80 truncate">{activeStore?.welcome}</div>
                </div>
              </div>

              {/* Store Switcher List Preview */}
              <div className={cn("p-3.5 space-y-2", isDesktop && "max-w-2xl mx-auto")}>
                <div className="flex items-center justify-between">
                  <span className="font-serif text-xs font-bold text-[#1A1715]">选择何世榴旗下门店</span>
                  <span className="text-[10px] text-[#8E6D3B]">共 {config.stores.length} 家</span>
                </div>
                {config.stores.map((st) => {
                  const active = st.id === activeStore?.id
                  const dishCount = config.dishes.filter((d) => d.storeId === st.id && !d.hidden).length
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPreviewStoreId(st.id)}
                      className={cn(
                        "w-full text-left p-3 rounded-t-[6px] border transition flex items-center justify-between gap-2.5",
                        active
                          ? "border-2 border-[#B53226] bg-[#FCFBF8] shadow-xs"
                          : "border-[#E5DCCB] bg-[#F5EFE3] hover:bg-[#FCFBF8]"
                      )}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-serif font-bold text-xs text-[#1A1715] truncate">{st.name}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#EFE8D8] text-[#8E6D3B] shrink-0">
                            {st.city}
                          </span>
                        </div>
                        <p className="text-[10px] text-[#786D61] truncate">{st.tagline}</p>
                        <div className="text-[10px] font-mono text-[#8E6D3B]">已收录 {dishCount} 道菜品</div>
                      </div>
                      {st.heroPhoto && (
                        <img
                          src={st.heroPhoto}
                          alt={st.name}
                          className="w-12 h-12 rounded-t-[4px] object-cover border border-[#DFD3BD] shrink-0"
                         decoding="async"  loading="lazy" />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* ==================== PAGE 3: 订单 ==================== */}
          {page === "orders" && (
            <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#F7F3EB]">
              <div className={cn("space-y-3", isDesktop && "max-w-2xl mx-auto")}>
                <div className="font-serif text-base font-bold text-[#1A1715]">出品进度与订单</div>
                <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3 shadow-xs">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-serif font-bold text-[#1A1715]">{activeStore?.name}</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E7F3EC] text-[#2E7D5B] text-xs font-serif">已完成</span>
                  </div>
                  <div className="text-xs text-[#8E8173] font-mono">HSL-2025 · 堂食 · {activeStore?.tableLabel}</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {storeDishes.slice(0, 2).map((d) => (
                      <div key={d.id} className="flex items-center gap-2 bg-[#F7F3EB] border border-[#E8DFCE] p-2 rounded-t-[4px] min-w-0">
                        {d.photo && <img src={d.photo} alt="" className="w-10 h-10 rounded object-cover shrink-0"  decoding="async"  loading="lazy" />}
                        <span className="text-xs font-serif truncate">{d.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== PAGE 4: 我的（黑金会员卡预览） ==================== */}
          {page === "vip" && (
            <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#F7F3EB]">
              <div className={cn("grid gap-4", isDesktop ? "max-w-4xl mx-auto grid-cols-12" : "grid-cols-1")}>
                <div className={cn("space-y-3", isDesktop && "col-span-5")}>
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-[#1A1715] text-[#E2C285] border-2 border-[#B68B4C]/60 flex items-center justify-center font-serif font-bold text-lg">
                      何
                    </div>
                    <div>
                      <div className="font-serif text-base font-bold text-[#1A1715]">林先生 · 传世盐督 V4</div>
                      <div className="text-xs font-mono text-[#8E8173]">138****6486</div>
                    </div>
                  </div>

                  <div
                    onClick={() => onSelectAdminTab?.("brand")}
                    className="rounded-t-[6px] p-5 bg-gradient-to-br from-[#231E1A] via-[#171412] to-[#2C2318] text-[#F5EFE4] border border-[#B68B4C]/50 shadow-lg relative overflow-hidden space-y-4 cursor-pointer"
                  >
                    {config.memberUi.cardBgImage && (
                      <img
                        src={config.memberUi.cardBgImage}
                        alt=""
                        className="pointer-events-none absolute right-0 top-0 h-full w-40 object-cover opacity-30 mix-blend-lighten [mask-image:linear-gradient(to_left,black_45%,transparent)]"
                       decoding="async"  loading="lazy" />
                    )}
                    <div className="relative z-10">
                      <div className="font-serif text-base font-bold text-[#E2C285] flex items-center gap-1">
                        <span>{config.memberUi.cardTitle}</span>
                        <ChevronRight className="w-4 h-4" />
                      </div>
                      <div className="text-xs font-mono text-[#A89B8B] mt-0.5">
                        NO. HSL-8809-2026 · {config.memberUi.centerTitle}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 text-center pt-1 relative z-10">
                      <div>
                        <div className="font-mono font-bold text-base">6</div>
                        <div className="text-[11px] text-[#A89B8B]">礼券</div>
                      </div>
                      <div>
                        <div className="font-mono font-bold text-base">1980</div>
                        <div className="text-[11px] text-[#A89B8B]">余额</div>
                      </div>
                      <div>
                        <div className="font-mono font-bold text-base text-[#E2C285]">3130</div>
                        <div className="text-[11px] text-[#A89B8B]">积分</div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className={cn("space-y-3", isDesktop && "col-span-7")}>
                  <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-2.5">
                    <div className="font-serif text-sm font-bold text-[#1A1715]">会员尊享权益</div>
                    <div className="grid grid-cols-4 gap-2 text-center text-xs text-[#5C5145]">
                      <div className="py-3 rounded bg-[#F7F3EB]">升级礼券</div>
                      <div className="py-3 rounded bg-[#F7F3EB]">专享价</div>
                      <div className="py-3 rounded bg-[#F7F3EB]">伴手礼</div>
                      <div className="py-3 rounded bg-[#F7F3EB]">最新活动</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Mobile Bottom Dock (only shown in Mobile viewport) */}
          {!isDesktop && (
            <div className="shrink-0 bg-[#FAF6EE] border-t border-[#E5DCCB] px-2 pt-1 pb-2 relative">
              <div className="grid grid-cols-5 items-center text-[10px]">
                {(
                  [
                    { key: "home", label: "首页", Icon: Home },
                    { key: "menu", label: "点餐", Icon: UtensilsCrossed },
                  ] as const
                ).map(({ key, label, Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPage(key)}
                    className={cn(
                      "py-1 rounded-full flex flex-col items-center gap-0.5 transition",
                      page === key ? "bg-[#1A1715] text-[#E2C285] font-bold" : "text-[#7A6F63]"
                    )}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="font-serif leading-none">{label}</span>
                  </button>
                ))}
                <div className="flex justify-center">
                  <div className="-mt-3 w-9 h-9 rounded-full bg-gradient-to-b from-[#C83E30] to-[#A6281D] text-[#FAF7F2] shadow flex items-center justify-center">
                    <QrCode className="w-4 h-4" />
                  </div>
                </div>
                {(
                  [
                    { key: "orders", label: "订单", Icon: ShoppingBag },
                    { key: "vip", label: "我的", Icon: User },
                  ] as const
                ).map(({ key, label, Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPage(key)}
                    className={cn(
                      "py-1 rounded-full flex flex-col items-center gap-0.5 transition",
                      page === key ? "bg-[#1A1715] text-[#E2C285] font-bold" : "text-[#7A6F63]"
                    )}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="font-serif leading-none">{label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
