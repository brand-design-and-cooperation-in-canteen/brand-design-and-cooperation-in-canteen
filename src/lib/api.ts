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
  SaltPlanId,
  SignageBoard,
  SignageTone,
  StoreId,
  StoreProfile,
} from '../types/admin';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const adminApi = {
  bootstrap: () => requestJson<AdminSnapshot>('/api/v1/bootstrap'),

  updateStore: (id: StoreId, patch: Partial<StoreProfile>) =>
    requestJson<{ store: StoreProfile }>(`/api/v1/stores/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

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
  }) =>
    requestJson<{ dish: AdminDish }>('/api/v1/dishes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDish: (id: string, patch: Partial<AdminDish>) =>
    requestJson<{ dish: AdminDish }>(`/api/v1/dishes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  batchUpdateDishAvailability: (ids: string[], available: boolean) =>
    requestJson<{ dishes: AdminDish[]; updatedCount: number }>('/api/v1/dishes/batch-availability', {
      method: 'PATCH',
      body: JSON.stringify({ ids, available }),
    }),

  deleteDish: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/v1/dishes/${id}`, {
      method: 'DELETE',
    }),

  createOrder: (payload: {
    storeId: StoreId;
    diningType: '堂食' | '自提';
    tableOrCode: string;
    guestName: string;
    note?: string;
    paidByBalance?: boolean;
    items: { dishId?: string; name: string; photo: string; spec: string; price: number; qty: number }[];
  }) =>
    requestJson<{ order: AdminOrder }>('/api/v1/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  advanceOrderStatus: (id: string, status: OrderStatus) =>
    requestJson<{ order: AdminOrder }>(`/api/v1/orders/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  createMember: (payload: {
    name: string;
    phone: string;
    homeStoreId: StoreId;
    tastePref: MemberRecord['tastePref'];
    birthday: string;
    initialRecharge: number;
  }) =>
    requestJson<{ member: MemberRecord }>('/api/v1/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rechargeMember: (id: string, principal: number, bonus: number) =>
    requestJson<{ member: MemberRecord }>(`/api/v1/members/${id}/recharge`, {
      method: 'POST',
      body: JSON.stringify({ principal, bonus }),
    }),

  adjustMemberPoints: (id: string, delta: number, reason: string) =>
    requestJson<{ member: MemberRecord }>(`/api/v1/members/${id}/points`, {
      method: 'POST',
      body: JSON.stringify({ delta, reason }),
    }),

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
  ) =>
    requestJson<{ member: MemberRecord }>(`/api/v1/members/${id}/coupons`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  assignMemberPlan: (id: string, planId: SaltPlanId) =>
    requestJson<{ member: MemberRecord }>(`/api/v1/members/${id}/plan`, {
      method: 'POST',
      body: JSON.stringify({ planId }),
    }),

  generateSignage: (payload: { storeId: StoreId; tone: SignageTone; spokenInput: string }) =>
    requestJson<{ board: SignageBoard }>('/api/v1/signage/from-speech', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSignage: (id: string, patch: Partial<SignageBoard>) =>
    requestJson<{ board: SignageBoard }>(`/api/v1/signage/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  createCollabTask: (payload: {
    storeId: StoreId;
    dishName: string;
    owner: string;
    targetDate: string;
    visualBrief: string;
    storyboardHook: string;
    photo: string;
  }) =>
    requestJson<{ task: CollabTask }>('/api/v1/collab/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCollabTask: (
    id: string,
    patch: { stage?: CollabStage; bohNotes?: string; fohScript?: string; visualBrief?: string },
  ) =>
    requestJson<{ task: CollabTask }>(`/api/v1/collab/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  updateThemeSpec: (seedColor: string, seedColorName: string) =>
    requestJson<{ themeSpec: BrandThemeSpec }>('/api/v1/theme-spec', {
      method: 'PUT',
      body: JSON.stringify({ seedColor, seedColorName }),
    }),

  exportYanhuBundle: () => requestJson<Record<string, unknown>>('/api/v1/export/yanhu'),
};
