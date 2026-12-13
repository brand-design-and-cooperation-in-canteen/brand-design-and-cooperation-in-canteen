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
  phone?: string;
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

export interface AdminSnapshot {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  yesterdayOrders?: AdminOrder[];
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
  ordersUpsert?: AdminOrder[];
  evictedOrderIds?: string[];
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

// ============================================================================
// Canonical Precomputed Analytics & Thin Bootstrap / Pagination Contracts
// ============================================================================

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

export interface DishSalesTrend {
  dishId: string;
  todayTotal: number;
  crossStoreTotal: number;
  showCrossStore: boolean;
  hourlySeries: number[];
  deltaPct: number;
}

export interface StoreSummaryRow {
  store: StoreProfile;
  dishCount: number;
  soldOutCount: number;
  activeOrders: number;
  completedOrders: number;
  revenue: number;
}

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

export interface OverviewPrecomputedBundle {
  revision?: number;
  serverNow?: string;
  storeFilter: StoreId | 'all';
  overloadThresholdPct: number;
  metric: 'portions' | 'orders';
  overviewMetrics: OverviewMetrics;
  heatmapRows: StoreHeatmapRow[];
  storeSummaries: StoreSummaryRow[];
  dishSalesTrends: Record<string, DishSalesTrend>;
  orderDistribution: OrderStatusDistribution;
  throughputTrend: StoreThroughputTrendResult;
  throughputComparison: StoreThroughputComparisonResult;
  throughputForecast: StoreThroughputForecastResult;
  aiStockingPlan: AiStockingPlanResult;
  storeEfficiency: StoreEfficiencySummary;
  forecastSlotDispatch: Record<number, ForecastSlotDispatchPlan>;
  overdueOrders: AdminOrder[];
}

export interface ThinAdminBootstrap {
  revision: number;
  serverNow: string;
  stores: StoreProfile[];
  dishes: AdminDish[];
  dishesDeferred?: boolean;
  members: MemberRecord[];
  membersDeferred?: boolean;
  membersTotalCount?: number;
  signageBoards: SignageBoard[];
  collabTasks: CollabTask[];
  restockOrders: RestockOrderRecord[];
  staffDispatches: StaffDispatchRecord[];
  themeSpec: BrandThemeSpec;
  activeOrders: AdminOrder[];
  ordersTotalCount: number;
  ordersHasMore: boolean;
  ordersNextCursor: string | null;
  ordersNextKeysetCursor?: string | null;
  precomputedAll: OverviewPrecomputedBundle;
}

export interface PaginatedOrdersResponse {
  revision: number;
  serverNow: string;
  items: AdminOrder[];
  totalCount: number;
  hasMore: boolean;
  nextCursor: string | null;
  nextKeysetCursor?: string | null;
  distribution: OrderStatusDistribution;
}

export interface MemberDirectorySummary {
  totalCount: number;
  totalBalance: number;
  totalPrincipal: number;
  totalBonus: number;
  totalPoints: number;
  activePlanCount: number;
  nonePlanCount: number;
  highTierCount: number;
  unusedCouponCount: number;
  planRatePct: number;
  highTierPct: number;
}

export interface PaginatedMembersResponse {
  revision: number;
  serverNow: string;
  items: MemberRecord[];
  totalCount: number;
  hasMore: boolean;
  nextCursor: string | null;
  summary: MemberDirectorySummary;
}

