import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react"
import {
  ALL_DISHES,
  STORES,
  type Dish,
  type StoreId,
  type StoreInfo,
} from "@/data/storesAndDishes"

export interface CmsStoreInfo extends Omit<StoreInfo, "id"> {
  id: string
  heroPhoto: string
}

export type CategoryIconName = "crown" | "flame" | "soup" | "coffee" | "sparkles" | "utensils"

export interface CmsCategory {
  key: string
  title: string
  sub: string
  icon: CategoryIconName
}

export interface CmsDish extends Omit<Dish, "storeId" | "category"> {
  storeId: string
  category: string
  hidden?: boolean
}

export interface HomeQuickAction {
  id: string
  title: string
  subtitle: string
  actionType: "notice" | "member" | "store"
  noticeText: string
  enabled: boolean
}

export interface HomePromoBanner {
  id: string
  title: string
  subtitle: string
  photo: string
  theme: "jade" | "amber" | "vermilion" | "ink"
  actionType: "menu" | "store" | "member"
  enabled: boolean
}

export interface HomeFeaturedCard {
  id: string
  name: string
  desc: string
  price: number
  photo: string
  motif: string
}

export interface MemberPlanConfig {
  id: string
  name: string
  price: number
  originalPrice: number
  badge: string
  perks: string
}

export type HomeSectionKey = "dual_cards" | "quick_actions" | "promo_banners" | "desktop_featured"
export type DualCardKey = "order" | "benefit"

export function reorderList<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= list.length || toIndex >= list.length) {
    return list
  }
  const next = [...list]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

export interface PromoPageConfig {
  heroPhoto: string
  heroLine1: string
  heroLine2: string
  heroPrimaryCta: string
  heroSecondaryCta: string
  milestoneRightTop: string
  milestoneRightBottom: string
  overviewTitle: string
  overviewSub: string
  overviewHeading: string
  overviewPara1: string
  overviewPara2: string
  overviewBgPhoto: string
  appTitle: string
  appSub: string
  appWatermark: string
  appPromoHeadline: string
  appPromoDesc: string
  appCtaText: string
  footerCopyright: string
  footerStoresLine: string
  /** 毛玻璃模糊半径 px */
  glassBlur: number
  /** 毛玻璃底色不透明度 0-100（越高越实、越暗） */
  glassTint: number
  /** 毛玻璃背景亮度 50-110（%） */
  glassBrightness: number
  /** 毛玻璃色彩饱和度 80-200（%） */
  glassSaturate: number
  /** 菜品流动播放一圈时长（秒） */
  dishMarqueeSeconds: number
}

export interface CmsConfig {
  version: number
  updatedAt: string
  brand: {
    topLogoUrl: string
    brandTitle: string
    footerText: string
    searchPlaceholder: string
    dineInLabel: string
    takeoutLabel: string
  }
  home: {
    heroLine1: string
    heroLine2: string
    dualCardOrder: DualCardKey[]
    sectionOrder: HomeSectionKey[]
    orderCard: {
      title: string
      subtitle: string
      photo: string
    }
    benefitCard: {
      title: string
      subtitle: string
      photo: string
    }
    quickActions: HomeQuickAction[]
    promoBanners: HomePromoBanner[]
    showDesktopFeatured: boolean
    desktopFeaturedTitle: string
    desktopFeatured: HomeFeaturedCard[]
  }
  memberUi: {
    centerTitle: string
    cardTitle: string
    cardBgImage: string
    promoBannerTitle: string
    promoBannerSub: string
    plans: MemberPlanConfig[]
  }
  promo: PromoPageConfig
  stores: CmsStoreInfo[]
  categories: CmsCategory[]
  dishes: CmsDish[]
}

const CMS_STORAGE_KEY = "heshiliu_cms_config_v1"

/** Upgrade older saved promo settings (old default marquee 45s / 慢 → new default 22s) */
function migratePromo(p: PromoPageConfig): PromoPageConfig {
  if (!p.dishMarqueeSeconds || p.dishMarqueeSeconds === 45) return { ...p, dishMarqueeSeconds: 22 }
  return p
}
const CMS_CHANNEL_NAME = "heshiliu_cms_sync"

export const DEFAULT_STORE_HERO_PHOTOS: Record<string, string> = {
  "zigong-yan": "/assets/stores/store-shiyuan-gate.webp",
  "wenjiang-yazhouwan": "/assets/stores/store-yazhouwan.webp",
  "wenjiang-yuanzi": "/assets/stores/store-courtyard.webp",
  "wenjiang-shiliujing": "/assets/stores/store-wood-door.webp",
  "zigong-shiliujing": "/assets/stores/store-zigong.webp",
}

export const BUILTIN_INK_MOTIFS = [
  { label: "泼墨环", url: "/assets/ink-splash.webp" },
  { label: "禅意圆", url: "/assets/ink-enso.webp" },
  { label: "水墨荷", url: "/assets/ink-lotus.webp" },
  { label: "水墨竹", url: "/assets/ink-bamboo.webp" },
  { label: "水墨山", url: "/assets/ink-mountain.webp" },
  { label: "水墨灯", url: "/assets/ink-lantern.webp" },
  { label: "水墨龙", url: "/assets/ink-dragon.webp" },
  { label: "水墨印", url: "/assets/ink-bold.webp" },
] as const

export const BUILTIN_STORE_PHOTOS = [
  { label: "自贡宴门楼", url: "/assets/stores/store-shiyuan-gate.webp" },
  { label: "温江亚洲湾", url: "/assets/stores/store-yazhouwan.webp" },
  { label: "何世榴·院子", url: "/assets/stores/store-courtyard.webp" },
  { label: "温江拾六井", url: "/assets/stores/store-wood-door.webp" },
  { label: "自贡拾六井", url: "/assets/stores/store-zigong.webp" },
] as const

export function createDefaultCmsConfig(): CmsConfig {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    brand: {
      topLogoUrl: "/assets/heshiliu-gold-horizontal.webp?v=2",
      brandTitle: "何世榴 · 自贡宴",
      footerText: "何世榴 · 自贡宴 / 拾六井",
      searchPlaceholder: "搜索菜品，如鲜锅兔、开水白菜...",
      dineInLabel: "堂食点单",
      takeoutLabel: "到店自提",
    },
    home: {
      heroLine1: "千年盐都",
      heroLine2: "传世盐帮味",
      dualCardOrder: ["order", "benefit"],
      sectionOrder: ["dual_cards", "quick_actions", "promo_banners", "desktop_featured"],
      orderCard: {
        title: "点餐",
        subtitle: "在线点单不用等",
        photo: "/assets/dishes/hsl-08.webp",
      },
      benefitCard: {
        title: "福利",
        subtitle: "奉上一手礼遇",
        photo: "",
      },
      quickActions: [
        {
          id: "banquet",
          title: "宴席预约",
          subtitle: "包厢免服务费",
          actionType: "notice",
          noticeText: "已为您开启自贡宴包厢预约通道",
          enabled: true,
        },
        {
          id: "giftcard",
          title: "何氏礼卡",
          subtitle: "赠TA心意·礼赠美好",
          actionType: "member",
          noticeText: "",
          enabled: true,
        },
        {
          id: "stores",
          title: "五店导航",
          subtitle: "自贡 · 成都温江",
          actionType: "store",
          noticeText: "",
          enabled: true,
        },
      ],
      promoBanners: [
        {
          id: "hot-info",
          title: "爆品资讯",
          subtitle: `自贡宴时令上新 · ${ALL_DISHES.length}道风味 ›`,
          photo: "/assets/dishes/hsl-01.webp",
          theme: "jade",
          actionType: "menu",
          enabled: true,
        },
        {
          id: "brand-info",
          title: "品牌资讯",
          subtitle: "千年盐都 · 门店风物巡礼 ›",
          photo: "/assets/dishes/hsl-06.webp",
          theme: "amber",
          actionType: "store",
          enabled: true,
        },
      ],
      showDesktopFeatured: true,
      desktopFeaturedTitle: "当季盐帮招牌推荐",
      desktopFeatured: [
        {
          id: "feat-1",
          name: "国宴开水白菜",
          desc: "清汤见底 · 极鲜醇厚",
          price: 68,
          photo: "/assets/dishes/hsl-01.webp",
          motif: "/assets/ink-lotus.webp",
        },
        {
          id: "feat-2",
          name: "古法脆皮兔卷",
          desc: "外酥里嫩 · 盐帮招牌",
          price: 78,
          photo: "/assets/dishes/hsl-08.webp",
          motif: "/assets/ink-bamboo.webp",
        },
        {
          id: "feat-3",
          name: "双味脆皮鱼",
          desc: "酸甜鲜辣 · 一鱼双享",
          price: 118,
          photo: "/assets/dishes/hsl-06.webp",
          motif: "/assets/ink-mountain.webp",
        },
      ],
    },
    memberUi: {
      centerTitle: "盐引会员中心",
      cardTitle: "何世榴 · 盐引美食家",
      cardBgImage: "/assets/patterns/pomegranate-brocade.webp",
      promoBannerTitle: "10 积分抽盐帮礼盒",
      promoBannerSub: "幸运大转盘 · 赢取满减礼券与招牌菜兑换券",
      plans: [
        {
          id: "month",
          name: "盐引月卡",
          price: 19.9,
          originalPrice: 39,
          badge: "轻享尝鲜",
          perks: "月享 2 张无门槛券 + 堂食 95 折",
        },
        {
          id: "quarter",
          name: "盐引季卡",
          price: 49.9,
          originalPrice: 118,
          badge: "人气推荐",
          perks: "季享 6 张立减券 + 堂食 9 折 + 赠甜品",
        },
        {
          id: "year",
          name: "黑金年卡",
          price: 158,
          originalPrice: 398,
          badge: "尊享特惠",
          perks: "全年 24 张宴席券 + 85 折 + 包厢免服务费",
        },
      ],
    },
    promo: {
      heroPhoto: "/assets/stores/store-shiyuan-gate.webp",
      heroLine1: "千年盐都",
      heroLine2: "传世盐帮味",
      heroPrimaryCta: "进入用户端点餐",
      heroSecondaryCta: "探索五店风物",
      milestoneRightTop: "自贡 · 成都温江直营",
      milestoneRightBottom: "何世榴 · 自贡宴 / 拾六井",
      overviewTitle: "品牌理念",
      overviewSub: "千年盐都 · 融古创新",
      overviewHeading: "何世榴在川南",
      overviewPara1:
        "自贡因盐设市、因盐兴菜。盐商大贾重礼好宴，历代灶师以自流井卤水盐为骨，融川南嫩仔姜、二荆条鲜椒与文火清汤，孕育出“味厚、鲜辣、清雅并存”的盐帮饮食风范。",
      overviewPara2:
        "何世榴承古而不泥古——在「自贡宴」与「院子」续写官府雅席的温润气韵，于「拾六井」留住老灶猛火的市井烟火，让千年盐都滋味走进当代日常与每一场重要团聚。",
      overviewBgPhoto: "/assets/stores/store-courtyard.webp",
      appTitle: "在线点餐与盐引会员",
      appSub: "手机 / 平板 / 桌面全端直达",
      appWatermark: "千年盐都 传世盐帮味",
      appPromoHeadline: "点击或扫码进入顾客端，享专属礼遇",
      appPromoDesc: "注册即赠 100 盐晶积分与 ¥20 新客礼券，在线选味免排队，黑金盐引低至 85 折。",
      appCtaText: "立即打开用户端点餐",
      footerCopyright: "自贡何世榴餐饮管理有限公司 版权所有",
      footerStoresLine: "直营门店：自贡宴旗舰店 · 温江亚洲湾店 · 何世榴·院子 · 温江拾六井 · 自贡拾六井",
      glassBlur: 18,
      glassTint: 68,
      glassBrightness: 88,
      glassSaturate: 130,
      dishMarqueeSeconds: 22,
    },
    stores: STORES.map((st) => ({
      ...st,
      heroPhoto: DEFAULT_STORE_HERO_PHOTOS[st.id] ?? "/assets/stores/store-shiyuan-gate.webp",
    })),
    categories: [
      { key: "signature", title: "招牌宴", sub: "主推", icon: "crown" },
      { key: "wok", title: "猛火炒", sub: "急烹", icon: "flame" },
      { key: "braise", title: "古法烧", sub: "慢煨", icon: "soup" },
      { key: "cold_dessert", title: "汤点凉", sub: "解辣", icon: "coffee" },
    ],
    dishes: ALL_DISHES.map((d) => ({ ...d, hidden: false })),
  }
}

function loadCmsConfig(): CmsConfig {
  const defaults = createDefaultCmsConfig()
  try {
    const raw = window.localStorage.getItem(CMS_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<CmsConfig>
    if (!parsed || typeof parsed !== "object") return defaults
    return {
      ...defaults,
      ...parsed,
      brand: { ...defaults.brand, ...(parsed.brand ?? {}) },
      home: {
        ...defaults.home,
        ...(parsed.home ?? {}),
        dualCardOrder:
          Array.isArray(parsed.home?.dualCardOrder) && parsed.home.dualCardOrder.length === 2
            ? parsed.home.dualCardOrder
            : defaults.home.dualCardOrder,
        sectionOrder:
          Array.isArray(parsed.home?.sectionOrder) && parsed.home.sectionOrder.length > 0
            ? parsed.home.sectionOrder
            : defaults.home.sectionOrder,
        orderCard: { ...defaults.home.orderCard, ...(parsed.home?.orderCard ?? {}) },
        benefitCard: { ...defaults.home.benefitCard, ...(parsed.home?.benefitCard ?? {}) },
        quickActions: Array.isArray(parsed.home?.quickActions)
          ? parsed.home.quickActions
          : defaults.home.quickActions,
        promoBanners: Array.isArray(parsed.home?.promoBanners)
          ? parsed.home.promoBanners
          : defaults.home.promoBanners,
        desktopFeatured: Array.isArray(parsed.home?.desktopFeatured)
          ? parsed.home.desktopFeatured
          : defaults.home.desktopFeatured,
      },
      memberUi: {
        ...defaults.memberUi,
        ...(parsed.memberUi ?? {}),
        plans: Array.isArray(parsed.memberUi?.plans) ? parsed.memberUi.plans : defaults.memberUi.plans,
      },
      promo: migratePromo({ ...defaults.promo, ...(parsed.promo ?? {}) }),
      stores: Array.isArray(parsed.stores) && parsed.stores.length > 0 ? parsed.stores : defaults.stores,
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : defaults.categories,
      dishes: Array.isArray(parsed.dishes) ? parsed.dishes : defaults.dishes,
    }
  } catch {
    return defaults
  }
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 640,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("读取图片失败"))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error("图片格式不支持"))
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement("canvas")
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext("2d")
        if (!ctx) {
          resolve(String(reader.result))
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        // Preserve PNG transparency for small logos, otherwise use JPEG for compact storage
        const usePng = file.type === "image/png" && maxDimension <= 520
        resolve(usePng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", quality))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

interface CmsContextValue {
  config: CmsConfig
  updateConfig: (updater: (prev: CmsConfig) => CmsConfig) => void
  addDish: (dish: Omit<CmsDish, "id">) => CmsDish
  updateDish: (id: string, patch: Partial<CmsDish>) => void
  deleteDish: (id: string) => void
  reorderDishes: (sourceId: string, targetId: string) => void
  addStore: (store: Omit<CmsStoreInfo, "id"> & { id?: string }) => CmsStoreInfo
  updateStore: (id: string, patch: Partial<CmsStoreInfo>) => void
  deleteStore: (id: string) => void
  reorderStores: (sourceId: string, targetId: string) => void
  addCategory: (cat: Omit<CmsCategory, "key"> & { key?: string }) => CmsCategory
  updateCategory: (key: string, patch: Partial<CmsCategory>) => void
  deleteCategory: (key: string) => void
  reorderCategories: (sourceKey: string, targetKey: string) => void
  resetToDefaults: () => void
  exportConfigJson: () => string
  importConfigJson: (jsonStr: string) => { ok: boolean; error?: string }
}

const CmsContext = createContext<CmsContextValue | null>(null)

export function CmsProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<CmsConfig>(() => loadCmsConfig())

  const persistAndBroadcast = useCallback((next: CmsConfig) => {
    const stamped: CmsConfig = { ...next, updatedAt: new Date().toISOString() }
    try {
      window.localStorage.setItem(CMS_STORAGE_KEY, JSON.stringify(stamped))
    } catch {
      // Ignore quota errors gracefully
    }
    try {
      const ch = new BroadcastChannel(CMS_CHANNEL_NAME)
      ch.postMessage({ type: "CMS_UPDATED", updatedAt: stamped.updatedAt })
      ch.close()
    } catch {
      // BroadcastChannel fallback relies on storage event
    }
    return stamped
  }, [])

  const updateConfig = useCallback(
    (updater: (prev: CmsConfig) => CmsConfig) => {
      setConfig((prev) => persistAndBroadcast(updater(prev)))
    },
    [persistAndBroadcast]
  )

  // Listen to cross-tab updates (Customer End receives live updates from Editor End)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === CMS_STORAGE_KEY) {
        setConfig(loadCmsConfig())
      }
    }
    window.addEventListener("storage", onStorage)

    let ch: BroadcastChannel | null = null
    try {
      ch = new BroadcastChannel(CMS_CHANNEL_NAME)
      ch.onmessage = (ev) => {
        if (ev.data?.type === "CMS_UPDATED") {
          setConfig(loadCmsConfig())
        }
      }
    } catch {
      ch = null
    }

    return () => {
      window.removeEventListener("storage", onStorage)
      ch?.close()
    }
  }, [])

  const addDish = useCallback(
    (dish: Omit<CmsDish, "id">): CmsDish => {
      const created: CmsDish = {
        ...dish,
        id: `dish-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      }
      updateConfig((prev) => ({
        ...prev,
        dishes: [created, ...prev.dishes],
      }))
      return created
    },
    [updateConfig]
  )

  const updateDish = useCallback(
    (id: string, patch: Partial<CmsDish>) => {
      updateConfig((prev) => ({
        ...prev,
        dishes: prev.dishes.map((d) => (d.id === id ? { ...d, ...patch } : d)),
      }))
    },
    [updateConfig]
  )

  const deleteDish = useCallback(
    (id: string) => {
      updateConfig((prev) => ({
        ...prev,
        dishes: prev.dishes.filter((d) => d.id !== id),
      }))
    },
    [updateConfig]
  )

  const reorderDishes = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return
      updateConfig((prev) => {
        const fromIdx = prev.dishes.findIndex((d) => d.id === sourceId)
        const toIdx = prev.dishes.findIndex((d) => d.id === targetId)
        if (fromIdx === -1 || toIdx === -1) return prev
        return { ...prev, dishes: reorderList(prev.dishes, fromIdx, toIdx) }
      })
    },
    [updateConfig]
  )

  const addStore = useCallback(
    (store: Omit<CmsStoreInfo, "id"> & { id?: string }): CmsStoreInfo => {
      const created: CmsStoreInfo = {
        ...store,
        id: store.id?.trim() || `store-${Date.now().toString(36)}`,
      }
      updateConfig((prev) => ({
        ...prev,
        stores: [...prev.stores, created],
      }))
      return created
    },
    [updateConfig]
  )

  const updateStore = useCallback(
    (id: string, patch: Partial<CmsStoreInfo>) => {
      updateConfig((prev) => ({
        ...prev,
        stores: prev.stores.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      }))
    },
    [updateConfig]
  )

  const deleteStore = useCallback(
    (id: string) => {
      updateConfig((prev) => {
        if (prev.stores.length <= 1) return prev
        return {
          ...prev,
          stores: prev.stores.filter((s) => s.id !== id),
          dishes: prev.dishes.filter((d) => d.storeId !== id),
        }
      })
    },
    [updateConfig]
  )

  const reorderStores = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return
      updateConfig((prev) => {
        const fromIdx = prev.stores.findIndex((s) => s.id === sourceId)
        const toIdx = prev.stores.findIndex((s) => s.id === targetId)
        if (fromIdx === -1 || toIdx === -1) return prev
        return { ...prev, stores: reorderList(prev.stores, fromIdx, toIdx) }
      })
    },
    [updateConfig]
  )

  const addCategory = useCallback(
    (cat: Omit<CmsCategory, "key"> & { key?: string }): CmsCategory => {
      const created: CmsCategory = {
        key: cat.key?.trim() || `cat-${Date.now().toString(36)}`,
        title: cat.title.trim() || "新分类",
        sub: cat.sub.trim() || "精选",
        icon: cat.icon || "sparkles",
      }
      updateConfig((prev) => ({
        ...prev,
        categories: [...prev.categories, created],
      }))
      return created
    },
    [updateConfig]
  )

  const updateCategory = useCallback(
    (key: string, patch: Partial<CmsCategory>) => {
      updateConfig((prev) => ({
        ...prev,
        categories: prev.categories.map((c) => (c.key === key ? { ...c, ...patch } : c)),
      }))
    },
    [updateConfig]
  )

  const deleteCategory = useCallback(
    (key: string) => {
      updateConfig((prev) => {
        if (prev.categories.length <= 1) return prev
        const remaining = prev.categories.filter((c) => c.key !== key)
        const fallbackKey = remaining[0].key
        return {
          ...prev,
          categories: remaining,
          dishes: prev.dishes.map((d) => (d.category === key ? { ...d, category: fallbackKey } : d)),
        }
      })
    },
    [updateConfig]
  )

  const reorderCategories = useCallback(
    (sourceKey: string, targetKey: string) => {
      if (sourceKey === targetKey) return
      updateConfig((prev) => {
        const fromIdx = prev.categories.findIndex((c) => c.key === sourceKey)
        const toIdx = prev.categories.findIndex((c) => c.key === targetKey)
        if (fromIdx === -1 || toIdx === -1) return prev
        return { ...prev, categories: reorderList(prev.categories, fromIdx, toIdx) }
      })
    },
    [updateConfig]
  )

  const resetToDefaults = useCallback(() => {
    const fresh = createDefaultCmsConfig()
    setConfig(persistAndBroadcast(fresh))
  }, [persistAndBroadcast])

  const exportConfigJson = useCallback(() => JSON.stringify(config, null, 2), [config])

  const importConfigJson = useCallback(
    (jsonStr: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(jsonStr) as Partial<CmsConfig>
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.dishes) || !Array.isArray(parsed.stores)) {
          return { ok: false, error: "JSON 格式不完整，缺少 stores 或 dishes 字段" }
        }
        const defaults = createDefaultCmsConfig()
        const merged: CmsConfig = {
          ...defaults,
          ...parsed,
          brand: { ...defaults.brand, ...(parsed.brand ?? {}) },
          home: { ...defaults.home, ...(parsed.home ?? {}) },
          memberUi: { ...defaults.memberUi, ...(parsed.memberUi ?? {}) },
          promo: migratePromo({ ...defaults.promo, ...(parsed.promo ?? {}) }),
          stores: parsed.stores.length > 0 ? parsed.stores : defaults.stores,
          dishes: parsed.dishes,
        }
        setConfig(persistAndBroadcast(merged))
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "JSON 解析失败" }
      }
    },
    [persistAndBroadcast]
  )

  return (
    <CmsContext.Provider
      value={{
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
        updateCategory,
        deleteCategory,
        reorderCategories,
        resetToDefaults,
        exportConfigJson,
        importConfigJson,
      }}
    >
      {children}
    </CmsContext.Provider>
  )
}

export function useCms() {
  const ctx = useContext(CmsContext)
  if (!ctx) throw new Error("useCms must be used within CmsProvider")
  return ctx
}

export type { StoreId }
