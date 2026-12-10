import { fromCents, toCents } from './money.ts';
import { orderStoreTime, storeBusinessDay } from './storeTime.ts';
import type {
  AdminDish,
  ArchivedReceipts,
  ReceiptSlot,
  AdminOrder,
  AdminSnapshot,
  BrandThemeSpec,
  CollabStage,
  DishCategory,
  MemberRecord,
  OrderStatus,
  RestockOrderItem,
  RestockOrderRecord,
  RestockPriority,
  SignageTone,
  SnapshotDeltaPatch,
  StaffDispatchRecord,
  StoreId,
  StoreProfile,
} from '../types/admin.ts';

// ============================================================================
// High-Performance WeakMap Secondary Indexes & Pure Reference Memoization
// ============================================================================

const HOUR_FALLBACK_RE = /\b(\d{1,2}):\d{2}/;

/**
 * Zero-regex fast-path hour parser for "YYYY-MM-DD HH:MM" / ISO / "HH:MM" strings.
 * Falls back to regex only for non-standard timestamp formats.
 */
function parseOrderHourFast(createdAt: string): number {
  const len = createdAt.length;
  if (len >= 16 && createdAt.charCodeAt(13) === 58) {
    const h1 = createdAt.charCodeAt(11) - 48;
    const h2 = createdAt.charCodeAt(12) - 48;
    if (h1 >= 0 && h1 <= 9 && h2 >= 0 && h2 <= 9) {
      return h1 * 10 + h2;
    }
  }
  if (len >= 5 && createdAt.charCodeAt(2) === 58) {
    const h1 = createdAt.charCodeAt(0) - 48;
    const h2 = createdAt.charCodeAt(1) - 48;
    if (h1 >= 0 && h1 <= 9 && h2 >= 0 && h2 <= 9) {
      return h1 * 10 + h2;
    }
  }
  const match = HOUR_FALLBACK_RE.exec(createdAt);
  return match ? Number(match[1]) : 18;
}

interface DishCatalogIndex {
  byId: Map<string, AdminDish>;
  byStoreAndName: Map<string, AdminDish>;
  byStore: Map<StoreId, AdminDish[]>;
  byStoreAvailable: Map<StoreId, AdminDish[]>;
  countByStore: Map<StoreId, number>;
  soldOutByStore: Map<StoreId, number>;
  totalCount: number;
  soldOutCount: number;
}

const dishIndexCache = new WeakMap<AdminDish[], DishCatalogIndex>();

function getDishCatalogIndex(dishes: AdminDish[]): DishCatalogIndex {
  let idx = dishIndexCache.get(dishes);
  if (idx) return idx;
  const byId = new Map<string, AdminDish>();
  const byStoreAndName = new Map<string, AdminDish>();
  const byStore = new Map<StoreId, AdminDish[]>();
  const byStoreAvailable = new Map<StoreId, AdminDish[]>();
  const countByStore = new Map<StoreId, number>();
  const soldOutByStore = new Map<StoreId, number>();
  let soldOutCount = 0;

  for (let i = 0; i < dishes.length; i++) {
    const d = dishes[i];
    if (!byId.has(d.id)) byId.set(d.id, d);
    const snKey = `${d.storeId}\0${d.name}`;
    if (!byStoreAndName.has(snKey)) byStoreAndName.set(snKey, d);

    let storeList = byStore.get(d.storeId);
    if (!storeList) {
      storeList = [];
      byStore.set(d.storeId, storeList);
    }
    storeList.push(d);

    countByStore.set(d.storeId, (countByStore.get(d.storeId) ?? 0) + 1);
    if (d.available) {
      let availList = byStoreAvailable.get(d.storeId);
      if (!availList) {
        availList = [];
        byStoreAvailable.set(d.storeId, availList);
      }
      availList.push(d);
    } else {
      soldOutCount += 1;
      soldOutByStore.set(d.storeId, (soldOutByStore.get(d.storeId) ?? 0) + 1);
    }
  }

  idx = {
    byId,
    byStoreAndName,
    byStore,
    byStoreAvailable,
    countByStore,
    soldOutByStore,
    totalCount: dishes.length,
    soldOutCount,
  };
  dishIndexCache.set(dishes, idx);
  return idx;
}

interface MemberCatalogSummary {
  count: number;
  totalBalance: number;
  activeSaltPassCount: number;
}

interface MemberCatalogIndex {
  all: MemberCatalogSummary;
  byStore: Map<StoreId, MemberCatalogSummary>;
}

const memberIndexCache = new WeakMap<MemberRecord[], MemberCatalogIndex>();

function getMemberCatalogIndex(members: MemberRecord[]): MemberCatalogIndex {
  let idx = memberIndexCache.get(members);
  if (idx) return idx;
  const byStore = new Map<StoreId, MemberCatalogSummary>();
  let allBalance = 0;
  let allSaltPass = 0;

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    allBalance += m.balance;
    const hasPlan = m.activePlan !== null ? 1 : 0;
    allSaltPass += hasPlan;
    let bucket = byStore.get(m.homeStoreId);
    if (!bucket) {
      bucket = { count: 0, totalBalance: 0, activeSaltPassCount: 0 };
      byStore.set(m.homeStoreId, bucket);
    }
    bucket.count += 1;
    bucket.totalBalance += m.balance;
    bucket.activeSaltPassCount += hasPlan;
  }

  idx = {
    all: {
      count: members.length,
      totalBalance: allBalance,
      activeSaltPassCount: allSaltPass,
    },
    byStore,
  };
  memberIndexCache.set(members, idx);
  return idx;
}

interface ParsedOrderMeta {
  storeDay: string;
  isCancelled: boolean;
  hour: number;
  clampedHourIdx12: number; // 0..11 mapping hours 11..22
  bucketIdx8: number; // 0..7 mapping THROUGHPUT_TIME_SLOTS
  slotIdx6: number; // 0..5 mapping SALES_TREND_SLOTS
  rawPortionSum: number;
  clampedPortionSum: number;
  totalNum: number;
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
  const salesTime = orderStoreTime(o.createdAt, o.createdAtIso);
  const hour = parseOrderHourFast(salesTime);
  const clampedHour = hour < 11 ? 11 : hour > 22 ? 22 : hour;
  let rawPortionSum = 0;
  let clampedPortionSum = 0;
  const items = o.items;
  for (let j = 0; j < items.length; j++) {
    const qty = items[j].qty;
    rawPortionSum += qty;
    clampedPortionSum += qty > 1 ? qty : 1;
  }
  cached = {
    isCancelled,
    hour,
    clampedHourIdx12: clampedHour - 11,
    bucketIdx8: mapHourToThroughputBucketIdxFast(hour),
    storeDay: salesTime.slice(0, 10),
    slotIdx6: mapHourToSalesSlotIdxFast(hour),
    rawPortionSum,
    clampedPortionSum,
    totalNum: Number(o.total || 0),
  };
  parsedOrderMetaCache.set(o, cached);
  return cached;
}

interface RollupItemSlotEntry {
  dishId?: string;
  name: string;
  slots: number[];
}

interface StoreOrderRollup {
  dailyReceipts: Map<string, { count: number; cents: number }>;
  orderCount: number;
  activeCount: number; // 待接单 | 炒制中
  waitPickupCount: number; // 待取餐
  completedCount: number; // 已完成
  portionCount: number;
  activePortionCount: number;
  wipUnits: number;
  revenue: number;
  hasObservedHour: boolean;
  maxObservedHour: number;
  buckets8Portions: number[];
  buckets8Orders: number[];
  buckets8Revenue: number[];
  hours12Portions: number[];
  hours12Orders: number[];
  dishQtyByKey: Map<string, number>;
  dishQtyByName: Map<string, number>;
  dishQtyByHourAndName: Map<number, Map<string, number>>;
  itemSlotSales: Map<string, RollupItemSlotEntry>;
}

function createEmptyStoreOrderRollup(): StoreOrderRollup {
  return {
    orderCount: 0,
    activeCount: 0,
    waitPickupCount: 0,
    completedCount: 0,
    portionCount: 0,
    activePortionCount: 0,
    wipUnits: 0,
    revenue: 0,
    hasObservedHour: false,
    maxObservedHour: 18,
    buckets8Portions: [0, 0, 0, 0, 0, 0, 0, 0],
    buckets8Orders: [0, 0, 0, 0, 0, 0, 0, 0],
    buckets8Revenue: [0, 0, 0, 0, 0, 0, 0, 0],
    hours12Portions: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hours12Orders: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    dishQtyByKey: new Map(),
    dishQtyByName: new Map(),
    dishQtyByHourAndName: new Map(),
    dailyReceipts: new Map(),
    itemSlotSales: new Map(),
  };
}

function cloneStoreOrderRollupForWipOnly(src: StoreOrderRollup): StoreOrderRollup {
  return {
    ...src,
    buckets8Portions: src.buckets8Portions,
    buckets8Orders: src.buckets8Orders,
    buckets8Revenue: src.buckets8Revenue,
    hours12Portions: src.hours12Portions,
    hours12Orders: src.hours12Orders,
    dishQtyByKey: src.dishQtyByKey,
    dishQtyByName: src.dishQtyByName,
    dishQtyByHourAndName: src.dishQtyByHourAndName,
    itemSlotSales: src.itemSlotSales,
  };
}

function cloneStoreOrderRollupFull(src: StoreOrderRollup): StoreOrderRollup {
  const dishQtyByHourAndName = new Map<number, Map<string, number>>();
  for (const [h, m] of src.dishQtyByHourAndName.entries()) {
    dishQtyByHourAndName.set(h, new Map(m));
  }
  const itemSlotSales = new Map<string, RollupItemSlotEntry>();
  for (const [k, v] of src.itemSlotSales.entries()) {
    itemSlotSales.set(k, { dishId: v.dishId, name: v.name, slots: [...v.slots] });
  }
  return {
    ...src,
    buckets8Portions: [...src.buckets8Portions],
    buckets8Orders: [...src.buckets8Orders],
    buckets8Revenue: [...src.buckets8Revenue],
    hours12Portions: [...src.hours12Portions],
    hours12Orders: [...src.hours12Orders],
    dishQtyByKey: new Map(src.dishQtyByKey),
    dishQtyByName: new Map(src.dishQtyByName),
    dishQtyByHourAndName,
    dailyReceipts: new Map(src.dailyReceipts),
    itemSlotSales,
  };
}

function accumulateOrderWipOnlyIntoRollup(
  rollup: StoreOrderRollup,
  o: AdminOrder,
  meta: ParsedOrderMeta,
  sign: 1 | -1,
): void {
  if (meta.isCancelled) return;
  const st = o.status;
  if (st === '待接单' || st === '炒制中') {
    rollup.activeCount += sign;
    rollup.activePortionCount += sign * meta.rawPortionSum;
    rollup.wipUnits += sign * ((st === '炒制中' ? 1.2 : 1.0) + meta.rawPortionSum * 0.85);
  } else if (st === '待取餐') {
    rollup.waitPickupCount += sign;
    rollup.completedCount += sign;
  } else if (st === '已完成') {
    rollup.completedCount += sign;
  }
}

function accumulateOrderIntoRollup(
  rollup: StoreOrderRollup,
  o: AdminOrder,
  meta: ParsedOrderMeta,
  sign: 1 | -1,
): void {
  if (meta.isCancelled) return;
  const previous = rollup.dailyReceipts.get(meta.storeDay);
  const count = (previous?.count ?? 0) + sign;
  if (count === 0) {
    rollup.dailyReceipts.delete(meta.storeDay);
  } else {
    const cents = (previous?.cents ?? 0) + sign * toCents(meta.totalNum);
    rollup.dailyReceipts.set(meta.storeDay, { count, cents });
  }
  rollup.orderCount += sign;
  rollup.portionCount += sign * meta.rawPortionSum;
  rollup.revenue += sign * meta.totalNum;

  accumulateOrderWipOnlyIntoRollup(rollup, o, meta, sign);

  rollup.buckets8Portions[meta.bucketIdx8] += sign * meta.clampedPortionSum;
  rollup.buckets8Orders[meta.bucketIdx8] += sign;
  rollup.buckets8Revenue[meta.bucketIdx8] += sign * meta.totalNum;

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
      rollup.dishQtyByKey.set(item.dishId, (rollup.dishQtyByKey.get(item.dishId) ?? 0) + qty);
    }
    rollup.dishQtyByKey.set(item.name, (rollup.dishQtyByKey.get(item.name) ?? 0) + qty);
    rollup.dishQtyByName.set(item.name, (rollup.dishQtyByName.get(item.name) ?? 0) + qty);
    if (hourMap) {
      hourMap.set(item.name, (hourMap.get(item.name) ?? 0) + qty);
    }

    const slotKey = `${item.dishId ?? ''}\0${item.name}`;
    let slotEntry = rollup.itemSlotSales.get(slotKey);
    if (!slotEntry) {
      if (sign < 0) continue;
      slotEntry = { dishId: item.dishId, name: item.name, slots: [0, 0, 0, 0, 0, 0] };
      rollup.itemSlotSales.set(slotKey, slotEntry);
    }
    slotEntry.slots[meta.slotIdx6] += qty;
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

interface IndexedOrderEntry {
  order: AdminOrder;
  hour: number;
  rawPortionSum: number;
  clampedPortionSum: number;
}

interface OrderIndex {
  validEntries: IndexedOrderEntry[];
  validByStore: Map<StoreId, IndexedOrderEntry[]>;
  rollupsByStore: Map<StoreId, StoreOrderRollup>;
  allDishQtyByName: Map<string, number>;
  allDishQtyByHourAndName: Map<number, Map<string, number>>;
  trafficToken: object;
  wipToken: object;
}

function hasSameOrderWipSignature(a: AdminOrder, b: AdminOrder): boolean {
  return (
    a.id === b.id &&
    a.storeId === b.storeId &&
    a.status === b.status &&
    a.total === b.total &&
    a.createdAt === b.createdAt &&
    a.items === b.items &&
    a.prepMinutes === b.prepMinutes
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
    a.items === b.items
  );
}

const orderIndexCache = new WeakMap<AdminOrder[], OrderIndex>();
const RECENT_ORDER_INDEX_RING_SIZE = 6;
const recentOrderIndexes: Array<{ orders: AdminOrder[]; index: OrderIndex }> = [];

function recordRecentOrderIndex(orders: AdminOrder[], index: OrderIndex): void {
  for (let i = 0; i < recentOrderIndexes.length; i++) {
    if (recentOrderIndexes[i].orders === orders) {
      recentOrderIndexes[i].index = index;
      return;
    }
  }
  if (recentOrderIndexes.length >= RECENT_ORDER_INDEX_RING_SIZE) {
    recentOrderIndexes.shift();
  }
  recentOrderIndexes.push({ orders, index });
}

function tryBuildIncrementalOrderIndex(orders: AdminOrder[]): OrderIndex | null {
  const n = orders.length;
  if (n === 0) return null;

  for (let r = recentOrderIndexes.length - 1; r >= 0; r--) {
    const base = recentOrderIndexes[r];
    const baseOrders = base.orders;

    // Fast path 1: Same-length array with metadata-only or small WIP/order diffs
    if (baseOrders.length === n) {
      let aborted = false;
      let allPureWipTransition = true;
      const diffIndices: number[] = [];

      for (let i = 0; i < n; i++) {
        const prevOrd = baseOrders[i];
        const nextOrd = orders[i];
        if (prevOrd === nextOrd) continue;
        if (prevOrd.id !== nextOrd.id) {
          aborted = true;
          break;
        }
        if (hasSameOrderWipSignature(prevOrd, nextOrd)) {
          // Non-analytical change (urgeCount, lastUrgedAt, note, acceptedAtIso)
          continue;
        }
        diffIndices.push(i);
        if (diffIndices.length > 32) {
          aborted = true;
          break;
        }
        if (!isPureNonCancelledWipTransition(prevOrd, nextOrd)) {
          allPureWipTransition = false;
        }
      }

      if (aborted) continue;

      // 0 analytical diffs (e.g. batchUrgeCookingOrders or note edits): reuse exact same OrderIndex!
      if (diffIndices.length === 0) {
        return base.index;
      }

      // 1..32 pure non-cancelled WIP transitions (e.g. 待接单 -> 炒制中 -> 待取餐 -> 已完成):
      // Traffic/forecast/stocking/sales are 100% invariant! Reuse trafficToken & update WIP in O(delta).
      if (allPureWipTransition) {
        const nextRollups = new Map(base.index.rollupsByStore);
        const clonedStores = new Set<StoreId>();
        const replacementById = new Map<string, AdminOrder>();

        for (let d = 0; d < diffIndices.length; d++) {
          const idx = diffIndices[d];
          const prevOrd = baseOrders[idx];
          const nextOrd = orders[idx];
          replacementById.set(nextOrd.id, nextOrd);

          let rollup = nextRollups.get(nextOrd.storeId);
          if (!rollup) continue;
          if (!clonedStores.has(nextOrd.storeId)) {
            rollup = cloneStoreOrderRollupForWipOnly(rollup);
            nextRollups.set(nextOrd.storeId, rollup);
            clonedStores.add(nextOrd.storeId);
          }
          const prevMeta = getParsedOrderMeta(prevOrd);
          const nextMeta = getParsedOrderMeta(nextOrd);
          accumulateOrderWipOnlyIntoRollup(rollup, prevOrd, prevMeta, -1);
          accumulateOrderWipOnlyIntoRollup(rollup, nextOrd, nextMeta, 1);
        }

        const nextValidEntries = base.index.validEntries.map((entry) => {
          const rep = replacementById.get(entry.order.id);
          return rep ? { ...entry, order: rep } : entry;
        });
        const nextValidByStore = new Map(base.index.validByStore);
        for (const storeId of clonedStores) {
          const prevList = nextValidByStore.get(storeId);
          if (prevList) {
            nextValidByStore.set(
              storeId,
              prevList.map((entry) => {
                const rep = replacementById.get(entry.order.id);
                return rep ? { ...entry, order: rep } : entry;
              }),
            );
          }
        }

        return {
          validEntries: nextValidEntries,
          validByStore: nextValidByStore,
          rollupsByStore: nextRollups,
          allDishQtyByName: base.index.allDishQtyByName,
          allDishQtyByHourAndName: base.index.allDishQtyByHourAndName,
          trafficToken: base.index.trafficToken, // Traffic equivalence class UNCHANGED!
          wipToken: {},
        };
      }
    }

    // Fast path 2: 1 new order prepended ([newOrder, ...baseOrders])
    if (n === baseOrders.length + 1 && baseOrders.length > 0 && orders[1] === baseOrders[0]) {
      let tailMatches = true;
      for (let i = 0; i < baseOrders.length; i++) {
        if (orders[i + 1] !== baseOrders[i]) {
          tailMatches = false;
          break;
        }
      }
      if (tailMatches) {
        const newOrd = orders[0];
        const meta = getParsedOrderMeta(newOrd);
        if (meta.isCancelled) {
          return base.index;
        }
        const newEntry: IndexedOrderEntry = {
          order: newOrd,
          hour: meta.hour,
          rawPortionSum: meta.rawPortionSum,
          clampedPortionSum: meta.clampedPortionSum,
        };
        const nextRollups = new Map(base.index.rollupsByStore);
        const existingRollup = nextRollups.get(newOrd.storeId);
        const clonedRollup = existingRollup
          ? cloneStoreOrderRollupFull(existingRollup)
          : createEmptyStoreOrderRollup();
        accumulateOrderIntoRollup(clonedRollup, newOrd, meta, 1);
        nextRollups.set(newOrd.storeId, clonedRollup);

        const nextValidByStore = new Map(base.index.validByStore);
        const prevStoreEntries = nextValidByStore.get(newOrd.storeId) ?? [];
        nextValidByStore.set(newOrd.storeId, [newEntry, ...prevStoreEntries]);

        const nextAllDishQtyByName = new Map(base.index.allDishQtyByName);
        const nextAllDishQtyByHourAndName = new Map<number, Map<string, number>>();
        for (const [h, m] of base.index.allDishQtyByHourAndName.entries()) {
          nextAllDishQtyByHourAndName.set(h, new Map(m));
        }
        let hourMap = nextAllDishQtyByHourAndName.get(meta.hour);
        if (!hourMap && newOrd.items.length > 0) {
          hourMap = new Map<string, number>();
          nextAllDishQtyByHourAndName.set(meta.hour, hourMap);
        }
        for (let j = 0; j < newOrd.items.length; j++) {
          const item = newOrd.items[j];
          const qty = item.qty > 1 ? item.qty : 1;
          nextAllDishQtyByName.set(item.name, (nextAllDishQtyByName.get(item.name) ?? 0) + qty);
          if (hourMap) {
            hourMap.set(item.name, (hourMap.get(item.name) ?? 0) + qty);
          }
        }

        return {
          validEntries: [newEntry, ...base.index.validEntries],
          validByStore: nextValidByStore,
          rollupsByStore: nextRollups,
          allDishQtyByName: nextAllDishQtyByName,
          allDishQtyByHourAndName: nextAllDishQtyByHourAndName,
          trafficToken: {},
          wipToken: {},
        };
      }
    }
  }

  return null;
}

function getOrderIndex(orders: AdminOrder[]): OrderIndex {
  let idx = orderIndexCache.get(orders);
  if (idx) return idx;

  const incremental = tryBuildIncrementalOrderIndex(orders);
  if (incremental) {
    orderIndexCache.set(orders, incremental);
    recordRecentOrderIndex(orders, incremental);
    return incremental;
  }

  const validEntries: IndexedOrderEntry[] = [];
  const validByStore = new Map<StoreId, IndexedOrderEntry[]>();
  const rollupsByStore = new Map<StoreId, StoreOrderRollup>();
  const allDishQtyByName = new Map<string, number>();
  const allDishQtyByHourAndName = new Map<number, Map<string, number>>();

  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    const meta = getParsedOrderMeta(o);
    if (meta.isCancelled) continue;

    const entry: IndexedOrderEntry = {
      order: o,
      hour: meta.hour,
      rawPortionSum: meta.rawPortionSum,
      clampedPortionSum: meta.clampedPortionSum,
    };
    validEntries.push(entry);

    let bucket = validByStore.get(o.storeId);
    if (!bucket) {
      bucket = [];
      validByStore.set(o.storeId, bucket);
    }
    bucket.push(entry);

    let rollup = rollupsByStore.get(o.storeId);
    if (!rollup) {
      rollup = createEmptyStoreOrderRollup();
      rollupsByStore.set(o.storeId, rollup);
    }
    accumulateOrderIntoRollup(rollup, o, meta, 1);

    const items = o.items;
    let hourMap = allDishQtyByHourAndName.get(meta.hour);
    if (!hourMap && items.length > 0) {
      hourMap = new Map<string, number>();
      allDishQtyByHourAndName.set(meta.hour, hourMap);
    }
    for (let j = 0; j < items.length; j++) {
      const item = items[j];
      const qty = item.qty > 1 ? item.qty : 1;
      allDishQtyByName.set(item.name, (allDishQtyByName.get(item.name) ?? 0) + qty);
      if (hourMap) {
        hourMap.set(item.name, (hourMap.get(item.name) ?? 0) + qty);
      }
    }
  }

  idx = {
    validEntries,
    validByStore,
    rollupsByStore,
    allDishQtyByName,
    allDishQtyByHourAndName,
    trafficToken: {},
    wipToken: {},
  };
  orderIndexCache.set(orders, idx);
  recordRecentOrderIndex(orders, idx);
  return idx;
}

// Nested WeakMap memoization helper (auto-GC when any input array reference changes)
const MAX_SCALAR_CACHE_PER_REF = 24;

function getOrComputeWeakMemo<T>(
  root: WeakMap<object, unknown>,
  refs: readonly object[],
  scalarKey: string,
  compute: () => T,
): T {
  let cursor: WeakMap<object, unknown> = root;
  for (let i = 0; i < refs.length - 1; i++) {
    let next = cursor.get(refs[i]) as WeakMap<object, unknown> | undefined;
    if (!next) {
      next = new WeakMap<object, unknown>();
      cursor.set(refs[i], next);
    }
    cursor = next;
  }
  const lastRef = refs[refs.length - 1];
  let scalarMap = cursor.get(lastRef) as Map<string, T> | undefined;
  if (!scalarMap) {
    scalarMap = new Map<string, T>();
    cursor.set(lastRef, scalarMap);
  }
  if (scalarMap.has(scalarKey)) {
    return scalarMap.get(scalarKey)!;
  }
  const result = compute();
  if (scalarMap.size >= MAX_SCALAR_CACHE_PER_REF) {
    scalarMap.clear();
  }
  scalarMap.set(scalarKey, result);
  return result;
}

const heatmapMemoRoot = new WeakMap<object, unknown>();
const overviewMetricsMemoRoot = new WeakMap<object, unknown>();
const dishSalesMemoRoot = new WeakMap<object, unknown>();
const throughputTrendMemoRoot = new WeakMap<object, unknown>();
const reportingDaysMemoRoot = new WeakMap<object, unknown>();
const throughputCompareMemoRoot = new WeakMap<object, unknown>();
const throughputForecastMemoRoot = new WeakMap<object, unknown>();
const aiStockingPlanMemoRoot = new WeakMap<object, unknown>();
const forecastSlotDispatchMemoRoot = new WeakMap<object, unknown>();
const efficiencyMemoRoot = new WeakMap<object, unknown>();
const storeSummariesMemoRoot = new WeakMap<object, unknown>();
const EMPTY_DISH_REF: AdminDish[] = [];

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

/**
 * Batch urges all orders currently in '炒制中' (cooking) within the requested store scope.
 * Increments urgeCount and stamps lastUrgedAt immutably on every matching cooking order.
 */
export function batchUrgeCookingOrders(
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  urgedAt = '2026-12-08 19:00',
): BatchUrgeOrdersResult {
  const updatedOrders: AdminOrder[] = [];
  const urgedStores = new Set<StoreId>();
  let totalUrgedDishes = 0;

  const nextOrders = orders.map((order) => {
    if (order.status !== '炒制中') return order;
    if (storeFilter !== 'all' && order.storeId !== storeFilter) return order;

    const dishQty = order.items.reduce((sum, it) => sum + Math.max(1, it.qty), 0);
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

const CATEGORY_CRAFT_MINUTES: Record<DishCategory, number> = {
  braise: 18,
  signature: 15,
  wok: 10,
  cold_dessert: 5,
};

function parseStampToMs(stamp: string, fallbackNowMs: number): number | null {
  const trimmed = stamp.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const parsed = Date.parse(normalized);
  if (!Number.isNaN(parsed)) return parsed;
  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (hhmm) {
    const d = new Date(fallbackNowMs);
    d.setHours(Number(hhmm[1]), Number(hhmm[2]), 0, 0);
    return d.getTime();
  }
  return null;
}

export function estimateOrderCriticalPathMinutes(
  order: AdminOrder,
  dishesCatalog?: AdminDish[],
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
  if (dishesCatalog && dishesCatalog.length > 0) {
    const dishIdx = getDishCatalogIndex(dishesCatalog);
    maxCraft = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const matched =
        (item.dishId ? dishIdx.byId.get(item.dishId) : undefined) ??
        dishIdx.byStoreAndName.get(`${order.storeId}\0${item.name}`);
      const craftMins = matched ? CATEGORY_CRAFT_MINUTES[matched.category] : 11;
      if (craftMins > maxCraft) maxCraft = craftMins;
    }
    if (maxCraft <= 0) maxCraft = 11;
  }

  return Math.max(8, Math.round(maxCraft + Math.max(0, totalQty - 1) * 1.5));
}

export function computeCookingProgress(
  order: AdminOrder,
  nowMs = Date.now(),
  dishesCatalog?: AdminDish[],
): CookingProgressInfo {
  const estimatedMinutes = estimateOrderCriticalPathMinutes(order, dishesCatalog);

  let elapsedMinutes = 0;
  if (typeof order.demoElapsedMinutes === 'number' && order.demoElapsedMinutes >= 0) {
    elapsedMinutes = Math.round(order.demoElapsedMinutes * 10) / 10;
  } else {
    const startStamp =
      order.acceptedAtIso || order.acceptedAt || order.createdAtIso || order.createdAt;
    const startMs = parseStampToMs(startStamp, nowMs);
    if (startMs !== null) {
      elapsedMinutes = Math.max(0, Math.round(((nowMs - startMs) / 60000) * 10) / 10);
    }
  }

  const slackMinutes = Math.round((estimatedMinutes - elapsedMinutes) * 10) / 10;
  const overdueMinutes = Math.max(0, Math.round((elapsedMinutes - estimatedMinutes) * 10) / 10);
  const remainingMinutes = Math.max(0, slackMinutes);
  const isOverdue = elapsedMinutes > estimatedMinutes;
  const progressPct = Math.min(100, Math.max(4, Math.round((elapsedMinutes / estimatedMinutes) * 100)));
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
  return orders
    .filter(
      (o) =>
        (storeFilter === 'all' || o.storeId === storeFilter) &&
        isOrderCurrentlyOverdue(o, nowMs, dishesCatalog),
    )
    .sort(
      (a, b) =>
        computeCookingProgress(a, nowMs, dishesCatalog).slackMinutes -
        computeCookingProgress(b, nowMs, dishesCatalog).slackMinutes,
    );
}

export type StoreBusyLevel = 'idle' | 'moderate' | 'busy' | 'overload';

export interface StoreHeatmapRow {
  storeId: StoreId;
  shortName: string;
  name: string;
  orderCount: number;
  activeCount: number;
  completedCount: number;
  portionCount: number;
  activePortionCount: number;
  kitchenCapacity: number;
  rawLoadPct: number;
  loadPct: number;
  busyLevel: StoreBusyLevel;
  busyLabel: string;
}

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

export function computeStoreHeatmap(
  stores: StoreProfile[],
  orders: AdminOrder[],
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
): StoreHeatmapRow[] {
  const triggerThresholdPct = clampOverloadThresholdPct(overloadThresholdPct);
  const orderIdx = getOrderIndex(orders);
  return getOrComputeWeakMemo(
    heatmapMemoRoot,
    [stores, orderIdx.wipToken],
    String(triggerThresholdPct),
    () => {
      const busyThresholdPct = Math.min(60, Math.max(35, triggerThresholdPct - 15));

      return stores.map((store) => {
        const rollup = orderIdx.rollupsByStore.get(store.id);
        const orderCount = rollup ? rollup.orderCount : 0;
        const activeCount = rollup ? rollup.activeCount : 0;
        const completedCount = rollup ? rollup.completedCount : 0;
        const portionCount = rollup ? rollup.portionCount : 0;
        const activePortionCount = rollup ? rollup.activePortionCount : 0;
        const wipUnits = rollup ? rollup.wipUnits : 0;

        const kitchenCapacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
        const rawLoadPct = Math.round((wipUnits / kitchenCapacity) * 100);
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

// SCADA-style hysteresis + cooldown + per-store 15-min dynamic snooze queue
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
    // Hysteresis prevents flapping around a fixed threshold, while raising threshold releases false alarms immediately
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
    dispatchedAt: options.dispatchedAt ?? new Date().toISOString().slice(0, 16).replace('T', ' '),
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

/**
 * Estimates 30-minute post-dispatch kitchen load reduction using the store's current rawLoadPct,
 * kitchen capacity change, and historical throughput data around the active dining window.
 */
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

  const scopedToday = todayOrders.filter(
    (o) => o.storeId === row.storeId && o.status !== '已取消',
  );
  const scopedYesterday = yesterdayOrders.filter(
    (o) => o.storeId === row.storeId && o.status !== '已取消',
  );

  let latestTodayHour = 18;
  let hasToday = false;
  for (const o of scopedToday) {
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

  const windowYesterday = scopedYesterday.filter((o) => {
    const h = Math.max(11, Math.min(22, parseOrderHour(o.createdAt)));
    return h >= anchorHour && h <= Math.min(22, anchorHour + 1);
  });

  let avgOrdersPerHour = 0;
  let avgPortionsPerHour = 0;
  if (windowYesterday.length > 0) {
    const hoursSpan = anchorHour < 22 ? 2 : 1;
    avgOrdersPerHour = windowYesterday.length / hoursSpan;
    avgPortionsPerHour =
      windowYesterday.reduce(
        (s, o) => s + o.items.reduce((itemSum, it) => itemSum + Math.max(1, it.qty), 0),
        0,
      ) / hoursSpan;
  } else if (scopedYesterday.length > 0) {
    avgOrdersPerHour = scopedYesterday.length / 4;
    avgPortionsPerHour =
      scopedYesterday.reduce(
        (s, o) => s + o.items.reduce((itemSum, it) => itemSum + Math.max(1, it.qty), 0),
        0,
      ) / 4;
  } else {
    avgOrdersPerHour = Math.max(0.5, currentCapacity * 0.12);
    avgPortionsPerHour = avgOrdersPerHour * 2.2;
  }

  const momentumFactor =
    scopedYesterday.length > 0
      ? Math.min(1.35, Math.max(0.75, scopedToday.length / scopedYesterday.length))
      : 1;

  const historicalIncoming30mOrders = Math.max(
    1,
    Math.round(avgOrdersPerHour * 0.5 * momentumFactor * 10) / 10,
  );
  const historicalIncoming30mPortions = Math.max(
    1,
    Math.round(avgPortionsPerHour * 0.5 * momentumFactor),
  );

  // Over the next 30 minutes, boosted crew clears queued WIP while handling incoming orders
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

  const decorated: EmergencyCenterDecoratedRow[] = rows
    .filter((row) => {
      if (busyFilter === 'overload') return row.busyLevel === 'overload';
      if (busyFilter === 'relieved') return row.busyLevel !== 'overload';
      return true;
    })
    .map((row) => {
      const activeOrders = todayOrders.filter(
        (o) =>
          o.storeId === row.storeId &&
          (o.status === '炒制中' || o.status === '待接单'),
      );
      let overdueOrderCount = 0;
      let maxOverdueMinutes = 0;
      let maxProjectedOverdueMinutes = 0;
      let maxActiveElapsedMinutes = 0;

      for (const order of activeOrders) {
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
          // Estimate impending queue delay for queued/near-overdue orders under saturation
          const waitBoost =
            (order.status === '待接单' ? 4 : 0) +
            Math.max(0, row.rawLoadPct - 85) * 0.2;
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

      return {
        ...row,
        estimatedOverdueMinutes,
        overdueOrderCount,
        maxActiveElapsedMinutes: Math.round(maxActiveElapsedMinutes * 10) / 10,
      };
    });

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
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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

  const storeActiveOrders = todayOrders.filter(
    (o) =>
      o.storeId === row.storeId &&
      (o.status === '待接单' || o.status === '炒制中'),
  );

  let maxOrderRemainingMin = 0;
  let overdueOrderCount = 0;

  for (const order of storeActiveOrders) {
    const criticalMin = estimateOrderCriticalPathMinutes(order, dishes);
    if (order.status === '待接单') {
      // Unaccepted queued orders still need their full critical-path prep time once fired
      const queuedRemainingMin =
        typeof order.demoElapsedMinutes === 'number'
          ? Math.max(2, criticalMin - order.demoElapsedMinutes)
          : criticalMin;
      if (queuedRemainingMin > maxOrderRemainingMin) {
        maxOrderRemainingMin = queuedRemainingMin;
      }
      continue;
    }

    const prog = computeCookingProgress(order, anchorMs, dishes);
    if (prog.isOverdue) {
      overdueOrderCount += 1;
      // Overdue dishes in the wok still need brief finishing & plating time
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
    activeOrderCount: storeActiveOrders.length,
    overdueOrderCount,
  };
}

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

const EMPTY_ARCHIVE: ArchivedReceipts = {};

function archivedTotals(archive: ArchivedReceipts, day: string, scope: StoreId | 'all') {
  let cents = 0;
  let count = 0;
  for (const [store, slots] of Object.entries(archive[day] ?? {})) {
    if (scope !== 'all' && scope !== store) continue;
    for (const slot of slots) {
      cents += slot.cents;
      count += slot.orders;
    }
  }
  return { count, cents };
}

function archiveFinalOrders(archive: ArchivedReceipts | undefined, evicted: Iterable<AdminOrder>) {
  let next: ArchivedReceipts | undefined;
  for (const order of evicted) {
    if (order.status !== '已完成') continue;
    const meta = getParsedOrderMeta(order);
    next ??= { ...archive };
    const day = next[meta.storeDay];
    const slots = day?.[order.storeId];
    const updatedSlots: ReceiptSlot[] = slots ? slots.slice() :
      Array.from({ length: 8 }, () => ({ orders: 0, cents: 0, portions: 0 }));
    const previous = updatedSlots[meta.bucketIdx8];
    updatedSlots[meta.bucketIdx8] = {
      orders: previous.orders + 1,
      cents: previous.cents + toCents(meta.totalNum),
      portions: previous.portions + meta.clampedPortionSum,
    };
    next[meta.storeDay] = { ...day, [order.storeId]: updatedSlots };
  }
  return next ?? archive;
}

function overviewOrderTotals(
  rollups: Map<StoreId, StoreOrderRollup>,
  storeFilter: StoreId | 'all',
  businessDay: string,
  archive: ArchivedReceipts,
) {
  const archived = archivedTotals(archive, businessDay, storeFilter);
  let validOrderCount = archived.count;
  let revenueCents = archived.cents;
  let pendingKitchenCount = 0;
  for (const [storeId, rollup] of rollups) {
    if (storeFilter !== 'all' && storeFilter !== storeId) continue;
    const receipts = rollup.dailyReceipts.get(businessDay);
    validOrderCount += receipts?.count ?? 0;
    revenueCents += receipts?.cents ?? 0;
    pendingKitchenCount += rollup.activeCount;
  }
  const totalRevenue = fromCents(revenueCents);
  const avgOrderValue = validOrderCount ? Math.round(revenueCents / validOrderCount / 10) / 10 : 0;
  return { totalRevenue, avgOrderValue, validOrderCount, pendingKitchenCount };
}

export function computeOverviewMetrics(
  dishes: AdminDish[],
  orders: AdminOrder[],
  members: MemberRecord[],
  storeFilter: StoreId | 'all',
  businessDay = storeBusinessDay(),
  archive = EMPTY_ARCHIVE,
): OverviewMetrics {
  const dishIdx = getDishCatalogIndex(dishes);
  const orderIdx = getOrderIndex(orders);
  const memberIdx = getMemberCatalogIndex(members);
  return getOrComputeWeakMemo(
    overviewMetricsMemoRoot,
    [dishIdx, orderIdx.wipToken, memberIdx, archive],
    `${businessDay}:${storeFilter}`,
    () => {

      const totalDishCount =
        storeFilter === 'all' ? dishIdx.totalCount : dishIdx.countByStore.get(storeFilter) ?? 0;
      const soldOutDishCount =
        storeFilter === 'all' ? dishIdx.soldOutCount : dishIdx.soldOutByStore.get(storeFilter) ?? 0;

      const memberBucket =
        storeFilter === 'all' ? memberIdx.all : memberIdx.byStore.get(storeFilter);
      const memberCount = memberBucket ? memberBucket.count : 0;
      const totalStoredBalance = memberBucket ? memberBucket.totalBalance : 0;
      const activeSaltPassCount = memberBucket ? memberBucket.activeSaltPassCount : 0;

      return {
        ...overviewOrderTotals(orderIdx.rollupsByStore, storeFilter, businessDay, archive),
        totalDishCount,
        soldOutDishCount,
        memberCount,
        totalStoredBalance: Math.round(totalStoredBalance * 100) / 100,
        activeSaltPassCount,
      };
    },
  );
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
  let totalCount = 0;
  let pendingAccept = 0;
  let cooking = 0;
  let readyForPickup = 0;
  let completed = 0;
  let cancelled = 0;
  let pendingDishQty = 0;
  let cookingDishQty = 0;
  let readyDishQty = 0;

  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    if (storeFilter !== 'all' && o.storeId !== storeFilter) continue;
    totalCount += 1;
    const st = o.status;
    if (st === '已完成') {
      completed += 1;
      continue;
    }
    if (st === '已取消') {
      cancelled += 1;
      continue;
    }
    let qtySum = 0;
    const items = o.items;
    for (let j = 0; j < items.length; j++) {
      qtySum += items[j].qty;
    }
    if (st === '待接单') {
      pendingAccept += 1;
      pendingDishQty += qtySum;
    } else if (st === '炒制中') {
      cooking += 1;
      cookingDishQty += qtySum;
    } else if (st === '待取餐') {
      readyForPickup += 1;
      readyDishQty += qtySum;
    }
  }

  return {
    totalCount,
    activeKitchenCount: pendingAccept + cooking + readyForPickup,
    pendingAccept,
    cooking,
    readyForPickup,
    completed,
    cancelled,
    pendingDishQty,
    cookingDishQty,
    readyDishQty,
  };
}

export const SALES_TREND_SLOTS = ['11h', '13h', '17h', '18h', '19h', '20h'] as const;

export interface DishSalesTrend {
  dishId: string;
  todayTotal: number;
  crossStoreTotal: number;
  showCrossStore: boolean;
  hourlySeries: number[];
  deltaPct: number;
}

function parseOrderHour(createdAt: string): number {
  return parseOrderHourFast(createdAt);
}

function mapHourToSlotIndex(hour: number): number {
  if (hour <= 12) return 0;
  if (hour <= 15) return 1;
  if (hour <= 17) return 2;
  if (hour === 18) return 3;
  if (hour === 19) return 4;
  return 5;
}

export function computeDishSalesTrends(
  dishes: AdminDish[],
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
): Record<string, DishSalesTrend> {
  const dishIdx = getDishCatalogIndex(dishes);
  const orderIdx = getOrderIndex(orders);
  return getOrComputeWeakMemo(
    dishSalesMemoRoot,
    [dishIdx, orderIdx.trafficToken],
    storeFilter,
    () => {
      const scopedDishes =
        storeFilter === 'all' ? dishes : dishIdx.byStore.get(storeFilter) ?? [];

      const liveByDish = new Map<string, number[]>();

      const accumulateFromStoreRollup = (storeId: StoreId, rollup: StoreOrderRollup) => {
        for (const entry of rollup.itemSlotSales.values()) {
          let matchedDish = entry.dishId ? dishIdx.byId.get(entry.dishId) : undefined;
          if (matchedDish && storeFilter !== 'all' && matchedDish.storeId !== storeFilter) {
            matchedDish = undefined;
          }
          if (!matchedDish) {
            matchedDish = dishIdx.byStoreAndName.get(`${storeId}\0${entry.name}`);
          }
          if (matchedDish) {
            let arr = liveByDish.get(matchedDish.id);
            if (!arr) {
              arr = [0, 0, 0, 0, 0, 0];
              liveByDish.set(matchedDish.id, arr);
            }
            const src = entry.slots;
            arr[0] += src[0];
            arr[1] += src[1];
            arr[2] += src[2];
            arr[3] += src[3];
            arr[4] += src[4];
            arr[5] += src[5];
          }
        }
      };

      if (storeFilter === 'all') {
        for (const [storeId, rollup] of orderIdx.rollupsByStore.entries()) {
          accumulateFromStoreRollup(storeId, rollup);
        }
      } else {
        const rollup = orderIdx.rollupsByStore.get(storeFilter);
        if (rollup) {
          accumulateFromStoreRollup(storeFilter, rollup);
        }
      }

      const singleTotalsByName = new Map<string, number>();
      const rawResult: Record<string, DishSalesTrend> = {};

      for (let i = 0; i < scopedDishes.length; i++) {
        const dish = scopedDishes[i];
        const hourlySeries = liveByDish.get(dish.id) ?? [0, 0, 0, 0, 0, 0];
        const earlyHalf = hourlySeries[0] + hourlySeries[1] + hourlySeries[2];
        const lateHalf = hourlySeries[3] + hourlySeries[4] + hourlySeries[5];
        const todayTotal = earlyHalf + lateHalf;
        const deltaPct =
          earlyHalf > 0
            ? Math.round(((lateHalf - earlyHalf) / earlyHalf) * 100)
            : lateHalf > 0
              ? 100
              : 0;

        singleTotalsByName.set(dish.name, (singleTotalsByName.get(dish.name) ?? 0) + todayTotal);
        rawResult[dish.id] = {
          dishId: dish.id,
          todayTotal,
          crossStoreTotal: todayTotal,
          showCrossStore: storeFilter === 'all',
          hourlySeries,
          deltaPct,
        };
      }

      if (storeFilter === 'all') {
        for (let i = 0; i < scopedDishes.length; i++) {
          const dish = scopedDishes[i];
          rawResult[dish.id].crossStoreTotal =
            singleTotalsByName.get(dish.name) ?? rawResult[dish.id].todayTotal;
        }
      }

      return rawResult;
    },
  );
}

export const THROUGHPUT_TIME_SLOTS = [
  { key: '11:00', label: '11:00' },
  { key: '12:00', label: '12:00' },
  { key: '14:00', label: '14:00' },
  { key: '17:00', label: '17:00' },
  { key: '18:00', label: '18:00' },
  { key: '19:00', label: '19:00' },
  { key: '20:00', label: '20:00' },
  { key: '21:00', label: '21:00+' },
] as const;

export const STORE_CHART_COLORS: Record<StoreId, string> = {
  'zigong-yan': '#6D2D17',
  'wenjiang-yazhouwan': '#B68B4C',
  'wenjiang-yuanzi': '#2E5A44',
  'wenjiang-shiliujing': '#B53226',
  'zigong-shiliujing': '#D97706',
};

export interface StoreThroughputSeriesMeta {
  storeId: StoreId;
  shortName: string;
  color: string;
  totalValue: number;
  peakTime: string;
  peakValue: number;
}

export interface StoreThroughputTrendResult {
  metric: 'portions' | 'orders';
  points: Array<Record<string, string | number>>;
  series: StoreThroughputSeriesMeta[];
  peakTimeLabel: string;
  peakTimeValue: number;
  totalValue: number;
}

function mapHourToThroughputBucketIndex(hour: number): number {
  if (hour <= 11) return 0;
  if (hour === 12) return 1;
  if (hour <= 15) return 2;
  if (hour <= 17) return 3;
  if (hour === 18) return 4;
  if (hour === 19) return 5;
  if (hour === 20) return 6;
  return 7;
}

export function computeStoreThroughputTrend(
  stores: StoreProfile[],
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
  archivedDay?: ArchivedReceipts[string],
): StoreThroughputTrendResult {
  const orderIdx = getOrderIndex(orders);
  return getOrComputeWeakMemo(
    throughputTrendMemoRoot,
    [stores, orderIdx.trafficToken, archivedDay ?? EMPTY_ARCHIVE],
    `${storeFilter}:${metric}`,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const ZERO_BUCKETS = [0, 0, 0, 0, 0, 0, 0, 0];

      const bucketsByStore = new Map<StoreId, number[]>();
      for (const store of targetStores) {
        const rollup = orderIdx.rollupsByStore.get(store.id);
        const live = rollup ? (metric === 'orders' ? rollup.buckets8Orders : rollup.buckets8Portions) : ZERO_BUCKETS;
        const archive = archivedDay?.[store.id];
        bucketsByStore.set(store.id, archive ? live.map((n, slot) => n + archive[slot][metric]) : live);
      }

  const points: Array<Record<string, string | number>> = THROUGHPUT_TIME_SLOTS.map(
    (slot, slotIdx) => {
      const point: Record<string, string | number> = {
        time: slot.label,
      };
      let slotTotal = 0;
      for (const store of targetStores) {
        const val = bucketsByStore.get(store.id)?.[slotIdx] ?? 0;
        point[store.id] = val;
        slotTotal += val;
      }
      point.total = slotTotal;
      return point;
    },
  );

  const series: StoreThroughputSeriesMeta[] = targetStores.map((store) => {
    const arr = bucketsByStore.get(store.id) ?? [];
    let peakValue = 0;
    let peakIdx = 0;
    let totalValue = 0;
    arr.forEach((v, idx) => {
      totalValue += v;
      if (v > peakValue) {
        peakValue = v;
        peakIdx = idx;
      }
    });
    return {
      storeId: store.id,
      shortName: store.shortName,
      color: STORE_CHART_COLORS[store.id] ?? '#B53226',
      totalValue,
      peakTime: THROUGHPUT_TIME_SLOTS[peakIdx]?.label ?? '18:00',
      peakValue,
    };
  });

  let peakTimeLabel: string = '18:00';
  let peakTimeValue = 0;
  let totalValue = 0;
  for (const pt of points) {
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

export interface ThroughputComparisonPoint {
  time: string;
  today: number;
  yesterday: number;
  delta: number;
  todayRevenue: number;
  yesterdayRevenue: number;
}

export interface StoreThroughputComparisonResult {
  scopeStoreId: StoreId | 'all';
  scopeLabel: string;
  metric: 'portions' | 'orders';
  points: ThroughputComparisonPoint[];
  todayTotal: number;
  yesterdayTotal: number;
  trafficDeltaPct: number | null;
  todayRevenue: number;
  yesterdayRevenue: number;
  revenueDeltaPct: number | null;
  todayPeakTime: string;
  todayPeakValue: number;
  yesterdayPeakTime: string;
  yesterdayPeakValue: number;
  surgeSummary: string;
}

// The live feed may retain yesterday's tickets. Prefer its latest version when an
// archived ticket has the same ID, including tickets cancelled since archiving.
export function selectReportingDays(orders: AdminOrder[], archive: AdminOrder[], businessDay: string) {
  return getOrComputeWeakMemo(
    reportingDaysMemoRoot,
    [getOrderIndex(orders).trafficToken, getOrderIndex(archive).trafficToken],
    businessDay,
    () => {
      const yesterday = new Date(Date.parse(businessDay + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
      const todayOrders: AdminOrder[] = [];
      const yesterdayOrders: AdminOrder[] = [];
      const seen = new Set<string>();
      for (const source of [orders, archive]) {
        for (const order of source) {
          if (seen.has(order.id)) continue;
          seen.add(order.id);
          const day = getParsedOrderMeta(order).storeDay;
          if (source === orders && day === businessDay) todayOrders.push(order);
          if (day === yesterday) yesterdayOrders.push(order);
        }
      }
      return { todayOrders, yesterdayOrders, yesterday };
    },
  );
}

export function computeStoreThroughputComparison(
  stores: StoreProfile[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
  archivedToday?: ArchivedReceipts[string],
  archivedYesterday?: ArchivedReceipts[string],
): StoreThroughputComparisonResult {
  const todayIdx = getOrderIndex(todayOrders);
  const yesterdayIdx = getOrderIndex(yesterdayOrders);
  return getOrComputeWeakMemo(
    throughputCompareMemoRoot,
    [stores, todayIdx.trafficToken, yesterdayIdx.trafficToken, archivedToday ?? EMPTY_ARCHIVE, archivedYesterday ?? EMPTY_ARCHIVE],
    `${storeFilter}:${metric}`,
    () => {
      const scopeLabel =
        storeFilter === 'all'
          ? '全部门店'
          : stores.find((s) => s.id === storeFilter)?.shortName ?? '当前门店';

      const todayBuckets = THROUGHPUT_TIME_SLOTS.map(() => ({ count: 0, revenue: 0 }));
      const yesterdayBuckets = THROUGHPUT_TIME_SLOTS.map(() => ({ count: 0, revenue: 0 }));

      const accumulateFromRollups = (
        rollups: Map<StoreId, StoreOrderRollup>,
        buckets: { count: number; revenue: number }[],
        archive?: ArchivedReceipts[string],
      ) => {
        for (const [storeId, slots] of Object.entries(archive ?? {})) {
          if (storeFilter !== 'all' && storeFilter !== storeId) continue;
          slots.forEach((slot, i) => {
            buckets[i].count += slot[metric];
            buckets[i].revenue += fromCents(slot.cents);
          });
        }
        if (storeFilter === 'all') {
          for (const rollup of rollups.values()) {
            const counts = metric === 'orders' ? rollup.buckets8Orders : rollup.buckets8Portions;
            for (let b = 0; b < 8; b++) {
              buckets[b].count += counts[b];
              buckets[b].revenue += rollup.buckets8Revenue[b];
            }
          }
        } else {
          const rollup = rollups.get(storeFilter);
          if (rollup) {
            const counts = metric === 'orders' ? rollup.buckets8Orders : rollup.buckets8Portions;
            for (let b = 0; b < 8; b++) {
              buckets[b].count += counts[b];
              buckets[b].revenue += rollup.buckets8Revenue[b];
            }
          }
        }
      };

      accumulateFromRollups(todayIdx.rollupsByStore, todayBuckets, archivedToday);
      accumulateFromRollups(yesterdayIdx.rollupsByStore, yesterdayBuckets, archivedYesterday);

  let todayTotal = 0;
  let yesterdayTotal = 0;
  let todayRevenue = 0;
  let yesterdayRevenue = 0;
  let todayPeakTime = '18:00';
  let todayPeakValue = 0;
  let yesterdayPeakTime = '18:00';
  let yesterdayPeakValue = 0;
  let maxSurgeSlot = '';
  let maxSurgeDelta = 0;

  const points: ThroughputComparisonPoint[] = THROUGHPUT_TIME_SLOTS.map((slot, idx) => {
    const tVal = todayBuckets[idx].count;
    const yVal = yesterdayBuckets[idx].count;
    const tRev = Math.round(todayBuckets[idx].revenue * 100) / 100;
    const yRev = Math.round(yesterdayBuckets[idx].revenue * 100) / 100;
    const delta = tVal - yVal;

    todayTotal += tVal;
    yesterdayTotal += yVal;
    todayRevenue += tRev;
    yesterdayRevenue += yRev;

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
      todayRevenue: tRev,
      yesterdayRevenue: yRev,
    };
  });

  todayRevenue = Math.round(todayRevenue * 100) / 100;
  yesterdayRevenue = Math.round(yesterdayRevenue * 100) / 100;

  const trafficDeltaPct =
    yesterdayTotal > 0
      ? Math.round(((todayTotal - yesterdayTotal) / yesterdayTotal) * 100)
      : null;
  const revenueDeltaPct =
    yesterdayRevenue > 0
      ? Math.round(((todayRevenue - yesterdayRevenue) / yesterdayRevenue) * 100)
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

export type ForecastPrepPriority = 'urgent' | 'high' | 'normal' | 'low';
export type ForecastUncertaintyLevel = 'low' | 'medium' | 'high';
export type LongCycleBaselineMode = 'lastWeek' | 'lastYear';

export interface ThroughputForecastPoint {
  hour: number;
  time: string;
  actual: number | null;
  forecast: number | null;
  historical: number;
  lastWeekBaseline: number;
  lastYearBaseline: number;
  isForecastWindow: boolean;
  confidenceLower: number | null;
  confidenceUpper: number | null;
  confidenceRange: [number, number] | null;
  volatilityPct?: number;
  uncertaintyLevel?: ForecastUncertaintyLevel;
  uncertaintyLabel?: string;
  prepPriority?: ForecastPrepPriority;
  prepPriorityLabel?: string;
  prepActionHint?: string;
}

export interface PrepStockTarget {
  name: string;
  suggestedQty: number;
}

export interface StoreThroughputForecastResult {
  scopeStoreId: StoreId | 'all';
  scopeLabel: string;
  metric: 'portions' | 'orders';
  anchorHour: number;
  anchorTimeLabel: string;
  horizonLabel: string;
  points: ThroughputForecastPoint[];
  forecast4hTotal: number;
  peakForecastTime: string;
  peakForecastValue: number;
  momentumPct: number;
  historicalVolatilityPct: number;
  highUncertaintyTimes: string[];
  lastWeekTotal: number;
  lastYearTotal: number;
  vsLastWeekPct: number;
  vsLastYearPct: number;
  prepTargets: PrepStockTarget[];
  prepSummary: string;
}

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

export function computeThroughputForecast(
  stores: StoreProfile[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  metric: 'portions' | 'orders' = 'portions',
  anchorHourOverride?: number,
): StoreThroughputForecastResult {
  const anchorKey = typeof anchorHourOverride === 'number' ? String(anchorHourOverride) : 'auto';
  const todayIdx = getOrderIndex(todayOrders);
  const yesterdayIdx = getOrderIndex(yesterdayOrders);
  return getOrComputeWeakMemo(
    throughputForecastMemoRoot,
    [stores, todayIdx.trafficToken, yesterdayIdx.trafficToken],
    `${storeFilter}:${metric}:${anchorKey}`,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const scopeLabel =
        storeFilter === 'all'
          ? '全部门店'
          : targetStores[0]?.shortName ?? '当前门店';

      const scopedYesterday =
        storeFilter === 'all'
          ? yesterdayIdx.validEntries
          : yesterdayIdx.validByStore.get(storeFilter) ?? [];

      const todayByHour: Record<number, number> = {};
      const yesterdayByHour: Record<number, number> = {};
      for (const h of FORECAST_HOURS) {
        todayByHour[h] = 0;
        yesterdayByHour[h] = 0;
      }

      let maxObservedHour = 18;
      let hasTodayHour = false;
      if (storeFilter === 'all') {
        for (const rollup of todayIdx.rollupsByStore.values()) {
          const src = metric === 'orders' ? rollup.hours12Orders : rollup.hours12Portions;
          for (let i = 0; i < 12; i++) {
            todayByHour[11 + i] += src[i];
          }
          if (rollup.hasObservedHour && (!hasTodayHour || rollup.maxObservedHour > maxObservedHour)) {
            maxObservedHour = rollup.maxObservedHour;
            hasTodayHour = true;
          }
        }
        for (const rollup of yesterdayIdx.rollupsByStore.values()) {
          const src = metric === 'orders' ? rollup.hours12Orders : rollup.hours12Portions;
          for (let i = 0; i < 12; i++) {
            yesterdayByHour[11 + i] += src[i];
          }
        }
      } else {
        const tRollup = todayIdx.rollupsByStore.get(storeFilter);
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
        const yRollup = yesterdayIdx.rollupsByStore.get(storeFilter);
        if (yRollup) {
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
  for (const h of FORECAST_HOURS) {
    if (h <= anchorHour) {
      todayUpToAnchor += todayByHour[h] ?? 0;
      yesterdayUpToAnchor += yesterdayByHour[h] ?? 0;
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

  // Measure historical throughput volatility from curve residuals + intraday drift
  const histTotal = FORECAST_HOURS.reduce((s, h) => s + (yesterdayByHour[h] ?? 0), 0);
  const curveTotal = FORECAST_HOURS.reduce((s, h) => s + (DINING_SERVICE_CURVE[h] ?? 0), 0);

  let histResidualVol = 0.28;
  if (histTotal > 0 && curveTotal > 0) {
    let sqErrSum = 0;
    let activeValSum = 0;
    let activeHours = 0;
    for (const h of FORECAST_HOURS) {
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
  for (const h of FORECAST_HOURS) {
    if (h > anchorHour) continue;
    const tVal = todayByHour[h] ?? 0;
    const yExpected = (yesterdayByHour[h] ?? 0) * blendedMomentum;
    if (tVal > 0 || yExpected > 0) {
      intradayDriftSum += Math.abs(tVal - yExpected) / Math.max(1, Math.max(tVal, yExpected));
      intradaySlots += 1;
    }
  }
  const intradayVol = intradaySlots > 0 ? intradayDriftSum / intradaySlots : 0.22;

  const baseVolatility =
    scopedYesterday.length === 0
      ? 0.34
      : Math.min(0.48, Math.max(0.12, 0.52 * histResidualVol + 0.28 * intradayVol + 0.06));
  const historicalVolatilityPct = Math.round(baseVolatility * 100);

  const scopedCapacity = Math.max(
    4,
    targetStores.reduce((s, st) => s + (st.kitchenCapacity > 0 ? st.kitchenCapacity : 8), 0),
  );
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

  // Long-cycle baseline multipliers (weekly weekday rhythm & YoY seasonal cadence)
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
    const blendedBase = ySmooth > 0 ? 0.62 * ySmooth + 0.38 * curveExpected : 0.72 * curveExpected;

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

  const points: ThroughputForecastPoint[] = FORECAST_HOURS.filter(
    (h) => h <= anchorHour + 4,
  ).map((h) => {
    const time = `${String(h).padStart(2, '0')}:00`;
    const historical = yesterdayByHour[h] ?? 0;
    const { lastWeekBaseline, lastYearBaseline } = computeLongCycleAtHour(h);
    lastWeekTotal += lastWeekBaseline;
    lastYearTotal += lastYearBaseline;

    if (h < anchorHour) {
      return {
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
      };
    }

    if (h === anchorHour) {
      const anchorVal = todayByHour[h] ?? 0;
      return {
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
      };
    }

    // Future 4-hour horizon: combine historical hourly curve + intraday momentum + service decay
    const step = h - anchorHour; // 1..4
    const yCurr = yesterdayByHour[h] ?? 0;
    const yPrev = yesterdayByHour[h - 1] ?? 0;
    const yNext = yesterdayByHour[Math.min(22, h + 1)] ?? 0;
    const yesterdaySmooth = 0.65 * yCurr + 0.25 * yPrev + 0.1 * yNext;
    const priorVal =
      ((DINING_SERVICE_CURVE[h] ?? 0.2) / Math.max(0.1, anchorWeight)) *
      anchorPriorScale;
    const baseExpected =
      yesterdaySmooth > 0
        ? 0.6 * yesterdaySmooth + 0.4 * priorVal
        : 0.78 * priorVal;
    const horizonDamping = 1 - 0.05 * (step - 1);
    const predicted = Math.max(
      0,
      Math.round(baseExpected * blendedMomentum * horizonDamping),
    );

    // Slot-level historical volatility & confidence interval bounds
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
    const horizonGrowth = 1 + 0.15 * (step - 1); // widens with forecast distance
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

    return {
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
    };
  });

  // Compute top prep dishes in O(uniqueDishes) using pre-aggregated dish rollups
  const dishScoreMap = new Map<string, number>();
  const addAggregatedDishCounts = (
    qtyByName: Map<string, number> | undefined,
    qtyByHourAndName: Map<number, Map<string, number>> | undefined,
    weight: number,
  ) => {
    if (!qtyByName || !qtyByHourAndName) return;
    for (const [name, totalQty] of qtyByName.entries()) {
      if (totalQty <= 0) continue;
      let futureQty = 0;
      for (let h = anchorHour + 1; h <= anchorHour + 4; h++) {
        futureQty += qtyByHourAndName.get(h)?.get(name) ?? 0;
      }
      const normalQty = totalQty - futureQty;
      const contrib = normalQty * weight + futureQty * (weight * 1.5);
      dishScoreMap.set(name, (dishScoreMap.get(name) ?? 0) + contrib);
    }
  };

  if (storeFilter === 'all') {
    addAggregatedDishCounts(
      yesterdayIdx.allDishQtyByName,
      yesterdayIdx.allDishQtyByHourAndName,
      1.0,
    );
    addAggregatedDishCounts(todayIdx.allDishQtyByName, todayIdx.allDishQtyByHourAndName, 1.2);
  } else {
    const yRollup = yesterdayIdx.rollupsByStore.get(storeFilter);
    const tRollup = todayIdx.rollupsByStore.get(storeFilter);
    addAggregatedDishCounts(yRollup?.dishQtyByName, yRollup?.dishQtyByHourAndName, 1.0);
    addAggregatedDishCounts(tRollup?.dishQtyByName, tRollup?.dishQtyByHourAndName, 1.2);
  }

  const sortedDishes = Array.from(dishScoreMap.entries()).sort(
    (a, b) => Math.round(b[1] * 1e6) - Math.round(a[1] * 1e6),
  );
  const totalDishWeight = sortedDishes.reduce((s, [, v]) => s + v, 0);
  const portionFactor = metric === 'orders' ? 2.4 : 1;
  const targetPrepPool = Math.max(3, Math.round(forecast4hTotal * portionFactor * 0.75));
  const prepTargets: PrepStockTarget[] = sortedDishes.slice(0, 3).map(([name, score]) => ({
    name,
    suggestedQty: Math.max(
      1,
      Math.round((score / Math.max(1, totalDishWeight)) * targetPrepPool),
    ),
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

export interface AiStockingDishCalculation {
  storeId: StoreId;
  storeShortName: string;
  peakTimeLabel: string;
  peakVolume: number;
  forecast4hPortions: number;
  kitchenCapacity: number;
  peakPressurePct: number;
  priorityLabel: string;
  signatureShareFactorPct: number;
  signatureVolumeTarget: number;
  todayOrderQty: number;
  yesterdayOrderQty: number;
  orderAffinityScore: number;
  signatureBoost: number;
  priceWeight: number;
  dishWeight: number;
  storeTotalWeight: number;
  sharePct: number;
  bufferRatioPct: number;
  costRatePct: number;
  formulaSummary: string;
}

export interface AiStockingDishEstimate {
  dishId: string;
  dishName: string;
  category: DishCategory;
  tag: string;
  unitPrice: number;
  predictedPortions: number;
  safetyBufferPortions: number;
  recommendedRestockQty: number;
  estimatedCost: number;
  sharePct: number;
  priority: RestockPriority;
  calculation: AiStockingDishCalculation;
}

export interface AiStockingStorePlan {
  storeId: StoreId;
  storeName: string;
  shortName: string;
  peakTimeLabel: string;
  peakVolume: number;
  forecast4hPortions: number;
  kitchenCapacity: number;
  priority: RestockPriority;
  priorityLabel: string;
  totalPredictedPortions: number;
  totalRestockPortions: number;
  estimatedCost: number;
  dishes: AiStockingDishEstimate[];
}

export interface AiStockingPlanResult {
  scopeStoreId: StoreId | 'all';
  scopeLabel: string;
  horizonLabel: string;
  peakTimeLabel: string;
  peakVolume: number;
  totalPredictedPortions: number;
  totalRestockPortions: number;
  estimatedTotalCost: number;
  storePlans: AiStockingStorePlan[];
}

export function computeAiStockingPlan(
  stores: StoreProfile[],
  dishes: AdminDish[],
  todayOrders: AdminOrder[],
  yesterdayOrders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  anchorHourOverride?: number,
): AiStockingPlanResult {
  const anchorKey = typeof anchorHourOverride === 'number' ? String(anchorHourOverride) : 'auto';
  const dishIdx = getDishCatalogIndex(dishes);
  const todayIdx = getOrderIndex(todayOrders);
  const yesterdayIdx = getOrderIndex(yesterdayOrders);
  return getOrComputeWeakMemo(
    aiStockingPlanMemoRoot,
    [stores, dishIdx, todayIdx.trafficToken, yesterdayIdx.trafficToken],
    `${storeFilter}:${anchorKey}`,
    () => {
      const overallForecast = computeThroughputForecast(
        stores,
        todayOrders,
        yesterdayOrders,
        storeFilter,
        'portions',
        anchorHourOverride,
      );
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);

      const storePlans: AiStockingStorePlan[] = targetStores.map((store) => {
        const storeForecast =
          targetStores.length === 1 && storeFilter === store.id
            ? overallForecast
            : computeThroughputForecast(
                stores,
                todayOrders,
                yesterdayOrders,
                store.id,
                'portions',
                overallForecast.anchorHour,
              );

        const storeDishes = dishIdx.byStoreAvailable.get(store.id) ?? [];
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

        // O(1) lookup from pre-aggregated store rollups (zero order/item scanning)
        const todayQtyByKey = todayIdx.rollupsByStore.get(store.id)?.dishQtyByKey;
        const yesterdayQtyByKey = yesterdayIdx.rollupsByStore.get(store.id)?.dishQtyByKey;

        const rankedCandidates = candidateDishes
          .map((dish) => {
            const todayOrderQty = todayQtyByKey
              ? Math.max(todayQtyByKey.get(dish.id) ?? 0, todayQtyByKey.get(dish.name) ?? 0)
              : 0;
            const yesterdayOrderQty = yesterdayQtyByKey
              ? Math.max(yesterdayQtyByKey.get(dish.id) ?? 0, yesterdayQtyByKey.get(dish.name) ?? 0)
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

    // Core signature dishes typically account for ~72% of peak-window portions; ensure meaningful floor >= candidate count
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
      ({ dish, todayOrderQty, yesterdayOrderQty, orderAffinity, signatureBoost, priceWeight, weight }) => {
        const share = totalWeight > 0 ? weight / totalWeight : 1 / Math.max(1, rankedCandidates.length);
        const sharePct = Math.round(share * 100);
        const predictedPortions = Math.max(1, Math.round(signatureVolumeTarget * share));
        const safetyBufferPortions = Math.max(1, Math.ceil(predictedPortions * bufferRatio));
        const recommendedRestockQty = predictedPortions + safetyBufferPortions;
        // Culinary ingredient prep cost estimated at ~38% of menu price
        const costRatePct = 38;
        const estimatedCost = Math.round(dish.price * (costRatePct / 100) * recommendedRestockQty);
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

export interface HourlyEfficiencyBucket {
  hourLabel: string;
  orderCount: number;
  avgMinutes: number;
}

export interface StoreEfficiencySummary {
  scopeStoreId: StoreId | 'all';
  overallAvgMinutes: number;
  peakWindow: string;
  peakAlertLevel: 'high' | 'watch' | 'normal';
  alertMessage: string;
  overThresholdCount: number;
  stores: StoreEfficiencyRow[];
  hourlyBreakdown: HourlyEfficiencyBucket[];
}

export function computeStoreEfficiencyInsights(
  stores: StoreProfile[],
  orders: AdminOrder[],
  storeFilter: StoreId | 'all' = 'all',
  dishesCatalog?: AdminDish[],
): StoreEfficiencySummary {
  const orderIdx = getOrderIndex(orders);
  return getOrComputeWeakMemo(
    efficiencyMemoRoot,
    [stores, orderIdx.wipToken, dishesCatalog ?? EMPTY_DISH_REF],
    storeFilter,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const validEntries =
        storeFilter === 'all'
          ? orderIdx.validEntries
          : orderIdx.validByStore.get(storeFilter) ?? [];

      const hourLoad = new Map<number, number>();
      const hourDurations = new Map<number, { sum: number; count: number }>();

      for (let i = 0; i < validEntries.length; i++) {
        const entry = validEntries[i];
        const weight = 1 + entry.rawPortionSum * 0.25;
        hourLoad.set(entry.hour, (hourLoad.get(entry.hour) ?? 0) + weight);
      }
      let topHour = 18;
      let topHourScore = 0;
      for (const [h, score] of hourLoad.entries()) {
        if (score > topHourScore) {
          topHour = h;
          topHourScore = score;
        }
      }
      const peakWindow = `${String(topHour).padStart(2, '0')}:00–${String(topHour + 1).padStart(2, '0')}:00`;

      const rows: StoreEfficiencyRow[] = targetStores.map((store) => {
        const storeEntries = orderIdx.validByStore.get(store.id) ?? [];
        let activeCount = 0;
        let completedCount = 0;
        const storeHours = new Map<number, number>();

        for (let i = 0; i < storeEntries.length; i++) {
          const entry = storeEntries[i];
          const st = entry.order.status;
          if (st === '待接单' || st === '炒制中') activeCount += 1;
          else if (st === '待取餐' || st === '已完成') completedCount += 1;
          storeHours.set(entry.hour, (storeHours.get(entry.hour) ?? 0) + 1);
        }

        const capacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
        const queuePressureMins =
          (Math.max(0, activeCount - 1) * Math.round((20 / capacity) * 10)) / 10;

        let durationSum = 0;
        for (let i = 0; i < storeEntries.length; i++) {
          const entry = storeEntries[i];
          const o = entry.order;
          const baseRecorded =
            estimateOrderCriticalPathMinutes(o, dishesCatalog) + (o.status === '待接单' ? 3 : 0);
          const isPending = o.status === '待接单' || o.status === '炒制中';
          const totalMins = isPending
            ? Math.round((baseRecorded + queuePressureMins) * 10) / 10
            : baseRecorded;
          durationSum += totalMins;
          const bucket = hourDurations.get(entry.hour);
          if (bucket) {
            bucket.sum += totalMins;
            bucket.count += 1;
          } else {
            hourDurations.set(entry.hour, { sum: totalMins, count: 1 });
          }
        }

        const avgProcessMinutes =
          storeEntries.length > 0
            ? Math.round((durationSum / storeEntries.length) * 10) / 10
            : 0;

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

      const hourlyBreakdown: HourlyEfficiencyBucket[] = Array.from(hourDurations.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([h, agg]) => ({
          hourLabel: `${String(h).padStart(2, '0')}:00`,
          orderCount: agg.count,
          avgMinutes: Math.round((agg.sum / agg.count) * 10) / 10,
        }));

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
        highCount > 0 || topHourScore >= 5.5
          ? 'high'
          : watchCount > 0 || topHourScore >= 3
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
  businessDay = storeBusinessDay(),
  archive = EMPTY_ARCHIVE,
): StoreSummaryRow[] {
  const dishIdx = getDishCatalogIndex(dishes);
  const orderIdx = getOrderIndex(orders);
  return getOrComputeWeakMemo(
    storeSummariesMemoRoot,
    [stores, dishIdx, orderIdx.wipToken, archive],
    businessDay,
    () => {
      return stores.map((store) => {
        const rollup = orderIdx.rollupsByStore.get(store.id);
        return {
          store,
          dishCount: dishIdx.countByStore.get(store.id) ?? 0,
          soldOutCount: dishIdx.soldOutByStore.get(store.id) ?? 0,
          activeOrders: rollup ? rollup.activeCount + rollup.waitPickupCount : 0,
          completedOrders: rollup ? rollup.completedCount - rollup.waitPickupCount : 0,
          revenue: fromCents((rollup?.dailyReceipts.get(businessDay)?.cents ?? 0) + archivedTotals(archive, businessDay, store.id).cents),
        };
      });
    },
  );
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

export interface ForecastSlotDispatchItem {
  storeId: StoreId;
  storeName: string;
  shortName: string;
  priority: RestockPriority;
  priorityLabel: string;
  isAnomalyLinked: boolean;
  anomalyReason: string;
  currentLoadPct: number;
  projectedLoadPct: number;
  slotForecastPortions: number;
  confidenceUpperPortions: number;
  activeOrderCount: number;
  recommendedAction: string;
}

export interface ForecastSlotDispatchPlan {
  targetHour: number;
  timeLabel: string;
  isForecastWindow: boolean;
  linkedAnomalyStoreIds: StoreId[];
  anomalyCount: number;
  items: ForecastSlotDispatchItem[];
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
  const anchorKey = typeof anchorHourOverride === 'number' ? String(anchorHourOverride) : 'auto';
  const todayIdx = getOrderIndex(todayOrders);
  const yesterdayIdx = getOrderIndex(yesterdayOrders);
  return getOrComputeWeakMemo(
    forecastSlotDispatchMemoRoot,
    [stores, todayIdx.wipToken, yesterdayIdx.trafficToken],
    `${targetHour}:${storeFilter}:${overloadThresholdPct}:${anchorKey}`,
    () => {
      const targetStores =
        storeFilter === 'all' ? stores : stores.filter((s) => s.id === storeFilter);
      const overallForecast = computeThroughputForecast(
        stores,
        todayOrders,
        yesterdayOrders,
        storeFilter,
        'portions',
        anchorHourOverride,
      );
      const anchorHour = overallForecast.anchorHour;
      const clampedHour = Math.max(anchorHour, Math.min(anchorHour + 4, Math.round(targetHour)));
      const timeLabel = `${String(clampedHour).padStart(2, '0')}:00`;
      const step = Math.max(0, clampedHour - anchorHour);
      const carryoverDecay = Math.max(0.25, 1 - 0.22 * step);

      const heatmapRows = computeStoreHeatmap(stores, todayOrders, overloadThresholdPct);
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
            : computeThroughputForecast(
                stores,
                todayOrders,
                yesterdayOrders,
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
        const projectedOverload = projectedLoadPct >= overloadThresholdPct;
        const highBandRisk =
          slotForecastPortions >= 2 &&
          confidenceUpperPortions >= Math.max(3, Math.round(capacity * 0.55));
        const projectedElevated = projectedLoadPct >= Math.round(overloadThresholdPct * 0.55);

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
            : `${timeLabel} 预计冲高至 ${projectedLoadPct}%（超阈值 ${overloadThresholdPct}%）`;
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

      const linkedAnomalyStoreIds = items.filter((it) => it.isAnomalyLinked).map((it) => it.storeId);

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

const MAX_ORDERS_RETAINED = 2000;

/**
 * Keeps active/pending kitchen orders intact while bounding total retained orders across long shifts.
 */
function partitionOrdersAfterInsert(orders: AdminOrder[]): { orders: AdminOrder[]; evicted: AdminOrder[] } {
  if (orders.length <= MAX_ORDERS_RETAINED) return { orders, evicted: [] };
  const active: AdminOrder[] = [];
  const terminal: AdminOrder[] = [];
  for (const o of orders) {
    if (o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐') {
      active.push(o);
    } else {
      terminal.push(o);
    }
  }
  const allowedTerminal = Math.max(0, MAX_ORDERS_RETAINED - active.length);
  return {
    orders: [...active, ...terminal.slice(0, allowedTerminal)],
    evicted: terminal.slice(allowedTerminal),
  };
}

export function retainOrdersAfterInsert(orders: AdminOrder[]) {
  const retained = partitionOrdersAfterInsert(orders);
  return { orders: retained.orders, evictedOrderIds: retained.evicted.map(order => order.id) };
}

export function applyOrderRetention(snapshot: AdminSnapshot, orders: AdminOrder[]) {
  const retained = partitionOrdersAfterInsert(orders);
  const evictedOrderIds = retained.evicted.map(order => order.id);
  if (!evictedOrderIds.length) return { snapshot: { ...snapshot, orders: retained.orders }, evictedOrderIds };
  const removed = new Set(evictedOrderIds);
  const archivedReceipts = archiveFinalOrders(snapshot.archivedReceipts, retained.evicted);
  const yesterdayOrders = snapshot.yesterdayOrders?.filter(order => !removed.has(order.id));
  return {
    snapshot: { ...snapshot, orders: retained.orders, yesterdayOrders, archivedReceipts },
    evictedOrderIds,
  };
}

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

/**
 * Applies a compact SSE delta patch directly to the client's AdminSnapshot,
 * eliminating full-database HTTP refetches across all connected store terminals.
 */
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
  if (patch.dishesUpsert && patch.dishesUpsert.length > 0) {
    ensureCopy();
    const map = new Map(patch.dishesUpsert.map((d) => [d.id, d]));
    const matched = new Set<string>();
    const updated = next.dishes.map((d) => {
      const replacement = map.get(d.id);
      if (replacement) {
        matched.add(d.id);
        return replacement;
      }
      return d;
    });
    const added = patch.dishesUpsert.filter((d) => !matched.has(d.id));
    next.dishes = added.length > 0 ? [...added, ...updated] : updated;
  }
  if (patch.dishDeleteId) {
    ensureCopy();
    next.dishes = next.dishes.filter((d) => d.id !== patch.dishDeleteId);
  }
  if (patch.orderUpsert) {
    ensureCopy();
    const updated = upsertById(next.orders, patch.orderUpsert);
    // Old WAL records only carry the upsert. Reapply the original active-first
    // retention order on insert; ordinary status updates never trigger eviction.
    if (updated.length > next.orders.length) next = applyOrderRetention(next, updated).snapshot;
    else next.orders = updated;
  }
  if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
    ensureCopy();
    const map = new Map(patch.ordersUpsert.map((o) => [o.id, o]));
    const matched = new Set<string>();
    const updated = next.orders.map((o) => {
      const replacement = map.get(o.id);
      if (replacement) {
        matched.add(o.id);
        return replacement;
      }
      return o;
    });
    const added = patch.ordersUpsert.filter((o) => !matched.has(o.id));
    next.orders = added.length > 0 ? [...added, ...updated] : updated;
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
// True O(1) Store-Partitioned Incremental Analytics Projection Engine
// ============================================================================

export interface IncrementalAnalyticsState {
  analyticsEpoch: number;
  archivedReceipts: ArchivedReceipts;
  todayOrdersById: Map<string, AdminOrder>;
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
  if (meta.isCancelled) return;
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
    state.dishCrossStoreTotalByName.set(
      matched.name,
      (state.dishCrossStoreTotalByName.get(matched.name) ?? 0) + qty,
    );
  }
}

export function createIncrementalAnalyticsState(
  snapshot: Pick<AdminSnapshot, 'stores' | 'dishes' | 'orders' | 'yesterdayOrders' | 'members'>,
): IncrementalAnalyticsState {
  const { archivedReceipts }: Partial<AdminSnapshot> = snapshot;
  const state: IncrementalAnalyticsState = {
    analyticsEpoch: 0,
    archivedReceipts: archivedReceipts ?? EMPTY_ARCHIVE,
    todayOrdersById: new Map(),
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
  };

  for (let i = 0; i < snapshot.dishes.length; i++) {
    const d = snapshot.dishes[i];
    if (!state.dishById.has(d.id)) state.dishById.set(d.id, d);
    const snKey = `${d.storeId}\0${d.name}`;
    if (!state.dishByStoreAndName.has(snKey)) state.dishByStoreAndName.set(snKey, d);
    state.dishTotalByStore.set(d.storeId, (state.dishTotalByStore.get(d.storeId) ?? 0) + 1);
    if (!d.available) {
      state.dishSoldOutByStore.set(d.storeId, (state.dishSoldOutByStore.get(d.storeId) ?? 0) + 1);
    }
  }

  for (let i = 0; i < snapshot.orders.length; i++) {
    const o = snapshot.orders[i];
    state.todayOrdersById.set(o.id, o);
    const meta = getParsedOrderMeta(o);
    if (!meta.isCancelled) {
      let rollup = state.todayRollupByStore.get(o.storeId);
      if (!rollup) {
        rollup = createEmptyStoreOrderRollup();
        state.todayRollupByStore.set(o.storeId, rollup);
      }
      accumulateOrderIntoRollup(rollup, o, meta, 1);
      applyOrderDishSalesContribution(state, o, meta, 1);
    }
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
      accumulateOrderIntoRollup(rollup, o, meta, 1);
    }
  }

  for (let i = 0; i < snapshot.members.length; i++) {
    const m = snapshot.members[i];
    state.memberById.set(m.id, m);
    let bucket = state.memberSummaryByStore.get(m.homeStoreId);
    if (!bucket) {
      bucket = { count: 0, totalBalance: 0, activeSaltPassCount: 0 };
      state.memberSummaryByStore.set(m.homeStoreId, bucket);
    }
    bucket.count += 1;
    bucket.totalBalance += m.balance;
    if (m.activePlan !== null) bucket.activeSaltPassCount += 1;
  }

  return state;
}

function upsertDishInIncrementalState(state: IncrementalAnalyticsState, nextDish: AdminDish): boolean {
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
 * Applies a SnapshotDeltaPatch in O(1) per affected entity (no full-array rescans).
 * Short-circuits when an order update only mutates non-analytical fields (urgeCount, lastUrgedAt, note).
 */
export function applyDeltaToIncrementalAnalytics(
  state: IncrementalAnalyticsState,
  patch: SnapshotDeltaPatch,
): void {
  let analyticsChanged = false;

  if (patch.dishUpsert) {
    if (upsertDishInIncrementalState(state, patch.dishUpsert)) analyticsChanged = true;
  }
  if (patch.dishesUpsert && patch.dishesUpsert.length > 0) {
    for (let i = 0; i < patch.dishesUpsert.length; i++) {
      if (upsertDishInIncrementalState(state, patch.dishesUpsert[i])) analyticsChanged = true;
    }
  }
  if (patch.dishDeleteId) {
    const prevDish = state.dishById.get(patch.dishDeleteId);
    if (prevDish) {
      analyticsChanged = true;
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
    }
  }

  const subtractOrder = (order: AdminOrder) => {
    const meta = getParsedOrderMeta(order);
    if (meta.isCancelled) return;
    const rollup = state.todayRollupByStore.get(order.storeId);
    if (rollup) accumulateOrderIntoRollup(rollup, order, meta, -1);
    applyOrderDishSalesContribution(state, order, meta, -1);
  };

  const upsertOrderInIncrementalState = (nextOrder: AdminOrder) => {
    const prevOrder = state.todayOrdersById.get(nextOrder.id);
    if (prevOrder && hasSameOrderWipSignature(prevOrder, nextOrder)) {
      // Short-circuit: non-analytical metadata change (urgeCount, lastUrgedAt, note, acceptedAtIso)
      state.todayOrdersById.set(nextOrder.id, nextOrder);
      return;
    }
    if (prevOrder && isPureNonCancelledWipTransition(prevOrder, nextOrder)) {
      // Fast WIP-only transition: update only status counters without touching sales or traffic buckets
      const rollup = state.todayRollupByStore.get(nextOrder.storeId);
      if (rollup) {
        const prevMeta = getParsedOrderMeta(prevOrder);
        const nextMeta = getParsedOrderMeta(nextOrder);
        accumulateOrderWipOnlyIntoRollup(rollup, prevOrder, prevMeta, -1);
        accumulateOrderWipOnlyIntoRollup(rollup, nextOrder, nextMeta, 1);
      }
      state.todayOrdersById.set(nextOrder.id, nextOrder);
      analyticsChanged = true;
      return;
    }
    if (prevOrder) subtractOrder(prevOrder);
    state.todayOrdersById.set(nextOrder.id, nextOrder);
    const nextMeta = getParsedOrderMeta(nextOrder);
    if (!nextMeta.isCancelled) {
      let nextRollup = state.todayRollupByStore.get(nextOrder.storeId);
      if (!nextRollup) {
        nextRollup = createEmptyStoreOrderRollup();
        state.todayRollupByStore.set(nextOrder.storeId, nextRollup);
      }
      accumulateOrderIntoRollup(nextRollup, nextOrder, nextMeta, 1);
      applyOrderDishSalesContribution(state, nextOrder, nextMeta, 1);
    }
    analyticsChanged = true;
  };

  if (patch.orderUpsert) {
    upsertOrderInIncrementalState(patch.orderUpsert);
  }
  if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
    for (let i = 0; i < patch.ordersUpsert.length; i++) {
      upsertOrderInIncrementalState(patch.ordersUpsert[i]);
    }
  }

  if (patch.evictedOrderIds?.length) {
    const evictedOrders: AdminOrder[] = [];
    for (const id of patch.evictedOrderIds) {
      const evicted = state.todayOrdersById.get(id);
      if (evicted) {
        evictedOrders.push(evicted);
        subtractOrder(evicted);
        state.todayOrdersById.delete(id);
        analyticsChanged = true;
      }
    }
    state.archivedReceipts = archiveFinalOrders(state.archivedReceipts, evictedOrders) ?? EMPTY_ARCHIVE;
  }

  if (patch.memberUpsert) {
    const nextMember = patch.memberUpsert;
    const prevMember = state.memberById.get(nextMember.id);
    if (
      prevMember &&
      prevMember.homeStoreId === nextMember.homeStoreId &&
      prevMember.balance === nextMember.balance &&
      (prevMember.activePlan !== null) === (nextMember.activePlan !== null)
    ) {
      state.memberById.set(nextMember.id, nextMember);
    } else {
      if (prevMember) {
        const prevBucket = state.memberSummaryByStore.get(prevMember.homeStoreId);
        if (prevBucket) {
          prevBucket.count = Math.max(0, prevBucket.count - 1);
          prevBucket.totalBalance -= prevMember.balance;
          if (prevMember.activePlan !== null) {
            prevBucket.activeSaltPassCount = Math.max(0, prevBucket.activeSaltPassCount - 1);
          }
        }
      }
      state.memberById.set(nextMember.id, nextMember);
      let nextBucket = state.memberSummaryByStore.get(nextMember.homeStoreId);
      if (!nextBucket) {
        nextBucket = { count: 0, totalBalance: 0, activeSaltPassCount: 0 };
        state.memberSummaryByStore.set(nextMember.homeStoreId, nextBucket);
      }
      nextBucket.count += 1;
      nextBucket.totalBalance += nextMember.balance;
      if (nextMember.activePlan !== null) {
        nextBucket.activeSaltPassCount += 1;
      }
      analyticsChanged = true;
    }
  }

  if (analyticsChanged) {
    state.analyticsEpoch += 1;
  }
}

export function projectIncrementalOverviewMetrics(
  state: IncrementalAnalyticsState,
  storeFilter: StoreId | 'all',
  businessDay = storeBusinessDay(),
): OverviewMetrics {
  let totalDishCount = 0;
  let soldOutDishCount = 0;
  if (storeFilter === 'all') {
    for (const c of state.dishTotalByStore.values()) totalDishCount += c;
    for (const s of state.dishSoldOutByStore.values()) soldOutDishCount += s;
  } else {
    totalDishCount = state.dishTotalByStore.get(storeFilter) ?? 0;
    soldOutDishCount = state.dishSoldOutByStore.get(storeFilter) ?? 0;
  }

  let memberCount = 0;
  let totalStoredBalance = 0;
  let activeSaltPassCount = 0;
  if (storeFilter === 'all') {
    for (const b of state.memberSummaryByStore.values()) {
      memberCount += b.count;
      totalStoredBalance += b.totalBalance;
      activeSaltPassCount += b.activeSaltPassCount;
    }
  } else {
    const b = state.memberSummaryByStore.get(storeFilter);
    if (b) {
      memberCount = b.count;
      totalStoredBalance = b.totalBalance;
      activeSaltPassCount = b.activeSaltPassCount;
    }
  }

  return {
    ...overviewOrderTotals(state.todayRollupByStore, storeFilter, businessDay, state.archivedReceipts),
    totalDishCount,
    soldOutDishCount,
    memberCount,
    totalStoredBalance: Math.round(totalStoredBalance * 100) / 100,
    activeSaltPassCount,
  };
}

export function projectIncrementalStoreHeatmap(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
): StoreHeatmapRow[] {
  const triggerThresholdPct = clampOverloadThresholdPct(overloadThresholdPct);
  const busyThresholdPct = Math.min(60, Math.max(35, triggerThresholdPct - 15));

  return stores.map((store) => {
    const rollup = state.todayRollupByStore.get(store.id);
    const orderCount = rollup ? rollup.orderCount : 0;
    const activeCount = rollup ? rollup.activeCount : 0;
    const completedCount = rollup ? rollup.completedCount : 0;
    const portionCount = rollup ? rollup.portionCount : 0;
    const activePortionCount = rollup ? rollup.activePortionCount : 0;
    const wipUnits = rollup ? rollup.wipUnits : 0;

    const kitchenCapacity = store.kitchenCapacity > 0 ? store.kitchenCapacity : 8;
    const rawLoadPct = Math.round((wipUnits / kitchenCapacity) * 100);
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
}

export function projectIncrementalStoreSummaries(
  state: IncrementalAnalyticsState,
  stores: StoreProfile[],
  businessDay = storeBusinessDay(),
): StoreSummaryRow[] {
  return stores.map((store) => {
    const rollup = state.todayRollupByStore.get(store.id);
    return {
      store,
      dishCount: state.dishTotalByStore.get(store.id) ?? 0,
      soldOutCount: state.dishSoldOutByStore.get(store.id) ?? 0,
      activeOrders: rollup ? rollup.activeCount + rollup.waitPickupCount : 0,
      completedOrders: rollup ? rollup.completedCount - rollup.waitPickupCount : 0,
      revenue: fromCents((rollup?.dailyReceipts.get(businessDay)?.cents ?? 0) + archivedTotals(state.archivedReceipts, businessDay, store.id).cents),
    };
  });
}

export function projectIncrementalDishSalesTrends(
  state: IncrementalAnalyticsState,
  dishes: AdminDish[],
  storeFilter: StoreId | 'all' = 'all',
): Record<string, DishSalesTrend> {
  const result: Record<string, DishSalesTrend> = {};
  for (let i = 0; i < dishes.length; i++) {
    const dish = dishes[i];
    if (storeFilter !== 'all' && dish.storeId !== storeFilter) continue;
    const src = state.dishSalesById.get(dish.id);
    const hourlySeries = src ? [src[0], src[1], src[2], src[3], src[4], src[5]] : [0, 0, 0, 0, 0, 0];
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
}


