export type StoreId =
  | 'zigong-yan'
  | 'wenjiang-yazhouwan'
  | 'wenjiang-yuanzi'
  | 'wenjiang-shiliujing'
  | 'zigong-shiliujing';

export type DishCategory = 'signature' | 'wok' | 'braise' | 'cold_dessert';

export interface StoreProfile {
  id: StoreId;
  name: string;
  shortName: string;
  brandLine: string;
  seal: string;
  tableLabel: string;
  city: string;
  address: string;
  hours: string;
  perCapita: number;
  privateRooms: number;
  welcome: string;
  tagline: string;
  heroImage: string;
  seedColor: string;
  seedColorName: string;
  dineInOpen: boolean;
  pickupOpen: boolean;
  kitchenCapacity: number;
}

export interface AdminDish {
  id: string;
  storeId: StoreId;
  category: DishCategory;
  name: string;
  photo: string;
  price: number;
  priceVerified: boolean;
  available: boolean;
  tag: string;
  desc: string;
  spicyLevel: '清鲜不辣' | '微辛提鲜' | '盐帮鲜辣' | '自贡烈焰';
  fohScript: string;
  bilingualName: string;
  bilingualGuide: string;
  updatedAt: string;
}

export type OrderStatus = '待接单' | '炒制中' | '待取餐' | '已完成' | '已取消';

export interface OrderItem {
  dishId?: string;
  name: string;
  photo: string;
  spec: string;
  price: number;
  qty: number;
}

export interface AdminOrder {
  id: string;
  storeId: StoreId;
  storeName: string;
  tableOrCode: string;
  diningType: '堂食' | '自提';
  guestName: string;
  memberId?: string;
  createdAt: string;
  createdAtIso?: string;
  status: OrderStatus;
  originalTotal: number;
  savedAmount: number;
  total: number;
  paidByBalance: boolean;
  earnedPoints: number;
  note?: string;
  acceptedAt?: string;
  acceptedAtIso?: string;
  readyAt?: string;
  completedAt?: string;
  prepMinutes?: number;
  demoElapsedMinutes?: number;
  urgeCount?: number;
  lastUrgedAt?: string;
  items: OrderItem[];
}

export type SaltPlanId = 'year' | 'quarter' | 'month';

export interface ActiveSaltPlan {
  id: SaltPlanId;
  name: string;
  discount: number;
  expireAt: string;
}

export interface MemberCoupon {
  id: string;
  amount: number;
  amountLabel: string;
  minSpend: number;
  type: 'cash' | 'dish';
  title: string;
  scope: string;
  expire: string;
  used: boolean;
}

export interface MemberLog {
  id: string;
  time: string;
  title: string;
  delta: string;
  category: 'points' | 'balance' | 'coupon' | 'plan';
}

export interface MemberRecord {
  id: string;
  name: string;
  phone: string;
  cardNo: string;
  homeStoreId: StoreId;
  tastePref: '清鲜微辛' | '盐商鲜麻' | '自贡烈焰';
  birthday: string;
  balance: number;
  principalBalance: number;
  bonusBalance: number;
  points: number;
  growth: number;
  activePlan: ActiveSaltPlan | null;
  coupons: MemberCoupon[];
  logs: MemberLog[];
  createdAt: string;
}

export type SignageTone = '今日灶头推荐' | '暖心生活告示' | '宴席预约提示';

export interface SignageBoard {
  id: string;
  storeId: StoreId;
  storeName: string;
  tone: SignageTone;
  spokenInput: string;
  headline: string;
  subhead: string;
  lifeNote: string;
  fohScript: string;
  priceNote: string;
  featuredDishName?: string;
  featuredDishPhoto?: string;
  activeOnScreen: boolean;
  createdAt: string;
}

export type CollabStage = 'design' | 'kitchen_trial' | 'foh_tasting' | 'published';

export interface CollabTask {
  id: string;
  storeId: StoreId;
  dishName: string;
  photo: string;
  stage: CollabStage;
  owner: string;
  targetDate: string;
  visualBrief: string;
  bohNotes: string;
  fohScript: string;
  storyboardHook: string;
  updatedAt: string;
}

export interface BrandThemeSpec {
  brandName: string;
  companyName: string;
  seedColor: string;
  seedColorName: string;
  primaryHover: string;
  primarySoft: string;
  contrastOnSurface: number;
  contrastOnPrimary: number;
  updatedAt: string;
}

export interface StaffDispatchRecord {
  id: string;
  storeId: StoreId;
  storeName: string;
  shortName: string;
  addedStaff: number;
  previousCapacity: number;
  newCapacity: number;
  note: string;
  dispatchedAt: string;
}

export type RestockPriority = 'P1' | 'P2' | 'P3';

export interface RestockOrderItem {
  storeId: StoreId;
  storeShortName: string;
  dishId: string;
  dishName: string;
  category: DishCategory;
  predictedPortions: number;
  safetyBufferPortions: number;
  restockQty: number;
  unitPrice: number;
  estimatedCost: number;
  priority: RestockPriority;
}

export interface RestockOrderRecord {
  id: string;
  scopeStoreId: StoreId | 'all';
  scopeLabel: string;
  peakTimeLabel: string;
  peakVolume: number;
  horizonLabel: string;
  totalPredictedPortions: number;
  totalRestockPortions: number;
  estimatedTotalCost: number;
  storeCount: number;
  items: RestockOrderItem[];
  status: '已下发采购' | '备料中';
  createdAt: string;
}

export interface ReceiptSlot {
  orders: number;
  cents: number;
  portions: number;
}

// Business day -> store -> throughput time slot. Contains only evicted final orders.
export type ArchivedReceipts = Record<string, Partial<Record<StoreId, ReceiptSlot[]>>>;

export interface AdminSnapshot {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  yesterdayOrders?: AdminOrder[];
  archivedReceipts?: ArchivedReceipts;
  staffDispatches?: StaffDispatchRecord[];
  restockOrders?: RestockOrderRecord[];
  members: MemberRecord[];
  signageBoards: SignageBoard[];
  collabTasks: CollabTask[];
  themeSpec: BrandThemeSpec;
  serverNow?: string;
  revision?: number;
}

export interface SnapshotDeltaPatch {
  fullReset?: boolean;
  storeUpsert?: StoreProfile;
  staffDispatches?: StaffDispatchRecord[];
  restockOrders?: RestockOrderRecord[];
  dishUpsert?: AdminDish;
  dishesUpsert?: AdminDish[];
  dishDeleteId?: string;
  orderUpsert?: AdminOrder;
  evictedOrderIds?: string[];
  ordersUpsert?: AdminOrder[];
  memberUpsert?: MemberRecord;
  signageUpsert?: SignageBoard;
  collabTaskUpsert?: CollabTask;
  themeSpec?: BrandThemeSpec;
}

export interface SseSnapshotEvent {
  revision: number;
  prevRevision: number;
  serverNow: string;
  patch?: SnapshotDeltaPatch;
}

