import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { ALL_DISHES, STORES, type Dish, type DishCategory, type StoreId, type StoreInfo } from "@/data/storesAndDishes"
import { useCms, type CmsStoreInfo } from "@/context/CmsContext"

export type { Dish, DishCategory, StoreId, StoreInfo }
export { ALL_DISHES, STORES }

export interface CartEntry {
  dishId: string
  uid: string
  storeId: string
  name: string
  photo: string
  spec: string
  price: number
}

export interface OrderRecord {
  id: string
  storeName: string
  diningType: "堂食" | "自提"
  createdAt: string
  status: "炒制中" | "已完成"
  total: number
  originalTotal?: number
  savedAmount?: number
  earnedPoints?: number
  paidByBalance?: boolean
  items: { name: string; photo: string; spec: string; price: number }[]
}

export interface ReceiptRecord {
  orderNo: string
  time: string
  storeName: string
  table: string
  items: CartEntry[]
  originalTotal: number
  savedAmount: number
  total: number
  earnedPoints: number
  paidByBalance: boolean
  couponTitle?: string
}

export interface MemberCoupon {
  id: string
  amount: number
  amountLabel: string
  minSpend: number
  type: "cash" | "dish"
  title: string
  scope: string
  expire: string
  tag: string
  used: boolean
}

export interface ActiveSaltPlan {
  id: "year" | "quarter" | "month"
  name: string
  discount: number
  expireAt: string
}

export interface MemberLog {
  id: string
  time: string
  title: string
  delta: string
  category: "points" | "balance" | "coupon" | "plan"
}

export interface MemberState {
  id: string
  name: string
  avatarChar: string
  avatarUrl?: string
  gender?: "男" | "女" | ""
  phone: string
  password: string
  birthday: string
  tastePref: "清鲜微辛" | "盐商鲜麻" | "自贡烈焰"
  cardNo: string
  balance: number
  principalBalance: number
  bonusBalance: number
  points: number
  growth: number
  couponReminder: boolean
  activePlan: ActiveSaltPlan | null
  coupons: MemberCoupon[]
  logs: MemberLog[]
  profileCompleted: boolean
  reviewedOrderIds: string[]
}

export interface MemberTierInfo {
  level: 1 | 2 | 3 | 4
  code: string
  name: string
  discount: number
  discountLabel: string
  multiplier: number
  nextThreshold: number | null
  nextName: string | null
  progressPct: number
}

export const SALT_PLANS = [
  {
    id: "year" as const,
    name: "盐引年卡",
    shortName: "年卡",
    price: 198,
    origPrice: 360,
    discount: 0.88,
    bonusCouponAmount: 50,
    bonusCouponMinSpend: 0,
    bonusCouponTitle: "盐引年卡·¥50无门槛立减券",
    badge: "赠50元无门槛券",
    hot: true,
    days: 365,
    perks: ["全年堂食菜品 88 折", "开卡即赠 ¥50 无门槛礼券", "自贡宴包厢优先留位免服务费", "生日当月赠招牌菜一份"],
  },
  {
    id: "quarter" as const,
    name: "盐引季卡",
    shortName: "季卡",
    price: 68,
    origPrice: 108,
    discount: 0.92,
    bonusCouponAmount: 10,
    bonusCouponMinSpend: 0,
    bonusCouponTitle: "盐引季卡·¥10无门槛礼券",
    badge: "加赠10元礼券",
    hot: false,
    days: 90,
    perks: ["90 天堂食菜品 92 折", "开卡即赠 ¥10 无门槛礼券", "堂食消费享 1.5 倍盐晶积分", "免茶位费礼遇（限 2 位）"],
  },
  {
    id: "month" as const,
    name: "盐引月卡",
    shortName: "月卡",
    price: 29.9,
    origPrice: 45,
    discount: 0.95,
    bonusCouponAmount: 15,
    bonusCouponMinSpend: 100,
    bonusCouponTitle: "盐引月卡·满100减15礼券",
    badge: "限时尝鲜价",
    hot: false,
    days: 30,
    perks: ["30 天堂食菜品 95 折", "赠 ¥15 满百减免券 1 张", "点单优先呈单通道", "随时可升级补差转年卡"],
  },
] as const

export const POINTS_REWARDS = [
  {
    id: "p1",
    name: "古法黑芝麻莲子千层糕",
    points: 480,
    photo: "/assets/dishes/hsl-40.jpg",
    tag: "人气甜点",
    couponType: "dish" as const,
    couponAmount: 0,
    couponLabel: "赠菜",
    minSpend: 0,
  },
  {
    id: "p2",
    name: "自贡冷吃兔礼盒兑换券",
    points: 1200,
    photo: "/assets/dishes/hsl-08.jpg",
    tag: "非遗伴手礼",
    couponType: "dish" as const,
    couponAmount: 0,
    couponLabel: "赠礼",
    minSpend: 0,
  },
  {
    id: "p3",
    name: "¥30 盐帮菜无门槛代金券",
    points: 800,
    photo: "/assets/dishes/hsl-01.jpg",
    tag: "全场通用",
    couponType: "cash" as const,
    couponAmount: 30,
    couponLabel: "¥30",
    minSpend: 0,
  },
  {
    id: "p4",
    name: "桂花冰粉 / 桂花乌龙茶券",
    points: 260,
    photo: "/assets/dishes/hsl-06.jpg",
    tag: "解辣必备",
    couponType: "dish" as const,
    couponAmount: 0,
    couponLabel: "赠饮",
    minSpend: 0,
  },
] as const

const ACCOUNTS_STORAGE_KEY = "heshiliu_accounts_v2"
const ACTIVE_ACCOUNT_KEY = "heshiliu_active_account_v2"
const LEGACY_MEMBER_KEY = "heshiliu_member_state_v1"

const GUEST_MEMBER: MemberState = {
  id: "guest",
  name: "未登录访客",
  avatarChar: "客",
  phone: "未绑定手机号",
  password: "",
  birthday: "",
  tastePref: "盐商鲜麻",
  cardNo: "GUEST",
  balance: 0,
  principalBalance: 0,
  bonusBalance: 0,
  points: 0,
  growth: 0,
  couponReminder: false,
  activePlan: null,
  coupons: [],
  logs: [],
  profileCompleted: false,
  reviewedOrderIds: [],
}

const DEFAULT_DEMO_ACCOUNT: MemberState = {
  id: "acc-demo-lin",
  name: "林先生",
  avatarChar: "何",
  phone: "13800136486",
  password: "123456",
  birthday: "1994-08-16",
  tastePref: "盐商鲜麻",
  cardNo: "HSL-8809-2026",
  balance: 0,
  principalBalance: 0,
  bonusBalance: 0,
  points: 2680,
  growth: 2680,
  couponReminder: false,
  activePlan: null,
  coupons: [
    {
      id: "c-init-1",
      amount: 50,
      amountLabel: "¥50",
      minSpend: 298,
      type: "cash",
      title: "自贡宴·宴席专享立减券",
      scope: "堂食点单可用",
      expire: "2026-12-31 到期",
      tag: "黑金专享",
      used: false,
    },
    {
      id: "c-init-2",
      amount: 15,
      amountLabel: "¥15",
      minSpend: 98,
      type: "cash",
      title: "盐引美食家回馈礼券",
      scope: "堂食 / 到店自提均可核销",
      expire: "2026-12-20 到期",
      tag: "即将到期",
      used: false,
    },
    {
      id: "c-init-3",
      amount: 0,
      amountLabel: "赠菜",
      minSpend: 0,
      type: "dish",
      title: "古法黑芝麻莲子千层糕 1 份",
      scope: "堂食下单勾选即可随单赠送",
      expire: "2027-01-15 到期",
      tag: "伴手礼遇",
      used: false,
    },
  ],
  logs: [
    {
      id: "log-init-1",
      time: "12-05 18:32",
      title: "自贡宴堂食消费累计盐晶",
      delta: "+189 盐晶",
      category: "points",
    },
    {
      id: "log-init-2",
      time: "12-03 19:15",
      title: "拾六井堂食消费累计盐晶",
      delta: "+189 盐晶",
      category: "points",
    },
  ],
  profileCompleted: false,
  reviewedOrderIds: [],
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "")
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}****${digits.slice(7)}`
  }
  return phone
}

function nowStamp(): string {
  const d = new Date()
  const mo = String(d.getMonth() + 1).padStart(2, "0")
  const da = String(d.getDate()).padStart(2, "0")
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  return `${mo}-${da} ${hh}:${mm}`
}

export function computeTier(growth: number, activePlan: ActiveSaltPlan | null): MemberTierInfo {
  let base: MemberTierInfo
  if (growth >= 3000) {
    base = {
      level: 4,
      code: "V4",
      name: "传世盐督",
      discount: 0.85,
      discountLabel: "85折",
      multiplier: 2,
      nextThreshold: null,
      nextName: null,
      progressPct: 100,
    }
  } else if (growth >= 2000) {
    base = {
      level: 3,
      code: "V3",
      name: "黑金盐引",
      discount: 0.88,
      discountLabel: "88折",
      multiplier: 1.5,
      nextThreshold: 3000,
      nextName: "传世盐督 V4",
      progressPct: Math.min(100, Math.round((growth / 3000) * 100)),
    }
  } else if (growth >= 1000) {
    base = {
      level: 2,
      code: "V2",
      name: "盐商雅客",
      discount: 0.95,
      discountLabel: "95折",
      multiplier: 1.2,
      nextThreshold: 2000,
      nextName: "黑金盐引 V3",
      progressPct: Math.min(100, Math.round((growth / 2000) * 100)),
    }
  } else {
    base = {
      level: 1,
      code: "V1",
      name: "盐引初客",
      discount: 1,
      discountLabel: "原价积分",
      multiplier: 1,
      nextThreshold: 1000,
      nextName: "盐商雅客 V2",
      progressPct: Math.min(100, Math.round((growth / 1000) * 100)),
    }
  }

  if (activePlan && activePlan.discount < base.discount) {
    return {
      ...base,
      discount: activePlan.discount,
      discountLabel: `${Math.round(activePlan.discount * 100)}折`,
    }
  }
  return base
}

function loadInitialAccounts(): MemberState[] {
  try {
    const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as MemberState[]
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((a) => ({
          ...DEFAULT_DEMO_ACCOUNT,
          ...a,
          avatarChar: a.avatarChar || a.name?.slice(0, 1) || "何",
          password: a.password || "123456",
          coupons: Array.isArray(a.coupons) ? a.coupons : [],
          logs: Array.isArray(a.logs) ? a.logs : [],
          reviewedOrderIds: Array.isArray(a.reviewedOrderIds) ? a.reviewedOrderIds : [],
        }))
      }
    }
    // Migrate v1 member state seamlessly if present
    const legacy = window.localStorage.getItem(LEGACY_MEMBER_KEY)
    if (legacy) {
      const old = JSON.parse(legacy) as Partial<MemberState>
      return [
        {
          ...DEFAULT_DEMO_ACCOUNT,
          ...old,
          id: DEFAULT_DEMO_ACCOUNT.id,
          phone: old.phone && !old.phone.includes("*") ? old.phone : DEFAULT_DEMO_ACCOUNT.phone,
        },
      ]
    }
  } catch {
    // ignore
  }
  return [DEFAULT_DEMO_ACCOUNT]
}

function loadActiveAccountId(accounts: MemberState[]): string | null {
  try {
    const saved = window.localStorage.getItem(ACTIVE_ACCOUNT_KEY)
    if (saved === "__LOGGED_OUT__") return null
    if (saved && accounts.some((a) => a.id === saved)) return saved
  } catch {
    // ignore
  }
  return accounts[0]?.id ?? null
}

interface SubmitOrderOptions {
  couponId?: string | null
  useBalance?: boolean
}

export interface ProfileUpdatePayload {
  name: string
  phone: string
  avatarChar?: string
  avatarUrl?: string
  gender?: "男" | "女" | ""
  birthday?: string
  tastePref?: "清鲜微辛" | "盐商鲜麻" | "自贡烈焰"
}

interface StoreContextValue {
  currentStore: CmsStoreInfo
  setStoreId: (id: string) => void
  diningMode: "堂食" | "自提"
  setDiningMode: (mode: "堂食" | "自提") => void
  orderHistory: OrderRecord[]
  notice: string | null
  lastReceipt: ReceiptRecord | null
  isLoggedIn: boolean
  accounts: MemberState[]
  member: MemberState
  memberTier: MemberTierInfo
  availableCoupons: MemberCoupon[]
  selectedCouponId: string | null
  setSelectedCouponId: (id: string | null) => void
  submitOrder: (items: CartEntry[], options?: SubmitOrderOptions) => ReceiptRecord
  activatePlan: (planId: "year" | "quarter" | "month") => boolean
  rechargeBalance: (amount: number, bonus: number) => void
  redeemReward: (rewardId: string) => boolean
  playPointsLottery: () => void
  redeemCouponCode: (code: string) => { ok: boolean; error?: string }
  redeemRechargeCode: (code: string) => { ok: boolean; error?: string }
  toggleCouponReminder: () => void
  updateMemberProfile: (payload: ProfileUpdatePayload) => void
  loginAccount: (phone: string, password: string) => { ok: boolean; error?: string }
  registerAccount: (name: string, phone: string, password: string) => { ok: boolean; error?: string }
  switchAccount: (accountId: string) => void
  logoutAccount: () => void
  changePassword: (oldPwd: string, newPwd: string) => { ok: boolean; error?: string }
  deleteAccount: (accountId: string) => void
  reviewOrder: (orderId: string, storeName: string) => void
  resetMemberDemo: () => void
  callService: () => void
  showNotice: (msg: string) => void
  clearNotice: () => void
  clearReceipt: () => void
}

const StoreContext = createContext<StoreContextValue | null>(null)

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { config } = useCms()
  const [storeId, setStoreIdState] = useState<string>(() => {
    const scanned = new URLSearchParams(location.search).get("storeId")
    if (scanned && config.stores.some(store => store.id === scanned)) return scanned
    try {
      const saved = window.sessionStorage.getItem("heshiliu_entry_store")
      if (saved && config.stores.some((s) => s.id === saved)) return saved
    } catch {
      // ignore
    }
    return config.stores[0]?.id ?? "zigong-yan"
  })
  const [diningMode, setDiningMode] = useState<"堂食" | "自提">("堂食")
  const [notice, setNotice] = useState<string | null>(null)
  const [lastReceipt, setLastReceipt] = useState<ReceiptRecord | null>(null)
  const [seq, setSeq] = useState(2026)
  const [accounts, setAccounts] = useState<MemberState[]>(loadInitialAccounts)
  const [activeAccountId, setActiveAccountId] = useState<string | null>(() => loadActiveAccountId(loadInitialAccounts()))
  const [selectedCouponId, setSelectedCouponId] = useState<string | null>(null)

  useEffect(() => {
    try {
      window.localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts))
    } catch {
      // ignore
    }
  }, [accounts])

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_ACCOUNT_KEY, activeAccountId ?? "__LOGGED_OUT__")
    } catch {
      // ignore
    }
  }, [activeAccountId])

  const activeAccount = useMemo(
    () => (activeAccountId ? accounts.find((a) => a.id === activeAccountId) ?? null : null),
    [accounts, activeAccountId]
  )
  const isLoggedIn = activeAccount !== null
  const member = activeAccount ?? GUEST_MEMBER

  const updateActiveMember = useCallback(
    (updater: (prev: MemberState) => MemberState) => {
      if (!activeAccountId) return
      setAccounts((prevList) => prevList.map((acc) => (acc.id === activeAccountId ? updater(acc) : acc)))
    },
    [activeAccountId]
  )

  const [orderHistory, setOrderHistory] = useState<OrderRecord[]>([
    {
      id: "ord-2025",
      storeName: "何世榴 · 自贡宴",
      diningType: "堂食",
      createdAt: "2026-12-05 18:32:10",
      status: "已完成",
      total: 126,
      items: [
        { name: "开水白菜", photo: "/assets/dishes/hsl-01.jpg", spec: "清鲜微辛", price: 68 },
        { name: "脆皮兔卷", photo: "/assets/dishes/hsl-08.jpg", spec: "盐商鲜麻", price: 58 },
      ],
    },
    {
      id: "ord-2024",
      storeName: "温江 · 拾六井",
      diningType: "堂食",
      createdAt: "2026-12-03 19:15:42",
      status: "已完成",
      total: 126,
      items: [
        { name: "鲜锅兔", photo: "/assets/dishes/hsl-63.jpg", spec: "盐商鲜麻 · 标准嫩仔姜", price: 88 },
        { name: "豌豆洗手渣", photo: "/assets/dishes/hsl-68.jpg", spec: "清鲜解辣", price: 38 },
      ],
    },
    {
      id: "ord-2023",
      storeName: "何世榴 · 温江亚洲湾店",
      diningType: "堂食",
      createdAt: "2026-12-01 20:08:19",
      status: "已完成",
      total: 194,
      items: [
        { name: "老火靓汤", photo: "/assets/dishes/hsl-50.jpg", spec: "原味文火", price: 76 },
        { name: "糖醋脆皮鱼", photo: "/assets/dishes/hsl-44.jpg", spec: "经典糖醋", price: 118 },
      ],
    },
  ])

  const currentStore = config.stores.find((s) => s.id === storeId) || config.stores[0]
  const memberTier = useMemo(
    () => (isLoggedIn ? computeTier(member.growth, member.activePlan) : computeTier(0, null)),
    [isLoggedIn, member.growth, member.activePlan]
  )
  const availableCoupons = useMemo(() => member.coupons.filter((c) => !c.used), [member.coupons])

  const setStoreId = (id: string) => {
    setStoreIdState(id)
    const next = config.stores.find((s) => s.id === id)
    if (next) {
      const count = config.dishes.filter((d) => d.storeId === id && !d.hidden).length
      setNotice(`已切换至「${next.name}」（${count} 道实拍菜品）`)
    }
  }

  const submitOrder = (items: CartEntry[], options?: SubmitOrderOptions): ReceiptRecord => {
    const originalTotal = items.reduce((a, b) => a + b.price, 0)
    const discountedTotal = isLoggedIn ? Math.round(originalTotal * memberTier.discount) : originalTotal
    const coupon =
      isLoggedIn && options?.couponId
        ? member.coupons.find((c) => c.id === options.couponId && !c.used && originalTotal >= c.minSpend)
        : undefined
    const couponDiscount = coupon && coupon.type === "cash" ? coupon.amount : 0
    const finalTotal = Math.max(0, discountedTotal - couponDiscount)
    const savedAmount = Math.max(0, originalTotal - finalTotal)
    const paidByBalance = Boolean(isLoggedIn && options?.useBalance && member.balance >= finalTotal && finalTotal > 0)
    const earnedPoints = isLoggedIn ? Math.max(10, Math.round(finalTotal * memberTier.multiplier)) : 0

    const now = new Date()
    const hh = String(now.getHours()).padStart(2, "0")
    const mm = String(now.getMinutes()).padStart(2, "0")
    const ss = String(now.getSeconds()).padStart(2, "0")
    const time = `${hh}:${mm}`
    const createdAt = `2026-12-06 ${hh}:${mm}:${ss}`
    const orderNo = `HSL-${seq}`
    setSeq((s) => s + 1)

    if (isLoggedIn) {
      const prevTierLevel = memberTier.level
      const nextGrowth = member.growth + earnedPoints
      const nextTier = computeTier(nextGrowth, member.activePlan)

      updateActiveMember((prev) => {
        const nextLogs: MemberLog[] = [
          {
            id: `log-ord-${Date.now()}`,
            time: nowStamp(),
            title: `${currentStore.shortName}点餐奖励`,
            delta: `+${earnedPoints} 盐晶`,
            category: "points",
          },
          ...prev.logs,
        ]
        if (paidByBalance) {
          nextLogs.unshift({
            id: `log-bal-${Date.now() + 1}`,
            time: nowStamp(),
            title: `${currentStore.shortName}余额支付`,
            delta: `-¥${finalTotal}`,
            category: "balance",
          })
        }
        if (coupon) {
          nextLogs.unshift({
            id: `log-cpn-${Date.now() + 2}`,
            time: nowStamp(),
            title: `核销「${coupon.title}」`,
            delta: coupon.type === "cash" ? `-¥${coupon.amount}` : "已核销",
            category: "coupon",
          })
        }
        return {
          ...prev,
          balance: paidByBalance ? Number((prev.balance - finalTotal).toFixed(2)) : prev.balance,
          principalBalance: paidByBalance
            ? Math.max(0, Number((prev.principalBalance - finalTotal).toFixed(2)))
            : prev.principalBalance,
          points: prev.points + earnedPoints,
          growth: nextGrowth,
          coupons: coupon
            ? prev.coupons.map((c) => (c.id === coupon.id ? { ...c, used: true } : c))
            : prev.coupons,
          logs: nextLogs.slice(0, 30),
        }
      })

      if (coupon) setSelectedCouponId(null)

      if (nextTier.level > prevTierLevel) {
        setNotice(`恭喜升级为「${nextTier.name} ${nextTier.code}」！本单已累计 +${earnedPoints} 盐晶`)
      } else {
        setNotice(`落单成功${savedAmount > 0 ? `，会员立省 ¥${savedAmount}` : ""}，本单累计 +${earnedPoints} 盐晶`)
      }
    } else {
      setNotice("访客落单成功！登录盐引会员账号可享折扣与积分礼遇")
    }

    setOrderHistory((prev) => [
      {
        id: orderNo,
        storeName: currentStore.name,
        diningType: diningMode,
        createdAt,
        status: "炒制中",
        total: finalTotal,
        originalTotal,
        savedAmount,
        earnedPoints,
        paidByBalance,
        items: items.map((i) => ({ name: i.name, photo: i.photo, spec: i.spec, price: i.price })),
      },
      ...prev,
    ])

    const receipt: ReceiptRecord = {
      orderNo,
      time,
      storeName: currentStore.name,
      table: currentStore.tableLabel,
      items,
      originalTotal,
      savedAmount,
      total: finalTotal,
      earnedPoints,
      paidByBalance,
      couponTitle: coupon?.title,
    }
    setLastReceipt(receipt)
    return receipt
  }

  const activatePlan = (planId: "year" | "quarter" | "month"): boolean => {
    if (!isLoggedIn) {
      setNotice("请先登录盐引会员账号后再开通雅卡")
      return false
    }
    const plan = SALT_PLANS.find((p) => p.id === planId)
    if (!plan) return false

    const expireDate = new Date()
    expireDate.setDate(expireDate.getDate() + plan.days)
    const expireAt = `${expireDate.getFullYear()}-${String(expireDate.getMonth() + 1).padStart(2, "0")}-${String(
      expireDate.getDate()
    ).padStart(2, "0")}`

    const payByBalance = member.balance >= plan.price
    const newCoupon: MemberCoupon = {
      id: `c-plan-${Date.now()}`,
      amount: plan.bonusCouponAmount,
      amountLabel: `¥${plan.bonusCouponAmount}`,
      minSpend: plan.bonusCouponMinSpend,
      type: "cash",
      title: plan.bonusCouponTitle,
      scope: "堂食与自提通用",
      expire: `${expireAt} 到期`,
      tag: `${plan.shortName}赠券`,
      used: false,
    }

    updateActiveMember((prev) => ({
      ...prev,
      balance: payByBalance ? Number((prev.balance - plan.price).toFixed(2)) : prev.balance,
      growth: prev.growth + Math.round(plan.price),
      points: prev.points + Math.round(plan.price),
      activePlan: {
        id: plan.id,
        name: plan.name,
        discount: plan.discount,
        expireAt,
      },
      coupons: [newCoupon, ...prev.coupons],
      logs: [
        {
          id: `log-plan-${Date.now()}`,
          time: nowStamp(),
          title: `开通「${plan.name}」${payByBalance ? "（余额支付）" : "（在线支付）"}`,
          delta: `赠¥${plan.bonusCouponAmount}券`,
          category: "plan" as const,
        },
        ...prev.logs,
      ].slice(0, 30),
    }))

    setNotice(`已成功开通「${plan.name}」，${plan.bonusCouponTitle} 已发放至您的礼券包`)
    return true
  }

  const rechargeBalance = (amount: number, bonus: number) => {
    if (!isLoggedIn) {
      setNotice("请先登录账号后再进行余额储值")
      return
    }
    const totalCredit = amount + bonus
    updateActiveMember((prev) => ({
      ...prev,
      balance: Number((prev.balance + totalCredit).toFixed(2)),
      principalBalance: Number(((prev.principalBalance ?? 0) + amount).toFixed(2)),
      bonusBalance: Number(((prev.bonusBalance ?? 0) + bonus).toFixed(2)),
      growth: prev.growth + amount,
      logs: [
        {
          id: `log-topup-${Date.now()}`,
          time: nowStamp(),
          title: `盐引储值 ¥${amount}（加赠 ¥${bonus}）`,
          delta: `+¥${totalCredit}`,
          category: "balance" as const,
        },
        ...prev.logs,
      ].slice(0, 30),
    }))
    setNotice(`储值成功！实充 ¥${amount} 加赠 ¥${bonus}，当前余额 ¥${(member.balance + totalCredit).toFixed(0)}`)
  }

  const redeemReward = (rewardId: string): boolean => {
    if (!isLoggedIn) {
      setNotice("请先登录账号后再兑换积分好礼")
      return false
    }
    const reward = POINTS_REWARDS.find((r) => r.id === rewardId)
    if (!reward) return false
    if (member.points < reward.points) {
      setNotice(`盐晶积分不足（需要 ${reward.points} 盐晶，当前 ${member.points} 盐晶）`)
      return false
    }

    const newCoupon: MemberCoupon = {
      id: `c-pts-${Date.now()}`,
      amount: reward.couponAmount,
      amountLabel: reward.couponLabel,
      minSpend: reward.minSpend,
      type: reward.couponType,
      title: reward.name,
      scope: "积分商城兑换 · 堂食可用",
      expire: "2027-03-31 到期",
      tag: "积分兑换",
      used: false,
    }

    updateActiveMember((prev) => ({
      ...prev,
      points: prev.points - reward.points,
      coupons: [newCoupon, ...prev.coupons],
      logs: [
        {
          id: `log-redeem-${Date.now()}`,
          time: nowStamp(),
          title: `兑换「${reward.name}」`,
          delta: `-${reward.points} 盐晶`,
          category: "points" as const,
        },
        ...prev.logs,
      ].slice(0, 30),
    }))
    setNotice(`兑换成功！消耗 ${reward.points} 盐晶，「${reward.name}」已存入我的礼券`)
    return true
  }

  const playPointsLottery = () => {
    if (!isLoggedIn) {
      setNotice("请先登录账号后再参与积分抽签")
      return
    }
    if (member.points < 10) {
      setNotice("盐晶积分不足 10 分，点餐消费即可累计积分")
      return
    }
    const roll = Math.random()
    if (roll < 0.45) {
      updateActiveMember((prev) => ({
        ...prev,
        points: prev.points - 10 + 30,
        logs: [
          {
            id: `log-lot-${Date.now()}`,
            time: nowStamp(),
            title: "幸运抽签中得 30 盐晶积分",
            delta: "+20 盐晶",
            category: "points" as const,
          },
          ...prev.logs,
        ].slice(0, 30),
      }))
      setNotice("恭喜抽中「30 盐晶积分」（净赚 +20 盐晶）！")
    } else if (roll < 0.8) {
      const cpn: MemberCoupon = {
        id: `c-lot-${Date.now()}`,
        amount: 10,
        amountLabel: "¥10",
        minSpend: 0,
        type: "cash",
        title: "盐引抽签·¥10无门槛礼券",
        scope: "堂食 / 自提通用",
        expire: "2027-01-31 到期",
        tag: "抽签礼遇",
        used: false,
      }
      updateActiveMember((prev) => ({
        ...prev,
        points: prev.points - 10,
        coupons: [cpn, ...prev.coupons],
        logs: [
          {
            id: `log-lot-${Date.now()}`,
            time: nowStamp(),
            title: "10积分抽签中得 ¥10 无门槛礼券",
            delta: "赠¥10券",
            category: "coupon" as const,
          },
          ...prev.logs,
        ].slice(0, 30),
      }))
      setNotice("手气极佳！抽中「¥10 无门槛礼券」，已自动存入礼券包")
    } else {
      const cpn: MemberCoupon = {
        id: `c-lot-${Date.now()}`,
        amount: 0,
        amountLabel: "赠菜",
        minSpend: 0,
        type: "dish",
        title: "抽签头奖·古法黑芝麻莲子千层糕",
        scope: "堂食核销使用",
        expire: "2027-01-31 到期",
        tag: "头奖礼遇",
        used: false,
      }
      updateActiveMember((prev) => ({
        ...prev,
        points: prev.points - 10,
        coupons: [cpn, ...prev.coupons],
        logs: [
          {
            id: `log-lot-${Date.now()}`,
            time: nowStamp(),
            title: "10积分抽中头奖「古法千层糕」",
            delta: "赠菜券",
            category: "coupon" as const,
          },
          ...prev.logs,
        ].slice(0, 30),
      }))
      setNotice("鸿运当头！抽中头奖「古法黑芝麻莲子千层糕」赠菜券，已存入礼券包")
    }
  }

  const redeemCouponCode = (code: string): { ok: boolean; error?: string } => {
    if (!isLoggedIn) return { ok: false, error: "请先登录账号" }
    const clean = code.trim().toUpperCase()
    if (!clean) return { ok: false, error: "请输入优惠券兑换码（如 HSL2026）" }
    const amount = clean === "HSL2026" ? 25 : clean === "ZIGONG" ? 30 : 15
    const cpn: MemberCoupon = {
      id: `c-code-${Date.now()}`,
      amount,
      amountLabel: `¥${amount}`,
      minSpend: amount >= 25 ? 128 : 68,
      type: "cash",
      title: `口令兑换·¥${amount}盐引代金券`,
      scope: "堂食与自提通用",
      expire: "2027-03-31 到期",
      tag: "口令券",
      used: false,
    }
    updateActiveMember((prev) => ({
      ...prev,
      coupons: [cpn, ...prev.coupons],
      logs: [
        {
          id: `log-code-${Date.now()}`,
          time: nowStamp(),
          title: `兑换码 ${clean} 领取代金券`,
          delta: `赠¥${amount}券`,
          category: "coupon" as const,
        },
        ...prev.logs,
      ].slice(0, 30),
    }))
    setNotice(`兑换成功！¥${amount} 盐引代金券已存入您的券包`)
    return { ok: true }
  }

  const redeemRechargeCode = (code: string): { ok: boolean; error?: string } => {
    if (!isLoggedIn) return { ok: false, error: "请先登录账号" }
    const clean = code.trim().toUpperCase()
    if (!clean) return { ok: false, error: "请输入充值兑换码（如 VIP100）" }
    const amount = clean === "VIP100" ? 100 : 50
    updateActiveMember((prev) => ({
      ...prev,
      balance: Number((prev.balance + amount).toFixed(2)),
      bonusBalance: Number(((prev.bonusBalance ?? 0) + amount).toFixed(2)),
      logs: [
        {
          id: `log-rcode-${Date.now()}`,
          time: nowStamp(),
          title: `充值兑换码 ${clean} 入账`,
          delta: `+¥${amount}`,
          category: "balance" as const,
        },
        ...prev.logs,
      ].slice(0, 30),
    }))
    setNotice(`充值卡兑换成功！+¥${amount} 赠金已到账`)
    return { ok: true }
  }

  const toggleCouponReminder = () => {
    if (!isLoggedIn) {
      setNotice("请先登录账号后再订阅提醒")
      return
    }
    const next = !member.couponReminder
    updateActiveMember((prev) => ({ ...prev, couponReminder: next }))
    setNotice(next ? "已订阅优惠券到期提醒" : "已取消优惠券到期提醒")
  }

  const updateMemberProfile = (payload: ProfileUpdatePayload) => {
    if (!isLoggedIn) return
    const cleanName = payload.name.trim() || member.name
    const cleanPhone = payload.phone.trim() || member.phone
    const cleanAvatar = payload.avatarChar?.trim().slice(0, 1) || member.avatarChar
    const firstTimeBonus = !member.profileCompleted ? 100 : 0
    updateActiveMember((prev) => ({
      ...prev,
      name: cleanName,
      phone: cleanPhone,
      avatarChar: cleanAvatar,
      avatarUrl: payload.avatarUrl !== undefined ? payload.avatarUrl : prev.avatarUrl,
      gender: payload.gender !== undefined ? payload.gender : prev.gender,
      birthday: payload.birthday ?? prev.birthday,
      tastePref: payload.tastePref ?? prev.tastePref,
      points: prev.points + firstTimeBonus,
      growth: prev.growth + firstTimeBonus,
      profileCompleted: true,
      logs: firstTimeBonus
        ? [
            {
              id: `log-prof-${Date.now()}`,
              time: nowStamp(),
              title: "首次完善食客资料奖励",
              delta: "+100 盐晶",
              category: "points" as const,
            },
            ...prev.logs,
          ].slice(0, 30)
        : prev.logs,
    }))
    setNotice(
      firstTimeBonus > 0
        ? `资料已保存（${cleanName}），首次完善资料奖励 +100 盐晶已到账`
        : `食客资料已更新为「${cleanName}」`
    )
  }

  const loginAccount = (phone: string, password: string): { ok: boolean; error?: string } => {
    const cleanPhone = phone.replace(/\s+/g, "")
    const cleanPwd = password.trim()
    if (!cleanPhone) return { ok: false, error: "请输入手机号" }
    if (!cleanPwd) return { ok: false, error: "请输入登录密码" }
    const found = accounts.find((a) => a.phone === cleanPhone || maskPhone(a.phone) === cleanPhone)
    if (!found) return { ok: false, error: "该手机号尚未注册，请先注册新账号" }
    if (found.password !== cleanPwd) return { ok: false, error: "登录密码不正确（演示账号密码为 123456）" }
    setActiveAccountId(found.id)
    setSelectedCouponId(null)
    setNotice(`欢迎回来，${found.name}！`)
    return { ok: true }
  }

  const registerAccount = (name: string, phone: string, password: string): { ok: boolean; error?: string } => {
    const cleanName = name.trim()
    const cleanPhone = phone.replace(/\D/g, "")
    const cleanPwd = password.trim()
    if (!cleanName) return { ok: false, error: "请输入您的称呼" }
    if (cleanPhone.length < 7) return { ok: false, error: "请输入有效的手机号（至少 7 位数字）" }
    if (cleanPwd.length < 4) return { ok: false, error: "请设置至少 4 位登录密码" }
    if (accounts.some((a) => a.phone === cleanPhone)) {
      return { ok: false, error: "该手机号已注册，请直接登录" }
    }

    const randNo = Math.floor(1000 + Math.random() * 9000)
    const newAcc: MemberState = {
      id: `acc-${Date.now()}`,
      name: cleanName,
      avatarChar: cleanName.slice(0, 1),
      phone: cleanPhone,
      password: cleanPwd,
      birthday: "",
      tastePref: "盐商鲜麻",
      cardNo: `HSL-${randNo}-2026`,
      balance: 0,
      principalBalance: 0,
      bonusBalance: 0,
      points: 100,
      growth: 100,
      couponReminder: false,
      activePlan: null,
      coupons: [
        {
          id: `c-new-${Date.now()}`,
          amount: 20,
          amountLabel: "¥20",
          minSpend: 98,
          type: "cash",
          title: "新客注册·¥20盐引立减券",
          scope: "堂食点单可用",
          expire: "2027-03-31 到期",
          tag: "新人专享",
          used: false,
        },
      ],
      logs: [
        {
          id: `log-reg-${Date.now()}`,
          time: nowStamp(),
          title: "注册盐引新客奖励",
          delta: "+100 盐晶 & ¥20券",
          category: "points",
        },
      ],
      profileCompleted: false,
      reviewedOrderIds: [],
    }

    setAccounts((prev) => [newAcc, ...prev])
    setActiveAccountId(newAcc.id)
    setSelectedCouponId(null)
    setNotice(`注册成功！欢迎 ${cleanName}，已赠 100 盐晶与 ¥20 新客礼券`)
    return { ok: true }
  }

  const switchAccount = (accountId: string) => {
    const target = accounts.find((a) => a.id === accountId)
    if (!target) return
    setActiveAccountId(target.id)
    setSelectedCouponId(null)
    setNotice(`已切换至账号「${target.name}（${maskPhone(target.phone)}）」`)
  }

  const logoutAccount = () => {
    setActiveAccountId(null)
    setSelectedCouponId(null)
    setNotice("已安全退出登录，当前为访客模式")
  }

  const changePassword = (oldPwd: string, newPwd: string): { ok: boolean; error?: string } => {
    if (!isLoggedIn) return { ok: false, error: "请先登录" }
    if (oldPwd.trim() !== member.password) return { ok: false, error: "原密码不正确" }
    if (newPwd.trim().length < 4) return { ok: false, error: "新密码至少需要 4 位" }
    updateActiveMember((prev) => ({ ...prev, password: newPwd.trim() }))
    setNotice("账号登录密码已更新")
    return { ok: true }
  }

  const deleteAccount = (accountId: string) => {
    if (accountId === DEFAULT_DEMO_ACCOUNT.id) {
      setNotice("演示主账号不支持注销，您可在安全设置中重置数据")
      return
    }
    setAccounts((prev) => prev.filter((a) => a.id !== accountId))
    if (activeAccountId === accountId) {
      setActiveAccountId(DEFAULT_DEMO_ACCOUNT.id)
    }
    setNotice("已注销该账号并清理本地数据")
  }

  const reviewOrder = (orderId: string, storeName: string) => {
    if (!isLoggedIn) {
      setNotice("请先登录账号后再评价领取礼券")
      return
    }
    if (member.reviewedOrderIds.includes(orderId)) {
      setNotice("该笔订单已完成品鉴评价，感谢您的支持")
      return
    }
    const cpn: MemberCoupon = {
      id: `c-rev-${Date.now()}`,
      amount: 15,
      amountLabel: "¥15",
      minSpend: 98,
      type: "cash",
      title: "品鉴评价赠·¥15盐引礼券",
      scope: "堂食与自提通用",
      expire: "2027-02-28 到期",
      tag: "评价有礼",
      used: false,
    }
    updateActiveMember((prev) => ({
      ...prev,
      reviewedOrderIds: [...prev.reviewedOrderIds, orderId],
      coupons: [cpn, ...prev.coupons],
      logs: [
        {
          id: `log-rev-${Date.now()}`,
          time: nowStamp(),
          title: `评价「${storeName}」获赠礼券`,
          delta: "赠¥15券",
          category: "coupon" as const,
        },
        ...prev.logs,
      ].slice(0, 30),
    }))
    setNotice(`感谢品鉴「${storeName}」，¥15 盐引礼券已实时发放至您的礼券包`)
  }

  const resetMemberDemo = () => {
    setAccounts((prev) => prev.map((a) => (a.id === DEFAULT_DEMO_ACCOUNT.id ? DEFAULT_DEMO_ACCOUNT : a)))
    setActiveAccountId(DEFAULT_DEMO_ACCOUNT.id)
    setSelectedCouponId(null)
    setNotice("已重置演示账号数据")
  }

  const callService = () => {
    setNotice(`已通知「${currentStore.name}」专属侍者，稍候为您服务`)
  }

  const showNotice = useCallback((msg: string) => setNotice(msg), [])
  const clearNotice = useCallback(() => setNotice(null), [])
  const clearReceipt = useCallback(() => setLastReceipt(null), [])

  return (
    <StoreContext.Provider
      value={{
        currentStore,
        setStoreId,
        diningMode,
        setDiningMode,
        orderHistory,
        notice,
        lastReceipt,
        isLoggedIn,
        accounts,
        member,
        memberTier,
        availableCoupons,
        selectedCouponId,
        setSelectedCouponId,
        submitOrder,
        activatePlan,
        rechargeBalance,
        redeemReward,
        playPointsLottery,
        redeemCouponCode,
        redeemRechargeCode,
        toggleCouponReminder,
        updateMemberProfile,
        loginAccount,
        registerAccount,
        switchAccount,
        logoutAccount,
        changePassword,
        deleteAccount,
        reviewOrder,
        resetMemberDemo,
        callService,
        showNotice,
        clearNotice,
        clearReceipt,
      }}
    >
      {children}
    </StoreContext.Provider>
  )
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error("useStore must be used inside StoreProvider")
  return ctx
}
