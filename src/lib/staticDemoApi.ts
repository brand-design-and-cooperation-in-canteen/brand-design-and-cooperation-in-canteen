import { createInitialSnapshot } from '../data/seedData.ts';
import {
  applyDeltaToIncrementalAnalytics,
  applyStaffDispatchToStore,
  batchUpdateDishAvailability,
  batchUrgeCookingOrders,
  buildRestockOrderRecord,
  computeMemberTier,
  createIncrementalAnalyticsState,
  deriveThemeSpec,
  generateSignageFromSpeech,
  projectCompleteOverviewBundle,
  projectIncrementalAiStockingPlan,
  projectIncrementalMemberSummary,
  projectIncrementalOrderStatusDistribution,
  restoreDishAvailabilityBatch,
  validateBrandThemeWcag,
} from './adminLogic.ts';
import type { IncrementalAnalyticsState } from './adminLogic.ts';
import { resolveAssetUrl } from './assetUrl.ts';
import type {
  AdminDish,
  AdminOrder,
  AdminSnapshot,
  BrandThemeSpec,
  CollabStage,
  CollabTask,
  DishCategory,
  MemberRecord,
  OrderStatus,
  OverviewPrecomputedBundle,
  PaginatedMembersResponse,
  PaginatedOrdersResponse,
  RestockOrderRecord,
  SaltPlanId,
  SignageBoard,
  SnapshotDeltaPatch,
  SignageTone,
  StaffDispatchRecord,
  StoreId,
  StoreProfile,
  ThinAdminBootstrap,
} from '../types/admin';

const STORAGE_KEY = 'heshiliu_static_demo_db_v2';
const ACTIVE_STATUSES = new Set<OrderStatus>(['待接单', '炒制中', '待取餐']);

let memDb: AdminSnapshot | null = null;
let memRevision = 1;
let cachedDemoAnalytics: { revision: number; state: IncrementalAnalyticsState } | null = null;

function formatNowStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function hydrateAssetPaths(snap: AdminSnapshot): AdminSnapshot {
  // At the root base ('/') asset URLs are already correct — skip the deep copy
  const baseUrl = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  if (baseUrl === '/') {
    return snap;
  }
  return {
    ...snap,
    stores: snap.stores.map((s) => ({ ...s, heroImage: resolveAssetUrl(s.heroImage) })),
    dishes: snap.dishes.map((d) => ({ ...d, photo: resolveAssetUrl(d.photo) })),
    orders: snap.orders.map((o) => ({
      ...o,
      items: o.items.map((item) => ({ ...item, photo: resolveAssetUrl(item.photo) })),
    })),
    yesterdayOrders: (snap.yesterdayOrders ?? []).map((o) => ({
      ...o,
      items: o.items.map((item) => ({ ...item, photo: resolveAssetUrl(item.photo) })),
    })),
    signageBoards: snap.signageBoards.map((b) => ({
      ...b,
      featuredDishPhoto: b.featuredDishPhoto ? resolveAssetUrl(b.featuredDishPhoto) : b.featuredDishPhoto,
    })),
    collabTasks: snap.collabTasks.map((t) => ({ ...t, photo: resolveAssetUrl(t.photo) })),
  };
}

// ---------------------------------------------------------------------------
// Async debounced IndexedDB persistence with automatic localStorage fallback
// (privacy mode / browsers without IndexedDB). Cold-start reads/writes are
// serialized through `readyPromise` so a save can never race the initial load.
// ---------------------------------------------------------------------------
const IDB_NAME = 'heshiliu-static-demo';
const IDB_STORE = 'kv';
const PERSIST_DEBOUNCE_MS = 250;

let readyPromise: Promise<AdminSnapshot> | null = null;
let idbDbPromise: Promise<IDBDatabase | null> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersistSnapshot: AdminSnapshot | null = null;
let persistChain: Promise<void> = Promise.resolve();
let persistEpoch = 0;

function openDemoIdb(): Promise<IDBDatabase | null> {
  if (!idbDbPromise) {
    idbDbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') {
          resolve(null);
          return;
        }
        const request = indexedDB.open(IDB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return idbDbPromise;
}

async function idbGetValue(): Promise<string | null> {
  const db = await openDemoIdb();
  if (!db) return null;
  return new Promise<string | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const request = tx.objectStore(IDB_STORE).get(STORAGE_KEY);
      request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutValue(value: string): Promise<boolean> {
  const db = await openDemoIdb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, STORAGE_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDeleteValue(): Promise<void> {
  const db = await openDemoIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(STORAGE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function persistValue(value: string): Promise<void> {
  if (await idbPutValue(value)) return;
  // No IndexedDB (privacy mode etc.): fall back to localStorage
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // ignore quota / privacy errors — in-memory demo keeps working
  }
}

function schedulePersist(committed: AdminSnapshot): void {
  const epoch = persistEpoch;
  pendingPersistSnapshot = committed;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (epoch !== persistEpoch) return;
    const snap = pendingPersistSnapshot;
    pendingPersistSnapshot = null;
    if (snap !== null) {
      const value = JSON.stringify(snap);
      persistChain = persistChain
        .then(async () => {
          if (epoch !== persistEpoch) return;
          await persistValue(value);
        })
        .catch(() => {});
    }
  }, PERSIST_DEBOUNCE_MS);
}

async function initLoadDemoDb(): Promise<AdminSnapshot> {
  let raw: string | null = null;
  try {
    raw = await idbGetValue();
  } catch {
    raw = null;
  }
  if (!raw) {
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
  }
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as AdminSnapshot;
      if (parsed && Array.isArray(parsed.stores) && Array.isArray(parsed.dishes)) {
        memRevision = typeof parsed.revision === 'number' ? parsed.revision : 1;
        memDb = hydrateAssetPaths(parsed);
        return memDb;
      }
    } catch {
      // ignore corrupt payload and fall back to fresh seed
    }
  }
  const fresh = hydrateAssetPaths(createInitialSnapshot());
  memRevision = 1;
  memDb = { ...fresh, revision: memRevision, serverNow: new Date().toISOString() };
  schedulePersist(memDb);
  return memDb;
}

async function loadDemoDb(): Promise<AdminSnapshot> {
  if (memDb) return memDb;
  if (!readyPromise) {
    readyPromise = initLoadDemoDb();
  }
  return readyPromise;
}

function ensureDemoAnalytics(db: AdminSnapshot): IncrementalAnalyticsState {
  const revision = db.revision ?? memRevision;
  if (cachedDemoAnalytics && cachedDemoAnalytics.revision === revision) {
    return cachedDemoAnalytics.state;
  }
  const state = createIncrementalAnalyticsState(db);
  cachedDemoAnalytics = { revision, state };
  return state;
}

function saveDemoDb(next: AdminSnapshot, patch?: SnapshotDeltaPatch): AdminSnapshot {
  memRevision += 1;
  const committed: AdminSnapshot = {
    ...next,
    revision: memRevision,
    serverNow: new Date().toISOString(),
  };
  memDb = committed;
  // Incrementally update the cached analytics state instead of discarding it
  if (cachedDemoAnalytics) {
    if (patch && !patch.fullReset) {
      applyDeltaToIncrementalAnalytics(cachedDemoAnalytics.state, patch);
    } else {
      cachedDemoAnalytics.state = createIncrementalAnalyticsState(committed);
    }
    cachedDemoAnalytics.revision = memRevision;
  }
  schedulePersist(committed);
  return committed;
}

export async function resetStaticDemoDb(): Promise<AdminSnapshot> {
  persistEpoch += 1;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  pendingPersistSnapshot = null;
  await persistChain;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  await idbDeleteValue();
  memDb = null;
  readyPromise = null;
  cachedDemoAnalytics = null;
  memRevision = 0;
  return loadDemoDb();
}

function computeOverviewBundle(
  db: AdminSnapshot,
  storeId: StoreId | 'all' = 'all',
  overloadThresholdPct = 85,
  metric: 'portions' | 'orders' = 'portions',
  options?: { includeDishTrends?: boolean },
): OverviewPrecomputedBundle {
  const inc = ensureDemoAnalytics(db);
  return projectCompleteOverviewBundle(
    inc,
    db,
    storeId,
    Date.now(),
    overloadThresholdPct,
    metric,
    { includeDishSalesTrends: options?.includeDishTrends !== false },
  );
}

export const staticDemoApi = {
  async bootstrap(): Promise<AdminSnapshot> {
    return loadDemoDb();
  },

  async getThinBootstrap(): Promise<ThinAdminBootstrap> {
    const db = await loadDemoDb();
    const activeOrders = db.orders.filter((o) => ACTIVE_STATUSES.has(o.status));
    const pageLimit = 40;
    return {
      revision: db.revision ?? memRevision,
      serverNow: new Date().toISOString(),
      stores: db.stores,
      dishes: [],
      dishesDeferred: true,
      activeOrders,
      ordersTotalCount: db.orders.length,
      ordersHasMore: db.orders.length > pageLimit,
      ordersNextCursor: db.orders.length > pageLimit ? String(pageLimit) : null,
      members: [],
      membersDeferred: true,
      membersTotalCount: db.members.length,
      signageBoards: db.signageBoards,
      collabTasks: db.collabTasks,
      themeSpec: db.themeSpec,
      staffDispatches: db.staffDispatches ?? [],
      restockOrders: db.restockOrders ?? [],
      precomputedAll: computeOverviewBundle(db, 'all', 85, 'portions'),
    };
  },

  async getOverviewView(
    storeId: StoreId | 'all' = 'all',
    overloadThresholdPct = 85,
    metric: 'portions' | 'orders' = 'portions',
    options?: { includeDishTrends?: boolean },
  ): Promise<OverviewPrecomputedBundle> {
    return computeOverviewBundle(await loadDemoDb(), storeId, overloadThresholdPct, metric, options);
  },

  async getDishesCatalog(storeId?: StoreId | 'all'): Promise<{ dishes: AdminDish[]; revision?: number }> {
    const db = await loadDemoDb();
    const dishes = !storeId || storeId === 'all' ? db.dishes : db.dishes.filter((d) => d.storeId === storeId);
    return { dishes, revision: db.revision };
  },

  async getMembersPage(params: {
    storeId?: StoreId | 'all';
    plan?: 'all' | 'active' | 'none';
    q?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedMembersResponse> {
    const db = await loadDemoDb();
    const query = (params.q ?? '').trim().toLowerCase();
    const filtered = db.members.filter((m) => {
      if (params.storeId && params.storeId !== 'all' && m.homeStoreId !== params.storeId) return false;
      if (params.plan === 'active' && !m.activePlan) return false;
      if (params.plan === 'none' && m.activePlan) return false;
      if (query) {
        return (
          m.name.toLowerCase().includes(query) ||
          m.phone.includes(query) ||
          m.cardNo.toLowerCase().includes(query)
        );
      }
      return true;
    });
    const offset = Math.max(0, Number.parseInt(params.cursor ?? '0', 10) || 0);
    const limit = Math.max(1, Math.min(200, params.limit ?? 50));
    const items = filtered.slice(offset, offset + limit);
    const nextOffset = offset + items.length;
    return {
      revision: db.revision ?? memRevision,
      serverNow: new Date().toISOString(),
      items,
      totalCount: filtered.length,
      hasMore: nextOffset < filtered.length,
      nextCursor: nextOffset < filtered.length ? String(nextOffset) : null,
      summary: projectIncrementalMemberSummary(ensureDemoAnalytics(db), params.storeId ?? 'all'),
    };
  },

  async getOrdersPage(params: {
    storeId?: StoreId | 'all';
    status?: OrderStatus | 'all' | 'active';
    diningType?: '堂食' | '自提' | 'all';
    q?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedOrdersResponse> {
    const db = await loadDemoDb();
    const query = (params.q ?? '').trim().toLowerCase();
    const filtered = db.orders.filter((o) => {
      if (params.storeId && params.storeId !== 'all' && o.storeId !== params.storeId) return false;
      if (params.status === 'active' && !ACTIVE_STATUSES.has(o.status)) return false;
      if (params.status && params.status !== 'all' && params.status !== 'active' && o.status !== params.status) {
        return false;
      }
      if (params.diningType && params.diningType !== 'all' && o.diningType !== params.diningType) return false;
      if (query) {
        const hay = `${o.id} ${o.guestName} ${o.tableOrCode} ${o.storeName} ${o.items.map((i) => i.name).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    const offset = Math.max(0, Number.parseInt(params.cursor ?? '0', 10) || 0);
    const limit = Math.max(1, Math.min(200, params.limit ?? 50));
    const items = filtered.slice(offset, offset + limit);
    const nextOffset = offset + items.length;
    return {
      revision: db.revision ?? memRevision,
      serverNow: new Date().toISOString(),
      items,
      totalCount: filtered.length,
      hasMore: nextOffset < filtered.length,
      nextCursor: nextOffset < filtered.length ? String(nextOffset) : null,
      distribution: projectIncrementalOrderStatusDistribution(ensureDemoAnalytics(db), params.storeId ?? 'all'),
    };
  },

  async updateStore(id: StoreId, patch: Partial<StoreProfile>): Promise<{ store: StoreProfile; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.stores.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('门店不存在');
    const updated: StoreProfile = { ...db.stores[idx], ...patch };
    if (patch.phone !== undefined && !patch.phone.trim()) {
      delete updated.phone;
    }
    const nextStores = db.stores.map((s, i) => (i === idx ? updated : s));
    const saved = saveDemoDb({ ...db, stores: nextStores }, { storeUpsert: updated });
    return { store: updated, revision: saved.revision };
  },

  async dispatchStoreStaff(
    id: StoreId,
    payload: { addedStaff?: number; capacityBoost?: number; note?: string } = {},
  ): Promise<{
    store: StoreProfile;
    dispatchRecord: StaffDispatchRecord;
    staffDispatches: StaffDispatchRecord[];
    revision?: number;
  }> {
    const db = await loadDemoDb();
    const result = applyStaffDispatchToStore(db.stores, id, payload);
    const nextDispatches = [result.dispatchRecord, ...(db.staffDispatches ?? [])].slice(0, 60);
    const saved = saveDemoDb(
      { ...db, stores: result.stores, staffDispatches: nextDispatches },
      { storeUpsert: result.updatedStore, staffDispatches: nextDispatches },
    );
    return {
      store: result.updatedStore,
      dispatchRecord: result.dispatchRecord,
      staffDispatches: nextDispatches,
      revision: saved.revision,
    };
  },

  async createRestockOrder(storeFilter: StoreId | 'all' = 'all'): Promise<{
    restockOrder: RestockOrderRecord;
    restockOrders: RestockOrderRecord[];
    revision?: number;
  }> {
    const db = await loadDemoDb();
    // Incremental projection from the cached analytics state
    const plan = projectIncrementalAiStockingPlan(ensureDemoAnalytics(db), db.stores, db.dishes, storeFilter);
    const restockOrder = buildRestockOrderRecord(plan, formatNowStamp());
    const nextRestocks = [restockOrder, ...(db.restockOrders ?? [])].slice(0, 40);
    const saved = saveDemoDb({ ...db, restockOrders: nextRestocks }, { restockOrders: nextRestocks });
    return { restockOrder, restockOrders: nextRestocks, revision: saved.revision };
  },

  async createDish(payload: {
    storeId: StoreId;
    category: DishCategory;
    name: string;
    price: number;
    priceVerified: boolean;
    spicyLevel: AdminDish['spicyLevel'];
    desc: string;
    fohScript: string;
    bilingualName: string;
    bilingualGuide: string;
    photo: string;
  }): Promise<{ dish: AdminDish; revision?: number }> {
    const db = await loadDemoDb();
    const dish: AdminDish = {
      id: `${payload.storeId}-demo-${Date.now().toString(36)}`,
      storeId: payload.storeId,
      category: payload.category,
      name: payload.name.trim(),
      photo: resolveAssetUrl(payload.photo || '/assets/dishes/hsl-63.jpg'),
      price: Math.max(1, Math.round(payload.price)),
      priceVerified: payload.priceVerified,
      available: true,
      tag: '门店新增 · 演示菜品',
      desc: payload.desc.trim() || '门店自主上新招牌菜品',
      spicyLevel: payload.spicyLevel,
      fohScript: payload.fohScript.trim() || '门店现烹招牌，趁热品尝口感最佳。',
      bilingualName: payload.bilingualName.trim() || payload.name.trim(),
      bilingualGuide: payload.bilingualGuide.trim() || 'He Shi Liu house specialty.',
      updatedAt: new Date().toISOString(),
    };
    const saved = saveDemoDb({ ...db, dishes: [dish, ...db.dishes] }, { dishUpsert: dish });
    return { dish, revision: saved.revision };
  },

  async updateDish(id: string, patch: Partial<AdminDish>): Promise<{ dish: AdminDish; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.dishes.findIndex((d) => d.id === id);
    if (idx === -1) throw new Error('菜品不存在');
    const updated: AdminDish = {
      ...db.dishes[idx],
      ...patch,
      photo: patch.photo ? resolveAssetUrl(patch.photo) : db.dishes[idx].photo,
      updatedAt: new Date().toISOString(),
    };
    const nextDishes = db.dishes.map((d, i) => (i === idx ? updated : d));
    const saved = saveDemoDb({ ...db, dishes: nextDishes }, { dishUpsert: updated });
    return { dish: updated, revision: saved.revision };
  },

  async batchUpdateDishAvailability(
    ids: string[],
    available: boolean,
    storeScope: StoreId | 'all' = 'all',
  ) {
    const db = await loadDemoDb();
    const res = batchUpdateDishAvailability(db.dishes, ids, available, storeScope);
    const saved = saveDemoDb({ ...db, dishes: res.dishes }, { dishesUpsert: res.updatedDishes });
    return { ...res, revision: saved.revision };
  },

  async restoreDishAvailabilityBatch(restoreStates: { id: string; available: boolean }[]) {
    const db = await loadDemoDb();
    const res = restoreDishAvailabilityBatch(db.dishes, restoreStates);
    const saved = saveDemoDb({ ...db, dishes: res.dishes }, { dishesUpsert: res.updatedDishes });
    return { ...res, revision: saved.revision };
  },

  async deleteDish(id: string): Promise<{ ok: boolean; id: string; revision?: number }> {
    const db = await loadDemoDb();
    const nextDishes = db.dishes.filter((d) => d.id !== id);
    const saved = saveDemoDb({ ...db, dishes: nextDishes }, { dishDeleteId: id });
    return { ok: true, id, revision: saved.revision };
  },

  async createOrder(payload: {
    storeId: StoreId;
    diningType: '堂食' | '自提';
    tableOrCode: string;
    guestName: string;
    note?: string;
    paidByBalance?: boolean;
    items: { dishId?: string; name: string; photo: string; spec: string; price: number; qty: number }[];
  }): Promise<{ order: AdminOrder; revision?: number }> {
    const db = await loadDemoDb();
    const store = db.stores.find((s) => s.id === payload.storeId) ?? db.stores[0];
    const originalTotal = payload.items.reduce((sum, item) => sum + item.price * item.qty, 0);
    const nowIso = new Date().toISOString();
    const order: AdminOrder = {
      id: `HSL-DEMO-${Date.now().toString(36).toUpperCase().slice(-5)}`,
      storeId: store.id,
      storeName: store.name,
      tableOrCode: payload.tableOrCode.trim() || store.tableLabel,
      diningType: payload.diningType,
      guestName: payload.guestName.trim() || '现场宾客',
      createdAt: formatNowStamp(),
      createdAtIso: nowIso,
      status: '待接单',
      originalTotal,
      savedAmount: 0,
      total: originalTotal,
      paidByBalance: Boolean(payload.paidByBalance),
      earnedPoints: Math.round(originalTotal),
      note: payload.note?.trim() || undefined,
      prepMinutes: 16,
      items: payload.items.map((item) => ({ ...item, photo: resolveAssetUrl(item.photo) })),
    };
    const saved = saveDemoDb({ ...db, orders: [order, ...db.orders] }, { orderUpsert: order });
    return { order, revision: saved.revision };
  },

  async advanceOrderStatus(id: string, status: OrderStatus): Promise<{ order: AdminOrder; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.orders.findIndex((o) => o.id === id);
    if (idx === -1) throw new Error('订单不存在');
    const stamp = formatNowStamp();
    const nowIso = new Date().toISOString();
    const current = db.orders[idx];
    const updated: AdminOrder = {
      ...current,
      status,
      ...(status === '炒制中' ? { acceptedAt: stamp, acceptedAtIso: nowIso } : {}),
      ...(status === '待取餐' ? { readyAt: stamp } : {}),
      ...(status === '已完成' ? { completedAt: stamp } : {}),
    };
    const nextOrders = db.orders.map((o, i) => (i === idx ? updated : o));
    const saved = saveDemoDb({ ...db, orders: nextOrders }, { orderUpsert: updated });
    return { order: updated, revision: saved.revision };
  },

  async batchUrgeCookingOrders(storeFilter: StoreId | 'all' = 'all') {
    const db = await loadDemoDb();
    const res = batchUrgeCookingOrders(db.orders, storeFilter, formatNowStamp());
    const saved = saveDemoDb(
      { ...db, orders: res.orders },
      res.updatedOrders.length > 0 ? { ordersUpsert: res.updatedOrders } : undefined,
    );
    return { ...res, revision: saved.revision };
  },

  async createMember(payload: {
    name: string;
    phone: string;
    homeStoreId: StoreId;
    tastePref: MemberRecord['tastePref'];
    birthday: string;
    initialRecharge: number;
  }): Promise<{ member: MemberRecord; revision?: number }> {
    const db = await loadDemoDb();
    const principal = Math.max(0, Math.round(payload.initialRecharge || 0));
    const member: MemberRecord = {
      id: `mem-demo-${Date.now().toString(36)}`,
      name: payload.name.trim(),
      phone: payload.phone.trim(),
      cardNo: `HSL-${Math.floor(1000 + Math.random() * 9000)}-2026`,
      homeStoreId: payload.homeStoreId,
      tastePref: payload.tastePref,
      birthday: payload.birthday || '1992-08-18',
      points: principal,
      growth: principal,
      balance: principal,
      principalBalance: principal,
      bonusBalance: 0,
      activePlan: null,
      coupons: [],
      logs: [
        {
          id: `log-${Date.now().toString(36)}`,
          time: formatNowStamp(),
          title: '新入会建档',
          delta: principal > 0 ? `+¥${principal} 储值` : '入会礼遇',
          category: 'balance',
        },
      ],
      createdAt: formatNowStamp(),
    };
    const saved = saveDemoDb({ ...db, members: [member, ...db.members] });
    return { member, revision: saved.revision };
  },

  async rechargeMember(id: string, principal: number, bonus: number): Promise<{ member: MemberRecord; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.members.findIndex((m) => m.id === id);
    if (idx === -1) throw new Error('会员不存在');
    const cur = db.members[idx];
    const pAdd = Math.max(0, Math.round(principal));
    const bAdd = Math.max(0, Math.round(bonus));
    const totalAdd = pAdd + bAdd;
    const updated: MemberRecord = {
      ...cur,
      balance: cur.balance + totalAdd,
      principalBalance: (cur.principalBalance ?? cur.balance) + pAdd,
      bonusBalance: (cur.bonusBalance ?? 0) + bAdd,
      points: cur.points + pAdd,
      growth: (cur.growth ?? cur.points) + pAdd,
      logs: [
        {
          id: `log-${Date.now().toString(36)}`,
          time: formatNowStamp(),
          title: `储值 ¥${principal}${bonus > 0 ? ` 赠 ¥${bonus}` : ''}`,
          delta: `+¥${totalAdd}`,
          category: 'balance',
        },
        ...cur.logs,
      ],
    };
    const nextMembers = db.members.map((m, i) => (i === idx ? updated : m));
    const saved = saveDemoDb({ ...db, members: nextMembers });
    return { member: updated, revision: saved.revision };
  },

  async adjustMemberPoints(id: string, delta: number, reason: string): Promise<{ member: MemberRecord; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.members.findIndex((m) => m.id === id);
    if (idx === -1) throw new Error('会员不存在');
    const cur = db.members[idx];
    const nextPoints = Math.max(0, cur.points + Math.round(delta));
    const tier = computeMemberTier(nextPoints);
    const updated: MemberRecord = {
      ...cur,
      points: nextPoints,
      logs: [
        {
          id: `log-${Date.now().toString(36)}`,
          time: formatNowStamp(),
          title: `${reason || '积分调整'}（当前 ${tier.name}）`,
          delta: `${delta >= 0 ? '+' : ''}${Math.round(delta)} 盐粒`,
          category: 'points',
        },
        ...cur.logs,
      ],
    };
    const nextMembers = db.members.map((m, i) => (i === idx ? updated : m));
    const saved = saveDemoDb({ ...db, members: nextMembers });
    return { member: updated, revision: saved.revision };
  },

  async issueMemberCoupon(
    id: string,
    payload: {
      title: string;
      type: 'cash' | 'dish';
      amount: number;
      minSpend: number;
      scope: string;
      expire: string;
    },
  ): Promise<{ member: MemberRecord; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.members.findIndex((m) => m.id === id);
    if (idx === -1) throw new Error('会员不存在');
    const cur = db.members[idx];
    const coupon = {
      id: `cpn-${Date.now().toString(36)}`,
      amount: payload.amount,
      amountLabel: payload.type === 'dish' ? '赠菜' : `¥${payload.amount}`,
      minSpend: payload.minSpend,
      type: payload.type,
      title: payload.title,
      scope: payload.scope,
      expire: payload.expire,
      used: false,
    };
    const updated: MemberRecord = {
      ...cur,
      coupons: [coupon, ...cur.coupons],
      logs: [
        {
          id: `log-${Date.now().toString(36)}`,
          time: formatNowStamp(),
          title: `发放礼券：${payload.title}`,
          delta: coupon.amountLabel,
          category: 'coupon',
        },
        ...cur.logs,
      ],
    };
    const nextMembers = db.members.map((m, i) => (i === idx ? updated : m));
    const saved = saveDemoDb({ ...db, members: nextMembers });
    return { member: updated, revision: saved.revision };
  },

  async assignMemberPlan(id: string, planId: SaltPlanId): Promise<{ member: MemberRecord; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.members.findIndex((m) => m.id === id);
    if (idx === -1) throw new Error('会员不存在');
    const cur = db.members[idx];
    const planMeta: Record<SaltPlanId, { name: string; discount: number; expireAt: string }> = {
      year: { name: '盐商年卡', discount: 0.88, expireAt: '2027-12-11' },
      quarter: { name: '雅席季卡', discount: 0.92, expireAt: '2027-03-11' },
      month: { name: '尝鲜月卡', discount: 0.95, expireAt: '2027-01-11' },
    };
    const meta = planMeta[planId];
    const updated: MemberRecord = {
      ...cur,
      activePlan: { id: planId, ...meta },
      logs: [
        {
          id: `log-${Date.now().toString(36)}`,
          time: formatNowStamp(),
          title: `开通 ${meta.name}`,
          delta: `${Math.round(meta.discount * 100)}折`,
          category: 'plan',
        },
        ...cur.logs,
      ],
    };
    const nextMembers = db.members.map((m, i) => (i === idx ? updated : m));
    const saved = saveDemoDb({ ...db, members: nextMembers });
    return { member: updated, revision: saved.revision };
  },

  async generateSignage(payload: {
    storeId: StoreId;
    tone: SignageTone;
    spokenInput: string;
  }): Promise<{ board: SignageBoard; revision?: number }> {
    const db = await loadDemoDb();
    const store = db.stores.find((s) => s.id === payload.storeId) ?? db.stores[0];
    const storeDishes = db.dishes.filter((d) => d.storeId === store.id);
    const draft = generateSignageFromSpeech(payload.spokenInput, payload.tone, store, storeDishes);
    const board: SignageBoard = {
      id: `sign-demo-${Date.now().toString(36)}`,
      storeId: store.id,
      storeName: store.name,
      tone: payload.tone,
      spokenInput: payload.spokenInput,
      headline: draft.headline,
      subhead: draft.subhead,
      lifeNote: draft.lifeNote,
      fohScript: draft.fohScript,
      featuredDishName: draft.featuredDishName,
      featuredDishPhoto: draft.featuredDishPhoto ? resolveAssetUrl(draft.featuredDishPhoto) : undefined,
      priceNote: draft.priceNote,
      activeOnScreen: true,
      createdAt: formatNowStamp(),
    };
    const saved = saveDemoDb({ ...db, signageBoards: [board, ...db.signageBoards] });
    return { board, revision: saved.revision };
  },

  async updateSignage(id: string, patch: Partial<SignageBoard>): Promise<{ board: SignageBoard; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.signageBoards.findIndex((b) => b.id === id);
    if (idx === -1) throw new Error('水牌不存在');
    const updated: SignageBoard = { ...db.signageBoards[idx], ...patch };
    const nextBoards = db.signageBoards.map((b, i) => (i === idx ? updated : b));
    const saved = saveDemoDb({ ...db, signageBoards: nextBoards });
    return { board: updated, revision: saved.revision };
  },

  async createCollabTask(payload: {
    storeId: StoreId;
    dishName: string;
    owner: string;
    targetDate: string;
    visualBrief: string;
    storyboardHook: string;
    photo: string;
  }): Promise<{ task: CollabTask; revision?: number }> {
    const db = await loadDemoDb();
    const task: CollabTask = {
      id: `collab-demo-${Date.now().toString(36)}`,
      storeId: payload.storeId,
      dishName: payload.dishName,
      owner: payload.owner,
      targetDate: payload.targetDate,
      stage: 'design',
      visualBrief: payload.visualBrief || '黑石器皿 + 侧逆光勾勒盐帮油亮锅气',
      storyboardHook: payload.storyboardHook || '开盖起烟 3 秒特写 + 品牌黑金字幕卡',
      bohNotes: '待后厨试菜确认火候与出餐时间',
      fohScript: '待前厅试吃确认 3 秒口播推荐词',
      photo: resolveAssetUrl(payload.photo || '/assets/dishes/hsl-08.jpg'),
      updatedAt: formatNowStamp(),
    };
    const saved = saveDemoDb({ ...db, collabTasks: [task, ...db.collabTasks] });
    return { task, revision: saved.revision };
  },

  async updateCollabTask(
    id: string,
    patch: { stage?: CollabStage; bohNotes?: string; fohScript?: string; visualBrief?: string },
  ): Promise<{ task: CollabTask; revision?: number }> {
    const db = await loadDemoDb();
    const idx = db.collabTasks.findIndex((t) => t.id === id);
    if (idx === -1) throw new Error('协同任务不存在');
    const updated: CollabTask = {
      ...db.collabTasks[idx],
      ...patch,
      updatedAt: formatNowStamp(),
    };
    const nextTasks = db.collabTasks.map((t, i) => (i === idx ? updated : t));
    const saved = saveDemoDb({ ...db, collabTasks: nextTasks });
    return { task: updated, revision: saved.revision };
  },

  async updateThemeSpec(
    seedColor: string,
    seedColorName: string,
  ): Promise<{ themeSpec: BrandThemeSpec; revision?: number }> {
    const db = await loadDemoDb();
    const themeSpec = deriveThemeSpec(seedColor, seedColorName);
    const check = validateBrandThemeWcag(themeSpec);
    if (!check.ok) {
      throw new Error(check.reason || '主题色未通过 WCAG AA 4.5:1 对比度校验');
    }
    const saved = saveDemoDb({ ...db, themeSpec });
    return { themeSpec, revision: saved.revision };
  },

  async exportYanhuBundle(): Promise<Record<string, unknown>> {
    const db = await loadDemoDb();
    return {
      exportedAt: new Date().toISOString(),
      mode: 'static-demo',
      brand: db.themeSpec,
      stores: db.stores,
      dishes: db.dishes,
      signageBoards: db.signageBoards,
      collabTasks: db.collabTasks,
    };
  },
};
