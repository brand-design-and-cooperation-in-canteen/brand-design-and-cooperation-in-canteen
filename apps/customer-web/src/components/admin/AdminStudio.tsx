import { useMemo, useRef, useState } from "react"
import {
  Check,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  Home,
  LayoutTemplate,
  Lock,
  LogOut,
  Megaphone,
  Palette,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Sparkles,
  Store,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  BUILTIN_INK_MOTIFS,
  BUILTIN_STORE_PHOTOS,
  reorderList,
  useCms,
  type CategoryIconName,
  type CmsDish,
  type CmsStoreInfo,
  type DualCardKey,
  type HomePromoBanner,
  type HomeSectionKey,
} from "@/context/CmsContext"
import { ImageFieldEditor } from "@/components/admin/ImageFieldEditor"
import { LiveVisualPreview } from "@/components/admin/LiveVisualPreview"
import { cn } from "@/lib/utils"

type AdminTab = "canvas" | "promo" | "dishes" | "home" | "stores" | "brand" | "sync"

const ADMIN_PASSCODE = "hsl2026"
const ADMIN_AUTH_SESSION_KEY = "heshiliu_admin_unlocked_v1"

const CATEGORY_ICON_CHOICES: { key: CategoryIconName; label: string }[] = [
  { key: "crown", label: "皇冠（招牌）" },
  { key: "flame", label: "火焰（热炒）" },
  { key: "soup", label: "炖盅（烧煨）" },
  { key: "coffee", label: "茶饮（汤点）" },
  { key: "sparkles", label: "星耀（新品）" },
  { key: "utensils", label: "餐具（常规）" },
]

const THEME_LABELS: Record<HomePromoBanner["theme"], string> = {
  jade: "竹青绿",
  amber: "琥珀棕",
  vermilion: "灶火红",
  ink: "乌漆黑",
}

export function AdminStudio() {
  const {
    config,
    updateConfig,
    addDish,
    updateDish,
    deleteDish,
    reorderDishes,
    addStore,
    updateStore,
    deleteStore,
    reorderStores,
    addCategory,
    deleteCategory,
    reorderCategories,
    resetToDefaults,
    exportConfigJson,
    importConfigJson,
  } = useCms()

  const [unlocked, setUnlocked] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(ADMIN_AUTH_SESSION_KEY) === "1"
    } catch {
      return false
    }
  })
  const [passInput, setPassInput] = useState(ADMIN_PASSCODE)
  const [authError, setAuthError] = useState("")

  const [activeTab, setActiveTab] = useState<AdminTab>("canvas")
  const [sidebarExpanded, setSidebarExpanded] = useState(false)
  const [showPreview, setShowPreview] = useState(true)
  const [toast, setToast] = useState<string | null>(null)

  // Dishes filter & modal state (always scoped to a selected store first)
  const [filterStoreId, setFilterStoreId] = useState<string>(() => config.stores[0]?.id ?? "zigong-yan")
  const [filterCat, setFilterCat] = useState<string>("all")
  const [dishSearch, setDishSearch] = useState("")
  const [editingDish, setEditingDish] = useState<CmsDish | null>(null)
  const [isNewDish, setIsNewDish] = useState(false)
  const [showNewCatForm, setShowNewCatForm] = useState(false)
  const [newCatTitle, setNewCatTitle] = useState("")
  const [newCatSub, setNewCatSub] = useState("")
  const [newCatIcon, setNewCatIcon] = useState<CategoryIconName>("sparkles")

  // Store editor state
  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => config.stores[0]?.id ?? "zigong-yan")

  // Drag-and-drop reordering state (shared across dishes, home blocks, categories, and stores)
  type DragGroup = "dish" | "category" | "dual" | "quick" | "banner" | "featured" | "store" | "section_top" | "section_bottom"
  const [dragItem, setDragItem] = useState<{ group: DragGroup; id: string } | null>(null)
  const [dragOverItem, setDragOverItem] = useState<{ group: DragGroup; id: string } | null>(null)

  const makeDragProps = (group: DragGroup, id: string, onReorder: (sourceId: string, targetId: string) => void) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION") {
        e.preventDefault()
        return
      }
      setDragItem({ group, id })
      e.dataTransfer.effectAllowed = "move"
      e.dataTransfer.setData("text/plain", `${group}:${id}`)
    },
    onDragOver: (e: React.DragEvent) => {
      if (dragItem?.group !== group) return
      e.preventDefault()
      e.dataTransfer.dropEffect = "move"
      if (dragOverItem?.group !== group || dragOverItem?.id !== id) {
        setDragOverItem({ group, id })
      }
    },
    onDragLeave: () => {
      if (dragOverItem?.group === group && dragOverItem?.id === id) {
        setDragOverItem(null)
      }
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      if (dragItem && dragItem.group === group && dragItem.id !== id) {
        onReorder(dragItem.id, id)
        notify("已调整方块位置并实时同步至用户端")
      }
      setDragItem(null)
      setDragOverItem(null)
    },
    onDragEnd: () => {
      setDragItem(null)
      setDragOverItem(null)
    },
  })

  const getDragClasses = (group: DragGroup, id: string) =>
    cn(
      dragItem?.group === group && dragItem.id === id && "opacity-50 scale-[0.98]",
      dragOverItem?.group === group && dragOverItem.id === id && dragItem?.id !== id && "ring-2 ring-[#B53226] bg-[#FAF3E4]"
    )

  // Import JSON state
  const [importText, setImportText] = useState("")
  const importFileRef = useRef<HTMLInputElement | null>(null)

  const notify = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2400)
  }

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault()
    if (passInput.trim() === ADMIN_PASSCODE) {
      setUnlocked(true)
      setAuthError("")
      try {
        window.sessionStorage.setItem(ADMIN_AUTH_SESSION_KEY, "1")
      } catch {
        // ignore
      }
    } else {
      setAuthError("口令不正确，默认口令为 hsl2026")
    }
  }

  const handleLock = () => {
    setUnlocked(false)
    try {
      window.sessionStorage.removeItem(ADMIN_AUTH_SESSION_KEY)
    } catch {
      // ignore
    }
  }

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase()
    return config.dishes.filter((d) => {
      if (filterStoreId !== "all" && d.storeId !== filterStoreId) return false
      if (filterCat !== "all" && d.category !== filterCat) return false
      if (q && !d.name.toLowerCase().includes(q) && !d.tag.toLowerCase().includes(q) && !d.desc.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [config.dishes, filterStoreId, filterCat, dishSearch])

  const selectedStore: CmsStoreInfo =
    config.stores.find((s) => s.id === selectedStoreId) ?? config.stores[0]

  const openCreateDish = (catOverride?: string) => {
    const targetStoreId = config.stores.some((s) => s.id === filterStoreId)
      ? filterStoreId
      : config.stores[0]?.id ?? "zigong-yan"
    const fallbackCat = config.categories[0]?.key ?? "signature"
    setIsNewDish(true)
    setEditingDish({
      id: "",
      storeId: targetStoreId,
      category: catOverride ?? (filterCat !== "all" ? filterCat : fallbackCat),
      name: "",
      photo: "/assets/dishes/hsl-01.webp",
      inkImg: "/assets/ink-splash.webp",
      price: 68,
      tag: "门店招牌 · 现烹",
      desc: "甄选川南时令鲜材与自流井盐匠心烹制",
      hidden: false,
    })
  }

  const handleCreateCategory = (e: React.FormEvent) => {
    e.preventDefault()
    const cleanTitle = newCatTitle.trim()
    if (!cleanTitle) {
      notify("请输入分类名称")
      return
    }
    const created = addCategory({
      title: cleanTitle,
      sub: newCatSub.trim() || "精选",
      icon: newCatIcon,
    })
    setNewCatTitle("")
    setNewCatSub("")
    setShowNewCatForm(false)
    setFilterCat(created.key)
    notify(`已新增分类「${created.title}」，可立即向此分类添加菜品`)
  }

  const openEditDish = (dish: CmsDish) => {
    setIsNewDish(false)
    setEditingDish({ ...dish })
  }

  const handleSaveDish = (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingDish) return
    const cleanName = editingDish.name.trim()
    if (!cleanName) {
      notify("请输入菜品名称")
      return
    }
    const cleanPrice = Math.max(0, Number(editingDish.price) || 0)
    if (isNewDish) {
      addDish({
        storeId: editingDish.storeId,
        category: editingDish.category,
        name: cleanName,
        photo: editingDish.photo,
        inkImg: editingDish.inkImg,
        price: cleanPrice,
        tag: editingDish.tag.trim() || "盐帮风味",
        desc: editingDish.desc.trim() || "何世榴匠心现烹",
        hidden: Boolean(editingDish.hidden),
      })
      notify(`已新增菜品「${cleanName}」并同步至用户端`)
    } else {
      updateDish(editingDish.id, {
        storeId: editingDish.storeId,
        category: editingDish.category,
        name: cleanName,
        photo: editingDish.photo,
        inkImg: editingDish.inkImg,
        price: cleanPrice,
        tag: editingDish.tag.trim(),
        desc: editingDish.desc.trim(),
        hidden: Boolean(editingDish.hidden),
      })
      notify(`已保存「${cleanName}」并实时同步至用户端`)
    }
    setEditingDish(null)
  }

  const handleCreateStore = () => {
    const created = addStore({
      name: "何世榴 · 新建门店",
      shortName: "新门店",
      brandLine: "He Shi Liu · 直营门店",
      seal: "新门店",
      tableLabel: "雅席 01",
      city: "成都",
      welcome: "欢迎光临何世榴 · 千年盐都传世盐帮味",
      tagline: "融古创新 · 现点现烹",
      heroPhoto: "/assets/stores/store-shiyuan-gate.webp",
    })
    setSelectedStoreId(created.id)
    notify("已新增门店并同步至用户端")
  }

  const handleDownloadJson = () => {
    const blob = new Blob([exportConfigJson()], { type: "application/json;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `heshiliu-cms-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    notify("已导出配置文件 JSON")
  }

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const res = importConfigJson(String(reader.result ?? ""))
      if (res.ok) notify("已成功导入配置并实时同步至用户端")
      else notify(`导入失败：${res.error}`)
    }
    reader.readAsText(file)
  }

  // ==================== INDEPENDENT MERCHANT LOGIN GATE ====================
  if (!unlocked) {
    return (
      <div className="w-full h-[100dvh] bg-[#F7F3EB] text-[#1A1715] flex items-center justify-center p-4 relative overflow-hidden">
        <img
          src="/assets/patterns/pomegranate-line.webp"
          alt=""
          className="pointer-events-none select-none absolute -right-12 -bottom-12 w-72 opacity-[0.08]"
         decoding="async"  loading="lazy" />
        <img
          src="/assets/cloud-arch-left.webp"
          alt=""
          className="pointer-events-none select-none absolute left-0 top-0 w-56 opacity-[0.16] mix-blend-multiply"
         decoding="async"  loading="lazy" />

        <form
          onSubmit={handleUnlock}
          className="w-full max-w-md rounded-t-[8px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-xl p-6 md:p-8 space-y-5 relative z-10 overflow-hidden"
        >
          <img
            src="/assets/patterns/keyfret-crest.webp"
            alt=""
            className="pointer-events-none select-none absolute right-6 -top-2 w-28 opacity-[0.12]"
           decoding="async"  loading="lazy" />
          <div className="space-y-1.5 relative z-10">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-serif tracking-widest">
              <Lock className="w-3 h-3" />
              <span>独立商家编辑端</span>
            </div>
            <h1 className="font-serif text-xl font-bold text-[#1A1715] tracking-wider">
              何世榴 · 顾客端内容编辑台
            </h1>
            <p className="text-xs text-[#786D61] leading-relaxed">
              此入口与顾客端完全隔离，用于管理菜品增删、图文替换、门店信息与页面视觉配置。所有修改实时同步生效于用户端。
            </p>
          </div>

          <div className="space-y-2 relative z-10">
            <label className="text-xs font-serif font-bold text-[#4C3F31] block">管理口令</label>
            <input
              type="password"
              value={passInput}
              onChange={(e) => setPassInput(e.target.value)}
              placeholder="输入商家管理口令"
              className="w-full h-10 px-3.5 rounded-t-[5px] bg-[#F7F3EB] border border-[#DFD3BD] text-sm font-mono text-[#1A1715] focus:outline-none focus:border-[#B68B4C]"
            />
            <div className="text-[11px] text-[#8E8173]">
              演示默认口令已预填：<span className="font-mono text-[#B53226]">hsl2026</span>
            </div>
            {authError && <div className="text-xs text-[#B53226]">{authError}</div>}
          </div>

          <Button
            type="submit"
            className="w-full h-10 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold tracking-widest shadow-md shadow-[#B53226]/25 hover:opacity-95"
          >
            进入编辑台
          </Button>
        </form>
      </div>
    )
  }

  const navItems: { key: AdminTab; label: string; desc: string; Icon: typeof UtensilsCrossed }[] = [
    { key: "canvas", label: "可视化预览", desc: "画布拖拽换位", Icon: LayoutTemplate },
    { key: "promo", label: "宣传页面", desc: "官网首屏/理念", Icon: Megaphone },
    { key: "dishes", label: "菜品管理", desc: `${config.dishes.length} 道菜品`, Icon: UtensilsCrossed },
    { key: "home", label: "首页界面", desc: "标题/卡片/横幅", Icon: Home },
    { key: "stores", label: "门店信息", desc: `${config.stores.length} 家门店`, Icon: Store },
    { key: "brand", label: "品牌与会员", desc: "Logo/文案/黑金卡", Icon: Palette },
    { key: "sync", label: "备份与重置", desc: "导入/导出/恢复", Icon: Database },
  ]
  const activeNavIndex = Math.max(0, navItems.findIndex((n) => n.key === activeTab))

  const lastSavedText = new Date(config.updatedAt).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })

  return (
    <div className="w-full h-[100dvh] bg-[#F7F3EB] text-[#1A1715] flex flex-col overflow-hidden">
      {/* Floating Toast */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#1A1715]/92 text-[#E2C285] text-xs font-serif shadow-xl border border-[#C9A86A]/40 flex items-center gap-2">
          <Check className="w-3.5 h-3.5 text-[#E2C285]" />
          <span>{toast}</span>
        </div>
      )}

      {/* Top Studio Header Bar */}
      <header className="shrink-0 h-14 md:h-15 bg-[#FAF6EE] border-b border-[#E5DCCB] px-4 md:px-6 flex items-center justify-between gap-3 relative z-20">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-full bg-[#1A1715] text-[#E2C285] border border-[#B68B4C]/60 flex items-center justify-center font-brush text-lg shrink-0">
            编
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-serif text-sm md:text-base font-bold tracking-wider text-[#1A1715] truncate">
                何世榴 · 顾客端内容编辑台
              </h1>
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E7F3EC] text-[#2E7D5B] text-[10px] font-serif font-bold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2E7D5B]" />
                实时同步 · {lastSavedText}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className={cn(
              "hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-serif font-bold border transition",
              showPreview
                ? "bg-[#1A1715] text-[#E2C285] border-[#1A1715]"
                : "bg-[#EFE8D8] text-[#4C3F31] border-[#DFD3BD] hover:bg-[#E5DCCB]"
            )}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{showPreview ? "隐藏手机预览" : "显示手机预览"}</span>
          </button>

          <a
            href="#/promo"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#DFD3BD] text-[#4C3F31] text-xs font-serif font-bold transition"
          >
            <Megaphone className="w-3.5 h-3.5 text-[#8E6D3B]" />
            <span>查看宣传页</span>
          </a>

          <a
            href="#/order"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] text-xs font-serif font-bold shadow-xs hover:opacity-95 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">新窗口查看用户端</span>
            <span className="sm:hidden">用户端</span>
          </a>

          <button
            type="button"
            onClick={handleLock}
            title="锁定退出编辑台"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#FEE2E2] text-[#6E6050] hover:text-[#B53226] text-xs font-serif transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden md:inline">锁定</span>
          </button>
        </div>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-1.5 opacity-25 pointer-events-none" />
      </header>

      {/* Main Studio Body: Left Sidebar + Center Workspace + Optional Right Live Preview */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Navigation Sidebar: Auto-collapsing Icon Rail + Concave-Curve Sliding Active Pill */}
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
            "shrink-0 bg-[#EBE3D5] flex flex-col justify-between py-3 pl-0 pr-0 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width]",
            sidebarExpanded ? "w-[196px]" : "w-[52px]"
          )}
        >
          <nav className="relative flex flex-col gap-1.5" role="tablist" aria-label="编辑端导航">
            {/* 52px item height + 6px gap = 58px exact step */}
            <div
              className="yb-active-pill"
              style={{
                height: "52px",
                borderTopLeftRadius: "26px",
                borderBottomLeftRadius: "26px",
                transform: `translateY(${activeNavIndex * 58}px)`,
              }}
            />
            {navItems.map(({ key, label, desc, Icon }) => {
              const active = activeTab === key
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  title={label}
                  onClick={() => setActiveTab(key)}
                  className={cn(
                    "relative z-10 h-[52px] ml-[5px] pl-[7px] pr-2 flex items-center gap-2.5 text-left whitespace-nowrap transition-colors duration-300",
                    active ? "text-[#B53226]" : "text-[#6E6050] hover:text-[#B53226]"
                  )}
                >
                  <span
                    className={cn(
                      "relative z-10 w-8 h-8 rounded-full shrink-0 flex items-center justify-center transition-all duration-300 ease-out",
                      active
                        ? "bg-[#B53226] text-[#FAF7F2] scale-105 shadow-sm shadow-[#B53226]/30"
                        : "bg-transparent text-[#6E6050] scale-100"
                    )}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <div
                    className={cn(
                      "min-w-0 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
                      sidebarExpanded ? "opacity-100 translate-x-0" : "opacity-0 -translate-x-1 pointer-events-none"
                    )}
                  >
                    <div
                      className={cn(
                        "font-serif text-xs font-bold leading-tight transition-colors duration-300",
                        active ? "text-[#B53226]" : "text-[#4C3F31]"
                      )}
                    >
                      {label}
                    </div>
                    <div
                      className={cn(
                        "text-[10px] truncate mt-0.5 transition-colors duration-300",
                        active ? "text-[#B53226]/75" : "text-[#8E8173]"
                      )}
                    >
                      {desc}
                    </div>
                  </div>
                </button>
              )
            })}
          </nav>
        </aside>

        {/* Center Editor Workspace */}
        <section
          onTouchStart={() => setSidebarExpanded(false)}
          onPointerDown={() => setSidebarExpanded(false)}
          className={cn(
            "flex-1 min-w-0 h-full",
            activeTab === "canvas" ? "p-3 md:p-4 overflow-hidden flex flex-col" : "overflow-y-auto p-4 md:p-6 space-y-5"
          )}
        >
          {/* ==================== TAB 0: 可视化拖拽预览画布（桌面端/手机端） ==================== */}
          {activeTab === "canvas" && (
            <LiveVisualPreview
              defaultViewport="desktop"
              allowViewportSwitch={true}
              onNotify={notify}
              onSelectAdminTab={(tab) => setActiveTab(tab)}
            />
          )}

          {/* ==================== TAB 0.5: 宣传页面管理 ==================== */}
          {activeTab === "promo" && (
            <div className="space-y-4 max-w-4xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-serif text-lg font-bold text-[#1A1715]">品牌宣传页面管理</h2>
                  <p className="text-xs text-[#786D61]">
                    管理官网宣传页（<code className="font-mono text-[#B53226]">/</code>）的首屏主视觉、品牌理念、朱砂体验通栏与页脚文案，修改实时生效
                  </p>
                </div>
                <a
                  href="#/promo"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#1A1715] text-[#E2C285] text-xs font-serif font-bold hover:opacity-90 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>新窗口打开宣传页</span>
                </a>
              </div>

              {/* Visual Effects: Frosted Glass + Dish Marquee */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-serif text-sm font-bold text-[#1A1715]">视觉效果：毛玻璃与菜品流动播放</div>
                  <button
                    type="button"
                    onClick={() =>
                      updateConfig((prev) => ({
                        ...prev,
                        promo: {
                          ...prev.promo,
                          glassBlur: 18,
                          glassTint: 68,
                          glassBrightness: 88,
                          glassSaturate: 130,
                          dishMarqueeSeconds: 22,
                        },
                      }))
                    }
                    className="px-3 py-1 rounded-full text-[11px] font-serif border border-[#DFD3BD] bg-[#F7F3EB] text-[#5C5145] hover:border-[#B68B4C] transition"
                  >
                    恢复默认
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5">
                  {(
                    [
                      { key: "glassBlur", label: "毛玻璃模糊度", min: 0, max: 40, step: 1, unit: "px", def: 18 },
                      { key: "glassTint", label: "底色深浅（越大越实、越暗）", min: 10, max: 95, step: 1, unit: "%", def: 68 },
                      { key: "glassBrightness", label: "背景亮度（越小越暗）", min: 50, max: 110, step: 1, unit: "%", def: 88 },
                      { key: "glassSaturate", label: "色彩饱和度", min: 80, max: 200, step: 5, unit: "%", def: 130 },
                      { key: "dishMarqueeSeconds", label: "菜品流动一圈时长（越大越慢）", min: 8, max: 90, step: 1, unit: "秒", def: 22 },
                    ] as const
                  ).map((f) => {
                    const value = (config.promo[f.key] as number | undefined) ?? f.def
                    return (
                      <div key={f.key} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-serif text-[#5C5145]">
                          <label htmlFor={`fx-${f.key}`}>{f.label}</label>
                          <span className="font-mono tabular-nums text-[#B53226] font-bold">
                            {value}
                            {f.unit}
                          </span>
                        </div>
                        <input
                          id={`fx-${f.key}`}
                          type="range"
                          min={f.min}
                          max={f.max}
                          step={f.step}
                          value={value}
                          onChange={(e) => {
                            const next = Number(e.target.value)
                            updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, [f.key]: next } }))
                          }}
                          className="w-full accent-[#B53226] cursor-pointer"
                        />
                      </div>
                    )
                  })}
                </div>
                <p className="text-[11px] text-[#8E8173]">
                  拖动滑块后，右侧预览与已打开的宣传页会实时同步；菜品卡片鼠标悬停时自动暂停流动。
                </p>
              </div>

              {/* Band 1: Hero */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3.5">
                <div className="font-serif text-sm font-bold text-[#1A1715]">一、首屏实景 Hero 与里程碑条</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">书法主标第一行（墨黑）</label>
                    <input
                      type="text"
                      value={config.promo.heroLine1}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, heroLine1: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs font-serif"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">书法主标第二行（朱砂）</label>
                    <input
                      type="text"
                      value={config.promo.heroLine2}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, heroLine2: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs font-serif"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">主按钮文案（跳转用户端点餐）</label>
                    <input
                      type="text"
                      value={config.promo.heroPrimaryCta}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, heroPrimaryCta: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">次按钮文案（下滑浏览五店风物）</label>
                    <input
                      type="text"
                      value={config.promo.heroSecondaryCta}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, heroSecondaryCta: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">左下里程碑右侧上行</label>
                    <input
                      type="text"
                      value={config.promo.milestoneRightTop}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, milestoneRightTop: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">左下里程碑右侧下行</label>
                    <input
                      type="text"
                      value={config.promo.milestoneRightBottom}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          promo: { ...prev.promo, milestoneRightBottom: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                </div>
                <ImageFieldEditor
                  label="首屏全宽实景大图"
                  hint="支持上传本地图或快选门店图"
                  value={config.promo.heroPhoto}
                  onChange={(url) =>
                    updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, heroPhoto: url } }))
                  }
                  presets={BUILTIN_STORE_PHOTOS}
                  maxDimension={1280}
                />
              </div>

              {/* Band 2: Brand Philosophy */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3.5">
                <div className="font-serif text-sm font-bold text-[#1A1715]">二、品牌理念区</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">主标题</label>
                    <input
                      type="text"
                      value={config.promo.overviewTitle}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, overviewTitle: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">副标题</label>
                    <input
                      type="text"
                      value={config.promo.overviewSub}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, overviewSub: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">红色小标题</label>
                    <input
                      type="text"
                      value={config.promo.overviewHeading}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, overviewHeading: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-serif text-[#5C5145]">品牌正文第一段</label>
                  <textarea
                    rows={2}
                    value={config.promo.overviewPara1}
                    onChange={(e) =>
                      updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, overviewPara1: e.target.value } }))
                    }
                    className="w-full p-2.5 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-serif text-[#5C5145]">品牌正文第二段</label>
                  <textarea
                    rows={2}
                    value={config.promo.overviewPara2}
                    onChange={(e) =>
                      updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, overviewPara2: e.target.value } }))
                    }
                    className="w-full p-2.5 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                  />
                </div>
                <ImageFieldEditor
                  label="品牌理念区淡雅黑白背景图"
                  value={config.promo.overviewBgPhoto}
                  onChange={(url) =>
                    updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, overviewBgPhoto: url } }))
                  }
                  presets={BUILTIN_STORE_PHOTOS}
                  maxDimension={960}
                />
              </div>

              {/* Band 3 & 4: Vermilion Showcase Band & Footer */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3.5">
                <div className="font-serif text-sm font-bold text-[#1A1715]">三、朱砂点餐体验通栏与页脚</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">通栏主标题</label>
                    <input
                      type="text"
                      value={config.promo.appTitle}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, appTitle: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">通栏副标题</label>
                    <input
                      type="text"
                      value={config.promo.appSub}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, appSub: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">二维码旁主标语</label>
                    <input
                      type="text"
                      value={config.promo.appPromoHeadline}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          promo: { ...prev.promo, appPromoHeadline: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">主按钮文案</label>
                    <input
                      type="text"
                      value={config.promo.appCtaText}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, appCtaText: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-serif text-[#5C5145]">二维码旁礼遇说明</label>
                    <input
                      type="text"
                      value={config.promo.appPromoDesc}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, appPromoDesc: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">背景书法大水印</label>
                    <input
                      type="text"
                      value={config.promo.appWatermark}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, promo: { ...prev.promo, appWatermark: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">页脚版权声明</label>
                    <input
                      type="text"
                      value={config.promo.footerCopyright}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          promo: { ...prev.promo, footerCopyright: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-serif text-[#5C5145]">页脚门店列表说明</label>
                    <input
                      type="text"
                      value={config.promo.footerStoresLine}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          promo: { ...prev.promo, footerStoresLine: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 1: 菜品管理 ==================== */}
          {activeTab === "dishes" && (
            <div className="space-y-4 max-w-4xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-lg font-bold text-[#1A1715]">菜品管理</h2>
                  <p className="text-xs text-[#786D61]">新增、删除、上下架菜品，修改价格、简介、风味标签及实拍图片；支持直接拖动菜品卡片调整排序</p>
                </div>
                <Button
                  type="button"
                  onClick={() => openCreateDish()}
                  className="rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold text-xs px-4 shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  新增菜品
                </Button>
              </div>

              {/* Step 1: Select Store First */}
              <div className="p-3.5 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] space-y-3">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-serif font-bold text-[#8E6D3B] flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-[#B53226]" />
                    <span>第一步：选择要管理的门店</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {config.stores.map((st) => {
                      const active = st.id === filterStoreId
                      const count = config.dishes.filter((d) => d.storeId === st.id).length
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setFilterStoreId(st.id)}
                          className={cn(
                            "px-3 py-1.5 rounded-full text-xs font-serif font-bold border transition inline-flex items-center gap-1.5",
                            active
                              ? "bg-[#1A1715] text-[#E2C285] border-[#1A1715] shadow-xs"
                              : "bg-[#F7F3EB] text-[#5C5145] border-[#DFD3BD] hover:border-[#B68B4C]"
                          )}
                        >
                          <span>{st.name}</span>
                          <span className={cn("font-mono text-[10px]", active ? "text-[#E2C285]/80" : "text-[#8E8173]")}>
                            {count}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Step 2: Search + Category Filter Pills */}
                <div className="pt-2 border-t border-[#EFE8D8] flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#F2ECE0] border border-[#E2D9C8] flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-[#8E8173]" />
                    <input
                      type="text"
                      value={dishSearch}
                      onChange={(e) => setDishSearch(e.target.value)}
                      placeholder="在当前门店中搜索菜品名称、标签或简介..."
                      className="w-full bg-transparent text-xs text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none"
                    />
                    {dishSearch && (
                      <button type="button" onClick={() => setDishSearch("")} className="text-[#8E8173]">
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setFilterCat("all")}
                      className={cn(
                        "px-2.5 py-1 rounded-full text-[11px] font-serif border transition",
                        filterCat === "all"
                          ? "bg-[#B53226] text-[#FAF7F2] border-[#B53226] font-bold"
                          : "bg-[#F7F3EB] text-[#5C5145] border-[#DFD3BD] hover:border-[#B68B4C]"
                      )}
                    >
                      全部分类
                    </button>
                    {config.categories.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        {...makeDragProps("category", c.key, reorderCategories)}
                        onClick={() => setFilterCat(c.key)}
                        className={cn(
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-serif border transition cursor-grab active:cursor-grabbing",
                          filterCat === c.key
                            ? "bg-[#B53226] text-[#FAF7F2] border-[#B53226] font-bold"
                            : "bg-[#F7F3EB] text-[#5C5145] border-[#DFD3BD] hover:border-[#B68B4C]",
                          getDragClasses("category", c.key)
                        )}
                      >
                        <GripVertical className="w-2.5 h-2.5 opacity-60" />
                        <span>{c.title}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setShowNewCatForm((v) => !v)}
                      className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[11px] font-serif font-bold bg-[#FAF6EE] border border-dashed border-[#B53226]/70 text-[#B53226] hover:bg-[#FEE2E2]/40 transition"
                    >
                      <Plus className="w-3 h-3" />
                      <span>新增分类</span>
                    </button>
                  </div>
                </div>

                {/* Inline New Category Creator */}
                {showNewCatForm && (
                  <form
                    onSubmit={handleCreateCategory}
                    className="pt-2.5 border-t border-[#EFE8D8] flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newCatTitle}
                      onChange={(e) => setNewCatTitle(e.target.value)}
                      placeholder="新分类名称（如：时令鲜品、酒水茶饮）"
                      className="h-8 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs flex-1 min-w-[160px]"
                    />
                    <input
                      type="text"
                      value={newCatSub}
                      onChange={(e) => setNewCatSub(e.target.value)}
                      placeholder="副标（如：限量）"
                      className="h-8 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs w-28"
                    />
                    <select
                      value={newCatIcon}
                      onChange={(e) => setNewCatIcon(e.target.value as CategoryIconName)}
                      className="h-8 px-2.5 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs font-serif"
                    >
                      {CATEGORY_ICON_CHOICES.map((ic) => (
                        <option key={ic.key} value={ic.key}>
                          {ic.label}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="submit"
                      size="sm"
                      className="h-8 rounded-full bg-[#1A1715] text-[#E2C285] font-serif font-bold text-xs px-3.5"
                    >
                      确认新增
                    </Button>
                    <button
                      type="button"
                      onClick={() => setShowNewCatForm(false)}
                      className="text-xs text-[#8E8173] hover:text-[#1A1715] px-1"
                    >
                      取消
                    </button>
                  </form>
                )}
              </div>

              {/* Dish Cards Grouped by Category */}
              <div className="space-y-5">
                {config.categories
                  .filter((c) => filterCat === "all" || filterCat === c.key)
                  .map((cat) => {
                    const catDishes = filteredDishes.filter((d) => d.category === cat.key)
                    if (catDishes.length === 0 && dishSearch.trim()) return null
                    return (
                      <div key={cat.key} className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#DFD3BD]">
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-4 rounded-full bg-[#B53226]" />
                            <span className="font-serif text-sm font-bold text-[#1A1715]">
                              {cat.title} · {cat.sub}
                            </span>
                            <span className="text-[11px] font-mono text-[#8E8173]">共 {catDishes.length} 道</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openCreateDish(cat.key)}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-[#4C3F31] text-[11px] font-serif font-bold transition"
                            >
                              <Plus className="w-3 h-3 text-[#B53226]" />
                              <span>新增到此分类</span>
                            </button>
                            {config.categories.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `确定删除分类「${cat.title}」吗？该分类下已有菜品会自动归入第一个分类。`
                                    )
                                  ) {
                                    deleteCategory(cat.key)
                                    if (filterCat === cat.key) setFilterCat("all")
                                    notify(`已删除分类「${cat.title}」`)
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FAF6EE] border border-[#E5DCCB] text-[#B53226] hover:bg-[#FEE2E2]/60 text-[10px] font-serif"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>删分类</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {catDishes.length === 0 ? (
                          <div className="p-5 rounded-t-[6px] bg-[#FCFBF8] border border-dashed border-[#DFD3BD] text-center text-xs text-[#8E8173]">
                            当前门店该分类暂无菜品，点击右侧「新增到此分类」添加
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {catDishes.map((d) => (
                              <div
                                key={d.id}
                                {...makeDragProps("dish", d.id, reorderDishes)}
                                className={cn(
                                  "p-3 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] flex gap-2.5 items-center relative overflow-hidden transition cursor-grab active:cursor-grabbing",
                                  d.hidden && "opacity-60 bg-[#F2ECE0]/60",
                                  getDragClasses("dish", d.id)
                                )}
                              >
                                <div className="shrink-0 text-[#B5A99B] hover:text-[#6E6050] self-stretch flex items-center" title="拖动调整菜品顺序">
                                  <GripVertical className="w-4 h-4" />
                                </div>
                                <div className="w-18 h-18 rounded-t-[5px] rounded-b-none shrink-0 bg-[#EFE8D8] border border-[#DFD3BD] overflow-hidden flex items-center justify-center">
                                  {d.photo ? (
                                    <img src={d.photo} alt={d.name} className="w-full h-full object-cover" loading="lazy"  decoding="async" />
                                  ) : (
                                    <UtensilsCrossed className="w-5 h-5 text-[#9A8E80]/50" />
                                  )}
                                </div>

                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-serif font-bold text-sm text-[#1A1715] truncate">{d.name}</span>
                                    <span className="font-mono tabular-nums font-bold text-sm text-[#B53226] shrink-0">
                                      ¥{d.price}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 bg-[#EFE8D8] text-[#8E6D3B]">
                                      {d.tag}
                                    </Badge>
                                    {d.hidden && (
                                      <span className="text-[10px] px-1.5 py-0 rounded bg-[#1A1715] text-[#E2C285] font-serif">
                                        已下架
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-[#786D61] truncate">{d.desc}</p>
                                  <div className="pt-1 flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditDish(d)}
                                      className="px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-serif font-bold hover:opacity-90"
                                    >
                                      编辑图文
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        updateDish(d.id, { hidden: !d.hidden })
                                        notify(d.hidden ? `已重新上架「${d.name}」` : `已下架「${d.name}」`)
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-[#4C3F31] text-[10px] font-serif"
                                    >
                                      {d.hidden ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                      <span>{d.hidden ? "上架" : "下架"}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (window.confirm(`确定彻底删除菜品「${d.name}」吗？`)) {
                                          deleteDish(d.id)
                                          notify(`已删除菜品「${d.name}」`)
                                        }
                                      }}
                                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FAF6EE] border border-[#E5DCCB] text-[#B53226] hover:bg-[#FEE2E2]/70 text-[10px] font-serif ml-auto"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>删除</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
              </div>
            </div>
          )}

          {/* ==================== TAB 2: 首页界面编辑 ==================== */}
          {activeTab === "home" && (
            <div className="space-y-4 max-w-4xl">
              <div>
                <h2 className="font-serif text-lg font-bold text-[#1A1715]">首页界面编辑</h2>
                <p className="text-xs text-[#786D61]">编辑用户端首页顶部书法标题、双大卡、快捷三栏、推广横幅与桌面招牌推荐；所有方块均支持拖动调整位置</p>
              </div>

              {/* Draggable Home Section Order Bar */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-serif text-sm font-bold text-[#1A1715]">首页大板块顺序（拖动调整上下位置）</div>
                  <span className="text-[10px] text-[#8E8173]">拖放立即同步至用户端</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-serif text-[#8E6D3B]">主白卡内模块</div>
                    <div className="space-y-1.5">
                      {config.home.sectionOrder
                        .filter((k) => k === "dual_cards" || k === "quick_actions")
                        .map((k) => (
                          <div
                            key={k}
                            {...makeDragProps("section_top", k, (src, tgt) => {
                              updateConfig((prev) => {
                                const fromIdx = prev.home.sectionOrder.indexOf(src as HomeSectionKey)
                                const toIdx = prev.home.sectionOrder.indexOf(tgt as HomeSectionKey)
                                return {
                                  ...prev,
                                  home: { ...prev.home, sectionOrder: reorderList(prev.home.sectionOrder, fromIdx, toIdx) },
                                }
                              })
                            })}
                            className={cn(
                              "px-3 py-2 rounded-t-[5px] bg-[#FAF6EE] border border-[#DFD3BD] flex items-center gap-2 text-xs font-serif font-bold text-[#1A1715] cursor-grab active:cursor-grabbing transition",
                              getDragClasses("section_top", k)
                            )}
                          >
                            <GripVertical className="w-3.5 h-3.5 text-[#8E6D3B]" />
                            <span>{k === "dual_cards" ? "双大卡（点餐 & 福利）" : "快捷三栏入口"}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-serif text-[#8E6D3B]">下方宣纸区模块</div>
                    <div className="space-y-1.5">
                      {config.home.sectionOrder
                        .filter((k) => k === "promo_banners" || k === "desktop_featured")
                        .map((k) => (
                          <div
                            key={k}
                            {...makeDragProps("section_bottom", k, (src, tgt) => {
                              updateConfig((prev) => {
                                const fromIdx = prev.home.sectionOrder.indexOf(src as HomeSectionKey)
                                const toIdx = prev.home.sectionOrder.indexOf(tgt as HomeSectionKey)
                                return {
                                  ...prev,
                                  home: { ...prev.home, sectionOrder: reorderList(prev.home.sectionOrder, fromIdx, toIdx) },
                                }
                              })
                            })}
                            className={cn(
                              "px-3 py-2 rounded-t-[5px] bg-[#FAF6EE] border border-[#DFD3BD] flex items-center gap-2 text-xs font-serif font-bold text-[#1A1715] cursor-grab active:cursor-grabbing transition",
                              getDragClasses("section_bottom", k)
                            )}
                          >
                            <GripVertical className="w-3.5 h-3.5 text-[#8E6D3B]" />
                            <span>{k === "promo_banners" ? "推广资讯横幅" : "平板/桌面端招牌推荐栏"}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Hero Calligraphy */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3">
                <div className="font-serif text-sm font-bold text-[#1A1715]">顶部书法主标题</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">第一行（白字）</label>
                    <input
                      type="text"
                      value={config.home.heroLine1}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, home: { ...prev.home, heroLine1: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-sm font-serif text-[#1A1715] focus:outline-none focus:border-[#B68B4C]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">第二行（鎏金字）</label>
                    <input
                      type="text"
                      value={config.home.heroLine2}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, home: { ...prev.home, heroLine2: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-sm font-serif text-[#1A1715] focus:outline-none focus:border-[#B68B4C]"
                    />
                  </div>
                </div>
              </div>

              {/* Dual Feature Cards: 点餐 & 福利 (Draggable to swap left/right) */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-serif text-sm font-bold text-[#1A1715]">双大卡（点餐 & 福利）</div>
                  <span className="text-[10px] text-[#8E8173]">拖动卡片可互换左右位置</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {config.home.dualCardOrder.map((cardKey, idx) =>
                    cardKey === "order" ? (
                      <div
                        key="order"
                        {...makeDragProps("dual", "order", (src, tgt) => {
                          updateConfig((prev) => {
                            const fromIdx = prev.home.dualCardOrder.indexOf(src as DualCardKey)
                            const toIdx = prev.home.dualCardOrder.indexOf(tgt as DualCardKey)
                            return {
                              ...prev,
                              home: { ...prev.home, dualCardOrder: reorderList(prev.home.dualCardOrder, fromIdx, toIdx) },
                            }
                          })
                        })}
                        className={cn(
                          "p-3 rounded-t-[5px] bg-[#FAF6EE] border border-[#E8DFCE] space-y-2.5 cursor-grab active:cursor-grabbing transition",
                          getDragClasses("dual", "order")
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-serif font-bold text-[#8E6D3B] flex items-center gap-1">
                            <GripVertical className="w-3.5 h-3.5 text-[#9A8E80]" />
                            <span>{idx === 0 ? "左侧" : "右侧"}大卡（跳转点餐）</span>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={config.home.orderCard.title}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                home: { ...prev.home, orderCard: { ...prev.home.orderCard, title: e.target.value } },
                              }))
                            }
                            placeholder="大标题"
                            className="h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                          />
                          <input
                            type="text"
                            value={config.home.orderCard.subtitle}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                home: { ...prev.home, orderCard: { ...prev.home.orderCard, subtitle: e.target.value } },
                              }))
                            }
                            placeholder="副标题"
                            className="h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                          />
                        </div>
                        <ImageFieldEditor
                          label="圆形配图"
                          value={config.home.orderCard.photo}
                          onChange={(url) =>
                            updateConfig((prev) => ({
                              ...prev,
                              home: { ...prev.home, orderCard: { ...prev.home.orderCard, photo: url } },
                            }))
                          }
                          maxDimension={360}
                        />
                      </div>
                    ) : (
                      <div
                        key="benefit"
                        {...makeDragProps("dual", "benefit", (src, tgt) => {
                          updateConfig((prev) => {
                            const fromIdx = prev.home.dualCardOrder.indexOf(src as DualCardKey)
                            const toIdx = prev.home.dualCardOrder.indexOf(tgt as DualCardKey)
                            return {
                              ...prev,
                              home: { ...prev.home, dualCardOrder: reorderList(prev.home.dualCardOrder, fromIdx, toIdx) },
                            }
                          })
                        })}
                        className={cn(
                          "p-3 rounded-t-[5px] bg-[#FAF6EE] border border-[#E8DFCE] space-y-2.5 cursor-grab active:cursor-grabbing transition",
                          getDragClasses("dual", "benefit")
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-serif font-bold text-[#B53226] flex items-center gap-1">
                            <GripVertical className="w-3.5 h-3.5 text-[#9A8E80]" />
                            <span>{idx === 0 ? "左侧" : "右侧"}大卡（跳转会员福利）</span>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={config.home.benefitCard.title}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                home: { ...prev.home, benefitCard: { ...prev.home.benefitCard, title: e.target.value } },
                              }))
                            }
                            placeholder="大标题"
                            className="h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                          />
                          <input
                            type="text"
                            value={config.home.benefitCard.subtitle}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                home: { ...prev.home, benefitCard: { ...prev.home.benefitCard, subtitle: e.target.value } },
                              }))
                            }
                            placeholder="副标题"
                            className="h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                          />
                        </div>
                        <ImageFieldEditor
                          label="自定义配图（留空显示礼盒图标）"
                          value={config.home.benefitCard.photo}
                          onChange={(url) =>
                            updateConfig((prev) => ({
                              ...prev,
                              home: { ...prev.home, benefitCard: { ...prev.home.benefitCard, photo: url } },
                            }))
                          }
                          maxDimension={360}
                        />
                      </div>
                    )
                  )}
                </div>
              </div>

              {/* 3-Column Quick Strip (Draggable) */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-serif text-sm font-bold text-[#1A1715]">快捷三栏入口</div>
                  <span className="text-[10px] text-[#8E8173]">拖动方块可调整排序</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {config.home.quickActions.map((act, idx) => (
                    <div
                      key={act.id}
                      {...makeDragProps("quick", act.id, (src, tgt) => {
                        updateConfig((prev) => {
                          const fromIdx = prev.home.quickActions.findIndex((a) => a.id === src)
                          const toIdx = prev.home.quickActions.findIndex((a) => a.id === tgt)
                          return {
                            ...prev,
                            home: { ...prev.home, quickActions: reorderList(prev.home.quickActions, fromIdx, toIdx) },
                          }
                        })
                      })}
                      className={cn(
                        "p-3 rounded-t-[5px] bg-[#FAF6EE] border border-[#E8DFCE] space-y-2 cursor-grab active:cursor-grabbing transition",
                        getDragClasses("quick", act.id)
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-serif font-bold text-[#8E6D3B] flex items-center gap-1">
                          <GripVertical className="w-3.5 h-3.5 text-[#9A8E80]" />
                          <span>入口 {idx + 1}</span>
                        </span>
                        <label className="inline-flex items-center gap-1 text-[11px] text-[#5C5145] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={act.enabled}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                home: {
                                  ...prev.home,
                                  quickActions: prev.home.quickActions.map((a) =>
                                    a.id === act.id ? { ...a, enabled: e.target.checked } : a
                                  ),
                                },
                              }))
                            }
                          />
                          显示
                        </label>
                      </div>
                      <input
                        type="text"
                        value={act.title}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            home: {
                              ...prev.home,
                              quickActions: prev.home.quickActions.map((a) =>
                                a.id === act.id ? { ...a, title: e.target.value } : a
                              ),
                            },
                          }))
                        }
                        placeholder="标题"
                        className="w-full h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                      />
                      <input
                        type="text"
                        value={act.subtitle}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            home: {
                              ...prev.home,
                              quickActions: prev.home.quickActions.map((a) =>
                                a.id === act.id ? { ...a, subtitle: e.target.value } : a
                              ),
                            },
                          }))
                        }
                        placeholder="副标题"
                        className="w-full h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Promo Banners */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-serif text-sm font-bold text-[#1A1715]">推广资讯横幅</div>
                  <button
                    type="button"
                    onClick={() => {
                      updateConfig((prev) => ({
                        ...prev,
                        home: {
                          ...prev.home,
                          promoBanners: [
                            ...prev.home.promoBanners,
                            {
                              id: `banner-${Date.now()}`,
                              title: "时令新菜",
                              subtitle: "点击探索更多盐帮风味 ›",
                              photo: "/assets/dishes/hsl-08.webp",
                              theme: "vermilion",
                              actionType: "menu",
                              enabled: true,
                            },
                          ],
                        },
                      }))
                      notify("已新增一条推广横幅")
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] text-[#4C3F31] text-[11px] font-serif font-bold"
                  >
                    <Plus className="w-3 h-3" />
                    新增横幅
                  </button>
                </div>

                <div className="space-y-3">
                  {config.home.promoBanners.map((b) => (
                    <div
                      key={b.id}
                      {...makeDragProps("banner", b.id, (src, tgt) => {
                        updateConfig((prev) => {
                          const fromIdx = prev.home.promoBanners.findIndex((x) => x.id === src)
                          const toIdx = prev.home.promoBanners.findIndex((x) => x.id === tgt)
                          return {
                            ...prev,
                            home: { ...prev.home, promoBanners: reorderList(prev.home.promoBanners, fromIdx, toIdx) },
                          }
                        })
                      })}
                      className={cn(
                        "p-3 rounded-t-[5px] bg-[#FAF6EE] border border-[#E8DFCE] space-y-2.5 cursor-grab active:cursor-grabbing transition",
                        getDragClasses("banner", b.id)
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <GripVertical className="w-3.5 h-3.5 text-[#9A8E80]" />
                          <label className="inline-flex items-center gap-1 text-xs text-[#5C5145] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={b.enabled}
                              onChange={(e) =>
                                updateConfig((prev) => ({
                                  ...prev,
                                  home: {
                                    ...prev.home,
                                    promoBanners: prev.home.promoBanners.map((x) =>
                                      x.id === b.id ? { ...x, enabled: e.target.checked } : x
                                    ),
                                  },
                                }))
                              }
                            />
                            启用
                          </label>
                          <select
                            value={b.theme}
                            onChange={(e) =>
                              updateConfig((prev) => ({
                                ...prev,
                                home: {
                                  ...prev.home,
                                  promoBanners: prev.home.promoBanners.map((x) =>
                                    x.id === b.id ? { ...x, theme: e.target.value as HomePromoBanner["theme"] } : x
                                  ),
                                },
                              }))
                            }
                            className="h-7 px-2 rounded-full bg-[#FCFBF8] border border-[#DFD3BD] text-[11px]"
                          >
                            {Object.entries(THEME_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                色系：{v}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateConfig((prev) => ({
                              ...prev,
                              home: { ...prev.home, promoBanners: prev.home.promoBanners.filter((x) => x.id !== b.id) },
                            }))
                          }
                          className="text-[11px] text-[#B53226] hover:underline inline-flex items-center gap-0.5"
                        >
                          <Trash2 className="w-3 h-3" />
                          删除横幅
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={b.title}
                          onChange={(e) =>
                            updateConfig((prev) => ({
                              ...prev,
                              home: {
                                ...prev.home,
                                promoBanners: prev.home.promoBanners.map((x) =>
                                  x.id === b.id ? { ...x, title: e.target.value } : x
                                ),
                              },
                            }))
                          }
                          placeholder="横幅主标题"
                          className="h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                        />
                        <input
                          type="text"
                          value={b.subtitle}
                          onChange={(e) =>
                            updateConfig((prev) => ({
                              ...prev,
                              home: {
                                ...prev.home,
                                promoBanners: prev.home.promoBanners.map((x) =>
                                  x.id === b.id ? { ...x, subtitle: e.target.value } : x
                                ),
                              },
                            }))
                          }
                          placeholder="横幅副标题"
                          className="h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                        />
                      </div>

                      <ImageFieldEditor
                        label="横幅右侧配图"
                        value={b.photo}
                        onChange={(url) =>
                          updateConfig((prev) => ({
                            ...prev,
                            home: {
                              ...prev.home,
                              promoBanners: prev.home.promoBanners.map((x) => (x.id === b.id ? { ...x, photo: url } : x)),
                            },
                          }))
                        }
                        maxDimension={520}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Desktop Featured Dishes */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-serif text-sm font-bold text-[#1A1715]">平板/桌面端招牌推荐栏</div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#5C5145] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.home.showDesktopFeatured}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          home: { ...prev.home, showDesktopFeatured: e.target.checked },
                        }))
                      }
                    />
                    显示该模块
                  </label>
                </div>
                <input
                  type="text"
                  value={config.home.desktopFeaturedTitle}
                  onChange={(e) =>
                    updateConfig((prev) => ({
                      ...prev,
                      home: { ...prev.home, desktopFeaturedTitle: e.target.value },
                    }))
                  }
                  placeholder="栏目标题"
                  className="w-full h-8 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                />
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {config.home.desktopFeatured.map((feat) => (
                    <div
                      key={feat.id}
                      {...makeDragProps("featured", feat.id, (src, tgt) => {
                        updateConfig((prev) => {
                          const fromIdx = prev.home.desktopFeatured.findIndex((f) => f.id === src)
                          const toIdx = prev.home.desktopFeatured.findIndex((f) => f.id === tgt)
                          return {
                            ...prev,
                            home: {
                              ...prev.home,
                              desktopFeatured: reorderList(prev.home.desktopFeatured, fromIdx, toIdx),
                            },
                          }
                        })
                      })}
                      className={cn(
                        "p-2.5 rounded-t-[5px] bg-[#FAF6EE] border border-[#E8DFCE] space-y-2 cursor-grab active:cursor-grabbing transition",
                        getDragClasses("featured", feat.id)
                      )}
                    >
                      <div className="flex items-center gap-1 text-[10px] text-[#8E6D3B] font-serif">
                        <GripVertical className="w-3.5 h-3.5 text-[#9A8E80]" />
                        <span>拖动排序</span>
                      </div>
                      <input
                        type="text"
                        value={feat.name}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            home: {
                              ...prev.home,
                              desktopFeatured: prev.home.desktopFeatured.map((f) =>
                                f.id === feat.id ? { ...f, name: e.target.value } : f
                              ),
                            },
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#FCFBF8] border border-[#DFD3BD] text-xs font-serif font-bold"
                      />
                      <input
                        type="text"
                        value={feat.desc}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            home: {
                              ...prev.home,
                              desktopFeatured: prev.home.desktopFeatured.map((f) =>
                                f.id === feat.id ? { ...f, desc: e.target.value } : f
                              ),
                            },
                          }))
                        }
                        className="w-full h-7 px-2 rounded bg-[#FCFBF8] border border-[#DFD3BD] text-[11px]"
                      />
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#8E8173]">¥</span>
                        <input
                          type="number"
                          value={feat.price}
                          onChange={(e) =>
                            updateConfig((prev) => ({
                              ...prev,
                              home: {
                                ...prev.home,
                                desktopFeatured: prev.home.desktopFeatured.map((f) =>
                                  f.id === feat.id ? { ...f, price: Number(e.target.value) || 0 } : f
                                ),
                              },
                            }))
                          }
                          className="w-20 h-7 px-2 rounded bg-[#FCFBF8] border border-[#DFD3BD] text-xs font-mono"
                        />
                      </div>
                      <ImageFieldEditor
                        label="推荐图"
                        value={feat.photo}
                        onChange={(url) =>
                          updateConfig((prev) => ({
                            ...prev,
                            home: {
                              ...prev.home,
                              desktopFeatured: prev.home.desktopFeatured.map((f) =>
                                f.id === feat.id ? { ...f, photo: url } : f
                              ),
                            },
                          }))
                        }
                        maxDimension={360}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 3: 门店信息管理 ==================== */}
          {activeTab === "stores" && selectedStore && (
            <div className="space-y-4 max-w-4xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-lg font-bold text-[#1A1715]">门店信息管理</h2>
                  <p className="text-xs text-[#786D61]">管理各门店名称、城市、简介、默认席位及首页专属实景照片</p>
                </div>
                <Button
                  type="button"
                  onClick={handleCreateStore}
                  className="rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold text-xs px-4"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  新增门店
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                {config.stores.map((st) => {
                  const active = st.id === selectedStore.id
                  return (
                    <button
                      key={st.id}
                      type="button"
                      {...makeDragProps("store", st.id, reorderStores)}
                      onClick={() => setSelectedStoreId(st.id)}
                      className={cn(
                        "inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-serif font-bold border transition cursor-grab active:cursor-grabbing",
                        active
                          ? "bg-[#1A1715] text-[#E2C285] border-[#1A1715]"
                          : "bg-[#FCFBF8] text-[#5C5145] border-[#DFD3BD] hover:border-[#B68B4C]",
                        getDragClasses("store", st.id)
                      )}
                    >
                      <GripVertical className="w-3 h-3 opacity-60" />
                      <span>{st.name}</span>
                    </button>
                  )
                })}
              </div>

              <div className="p-5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-4">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#EFE8D8]">
                  <div className="font-serif text-base font-bold text-[#1A1715]">{selectedStore.name}</div>
                  {config.stores.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`确定删除门店「${selectedStore.name}」及其关联菜品吗？`)) {
                          const next = config.stores.find((s) => s.id !== selectedStore.id)
                          deleteStore(selectedStore.id)
                          if (next) setSelectedStoreId(next.id)
                          notify("已删除该门店")
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FAF6EE] border border-[#E5DCCB] text-[#B53226] hover:bg-[#FEE2E2]/70 text-xs font-serif"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      删除此门店
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">门店全称</label>
                    <input
                      type="text"
                      value={selectedStore.name}
                      onChange={(e) => updateStore(selectedStore.id, { name: e.target.value })}
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">简称（顶栏胶囊显示）</label>
                    <input
                      type="text"
                      value={selectedStore.shortName}
                      onChange={(e) => updateStore(selectedStore.id, { shortName: e.target.value })}
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">所在城市</label>
                    <input
                      type="text"
                      value={selectedStore.city}
                      onChange={(e) => updateStore(selectedStore.id, { city: e.target.value })}
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">默认桌号 / 席位名</label>
                    <input
                      type="text"
                      value={selectedStore.tableLabel}
                      onChange={(e) => updateStore(selectedStore.id, { tableLabel: e.target.value })}
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-serif text-[#5C5145]">门店特色标语</label>
                    <input
                      type="text"
                      value={selectedStore.tagline}
                      onChange={(e) => updateStore(selectedStore.id, { tagline: e.target.value })}
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-serif text-[#5C5145]">开席礼遇 / 欢迎语</label>
                    <input
                      type="text"
                      value={selectedStore.welcome}
                      onChange={(e) => updateStore(selectedStore.id, { welcome: e.target.value })}
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                </div>

                <ImageFieldEditor
                  label="首页顶部门店实景图（右侧毛玻璃背景）"
                  hint="支持上传本地图或删去"
                  value={selectedStore.heroPhoto}
                  onChange={(url) => updateStore(selectedStore.id, { heroPhoto: url })}
                  presets={BUILTIN_STORE_PHOTOS}
                  maxDimension={960}
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 4: 品牌与会员界面 ==================== */}
          {activeTab === "brand" && (
            <div className="space-y-4 max-w-4xl">
              <div>
                <h2 className="font-serif text-lg font-bold text-[#1A1715]">品牌视觉与会员界面</h2>
                <p className="text-xs text-[#786D61]">自定义顶部书法 Logo、搜索框提示、堂食/自提文案、页脚署名与黑金会员卡样式</p>
              </div>

              <div className="p-5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-4">
                <div className="font-serif text-sm font-bold text-[#1A1715]">品牌顶栏与全局文案</div>
                <ImageFieldEditor
                  label="平板/桌面顶栏书法 Logo（留空则自动显示品牌文字）"
                  value={config.brand.topLogoUrl}
                  onChange={(url) =>
                    updateConfig((prev) => ({ ...prev, brand: { ...prev.brand, topLogoUrl: url } }))
                  }
                  presets={[{ label: "默认墨黑横标", url: "/assets/heshiliu-gold-horizontal.webp?v=2" }]}
                  maxDimension={480}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">品牌主名称</label>
                    <input
                      type="text"
                      value={config.brand.brandTitle}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, brand: { ...prev.brand, brandTitle: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">首页页脚品牌署名</label>
                    <input
                      type="text"
                      value={config.brand.footerText}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, brand: { ...prev.brand, footerText: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-serif text-[#5C5145]">点餐搜索框占位提示</label>
                    <input
                      type="text"
                      value={config.brand.searchPlaceholder}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          brand: { ...prev.brand, searchPlaceholder: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">堂食按钮文案</label>
                    <input
                      type="text"
                      value={config.brand.dineInLabel}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, brand: { ...prev.brand, dineInLabel: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">自提按钮文案</label>
                    <input
                      type="text"
                      value={config.brand.takeoutLabel}
                      onChange={(e) =>
                        updateConfig((prev) => ({ ...prev, brand: { ...prev.brand, takeoutLabel: e.target.value } }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="p-5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-4">
                <div className="font-serif text-sm font-bold text-[#1A1715]">盐引会员中心视觉</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">会员中心顶部标题</label>
                    <input
                      type="text"
                      value={config.memberUi.centerTitle}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          memberUi: { ...prev.memberUi, centerTitle: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-serif text-[#5C5145]">黑金会员卡标题</label>
                    <input
                      type="text"
                      value={config.memberUi.cardTitle}
                      onChange={(e) =>
                        updateConfig((prev) => ({
                          ...prev,
                          memberUi: { ...prev.memberUi, cardTitle: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 rounded-t-[4px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs"
                    />
                  </div>
                </div>
                <ImageFieldEditor
                  label="黑金会员卡右侧织锦底图"
                  value={config.memberUi.cardBgImage}
                  onChange={(url) =>
                    updateConfig((prev) => ({
                      ...prev,
                      memberUi: { ...prev.memberUi, cardBgImage: url },
                    }))
                  }
                  presets={[{ label: "默认石榴织锦", url: "/assets/patterns/pomegranate-brocade.webp" }]}
                  maxDimension={640}
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 5: 备份与重置 ==================== */}
          {activeTab === "sync" && (
            <div className="space-y-4 max-w-3xl">
              <div>
                <h2 className="font-serif text-lg font-bold text-[#1A1715]">配置备份、导入与恢复默认</h2>
                <p className="text-xs text-[#786D61]">
                  编辑端所有更改会自动保存在本地并实时广播给所有同源用户端页面；可随时导出 JSON 备份或恢复出厂默认。
                </p>
              </div>

              <div className="p-5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    onClick={handleDownloadJson}
                    className="rounded-full bg-[#1A1715] text-[#E2C285] font-serif font-bold text-xs px-4"
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" />
                    导出完整配置 JSON
                  </Button>

                  <input
                    ref={importFileRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportFile}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => importFileRef.current?.click()}
                    className="rounded-full border-[#DFD3BD] text-[#4C3F31] font-serif text-xs px-4"
                  >
                    <Upload className="w-3.5 h-3.5 mr-1.5" />
                    选择 JSON 文件导入
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (window.confirm("确定将所有菜品、图片与界面配置恢复为出厂默认状态吗？")) {
                        resetToDefaults()
                        notify("已恢复出厂默认配置并同步至用户端")
                      }
                    }}
                    className="rounded-full border-[#E5DCCB] text-[#B53226] hover:bg-[#FEE2E2]/60 font-serif text-xs px-4 ml-auto"
                  >
                    <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                    恢复出厂默认
                  </Button>
                </div>

                <div className="space-y-2 pt-2 border-t border-[#EFE8D8]">
                  <label className="text-xs font-serif font-bold text-[#4C3F31] block">或粘贴配置 JSON 恢复</label>
                  <textarea
                    rows={5}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder="粘贴导出的 JSON 配置内容..."
                    className="w-full p-3 rounded-t-[5px] bg-[#F7F3EB] border border-[#DFD3BD] text-xs font-mono text-[#1A1715] focus:outline-none focus:border-[#B68B4C]"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const res = importConfigJson(importText)
                      if (res.ok) {
                        setImportText("")
                        notify("配置导入成功并已同步至用户端")
                      } else {
                        notify(`导入失败：${res.error}`)
                      }
                    }}
                    className="rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif text-xs px-4"
                  >
                    <Sparkles className="w-3.5 h-3.5 mr-1" />
                    应用粘贴的配置
                  </Button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right Live Interactive Multi-Page Visual Preview Pane (lg+ screens, hidden on full canvas tab) */}
        {showPreview && activeTab !== "canvas" && (
          <aside className="hidden lg:flex w-[406px] xl:w-[426px] shrink-0 bg-[#EFE8D8]/70 border-l border-[#DFD3BD] flex-col items-center justify-center p-3.5">
            {activeTab === "promo" ? (
              <div className="w-full h-full flex flex-col items-center gap-2.5">
                <div className="w-full max-w-[390px] flex items-center justify-between px-1">
                  <span className="text-xs font-serif font-bold text-[#4C3F31] flex items-center gap-1.5">
                    <Megaphone className="w-3.5 h-3.5 text-[#B53226]" />
                    <span>宣传页面实时预览（390px）</span>
                  </span>
                  <span className="text-[10px] text-[#2E7D5B] font-serif">修改即时生效</span>
                </div>
                <div className="w-[376px] xl:w-[390px] flex-1 min-h-0 max-h-[790px] rounded-[28px] border-[6px] border-[#1A1715] bg-[#F7F3EB] shadow-2xl overflow-hidden">
                  <iframe
                    src="./#/promo"
                    title="何世榴品牌宣传页实时预览"
                    className="w-full h-full border-0 bg-[#F7F3EB]"
                  />
                </div>
              </div>
            ) : (
              <LiveVisualPreview
                defaultViewport="mobile"
                allowViewportSwitch={false}
                syncPage={
                  activeTab === "dishes"
                    ? "menu"
                    : activeTab === "stores"
                      ? "stores"
                      : activeTab === "brand"
                        ? "vip"
                        : "home"
                }
                syncStoreId={activeTab === "dishes" ? filterStoreId : activeTab === "stores" ? selectedStoreId : undefined}
                onNotify={notify}
                onSelectAdminTab={(tab) => setActiveTab(tab)}
              />
            )}
          </aside>
        )}
      </div>

      {/* ==================== DISH CREATE / EDIT MODAL ==================== */}
      {editingDish && (
        <div
          className="yb-backdrop-enter fixed inset-0 bg-black/50 backdrop-blur-[1px] z-50 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setEditingDish(null)}
        >
          <form
            onSubmit={handleSaveDish}
            className="yb-sheet-enter w-full max-w-xl max-h-[90vh] flex flex-col rounded-t-[10px] rounded-b-[6px] bg-[#FAF6EE] border border-[#DFD3BD] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#FCFBF8] border-b border-[#E5DCCB] flex items-center justify-between shrink-0">
              <h3 className="font-serif text-base font-bold text-[#1A1715]">
                {isNewDish ? "新增菜品" : `编辑菜品 · ${editingDish.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingDish(null)}
                className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-serif font-bold text-[#4C3F31]">菜品名称 *</label>
                  <input
                    type="text"
                    required
                    value={editingDish.name}
                    onChange={(e) => setEditingDish({ ...editingDish, name: e.target.value })}
                    placeholder="如：鲜锅仔姜兔"
                    className="w-full h-9 px-3 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-serif font-bold text-[#4C3F31]">售价（元）*</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={editingDish.price}
                    onChange={(e) => setEditingDish({ ...editingDish, price: Number(e.target.value) })}
                    className="w-full h-9 px-3 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-serif font-bold text-[#4C3F31]">所属门店</label>
                  <select
                    value={editingDish.storeId}
                    onChange={(e) => setEditingDish({ ...editingDish, storeId: e.target.value })}
                    className="w-full h-9 px-3 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs font-serif"
                  >
                    {config.stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-serif font-bold text-[#4C3F31]">所属分类</label>
                  <select
                    value={editingDish.category}
                    onChange={(e) => setEditingDish({ ...editingDish, category: e.target.value })}
                    className="w-full h-9 px-3 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs font-serif"
                  >
                    {config.categories.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.title} · {c.sub}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-serif font-bold text-[#4C3F31]">风味标签</label>
                  <input
                    type="text"
                    value={editingDish.tag}
                    onChange={(e) => setEditingDish({ ...editingDish, tag: e.target.value })}
                    placeholder="如：门店招牌 · 宴席主推"
                    className="w-full h-9 px-3 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-serif font-bold text-[#4C3F31]">菜品简介</label>
                  <textarea
                    rows={2}
                    value={editingDish.desc}
                    onChange={(e) => setEditingDish({ ...editingDish, desc: e.target.value })}
                    placeholder="简洁描述口感、食材与烹饪工艺..."
                    className="w-full p-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs"
                  />
                </div>
              </div>

              <ImageFieldEditor
                label="菜品实拍图"
                hint="建议 1:1 构图，支持上传/删去"
                value={editingDish.photo}
                onChange={(url) => setEditingDish({ ...editingDish, photo: url })}
                maxDimension={480}
              />

              <ImageFieldEditor
                label="卡片右下角水墨角饰（可选）"
                value={editingDish.inkImg}
                onChange={(url) => setEditingDish({ ...editingDish, inkImg: url })}
                presets={BUILTIN_INK_MOTIFS}
                maxDimension={240}
              />

              <label className="inline-flex items-center gap-2 text-xs text-[#5C5145] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingDish.hidden)}
                  onChange={(e) => setEditingDish({ ...editingDish, hidden: e.target.checked })}
                />
                <span>暂时下架（勾选后用户端不显示此菜品）</span>
              </label>
            </div>

            <div className="px-5 py-3 bg-[#FCFBF8] border-t border-[#E5DCCB] flex items-center justify-end gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingDish(null)}
                className="rounded-full border-[#DFD3BD] text-[#5C5145] font-serif text-xs px-4"
              >
                取消
              </Button>
              <Button
                type="submit"
                className="rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold text-xs px-5"
              >
                {isNewDish ? "确认新增并同步" : "保存并同步至用户端"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

export default AdminStudio
