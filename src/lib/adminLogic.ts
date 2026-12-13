import { fromCents, toCents } from './money.ts';
import type {
  AdminDish,
  AdminOrder,
  AdminSnapshot,
  AiStockingDishCalculation,
  AiStockingDishEstimate,
  AiStockingPlanResult,
  AiStockingStorePlan,
  BrandThemeSpec,
  CollabStage,
  DishCategory,
  DishSalesTrend,
  ForecastPrepPriority,
  ForecastSlotDispatchItem,
  ForecastSlotDispatchPlan,
  ForecastUncertaintyLevel,
  HourlyEfficiencyBucket,
  LongCycleBaselineMode,
  MemberDirectorySummary,
  MemberRecord,
  OrderItem,
  OrderStatus,
  OrderStatusDistribution,
  OverviewMetrics,
  OverviewPrecomputedBundle,
  PaginatedOrdersResponse,
  PrepStockTarget,
  RestockOrderItem,
  RestockOrderRecord,
  RestockPriority,
  SignageTone,
  SnapshotDeltaPatch,
  StaffDispatchRecord,
  StoreBusyLevel,
  StoreEfficiencyRow,
  StoreEfficiencySummary,
  StoreHeatmapRow,
  StoreId,
  StoreProfile,
  StoreSummaryRow,
  StoreThroughputComparisonResult,
  StoreThroughputForecastResult,
  StoreThroughputSeriesMeta,
  StoreThroughputTrendResult,
  ThinAdminBootstrap,
  ThroughputComparisonPoint,
  ThroughputForecastPoint,
} from '../types/admin.ts';

export type {
  AiStockingDishCalculation,
  AiStockingDishEstimate,
  AiStockingPlanResult,
  AiStockingStorePlan,
  DishSalesTrend,
  ForecastPrepPriority,
  ForecastSlotDispatchItem,
  ForecastSlotDispatchPlan,
  ForecastUncertaintyLevel,
  HourlyEfficiencyBucket,
  LongCycleBaselineMode,
  OrderStatusDistribution,
  OverviewMetrics,
  OverviewPrecomputedBundle,
  PaginatedOrdersResponse,
  PrepStockTarget,
  StoreBusyLevel,
  StoreEfficiencyRow,
  StoreEfficiencySummary,
  StoreHeatmapRow,
  StoreSummaryRow,
  StoreThroughputComparisonResult,
  StoreThroughputForecastResult,
  StoreThroughputSeriesMeta,
  StoreThroughputTrendResult,
  ThinAdminBootstrap,
  ThroughputComparisonPoint,
  ThroughputForecastPoint,
};

// ============================================================================
// Canonical Asia/Shanghai (+08:00) Timestamp & Hour Parsing
// ============================================================================

const SHANGHAI_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const HOUR_FALLBACK_RE = /\b(\d{1,2}):\d{2}/;
const TZ_SUFFIX_RE = /(?:[Zz]|[+-]\d{2}:?\d{2})$/;
const LOCAL_STAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

function readTwoDigits(s: string, offset: number): number {
  const d1 = s.charCodeAt(offset) - 48;
  const d2 = s.charCodeAt(offset + 1) - 48;
  if (d1 < 0 || d1 > 9 || d2 < 0 || d2 > 9) return -1;
  return d1 * 10 + d2;
}

function readFourDigits(s: string, offset: number): number {
  const hi = readTwoDigits(s, offset);
  const lo = readTwoDigits(s, offset + 2);
  if (hi < 0 || lo < 0) return -1;
  return hi * 100 + lo;
}

function hasExplicitTimezoneSuffix(s: string): boolean {
  const len = s.length;
  if (len === 0) return false;
  const last = s.charCodeAt(len - 1);
  if (last === 90 || last === 122) return true; // 'Z' or 'z'
  return len >= 20 && TZ_SUFFIX_RE.test(s);
}

/**
 * Canonical Asia/Shanghai (+08:00) timestamp parser.
 * - ISO timestamps with explicit Z or offset parse to their exact UTC epoch ms.
 * - Timezone-less "YYYY-MM-DD HH:MM" / "YYYY-MM-DDTHH:MM:SS" strings ALWAYS
 *   interpret as Asia/Shanghai (+08:00) regardless of host/browser TZ.
 * - Short "HH:MM" strings anchor to the Shanghai calendar date of fallbackNowMs.
 */
export function parseOrderTimestampMs(
  stamp: string,
  fallbackNowMs = Date.now(),
): number | null {
  const trimmed = stamp.trim();
  if (!trimmed) return null;

  const len = trimmed.length;
  if (hasExplicitTimezoneSuffix(trimmed)) {
    const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
    const parsed = Date.parse(normalized);
    return Number.isNaN(parsed) ? null : parsed;
  }

  // Zero-regex fast path for "YYYY-MM-DD HH:MM" (16) and "YYYY-MM-DD HH:MM:SS" (19)
  if (
    (len === 16 || len === 19) &&
    trimmed.charCodeAt(4) === 45 &&
    trimmed.charCodeAt(7) === 45 &&
    (trimmed.charCodeAt(10) === 32 || trimmed.charCodeAt(10) === 84) &&
    trimmed.charCodeAt(13) === 58 &&
    (len === 16 || trimmed.charCodeAt(16) === 58)
  ) {
    const year = readFourDigits(trimmed, 0);
    const month = readTwoDigits(trimmed, 5);
    const day = readTwoDigits(trimmed, 8);
    const hour = readTwoDigits(trimmed, 11);
    const minute = readTwoDigits(trimmed, 14);
    const second = len === 19 ? readTwoDigits(trimmed, 17) : 0;
    if (
      year >= 0 &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      hour >= 0 &&
      hour <= 23 &&
      minute >= 0 &&
      minute <= 59 &&
      second >= 0 &&
      second <= 59
    ) {
      return Date.UTC(year, month - 1, day, hour, minute, second, 0) - SHANGHAI_OFFSET_MS;
    }
  }

  const localMatch = LOCAL_STAMP_RE.exec(trimmed);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = localMatch[6] ? Number(localMatch[6]) : 0;
    const ms = localMatch[7] ? Number(localMatch[7].padEnd(3, '0')) : 0;
    return Date.UTC(year, month - 1, day, hour, minute, second, ms) - SHANGHAI_OFFSET_MS;
  }

  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (hhmm) {
    const shanghaiNow = new Date(fallbackNowMs + SHANGHAI_OFFSET_MS);
    return (
      Date.UTC(
        shanghaiNow.getUTCFullYear(),
        shanghaiNow.getUTCMonth(),
        shanghaiNow.getUTCDate(),
        Number(hhmm[1]),
        Number(hhmm[2]),
        0,
        0,
      ) - SHANGHAI_OFFSET_MS
    );
  }

  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Canonical Asia/Shanghai (+08:00) hour parser (0..23).
 * - Explicit ISO timestamps (ending in Z or ±HH:MM) convert accurately to UTC+8.
 * - Timezone-less "YYYY-MM-DD HH:MM" / "HH:MM" strings use zero-regex fast path.
 */
export function parseOrderHour(createdAt: string): number {
  const trimmed = createdAt.trim();
  const len = trimmed.length;
  if (len === 0) return 18;

  if (hasExplicitTimezoneSuffix(trimmed)) {
    const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
    const ms = Date.parse(normalized);
    if (!Number.isNaN(ms)) {
      const shanghaiMs = ms + SHANGHAI_OFFSET_MS;
      const modDay = ((shanghaiMs % DAY_MS) + DAY_MS) % DAY_MS;
      return Math.floor(modDay / HOUR_MS);
    }
  }

  if (len >= 16 && trimmed.charCodeAt(13) === 58) {
    const hour = readTwoDigits(trimmed, 11);
    if (hour >= 0 && hour <= 23) return hour;
  }
  if (len >= 5 && trimmed.charCodeAt(2) === 58) {
    const hour = readTwoDigits(trimmed, 0);
    if (hour >= 0 && hour <= 23) return hour;
  }

  const match = HOUR_FALLBACK_RE.exec(trimmed);
  if (match) {
    const hour = Number(match[1]);
    if (hour >= 0 && hour <= 23) return hour;
  }
  return 18;
}

// ============================================================================
// Constants & Shared Domain Metadata
// ============================================================================

export const CATEGORY_LABELS: Record<DishCategory, string> = {
  signature: '门店招牌',
  wok: '猛火鲜炒',
  braise: '古法慢烧',
  cold_dessert: '凉碟汤点',
};

const ORDER_STATUS_FLOW: OrderStatus[] = ['待接单', '炒制中', '待取餐', '已完成'];

export const COLLAB_STAGES: {
  id: CollabStage;
  index: string;
  label: string;
  ownerRole: string;
}[] = [
  { id: 'design', index: '01', label: '先定卖相与卖点', ownerRole: '品牌策划' },
  { id: 'kitchen_trial', index: '02', label: '后厨按图试菜', ownerRole: '厨师长' },
  { id: 'foh_tasting', index: '03', label: '前厅试吃记说菜词', ownerRole: '前厅店长' },
  { id: 'published', index: '04', label: '水牌与成片发布', ownerRole: '门店联发' },
];

export const VI_PRESETS = [
  { name: '灶火朱砂', hex: '#B53226', desc: '何世榴顾客端默认主色 · 行动点与盐帮锅气赤色' },
  { name: '封底酱褐', hex: '#432B27', desc: '官方精装菜谱封面主底色（PDF P1 实测 · WCAG AAA）' },
  { name: '盐商古铜', hex: '#7A5E2E', desc: '官方黑金宴席匾额古铜金（亮底 AA 安全衍生色）' },
  { name: '枣木红褐', hex: '#6D2D17', desc: 'MD3 品牌礼宴基调（自贡宴 / 亚洲湾店）' },
  { name: '竹韵青石', hex: '#2E5A44', desc: '温江何世榴·院子川西庭院竹影基调' },
  { name: '井盐烟火', hex: '#A63A14', desc: '温江 / 自贡拾六井高频鲜炒暖烈色' },
] as const;

const THROUGHPUT_TIME_SLOTS = [
  { key: '11:00', label: '11:00' },
  { key: '12:00', label: '12:00' },
  { key: '14:00', label: '14:00' },
  { key: '17:00', label: '17:00' },
  { key: '18:00', label: '18:00' },
  { key: '19:00', label: '19:00' },
  { key: '20:00', label: '20:00' },
  { key: '21:00', label: '21:00+' },
] as const;

const STORE_CHART_COLORS: Record<StoreId, string> = {
  'zigong-yan': '#6D2D17',
  'wenjiang-yazhouwan': '#B68B4C',
  'wenjiang-yuanzi': '#2E5A44',
  'wenjiang-shiliujing': '#B53226',
  'zigong-shiliujing': '#D97706',
};

const FORECAST_HOURS = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22] as const;

const DINING_SERVICE_CURVE: Record<number, number> = {
  11: 0.34,
  12: 0.88,
  13: 0.54,
  14: 0.24,
  15: 0.12,
  16: 0.16,
  17: 0.56,
  18: 1.0,
  19: 0.78,
  20: 0.44,
  21: 0.22,
  22: 0.08,
};

const LAST_WEEK_HOUR_MOD: Record<number, number> = {
  11: 0.92,
  12: 1.12,
  13: 1.05,
  14: 0.95,
  15: 0.9,
  16: 0.95,
  17: 1.08,
  18: 0.92,
  19: 1.06,
  20: 1.15,
  21: 1.12,
  22: 1.0,
};

const LAST_YEAR_HOUR_MOD: Record<number, number> = {
  11: 0.95,
  12: 1.02,
  13: 0.96,
  14: 0.85,
  15: 0.8,
  16: 0.85,
  17: 0.92,
  18: 0.84,
  19: 0.88,
  20: 0.82,
  21: 0.78,
  22: 0.75,
};

const CATEGORY_CRAFT_MINUTES: Record<DishCategory, number> = {
  braise: 18,
  signature: 15,
  wok: 10,
  cold_dessert: 5,
};

export const DEFAULT_OVERLOAD_THRESHOLD_PCT = 85;
export const MIN_OVERLOAD_THRESHOLD_PCT = 70;
export const MAX_OVERLOAD_THRESHOLD_PCT = 140;

export function clampOverloadThresholdPct(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OVERLOAD_THRESHOLD_PCT;
  return Math.min(
    MAX_OVERLOAD_THRESHOLD_PCT,
    Math.max(MIN_OVERLOAD_THRESHOLD_PCT, Math.round(value)),
  );
}

// ============================================================================
// Lightweight Per-Entity Parsing & Dish Lookup Helpers (Zero Strong-Ref Leaks)
// ============================================================================

interface DishLookupMaps {
  byId: Map<string, AdminDish>;
  byStoreAndName: Map<string, AdminDish>;
}

const dishLookupCache = new WeakMap<AdminDish[], DishLookupMaps>();

function getDishLookupMaps(dishes: AdminDish[]): DishLookupMaps {
  let cached = dishLookupCache.get(dishes);
  if (cached) return cached;
  const byId = new Map<string, AdminDish>();
  const byStoreAndName = new Map<string, AdminDish>();
  for (let i = 0; i < dishes.length; i++) {
    const d = dishes[i];
    if (!byId.has(d.id)) byId.set(d.id, d);
    const snKey = `${d.storeId}\0${d.name}`;
    if (!byStoreAndName.has(snKey)) byStoreAndName.set(snKey, d);
  }
  cached = { byId, byStoreAndName };
  dishLookupCache.set(dishes, cached);
  return cached;
}

interface ParsedOrderMeta {
  isCancelled: boolean;
  hour: number;
  clampedHourIdx12: number; // 0..11 mapping hours 11..22
  bucketIdx8: number; // 0..7 mapping THROUGHPUT_TIME_SLOTS
  slotIdx6: number; // 0..5 mapping 6 sales trend slots
  rawPortionSum: number;
  clampedPortionSum: number;
  totalCents: number;
  fixedStartMs: number | null;
  hasFixedStartMs: boolean;
}

const parsedOrderMetaCache = new WeakMap<AdminOrder, ParsedOrderMeta>();

function mapHourToThroughputBucketIdxFast(hour: number): number {
  if (hour <= 11) return 0;
  if (hour === 12) return 1;
  if (hour <= 15) return 2;
  if (hour <= 17) return 3;
  if (hour === 18) return 4;
  if (hour === 19) return 5;
  if (hour === 20) return 6;
  return 7;
}

function mapHourToSalesSlotIdxFast(hour: number): number {
  if (hour <= 12) return 0;
  if (hour <= 15) return 1;
  if (hour <= 17) return 2;
  if (hour === 18) return 3;
  if (hour === 19) return 4;
  return 5;
}

function getParsedOrderMeta(o: AdminOrder): ParsedOrderMeta {
  let cached = parsedOrderMetaCache.get(o);
  if (cached) return cached;

  const isCancelled = o.status === '已取消';
  const rawHour = parseOrderHour(o.createdAt);
  const hour = rawHour < 0 ? 0 : rawHour > 23 ? 23 : rawHour;
  const clampedHour = hour < 11 ? 11 : hour > 22 ? 22 : hour;

  let rawPortionSum = 0;
  let clampedPortionSum = 0;
  const items = o.items;
  for (let j = 0; j < items.length; j++) {
    const qty = items[j].qty;
    rawPortionSum += qty;
    clampedPortionSum += qty > 1 ? qty : 1;
  }

  const startStamp = (
    o.acceptedAtIso ||
    o.acceptedAt ||
    o.createdAtIso ||
    o.createdAt ||
    ''
  ).trim();
  const isShortClockOnly = /^\d{1,2}:\d{2}$/.test(startStamp);
  const fixedStartMs =
    startStamp && !isShortClockOnly ? parseOrderTimestampMs(startStamp, 0) : null;

  cached = {
    isCancelled,
    hour,
    clampedHourIdx12: clampedHour - 11,
    bucketIdx8: mapHourToThroughputBucketIdxFast(hour),
    slotIdx6: mapHourToSalesSlotIdxFast(hour),
    rawPortionSum,
    clampedPortionSum,
    totalCents: toCents(Number(o.total || 0)),
    fixedStartMs,
    hasFixedStartMs: !isShortClockOnly,
  };
  parsedOrderMetaCache.set(o, cached);
  return cached;
}

function areOrderItemsEqual(a: OrderItem[], b: OrderItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    if (
      ai.dishId !== bi.dishId ||
      ai.name !== bi.name ||
      ai.qty !== bi.qty ||
      ai.price !== bi.price
    ) {
      return false;
    }
  }
  return true;
}

function hasSameOrderWipSignature(a: AdminOrder, b: AdminOrder): boolean {
  return (
    a.id === b.id &&
    a.storeId === b.storeId &&
    a.status === b.status &&
    a.total === b.total &&
    a.createdAt === b.createdAt &&
    a.prepMinutes === b.prepMinutes &&
    areOrderItemsEqual(a.items, b.items)
  );
}

function isPureNonCancelledWipTransition(a: AdminOrder, b: AdminOrder): boolean {
  return (
    a.id === b.id &&
    a.storeId === b.storeId &&
    a.status !== '已取消' &&
    b.status !== '已取消' &&
    a.total === b.total &&
    a.createdAt === b.createdAt &&
    a.prepMinutes === b.prepMinutes &&
    areOrderItemsEqual(a.items, b.items)
  );
}

function computeOrderWipUnitsX100(status: OrderStatus, rawPortionSum: number): number {
  const baseX100 = status === '炒制中' ? 120 : 100;
  return baseX100 + Math.round(rawPortionSum * 85);
}

// ============================================================================
// Member Tier, Dish Catalog & Order Workflow Utilities
// ============================================================================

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

/**
 * 脱敏手机号展示：仅 11 位中国大陆手机号（允许前后空白）遮为前 3 + **** + 后 4；
 * 门店固话、空串/短串/非标准字符串原样返回，不抛错。
 */
export function maskPhoneNumber(phone: string): string {
  if (typeof phone !== 'string') return phone;
  const trimmed = phone.trim();
  if (/^1\d{10}$/.test(trimmed)) {
    return `${trimmed.slice(0, 3)}****${trimmed.slice(7)}`;
  }
  return phone;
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
 * Single-store price isolation:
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
  const rounded = fromCents(toCents(newPrice));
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

export interface BatchAvailabilityResult {
  dishes: AdminDish[];
  updatedDishes: AdminDish[];
  updatedCount: number;
  skippedCount: number;
  previousStates: { id: string; available: boolean }[];
}

export function batchUpdateDishAvailability(
  dishes: AdminDish[],
  dishIds: string[],
  available: boolean,
  storeScope: StoreId | 'all' = 'all',
): BatchAvailabilityResult {
  const targetIds = new Set(
    dishIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
  );
  if (targetIds.size === 0) {
    throw new Error('请先勾选至少一道菜品');
  }

  const matchedTargets = dishes.filter((d) => targetIds.has(d.id));
  if (matchedTargets.length === 0) {
    throw new Error('未找到可更新的菜品');
  }
  if (storeScope !== 'all' && matchedTargets.some((d) => d.storeId !== storeScope)) {
    throw new Error('单店隔离模式下仅允许操作当前选定门店的菜品');
  }

  const now = new Date().toISOString();
  const updatedDishes: AdminDish[] = [];
  const previousStates: { id: string; available: boolean }[] = [];
  let skippedCount = 0;

  const next = dishes.map((dish) => {
    if (!targetIds.has(dish.id)) return dish;
    if (dish.available === available) {
      skippedCount += 1;
      return dish;
    }
    previousStates.push({ id: dish.id, available: dish.available });
    const updated: AdminDish = {
      ...dish,
      available,
      updatedAt: now,
    };
    updatedDishes.push(updated);
    return updated;
  });

  return {
    dishes: next,
    updatedDishes,
    updatedCount: updatedDishes.length,
    skippedCount,
    previousStates,
  };
}

export function restoreDishAvailabilityBatch(
  dishes: AdminDish[],
  restoreStates: { id: string; available: boolean }[],
): BatchAvailabilityResult {
  if (!Array.isArray(restoreStates) || restoreStates.length === 0) {
    throw new Error('没有可撤销的变更记录');
  }
  const restoreMap = new Map(restoreStates.map((s) => [s.id, Boolean(s.available)]));
  const now = new Date().toISOString();
  const updatedDishes: AdminDish[] = [];
  const previousStates: { id: string; available: boolean }[] = [];
  let skippedCount = 0;

  const next = dishes.map((dish) => {
    const targetAvail = restoreMap.get(dish.id);
    if (targetAvail === undefined) return dish;
    if (dish.available === targetAvail) {
      skippedCount += 1;
      return dish;
    }
    previousStates.push({ id: dish.id, available: dish.available });
    const updated: AdminDish = {
      ...dish,
      available: targetAvail,
      updatedAt: now,
    };
    updatedDishes.push(updated);
    return updated;
  });

  return {
    dishes: next,
    updatedDishes,
    updatedCount: updatedDishes.length,
    skippedCount,
    previousStates,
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

export function shouldRefetchForSseRevision(
  currentRevision: number,
  incomingRevision?: number,
): boolean {
  if (typeof incomingRevision !== 'number' || !Number.isFinite(incomingRevision)) {
    return false;
  }
  return incomingRevision > currentRevision;
}

export function applyOptimisticOrderAdvance(
  orders: AdminOrder[],
  orderId: string,
  nextStatus: OrderStatus,
  nowIso = new Date().toISOString(),
): AdminOrder[] {
  return orders.map((order) => {
    if (order.id !== orderId) return order;
    if (!canTransitionOrderStatus(order.status, nextStatus)) return order;
    const updated: AdminOrder = { ...order, status: nextStatus };
    if (nextStatus === '炒制中') {
      updated.acceptedAtIso = nowIso;
      delete updated.demoElapsedMinutes;
    }
    return updated;
  });
}

export interface BatchUrgeOrdersResult {
  orders: AdminOrder[];
  updatedOrders: AdminOrder[];
  urgedCount: number;
  urgedStoreCount: number;
  totalUrgedDishes: number;
  urgedAt: string;
}

export function batchUrgeCookingOrders(
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  urgedAt = '2026-12-08 19:00',
): BatchUrgeOrdersResult {
  // Fast path: only allocate/change anything when a '炒制中' order is actually in scope;
  // otherwise return the original array reference untouched.
  let hasCookingInScope = false;
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    if (o.status === '炒制中' && (storeFilter === 'all' || o.storeId === storeFilter)) {
      hasCookingInScope = true;
      break;
    }
  }
  if (!hasCookingInScope) {
    return {
      orders,
      updatedOrders: [],
      urgedCount: 0,
      urgedStoreCount: 0,
      totalUrgedDishes: 0,
      urgedAt,
    };
  }

  const updatedOrders: AdminOrder[] = [];
  const urgedStores = new Set<StoreId>();
  let totalUrgedDishes = 0;

  const nextOrders = orders.map((order) => {
    if (order.status !== '炒制中') return order;
    if (storeFilter !== 'all' && order.storeId !== storeFilter) return order;

    let dishQty = 0;
    for (let i = 0; i < order.items.length; i++) {
      const q = order.items[i].qty;
      dishQty += q > 1 ? q : 1;
    }
    totalUrgedDishes += dishQty;
    urgedStores.add(order.storeId);

    const updated: AdminOrder = {
      ...order,
      urgeCount: (order.urgeCount ?? 0) + 1,
      lastUrgedAt: urgedAt,
    };
    updatedOrders.push(updated);
    return updated;
  });

  return {
    orders: updatedOrders.length > 0 ? nextOrders : orders,
    updatedOrders,
    urgedCount: updatedOrders.length,
    urgedStoreCount: urgedStores.size,
    totalUrgedDishes,
    urgedAt,
  };
}

/**
 * O(activeCooking) batch-urge using IncrementalAnalyticsState.activeCookingById
 * instead of scanning and copying all N historical orders.
 */
export function batchUrgeCookingOrdersFromState(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all' = 'all',
  urgedAt = '2026-12-08 19:00',
): Omit<BatchUrgeOrdersResult, 'orders'> {
  const updatedOrders: AdminOrder[] = [];
  const urgedStores = new Set<StoreId>();
  let totalUrgedDishes = 0;

  for (const order of state.activeCookingById.values()) {
    if (order.status !== '炒制中') continue;
    if (storeFilter !== 'all' && order.storeId !== storeFilter) continue;

    let dishQty = 0;
    for (let i = 0; i < order.items.length; i++) {
      const q = order.items[i].qty;
      dishQty += q > 1 ? q : 1;
    }
    totalUrgedDishes += dishQty;
    urgedStores.add(order.storeId);

    updatedOrders.push({
      ...order,
      urgeCount: (order.urgeCount ?? 0) + 1,
      lastUrgedAt: urgedAt,
    });
  }

  return {
    updatedOrders,
    urgedCount: updatedOrders.length,
    urgedStoreCount: urgedStores.size,
    totalUrgedDishes,
    urgedAt,
  };
}

// ============================================================================
// Cooking Progress & Overdue Evaluation
// ============================================================================

export type CookingUrgency = 'normal' | 'warning' | 'overdue';

export interface CookingProgressInfo {
  estimatedMinutes: number;
  elapsedMinutes: number;
  remainingMinutes: number;
  overdueMinutes: number;
  slackMinutes: number;
  progressPct: number;
  isOverdue: boolean;
  urgency: CookingUrgency;
}

function estimateOrderCriticalPathMinutesFromMaps(
  order: AdminOrder,
  byId: Map<string, AdminDish>,
  byStoreAndName: Map<string, AdminDish>,
): number {
  if (typeof order.prepMinutes === 'number' && order.prepMinutes > 0) {
    return order.prepMinutes;
  }
  let totalQty = 0;
  const items = order.items;
  for (let i = 0; i < items.length; i++) {
    const q = items[i].qty;
    totalQty += q > 1 ? q : 1;
  }
  if (totalQty === 0) return 10;

  let maxCraft = 10;
  if (byId.size > 0) {
    maxCraft = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const matched =
        (item.dishId ? byId.get(item.dishId) : undefined) ??
        byStoreAndName.get(`${order.storeId}\0${item.name}`);
      const craftMins = matched ? CATEGORY_CRAFT_MINUTES[matched.category] : 11;
      if (craftMins > maxCraft) maxCraft = craftMins;
    }
    if (maxCraft <= 0) maxCraft = 11;
  }

  return Math.max(8, Math.round(maxCraft + Math.max(0, totalQty - 1) * 1.5));
}

export function estimateOrderCriticalPathMinutes(
  order: AdminOrder,
  dishesCatalog?: AdminDish[],
): number {
  if (typeof order.prepMinutes === 'number' && order.prepMinutes > 0) {
    return order.prepMinutes;
  }
  if (dishesCatalog && dishesCatalog.length > 0) {
    const lookup = getDishLookupMaps(dishesCatalog);
    return estimateOrderCriticalPathMinutesFromMaps(order, lookup.byId, lookup.byStoreAndName);
  }
  let totalQty = 0;
  const items = order.items;
  for (let i = 0; i < items.length; i++) {
    const q = items[i].qty;
    totalQty += q > 1 ? q : 1;
  }
  if (totalQty === 0) return 10;
  return Math.max(8, Math.round(10 + Math.max(0, totalQty - 1) * 1.5));
}

function computeCookingProgressWithEstimate(
  order: AdminOrder,
  nowMs: number,
  estimatedMinutes: number,
): CookingProgressInfo {
  let elapsedMinutes = 0;
  if (typeof order.demoElapsedMinutes === 'number' && order.demoElapsedMinutes >= 0) {
    elapsedMinutes = Math.round(order.demoElapsedMinutes * 10) / 10;
  } else {
    const meta = getParsedOrderMeta(order);
    let startMs: number | null;
    if (meta.hasFixedStartMs) {
      startMs = meta.fixedStartMs;
    } else {
      const startStamp =
        order.acceptedAtIso || order.acceptedAt || order.createdAtIso || order.createdAt;
      startMs = parseOrderTimestampMs(startStamp, nowMs);
    }
    if (startMs !== null) {
      elapsedMinutes = Math.max(0, Math.round(((nowMs - startMs) / 60000) * 10) / 10);
    }
  }

  const slackMinutes = Math.round((estimatedMinutes - elapsedMinutes) * 10) / 10;
  const overdueMinutes = Math.max(0, Math.round((elapsedMinutes - estimatedMinutes) * 10) / 10);
  const remainingMinutes = Math.max(0, slackMinutes);
  const isOverdue = elapsedMinutes > estimatedMinutes;
  const progressPct = Math.min(
    100,
    Math.max(4, Math.round((elapsedMinutes / estimatedMinutes) * 100)),
  );
  const urgency: CookingUrgency = isOverdue
    ? 'overdue'
    : progressPct >= 80
      ? 'warning'
      : 'normal';

  return {
    estimatedMinutes,
    elapsedMinutes,
    remainingMinutes,
    overdueMinutes,
    slackMinutes,
    progressPct,
    isOverdue,
    urgency,
  };
}

export function computeCookingProgress(
  order: AdminOrder,
  nowMs = Date.now(),
  dishesCatalog?: AdminDish[],
): CookingProgressInfo {
  const estimatedMinutes = estimateOrderCriticalPathMinutes(order, dishesCatalog);
  return computeCookingProgressWithEstimate(order, nowMs, estimatedMinutes);
}

export function isOrderCurrentlyOverdue(
  order: AdminOrder,
  nowMs = Date.now(),
  dishesCatalog?: AdminDish[],
): boolean {
  if (order.status !== '炒制中') return false;
  return computeCookingProgress(order, nowMs, dishesCatalog).isOverdue;
}

export function filterOverdueOrdersForStore(
  orders: AdminOrder[],
  storeFilter: StoreId | 'all',
  nowMs = Date.now(),
  dishesCatalog?: AdminDish[],
): AdminOrder[] {
  const decorated: Array<{ order: AdminOrder; slackMinutes: number }> = [];
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    if (o.status !== '炒制中') continue;
    if (storeFilter !== 'all' && o.storeId !== storeFilter) continue;
    const prog = computeCookingProgress(o, nowMs, dishesCatalog);
    if (prog.isOverdue) {
      decorated.push({ order: o, slackMinutes: prog.slackMinutes });
    }
  }
  decorated.sort(
    (a, b) => a.slackMinutes - b.slackMinutes || a.order.id.localeCompare(b.order.id),
  );
  return decorated.map((entry) => entry.order);
}

// ============================================================================
// SCADA Voice Alerts, Snooze Queue & Staff Dispatch Helpers
// ============================================================================

export const STORE_SNOOZE_DURATION_MS = 15 * 60_000;

export interface SnoozedStoreEntry {
  storeId: StoreId;
  shortName: string;
  snoozedAt: number;
  snoozedUntil: number;
}

export interface ActiveSnoozeItem extends SnoozedStoreEntry {
  remainingMs: number;
  remainingMinutes: number;
}

export interface VoiceAlertState {
  latchedStores: Record<string, boolean>;
  latchedAt?: Record<string, number>;
  lastThresholdPct?: number;
  lastAnnouncedAt: Record<string, number>;
  ackedUntil: Record<string, number>;
  snoozeQueue: SnoozedStoreEntry[];
}

export function createInitialVoiceAlertState(): VoiceAlertState {
  return {
    latchedStores: {},
    latchedAt: {},
    lastAnnouncedAt: {},
    ackedUntil: {},
    snoozeQueue: [],
  };
}

function pruneExpiredSnoozes(
  queue: SnoozedStoreEntry[],
  nowMs: number,
): SnoozedStoreEntry[] {
  return queue
    .filter((entry) => entry.snoozedUntil > nowMs)
    .sort((a, b) => a.snoozedUntil - b.snoozedUntil);
}

export function getActiveSnoozeQueue(
  state: VoiceAlertState,
  nowMs: number,
): ActiveSnoozeItem[] {
  return pruneExpiredSnoozes(state.snoozeQueue ?? [], nowMs).map((entry) => {
    const remainingMs = Math.max(0, entry.snoozedUntil - nowMs);
    return {
      ...entry,
      remainingMs,
      remainingMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
    };
  });
}

export function evaluateVoiceAlertCycle(
  heatmapRows: StoreHeatmapRow[],
  prevState: VoiceAlertState,
  nowMs: number,
  cooldownMs = 180_000,
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
): {
  nextState: VoiceAlertState;
  activeLatchedRows: StoreHeatmapRow[];
  storesToAnnounce: StoreHeatmapRow[];
} {
  const triggerPct = clampOverloadThresholdPct(overloadThresholdPct);
  const releasePct = Math.max(50, triggerPct - 10);
  const thresholdRaised =
    typeof prevState.lastThresholdPct === 'number' && triggerPct > prevState.lastThresholdPct;

  const latchedStores: Record<string, boolean> = { ...prevState.latchedStores };
  const latchedAt: Record<string, number> = { ...(prevState.latchedAt ?? {}) };
  const lastAnnouncedAt: Record<string, number> = { ...prevState.lastAnnouncedAt };
  const snoozeQueue = pruneExpiredSnoozes(prevState.snoozeQueue ?? [], nowMs);
  const snoozedMap = new Map(snoozeQueue.map((entry) => [entry.storeId, entry.snoozedUntil]));

  const ackedUntil: Record<string, number> = {};
  for (const [id, until] of Object.entries(prevState.ackedUntil)) {
    if (until > nowMs) {
      ackedUntil[id] = until;
    }
  }
  for (const entry of snoozeQueue) {
    ackedUntil[entry.storeId] = entry.snoozedUntil;
  }

  const activeLatchedRows: StoreHeatmapRow[] = [];
  const storesToAnnounce: StoreHeatmapRow[] = [];

  for (const row of heatmapRows) {
    const wasLatched = Boolean(prevState.latchedStores[row.storeId]);
    const isLatched =
      wasLatched && !thresholdRaised
        ? row.rawLoadPct >= releasePct
        : row.rawLoadPct >= triggerPct;
    latchedStores[row.storeId] = isLatched;

    if (!isLatched) {
      delete latchedAt[row.storeId];
      continue;
    }

    if (!wasLatched || typeof latchedAt[row.storeId] !== 'number') {
      latchedAt[row.storeId] = nowMs;
    }

    activeLatchedRows.push(row);

    const snoozeExpiry = snoozedMap.get(row.storeId) ?? ackedUntil[row.storeId] ?? 0;
    if (nowMs < snoozeExpiry) continue;

    const lastSpoke = lastAnnouncedAt[row.storeId] ?? 0;
    if (!wasLatched || nowMs - lastSpoke >= cooldownMs) {
      storesToAnnounce.push(row);
      lastAnnouncedAt[row.storeId] = nowMs;
    }
  }

  return {
    nextState: {
      latchedStores,
      latchedAt,
      lastThresholdPct: triggerPct,
      lastAnnouncedAt,
      ackedUntil,
      snoozeQueue,
    },
    activeLatchedRows,
    storesToAnnounce,
  };
}

export function snoozeStoreAlert(
  prevState: VoiceAlertState,
  store: { storeId: StoreId; shortName: string },
  nowMs: number,
  durationMs = STORE_SNOOZE_DURATION_MS,
): VoiceAlertState {
  const snoozedUntil = nowMs + durationMs;
  const activeQueue = pruneExpiredSnoozes(prevState.snoozeQueue ?? [], nowMs).filter(
    (entry) => entry.storeId !== store.storeId,
  );
  activeQueue.push({
    storeId: store.storeId,
    shortName: store.shortName,
    snoozedAt: nowMs,
    snoozedUntil,
  });
  activeQueue.sort((a, b) => a.snoozedUntil - b.snoozedUntil);

  const ackedUntil: Record<string, number> = {};
  for (const entry of activeQueue) {
    ackedUntil[entry.storeId] = entry.snoozedUntil;
  }

  return {
    ...prevState,
    ackedUntil,
    snoozeQueue: activeQueue,
  };
}

export function unsnoozeStoreAlert(
  prevState: VoiceAlertState,
  storeId: StoreId,
  nowMs: number,
): VoiceAlertState {
  const nextQueue = pruneExpiredSnoozes(prevState.snoozeQueue ?? [], nowMs).filter(
    (entry) => entry.storeId !== storeId,
  );
  const ackedUntil: Record<string, number> = {};
  for (const entry of nextQueue) {
    ackedUntil[entry.storeId] = entry.snoozedUntil;
  }
  const lastAnnouncedAt = { ...prevState.lastAnnouncedAt };
  delete lastAnnouncedAt[storeId];

  return {
    ...prevState,
    lastAnnouncedAt,
    ackedUntil,
    snoozeQueue: nextQueue,
  };
}

export function acknowledgeStoreAlert(
  prevState: VoiceAlertState,
  storeIds: StoreId[],
  nowMs: number,
  silenceMs = STORE_SNOOZE_DURATION_MS,
  storeNames?: Partial<Record<StoreId, string>>,
): VoiceAlertState {
  let next = prevState;
  for (const id of storeIds) {
    next = snoozeStoreAlert(
      next,
      { storeId: id, shortName: storeNames?.[id] ?? id },
      nowMs,
      silenceMs,
    );
  }
  return next;
}

export function applyStaffDispatchToStore(
  stores: StoreProfile[],
  storeId: StoreId,
  options: {
    addedStaff?: number;
    capacityBoost?: number;
    note?: string;
    dispatchedAt?: string;
  } = {},
): {
  stores: StoreProfile[];
  updatedStore: StoreProfile;
  dispatchRecord: StaffDispatchRecord;
} {
  const target = stores.find((s) => s.id === storeId);
  if (!target) {
    throw new Error('门店不存在');
  }
  const addedStaff = Math.round(options.addedStaff ?? 2);
  if (!Number.isFinite(addedStaff) || addedStaff < 1 || addedStaff > 20) {
    throw new Error('调配人手数量须在 1–20 人之间');
  }
  const capacityBoost = Math.round(options.capacityBoost ?? addedStaff * 2);
  if (!Number.isFinite(capacityBoost) || capacityBoost < 1 || capacityBoost > 40) {
    throw new Error('产能增援幅度无效');
  }

  const previousCapacity = target.kitchenCapacity > 0 ? target.kitchenCapacity : 8;
  const newCapacity = previousCapacity + capacityBoost;
  const updatedStore: StoreProfile = {
    ...target,
    kitchenCapacity: newCapacity,
  };
  const note =
    typeof options.note === 'string' && options.note.trim()
      ? options.note.trim()
      : `紧急调配 ${addedStaff} 名机动后厨与传菜人手，产能由 ${previousCapacity} 提升至 ${newCapacity}`;

  const dispatchRecord: StaffDispatchRecord = {
    id: `dsp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    storeId: target.id,
    storeName: target.name,
    shortName: target.shortName,
    addedStaff,
    previousCapacity,
    newCapacity,
    note,
    dispatchedAt:
      options.dispatchedAt ?? new Date().toISOString().slice(0, 16).replace('T', ' '),
  };

  return {
    stores: stores.map((s) => (s.id === storeId ? updatedStore : s)),
    updatedStore,
    dispatchRecord,
  };
}

export interface StaffDispatchImpactPrediction {
  storeId: StoreId;
  baselineLoadPct: number;
  immediateLoadPct: number;
  projectedLoadPct30m: number;
  dropPctPoints: number;
  relativeDropPct: number;
  historicalIncoming30mOrders: number;
  historicalIncoming30mPortions: number;
  historicalRefSlot: string;
  projectedBusyLabel: string;
  summaryText: string;
}

export function computeDispatchLoadReductionPrediction(
  row: StoreHeatmapRow,
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  options: {
    addedStaff?: number;
    capacityBoost?: number;
    dispatchRecord?: StaffDispatchRecord;
    anchorHourOverride?: number;
  } = {},
): StaffDispatchImpactPrediction {
  const dispatchRec = options.dispatchRecord;
  const capacityBoost =
    options.capacityBoost ??
    (dispatchRec
      ? Math.max(1, dispatchRec.newCapacity - dispatchRec.previousCapacity)
      : Math.max(1, Math.round((options.addedStaff ?? 2) * 2)));

  const currentCapacity = row.kitchenCapacity > 0 ? row.kitchenCapacity : 8;
  const previousCapacity = dispatchRec
    ? Math.max(1, dispatchRec.previousCapacity)
    : currentCapacity;
  const effectiveCapacity = dispatchRec ? currentCapacity : currentCapacity + capacityBoost;

  const currentWipUnits = Math.max(0, (row.rawLoadPct / 100) * currentCapacity);
  const baselineLoadPct = dispatchRec
    ? Math.round((currentWipUnits / previousCapacity) * 100)
    : row.rawLoadPct;
  const immediateLoadPct = dispatchRec
    ? row.rawLoadPct
    : Math.round((currentWipUnits / effectiveCapacity) * 100);

  let scopedTodayCount = 0;
  let latestTodayHour = 18;
  let hasToday = false;
  for (let i = 0; i < todayOrders.length; i++) {
    const o = todayOrders[i];
    if (o.storeId !== row.storeId || o.status === '已取消') continue;
    scopedTodayCount += 1;
    const h = Math.max(11, Math.min(22, parseOrderHour(o.createdAt)));
    if (!hasToday || h > latestTodayHour) {
      latestTodayHour = h;
      hasToday = true;
    }
  }

  const anchorHour =
    typeof options.anchorHourOverride === 'number'
      ? Math.max(11, Math.min(22, Math.round(options.anchorHourOverride)))
      : hasToday
        ? latestTodayHour
        : 18;
  const historicalRefSlot = `${String(anchorHour).padStart(2, '0')}:00–${String(Math.min(23, anchorHour + 1)).padStart(2, '0')}:00`;
  const maxWinHour = Math.min(22, anchorHour + 1);

  let scopedYesterdayCount = 0;
  let scopedYesterdayPortions = 0;
  let windowYesterdayCount = 0;
  let windowYesterdayPortions = 0;
  for (let i = 0; i < yesterdayOrders.length; i++) {
    const o = yesterdayOrders[i];
    if (o.storeId !== row.storeId || o.status === '已取消') continue;
    const meta = getParsedOrderMeta(o);
    scopedYesterdayCount += 1;
    scopedYesterdayPortions += meta.clampedPortionSum;
    const h = meta.clampedHourIdx12 + 11;
    if (h >= anchorHour && h <= maxWinHour) {
      windowYesterdayCount += 1;
      windowYesterdayPortions += meta.clampedPortionSum;
    }
  }

  let avgOrdersPerHour = 0;
  let avgPortionsPerHour = 0;
  if (windowYesterdayCount > 0) {
    const hoursSpan = anchorHour < 22 ? 2 : 1;
    avgOrdersPerHour = windowYesterdayCount / hoursSpan;
    avgPortionsPerHour = windowYesterdayPortions / hoursSpan;
  } else if (scopedYesterdayCount > 0) {
    avgOrdersPerHour = scopedYesterdayCount / 4;
    avgPortionsPerHour = scopedYesterdayPortions / 4;
  } else {
    avgOrdersPerHour = Math.max(0.5, currentCapacity * 0.12);
    avgPortionsPerHour = avgOrdersPerHour * 2.2;
  }

  const momentumFactor =
    scopedYesterdayCount > 0
      ? Math.min(1.35, Math.max(0.75, scopedTodayCount / scopedYesterdayCount))
      : 1;

  const historicalIncoming30mOrders = Math.max(
    1,
    Math.round(avgOrdersPerHour * 0.5 * momentumFactor * 10) / 10,
  );
  const historicalIncoming30mPortions = Math.max(
    1,
    Math.round(avgPortionsPerHour * 0.5 * momentumFactor),
  );

  const incomingWip30m =
    (avgOrdersPerHour * 1.05 + avgPortionsPerHour * 0.85) * 0.5 * momentumFactor;
  const clearanceWip30m = Math.min(currentWipUnits, effectiveCapacity * 0.58);
  const netProjectedWip30m = Math.max(
    0,
    currentWipUnits - clearanceWip30m + incomingWip30m * 0.55,
  );

  const rawProjected30m = Math.round((netProjectedWip30m / effectiveCapacity) * 100);
  const maxAllowedProjected =
    baselineLoadPct > 15 ? Math.max(8, baselineLoadPct - 15) : baselineLoadPct;
  const projectedLoadPct30m = Math.max(0, Math.min(maxAllowedProjected, rawProjected30m));

  const dropPctPoints = Math.max(0, baselineLoadPct - projectedLoadPct30m);
  const relativeDropPct =
    baselineLoadPct > 0 ? Math.min(99, Math.round((dropPctPoints / baselineLoadPct) * 100)) : 0;

  let projectedBusyLabel = '空闲';
  if (projectedLoadPct30m >= 85) {
    projectedBusyLabel = '超负荷';
  } else if (projectedLoadPct30m >= 60) {
    projectedBusyLabel = '繁忙';
  } else if (projectedLoadPct30m >= 25) {
    projectedBusyLabel = '适中';
  }

  const summaryText = `基于当前 ${baselineLoadPct}% 负载与历史 ${historicalRefSlot} 客流（30m 预计新进约 ${historicalIncoming30mOrders} 单），增援后 30 分钟预计降至 ${projectedLoadPct30m}%（降低 ${dropPctPoints} 个百分点）`;

  return {
    storeId: row.storeId,
    baselineLoadPct,
    immediateLoadPct,
    projectedLoadPct30m,
    dropPctPoints,
    relativeDropPct,
    historicalIncoming30mOrders,
    historicalIncoming30mPortions,
    historicalRefSlot,
    projectedBusyLabel,
    summaryText,
  };
}

export function getEmergencyCenterRows(
  heatmapRows: StoreHeatmapRow[],
  trackedStoreIds: StoreId[],
  snoozedStoreIds: StoreId[],
): StoreHeatmapRow[] {
  const trackedSet = new Set(trackedStoreIds);
  const snoozedSet = new Set(snoozedStoreIds);
  return heatmapRows
    .filter(
      (row) =>
        (row.busyLevel === 'overload' && !snoozedSet.has(row.storeId)) ||
        trackedSet.has(row.storeId),
    )
    .sort((a, b) => {
      if (a.busyLevel === 'overload' && b.busyLevel !== 'overload') return -1;
      if (a.busyLevel !== 'overload' && b.busyLevel === 'overload') return 1;
      return b.rawLoadPct - a.rawLoadPct;
    });
}

export type EmergencySortMode = 'busyLevel' | 'overdueMinutes';
export type EmergencyBusyFilter = 'all' | 'overload' | 'relieved';

export interface EmergencyCenterDecoratedRow extends StoreHeatmapRow {
  estimatedOverdueMinutes: number;
  overdueOrderCount: number;
  maxActiveElapsedMinutes: number;
}

const BUSY_LEVEL_RANK: Record<StoreBusyLevel, number> = {
  overload: 3,
  busy: 2,
  moderate: 1,
  idle: 0,
};

export function sortAndFilterEmergencyRows(
  rows: StoreHeatmapRow[],
  todayOrders: AdminOrder[],
  options: {
    sortBy?: EmergencySortMode;
    busyFilter?: EmergencyBusyFilter;
    nowMs?: number;
    dishes?: AdminDish[];
  } = {},
): EmergencyCenterDecoratedRow[] {
  const sortBy = options.sortBy ?? 'busyLevel';
  const busyFilter = options.busyFilter ?? 'all';
  const nowMs = options.nowMs ?? Date.now();
  const dishes = options.dishes;

  // Single-pass grouping of active orders by store (O(N) instead of O(S*N))
  const activeByStore = new Map<StoreId, AdminOrder[]>();
  for (let i = 0; i < todayOrders.length; i++) {
    const o = todayOrders[i];
    if (o.status !== '炒制中' && o.status !== '待接单') continue;
    let list = activeByStore.get(o.storeId);
    if (!list) {
      list = [];
      activeByStore.set(o.storeId, list);
    }
    list.push(o);
  }

  const decorated: EmergencyCenterDecoratedRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (busyFilter === 'overload' && row.busyLevel !== 'overload') continue;
    if (busyFilter === 'relieved' && row.busyLevel === 'overload') continue;

    const activeOrders = activeByStore.get(row.storeId) ?? [];
    let overdueOrderCount = 0;
    let maxOverdueMinutes = 0;
    let maxProjectedOverdueMinutes = 0;
    let maxActiveElapsedMinutes = 0;

    for (let j = 0; j < activeOrders.length; j++) {
      const order = activeOrders[j];
      const prog = computeCookingProgress(order, nowMs, dishes);
      if (prog.elapsedMinutes > maxActiveElapsedMinutes) {
        maxActiveElapsedMinutes = prog.elapsedMinutes;
      }
      if (order.status === '炒制中' && prog.isOverdue) {
        overdueOrderCount += 1;
        if (prog.overdueMinutes > maxOverdueMinutes) {
          maxOverdueMinutes = prog.overdueMinutes;
        }
      } else {
        const waitBoost =
          (order.status === '待接单' ? 4 : 0) + Math.max(0, row.rawLoadPct - 85) * 0.2;
        const projected = Math.max(0, waitBoost - prog.remainingMinutes * 0.35);
        if (projected > maxProjectedOverdueMinutes) {
          maxProjectedOverdueMinutes = projected;
        }
      }
    }

    const estimatedOverdueMinutes =
      maxOverdueMinutes > 0
        ? Math.round(maxOverdueMinutes * 10) / 10
        : Math.round(maxProjectedOverdueMinutes * 10) / 10;

    decorated.push({
      ...row,
      estimatedOverdueMinutes,
      overdueOrderCount,
      maxActiveElapsedMinutes: Math.round(maxActiveElapsedMinutes * 10) / 10,
    });
  }

  return decorated.sort((a, b) => {
    if (sortBy === 'overdueMinutes') {
      const overdueDiff = b.estimatedOverdueMinutes - a.estimatedOverdueMinutes;
      if (Math.abs(overdueDiff) > 0.01) return overdueDiff;
      const countDiff = b.overdueOrderCount - a.overdueOrderCount;
      if (countDiff !== 0) return countDiff;
      const rankDiff = BUSY_LEVEL_RANK[b.busyLevel] - BUSY_LEVEL_RANK[a.busyLevel];
      if (rankDiff !== 0) return rankDiff;
      return b.rawLoadPct - a.rawLoadPct;
    }

    const rankDiff = BUSY_LEVEL_RANK[b.busyLevel] - BUSY_LEVEL_RANK[a.busyLevel];
    if (rankDiff !== 0) return rankDiff;
    const loadDiff = b.rawLoadPct - a.rawLoadPct;
    if (loadDiff !== 0) return loadDiff;
    return b.estimatedOverdueMinutes - a.estimatedOverdueMinutes;
  });
}

export function formatCountdownSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatClockTimeHHMM(ms: number): string {
  const shanghai = new Date(ms + SHANGHAI_OFFSET_MS);
  return `${String(shanghai.getUTCHours()).padStart(2, '0')}:${String(shanghai.getUTCMinutes()).padStart(2, '0')}`;
}

export interface OverloadAlertCountdown {
  storeId: StoreId;
  remainingProcessingSeconds: number;
  remainingFormatted: string;
  recoveryCountdownSeconds: number;
  recoveryFormatted: string;
  estimatedNormalAtMs: number;
  estimatedNormalTimeLabel: string;
  activeOrderCount: number;
  overdueOrderCount: number;
}

export function computeOverloadAlertCountdown(
  row: StoreHeatmapRow,
  todayOrders: AdminOrder[],
  options: {
    nowMs?: number;
    anchorMs?: number;
    dishes?: AdminDish[];
    normalThresholdPct?: number;
  } = {},
): OverloadAlertCountdown {
  const nowMs = options.nowMs ?? Date.now();
  const anchorMs = options.anchorMs ?? nowMs;
  const dishes = options.dishes;
  const normalThresholdPct = options.normalThresholdPct ?? 75;
  const elapsedSinceAnchorSec = Math.max(0, Math.floor((nowMs - anchorMs) / 1000));

  let activeOrderCount = 0;
  let maxOrderRemainingMin = 0;
  let overdueOrderCount = 0;

  for (let i = 0; i < todayOrders.length; i++) {
    const order = todayOrders[i];
    if (
      order.storeId !== row.storeId ||
      (order.status !== '待接单' && order.status !== '炒制中')
    ) {
      continue;
    }
    activeOrderCount += 1;
    const criticalMin = estimateOrderCriticalPathMinutes(order, dishes);
    if (order.status === '待接单') {
      const queuedRemainingMin =
        typeof order.demoElapsedMinutes === 'number'
          ? Math.max(2, criticalMin - order.demoElapsedMinutes)
          : criticalMin;
      if (queuedRemainingMin > maxOrderRemainingMin) {
        maxOrderRemainingMin = queuedRemainingMin;
      }
      continue;
    }

    const prog = computeCookingProgressWithEstimate(order, anchorMs, criticalMin);
    if (prog.isOverdue) {
      overdueOrderCount += 1;
      const finishBufferMin = Math.max(2.5, Math.min(6, prog.estimatedMinutes * 0.25));
      if (finishBufferMin > maxOrderRemainingMin) {
        maxOrderRemainingMin = finishBufferMin;
      }
    } else {
      const rem = Math.max(1.5, prog.remainingMinutes);
      if (rem > maxOrderRemainingMin) {
        maxOrderRemainingMin = rem;
      }
    }
  }

  let baseRemainingProcessingSeconds = 0;
  if (row.activeCount > 0 || row.rawLoadPct >= normalThresholdPct) {
    const queuePressureMin =
      (row.activePortionCount / Math.max(1, row.kitchenCapacity)) * 9.5;
    const backlogMin = Math.max(
      maxOrderRemainingMin,
      queuePressureMin,
      row.rawLoadPct >= normalThresholdPct ? 4 : 0,
    );
    baseRemainingProcessingSeconds = Math.max(60, Math.round(backlogMin * 60));
  }

  let baseRecoverySeconds = 0;
  if (row.rawLoadPct >= normalThresholdPct && baseRemainingProcessingSeconds > 0) {
    const targetReleasePct = Math.max(1, normalThresholdPct - 1);
    const excessRatio = Math.min(
      1,
      Math.max(0.15, (row.rawLoadPct - targetReleasePct) / Math.max(1, row.rawLoadPct)),
    );
    baseRecoverySeconds = Math.max(
      45,
      Math.min(
        baseRemainingProcessingSeconds,
        Math.round(baseRemainingProcessingSeconds * excessRatio),
      ),
    );
  }

  const remainingProcessingSeconds = Math.max(
    0,
    baseRemainingProcessingSeconds - elapsedSinceAnchorSec,
  );
  const recoveryCountdownSeconds = Math.max(
    0,
    baseRecoverySeconds - elapsedSinceAnchorSec,
  );
  const estimatedNormalAtMs =
    recoveryCountdownSeconds > 0 ? anchorMs + baseRecoverySeconds * 1000 : nowMs;

  return {
    storeId: row.storeId,
    remainingProcessingSeconds,
    remainingFormatted: formatCountdownSeconds(remainingProcessingSeconds),
    recoveryCountdownSeconds,
    recoveryFormatted: formatCountdownSeconds(recoveryCountdownSeconds),
    estimatedNormalAtMs,
    estimatedNormalTimeLabel: formatClockTimeHHMM(estimatedNormalAtMs),
    activeOrderCount,
    overdueOrderCount,
  };
}

// ============================================================================
// Voice Synthesis Presets & Helpers
// ============================================================================

export type VoicePresetId = 'steady-announcer' | 'warm-manager' | 'crisp-dispatch';

export interface VoicePresetSpec {
  id: VoicePresetId;
  label: string;
  tagline: string;
  rate: number;
  pitch: number;
  volume: number;
  voiceHints: string[];
}

export const DEFAULT_VOICE_PRESET_ID: VoicePresetId = 'steady-announcer';

export const VOICE_PRESETS: VoicePresetSpec[] = [
  {
    id: 'steady-announcer',
    label: '沉稳播音员',
    tagline: '沉稳浑厚 · 低音清晰 · 高峰稳重通报',
    rate: 0.94,
    pitch: 0.86,
    volume: 1,
    voiceHints: ['kangkang', 'yunxi', 'yunyang', 'yunjian', 'male', '男', 'daniel'],
  },
  {
    id: 'warm-manager',
    label: '亲和店长',
    tagline: '温暖自然 · 语速适中 · 舒缓沟通氛围',
    rate: 1.0,
    pitch: 1.06,
    volume: 0.95,
    voiceHints: ['yaoyao', 'xiaoxiao', 'huihui', 'ting-ting', 'tingting', 'female', '女'],
  },
  {
    id: 'crisp-dispatch',
    label: '明快调度',
    tagline: '干练提速 · 清脆醒目 · 紧急快速响应',
    rate: 1.12,
    pitch: 1.12,
    volume: 1,
    voiceHints: ['xiaoyi', 'xiaochen', 'meijia', 'sin-ji', 'google 普通话', 'compact'],
  },
];

export function isValidVoicePresetId(value: string): value is VoicePresetId {
  return VOICE_PRESETS.some((p) => p.id === value);
}

export function getVoicePresetSpec(presetId: VoicePresetId): VoicePresetSpec {
  return VOICE_PRESETS.find((p) => p.id === presetId) ?? VOICE_PRESETS[0];
}

export interface SpeechVoiceDescriptor {
  voiceURI: string;
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

export interface RankedSpeechVoice extends SpeechVoiceDescriptor {
  isChinese: boolean;
  isRecommendedForPreset: boolean;
  displayLabel: string;
}

function isChineseVoiceLang(lang: string): boolean {
  const lower = lang.trim().toLowerCase();
  return (
    lower.startsWith('zh') ||
    lower.startsWith('cmn') ||
    lower.startsWith('yue') ||
    lower.startsWith('wuu')
  );
}

export function rankAndFilterSpeechVoices(
  voices: SpeechVoiceDescriptor[],
  presetId: VoicePresetId = DEFAULT_VOICE_PRESET_ID,
): RankedSpeechVoice[] {
  const preset = getVoicePresetSpec(presetId);
  const seen = new Set<string>();
  const uniqueVoices = voices.filter((v) => {
    const key = v.voiceURI || `${v.name}:${v.lang}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueVoices
    .map((v) => {
      const isChinese = isChineseVoiceLang(v.lang);
      const haystack = `${v.name} ${v.voiceURI} ${v.lang}`.toLowerCase();
      const isRecommendedForPreset = preset.voiceHints.some((hint) =>
        haystack.includes(hint.toLowerCase()),
      );
      let score = 0;
      if (v.lang.toLowerCase().startsWith('zh-cn')) score += 40;
      else if (isChinese) score += 25;
      if (isRecommendedForPreset) score += 20;
      if (v.localService) score += 5;
      if (v.default) score += 2;
      const prefix = isChinese ? '中文' : v.lang || '语音';
      const recTag = isRecommendedForPreset ? ' · 风格推荐' : '';
      return {
        ...v,
        isChinese,
        isRecommendedForPreset,
        displayLabel: `${v.name} (${prefix}${recTag})`,
        _score: score,
      };
    })
    .sort((a, b) => {
      if (b._score !== a._score) return b._score - a._score;
      return a.name.localeCompare(b.name, 'zh-CN');
    })
    .map(({ _score: _ignored, ...rest }) => rest);
}

export interface ResolvedSpeechSynthesisConfig {
  preset: VoicePresetSpec;
  matchedVoiceURI: string | null;
  matchedVoiceName: string;
  rate: number;
  pitch: number;
  volume: number;
  lang: string;
}

export function resolveSpeechSynthesisConfig(
  presetId: VoicePresetId,
  selectedVoiceURI: string,
  voices: SpeechVoiceDescriptor[],
): ResolvedSpeechSynthesisConfig {
  const preset = getVoicePresetSpec(presetId);
  const ranked = rankAndFilterSpeechVoices(voices, preset.id);
  const explicit =
    selectedVoiceURI && selectedVoiceURI !== 'auto'
      ? ranked.find((v) => v.voiceURI === selectedVoiceURI)
      : undefined;
  const chosen = explicit ?? ranked[0];

  return {
    preset,
    matchedVoiceURI: chosen ? chosen.voiceURI : null,
    matchedVoiceName: chosen ? chosen.name : '系统默认中文语音',
    rate: preset.rate,
    pitch: preset.pitch,
    volume: preset.volume,
    lang: chosen?.lang || 'zh-CN',
  };
}

export function buildVoiceAlertMessage(
  storeShortNames: string[],
  presetId: VoicePresetId,
): string {
  const names = storeShortNames.join('、') || '部分门店';
  switch (presetId) {
    case 'warm-manager':
      return `辛苦伙伴们留意一下，${names}目前灶头较忙，建议及时调配机动人手支援。`;
    case 'crisp-dispatch':
      return `何世榴紧急调度提醒：${names}当前已触发超负荷状态，请立即增援后厨。`;
    case 'steady-announcer':
    default:
      return `各位店长请注意，${names}当前订单负荷偏高，请有序增派后厨人手。`;
  }
}

export function buildVoicePreviewText(presetId: VoicePresetId): string {
  const preset = getVoicePresetSpec(presetId);
  return `${preset.label}音色试听：${buildVoiceAlertMessage(['温江拾六井'], presetId)}`;
}

export function getNextCollabStage(stage: CollabStage): CollabStage | null {
  const idx = COLLAB_STAGES.findIndex((item) => item.id === stage);
  if (idx === -1 || idx >= COLLAB_STAGES.length - 1) return null;
  return COLLAB_STAGES[idx + 1].id;
}

// ============================================================================
// Signage, Restock Record & Brand VI Helpers
// ============================================================================

export function buildRestockOrderRecord(
  plan: AiStockingPlanResult,
  createdAt: string,
  idOverride?: string,
): RestockOrderRecord {
  const items: RestockOrderItem[] = plan.storePlans.flatMap((sp) =>
    sp.dishes.map((d) => ({
      storeId: sp.storeId,
      storeShortName: sp.shortName,
      dishId: d.dishId,
      dishName: d.dishName,
      category: d.category,
      predictedPortions: d.predictedPortions,
      safetyBufferPortions: d.safetyBufferPortions,
      restockQty: d.recommendedRestockQty,
      unitPrice: d.unitPrice,
      estimatedCost: d.estimatedCost,
      priority: d.priority,
    })),
  );

  const stampCode = createdAt.replace(/[^0-9]/g, '').slice(-8) || '00000000';
  return {
    id: idOverride ?? `BH-${stampCode}-${String(items.length).padStart(2, '0')}`,
    scopeStoreId: plan.scopeStoreId,
    scopeLabel: plan.scopeLabel,
    peakTimeLabel: plan.peakTimeLabel,
    peakVolume: plan.peakVolume,
    horizonLabel: plan.horizonLabel,
    totalPredictedPortions: plan.totalPredictedPortions,
    totalRestockPortions: plan.totalRestockPortions,
    estimatedTotalCost: plan.estimatedTotalCost,
    storeCount: plan.storePlans.length,
    items,
    status: '已下发采购',
    createdAt,
  };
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

const WAIT_NUM_PATTERN = '(?:\\d+(?:\\.\\d+)?|[零一二两三四五六七八九十百半]+(?:个半|半)?)';
const WAIT_UNIT_PATTERN = '(?:个?小时|分钟|刻钟)';
const WAIT_RANGE_RE = new RegExp(
  `(${WAIT_NUM_PATTERN}\\s*(?:${WAIT_UNIT_PATTERN})?\\s*(?:-|–|—|~|～|到|至)\\s*${WAIT_NUM_PATTERN}\\s*${WAIT_UNIT_PATTERN})`,
);
const WAIT_SINGLE_RE = new RegExp(`(${WAIT_NUM_PATTERN}\\s*${WAIT_UNIT_PATTERN}|半个?小时)`);

function extractWaitDurationPhrase(clean: string): string | null {
  const rangeMatch = clean.match(WAIT_RANGE_RE);
  if (rangeMatch?.[1]) {
    return rangeMatch[1].trim();
  }
  const singleMatch = clean.match(WAIT_SINGLE_RE);
  if (singleMatch?.[1]) {
    return singleMatch[1].trim();
  }
  return null;
}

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

  const matchedDish =
    storeDishes.find((d) => clean.includes(d.name)) ??
    storeDishes.find((d) => {
      const shortKey = d.name.length >= 3 ? d.name.slice(-2) : d.name;
      return clean.includes(shortKey);
    });

  const waitDuration = extractWaitDurationPhrase(clean);
  const hasWaitHint =
    Boolean(waitDuration) || /等|分钟|小时|刻钟|现炒|现划|现烹|稍候|慢炖/.test(clean);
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
    clauses.length >= 2 ? `${clauses[0]}，${clauses[1]}` : clean.slice(0, 32);

  let lifeNote = `地道盐帮手艺不凑合，${store.welcome}。`;
  if (waitDuration) {
    const formattedWait = /^\d/.test(waitDuration) ? ` ${waitDuration}` : waitDuration;
    lifeNote = `每一份均为明火现炒/现烹，出锅预计需等待${formattedWait}，热气上桌最地道。`;
  } else if (hasWaitHint) {
    lifeNote = '每一份均为明火现炒/现烹，出锅请稍候片刻，热气上桌最地道。';
  } else if (hasBanquet) {
    lifeNote = '今日包厢聚宴较满，散台与现炒按先后顺序出菜，感谢街坊邻里体谅。';
  }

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

/**
 * WCAG AA 对比度门禁：品牌种子色对宣纸底（#F7F3EB）与主底（#FFFDF8）的对比度
 * 须双双 ≥ 4.5:1 才可保存为品牌主题。不达标时返回清晰中文原因（含具体数值与 4.5:1 AA 门槛），
 * 供服务端 PUT /api/v1/theme-spec 以 400 拦截，避免亮黄等低对比色污染全站可读性。
 */
export function validateBrandThemeWcag(
  spec: BrandThemeSpec,
): { ok: boolean; reason?: string } {
  const onSurface = spec.contrastOnSurface;
  const onPrimary = spec.contrastOnPrimary;
  const failures: string[] = [];
  if (!Number.isFinite(onSurface) || onSurface < 4.5) {
    failures.push(
      `种子色 ${spec.seedColor} 对宣纸底对比度 contrastOnSurface=${Number.isFinite(onSurface) ? onSurface.toFixed(2) : String(onSurface)}:1`,
    );
  }
  if (!Number.isFinite(onPrimary) || onPrimary < 4.5) {
    failures.push(
      `种子色 ${spec.seedColor} 对主底对比度 contrastOnPrimary=${Number.isFinite(onPrimary) ? onPrimary.toFixed(2) : String(onPrimary)}:1`,
    );
  }
  if (failures.length > 0) {
    return {
      ok: false,
      reason: `品牌主题对比度未达 WCAG AA 门槛（4.5:1）：${failures.join('；')}，均须 ≥ 4.5:1（建议改用封底酱褐 #432B27 或盐商古铜 #7A5E2E 等已核准安全色）。`,
    };
  }
  return { ok: true };
}

// ============================================================================
// Snapshot Delta Patch Application (with O(N) Eviction Support)
// ============================================================================

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  let replaced = false;
  const next = list.map((existing) => {
    if (existing.id === item.id) {
      replaced = true;
      return item;
    }
    return existing;
  });
  return replaced ? next : [item, ...next];
}

export function applySnapshotDeltaPatch(
  prev: AdminSnapshot,
  patch: SnapshotDeltaPatch,
  revision?: number,
  serverNow?: string,
): AdminSnapshot {
  let next: AdminSnapshot = prev;
  const ensureCopy = () => {
    if (next === prev) {
      next = { ...prev };
    }
  };

  if (patch.storeUpsert) {
    ensureCopy();
    next.stores = upsertById(next.stores, patch.storeUpsert);
  }
  if (patch.staffDispatches) {
    ensureCopy();
    next.staffDispatches = patch.staffDispatches;
  }
  if (patch.restockOrders) {
    ensureCopy();
    next.restockOrders = patch.restockOrders;
  }
  if (patch.dishUpsert) {
    ensureCopy();
    next.dishes = upsertById(next.dishes, patch.dishUpsert);
  }
  // Single traversal: dishesUpsert replacements + dishDeleteId in one pass over the list
  if ((patch.dishesUpsert && patch.dishesUpsert.length > 0) || patch.dishDeleteId) {
    ensureCopy();
    const dishMap =
      patch.dishesUpsert && patch.dishesUpsert.length > 0
        ? new Map(patch.dishesUpsert.map((d) => [d.id, d]))
        : null;
    const matchedDishIds = dishMap ? new Set<string>() : null;
    const nextDishes: AdminDish[] = [];
    for (let i = 0; i < next.dishes.length; i++) {
      const d = next.dishes[i];
      if (patch.dishDeleteId && d.id === patch.dishDeleteId) continue;
      const replacement = dishMap?.get(d.id);
      if (replacement) {
        matchedDishIds?.add(d.id);
        nextDishes.push(replacement);
      } else {
        nextDishes.push(d);
      }
    }
    if (dishMap && matchedDishIds) {
      const addedDishes = patch.dishesUpsert!.filter(
        (d) => !matchedDishIds.has(d.id) && d.id !== patch.dishDeleteId,
      );
      next.dishes = addedDishes.length > 0 ? [...addedDishes, ...nextDishes] : nextDishes;
    } else {
      next.dishes = nextDishes;
    }
  }
  if (patch.orderUpsert) {
    ensureCopy();
    next.orders = upsertById(next.orders, patch.orderUpsert);
  }
  // Single traversal: ordersUpsert replacements + evictedOrderIds removal in one pass
  if (
    (patch.ordersUpsert && patch.ordersUpsert.length > 0) ||
    (patch.evictedOrderIds && patch.evictedOrderIds.length > 0)
  ) {
    const orderMap =
      patch.ordersUpsert && patch.ordersUpsert.length > 0
        ? new Map(patch.ordersUpsert.map((o) => [o.id, o]))
        : null;
    const evictedSet =
      patch.evictedOrderIds && patch.evictedOrderIds.length > 0
        ? new Set(patch.evictedOrderIds)
        : null;
    const matchedOrderIds = orderMap ? new Set<string>() : null;
    const nextOrders: AdminOrder[] = [];
    for (let i = 0; i < next.orders.length; i++) {
      const o = next.orders[i];
      if (evictedSet?.has(o.id)) continue;
      const replacement = orderMap?.get(o.id);
      if (replacement) {
        matchedOrderIds?.add(o.id);
        nextOrders.push(replacement);
      } else {
        nextOrders.push(o);
      }
    }
    if (nextOrders.length !== next.orders.length || orderMap || evictedSet) {
      ensureCopy();
      if (orderMap && matchedOrderIds) {
        const addedOrders = patch.ordersUpsert!.filter(
          (o) => !matchedOrderIds.has(o.id) && !evictedSet?.has(o.id),
        );
        next.orders = addedOrders.length > 0 ? [...addedOrders, ...nextOrders] : nextOrders;
      } else {
        next.orders = nextOrders;
      }
    }
  }
  if (patch.memberUpsert) {
    ensureCopy();
    next.members = upsertById(next.members, patch.memberUpsert);
  }
  if (patch.signageUpsert) {
    ensureCopy();
    next.signageBoards = upsertById(next.signageBoards, patch.signageUpsert);
  }
  if (patch.collabTaskUpsert) {
    ensureCopy();
    next.collabTasks = upsertById(next.collabTasks, patch.collabTaskUpsert);
  }
  if (patch.themeSpec) {
    ensureCopy();
    next.themeSpec = patch.themeSpec;
  }
  if (typeof revision === 'number') {
    ensureCopy();
    next.revision = revision;
  }
  if (serverNow) {
    ensureCopy();
    next.serverNow = serverNow;
  }

  return next;
}

// ============================================================================
// Unified Single-Engine Store-Partitioned Incremental Analytics
// Exact Integer Cents + Integer wipUnitsX100 + O(1) Eviction + All 10+ Views
// ============================================================================

export interface StoreOrderRollup {
  orderCount: number; // non-cancelled orders
  pendingAcceptCount: number; // 待接单
  cookingCount: number; // 炒制中
  waitPickupCount: number; // 待取餐
  finishedCount: number; // 已完成
  cancelledCount: number; // 已取消
  dineInCount: number; // all statuses with diningType === '堂食'
  pickupCount: number; // all statuses with diningType === '自提'
  dineInByStatus: Record<OrderStatus, number>;
  pickupByStatus: Record<OrderStatus, number>;
  activeCount: number; // 待接单 + 炒制中
  completedCount: number; // 待取餐 + 已完成
  portionCount: number;
  activePortionCount: number;
  pendingDishQty: number;
  cookingDishQty: number;
  readyDishQty: number;
  wipUnitsX100: number; // exact scaled integer (100 = 1.00 unit)
  revenueCents: number; // exact integer cents
  hasObservedHour: boolean;
  maxObservedHour: number;
  buckets8Portions: number[];
  buckets8Orders: number[];
  buckets8RevenueCents: number[];
  hours12Portions: number[];
  hours12Orders: number[];
  hours24OrderCount: number[];
  hours24ActiveCount: number[];
  hours24RawPortions: number[];
  hours24BasePrepMins: number[];
  dishQtyByKey: Map<string, number>;
  dishQtyByName: Map<string, number>;
  dishQtyByHourAndName: Map<number, Map<string, number>>;
}

export interface MemberCatalogSummary {
  count: number;
  totalBalanceCents: number;
  totalPrincipalCents: number;
  totalBonusCents: number;
  totalPoints: number;
  activeSaltPassCount: number;
  highTierCount: number;
  unusedCouponCount: number;
}

interface ProjectionCacheEntry {
  epoch: number;
  refA?: unknown;
  refB?: unknown;
  value: unknown;
}

export interface IncrementalAnalyticsState {
  analyticsEpoch: number;
  trafficEpoch: number;
  todayOrdersById: Map<string, AdminOrder>;
  activeCookingById: Map<string, AdminOrder>;
  activeOrdersByStore: Map<StoreId, Map<string, AdminOrder>>;
  orderBasePrepMinutesById: Map<string, number>;
  todayRollupByStore: Map<StoreId, StoreOrderRollup>;
  yesterdayRollupByStore: Map<StoreId, StoreOrderRollup>;
  dishById: Map<string, AdminDish>;
  dishByStoreAndName: Map<string, AdminDish>;
  dishTotalByStore: Map<StoreId, number>;
  dishSoldOutByStore: Map<StoreId, number>;
  dishSalesById: Map<string, number[]>;
  dishCrossStoreTotalByName: Map<string, number>;
  memberById: Map<string, MemberRecord>;
  memberSummaryByStore: Map<StoreId, MemberCatalogSummary>;
  projectionCache: Map<string, ProjectionCacheEntry>;
}

const MAX_PROJECTION_CACHE_ENTRIES = 64;

function getOrComputeStateProjection<T>(
  state: IncrementalAnalyticsState,
  key: string,
  epoch: number,
  refA: unknown,
  refB: unknown,
  compute: () => T,
): T {
  const hit = state.projectionCache.get(key);
  if (hit && hit.epoch === epoch && hit.refA === refA && hit.refB === refB) {
    // LRU refresh: re-insert so frequently-hit projections survive eviction
    state.projectionCache.delete(key);
    state.projectionCache.set(key, hit);
    return hit.value as T;
  }
  const value = compute();
  if (state.projectionCache.has(key)) {
    state.projectionCache.delete(key);
  } else if (state.projectionCache.size >= MAX_PROJECTION_CACHE_ENTRIES) {
    // Evict only the least-recently-used entry instead of flushing the whole cache
    const oldestKey = state.projectionCache.keys().next().value;
    if (oldestKey !== undefined) {
      state.projectionCache.delete(oldestKey);
    }
  }
  state.projectionCache.set(key, { epoch, refA, refB, value });
  return value;
}

function createEmptyStoreOrderRollup(): StoreOrderRollup {
  return {
    orderCount: 0,
    pendingAcceptCount: 0,
    cookingCount: 0,
    waitPickupCount: 0,
    finishedCount: 0,
    cancelledCount: 0,
    dineInCount: 0,
    pickupCount: 0,
    dineInByStatus: { 待接单: 0, 炒制中: 0, 待取餐: 0, 已完成: 0, 已取消: 0 },
    pickupByStatus: { 待接单: 0, 炒制中: 0, 待取餐: 0, 已完成: 0, 已取消: 0 },
    activeCount: 0,
    completedCount: 0,
    portionCount: 0,
    activePortionCount: 0,
    pendingDishQty: 0,
    cookingDishQty: 0,
    readyDishQty: 0,
    wipUnitsX100: 0,
    revenueCents: 0,
    hasObservedHour: false,
    maxObservedHour: 18,
    buckets8Portions: [0, 0, 0, 0, 0, 0, 0, 0],
    buckets8Orders: [0, 0, 0, 0, 0, 0, 0, 0],
    buckets8RevenueCents: [0, 0, 0, 0, 0, 0, 0, 0],
    hours12Portions: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hours12Orders: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hours24OrderCount: new Array<number>(24).fill(0),
    hours24ActiveCount: new Array<number>(24).fill(0),
    hours24RawPortions: new Array<number>(24).fill(0),
    hours24BasePrepMins: new Array<number>(24).fill(0),
    dishQtyByKey: new Map(),
    dishQtyByName: new Map(),
    dishQtyByHourAndName: new Map(),
  };
}

function adjustMapCounter(map: Map<string, number>, key: string, delta: number): void {
  const next = (map.get(key) ?? 0) + delta;
  if (next <= 0) {
    map.delete(key);
  } else {
    map.set(key, next);
  }
}

function adjustDiningTypeCounters(
  rollup: StoreOrderRollup,
  o: AdminOrder,
  sign: 1 | -1,
): void {
  const st = o.status;
  if (o.diningType === '自提') {
    rollup.pickupCount += sign;
    rollup.pickupByStatus[st] = (rollup.pickupByStatus[st] ?? 0) + sign;
  } else {
    rollup.dineInCount += sign;
    rollup.dineInByStatus[st] = (rollup.dineInByStatus[st] ?? 0) + sign;
  }
}

function accumulateOrderWipOnlyIntoRollup(
  rollup: StoreOrderRollup,
  o: AdminOrder,
  meta: ParsedOrderMeta,
  sign: 1 | -1,
): void {
  if (meta.isCancelled) return;
  const st = o.status;
  if (st === '待接单') {
    rollup.pendingAcceptCount += sign;
    rollup.pendingDishQty += sign * meta.rawPortionSum;
    rollup.activeCount += sign;
    rollup.activePortionCount += sign * meta.rawPortionSum;
    rollup.wipUnitsX100 += sign * computeOrderWipUnitsX100(st, meta.rawPortionSum);
    rollup.hours24ActiveCount[meta.hour] += sign;
    rollup.hours24BasePrepMins[meta.hour] += sign * 3;
  } else if (st === '炒制中') {
    rollup.cookingCount += sign;
    rollup.cookingDishQty += sign * meta.rawPortionSum;
    rollup.activeCount += sign;
    rollup.activePortionCount += sign * meta.rawPortionSum;
    rollup.wipUnitsX100 += sign * computeOrderWipUnitsX100(st, meta.rawPortionSum);
    rollup.hours24ActiveCount[meta.hour] += sign;
  } else if (st === '待取餐') {
    rollup.waitPickupCount += sign;
    rollup.readyDishQty += sign * meta.rawPortionSum;
    rollup.completedCount += sign;
  } else if (st === '已完成') {
    rollup.finishedCount += sign;
    rollup.completedCount += sign;
  }
}

function accumulateNonCancelledOrderIntoRollup(
  rollup: StoreOrderRollup,
  o: AdminOrder,
  meta: ParsedOrderMeta,
  basePrepMinutes: number,
  sign: 1 | -1,
): void {
  rollup.orderCount += sign;
  rollup.portionCount += sign * meta.rawPortionSum;
  rollup.revenueCents += sign * meta.totalCents;

  rollup.hours24OrderCount[meta.hour] += sign;
  rollup.hours24RawPortions[meta.hour] += sign * meta.rawPortionSum;
  rollup.hours24BasePrepMins[meta.hour] += sign * basePrepMinutes;

  accumulateOrderWipOnlyIntoRollup(rollup, o, meta, sign);

  rollup.buckets8Portions[meta.bucketIdx8] += sign * meta.clampedPortionSum;
  rollup.buckets8Orders[meta.bucketIdx8] += sign;
  rollup.buckets8RevenueCents[meta.bucketIdx8] += sign * meta.totalCents;

  rollup.hours12Portions[meta.clampedHourIdx12] += sign * meta.clampedPortionSum;
  rollup.hours12Orders[meta.clampedHourIdx12] += sign;

  const items = o.items;
  let hourMap = rollup.dishQtyByHourAndName.get(meta.hour);
  if (!hourMap && sign === 1 && items.length > 0) {
    hourMap = new Map<string, number>();
    rollup.dishQtyByHourAndName.set(meta.hour, hourMap);
  }

  for (let j = 0; j < items.length; j++) {
    const item = items[j];
    const qty = (item.qty > 1 ? item.qty : 1) * sign;
    if (item.dishId) {
      adjustMapCounter(rollup.dishQtyByKey, item.dishId, qty);
    }
    adjustMapCounter(rollup.dishQtyByKey, item.name, qty);
    adjustMapCounter(rollup.dishQtyByName, item.name, qty);
    if (hourMap) {
      adjustMapCounter(hourMap, item.name, qty);
    }
  }
  if (hourMap && hourMap.size === 0) {
    rollup.dishQtyByHourAndName.delete(meta.hour);
  }

  if (sign === 1) {
    const h = meta.clampedHourIdx12 + 11;
    if (!rollup.hasObservedHour || h > rollup.maxObservedHour) {
      rollup.maxObservedHour = h;
      rollup.hasObservedHour = true;
    }
  } else {
    let foundHour = false;
    let maxH = 18;
    for (let idx = 11; idx >= 0; idx--) {
      if (rollup.hours12Orders[idx] > 0) {
        maxH = 11 + idx;
        foundHour = true;
        break;
      }
    }
    rollup.hasObservedHour = foundHour;
    rollup.maxObservedHour = maxH;
  }
}

function resolveMatchedDishForIncremental(
  state: IncrementalAnalyticsState,
  storeId: StoreId,
  dishId: string | undefined,
  dishName: string,
): AdminDish | undefined {
  let matched = dishId ? state.dishById.get(dishId) : undefined;
  if (matched && matched.storeId !== storeId) {
    matched = undefined;
  }
  if (!matched) {
    matched = state.dishByStoreAndName.get(`${storeId}\0${dishName}`);
  }
  return matched;
}

function applyOrderDishSalesContribution(
  state: IncrementalAnalyticsState,
  order: AdminOrder,
  meta: ParsedOrderMeta,
  sign: 1 | -1,
): void {
  if (meta.isCancelled || state.dishById.size === 0) return;
  const items = order.items;
  for (let j = 0; j < items.length; j++) {
    const item = items[j];
    const qty = (item.qty > 1 ? item.qty : 1) * sign;
    const matched = resolveMatchedDishForIncremental(state, order.storeId, item.dishId, item.name);
    if (!matched) continue;
    let series = state.dishSalesById.get(matched.id);
    if (!series) {
      if (sign < 0) continue;
      series = [0, 0, 0, 0, 0, 0];
      state.dishSalesById.set(matched.id, series);
    }
    series[meta.slotIdx6] += qty;
    if (
      sign < 0 &&
      series[0] <= 0 &&
      series[1] <= 0 &&
      series[2] <= 0 &&
      series[3] <= 0 &&
      series[4] <= 0 &&
      series[5] <= 0
    ) {
      state.dishSalesById.delete(matched.id);
    }
    adjustMapCounter(state.dishCrossStoreTotalByName, matched.name, qty);
  }
}

function setOrderActiveIndices(state: IncrementalAnalyticsState, order: AdminOrder): void {
  if (order.status === '炒制中') {
    state.activeCookingById.set(order.id, order);
  } else {
    state.activeCookingById.delete(order.id);
  }

  if (order.status === '待接单' || order.status === '炒制中') {
    let storeActive = state.activeOrdersByStore.get(order.storeId);
    if (!storeActive) {
      storeActive = new Map();
      state.activeOrdersByStore.set(order.storeId, storeActive);
    }
    storeActive.set(order.id, order);
  } else {
    const storeActive = state.activeOrdersByStore.get(order.storeId);
    if (storeActive) {
      storeActive.delete(order.id);
    }
  }
}

function clearOrderActiveIndices(state: IncrementalAnalyticsState, order: AdminOrder): void {
  state.activeCookingById.delete(order.id);
  const storeActive = state.activeOrdersByStore.get(order.storeId);
  if (storeActive) {
    storeActive.delete(order.id);
  }
}

function addOrderToIncrementalState(
  state: IncrementalAnalyticsState,
  o: AdminOrder,
  keepTerminalInMap = true,
): void {
  const isActive = o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐';
  if (keepTerminalInMap || isActive) {
    state.todayOrdersById.set(o.id, o);
  }
  setOrderActiveIndices(state, o);

  let rollup = state.todayRollupByStore.get(o.storeId);
  if (!rollup) {
    rollup = createEmptyStoreOrderRollup();
    state.todayRollupByStore.set(o.storeId, rollup);
  }

  adjustDiningTypeCounters(rollup, o, 1);

  const meta = getParsedOrderMeta(o);
  if (meta.isCancelled) {
    rollup.cancelledCount += 1;
    state.orderBasePrepMinutesById.delete(o.id);
    return;
  }

  const basePrepMinutes = estimateOrderCriticalPathMinutesFromMaps(
    o,
    state.dishById,
    state.dishByStoreAndName,
  );
  if (keepTerminalInMap || isActive) {
    state.orderBasePrepMinutesById.set(o.id, basePrepMinutes);
  }
  accumulateNonCancelledOrderIntoRollup(rollup, o, meta, basePrepMinutes, 1);
  applyOrderDishSalesContribution(state, o, meta, 1);
}

function removeOrderFromIncrementalState(
  state: IncrementalAnalyticsState,
  orderId: string,
  prevOrderHint?: AdminOrder,
): boolean {
  const prevOrder = state.todayOrdersById.get(orderId) ?? prevOrderHint;
  if (!prevOrder) return false;

  state.todayOrdersById.delete(orderId);
  clearOrderActiveIndices(state, prevOrder);

  const prevMeta = getParsedOrderMeta(prevOrder);
  const prevRollup = state.todayRollupByStore.get(prevOrder.storeId);
  const prevBasePrep =
    state.orderBasePrepMinutesById.get(orderId) ??
    estimateOrderCriticalPathMinutesFromMaps(
      prevOrder,
      state.dishById,
      state.dishByStoreAndName,
    );
  state.orderBasePrepMinutesById.delete(orderId);

  if (prevRollup) {
    adjustDiningTypeCounters(prevRollup, prevOrder, -1);
    if (prevMeta.isCancelled) {
      prevRollup.cancelledCount = Math.max(0, prevRollup.cancelledCount - 1);
    } else {
      accumulateNonCancelledOrderIntoRollup(prevRollup, prevOrder, prevMeta, prevBasePrep, -1);
      applyOrderDishSalesContribution(state, prevOrder, prevMeta, -1);
    }
  }
  return true;
}

function countUnusedCoupons(member: MemberRecord): number {
  let count = 0;
  const coupons = member.coupons;
  for (let i = 0; i < coupons.length; i++) {
    if (!coupons[i].used) count += 1;
  }
  return count;
}

function createEmptyMemberCatalogSummary(): MemberCatalogSummary {
  return {
    count: 0,
    totalBalanceCents: 0,
    totalPrincipalCents: 0,
    totalBonusCents: 0,
    totalPoints: 0,
    activeSaltPassCount: 0,
    highTierCount: 0,
    unusedCouponCount: 0,
  };
}

function adjustMemberSummaryBucket(
  bucket: MemberCatalogSummary,
  m: MemberRecord,
  sign: 1 | -1,
): void {
  bucket.count = Math.max(0, bucket.count + sign);
  bucket.totalBalanceCents += sign * toCents(m.balance);
  bucket.totalPrincipalCents += sign * toCents(m.principalBalance);
  bucket.totalBonusCents += sign * toCents(m.bonusBalance);
  bucket.totalPoints += sign * (Number.isFinite(m.points) ? m.points : 0);
  if (m.activePlan !== null) {
    bucket.activeSaltPassCount = Math.max(0, bucket.activeSaltPassCount + sign);
  }
  if (computeMemberTier(m.growth).level >= 3) {
    bucket.highTierCount = Math.max(0, bucket.highTierCount + sign);
  }
  const unused = countUnusedCoupons(m);
  if (unused > 0) {
    bucket.unusedCouponCount = Math.max(0, bucket.unusedCouponCount + sign * unused);
  }
}

export function accumulateOrderIntoIncrementalState(
  state: IncrementalAnalyticsState,
  o: AdminOrder,
  keepTerminalInMap = false,
): void {
  addOrderToIncrementalState(state, o, keepTerminalInMap);
}

export function accumulateMemberIntoIncrementalState(
  state: IncrementalAnalyticsState,
  m: MemberRecord,
  keepInMap = false,
): void {
  if (keepInMap) {
    state.memberById.set(m.id, m);
  }
  let bucket = state.memberSummaryByStore.get(m.homeStoreId);
  if (!bucket) {
    bucket = createEmptyMemberCatalogSummary();
    state.memberSummaryByStore.set(m.homeStoreId, bucket);
  }
  adjustMemberSummaryBucket(bucket, m, 1);
}

export function createIncrementalAnalyticsState(
  snapshot: Pick<AdminSnapshot, 'orders'> &
    Partial<Pick<AdminSnapshot, 'stores' | 'dishes' | 'yesterdayOrders' | 'members'>>,
): IncrementalAnalyticsState {
  const state: IncrementalAnalyticsState = {
    analyticsEpoch: 0,
    trafficEpoch: 0,
    todayOrdersById: new Map(),
    activeCookingById: new Map(),
    activeOrdersByStore: new Map(),
    orderBasePrepMinutesById: new Map(),
    todayRollupByStore: new Map(),
    yesterdayRollupByStore: new Map(),
    dishById: new Map(),
    dishByStoreAndName: new Map(),
    dishTotalByStore: new Map(),
    dishSoldOutByStore: new Map(),
    dishSalesById: new Map(),
    dishCrossStoreTotalByName: new Map(),
    memberById: new Map(),
    memberSummaryByStore: new Map(),
    projectionCache: new Map(),
  };

  const dishes = snapshot.dishes ?? [];
  for (let i = 0; i < dishes.length; i++) {
    const d = dishes[i];
    if (!state.dishById.has(d.id)) state.dishById.set(d.id, d);
    const snKey = `${d.storeId}\0${d.name}`;
    if (!state.dishByStoreAndName.has(snKey)) state.dishByStoreAndName.set(snKey, d);
    state.dishTotalByStore.set(d.storeId, (state.dishTotalByStore.get(d.storeId) ?? 0) + 1);
    if (!d.available) {
      state.dishSoldOutByStore.set(d.storeId, (state.dishSoldOutByStore.get(d.storeId) ?? 0) + 1);
    }
  }

  const orders = snapshot.orders;
  for (let i = 0; i < orders.length; i++) {
    addOrderToIncrementalState(state, orders[i]);
  }

  const yOrders = snapshot.yesterdayOrders ?? [];
  for (let i = 0; i < yOrders.length; i++) {
    const o = yOrders[i];
    const meta = getParsedOrderMeta(o);
    if (!meta.isCancelled) {
      let rollup = state.yesterdayRollupByStore.get(o.storeId);
      if (!rollup) {
        rollup = createEmptyStoreOrderRollup();
        state.yesterdayRollupByStore.set(o.storeId, rollup);
      }
      accumulateNonCancelledOrderIntoRollup(rollup, o, meta, 0, 1);
    }
  }

  const members = snapshot.members ?? [];
  for (let i = 0; i < members.length; i++) {
    accumulateMemberIntoIncrementalState(state, members[i], true);
  }

  return state;
}

function upsertDishInIncrementalState(
  state: IncrementalAnalyticsState,
  nextDish: AdminDish,
): boolean {
  const prevDish = state.dishById.get(nextDish.id);
  let analyticsChanged = false;
  if (prevDish) {
    if (prevDish.storeId !== nextDish.storeId) {
      analyticsChanged = true;
      state.dishTotalByStore.set(
        prevDish.storeId,
        Math.max(0, (state.dishTotalByStore.get(prevDish.storeId) ?? 1) - 1),
      );
      state.dishTotalByStore.set(
        nextDish.storeId,
        (state.dishTotalByStore.get(nextDish.storeId) ?? 0) + 1,
      );
      if (!prevDish.available) {
        state.dishSoldOutByStore.set(
          prevDish.storeId,
          Math.max(0, (state.dishSoldOutByStore.get(prevDish.storeId) ?? 1) - 1),
        );
      }
      if (!nextDish.available) {
        state.dishSoldOutByStore.set(
          nextDish.storeId,
          (state.dishSoldOutByStore.get(nextDish.storeId) ?? 0) + 1,
        );
      }
    } else if (prevDish.available !== nextDish.available) {
      analyticsChanged = true;
      const delta = nextDish.available ? -1 : 1;
      state.dishSoldOutByStore.set(
        nextDish.storeId,
        Math.max(0, (state.dishSoldOutByStore.get(nextDish.storeId) ?? 0) + delta),
      );
    } else if (prevDish.price !== nextDish.price || prevDish.category !== nextDish.category) {
      analyticsChanged = true;
    }
    if (prevDish.storeId !== nextDish.storeId || prevDish.name !== nextDish.name) {
      analyticsChanged = true;
      state.dishByStoreAndName.delete(`${prevDish.storeId}\0${prevDish.name}`);
    }
  } else {
    analyticsChanged = true;
    state.dishTotalByStore.set(
      nextDish.storeId,
      (state.dishTotalByStore.get(nextDish.storeId) ?? 0) + 1,
    );
    if (!nextDish.available) {
      state.dishSoldOutByStore.set(
        nextDish.storeId,
        (state.dishSoldOutByStore.get(nextDish.storeId) ?? 0) + 1,
      );
    }
  }
  state.dishById.set(nextDish.id, nextDish);
  state.dishByStoreAndName.set(`${nextDish.storeId}\0${nextDish.name}`, nextDish);
  return analyticsChanged;
}

/**
 * Applies a SnapshotDeltaPatch in O(1) per affected entity (including O(1) evictedOrderIds).
 * - Short-circuits analyticsEpoch & trafficEpoch for non-analytical mutations (urgeCount, note).
 * - Preserves trafficEpoch across pure non-cancelled WIP status transitions.
 */
export interface IncrementalDeltaHints {
  prevOrderById?: Map<string, AdminOrder>;
  prevMember?: MemberRecord | null;
  keepTerminalOrdersInMap?: boolean;
  keepMembersInMap?: boolean;
}

export function applyDeltaToIncrementalAnalytics(
  state: IncrementalAnalyticsState,
  patch: SnapshotDeltaPatch,
  hints?: IncrementalDeltaHints,
): void {
  const keepTerminalInMap = hints?.keepTerminalOrdersInMap ?? true;
  const keepMembersInMap = hints?.keepMembersInMap ?? true;
  let analyticsChanged = false;
  let trafficChanged = false;

  if (patch.storeUpsert) {
    analyticsChanged = true;
    trafficChanged = true;
  }

  if (patch.dishUpsert) {
    if (upsertDishInIncrementalState(state, patch.dishUpsert)) {
      analyticsChanged = true;
      trafficChanged = true;
    }
  }
  if (patch.dishesUpsert && patch.dishesUpsert.length > 0) {
    for (let i = 0; i < patch.dishesUpsert.length; i++) {
      if (upsertDishInIncrementalState(state, patch.dishesUpsert[i])) {
        analyticsChanged = true;
        trafficChanged = true;
      }
    }
  }
  if (patch.dishDeleteId) {
    const prevDish = state.dishById.get(patch.dishDeleteId);
    if (prevDish) {
      analyticsChanged = true;
      trafficChanged = true;
      state.dishById.delete(patch.dishDeleteId);
      const snKey = `${prevDish.storeId}\0${prevDish.name}`;
      if (state.dishByStoreAndName.get(snKey)?.id === prevDish.id) {
        state.dishByStoreAndName.delete(snKey);
      }
      state.dishTotalByStore.set(
        prevDish.storeId,
        Math.max(0, (state.dishTotalByStore.get(prevDish.storeId) ?? 1) - 1),
      );
      if (!prevDish.available) {
        state.dishSoldOutByStore.set(
          prevDish.storeId,
          Math.max(0, (state.dishSoldOutByStore.get(prevDish.storeId) ?? 1) - 1),
        );
      }
      const prevSeries = state.dishSalesById.get(prevDish.id);
      if (prevSeries) {
        const soldTotal =
          prevSeries[0] +
          prevSeries[1] +
          prevSeries[2] +
          prevSeries[3] +
          prevSeries[4] +
          prevSeries[5];
        if (soldTotal > 0) {
          adjustMapCounter(state.dishCrossStoreTotalByName, prevDish.name, -soldTotal);
        }
        state.dishSalesById.delete(prevDish.id);
      }
    }
  }

  const upsertOrderInIncrementalState = (nextOrder: AdminOrder) => {
    const prevOrder =
      state.todayOrdersById.get(nextOrder.id) ?? hints?.prevOrderById?.get(nextOrder.id);
    const isNextActive =
      nextOrder.status === '待接单' || nextOrder.status === '炒制中' || nextOrder.status === '待取餐';
    if (prevOrder && hasSameOrderWipSignature(prevOrder, nextOrder)) {
      // Non-analytical metadata change (urgeCount, lastUrgedAt, note, acceptedAtIso)
      if (keepTerminalInMap || isNextActive) {
        state.todayOrdersById.set(nextOrder.id, nextOrder);
      } else {
        state.todayOrdersById.delete(nextOrder.id);
        state.orderBasePrepMinutesById.delete(nextOrder.id);
      }
      setOrderActiveIndices(state, nextOrder);
      return;
    }
    if (prevOrder && isPureNonCancelledWipTransition(prevOrder, nextOrder)) {
      // Pure WIP transition: update WIP & status counters only; traffic/sales remain invariant
      const rollup = state.todayRollupByStore.get(nextOrder.storeId);
      if (rollup) {
        const prevMeta = getParsedOrderMeta(prevOrder);
        const nextMeta = getParsedOrderMeta(nextOrder);
        adjustDiningTypeCounters(rollup, prevOrder, -1);
        adjustDiningTypeCounters(rollup, nextOrder, 1);
        accumulateOrderWipOnlyIntoRollup(rollup, prevOrder, prevMeta, -1);
        accumulateOrderWipOnlyIntoRollup(rollup, nextOrder, nextMeta, 1);
      }
      if (keepTerminalInMap || isNextActive) {
        state.todayOrdersById.set(nextOrder.id, nextOrder);
      } else {
        state.todayOrdersById.delete(nextOrder.id);
        state.orderBasePrepMinutesById.delete(nextOrder.id);
      }
      setOrderActiveIndices(state, nextOrder);
      analyticsChanged = true;
      return;
    }
    if (prevOrder) {
      removeOrderFromIncrementalState(state, prevOrder.id, prevOrder);
    }
    addOrderToIncrementalState(state, nextOrder, keepTerminalInMap);
    analyticsChanged = true;
    trafficChanged = true;
  };

  if (patch.orderUpsert) {
    upsertOrderInIncrementalState(patch.orderUpsert);
  }
  if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
    for (let i = 0; i < patch.ordersUpsert.length; i++) {
      upsertOrderInIncrementalState(patch.ordersUpsert[i]);
    }
  }
  if (patch.evictedOrderIds && patch.evictedOrderIds.length > 0) {
    for (let i = 0; i < patch.evictedOrderIds.length; i++) {
      const evId = patch.evictedOrderIds[i];
      if (removeOrderFromIncrementalState(state, evId, hints?.prevOrderById?.get(evId))) {
        analyticsChanged = true;
        trafficChanged = true;
      }
    }
  }

  if (patch.memberUpsert) {
    const nextMember = patch.memberUpsert;
    const prevMember =
      state.memberById.get(nextMember.id) ??
      (hints?.prevMember?.id === nextMember.id ? hints.prevMember : undefined);
    const nextCents = toCents(nextMember.balance);
    const prevCents = prevMember ? toCents(prevMember.balance) : 0;
    const nextPrincipalCents = toCents(nextMember.principalBalance);
    const prevPrincipalCents = prevMember ? toCents(prevMember.principalBalance) : 0;
    const nextBonusCents = toCents(nextMember.bonusBalance);
    const prevBonusCents = prevMember ? toCents(prevMember.bonusBalance) : 0;
    const nextUnused = countUnusedCoupons(nextMember);
    const prevUnused = prevMember ? countUnusedCoupons(prevMember) : 0;
    const nextHighTier = computeMemberTier(nextMember.growth).level >= 3;
    const prevHighTier = prevMember ? computeMemberTier(prevMember.growth).level >= 3 : false;
    if (
      prevMember &&
      prevMember.homeStoreId === nextMember.homeStoreId &&
      prevCents === nextCents &&
      prevPrincipalCents === nextPrincipalCents &&
      prevBonusCents === nextBonusCents &&
      prevMember.points === nextMember.points &&
      (prevMember.activePlan !== null) === (nextMember.activePlan !== null) &&
      prevHighTier === nextHighTier &&
      prevUnused === nextUnused
    ) {
      if (keepMembersInMap) {
        state.memberById.set(nextMember.id, nextMember);
      }
    } else {
      if (prevMember) {
        const prevBucket = state.memberSummaryByStore.get(prevMember.homeStoreId);
        if (prevBucket) {
          adjustMemberSummaryBucket(prevBucket, prevMember, -1);
        }
      }
      if (keepMembersInMap) {
        state.memberById.set(nextMember.id, nextMember);
      }
      let nextBucket = state.memberSummaryByStore.get(nextMember.homeStoreId);
      if (!nextBucket) {
        nextBucket = createEmptyMemberCatalogSummary();
        state.memberSummaryByStore.set(nextMember.homeStoreId, nextBucket);
      }
      adjustMemberSummaryBucket(nextBucket, nextMember, 1);
      analyticsChanged = true;
    }
  }

  if (analyticsChanged) {
    state.analyticsEpoch += 1;
  }
  if (trafficChanged) {
    state.trafficEpoch += 1;
  }
}

// ============================================================================
// Incremental Projections (All 12 Views + Unified Complete Bundle)
// ============================================================================

export function projectIncrementalOverviewMetrics(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all',
): OverviewMetrics {
  return getOrComputeStateProjection(
    state,
    `metrics:${storeFilter}`,
    state.analyticsEpoch,
    undefined,
    undefined,
    () => {
      let totalDishCount = 0;
      let soldOutDishCount = 0;
      if (storeFilter === 'all') {
        for (const c of state.dishTotalByStore.values()) totalDishCount += c;
        for (const s of state.dishSoldOutByStore.values()) soldOutDishCount += s;
      } else {
        totalDishCount = state.dishTotalByStore.get(storeFilter) ?? 0;
        soldOutDishCount = state.dishSoldOutByStore.get(storeFilter) ?? 0;
      }

      let validOrderCount = 0;
      let totalRevenueCents = 0;
      let pendingKitchenCount = 0;
      if (storeFilter === 'all') {
        for (const rollup of state.todayRollupByStore.values()) {
          validOrderCount += rollup.orderCount;
          totalRevenueCents += rollup.revenueCents;
          pendingKitchenCount += rollup.activeCount;
        }
      } else {
        const rollup = state.todayRollupByStore.get(storeFilter);
        if (rollup) {
          validOrderCount = rollup.orderCount;
          totalRevenueCents = rollup.revenueCents;
          pendingKitchenCount = rollup.activeCount;
        }
      }

      let memberCount = 0;
      let totalStoredBalanceCents = 0;
      let activeSaltPassCount = 0;
      if (storeFilter === 'all') {
        for (const b of state.memberSummaryByStore.values()) {
          memberCount += b.count;
          totalStoredBalanceCents += b.totalBalanceCents;
          activeSaltPassCount += b.activeSaltPassCount;
        }
      } else {
        const b = state.memberSummaryByStore.get(storeFilter);
        if (b) {
          memberCount = b.count;
          totalStoredBalanceCents = b.totalBalanceCents;
          activeSaltPassCount = b.activeSaltPassCount;
        }
      }

      const totalRevenue = fromCents(totalRevenueCents);
      return {
        totalRevenue,
        validOrderCount,
        pendingKitchenCount,
        avgOrderValue:
          validOrderCount > 0 ? Math.round((totalRevenue / validOrderCount) * 10) / 10 : 0,
        totalDishCount,
        soldOutDishCount,
        memberCount,
        totalStoredBalance: fromCents(totalStoredBalanceCents),
        activeSaltPassCount,
      };
    },
  );
}

export function projectIncrementalStoreHeatmap(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
): StoreHeatmapRow[] {
  const triggerThresholdPct = clampOverloadThresholdPct(overloadThresholdPct);
  return getOrComputeStateProjection(
    state,
    `heat:${triggerThresholdPct}`,
    state.analyticsEpoch,
    stores,
    undefined,
    () => {
      const busyThresholdPct = Math.min(60, Math.max(35, triggerThresholdPct - 15));
      return stores.map((store) => {
        const rollup = state.todayRollupByStore.get(store.id);
        const orderCount = rollup ? rollup.orderCount : 0;
        const activeCount = rollup ? rollup.activeCount : 0;
        const completedCount = rollup ? rollup.completedCount : 0;
        const portionCount = rollup ? rollup.portionCount : 0;
        const activePortionCount = rollup ? rollup.activePortionCount : 0;
        const wipUnitsX100 = rollup ? rollup.wipUnitsX100 : 0;

        const kitchenCapacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
        const rawLoadPct = Math.round(wipUnitsX100 / kitchenCapacity);
        const loadPct = Math.min(100, rawLoadPct);

        let busyLevel: StoreBusyLevel = 'idle';
        let busyLabel = '空闲';
        if (rawLoadPct >= triggerThresholdPct) {
          busyLevel = 'overload';
          busyLabel = '超负荷';
        } else if (rawLoadPct >= busyThresholdPct) {
          busyLevel = 'busy';
          busyLabel = '繁忙';
        } else if (rawLoadPct >= 25) {
          busyLevel = 'moderate';
          busyLabel = '适中';
        }

        return {
          storeId: store.id,
          shortName: store.shortName,
          name: store.name,
          orderCount,
          activeCount,
          completedCount,
          portionCount,
          activePortionCount,
          kitchenCapacity,
          rawLoadPct,
          loadPct,
          busyLevel,
          busyLabel,
        };
      });
    },
  );
}

export function projectIncrementalStoreSummaries(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
): StoreSummaryRow[] {
  return getOrComputeStateProjection(
    state,
    'summaries',
    state.analyticsEpoch,
    stores,
    undefined,
    () =>
      stores.map((store) => {
        const rollup = state.todayRollupByStore.get(store.id);
        return {
          store,
          dishCount: state.dishTotalByStore.get(store.id) ?? 0,
          soldOutCount: state.dishSoldOutByStore.get(store.id) ?? 0,
          activeOrders: rollup ? rollup.activeCount + rollup.waitPickupCount : 0,
          completedOrders: rollup ? rollup.finishedCount : 0,
          revenue: rollup ? fromCents(rollup.revenueCents) : 0,
        };
      }),
  );
}

export function projectIncrementalDishSalesTrends(
  state: IncrementalAnalyticsState,
  dishes: AdminDish[],
  storeFilter: StoreId | 'all' = 'all',
): Record<string, DishSalesTrend> {
  return getOrComputeStateProjection(
    state,
    `dishTrends:${storeFilter}`,
    state.trafficEpoch,
    dishes,
    undefined,
    () => {
      const result: Record<string, DishSalesTrend> = {};
      for (let i = 0; i < dishes.length; i++) {
        const dish = dishes[i];
        if (storeFilter !== 'all' && dish.storeId !== storeFilter) continue;
        const src = state.dishSalesById.get(dish.id);
        const hourlySeries = src
          ? [src[0], src[1], src[2], src[3], src[4], src[5]]
          : [0, 0, 0, 0, 0, 0];
        const earlyHalf = hourlySeries[0] + hourlySeries[1] + hourlySeries[2];
        const lateHalf = hourlySeries[3] + hourlySeries[4] + hourlySeries[5];
        const todayTotal = earlyHalf + lateHalf;
        const deltaPct =
          earlyHalf > 0
            ? Math.round(((lateHalf - earlyHalf) / earlyHalf) * 100)
            : lateHalf > 0
              ? 100
              : 0;
        result[dish.id] = {
          dishId: dish.id,
          todayTotal,
          crossStoreTotal:
            storeFilter === 'all'
              ? state.dishCrossStoreTotalByName.get(dish.name) ?? todayTotal
              : todayTotal,
          showCrossStore: storeFilter === 'all',
          hourlySeries,
          deltaPct,
        };
      }
      return result;
    },
  );
}

export function projectIncrementalOrderStatusDistribution(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all' = 'all',
): OrderStatusDistribution {
  return getOrComputeStateProjection(
    state,
    `dist:${storeFilter}`,
    state.analyticsEpoch,
    undefined,
    undefined,
    () => {
      let pendingAccept = 0;
      let cooking = 0;
      let readyForPickup = 0;
      let completed = 0;
      let cancelled = 0;
      let pendingDishQty = 0;
      let cookingDishQty = 0;
      let readyDishQty = 0;

      const accumulate = (rollup: StoreOrderRollup) => {
        pendingAccept += rollup.pendingAcceptCount;
        cooking += rollup.cookingCount;
        readyForPickup += rollup.waitPickupCount;
        completed += rollup.finishedCount;
        cancelled += rollup.cancelledCount;
        pendingDishQty += rollup.pendingDishQty;
        cookingDishQty += rollup.cookingDishQty;
        readyDishQty += rollup.readyDishQty;
      };

      if (storeFilter === 'all') {
        for (const rollup of state.todayRollupByStore.values()) {
          accumulate(rollup);
        }
      } else {
        const rollup = state.todayRollupByStore.get(storeFilter);
        if (rollup) accumulate(rollup);
      }

      const activeKitchenCount = pendingAccept + cooking + readyForPickup;
      return {
        totalCount: activeKitchenCount + completed + cancelled,
        activeKitchenCount,
        pendingAccept,
        cooking,
        readyForPickup,
        completed,
        cancelled,
        pendingDishQty,
        cookingDishQty,
        readyDishQty,
      };
    },
  );
}

/**
 * O(1) exact order count for any combination of (storeFilter, statusParam, diningType)
 * without running a SQLite SELECT COUNT(*) table/index scan.
 */
export function projectIncrementalOrdersCount(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all' = 'all',
  statusParam?: string,
  diningType?: '堂食' | '自提',
): number {
  let total = 0;
  const countFromRollup = (r: StoreOrderRollup): number => {
    if (diningType === '堂食' || diningType === '自提') {
      const byStatus = diningType === '自提' ? r.pickupByStatus : r.dineInByStatus;
      if (!statusParam || statusParam === 'all') {
        return diningType === '自提' ? r.pickupCount : r.dineInCount;
      }
      if (statusParam === 'active') {
        return (byStatus['待接单'] ?? 0) + (byStatus['炒制中'] ?? 0) + (byStatus['待取餐'] ?? 0);
      }
      return byStatus[statusParam as OrderStatus] ?? 0;
    }
    if (!statusParam || statusParam === 'all') {
      return r.pendingAcceptCount + r.cookingCount + r.waitPickupCount + r.finishedCount + r.cancelledCount;
    }
    if (statusParam === 'active') {
      return r.pendingAcceptCount + r.cookingCount + r.waitPickupCount;
    }
    switch (statusParam) {
      case '待接单': return r.pendingAcceptCount;
      case '炒制中': return r.cookingCount;
      case '待取餐': return r.waitPickupCount;
      case '已完成': return r.finishedCount;
      case '已取消': return r.cancelledCount;
      default: return r.pendingAcceptCount + r.cookingCount + r.waitPickupCount + r.finishedCount + r.cancelledCount;
    }
  };

  if (storeFilter === 'all') {
    for (const rollup of state.todayRollupByStore.values()) {
      total += countFromRollup(rollup);
    }
  } else {
    const rollup = state.todayRollupByStore.get(storeFilter);
    if (rollup) total = countFromRollup(rollup);
  }
  return total;
}

/**
 * O(1) fleet-wide or store-scoped member directory KPI summary for MembersView.
 */
export function projectIncrementalMemberSummary(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all' = 'all',
): MemberDirectorySummary {
  return getOrComputeStateProjection(
    state,
    `memberSummary:${storeFilter}`,
    state.analyticsEpoch,
    undefined,
    undefined,
    () => {
      let totalCount = 0;
      let totalBalanceCents = 0;
      let totalPrincipalCents = 0;
      let totalBonusCents = 0;
      let totalPoints = 0;
      let activePlanCount = 0;
      let highTierCount = 0;
      let unusedCouponCount = 0;

      const add = (b: MemberCatalogSummary) => {
        totalCount += b.count;
        totalBalanceCents += b.totalBalanceCents;
        totalPrincipalCents += b.totalPrincipalCents;
        totalBonusCents += b.totalBonusCents;
        totalPoints += b.totalPoints;
        activePlanCount += b.activeSaltPassCount;
        highTierCount += b.highTierCount;
        unusedCouponCount += b.unusedCouponCount;
      };

      if (storeFilter === 'all') {
        for (const b of state.memberSummaryByStore.values()) add(b);
      } else {
        const b = state.memberSummaryByStore.get(storeFilter);
        if (b) add(b);
      }

      const planRatePct = totalCount > 0 ? Math.round((activePlanCount / totalCount) * 100) : 0;
      const highTierPct = totalCount > 0 ? Math.round((highTierCount / totalCount) * 100) : 0;

      return {
        totalCount,
        totalBalance: fromCents(totalBalanceCents),
        totalPrincipal: fromCents(totalPrincipalCents),
        totalBonus: fromCents(totalBonusCents),
        totalPoints,
        activePlanCount,
        nonePlanCount: Math.max(0, totalCount - activePlanCount),
        highTierCount,
        unusedCouponCount,
        planRatePct,
        highTierPct,
      };
    },
  );
}

// ============================================================================
// Atomic SQLite Checkpoint Serialization / Hydration for O(1) Cold Boot
// ============================================================================

export const ANALYTICS_CHECKPOINT_VERSION = 1;

interface SerializedStoreOrderRollup {
  orderCount: number;
  pendingAcceptCount: number;
  cookingCount: number;
  waitPickupCount: number;
  finishedCount: number;
  cancelledCount: number;
  dineInCount: number;
  pickupCount: number;
  dineInByStatus: Record<OrderStatus, number>;
  pickupByStatus: Record<OrderStatus, number>;
  activeCount: number;
  completedCount: number;
  portionCount: number;
  activePortionCount: number;
  pendingDishQty: number;
  cookingDishQty: number;
  readyDishQty: number;
  wipUnitsX100: number;
  revenueCents: number;
  hasObservedHour: boolean;
  maxObservedHour: number;
  buckets8Portions: number[];
  buckets8Orders: number[];
  buckets8RevenueCents: number[];
  hours12Portions: number[];
  hours12Orders: number[];
  hours24OrderCount: number[];
  hours24ActiveCount: number[];
  hours24RawPortions: number[];
  hours24BasePrepMins: number[];
  dishQtyByKey: Array<[string, number]>;
  dishQtyByName: Array<[string, number]>;
  dishQtyByHourAndName: Array<[number, Array<[string, number]>]>;
}

export interface SerializedOrdersAnalyticsCheckpoint {
  v: number;
  revision: number;
  ordersCount: number;
  businessDay: string;
  todayRollupByStore: Array<[StoreId, SerializedStoreOrderRollup]>;
  dishSalesById: Array<[string, number[]]>;
  dishCrossStoreTotalByName: Array<[string, number]>;
}

export interface SerializedMembersAnalyticsCheckpoint {
  v: number;
  revision: number;
  membersCount: number;
  memberSummaryByStore: Array<[StoreId, MemberCatalogSummary]>;
}

function serializeStoreOrderRollup(r: StoreOrderRollup): SerializedStoreOrderRollup {
  const byHour: Array<[number, Array<[string, number]>]> = [];
  for (const [h, m] of r.dishQtyByHourAndName.entries()) {
    byHour.push([h, Array.from(m.entries())]);
  }
  return {
    orderCount: r.orderCount,
    pendingAcceptCount: r.pendingAcceptCount,
    cookingCount: r.cookingCount,
    waitPickupCount: r.waitPickupCount,
    finishedCount: r.finishedCount,
    cancelledCount: r.cancelledCount,
    dineInCount: r.dineInCount,
    pickupCount: r.pickupCount,
    dineInByStatus: { ...r.dineInByStatus },
    pickupByStatus: { ...r.pickupByStatus },
    activeCount: r.activeCount,
    completedCount: r.completedCount,
    portionCount: r.portionCount,
    activePortionCount: r.activePortionCount,
    pendingDishQty: r.pendingDishQty,
    cookingDishQty: r.cookingDishQty,
    readyDishQty: r.readyDishQty,
    wipUnitsX100: r.wipUnitsX100,
    revenueCents: r.revenueCents,
    hasObservedHour: r.hasObservedHour,
    maxObservedHour: r.maxObservedHour,
    buckets8Portions: r.buckets8Portions.slice(),
    buckets8Orders: r.buckets8Orders.slice(),
    buckets8RevenueCents: r.buckets8RevenueCents.slice(),
    hours12Portions: r.hours12Portions.slice(),
    hours12Orders: r.hours12Orders.slice(),
    hours24OrderCount: r.hours24OrderCount.slice(),
    hours24ActiveCount: r.hours24ActiveCount.slice(),
    hours24RawPortions: r.hours24RawPortions.slice(),
    hours24BasePrepMins: r.hours24BasePrepMins.slice(),
    dishQtyByKey: Array.from(r.dishQtyByKey.entries()),
    dishQtyByName: Array.from(r.dishQtyByName.entries()),
    dishQtyByHourAndName: byHour,
  };
}

function deserializeStoreOrderRollup(s: SerializedStoreOrderRollup): StoreOrderRollup {
  const byHour = new Map<number, Map<string, number>>();
  for (let i = 0; i < s.dishQtyByHourAndName.length; i++) {
    const [h, entries] = s.dishQtyByHourAndName[i];
    byHour.set(h, new Map(entries));
  }
  return {
    orderCount: s.orderCount,
    pendingAcceptCount: s.pendingAcceptCount,
    cookingCount: s.cookingCount,
    waitPickupCount: s.waitPickupCount,
    finishedCount: s.finishedCount,
    cancelledCount: s.cancelledCount,
    dineInCount: s.dineInCount,
    pickupCount: s.pickupCount,
    dineInByStatus: {
      待接单: s.dineInByStatus?.待接单 ?? 0,
      炒制中: s.dineInByStatus?.炒制中 ?? 0,
      待取餐: s.dineInByStatus?.待取餐 ?? 0,
      已完成: s.dineInByStatus?.已完成 ?? 0,
      已取消: s.dineInByStatus?.已取消 ?? 0,
    },
    pickupByStatus: {
      待接单: s.pickupByStatus?.待接单 ?? 0,
      炒制中: s.pickupByStatus?.炒制中 ?? 0,
      待取餐: s.pickupByStatus?.待取餐 ?? 0,
      已完成: s.pickupByStatus?.已完成 ?? 0,
      已取消: s.pickupByStatus?.已取消 ?? 0,
    },
    activeCount: s.activeCount,
    completedCount: s.completedCount,
    portionCount: s.portionCount,
    activePortionCount: s.activePortionCount,
    pendingDishQty: s.pendingDishQty,
    cookingDishQty: s.cookingDishQty,
    readyDishQty: s.readyDishQty,
    wipUnitsX100: s.wipUnitsX100,
    revenueCents: s.revenueCents,
    hasObservedHour: s.hasObservedHour,
    maxObservedHour: s.maxObservedHour,
    buckets8Portions: s.buckets8Portions.slice(),
    buckets8Orders: s.buckets8Orders.slice(),
    buckets8RevenueCents: s.buckets8RevenueCents.slice(),
    hours12Portions: s.hours12Portions.slice(),
    hours12Orders: s.hours12Orders.slice(),
    hours24OrderCount: s.hours24OrderCount.slice(),
    hours24ActiveCount: s.hours24ActiveCount.slice(),
    hours24RawPortions: s.hours24RawPortions.slice(),
    hours24BasePrepMins: s.hours24BasePrepMins.slice(),
    dishQtyByKey: new Map(s.dishQtyByKey),
    dishQtyByName: new Map(s.dishQtyByName),
    dishQtyByHourAndName: byHour,
  };
}

export function serializeOrdersAnalyticsCheckpoint(
  state: IncrementalAnalyticsState,
  revision: number,
  ordersCount: number,
  businessDay: string,
): SerializedOrdersAnalyticsCheckpoint {
  const todayRollupByStore: Array<[StoreId, SerializedStoreOrderRollup]> = [];
  for (const [sid, rollup] of state.todayRollupByStore.entries()) {
    todayRollupByStore.push([sid, serializeStoreOrderRollup(rollup)]);
  }
  return {
    v: ANALYTICS_CHECKPOINT_VERSION,
    revision,
    ordersCount,
    businessDay,
    todayRollupByStore,
    dishSalesById: Array.from(state.dishSalesById.entries()).map(([k, v]) => [k, v.slice()]),
    dishCrossStoreTotalByName: Array.from(state.dishCrossStoreTotalByName.entries()),
  };
}

export function serializeMembersAnalyticsCheckpoint(
  state: IncrementalAnalyticsState,
  revision: number,
  membersCount: number,
): SerializedMembersAnalyticsCheckpoint {
  return {
    v: ANALYTICS_CHECKPOINT_VERSION,
    revision,
    membersCount,
    memberSummaryByStore: Array.from(state.memberSummaryByStore.entries()).map(([k, v]) => [
      k,
      { ...v },
    ]),
  };
}

export function hydrateIncrementalAnalyticsFromCheckpoints(params: {
  dishes: AdminDish[];
  yesterdayOrders: AdminOrder[];
  loadedOrders: AdminOrder[];
  loadedMembers: MemberRecord[];
  ordersCheckpoint: SerializedOrdersAnalyticsCheckpoint;
  membersCheckpoint: SerializedMembersAnalyticsCheckpoint;
  keepTerminalOrdersInMap: boolean;
  keepMembersInMap: boolean;
}): IncrementalAnalyticsState {
  const state = createIncrementalAnalyticsState({
    dishes: params.dishes,
    orders: [],
    yesterdayOrders: params.yesterdayOrders,
    members: [],
  });

  for (let i = 0; i < params.ordersCheckpoint.todayRollupByStore.length; i++) {
    const [sid, ser] = params.ordersCheckpoint.todayRollupByStore[i];
    state.todayRollupByStore.set(sid, deserializeStoreOrderRollup(ser));
  }
  for (let i = 0; i < params.ordersCheckpoint.dishSalesById.length; i++) {
    const [did, series] = params.ordersCheckpoint.dishSalesById[i];
    state.dishSalesById.set(did, series.slice());
  }
  for (let i = 0; i < params.ordersCheckpoint.dishCrossStoreTotalByName.length; i++) {
    const [dname, qty] = params.ordersCheckpoint.dishCrossStoreTotalByName[i];
    state.dishCrossStoreTotalByName.set(dname, qty);
  }

  for (let i = 0; i < params.loadedOrders.length; i++) {
    const o = params.loadedOrders[i];
    const isActive = o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐';
    if (params.keepTerminalOrdersInMap || isActive) {
      state.todayOrdersById.set(o.id, o);
      if (o.status !== '已取消') {
        state.orderBasePrepMinutesById.set(
          o.id,
          estimateOrderCriticalPathMinutesFromMaps(o, state.dishById, state.dishByStoreAndName),
        );
      }
    }
    setOrderActiveIndices(state, o);
  }

  for (let i = 0; i < params.membersCheckpoint.memberSummaryByStore.length; i++) {
    const [sid, summary] = params.membersCheckpoint.memberSummaryByStore[i];
    state.memberSummaryByStore.set(sid, { ...summary });
  }
  if (params.keepMembersInMap) {
    for (let i = 0; i < params.loadedMembers.length; i++) {
      const m = params.loadedMembers[i];
      state.memberById.set(m.id, m);
    }
  }

  return state;
}

export function projectIncrementalThroughputTrend(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
): StoreThroughputTrendResult {
  return getOrComputeStateProjection(
    state,
    `trend:${storeFilter}:${metric}`,
    state.trafficEpoch,
    stores,
    undefined,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const ZERO_BUCKETS = [0, 0, 0, 0, 0, 0, 0, 0];

      const bucketsByStore = new Map<StoreId, number[]>();
      for (let i = 0; i < targetStores.length; i++) {
        const store = targetStores[i];
        const rollup = state.todayRollupByStore.get(store.id);
        bucketsByStore.set(
          store.id,
          rollup
            ? metric === 'orders'
              ? rollup.buckets8Orders
              : rollup.buckets8Portions
            : ZERO_BUCKETS,
        );
      }

      const points: Array<Record<string, string | number>> = THROUGHPUT_TIME_SLOTS.map(
        (slot, slotIdx) => {
          const point: Record<string, string | number> = { time: slot.label };
          let slotTotal = 0;
          for (let i = 0; i < targetStores.length; i++) {
            const store = targetStores[i];
            const val = bucketsByStore.get(store.id)?.[slotIdx] ?? 0;
            point[store.id] = val;
            slotTotal += val;
          }
          point.total = slotTotal;
          return point;
        },
      );

      const series: StoreThroughputSeriesMeta[] = targetStores.map((store) => {
        const arr = bucketsByStore.get(store.id) ?? ZERO_BUCKETS;
        let peakValue = 0;
        let peakIdx = 0;
        let totalValue = 0;
        for (let idx = 0; idx < arr.length; idx++) {
          const v = arr[idx];
          totalValue += v;
          if (v > peakValue) {
            peakValue = v;
            peakIdx = idx;
          }
        }
        return {
          storeId: store.id,
          shortName: store.shortName,
          color: STORE_CHART_COLORS[store.id] ?? '#B53226',
          totalValue,
          peakTime: THROUGHPUT_TIME_SLOTS[peakIdx]?.label ?? '18:00',
          peakValue,
        };
      });

      let peakTimeLabel = '18:00';
      let peakTimeValue = 0;
      let totalValue = 0;
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        const tVal = Number(pt.total ?? 0);
        totalValue += tVal;
        if (tVal > peakTimeValue) {
          peakTimeValue = tVal;
          peakTimeLabel = String(pt.time);
        }
      }

      return {
        metric,
        points,
        series,
        peakTimeLabel,
        peakTimeValue,
        totalValue,
      };
    },
  );
}

export function projectIncrementalThroughputComparison(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
): StoreThroughputComparisonResult {
  return getOrComputeStateProjection(
    state,
    `cmp:${storeFilter}:${metric}`,
    state.trafficEpoch,
    stores,
    undefined,
    () => {
      const scopeLabel =
        storeFilter === 'all'
          ? '全部门店'
          : stores.find((s) => s.id === storeFilter)?.shortName ?? '当前门店';

      const todayCounts = [0, 0, 0, 0, 0, 0, 0, 0];
      const todayRevCents = [0, 0, 0, 0, 0, 0, 0, 0];
      const yesterdayCounts = [0, 0, 0, 0, 0, 0, 0, 0];
      const yesterdayRevCents = [0, 0, 0, 0, 0, 0, 0, 0];

      const accumulateFromRollups = (
        rollups: Map<StoreId, StoreOrderRollup>,
        countsOut: number[],
        revCentsOut: number[],
      ) => {
        if (storeFilter === 'all') {
          for (const rollup of rollups.values()) {
            const counts = metric === 'orders' ? rollup.buckets8Orders : rollup.buckets8Portions;
            for (let b = 0; b < 8; b++) {
              countsOut[b] += counts[b];
              revCentsOut[b] += rollup.buckets8RevenueCents[b];
            }
          }
        } else {
          const rollup = rollups.get(storeFilter);
          if (rollup) {
            const counts = metric === 'orders' ? rollup.buckets8Orders : rollup.buckets8Portions;
            for (let b = 0; b < 8; b++) {
              countsOut[b] += counts[b];
              revCentsOut[b] += rollup.buckets8RevenueCents[b];
            }
          }
        }
      };

      accumulateFromRollups(state.todayRollupByStore, todayCounts, todayRevCents);
      accumulateFromRollups(state.yesterdayRollupByStore, yesterdayCounts, yesterdayRevCents);

      let todayTotal = 0;
      let yesterdayTotal = 0;
      let todayRevenueCents = 0;
      let yesterdayRevenueCents = 0;
      let todayPeakTime = '18:00';
      let todayPeakValue = 0;
      let yesterdayPeakTime = '18:00';
      let yesterdayPeakValue = 0;
      let maxSurgeSlot = '';
      let maxSurgeDelta = 0;

      const points: ThroughputComparisonPoint[] = THROUGHPUT_TIME_SLOTS.map((slot, idx) => {
        const tVal = todayCounts[idx];
        const yVal = yesterdayCounts[idx];
        const tCents = todayRevCents[idx];
        const yCents = yesterdayRevCents[idx];
        const delta = tVal - yVal;

        todayTotal += tVal;
        yesterdayTotal += yVal;
        todayRevenueCents += tCents;
        yesterdayRevenueCents += yCents;

        if (tVal > todayPeakValue) {
          todayPeakValue = tVal;
          todayPeakTime = slot.label;
        }
        if (yVal > yesterdayPeakValue) {
          yesterdayPeakValue = yVal;
          yesterdayPeakTime = slot.label;
        }
        if (delta > maxSurgeDelta) {
          maxSurgeDelta = delta;
          maxSurgeSlot = slot.label;
        }

        return {
          time: slot.label,
          today: tVal,
          yesterday: yVal,
          delta,
          todayRevenue: fromCents(tCents),
          yesterdayRevenue: fromCents(yCents),
        };
      });

      const todayRevenue = fromCents(todayRevenueCents);
      const yesterdayRevenue = fromCents(yesterdayRevenueCents);

      const trafficDeltaPct =
        yesterdayTotal > 0
          ? Math.round(((todayTotal - yesterdayTotal) / yesterdayTotal) * 100)
          : null;
      const revenueDeltaPct =
        yesterdayRevenueCents > 0
          ? Math.round(
              ((todayRevenueCents - yesterdayRevenueCents) / yesterdayRevenueCents) * 100,
            )
          : null;

      const unit = metric === 'portions' ? '份' : '单';
      let surgeSummary = `${scopeLabel}今日与昨日同期客流走势基本持平`;
      if (maxSurgeDelta > 0 && maxSurgeSlot) {
        surgeSummary = `${scopeLabel}在 ${maxSurgeSlot} 较昨日同期激增 +${maxSurgeDelta} ${unit}，需重点关注炉灶承压`;
      } else if (trafficDeltaPct !== null && trafficDeltaPct < -10) {
        surgeSummary = `${scopeLabel}今日累计较昨日同期回落 ${Math.abs(trafficDeltaPct)}%，可灵活调度备料班次`;
      }

      return {
        scopeStoreId: storeFilter,
        scopeLabel,
        metric,
        points,
        todayTotal,
        yesterdayTotal,
        trafficDeltaPct,
        todayRevenue,
        yesterdayRevenue,
        revenueDeltaPct,
        todayPeakTime,
        todayPeakValue,
        yesterdayPeakTime,
        yesterdayPeakValue,
        surgeSummary,
      };
    },
  );
}

export function projectIncrementalThroughputForecast(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
  anchorHourOverride?: number,
): StoreThroughputForecastResult {
  const anchorKey = typeof anchorHourOverride === 'number' ? String(anchorHourOverride) : 'auto';
  return getOrComputeStateProjection(
    state,
    `fc:${storeFilter}:${metric}:${anchorKey}`,
    state.trafficEpoch,
    stores,
    undefined,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const scopeLabel =
        storeFilter === 'all' ? '全部门店' : targetStores[0]?.shortName ?? '当前门店';

      const todayByHour: Record<number, number> = {};
      const yesterdayByHour: Record<number, number> = {};
      for (let i = 0; i < FORECAST_HOURS.length; i++) {
        const h = FORECAST_HOURS[i];
        todayByHour[h] = 0;
        yesterdayByHour[h] = 0;
      }

      let maxObservedHour = 18;
      let hasTodayHour = false;
      let yesterdayValidOrderCount = 0;

      if (storeFilter === 'all') {
        for (const rollup of state.todayRollupByStore.values()) {
          const src = metric === 'orders' ? rollup.hours12Orders : rollup.hours12Portions;
          for (let i = 0; i < 12; i++) {
            todayByHour[11 + i] += src[i];
          }
          if (
            rollup.hasObservedHour &&
            (!hasTodayHour || rollup.maxObservedHour > maxObservedHour)
          ) {
            maxObservedHour = rollup.maxObservedHour;
            hasTodayHour = true;
          }
        }
        for (const rollup of state.yesterdayRollupByStore.values()) {
          yesterdayValidOrderCount += rollup.orderCount;
          const src = metric === 'orders' ? rollup.hours12Orders : rollup.hours12Portions;
          for (let i = 0; i < 12; i++) {
            yesterdayByHour[11 + i] += src[i];
          }
        }
      } else {
        const tRollup = state.todayRollupByStore.get(storeFilter);
        if (tRollup) {
          const src = metric === 'orders' ? tRollup.hours12Orders : tRollup.hours12Portions;
          for (let i = 0; i < 12; i++) {
            todayByHour[11 + i] = src[i];
          }
          if (tRollup.hasObservedHour) {
            maxObservedHour = tRollup.maxObservedHour;
            hasTodayHour = true;
          }
        }
        const yRollup = state.yesterdayRollupByStore.get(storeFilter);
        if (yRollup) {
          yesterdayValidOrderCount = yRollup.orderCount;
          const src = metric === 'orders' ? yRollup.hours12Orders : yRollup.hours12Portions;
          for (let i = 0; i < 12; i++) {
            yesterdayByHour[11 + i] = src[i];
          }
        }
      }

      const rawAnchor =
        typeof anchorHourOverride === 'number'
          ? anchorHourOverride
          : hasTodayHour
            ? maxObservedHour
            : 18;
      const anchorHour = Math.max(12, Math.min(18, Math.round(rawAnchor)));

      let todayUpToAnchor = 0;
      let yesterdayUpToAnchor = 0;
      let histTotal = 0;
      let curveTotal = 0;
      for (let i = 0; i < FORECAST_HOURS.length; i++) {
        const h = FORECAST_HOURS[i];
        const yVal = yesterdayByHour[h] ?? 0;
        histTotal += yVal;
        curveTotal += DINING_SERVICE_CURVE[h] ?? 0;
        if (h <= anchorHour) {
          todayUpToAnchor += todayByHour[h] ?? 0;
          yesterdayUpToAnchor += yVal;
        }
      }

      const cumulativeRatio =
        yesterdayUpToAnchor > 0 ? todayUpToAnchor / yesterdayUpToAnchor : 1;
      const anchorSlotRatio =
        (yesterdayByHour[anchorHour] ?? 0) > 0
          ? (todayByHour[anchorHour] ?? 0) / yesterdayByHour[anchorHour]
          : cumulativeRatio;
      const blendedMomentum = Math.min(
        1.45,
        Math.max(0.75, cumulativeRatio * 0.55 + anchorSlotRatio * 0.45),
      );
      const momentumPct = Math.round((blendedMomentum - 1) * 100);

      let histResidualVol = 0.28;
      if (histTotal > 0 && curveTotal > 0) {
        let sqErrSum = 0;
        let activeValSum = 0;
        let activeHours = 0;
        for (let i = 0; i < FORECAST_HOURS.length; i++) {
          const h = FORECAST_HOURS[i];
          const actualHist = yesterdayByHour[h] ?? 0;
          const expectedHist = histTotal * ((DINING_SERVICE_CURVE[h] ?? 0) / curveTotal);
          if (actualHist > 0 || expectedHist >= 0.8) {
            const diff = actualHist - expectedHist;
            sqErrSum += diff * diff;
            activeValSum += Math.max(actualHist, expectedHist);
            activeHours += 1;
          }
        }
        const meanActive = activeHours > 0 ? activeValSum / activeHours : 1;
        const rmsResidual = activeHours > 0 ? Math.sqrt(sqErrSum / activeHours) : 0;
        histResidualVol = Math.min(0.85, rmsResidual / Math.max(1, meanActive));
      }

      let intradayDriftSum = 0;
      let intradaySlots = 0;
      for (let i = 0; i < FORECAST_HOURS.length; i++) {
        const h = FORECAST_HOURS[i];
        if (h > anchorHour) continue;
        const tVal = todayByHour[h] ?? 0;
        const yExpected = (yesterdayByHour[h] ?? 0) * blendedMomentum;
        if (tVal > 0 || yExpected > 0) {
          intradayDriftSum +=
            Math.abs(tVal - yExpected) / Math.max(1, Math.max(tVal, yExpected));
          intradaySlots += 1;
        }
      }
      const intradayVol = intradaySlots > 0 ? intradayDriftSum / intradaySlots : 0.22;

      const baseVolatility =
        yesterdayValidOrderCount === 0
          ? 0.34
          : Math.min(0.48, Math.max(0.12, 0.52 * histResidualVol + 0.28 * intradayVol + 0.06));
      const historicalVolatilityPct = Math.round(baseVolatility * 100);

      let scopedCapacitySum = 0;
      for (let i = 0; i < targetStores.length; i++) {
        const cap = targetStores[i].kitchenCapacity;
        scopedCapacitySum += cap > 0 ? cap : 8;
      }
      const scopedCapacity = Math.max(4, scopedCapacitySum);

      const anchorPriorScale =
        (todayByHour[anchorHour] ?? 0) > 0
          ? todayByHour[anchorHour]
          : (yesterdayByHour[anchorHour] ?? 0) > 0
            ? yesterdayByHour[anchorHour]
            : metric === 'orders'
              ? Math.max(1, Math.round(scopedCapacity * 0.25))
              : Math.max(2, Math.round(scopedCapacity * 0.55));
      const anchorWeight = DINING_SERVICE_CURVE[anchorHour] ?? 1.0;

      let forecast4hTotal = 0;
      let peakForecastValue = 0;
      let peakForecastTime = `${String(anchorHour + 1).padStart(2, '0')}:00`;
      const highUncertaintyTimes: string[] = [];

      const baselineScale =
        histTotal > 0
          ? histTotal
          : todayUpToAnchor > 0
            ? Math.round(todayUpToAnchor * 1.35)
            : metric === 'orders'
              ? Math.max(4, Math.round(scopedCapacity * 0.4))
              : Math.max(8, Math.round(scopedCapacity * 0.95));

      const computeLongCycleAtHour = (h: number) => {
        const yCurr = yesterdayByHour[h] ?? 0;
        const yPrev = yesterdayByHour[Math.max(11, h - 1)] ?? 0;
        const yNext = yesterdayByHour[Math.min(22, h + 1)] ?? 0;
        const ySmooth = 0.65 * yCurr + 0.2 * yPrev + 0.15 * yNext;
        const curveExpected =
          curveTotal > 0 ? baselineScale * ((DINING_SERVICE_CURVE[h] ?? 0) / curveTotal) : 0;
        const blendedBase =
          ySmooth > 0 ? 0.62 * ySmooth + 0.38 * curveExpected : 0.72 * curveExpected;

        const lastWeekBaseline = Math.max(
          0,
          Math.round(blendedBase * (LAST_WEEK_HOUR_MOD[h] ?? 1.0)),
        );
        const lastYearBaseline = Math.max(
          0,
          Math.round(
            (0.45 * ySmooth + 0.55 * curveExpected) * (LAST_YEAR_HOUR_MOD[h] ?? 0.85),
          ),
        );
        return { lastWeekBaseline, lastYearBaseline };
      };

      let lastWeekTotal = 0;
      let lastYearTotal = 0;
      const points: ThroughputForecastPoint[] = [];

      for (let i = 0; i < FORECAST_HOURS.length; i++) {
        const h = FORECAST_HOURS[i];
        if (h > anchorHour + 4) break;
        const time = `${String(h).padStart(2, '0')}:00`;
        const historical = yesterdayByHour[h] ?? 0;
        const { lastWeekBaseline, lastYearBaseline } = computeLongCycleAtHour(h);
        lastWeekTotal += lastWeekBaseline;
        lastYearTotal += lastYearBaseline;

        if (h < anchorHour) {
          points.push({
            hour: h,
            time,
            actual: todayByHour[h] ?? 0,
            forecast: null,
            historical,
            lastWeekBaseline,
            lastYearBaseline,
            isForecastWindow: false,
            confidenceLower: null,
            confidenceUpper: null,
            confidenceRange: null,
          });
          continue;
        }

        if (h === anchorHour) {
          const anchorVal = todayByHour[h] ?? 0;
          points.push({
            hour: h,
            time,
            actual: anchorVal,
            forecast: anchorVal,
            historical,
            lastWeekBaseline,
            lastYearBaseline,
            isForecastWindow: false,
            confidenceLower: anchorVal,
            confidenceUpper: anchorVal,
            confidenceRange: [anchorVal, anchorVal],
            volatilityPct: 0,
            uncertaintyLevel: 'low',
            uncertaintyLabel: '当前实测锚点',
          });
          continue;
        }

        const step = h - anchorHour;
        const yCurr = yesterdayByHour[h] ?? 0;
        const yPrev = yesterdayByHour[h - 1] ?? 0;
        const yNext = yesterdayByHour[Math.min(22, h + 1)] ?? 0;
        const yesterdaySmooth = 0.65 * yCurr + 0.25 * yPrev + 0.1 * yNext;
        const priorVal =
          ((DINING_SERVICE_CURVE[h] ?? 0.2) / Math.max(0.1, anchorWeight)) * anchorPriorScale;
        const baseExpected =
          yesterdaySmooth > 0 ? 0.6 * yesterdaySmooth + 0.4 * priorVal : 0.78 * priorVal;
        const horizonDamping = 1 - 0.05 * (step - 1);
        const predicted = Math.max(
          0,
          Math.round(baseExpected * blendedMomentum * horizonDamping),
        );

        const expectedCurveHist =
          histTotal > 0 && curveTotal > 0
            ? histTotal * ((DINING_SERVICE_CURVE[h] ?? 0) / curveTotal)
            : 0;
        const slotCurveResidual =
          histTotal > 0
            ? Math.abs(yCurr - expectedCurveHist) / Math.max(1, Math.max(yCurr, expectedCurveHist))
            : 0.35;
        const localNeighborJump =
          (Math.abs(yCurr - yPrev) + Math.abs(yCurr - yNext)) /
          (2 * Math.max(1, yesterdaySmooth, priorVal));
        const slotLocalVol = Math.min(0.55, slotCurveResidual * 0.55 + localNeighborJump * 0.35);
        const horizonGrowth = 1 + 0.15 * (step - 1);
        const slotVolatilityRatio = Math.min(
          0.62,
          Math.max(0.12, (baseVolatility * 0.68 + slotLocalVol * 0.42) * horizonGrowth),
        );
        const volatilityPct = Math.round(slotVolatilityRatio * 100);
        const localNeighborMax = Math.max(yCurr, yPrev, yNext);
        const halfWidth =
          predicted > 0
            ? Math.max(1, Math.round(predicted * slotVolatilityRatio))
            : localNeighborMax > 0
              ? 1
              : 0;
        const confidenceLower = Math.max(0, predicted - halfWidth);
        const confidenceUpper = predicted + halfWidth;

        let uncertaintyLevel: ForecastUncertaintyLevel = 'low';
        let uncertaintyLabel = '波动平稳';
        if (slotVolatilityRatio >= 0.35) {
          uncertaintyLevel = 'high';
          uncertaintyLabel = '不确定性较高';
          highUncertaintyTimes.push(time);
        } else if (slotVolatilityRatio >= 0.23) {
          uncertaintyLevel = 'medium';
          uncertaintyLabel = '波动适中';
        }

        forecast4hTotal += predicted;
        if (predicted >= peakForecastValue) {
          peakForecastValue = predicted;
          peakForecastTime = time;
        }

        points.push({
          hour: h,
          time,
          actual: null,
          forecast: predicted,
          historical,
          lastWeekBaseline,
          lastYearBaseline,
          isForecastWindow: true,
          confidenceLower,
          confidenceUpper,
          confidenceRange: [confidenceLower, confidenceUpper],
          volatilityPct,
          uncertaintyLevel,
          uncertaintyLabel,
        });
      }

      // Exact integer-scaled (x10) dish scoring across store rollups
      const dishScoreX10Map = new Map<string, number>();
      const addStoreRollupDishCounts = (
        rollup: StoreOrderRollup | undefined,
        weightX10: number,
      ) => {
        if (!rollup) return;
        const futureWeightX10 = (weightX10 * 3) / 2; // 15 for yesterday, 18 for today
        for (const [name, totalQty] of rollup.dishQtyByName.entries()) {
          if (totalQty <= 0) continue;
          let futureQty = 0;
          for (let h = anchorHour + 1; h <= anchorHour + 4; h++) {
            futureQty += rollup.dishQtyByHourAndName.get(h)?.get(name) ?? 0;
          }
          const normalQty = totalQty - futureQty;
          const contribX10 = normalQty * weightX10 + futureQty * futureWeightX10;
          dishScoreX10Map.set(name, (dishScoreX10Map.get(name) ?? 0) + contribX10);
        }
      };

      if (storeFilter === 'all') {
        for (const yRollup of state.yesterdayRollupByStore.values()) {
          addStoreRollupDishCounts(yRollup, 10);
        }
        for (const tRollup of state.todayRollupByStore.values()) {
          addStoreRollupDishCounts(tRollup, 12);
        }
      } else {
        addStoreRollupDishCounts(state.yesterdayRollupByStore.get(storeFilter), 10);
        addStoreRollupDishCounts(state.todayRollupByStore.get(storeFilter), 12);
      }

      const sortedDishes = Array.from(dishScoreX10Map.entries()).sort(
        (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
      );
      let totalDishWeightX10 = 0;
      for (let i = 0; i < sortedDishes.length; i++) {
        totalDishWeightX10 += sortedDishes[i][1];
      }
      const denomWeight = Math.max(1, totalDishWeightX10 / 10);
      const portionFactor = metric === 'orders' ? 2.4 : 1;
      const targetPrepPool = Math.max(3, Math.round(forecast4hTotal * portionFactor * 0.75));
      const prepTargets: PrepStockTarget[] = sortedDishes.slice(0, 3).map(([name, scoreX10]) => ({
        name,
        suggestedQty: Math.max(1, Math.round(((scoreX10 / 10) / denomWeight) * targetPrepPool)),
      }));

      const topDishList =
        prepTargets.length > 0
          ? prepTargets
              .slice(0, 2)
              .map((p) => p.name)
              .join('、')
          : '招牌热菜';

      const capacityHourScale = Math.max(
        1,
        metric === 'orders' ? scopedCapacity * 0.35 : scopedCapacity * 0.7,
      );
      const enrichedPoints: ThroughputForecastPoint[] = points.map((pt) => {
        if (pt.forecast === null) return pt;
        const val = pt.forecast;
        const peakShare = peakForecastValue > 0 ? val / peakForecastValue : 0;
        const capRatio = val / capacityHourScale;

        let prepPriority: ForecastPrepPriority = 'low';
        let prepPriorityLabel = 'P4 · 低峰余量收口';
        let prepActionHint = '按单现炒为主，控制备料余量避免晚市积压';

        if (capRatio >= 0.9 || (peakShare >= 0.85 && val >= (metric === 'orders' ? 3 : 5))) {
          prepPriority = 'urgent';
          prepPriorityLabel = 'P1 · 紧急优先备货';
          prepActionHint = `高峰临近，优先备齐「${topDishList}」半成品并预留机动帮厨`;
        } else if (
          capRatio >= 0.45 ||
          (peakShare >= 0.32 && val >= (metric === 'orders' ? 2 : 3))
        ) {
          prepPriority = 'high';
          prepPriorityLabel = 'P2 · 重点加备调配';
          prepActionHint = `提前 30 分钟分批切配「${topDishList}」，保障灶台连续出菜`;
        } else if (val >= 2) {
          prepPriority = 'normal';
          prepPriorityLabel = 'P3 · 常规稳态补货';
          prepActionHint = '按常规晚市翻台节奏补货调配即可';
        }

        return {
          ...pt,
          prepPriority,
          prepPriorityLabel,
          prepActionHint,
        };
      });

      const unit = metric === 'portions' ? '份' : '单';
      const anchorTimeLabel = `${String(anchorHour).padStart(2, '0')}:00`;
      const horizonLabel = `${String(anchorHour + 1).padStart(2, '0')}:00–${String(anchorHour + 4).padStart(2, '0')}:00`;
      const prepDishPhrase =
        prepTargets.length > 0
          ? `建议优先备齐 ${prepTargets.map((p) => `${p.name}(${p.suggestedQty}份)`).join('、')}`
          : '建议按常规晚市标准备齐主料';
      const prepSummary = `未来 4h（${horizonLabel}）预计新增 ${forecast4hTotal} ${unit}，${peakForecastTime} 为余峰（${peakForecastValue} ${unit}），${prepDishPhrase}`;

      const projectedFullDayTotal = todayUpToAnchor + forecast4hTotal;
      const vsLastWeekPct =
        lastWeekTotal > 0
          ? Math.round(((projectedFullDayTotal - lastWeekTotal) / lastWeekTotal) * 100)
          : 0;
      const vsLastYearPct =
        lastYearTotal > 0
          ? Math.round(((projectedFullDayTotal - lastYearTotal) / lastYearTotal) * 100)
          : 0;

      return {
        scopeStoreId: storeFilter,
        scopeLabel,
        metric,
        anchorHour,
        anchorTimeLabel,
        horizonLabel,
        points: enrichedPoints,
        forecast4hTotal,
        peakForecastTime,
        peakForecastValue,
        momentumPct,
        historicalVolatilityPct,
        highUncertaintyTimes,
        lastWeekTotal,
        lastYearTotal,
        vsLastWeekPct,
        vsLastYearPct,
        prepTargets,
        prepSummary,
      };
    },
  );
}

export function projectIncrementalAiStockingPlan(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  dishes: AdminDish[],
  storeFilter: StoreId | 'all' = 'all',
  anchorHourOverride?: number,
): AiStockingPlanResult {
  const anchorKey = typeof anchorHourOverride === 'number' ? String(anchorHourOverride) : 'auto';
  return getOrComputeStateProjection(
    state,
    `stock:${storeFilter}:${anchorKey}`,
    state.trafficEpoch,
    stores,
    dishes,
    () => {
      const overallForecast = projectIncrementalThroughputForecast(
        state,
        stores,
        storeFilter,
        'portions',
        anchorHourOverride,
      );
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);

      // Single-pass available dish grouping by store (preserves exact catalog order)
      const availByStore = new Map<StoreId, AdminDish[]>();
      for (let i = 0; i < dishes.length; i++) {
        const d = dishes[i];
        if (!d.available) continue;
        let list = availByStore.get(d.storeId);
        if (!list) {
          list = [];
          availByStore.set(d.storeId, list);
        }
        list.push(d);
      }

      const storePlans: AiStockingStorePlan[] = targetStores.map((store) => {
        const storeForecast =
          targetStores.length === 1 && storeFilter === store.id
            ? overallForecast
            : projectIncrementalThroughputForecast(
                state,
                stores,
                store.id,
                'portions',
                overallForecast.anchorHour,
              );

        const storeDishes = availByStore.get(store.id) ?? [];
        const signaturePool: AdminDish[] = [];
        const fallbackPool: AdminDish[] = [];
        const coldPool: AdminDish[] = [];
        for (let i = 0; i < storeDishes.length; i++) {
          const d = storeDishes[i];
          if (d.category === 'signature') signaturePool.push(d);
          else if (d.category === 'cold_dessert') coldPool.push(d);
          else fallbackPool.push(d);
        }
        const candidateDishes =
          signaturePool.length >= 3
            ? signaturePool
            : [...signaturePool, ...fallbackPool, ...coldPool];

        const todayQtyByKey = state.todayRollupByStore.get(store.id)?.dishQtyByKey;
        const yesterdayQtyByKey = state.yesterdayRollupByStore.get(store.id)?.dishQtyByKey;

        const rankedCandidates = candidateDishes
          .map((dish) => {
            const todayOrderQty = todayQtyByKey
              ? Math.max(todayQtyByKey.get(dish.id) ?? 0, todayQtyByKey.get(dish.name) ?? 0)
              : 0;
            const yesterdayOrderQty = yesterdayQtyByKey
              ? Math.max(
                  yesterdayQtyByKey.get(dish.id) ?? 0,
                  yesterdayQtyByKey.get(dish.name) ?? 0,
                )
              : 0;
            const orderAffinity = todayOrderQty * 1.35 + yesterdayOrderQty * 1.0;
            const signatureBoost = dish.category === 'signature' ? 2.4 : 1.0;
            const priceWeight = dish.price >= 80 ? 0.5 : 0.2;
            return {
              dish,
              todayOrderQty,
              yesterdayOrderQty,
              orderAffinity,
              signatureBoost,
              priceWeight,
              weight: signatureBoost + orderAffinity * 1.4 + priceWeight,
            };
          })
          .sort((a, b) => b.weight - a.weight || b.dish.price - a.dish.price)
          .slice(0, 3);

        const capacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
        const peakPressure = storeForecast.peakForecastValue / Math.max(1, capacity * 0.55);
        const peakPressurePct = Math.round(peakPressure * 100);

        let priority: RestockPriority = 'P3';
        let priorityLabel = 'P3 常规补备';
        let bufferRatio = 0.15;
        if (peakPressure >= 0.85 || storeForecast.peakForecastValue >= 4) {
          priority = 'P1';
          priorityLabel = 'P1 高峰急备';
          bufferRatio = 0.25;
        } else if (peakPressure >= 0.45 || storeForecast.forecast4hTotal >= 4) {
          priority = 'P2';
          priorityLabel = 'P2 重点备货';
          bufferRatio = 0.2;
        }

        const signatureShareFactor = 0.72;
        const signatureVolumeTarget = Math.max(
          rankedCandidates.length,
          Math.round(
            Math.max(storeForecast.forecast4hTotal, storeForecast.peakForecastValue * 2) *
              signatureShareFactor,
          ),
        );
        const totalWeight = rankedCandidates.reduce((s, c) => s + c.weight, 0);
        const roundedTotalWeight = Math.round(totalWeight * 10) / 10;
        const bufferRatioPct = Math.round(bufferRatio * 100);

        const dishEstimates: AiStockingDishEstimate[] = rankedCandidates.map(
          ({
            dish,
            todayOrderQty,
            yesterdayOrderQty,
            orderAffinity,
            signatureBoost,
            priceWeight,
            weight,
          }) => {
            const share =
              totalWeight > 0 ? weight / totalWeight : 1 / Math.max(1, rankedCandidates.length);
            const sharePct = Math.round(share * 100);
            const predictedPortions = Math.max(1, Math.round(signatureVolumeTarget * share));
            const safetyBufferPortions = Math.max(1, Math.ceil(predictedPortions * bufferRatio));
            const recommendedRestockQty = predictedPortions + safetyBufferPortions;
            const costRatePct = 38;
            const estimatedCost = Math.round(
              dish.price * (costRatePct / 100) * recommendedRestockQty,
            );
            const roundedAffinity = Math.round(orderAffinity * 10) / 10;
            const roundedWeight = Math.round(weight * 10) / 10;

            return {
              dishId: dish.id,
              dishName: dish.name,
              category: dish.category,
              tag: dish.tag,
              unitPrice: dish.price,
              predictedPortions,
              safetyBufferPortions,
              recommendedRestockQty,
              estimatedCost,
              sharePct,
              priority,
              calculation: {
                storeId: store.id,
                storeShortName: store.shortName,
                peakTimeLabel: storeForecast.peakForecastTime,
                peakVolume: storeForecast.peakForecastValue,
                forecast4hPortions: storeForecast.forecast4hTotal,
                kitchenCapacity: capacity,
                peakPressurePct,
                priorityLabel,
                signatureShareFactorPct: Math.round(signatureShareFactor * 100),
                signatureVolumeTarget,
                todayOrderQty,
                yesterdayOrderQty,
                orderAffinityScore: roundedAffinity,
                signatureBoost,
                priceWeight,
                dishWeight: roundedWeight,
                storeTotalWeight: roundedTotalWeight,
                sharePct,
                bufferRatioPct,
                costRatePct,
                formulaSummary: `目标池 ${signatureVolumeTarget} 份 × 占比 ${sharePct}% ≈ 预计消耗 ${predictedPortions} 份；+${bufferRatioPct}% 安全缓冲 (+${safetyBufferPortions} 份) → 建议补货 ${recommendedRestockQty} 份`,
              },
            };
          },
        );

        const totalPredictedPortions = dishEstimates.reduce((s, d) => s + d.predictedPortions, 0);
        const totalRestockPortions = dishEstimates.reduce((s, d) => s + d.recommendedRestockQty, 0);
        const estimatedCost = dishEstimates.reduce((s, d) => s + d.estimatedCost, 0);

        return {
          storeId: store.id,
          storeName: store.name,
          shortName: store.shortName,
          peakTimeLabel: storeForecast.peakForecastTime,
          peakVolume: storeForecast.peakForecastValue,
          forecast4hPortions: storeForecast.forecast4hTotal,
          kitchenCapacity: capacity,
          priority,
          priorityLabel,
          totalPredictedPortions,
          totalRestockPortions,
          estimatedCost,
          dishes: dishEstimates,
        };
      });

      const priorityRank: Record<RestockPriority, number> = { P1: 3, P2: 2, P3: 1 };
      storePlans.sort((a, b) => {
        const pDiff = priorityRank[b.priority] - priorityRank[a.priority];
        if (pDiff !== 0) return pDiff;
        if (b.peakVolume !== a.peakVolume) return b.peakVolume - a.peakVolume;
        return b.totalRestockPortions - a.totalRestockPortions;
      });

      return {
        scopeStoreId: storeFilter,
        scopeLabel: overallForecast.scopeLabel,
        horizonLabel: overallForecast.horizonLabel,
        peakTimeLabel: overallForecast.peakForecastTime,
        peakVolume: overallForecast.peakForecastValue,
        totalPredictedPortions: storePlans.reduce((s, p) => s + p.totalPredictedPortions, 0),
        totalRestockPortions: storePlans.reduce((s, p) => s + p.totalRestockPortions, 0),
        estimatedTotalCost: storePlans.reduce((s, p) => s + p.estimatedCost, 0),
        storePlans,
      };
    },
  );
}

export function projectIncrementalStoreEfficiencyInsights(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  storeFilter: StoreId | 'all' = 'all',
): StoreEfficiencySummary {
  return getOrComputeStateProjection(
    state,
    `eff:${storeFilter}`,
    state.analyticsEpoch,
    stores,
    undefined,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);

      // O(S * 24) exact integer computation from store rollups (zero full-order scan)
      const hourLoadX4 = new Array<number>(24).fill(0);
      if (storeFilter === 'all') {
        for (const rollup of state.todayRollupByStore.values()) {
          for (let h = 0; h < 24; h++) {
            const cnt = rollup.hours24OrderCount[h];
            if (cnt > 0) {
              hourLoadX4[h] += cnt * 4 + rollup.hours24RawPortions[h];
            }
          }
        }
      } else {
        const rollup = state.todayRollupByStore.get(storeFilter);
        if (rollup) {
          for (let h = 0; h < 24; h++) {
            const cnt = rollup.hours24OrderCount[h];
            if (cnt > 0) {
              hourLoadX4[h] = cnt * 4 + rollup.hours24RawPortions[h];
            }
          }
        }
      }

      let topHour = 18;
      let topHourScoreX4 = 0;
      for (let h = 0; h < 24; h++) {
        if (hourLoadX4[h] > topHourScoreX4) {
          topHour = h;
          topHourScoreX4 = hourLoadX4[h];
        }
      }
      const peakWindow = `${String(topHour).padStart(2, '0')}:00–${String(topHour + 1).padStart(2, '0')}:00`;

      const hourDurationSumTenths = new Array<number>(24).fill(0);
      const hourDurationCount = new Array<number>(24).fill(0);

      const rows: StoreEfficiencyRow[] = targetStores.map((store) => {
        const rollup = state.todayRollupByStore.get(store.id);
        const activeCount = rollup ? rollup.activeCount : 0;
        const completedCount = rollup ? rollup.completedCount : 0;
        const storeOrderCount = rollup ? rollup.orderCount : 0;

        const capacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
        const queuePressureTenths =
          Math.max(0, activeCount - 1) * Math.round((20 / capacity) * 10);

        let durationSumTenths = 0;
        let sPeakHour = topHour;
        let sPeakCount = 0;

        if (rollup && storeOrderCount > 0) {
          for (let h = 0; h < 24; h++) {
            const cnt = rollup.hours24OrderCount[h];
            if (cnt <= 0) continue;
            if (cnt > sPeakCount) {
              sPeakHour = h;
              sPeakCount = cnt;
            }
            const hTenths =
              rollup.hours24BasePrepMins[h] * 10 +
              rollup.hours24ActiveCount[h] * queuePressureTenths;
            durationSumTenths += hTenths;
            hourDurationSumTenths[h] += hTenths;
            hourDurationCount[h] += cnt;
          }
        }

        const avgProcessMinutes =
          storeOrderCount > 0 ? Math.round(durationSumTenths / storeOrderCount) / 10 : 0;
        const storePeakWindow = `${String(sPeakHour).padStart(2, '0')}:00–${String(sPeakHour + 1).padStart(2, '0')}:00`;

        let alertLevel: 'high' | 'watch' | 'normal' = 'normal';
        let suggestion = '节奏平稳';
        if (avgProcessMinutes >= 17 || activeCount >= 2) {
          alertLevel = 'high';
          suggestion = activeCount >= 2 ? '积压需增配炒锅' : '均耗偏高需提速';
        } else if (avgProcessMinutes >= 14 || activeCount === 1) {
          alertLevel = 'watch';
          suggestion = '晚市承压备好料';
        }

        return {
          storeId: store.id,
          shortName: store.shortName,
          avgProcessMinutes,
          activeCount,
          completedCount,
          peakWindow: storePeakWindow,
          peakLoadCount: sPeakCount,
          alertLevel,
          suggestion,
        };
      });

      const hourlyBreakdown: HourlyEfficiencyBucket[] = [];
      for (let h = 0; h < 24; h++) {
        const cnt = hourDurationCount[h];
        if (cnt > 0) {
          hourlyBreakdown.push({
            hourLabel: `${String(h).padStart(2, '0')}:00`,
            orderCount: cnt,
            avgMinutes: Math.round(hourDurationSumTenths[h] / cnt) / 10,
          });
        }
      }

      let nonZeroSum = 0;
      let nonZeroCount = 0;
      let highCount = 0;
      let watchCount = 0;
      let overThresholdCount = 0;
      let bottleneck: StoreEfficiencyRow | undefined;

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.avgProcessMinutes > 0) {
          nonZeroSum += r.avgProcessMinutes;
          nonZeroCount += 1;
        }
        if (r.alertLevel === 'high') highCount += 1;
        else if (r.alertLevel === 'watch') watchCount += 1;
        if (r.avgProcessMinutes >= 15) overThresholdCount += 1;
        if (!bottleneck || r.avgProcessMinutes > bottleneck.avgProcessMinutes) {
          bottleneck = r;
        }
      }

      const overallAvgMinutes =
        nonZeroCount > 0 ? Math.round((nonZeroSum / nonZeroCount) * 10) / 10 : 0;

      const peakAlertLevel: 'high' | 'watch' | 'normal' =
        highCount > 0 || topHourScoreX4 >= 22
          ? 'high'
          : watchCount > 0 || topHourScoreX4 >= 12
            ? 'watch'
            : 'normal';

      const scopePrefix = storeFilter === 'all' ? '' : `${targetStores[0]?.shortName ?? '本店'} `;
      const alertMessage =
        peakAlertLevel === 'high' && bottleneck
          ? `${scopePrefix}${peakWindow} 高峰时段 · ${bottleneck.shortName}均耗 ${bottleneck.avgProcessMinutes}m（超 17m 警戒线），建议增派炉灶与传菜`
          : peakAlertLevel === 'watch'
            ? `${scopePrefix}${peakWindow} 高峰承压（均耗 ${overallAvgMinutes}m），提前备菜可提速约 3m/单`
            : `${scopePrefix || '各门店'}均耗 ${overallAvgMinutes}m/单，高峰时段节奏平稳`;

      return {
        scopeStoreId: storeFilter,
        overallAvgMinutes,
        peakWindow,
        peakAlertLevel,
        alertMessage,
        overThresholdCount,
        stores: rows,
        hourlyBreakdown,
      };
    },
  );
}

export function projectIncrementalForecastSlotDispatchPlan(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  targetHour: number,
  storeFilter: StoreId | 'all' = 'all',
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
  anchorHourOverride?: number,
): ForecastSlotDispatchPlan {
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);
  const anchorKey = typeof anchorHourOverride === 'number' ? String(anchorHourOverride) : 'auto';
  return getOrComputeStateProjection(
    state,
    `slot:${targetHour}:${storeFilter}:${clampedThreshold}:${anchorKey}`,
    state.analyticsEpoch,
    stores,
    undefined,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const overallForecast = projectIncrementalThroughputForecast(
        state,
        stores,
        storeFilter,
        'portions',
        anchorHourOverride,
      );
      const anchorHour = overallForecast.anchorHour;
      const clampedHour = Math.max(anchorHour, Math.min(anchorHour + 4, Math.round(targetHour)));
      const timeLabel = `${String(clampedHour).padStart(2, '0')}:00`;
      const step = Math.max(0, clampedHour - anchorHour);
      const carryoverDecay = Math.max(0.25, 1 - 0.22 * step);

      const heatmapRows = projectIncrementalStoreHeatmap(state, stores, clampedThreshold);
      const heatmapByStore = new Map(heatmapRows.map((row) => [row.storeId, row]));

      const items: ForecastSlotDispatchItem[] = targetStores.map((store) => {
        const heat = heatmapByStore.get(store.id);
        const capacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
        const currentLoadPct = heat?.rawLoadPct ?? 0;
        const activeOrderCount = heat?.activeCount ?? 0;
        const activePortions = heat?.activePortionCount ?? 0;

        const storeForecast =
          targetStores.length === 1 && storeFilter === store.id
            ? overallForecast
            : projectIncrementalThroughputForecast(
                state,
                stores,
                store.id,
                'portions',
                anchorHour,
              );
        const slotPt = storeForecast.points.find((p) => p.hour === clampedHour);
        const slotForecastPortions = slotPt?.forecast ?? 0;
        const confidenceUpperPortions = slotPt?.confidenceUpper ?? slotForecastPortions;

        const projectedPortions = Math.max(
          slotForecastPortions,
          Math.round(activePortions * carryoverDecay + slotForecastPortions * 0.85),
        );
        const projectedLoadPct = Math.round((projectedPortions / capacity) * 100);

        const isCurrentOverload = heat?.busyLevel === 'overload';
        const isCurrentBusy = heat?.busyLevel === 'busy';
        const projectedOverload = projectedLoadPct >= clampedThreshold;
        const highBandRisk =
          slotForecastPortions >= 2 &&
          confidenceUpperPortions >= Math.max(3, Math.round(capacity * 0.55));
        const projectedElevated = projectedLoadPct >= Math.round(clampedThreshold * 0.55);

        let priority: RestockPriority = 'P3';
        let priorityLabel = 'P3 稳态兜底';
        let isAnomalyLinked = false;
        let anomalyReason = '负荷平稳，无异常积压';
        let recommendedAction = `${timeLabel} 预计负荷 ${projectedLoadPct}%，可作为邻店机动支援池`;

        if (isCurrentOverload || projectedOverload) {
          priority = 'P1';
          priorityLabel = 'P1 紧急调配';
          isAnomalyLinked = true;
          anomalyReason = isCurrentOverload
            ? `当前超负荷 ${currentLoadPct}% · ${timeLabel} 仍有 ${slotForecastPortions} 份新增`
            : `${timeLabel} 预计冲高至 ${projectedLoadPct}%（超阈值 ${clampedThreshold}%）`;
          recommendedAction = isCurrentOverload
            ? `立即支援 +2 帮厨并开启快手招牌预制，防止 ${timeLabel} 积压扩大`
            : `提前 20 分钟调入机动灶台并加备主料，平滑 ${timeLabel} 冲击`;
        } else if (isCurrentBusy || projectedElevated || highBandRisk) {
          priority = 'P2';
          priorityLabel = 'P2 提前支援';
          isAnomalyLinked = true;
          anomalyReason = isCurrentBusy
            ? `当前繁忙 ${currentLoadPct}% · ${timeLabel} 预计 ${slotForecastPortions} 份`
            : `${timeLabel} 置信上限达 ${confidenceUpperPortions} 份（预计负荷 ${projectedLoadPct}%）`;
          recommendedAction = `提前切配招牌半成品并安排 1 名机动岗待命，应对 ${timeLabel} 波动`;
        }

        return {
          storeId: store.id,
          storeName: store.name,
          shortName: store.shortName,
          priority,
          priorityLabel,
          isAnomalyLinked,
          anomalyReason,
          currentLoadPct,
          projectedLoadPct,
          slotForecastPortions,
          confidenceUpperPortions,
          activeOrderCount,
          recommendedAction,
        };
      });

      const priorityRank: Record<RestockPriority, number> = { P1: 3, P2: 2, P3: 1 };
      items.sort((a, b) => {
        const pDiff = priorityRank[b.priority] - priorityRank[a.priority];
        if (pDiff !== 0) return pDiff;
        if (b.projectedLoadPct !== a.projectedLoadPct) return b.projectedLoadPct - a.projectedLoadPct;
        if (b.currentLoadPct !== a.currentLoadPct) return b.currentLoadPct - a.currentLoadPct;
        return b.slotForecastPortions - a.slotForecastPortions;
      });

      const linkedAnomalyStoreIds = items
        .filter((it) => it.isAnomalyLinked)
        .map((it) => it.storeId);

      return {
        targetHour: clampedHour,
        timeLabel,
        isForecastWindow: clampedHour > anchorHour,
        linkedAnomalyStoreIds,
        anomalyCount: linkedAnomalyStoreIds.length,
        items,
      };
    },
  );
}

/**
 * O(activeCooking) overdue order projection using the indexed activeCookingById map.
 */
export function projectIncrementalOverdueOrders(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all' = 'all',
  nowMs = Date.now(),
): AdminOrder[] {
  const decorated: Array<{ order: AdminOrder; slackMinutes: number }> = [];
  for (const order of state.activeCookingById.values()) {
    if (storeFilter !== 'all' && order.storeId !== storeFilter) continue;
    const est =
      state.orderBasePrepMinutesById.get(order.id) ??
      estimateOrderCriticalPathMinutesFromMaps(order, state.dishById, state.dishByStoreAndName);
    const prog = computeCookingProgressWithEstimate(order, nowMs, est);
    if (prog.isOverdue) {
      decorated.push({ order, slackMinutes: prog.slackMinutes });
    }
  }
  decorated.sort(
    (a, b) => a.slackMinutes - b.slackMinutes || a.order.id.localeCompare(b.order.id),
  );
  return decorated.map((entry) => entry.order);
}

export interface ProjectOverviewBundleOptions {
  /** Include per-dish sales trend series (default true; set false on ultra-thin SSR boot to save ~11 KB raw). */
  includeDishSalesTrends?: boolean;
  /** Specific forecast hours to precompute slot dispatch for (default: all forecast window hours). Pass [] to omit. */
  forecastSlotHours?: number[];
}

/**
 * Projects ALL OverviewView + DishesView + Orders header + Emergency view models
 * in one O(S)/O(D)/O(activeCooking) pass from a single IncrementalAnalyticsState.
 */
export function projectCompleteOverviewBundle(
  state: IncrementalAnalyticsState,
  snapshot: Pick<AdminSnapshot, 'stores' | 'dishes'> &
    Partial<Pick<AdminSnapshot, 'revision' | 'serverNow'>>,
  storeFilter: StoreId | 'all' = 'all',
  nowMs = Date.now(),
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
  metric: 'portions' | 'orders' = 'portions',
  options?: ProjectOverviewBundleOptions,
): OverviewPrecomputedBundle {
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);
  const overviewMetrics = projectIncrementalOverviewMetrics(state, storeFilter);
  const heatmapRows = projectIncrementalStoreHeatmap(state, snapshot.stores, clampedThreshold);
  const storeSummaries = projectIncrementalStoreSummaries(state, snapshot.stores);
  const dishSalesTrends =
    options?.includeDishSalesTrends === false
      ? {}
      : projectIncrementalDishSalesTrends(state, snapshot.dishes, storeFilter);
  const orderDistribution = projectIncrementalOrderStatusDistribution(state, storeFilter);
  const throughputTrend = projectIncrementalThroughputTrend(
    state,
    snapshot.stores,
    storeFilter,
    metric,
  );
  const throughputComparison = projectIncrementalThroughputComparison(
    state,
    snapshot.stores,
    storeFilter,
    metric,
  );
  const throughputForecast = projectIncrementalThroughputForecast(
    state,
    snapshot.stores,
    storeFilter,
    metric,
  );
  const aiStockingPlan = projectIncrementalAiStockingPlan(
    state,
    snapshot.stores,
    snapshot.dishes,
    storeFilter,
  );
  const storeEfficiency = projectIncrementalStoreEfficiencyInsights(
    state,
    snapshot.stores,
    storeFilter,
  );

  const forecastSlotDispatch: Record<number, ForecastSlotDispatchPlan> = {};
  if (options?.forecastSlotHours) {
    for (let i = 0; i < options.forecastSlotHours.length; i++) {
      const h = options.forecastSlotHours[i];
      forecastSlotDispatch[h] = projectIncrementalForecastSlotDispatchPlan(
        state,
        snapshot.stores,
        h,
        storeFilter,
        clampedThreshold,
        throughputForecast.anchorHour,
      );
    }
  } else {
    const maxSlotHour = Math.min(22, throughputForecast.anchorHour + 4);
    for (let h = throughputForecast.anchorHour + 1; h <= maxSlotHour; h++) {
      forecastSlotDispatch[h] = projectIncrementalForecastSlotDispatchPlan(
        state,
        snapshot.stores,
        h,
        storeFilter,
        clampedThreshold,
        throughputForecast.anchorHour,
      );
    }
  }

  const overdueOrders = projectIncrementalOverdueOrders(state, storeFilter, nowMs);

  return {
    ...(typeof snapshot.revision === 'number' ? { revision: snapshot.revision } : {}),
    ...(snapshot.serverNow ? { serverNow: snapshot.serverNow } : {}),
    storeFilter,
    overloadThresholdPct: clampedThreshold,
    metric,
    overviewMetrics,
    heatmapRows,
    storeSummaries,
    dishSalesTrends,
    orderDistribution,
    throughputTrend,
    throughputComparison,
    throughputForecast,
    aiStockingPlan,
    storeEfficiency,
    forecastSlotDispatch,
    overdueOrders,
  };
}

// ============================================================================
// Stateless Compatibility Wrappers (Forward Directly to Single Unified Engine)
// ============================================================================

export function computeStoreHeatmap(
  stores: StoreProfile[],
  orders: AdminOrder[],
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
): StoreHeatmapRow[] {
  const state = createIncrementalAnalyticsState({ stores, orders });
  return projectIncrementalStoreHeatmap(state, stores, overloadThresholdPct);
}

export function computeOverviewMetrics(
  dishes: AdminDish[],
  orders: AdminOrder[],
  members: MemberRecord[],
  storeFilter: StoreId | 'all',
): OverviewMetrics {
  const state = createIncrementalAnalyticsState({ dishes, orders, members });
  return projectIncrementalOverviewMetrics(state, storeFilter);
}

export function computeOrderStatusDistribution(
  orders: AdminOrder[],
  storeFilter: StoreId | 'all',
): OrderStatusDistribution {
  const state = createIncrementalAnalyticsState({ orders });
  return projectIncrementalOrderStatusDistribution(state, storeFilter);
}

export function computeDishSalesTrends(
  dishes: AdminDish[],
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
): Record<string, DishSalesTrend> {
  const state = createIncrementalAnalyticsState({ dishes, orders });
  return projectIncrementalDishSalesTrends(state, dishes, storeFilter);
}

export function computeStoreThroughputTrend(
  stores: StoreProfile[],
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
): StoreThroughputTrendResult {
  const state = createIncrementalAnalyticsState({ stores, orders });
  return projectIncrementalThroughputTrend(state, stores, storeFilter, metric);
}

export function computeStoreThroughputComparison(
  stores: StoreProfile[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
): StoreThroughputComparisonResult {
  const state = createIncrementalAnalyticsState({
    stores,
    orders: todayOrders,
    yesterdayOrders,
  });
  return projectIncrementalThroughputComparison(state, stores, storeFilter, metric);
}

export function computeThroughputForecast(
  stores: StoreProfile[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
  anchorHourOverride?: number,
): StoreThroughputForecastResult {
  const state = createIncrementalAnalyticsState({
    stores,
    orders: todayOrders,
    yesterdayOrders,
  });
  return projectIncrementalThroughputForecast(
    state,
    stores,
    storeFilter,
    metric,
    anchorHourOverride,
  );
}

export function computeAiStockingPlan(
  stores: StoreProfile[],
  dishes: AdminDish[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  anchorHourOverride?: number,
): AiStockingPlanResult {
  const state = createIncrementalAnalyticsState({
    stores,
    dishes,
    orders: todayOrders,
    yesterdayOrders,
  });
  return projectIncrementalAiStockingPlan(state, stores, dishes, storeFilter, anchorHourOverride);
}

export function computeStoreEfficiencyInsights(
  stores: StoreProfile[],
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  dishesCatalog?: AdminDish[],
): StoreEfficiencySummary {
  const state = createIncrementalAnalyticsState({
    stores,
    orders,
    dishes: dishesCatalog,
  });
  return projectIncrementalStoreEfficiencyInsights(state, stores, storeFilter);
}

export function computeStoreSummaries(
  stores: StoreProfile[],
  dishes: AdminDish[],
  orders: AdminOrder[],
): StoreSummaryRow[] {
  const state = createIncrementalAnalyticsState({ stores, dishes, orders });
  return projectIncrementalStoreSummaries(state, stores);
}

export function computeForecastSlotDispatchPlan(
  stores: StoreProfile[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  targetHour: number,
  storeFilter: StoreId | 'all' = 'all',
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
  anchorHourOverride?: number,
): ForecastSlotDispatchPlan {
  const state = createIncrementalAnalyticsState({
    stores,
    orders: todayOrders,
    yesterdayOrders,
  });
  return projectIncrementalForecastSlotDispatchPlan(
    state,
    stores,
    targetHour,
    storeFilter,
    overloadThresholdPct,
    anchorHourOverride,
  );
}
