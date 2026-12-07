import type {
  AdminDish,
  AdminOrder,
  BrandThemeSpec,
  CollabStage,
  DishCategory,
  MemberRecord,
  OrderStatus,
  SignageTone,
  StoreId,
  StoreProfile,
} from '../types/admin.ts';

export const CATEGORY_LABELS: Record<DishCategory, string> = {
  signature: '门店招牌',
  wok: '猛火鲜炒',
  braise: '古法慢烧',
  cold_dessert: '凉碟汤点',
};

export const ORDER_STATUS_FLOW: OrderStatus[] = [
  '待接单',
  '炒制中',
  '待取餐',
  '已完成',
];

export const COLLAB_STAGES: { id: CollabStage; index: string; label: string; ownerRole: string }[] = [
  { id: 'design', index: '01', label: '先定卖相与卖点', ownerRole: '品牌策划' },
  { id: 'kitchen_trial', index: '02', label: '后厨按图试菜', ownerRole: '厨师长' },
  { id: 'foh_tasting', index: '03', label: '前厅试吃记说菜词', ownerRole: '前厅店长' },
  { id: 'published', index: '04', label: '水牌与成片发布', ownerRole: '门店联发' },
];

export const VI_PRESETS = [
  { name: '灶火朱砂', hex: '#B53226', desc: '何世榴顾客端默认主色 · 行动点与盐帮锅气赤色' },
  { name: '枣木红褐', hex: '#6D2D17', desc: 'MD3 品牌礼宴基调（自贡宴 / 亚洲湾店）' },
  { name: '竹韵青石', hex: '#2E5A44', desc: '温江何世榴·院子川西庭院竹影基调' },
  { name: '井盐烟火', hex: '#A63A14', desc: '温江 / 自贡拾六井高频鲜炒暖烈色' },
] as const;

export interface MemberTierInfo {
  level: 1 | 2 | 3 | 4;
  code: string;
  name: string;
  discount: number;
  discountLabel: string;
  multiplier: number;
  nextThreshold: number | null;
  progressPct: number;
}

export function computeMemberTier(growth: number): MemberTierInfo {
  const safeGrowth = Math.max(0, Math.floor(growth));
  if (safeGrowth >= 3000) {
    return {
      level: 4,
      code: 'V4',
      name: '传世盐督',
      discount: 0.85,
      discountLabel: '85折',
      multiplier: 2,
      nextThreshold: null,
      progressPct: 100,
    };
  }
  if (safeGrowth >= 2000) {
    return {
      level: 3,
      code: 'V3',
      name: '黑金盐引',
      discount: 0.88,
      discountLabel: '88折',
      multiplier: 1.5,
      nextThreshold: 3000,
      progressPct: Math.min(100, Math.round((safeGrowth / 3000) * 100)),
    };
  }
  if (safeGrowth >= 1000) {
    return {
      level: 2,
      code: 'V2',
      name: '盐商雅客',
      discount: 0.95,
      discountLabel: '95折',
      multiplier: 1.2,
      nextThreshold: 2000,
      progressPct: Math.min(100, Math.round((safeGrowth / 2000) * 100)),
    };
  }
  return {
    level: 1,
    code: 'V1',
    name: '盐引初客',
    discount: 1,
    discountLabel: '原价积分',
    multiplier: 1,
    nextThreshold: 1000,
    progressPct: Math.min(100, Math.round((safeGrowth / 1000) * 100)),
  };
}

/**
 * Single-store price isolation (design.md Red Line #6):
 * Editing one dish's price MUST ONLY mutate that specific dish ID,
 * never dishes with the same name in other stores.
 */
export function updateDishPriceIsolated(
  dishes: AdminDish[],
  dishId: string,
  newPrice: number,
  verified = true,
): AdminDish[] {
  if (!Number.isFinite(newPrice) || newPrice < 0) {
    throw new Error('菜品价格必须为非负数字');
  }
  const rounded = Math.round(newPrice * 100) / 100;
  let found = false;
  const next = dishes.map((dish) => {
    if (dish.id !== dishId) return dish;
    found = true;
    return {
      ...dish,
      price: rounded,
      priceVerified: verified,
      updatedAt: new Date().toISOString(),
    };
  });
  if (!found) {
    throw new Error(`未找到菜品 ${dishId}`);
  }
  return next;
}

export function batchUpdateDishAvailability(
  dishes: AdminDish[],
  dishIds: string[],
  available: boolean,
): { dishes: AdminDish[]; updatedDishes: AdminDish[]; updatedCount: number } {
  const targetIds = new Set(
    dishIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
  );
  if (targetIds.size === 0) {
    throw new Error('请先勾选至少一道菜品');
  }
  const now = new Date().toISOString();
  const updatedDishes: AdminDish[] = [];
  const next = dishes.map((dish) => {
    if (!targetIds.has(dish.id)) return dish;
    const updated: AdminDish = {
      ...dish,
      available,
      updatedAt: now,
    };
    updatedDishes.push(updated);
    return updated;
  });
  if (updatedDishes.length === 0) {
    throw new Error('未找到可更新的菜品');
  }
  return {
    dishes: next,
    updatedDishes,
    updatedCount: updatedDishes.length,
  };
}

export function getNextOrderStatus(status: OrderStatus): OrderStatus | null {
  const idx = ORDER_STATUS_FLOW.indexOf(status);
  if (idx === -1 || idx >= ORDER_STATUS_FLOW.length - 1) return null;
  return ORDER_STATUS_FLOW[idx + 1];
}

export function getOrderActionLabel(status: OrderStatus): string | null {
  switch (status) {
    case '待接单':
      return '接单入厨';
    case '炒制中':
      return '完成出菜';
    case '待取餐':
      return '核销完成';
    default:
      return null;
  }
}

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return false;
  if (from === '已完成' || from === '已取消') return false;
  if (to === '已取消') return from === '待接单' || from === '炒制中';
  return getNextOrderStatus(from) === to;
}

export function getNextCollabStage(stage: CollabStage): CollabStage | null {
  const idx = COLLAB_STAGES.findIndex((item) => item.id === stage);
  if (idx === -1 || idx >= COLLAB_STAGES.length - 1) return null;
  return COLLAB_STAGES[idx + 1].id;
}

export interface OverviewMetrics {
  totalRevenue: number;
  validOrderCount: number;
  pendingKitchenCount: number;
  avgOrderValue: number;
  totalDishCount: number;
  soldOutDishCount: number;
  memberCount: number;
  totalStoredBalance: number;
  activeSaltPassCount: number;
}

export function computeOverviewMetrics(
  dishes: AdminDish[],
  orders: AdminOrder[],
  members: MemberRecord[],
  storeFilter: StoreId | 'all',
): OverviewMetrics {
  const scopedDishes =
    storeFilter === 'all' ? dishes : dishes.filter((d) => d.storeId === storeFilter);
  const scopedOrders =
    storeFilter === 'all' ? orders : orders.filter((o) => o.storeId === storeFilter);
  const scopedMembers =
    storeFilter === 'all' ? members : members.filter((m) => m.homeStoreId === storeFilter);

  const validOrders = scopedOrders.filter((o) => o.status !== '已取消');
  const totalRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
  const pendingKitchenCount = scopedOrders.filter(
    (o) => o.status === '待接单' || o.status === '炒制中',
  ).length;
  const soldOutDishCount = scopedDishes.filter((d) => !d.available).length;
  const totalStoredBalance = scopedMembers.reduce((sum, m) => sum + m.balance, 0);
  const activeSaltPassCount = scopedMembers.filter((m) => m.activePlan !== null).length;

  return {
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    validOrderCount: validOrders.length,
    pendingKitchenCount,
    avgOrderValue:
      validOrders.length > 0 ? Math.round((totalRevenue / validOrders.length) * 10) / 10 : 0,
    totalDishCount: scopedDishes.length,
    soldOutDishCount,
    memberCount: scopedMembers.length,
    totalStoredBalance: Math.round(totalStoredBalance * 100) / 100,
    activeSaltPassCount,
  };
}

export interface OrderStatusDistribution {
  totalCount: number;
  activeKitchenCount: number;
  pendingAccept: number;
  cooking: number;
  readyForPickup: number;
  completed: number;
  cancelled: number;
  pendingDishQty: number;
  cookingDishQty: number;
  readyDishQty: number;
}

export function computeOrderStatusDistribution(
  orders: AdminOrder[],
  storeFilter: StoreId | 'all',
): OrderStatusDistribution {
  const scoped = storeFilter === 'all' ? orders : orders.filter((o) => o.storeId === storeFilter);
  const sumQty = (list: AdminOrder[]) =>
    list.reduce(
      (total, order) => total + order.items.reduce((itemSum, it) => itemSum + it.qty, 0),
      0,
    );

  const pendingOrders = scoped.filter((o) => o.status === '待接单');
  const cookingOrders = scoped.filter((o) => o.status === '炒制中');
  const readyOrders = scoped.filter((o) => o.status === '待取餐');
  const completedOrders = scoped.filter((o) => o.status === '已完成');
  const cancelledOrders = scoped.filter((o) => o.status === '已取消');

  return {
    totalCount: scoped.length,
    activeKitchenCount: pendingOrders.length + cookingOrders.length + readyOrders.length,
    pendingAccept: pendingOrders.length,
    cooking: cookingOrders.length,
    readyForPickup: readyOrders.length,
    completed: completedOrders.length,
    cancelled: cancelledOrders.length,
    pendingDishQty: sumQty(pendingOrders),
    cookingDishQty: sumQty(cookingOrders),
    readyDishQty: sumQty(readyOrders),
  };
}

export const SALES_TREND_SLOTS = ['11h', '13h', '17h', '18h', '19h', '20h'] as const;

export interface DishSalesTrend {
  dishId: string;
  todayTotal: number;
  crossStoreTotal: number;
  hourlySeries: number[];
  deltaPct: number;
}

function parseOrderHour(createdAt: string): number {
  const match = /\b(\d{1,2}):\d{2}/.exec(createdAt);
  return match ? Number(match[1]) : 18;
}

function mapHourToSlotIndex(hour: number): number {
  if (hour <= 12) return 0;
  if (hour <= 15) return 1;
  if (hour <= 17) return 2;
  if (hour === 18) return 3;
  if (hour === 19) return 4;
  return 5;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function computeDishSalesTrends(
  dishes: AdminDish[],
  orders: AdminOrder[],
): Record<string, DishSalesTrend> {
  const validOrders = orders.filter((o) => o.status !== '已取消');

  // Aggregate live ordered quantities per dishId (or fallback storeId+name) and per slot
  const liveByDish = new Map<string, number[]>();
  const liveByName = new Map<string, number>();

  for (const order of validOrders) {
    const slotIdx = mapHourToSlotIndex(parseOrderHour(order.createdAt));
    for (const item of order.items) {
      const qty = Math.max(1, item.qty);
      const matchedDish =
        (item.dishId ? dishes.find((d) => d.id === item.dishId) : undefined) ??
        dishes.find((d) => d.storeId === order.storeId && d.name === item.name);
      if (matchedDish) {
        const arr = liveByDish.get(matchedDish.id) ?? [0, 0, 0, 0, 0, 0];
        arr[slotIdx] += qty;
        liveByDish.set(matchedDish.id, arr);
      }
      liveByName.set(item.name, (liveByName.get(item.name) ?? 0) + qty);
    }
  }

  // Deterministic store-level rhythm profile so each dish across different stores shows a realistic live curve
  const storeScale: Record<StoreId, number> = {
    'zigong-yan': 1.15,
    'wenjiang-yazhouwan': 1.3,
    'wenjiang-yuanzi': 0.95,
    'wenjiang-shiliujing': 1.25,
    'zigong-shiliujing': 1.05,
  };
  const catBasePattern: Record<DishCategory, number[]> = {
    signature: [2, 3, 2, 5, 6, 4],
    wok: [2, 4, 2, 6, 7, 5],
    braise: [1, 3, 2, 4, 5, 3],
    cold_dessert: [2, 3, 3, 4, 4, 3],
  };

  const singleTotals = new Map<string, number>();
  const rawResult: Record<string, DishSalesTrend> = {};

  for (const dish of dishes) {
    const seed = hashSeed(dish.id);
    const scale = storeScale[dish.storeId] ?? 1;
    const base = catBasePattern[dish.category];
    const liveArr = liveByDish.get(dish.id) ?? [0, 0, 0, 0, 0, 0];

    const hourlySeries = base.map((b, idx) => {
      const jitter = ((seed >> (idx * 3)) & 3) - 1; // -1..2
      const baseline = dish.available ? Math.max(1, Math.round(b * scale + jitter)) : Math.max(0, b - 2);
      return baseline + liveArr[idx];
    });

    const todayTotal = hourlySeries.reduce((s, v) => s + v, 0);
    const earlyHalf = hourlySeries[0] + hourlySeries[1] + hourlySeries[2];
    const lateHalf = hourlySeries[3] + hourlySeries[4] + hourlySeries[5];
    const deltaPct = earlyHalf > 0 ? Math.round(((lateHalf - earlyHalf) / earlyHalf) * 100) : 0;

    singleTotals.set(dish.name, (singleTotals.get(dish.name) ?? 0) + todayTotal);
    rawResult[dish.id] = {
      dishId: dish.id,
      todayTotal,
      crossStoreTotal: todayTotal,
      hourlySeries,
      deltaPct,
    };
  }

  for (const dish of dishes) {
    rawResult[dish.id].crossStoreTotal = singleTotals.get(dish.name) ?? rawResult[dish.id].todayTotal;
  }

  return rawResult;
}

export interface StoreEfficiencyRow {
  storeId: StoreId;
  shortName: string;
  avgProcessMinutes: number;
  activeCount: number;
  completedCount: number;
  peakWindow: string;
  peakLoadCount: number;
  alertLevel: 'high' | 'watch' | 'normal';
  suggestion: string;
}

export interface StoreEfficiencySummary {
  overallAvgMinutes: number;
  peakWindow: string;
  peakAlertLevel: 'high' | 'watch' | 'normal';
  alertMessage: string;
  stores: StoreEfficiencyRow[];
}

export function computeStoreEfficiencyInsights(
  stores: StoreProfile[],
  orders: AdminOrder[],
): StoreEfficiencySummary {
  const validOrders = orders.filter((o) => o.status !== '已取消');

  // Compute global peak hour window from valid orders
  const hourCounts = new Map<number, number>();
  for (const o of validOrders) {
    const h = parseOrderHour(o.createdAt);
    hourCounts.set(h, (hourCounts.get(h) ?? 0) + 1);
  }
  let topHour = 18;
  let topHourCount = 0;
  for (const [h, cnt] of hourCounts.entries()) {
    if (cnt > topHourCount) {
      topHour = h;
      topHourCount = cnt;
    }
  }
  const peakWindow = `${String(topHour).padStart(2, '0')}:00–${String(topHour + 1).padStart(2, '0')}:00`;

  const rows: StoreEfficiencyRow[] = stores.map((store) => {
    const storeOrders = validOrders.filter((o) => o.storeId === store.id);
    const activeOrders = storeOrders.filter(
      (o) => o.status === '待接单' || o.status === '炒制中',
    );
    const completedOrders = storeOrders.filter(
      (o) => o.status === '待取餐' || o.status === '已完成',
    );

    const durations = storeOrders.map((o) => {
      if (typeof o.prepMinutes === 'number' && o.prepMinutes > 0) {
        return o.prepMinutes;
      }
      const dishQty = o.items.reduce((s, it) => s + it.qty, 0);
      const baseMins = 9 + dishQty * 2;
      return o.status === '待接单' ? baseMins + 4 : baseMins;
    });

    const avgProcessMinutes =
      durations.length > 0
        ? Math.round((durations.reduce((s, m) => s + m, 0) / durations.length) * 10) / 10
        : 0;

    // Store peak window
    const storeHours = new Map<number, number>();
    for (const o of storeOrders) {
      const h = parseOrderHour(o.createdAt);
      storeHours.set(h, (storeHours.get(h) ?? 0) + 1);
    }
    let sPeakHour = topHour;
    let sPeakCount = 0;
    for (const [h, cnt] of storeHours.entries()) {
      if (cnt > sPeakCount) {
        sPeakHour = h;
        sPeakCount = cnt;
      }
    }
    const storePeakWindow = `${String(sPeakHour).padStart(2, '0')}:00–${String(sPeakHour + 1).padStart(2, '0')}:00`;

    let alertLevel: 'high' | 'watch' | 'normal' = 'normal';
    let suggestion = '节奏平稳';
    if (avgProcessMinutes >= 17 || activeOrders.length >= 2) {
      alertLevel = 'high';
      suggestion = activeOrders.length >= 2 ? '建议增派炒锅/备餐' : '出餐偏慢需关注';
    } else if (avgProcessMinutes >= 14 || activeOrders.length === 1) {
      alertLevel = 'watch';
      suggestion = '晚市繁忙备好配菜';
    }

    return {
      storeId: store.id,
      shortName: store.shortName,
      avgProcessMinutes,
      activeCount: activeOrders.length,
      completedCount: completedOrders.length,
      peakWindow: storePeakWindow,
      peakLoadCount: sPeakCount,
      alertLevel,
      suggestion,
    };
  });

  const nonZeroStores = rows.filter((r) => r.avgProcessMinutes > 0);
  const overallAvgMinutes =
    nonZeroStores.length > 0
      ? Math.round(
          (nonZeroStores.reduce((s, r) => s + r.avgProcessMinutes, 0) / nonZeroStores.length) * 10,
        ) / 10
      : 0;

  const highStores = rows.filter((r) => r.alertLevel === 'high');
  const watchStores = rows.filter((r) => r.alertLevel === 'watch');
  const peakAlertLevel: 'high' | 'watch' | 'normal' =
    highStores.length > 0 || topHourCount >= 4
      ? 'high'
      : watchStores.length > 0 || topHourCount >= 2
        ? 'watch'
        : 'normal';

  const bottleneck = [...rows].sort((a, b) => b.avgProcessMinutes - a.avgProcessMinutes)[0];
  const alertMessage =
    peakAlertLevel === 'high' && bottleneck
      ? `${peakWindow} 为订单高峰段，${bottleneck.shortName}均耗 ${bottleneck.avgProcessMinutes} 分钟，建议增配灶头与传菜人手`
      : peakAlertLevel === 'watch'
        ? `${peakWindow} 高峰承压，提前预制配菜可缩短约 3 分钟/单`
        : `当前各门店出餐节奏平稳，均值 ${overallAvgMinutes} 分钟/单`;

  return {
    overallAvgMinutes,
    peakWindow,
    peakAlertLevel,
    alertMessage,
    stores: rows,
  };
}

export interface StoreSummaryRow {
  store: StoreProfile;
  dishCount: number;
  soldOutCount: number;
  activeOrders: number;
  completedOrders: number;
  revenue: number;
}

export function computeStoreSummaries(
  stores: StoreProfile[],
  dishes: AdminDish[],
  orders: AdminOrder[],
): StoreSummaryRow[] {
  return stores.map((store) => {
    const storeDishes = dishes.filter((d) => d.storeId === store.id);
    const storeOrders = orders.filter((o) => o.storeId === store.id && o.status !== '已取消');
    const activeOrders = storeOrders.filter(
      (o) => o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐',
    ).length;
    const completedOrders = storeOrders.filter((o) => o.status === '已完成').length;
    const revenue = storeOrders.reduce((sum, o) => sum + o.total, 0);
    return {
      store,
      dishCount: storeDishes.length,
      soldOutCount: storeDishes.filter((d) => !d.available).length,
      activeOrders,
      completedOrders,
      revenue: Math.round(revenue * 100) / 100,
    };
  });
}

export interface GeneratedSignageDraft {
  headline: string;
  subhead: string;
  lifeNote: string;
  fohScript: string;
  priceNote: string;
  featuredDishName?: string;
  featuredDishPhoto?: string;
}

/**
 * Invisible AI: Converts a chef or store manager's plain spoken Chinese into
 * a ready-to-display store signage board + 3-second FOH serving script.
 */
export function generateSignageFromSpeech(
  spokenInput: string,
  tone: SignageTone,
  store: StoreProfile,
  storeDishes: AdminDish[],
): GeneratedSignageDraft {
  const clean = spokenInput.trim().replace(/\s+/g, ' ');
  if (clean.length < 4) {
    throw new Error('请输入至少 4 个字的口述内容');
  }

  const matchedDish = storeDishes.find((d) => clean.includes(d.name))
    ?? storeDishes.find((d) => {
      const shortKey = d.name.length >= 3 ? d.name.slice(-2) : d.name;
      return clean.includes(shortKey);
    });

  const hasWaitHint = /等|分钟|现炒|现划|现烹|稍候|慢炖/.test(clean);
  const hasWeatherOrSeason = /立冬|降温|下雨|热汤|鸡汤|春|夏|秋|冬|嫩仔姜|鲜椒|刚到/.test(clean);
  const hasBanquet = /寿宴|家宴|包间|包厢|宴席|聚餐/.test(clean);

  let headline = '';
  if (tone === '今日灶头推荐') {
    headline = matchedDish
      ? `今日灶头 · ${matchedDish.name}正当鲜`
      : `${store.shortName} · 今日时令鲜货到店`;
  } else if (tone === '暖心生活告示') {
    headline = hasWeatherOrSeason
      ? `天凉添衣 · 进店先喝一碗热鸡汤`
      : `${store.shortName} · 今日店里添点烟火气`;
  } else {
    headline = hasBanquet
      ? `${store.shortName} · 今日包厢家宴有礼`
      : `${store.shortName} · 雅席包厢现可留位`;
  }

  const clauses = clean
    .split(/[，。！？；,!?]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const subhead =
    clauses.length >= 2
      ? `${clauses[0]}，${clauses[1]}`
      : clean.slice(0, 32);

  const lifeNote = hasWaitHint
    ? '每一份均为明火现炒/现烹，出锅稍候约 8–10 分钟，热气上桌最地道。'
    : hasBanquet
      ? '今日包厢聚宴较满，散台与现炒按先后顺序出菜，感谢街坊邻里体谅。'
      : `地道盐帮手艺不凑合，${store.welcome}。`;

  const fohScript = matchedDish
    ? `「这道${matchedDish.name}用的是今天刚到的鲜材，${matchedDish.fohScript.replace(/^「|」$/g, '')}」`
    : `「老师您好，今天店里刚上的鲜货特别好，${clauses[0] ?? clean.slice(0, 18)}，推荐尝一尝。」`;

  const priceNote = matchedDish
    ? matchedDish.priceVerified
      ? `${store.shortName}核实单价 ¥${matchedDish.price} · 单店独立定价`
      : `${store.shortName} · 价格以门店菜单为准`
    : `${store.shortName} · 菜品单价以本店菜单为准`;

  return {
    headline,
    subhead,
    lifeNote,
    fohScript,
    priceNote,
    featuredDishName: matchedDish?.name,
    featuredDishPhoto: matchedDish?.photo,
  };
}

function parseHexToRgb(hex: string): [number, number, number] {
  const normalized = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error('请输入合法的 6 位十六进制颜色，例如 #6D2D17');
  }
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function computeContrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(parseHexToRgb(hexA));
  const lumB = relativeLuminance(parseHexToRgb(hexB));
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function deriveThemeSpec(
  seedHex: string,
  seedColorName = '自定义品牌色',
): BrandThemeSpec {
  const [r, g, b] = parseHexToRgb(seedHex);
  const upperHex = rgbToHex(r, g, b);
  const primaryHover = rgbToHex(r * 0.82, g * 0.82, b * 0.82);
  const primarySoft = rgbToHex(
    r * 0.1 + 247 * 0.9,
    g * 0.1 + 243 * 0.9,
    b * 0.1 + 235 * 0.9,
  );
  return {
    brandName: '何世榴',
    companyName: '成都盐之晟餐饮管理有限公司',
    seedColor: upperHex,
    seedColorName,
    primaryHover,
    primarySoft,
    contrastOnSurface: computeContrastRatio(upperHex, '#F7F3EB'),
    contrastOnPrimary: computeContrastRatio(upperHex, '#FFFDF8'),
    updatedAt: new Date().toISOString(),
  };
}
