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
  SignageTone,
  StaffDispatchRecord,
  StoreId,
  StoreProfile,
  ThinAdminBootstrap,
} from '../types/admin';

const DEFAULT_REQUEST_TIMEOUT_MS = 12_000;
let inFlightBootstrapPromise: Promise<AdminSnapshot> | null = null;
let inFlightThinBootstrapPromise: Promise<ThinAdminBootstrap> | null = null;

// Lazily loaded ONLY when VITE_STATIC_DEMO=true (GitHub Pages static build);
// tree-shaken completely out of standard production server bundles.
let staticDemoModulePromise: Promise<typeof import('./staticDemoApi')> | null = null;
function loadStaticDemoApi() {
  if (!staticDemoModulePromise) {
    staticDemoModulePromise = import('./staticDemoApi');
  }
  return staticDemoModulePromise.then((m) => m.staticDemoApi);
}

function createIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function requestJson<T>(url: string, init?: RequestInit, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const externalSignal = init?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  const method = (init?.method ?? 'GET').toUpperCase();
  const extraHeaders: Record<string, string> = {};
  if (method === 'POST') {
    extraHeaders['Idempotency-Key'] = createIdempotencyKey();
  }

  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
        ...(init?.headers ?? {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('请求超时，请检查网络后重试');
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const adminApi = {
  bootstrap: () => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.bootstrap());
    }
    if (inFlightBootstrapPromise) return inFlightBootstrapPromise;
    const promise = requestJson<AdminSnapshot>('/api/v1/bootstrap').finally(() => {
      if (inFlightBootstrapPromise === promise) {
        inFlightBootstrapPromise = null;
      }
    });
    inFlightBootstrapPromise = promise;
    return promise;
  },

  getThinBootstrap: () => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.getThinBootstrap());
    }
    if (inFlightThinBootstrapPromise) return inFlightThinBootstrapPromise;
    const promise = requestJson<ThinAdminBootstrap>('/api/v1/bootstrap?mode=thin').finally(() => {
      if (inFlightThinBootstrapPromise === promise) {
        inFlightThinBootstrapPromise = null;
      }
    });
    inFlightThinBootstrapPromise = promise;
    return promise;
  },

  getOverviewView: (
    storeId: StoreId | 'all' = 'all',
    overloadThresholdPct = 85,
    metric: 'portions' | 'orders' = 'portions',
    options?: { includeDishTrends?: boolean },
  ) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.getOverviewView(storeId, overloadThresholdPct, metric, options));
    }
    const trendsQuery = options?.includeDishTrends === false ? '&includeDishTrends=0' : '';
    return requestJson<OverviewPrecomputedBundle>(
      `/api/v1/views/overview?storeId=${encodeURIComponent(storeId)}&threshold=${overloadThresholdPct}&metric=${metric}${trendsQuery}`,
    );
  },

  getDishesCatalog: (storeId?: StoreId | 'all') => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.getDishesCatalog(storeId));
    }
    return requestJson<{ dishes: AdminDish[]; revision?: number }>(
      storeId ? `/api/v1/dishes?storeId=${encodeURIComponent(storeId)}` : '/api/v1/dishes',
    );
  },

  getOrdersPage: (params: {
    storeId?: StoreId | 'all';
    status?: OrderStatus | 'all' | 'active';
    diningType?: '堂食' | '自提' | 'all';
    q?: string;
    limit?: number;
    cursor?: string | null;
  }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.getOrdersPage(params));
    }
    const search = new URLSearchParams();
    if (params.storeId !== undefined) search.set('storeId', params.storeId);
    if (params.status !== undefined) search.set('status', params.status);
    if (params.diningType !== undefined) search.set('diningType', params.diningType);
    if (params.q !== undefined) search.set('q', params.q);
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    if (params.cursor !== undefined && params.cursor !== null) search.set('cursor', params.cursor);
    const queryString = search.toString();
    return requestJson<PaginatedOrdersResponse>(
      queryString ? `/api/v1/orders?${queryString}` : '/api/v1/orders',
    );
  },

  getMembersPage: (params: {
    storeId?: StoreId | 'all';
    plan?: 'all' | 'active' | 'none';
    q?: string;
    limit?: number;
    cursor?: string | null;
  }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.getMembersPage(params));
    }
    const search = new URLSearchParams();
    if (params.storeId !== undefined) search.set('storeId', params.storeId);
    if (params.plan !== undefined) search.set('plan', params.plan);
    if (params.q !== undefined) search.set('q', params.q);
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    if (params.cursor !== undefined && params.cursor !== null) search.set('cursor', params.cursor);
    const queryString = search.toString();
    return requestJson<PaginatedMembersResponse>(
      queryString ? `/api/v1/members?${queryString}` : '/api/v1/members?limit=50',
    );
  },

  updateStore: (id: StoreId, patch: Partial<StoreProfile>) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.updateStore(id, patch));
    }
    return requestJson<{ store: StoreProfile; revision?: number }>(`/api/v1/stores/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  dispatchStoreStaff: (
    id: StoreId,
    payload: { addedStaff?: number; capacityBoost?: number; note?: string } = {},
  ) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.dispatchStoreStaff(id, payload));
    }
    return requestJson<{
      store: StoreProfile;
      dispatchRecord: StaffDispatchRecord;
      staffDispatches: StaffDispatchRecord[];
      revision?: number;
    }>(`/api/v1/stores/${id}/dispatch-staff`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createRestockOrder: (storeFilter: StoreId | 'all' = 'all') => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.createRestockOrder(storeFilter));
    }
    return requestJson<{
      restockOrder: RestockOrderRecord;
      restockOrders: RestockOrderRecord[];
      revision?: number;
    }>('/api/v1/restock-orders', {
      method: 'POST',
      body: JSON.stringify({ storeFilter }),
    });
  },

  createDish: (payload: {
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
  }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.createDish(payload));
    }
    return requestJson<{ dish: AdminDish; revision?: number }>('/api/v1/dishes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDish: (id: string, patch: Partial<AdminDish>) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.updateDish(id, patch));
    }
    return requestJson<{ dish: AdminDish; revision?: number }>(`/api/v1/dishes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  batchUpdateDishAvailability: (
    ids: string[],
    available: boolean,
    storeScope: StoreId | 'all' = 'all',
  ) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.batchUpdateDishAvailability(ids, available, storeScope));
    }
    return requestJson<{
      dishes: AdminDish[];
      updatedCount: number;
      skippedCount: number;
      previousStates: { id: string; available: boolean }[];
      revision?: number;
    }>('/api/v1/dishes/batch-availability', {
      method: 'PATCH',
      body: JSON.stringify({ ids, available, storeScope }),
    });
  },

  restoreDishAvailabilityBatch: (restoreStates: { id: string; available: boolean }[]) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.restoreDishAvailabilityBatch(restoreStates));
    }
    return requestJson<{
      dishes: AdminDish[];
      updatedCount: number;
      skippedCount: number;
      previousStates: { id: string; available: boolean }[];
      revision?: number;
    }>('/api/v1/dishes/batch-availability', {
      method: 'PATCH',
      body: JSON.stringify({ restoreStates }),
    });
  },

  deleteDish: (id: string) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.deleteDish(id));
    }
    return requestJson<{ ok: boolean; id: string; revision?: number }>(`/api/v1/dishes/${id}`, {
      method: 'DELETE',
    });
  },

  createOrder: (payload: {
    storeId: StoreId;
    diningType: '堂食' | '自提';
    tableOrCode: string;
    guestName: string;
    note?: string;
    paidByBalance?: boolean;
    items: { dishId?: string; name: string; photo: string; spec: string; price: number; qty: number }[];
  }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.createOrder(payload));
    }
    return requestJson<{ order: AdminOrder; revision?: number }>('/api/v1/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  advanceOrderStatus: (id: string, status: OrderStatus) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.advanceOrderStatus(id, status));
    }
    return requestJson<{ order: AdminOrder; revision?: number }>(`/api/v1/orders/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  batchUrgeCookingOrders: (storeFilter: StoreId | 'all' = 'all') => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.batchUrgeCookingOrders(storeFilter));
    }
    return requestJson<{
      orders: AdminOrder[];
      urgedCount: number;
      urgedStoreCount: number;
      totalUrgedDishes: number;
      urgedAt: string;
      revision?: number;
    }>('/api/v1/orders/batch-urge', {
      method: 'POST',
      body: JSON.stringify({ storeFilter }),
    });
  },

  createMember: (payload: {
    name: string;
    phone: string;
    homeStoreId: StoreId;
    tastePref: MemberRecord['tastePref'];
    birthday: string;
    initialRecharge: number;
  }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.createMember(payload));
    }
    return requestJson<{ member: MemberRecord; revision?: number }>('/api/v1/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  rechargeMember: (id: string, principal: number, bonus: number) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.rechargeMember(id, principal, bonus));
    }
    return requestJson<{ member: MemberRecord; revision?: number }>(`/api/v1/members/${id}/recharge`, {
      method: 'POST',
      body: JSON.stringify({ principal, bonus }),
    });
  },

  adjustMemberPoints: (id: string, delta: number, reason: string) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.adjustMemberPoints(id, delta, reason));
    }
    return requestJson<{ member: MemberRecord; revision?: number }>(`/api/v1/members/${id}/points`, {
      method: 'POST',
      body: JSON.stringify({ delta, reason }),
    });
  },

  issueMemberCoupon: (
    id: string,
    payload: {
      title: string;
      type: 'cash' | 'dish';
      amount: number;
      minSpend: number;
      scope: string;
      expire: string;
    },
  ) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.issueMemberCoupon(id, payload));
    }
    return requestJson<{ member: MemberRecord; revision?: number }>(`/api/v1/members/${id}/coupons`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  assignMemberPlan: (id: string, planId: SaltPlanId) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.assignMemberPlan(id, planId));
    }
    return requestJson<{ member: MemberRecord; revision?: number }>(`/api/v1/members/${id}/plan`, {
      method: 'POST',
      body: JSON.stringify({ planId }),
    });
  },

  generateSignage: (payload: { storeId: StoreId; tone: SignageTone; spokenInput: string }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.generateSignage(payload));
    }
    return requestJson<{ board: SignageBoard; revision?: number }>('/api/v1/signage/from-speech', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSignage: (id: string, patch: Partial<SignageBoard>) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.updateSignage(id, patch));
    }
    return requestJson<{ board: SignageBoard; revision?: number }>(`/api/v1/signage/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  createCollabTask: (payload: {
    storeId: StoreId;
    dishName: string;
    owner: string;
    targetDate: string;
    visualBrief: string;
    storyboardHook: string;
    photo: string;
  }) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.createCollabTask(payload));
    }
    return requestJson<{ task: CollabTask; revision?: number }>('/api/v1/collab/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCollabTask: (
    id: string,
    patch: { stage?: CollabStage; bohNotes?: string; fohScript?: string; visualBrief?: string },
  ) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.updateCollabTask(id, patch));
    }
    return requestJson<{ task: CollabTask; revision?: number }>(`/api/v1/collab/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  updateThemeSpec: (seedColor: string, seedColorName: string) => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.updateThemeSpec(seedColor, seedColorName));
    }
    return requestJson<{ themeSpec: BrandThemeSpec; revision?: number }>('/api/v1/theme-spec', {
      method: 'PUT',
      body: JSON.stringify({ seedColor, seedColorName }),
    });
  },

  exportYanhuBundle: () => {
    if (import.meta.env.VITE_STATIC_DEMO === 'true') {
      return loadStaticDemoApi().then((s) => s.exportYanhuBundle());
    }
    return requestJson<Record<string, unknown>>('/api/v1/export/yanhu');
  },
};
