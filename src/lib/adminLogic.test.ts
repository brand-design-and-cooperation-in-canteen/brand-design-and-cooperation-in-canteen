import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeStoreAlert,
  applyDeltaToIncrementalAnalytics,
  applyOptimisticOrderAdvance,
  applySnapshotDeltaPatch,
  applyStaffDispatchToStore,
  batchUpdateDishAvailability,
  batchUrgeCookingOrders,
  buildRestockOrderRecord,
  buildVoiceAlertMessage,
  buildVoicePreviewText,
  canTransitionOrderStatus,
  clampOverloadThresholdPct,
  computeAiStockingPlan,
  computeContrastRatio,
  computeCookingProgress,
  computeDispatchLoadReductionPrediction,
  computeDishSalesTrends,
  computeForecastSlotDispatchPlan,
  computeMemberTier,
  computeOrderStatusDistribution,
  computeOverloadAlertCountdown,
  computeOverviewMetrics,
  computeStoreEfficiencyInsights,
  computeStoreHeatmap,
  computeStoreSummaries,
  computeStoreThroughputComparison,
  computeStoreThroughputTrend,
  computeThroughputForecast,
  createIncrementalAnalyticsState,
  createInitialVoiceAlertState,
  deriveThemeSpec,
  evaluateVoiceAlertCycle,
  filterOverdueOrdersForStore,
  generateSignageFromSpeech,
  getActiveSnoozeQueue,
  getEmergencyCenterRows,
  getNextCollabStage,
  getNextOrderStatus,
  getOrderActionLabel,
  isOrderCurrentlyOverdue,
  maskPhoneNumber,
  parseOrderHour,
  parseOrderTimestampMs,
  projectCompleteOverviewBundle,
  projectIncrementalAiStockingPlan,
  projectIncrementalDishSalesTrends,
  projectIncrementalForecastSlotDispatchPlan,
  projectIncrementalOrderStatusDistribution,
  projectIncrementalOverdueOrders,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreEfficiencyInsights,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  projectIncrementalThroughputComparison,
  projectIncrementalThroughputForecast,
  projectIncrementalThroughputTrend,
  rankAndFilterSpeechVoices,
  resolveSpeechSynthesisConfig,
  restoreDishAvailabilityBatch,
  shouldRefetchForSseRevision,
  snoozeStoreAlert,
  sortAndFilterEmergencyRows,
  STORE_SNOOZE_DURATION_MS,
  unsnoozeStoreAlert,
  updateDishPriceIsolated,
  validateBrandThemeWcag,
  VI_PRESETS,
  VOICE_PRESETS,
} from './adminLogic.ts';
import {
  buildLinearBandPath,
  buildMonotonePath,
  computeNiceAxisTicks,
} from './chartMath.ts';
import type { AdminDish, AdminOrder, AdminSnapshot, MemberRecord, StoreId, StoreProfile } from '../types/admin.ts';
import { createInitialSnapshot } from '../data/seedData.ts';
import {
  buildYanhuExportPayload,
  flushDbNow,
  getBootstrapInlineScript,
  getDb,
  getSerializedBootstrap,
  getSerializedReadEndpoint,
  negotiateAcceptEncoding,
  persistDb,
  resetDb,
  subscribeDbChanges,
} from '../server/storeDb.ts';
import zlib from 'node:zlib';
import { gunzipSync } from 'node:zlib';

const sampleDishes: AdminDish[] = [
  {
    id: 'zigong-yan-01',
    storeId: 'zigong-yan',
    category: 'signature',
    name: '自贡鲜锅兔',
    photo: '/assets/dishes/xianguo-tu.jpg',
    price: 118,
    priceVerified: true,
    available: true,
    tag: '门店招牌',
    desc: '自贡宴甄选鲜兔',
    spicyLevel: '盐帮鲜辣',
    fohScript: '现杀嫩兔配子姜猛火出锅，鲜辣回甜。',
    bilingualName: 'Zigong Fresh-Wok Rabbit',
    bilingualGuide: 'Stir-fried tender rabbit with young ginger.',
    updatedAt: '2026-12-06T00:00:00.000Z',
  },
  {
    id: 'wenjiang-shiliujing-01',
    storeId: 'wenjiang-shiliujing',
    category: 'wok',
    name: '自贡鲜锅兔',
    photo: '/assets/dishes/xianguo-tu.jpg',
    price: 58,
    priceVerified: true,
    available: false,
    tag: '猛火鲜炒',
    desc: '拾六井市井鲜锅兔',
    spicyLevel: '盐帮鲜辣',
    fohScript: '90 秒猛火急炒，配白米饭最香。',
    bilingualName: 'Shiliujing Wok Rabbit',
    bilingualGuide: 'Fast wok-tossed rabbit for everyday dining.',
    updatedAt: '2026-12-06T00:00:00.000Z',
  },
];

const sampleStore: StoreProfile = {
  id: 'wenjiang-shiliujing',
  name: '温江 · 拾六井',
  shortName: '温江拾六井',
  brandLine: 'Shi Liu Jing · 温江店',
  seal: '拾六井',
  tableLabel: '拾六井 · 08桌',
  city: '成都温江',
  address: '成都市温江区柳城大道',
  hours: '11:00–14:30 · 17:00–21:30',
  perCapita: 50,
  privateRooms: 4,
  welcome: '招牌豌豆洗手渣 ¥38 · 鲜锅兔 90 秒急炒',
  tagline: '地道自贡小炒馆',
  heroImage: '/assets/stores/store-wood-door.jpg',
  seedColor: '#A63A14',
  seedColorName: '井盐烟火',
  dineInOpen: true,
  pickupOpen: true,
  kitchenCapacity: 6,
};

test('single-store price isolation only updates targeted dish id', () => {
  const updated = updateDishPriceIsolated(sampleDishes, 'wenjiang-shiliujing-01', 62);
  assert.equal(updated.find((d) => d.id === 'wenjiang-shiliujing-01')?.price, 62);
  assert.equal(updated.find((d) => d.id === 'zigong-yan-01')?.price, 118);
  assert.throws(() => updateDishPriceIsolated(sampleDishes, 'wenjiang-shiliujing-01', -5));
});

test('batch dish availability is idempotent, store-scoped, and supports undo restore', () => {
  const extraDish: AdminDish = {
    ...sampleDishes[0],
    id: 'zigong-yan-02',
    name: '脆皮乳鸽',
    available: true,
  };
  const catalog = [...sampleDishes, extraDish];

  const soldOut = batchUpdateDishAvailability(
    catalog,
    ['zigong-yan-01', 'zigong-yan-02', 'wenjiang-shiliujing-01'],
    false,
  );
  assert.equal(soldOut.updatedCount, 2);
  assert.equal(soldOut.skippedCount, 1); // wenjiang-shiliujing-01 was already false
  assert.equal(soldOut.dishes.find((d) => d.id === 'zigong-yan-01')?.available, false);
  assert.equal(soldOut.dishes.find((d) => d.id === 'zigong-yan-02')?.available, false);

  // Store-scope isolation rejects cross-store ids
  assert.throws(() =>
    batchUpdateDishAvailability(catalog, ['zigong-yan-01', 'wenjiang-shiliujing-01'], false, 'zigong-yan'),
  );

  // Undo restores exact previous states
  const undone = restoreDishAvailabilityBatch(soldOut.dishes, soldOut.previousStates);
  assert.equal(undone.updatedCount, 2);
  assert.equal(undone.dishes.find((d) => d.id === 'zigong-yan-01')?.available, true);
  assert.equal(undone.dishes.find((d) => d.id === 'zigong-yan-02')?.available, true);
  assert.equal(undone.dishes.find((d) => d.id === 'wenjiang-shiliujing-01')?.available, false);

  assert.throws(() => batchUpdateDishAvailability(catalog, [], false));
  assert.throws(() => batchUpdateDishAvailability(catalog, ['non-existent-id'], true));
});

test('order KDS status progression follows strict workflow', () => {
  assert.equal(getNextOrderStatus('待接单'), '炒制中');
  assert.equal(getNextOrderStatus('炒制中'), '待取餐');
  assert.equal(getNextOrderStatus('待取餐'), '已完成');
  assert.equal(getNextOrderStatus('已完成'), null);

  assert.equal(getOrderActionLabel('炒制中'), '完成出菜');
  assert.equal(getOrderActionLabel('待取餐'), '核销完成');

  assert.equal(canTransitionOrderStatus('待接单', '炒制中'), true);
  assert.equal(canTransitionOrderStatus('炒制中', '待取餐'), true);
  assert.equal(canTransitionOrderStatus('待接单', '已完成'), false);
  assert.equal(canTransitionOrderStatus('已完成', '已取消'), false);
});

test('maskPhoneNumber masks 11-digit mainland mobiles and leaves landlines/short strings untouched', () => {
  assert.equal(maskPhoneNumber('13812348888'), '138****8888');
  assert.equal(maskPhoneNumber(' 13812348888 '), '138****8888');
  assert.equal(maskPhoneNumber('028-65484646'), '028-65484646');
  assert.equal(maskPhoneNumber('0813-2208898'), '0813-2208898');
  assert.equal(maskPhoneNumber(''), '');
  assert.equal(maskPhoneNumber('12345'), '12345');
  assert.equal(maskPhoneNumber('1381234888'), '1381234888');
});

test('member Salt Pass tier calculates 4 levels matching Customer App StoreContext', () => {
  assert.equal(computeMemberTier(0).name, '盐引初客');
  assert.equal(computeMemberTier(1000).name, '盐商雅客');
  assert.equal(computeMemberTier(2000).name, '黑金盐引');
  assert.equal(computeMemberTier(3000).name, '传世盐督');
  assert.equal(computeMemberTier(3000).discount, 0.85);
});

test('overview metrics exclude cancelled orders and respect store filter', () => {
  const orders: AdminOrder[] = [
    {
      id: 'HSL-1001',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '陈先生',
      createdAt: '2026-12-06 18:10',
      status: '炒制中',
      originalTotal: 300,
      savedAmount: 20,
      total: 280,
      paidByBalance: true,
      earnedPoints: 280,
      items: [],
    },
    {
      id: 'HSL-1002',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 05',
      diningType: '堂食',
      guestName: '林女士',
      createdAt: '2026-12-06 18:20',
      status: '已取消',
      originalTotal: 150,
      savedAmount: 0,
      total: 150,
      paidByBalance: false,
      earnedPoints: 0,
      items: [],
    },
  ];
  const members: MemberRecord[] = [
    {
      id: 'm1',
      name: '陈先生',
      phone: '13800001111',
      cardNo: 'HSL-001',
      homeStoreId: 'zigong-yan',
      tastePref: '盐商鲜麻',
      birthday: '1988-05-12',
      balance: 680,
      principalBalance: 600,
      bonusBalance: 80,
      points: 920,
      growth: 1450,
      activePlan: { id: 'year', name: '盐引年卡', discount: 0.88, expireAt: '2027-12-01' },
      coupons: [],
      logs: [],
      createdAt: '2026-01-15',
    },
  ];

  const allMetrics = computeOverviewMetrics(sampleDishes, orders, members, 'all');
  assert.equal(allMetrics.totalRevenue, 280);
  assert.equal(allMetrics.validOrderCount, 1);
  assert.equal(allMetrics.pendingKitchenCount, 1);
  assert.equal(allMetrics.soldOutDishCount, 1);
  assert.equal(allMetrics.activeSaltPassCount, 1);

  const shiliujingMetrics = computeOverviewMetrics(sampleDishes, orders, members, 'wenjiang-shiliujing');
  assert.equal(shiliujingMetrics.totalRevenue, 0);
  assert.equal(shiliujingMetrics.totalDishCount, 1);
});

test('spoken signage generator extracts dish, waiting cue, and FOH script from plain Chinese', () => {
  const scopedDishes = sampleDishes.filter((d) => d.storeId === 'wenjiang-shiliujing');
  const draft = generateSignageFromSpeech(
    '今天温江拾六井嫩仔姜刚到，自贡鲜锅兔特别脆，顺带提醒客人现炒要等十分钟',
    '今日灶头推荐',
    sampleStore,
    scopedDishes,
  );
  assert.match(draft.headline, /自贡鲜锅兔/);
  assert.match(draft.lifeNote, /十分钟/);
  assert.doesNotMatch(draft.lifeNote, /8–10/);
  assert.match(draft.priceNote, /¥58/);
  assert.equal(draft.featuredDishName, '自贡鲜锅兔');

  // Explicit duration must be preserved verbatim (Issue #7)
  const explicitWait = generateSignageFromSpeech(
    '这道菜需要等待三十分钟',
    '今日灶头推荐',
    sampleStore,
    scopedDishes,
  );
  assert.match(explicitWait.subhead, /三十分钟/);
  assert.match(explicitWait.lifeNote, /三十分钟/);
  assert.doesNotMatch(explicitWait.lifeNote, /8–10/);

  // Time range must be preserved verbatim (Issue #7)
  const rangeWait = generateSignageFromSpeech(
    '高峰期慢炖出锅大约需要15-20分钟',
    '暖心生活告示',
    sampleStore,
    scopedDishes,
  );
  assert.match(rangeWait.lifeNote, /15-20分钟/);
  assert.doesNotMatch(rangeWait.lifeNote, /8–10/);

  const chineseRangeWait = generateSignageFromSpeech(
    '招牌汤锅现烹需要十到十五分钟',
    '今日灶头推荐',
    sampleStore,
    scopedDishes,
  );
  assert.match(chineseRangeWait.lifeNote, /十到十五分钟/);
  assert.doesNotMatch(chineseRangeWait.lifeNote, /8–10/);

  // Wait hint without numbers must NOT invent digits (Issue #7)
  const genericWait = generateSignageFromSpeech(
    '今早降温下雨，今晚包间办寿宴，散台现炒稍候',
    '暖心生活告示',
    sampleStore,
    scopedDishes,
  );
  assert.match(genericWait.lifeNote, /稍候/);
  assert.doesNotMatch(genericWait.lifeNote, /\d/);
});

test('FOH/BOH collaboration stage progression and VI WCAG contrast calculation', () => {
  assert.equal(getNextCollabStage('design'), 'kitchen_trial');
  assert.equal(getNextCollabStage('kitchen_trial'), 'foh_tasting');
  assert.equal(getNextCollabStage('foh_tasting'), 'published');
  assert.equal(getNextCollabStage('published'), null);

  const spec = deriveThemeSpec('#6D2D17', '枣木红褐');
  assert.equal(spec.seedColor, '#6D2D17');
  assert.ok(spec.contrastOnSurface >= 7.0, `Expected high contrast on paper, got ${spec.contrastOnSurface}`);
  assert.ok(computeContrastRatio('#272016', '#F7F3EB') >= 12);

  // 封底酱褐 #432B27（PDF P1 实测）须达 WCAG AAA：对宣纸底与主底对比度均 ≥ 7.0
  const coverSpec = deriveThemeSpec('#432B27', '封底酱褐');
  assert.equal(coverSpec.seedColor, '#432B27');
  assert.ok(
    coverSpec.contrastOnSurface >= 7.0,
    `封底酱褐 #432B27 contrastOnSurface ${coverSpec.contrastOnSurface} < 7.0 (WCAG AAA)`,
  );
  assert.ok(
    coverSpec.contrastOnPrimary >= 7.0,
    `封底酱褐 #432B27 contrastOnPrimary ${coverSpec.contrastOnPrimary} < 7.0 (WCAG AAA)`,
  );
});

test('validateBrandThemeWcag passes AA-safe brand colors and blocks bright yellow #F5E6A8 with Chinese reason', () => {
  // 亮黄种子色对宣纸/主底对比度远低于 4.5:1，门禁须拦截并给出中文原因（含具体数值与 4.5:1 AA 门槛）
  const blocked = validateBrandThemeWcag(deriveThemeSpec('#F5E6A8', '亮黄'));
  assert.equal(blocked.ok, false);
  assert.ok(blocked.reason && blocked.reason.length > 0, '拦截时应返回中文 reason');
  assert.match(blocked.reason ?? '', /WCAG AA/);
  assert.match(blocked.reason ?? '', /4\.5:1/);
  assert.match(blocked.reason ?? '', /contrastOnSurface=/);

  // 封底酱褐（AAA）与盐商古铜（亮底 AA 安全色）应放行
  assert.equal(validateBrandThemeWcag(deriveThemeSpec('#432B27', '封底酱褐')).ok, true);
  assert.equal(validateBrandThemeWcag(deriveThemeSpec('#7A5E2E', '盐商古铜')).ok, true);
});

test('clampOverloadThresholdPct clamps to [70, 140] and falls back to 85 for non-finite input', () => {
  assert.equal(clampOverloadThresholdPct(50), 70);
  assert.equal(clampOverloadThresholdPct(70), 70);
  assert.equal(clampOverloadThresholdPct(85), 85);
  assert.equal(clampOverloadThresholdPct(140), 140);
  assert.equal(clampOverloadThresholdPct(150), 140);
  assert.equal(clampOverloadThresholdPct(Number.NaN), 85);
});

test('order status distribution computes per-store status counts and kitchen dish quantities', () => {
  const sampleOrders: AdminOrder[] = [
    {
      id: 'HSL-1',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '张先生',
      createdAt: '2026-12-07 11:10',
      status: '待接单',
      originalTotal: 120,
      savedAmount: 0,
      total: 120,
      paidByBalance: false,
      earnedPoints: 120,
      items: [
        { name: '开水白菜', photo: '/assets/dishes/hsl-01.jpg', spec: '标准', price: 68, qty: 2 },
      ],
    },
    {
      id: 'HSL-2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '李女士',
      createdAt: '2026-12-07 11:15',
      status: '炒制中',
      originalTotal: 78,
      savedAmount: 0,
      total: 78,
      paidByBalance: true,
      earnedPoints: 78,
      items: [
        { name: '脆皮乳鸽', photo: '/assets/dishes/hsl-02.jpg', spec: '标准', price: 78, qty: 3 },
      ],
    },
    {
      id: 'HSL-3',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: 'A03',
      diningType: '自提',
      guestName: '王先生',
      createdAt: '2026-12-07 11:20',
      status: '待取餐',
      originalTotal: 58,
      savedAmount: 0,
      total: 58,
      paidByBalance: false,
      earnedPoints: 58,
      items: [
        { name: '自贡鲜锅兔', photo: '/assets/dishes/hsl-63.jpg', spec: '微辣', price: 58, qty: 1 },
      ],
    },
    {
      id: 'HSL-4',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 05',
      diningType: '堂食',
      guestName: '周先生',
      createdAt: '2026-12-07 10:40',
      status: '已完成',
      originalTotal: 98,
      savedAmount: 0,
      total: 98,
      paidByBalance: true,
      earnedPoints: 98,
      items: [],
    },
  ];

  const allDist = computeOrderStatusDistribution(sampleOrders, 'all');
  assert.equal(allDist.totalCount, 4);
  assert.equal(allDist.activeKitchenCount, 3);
  assert.equal(allDist.pendingAccept, 1);
  assert.equal(allDist.cooking, 1);
  assert.equal(allDist.readyForPickup, 1);
  assert.equal(allDist.completed, 1);
  assert.equal(allDist.pendingDishQty, 2);
  assert.equal(allDist.cookingDishQty, 3);
  assert.equal(allDist.readyDishQty, 1);

  const zigongDist = computeOrderStatusDistribution(sampleOrders, 'zigong-yan');
  assert.equal(zigongDist.totalCount, 3);
  assert.equal(zigongDist.pendingAccept, 1);
  assert.equal(zigongDist.cooking, 1);
  assert.equal(zigongDist.readyForPickup, 0);
  assert.equal(zigongDist.completed, 1);
});

test('dish sales trend sparkline reflects real orders only and enforces store isolation', () => {
  const sampleOrders: AdminOrder[] = [
    {
      id: 'HSL-T1',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '张先生',
      createdAt: '2026-12-07 18:10',
      status: '待接单',
      originalTotal: 236,
      savedAmount: 0,
      total: 236,
      paidByBalance: false,
      earnedPoints: 236,
      items: [
        { dishId: 'zigong-yan-01', name: '自贡鲜锅兔', photo: '/assets/dishes/xianguo-tu.jpg', spec: '标准', price: 118, qty: 2 },
      ],
    },
    {
      id: 'HSL-T2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '李先生',
      createdAt: '2026-12-07 19:10',
      status: '已完成',
      originalTotal: 58,
      savedAmount: 0,
      total: 58,
      paidByBalance: false,
      earnedPoints: 58,
      items: [
        { dishId: 'wenjiang-shiliujing-01', name: '自贡鲜锅兔', photo: '/assets/dishes/xianguo-tu.jpg', spec: '标准', price: 58, qty: 1 },
      ],
    },
  ];
  const zeroTrends = computeDishSalesTrends(sampleDishes, [], 'all');
  assert.equal(zeroTrends['zigong-yan-01'].todayTotal, 0);

  const allTrends = computeDishSalesTrends(sampleDishes, sampleOrders, 'all');
  assert.equal(allTrends['zigong-yan-01'].hourlySeries[3], 2);
  assert.equal(allTrends['zigong-yan-01'].todayTotal, 2);
  assert.equal(allTrends['zigong-yan-01'].showCrossStore, true);
  assert.equal(allTrends['zigong-yan-01'].crossStoreTotal, 3);

  const isolatedTrends = computeDishSalesTrends(sampleDishes, sampleOrders, 'zigong-yan');
  assert.equal(isolatedTrends['zigong-yan-01'].showCrossStore, false);
  assert.equal(isolatedTrends['zigong-yan-01'].crossStoreTotal, 2);
  assert.equal(isolatedTrends['wenjiang-shiliujing-01'], undefined);
});

test('store efficiency insights isolate single store and calculate capacity-normalized queue pressure', () => {
  const stores: StoreProfile[] = [
    sampleStore, // capacity 6
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const orders: AdminOrder[] = [
    {
      id: 'HSL-E1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈先生',
      createdAt: '2026-12-07 18:20',
      status: '炒制中',
      originalTotal: 120,
      savedAmount: 0,
      total: 120,
      paidByBalance: true,
      earnedPoints: 120,
      prepMinutes: 19,
      items: [{ name: '自贡鲜锅兔', photo: '/assets/dishes/hsl-63.jpg', spec: '标准', price: 58, qty: 2 }],
    },
    {
      id: 'HSL-E2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '周先生',
      createdAt: '2026-12-07 18:40',
      status: '已完成',
      originalTotal: 200,
      savedAmount: 0,
      total: 200,
      paidByBalance: true,
      earnedPoints: 200,
      prepMinutes: 11,
      items: [{ name: '开水白菜', photo: '/assets/dishes/hsl-01.jpg', spec: '标准', price: 68, qty: 1 }],
    },
  ];

  const summary = computeStoreEfficiencyInsights(stores, orders, 'all');
  assert.equal(summary.peakWindow, '18:00–19:00');
  assert.equal(summary.overallAvgMinutes, 15);
  assert.equal(summary.stores.length, 2);

  // Single-store isolation restricts output strictly to that store
  const isolated = computeStoreEfficiencyInsights(stores, orders, 'zigong-yan');
  assert.equal(isolated.scopeStoreId, 'zigong-yan');
  assert.equal(isolated.stores.length, 1);
  assert.equal(isolated.stores[0].storeId, 'zigong-yan');
  assert.equal(isolated.overallAvgMinutes, 11);
  assert.equal(isolated.hourlyBreakdown.length, 1);
});

test('cooking progress tracks elapsed vs critical-path estimate without 6h cliff and flags warning/overdue', () => {
  const baseOrder: AdminOrder = {
    id: 'HSL-COOK-2',
    storeId: 'zigong-yan',
    storeName: '何世榴 · 自贡宴',
    tableOrCode: '雅席 01',
    diningType: '堂食',
    guestName: '陈先生',
    createdAt: '2026-12-07 18:00',
    acceptedAtIso: '2026-12-07T18:00:00.000Z',
    status: '炒制中',
    originalTotal: 150,
    savedAmount: 0,
    total: 150,
    paidByBalance: true,
    earnedPoints: 150,
    prepMinutes: 15,
    items: [{ name: '鲜锅兔', photo: '/assets/dishes/hsl-63.jpg', spec: '标准', price: 88, qty: 2 }],
  };

  const at10Min = Date.parse('2026-12-07T18:10:00.000Z');
  const normal = computeCookingProgress(baseOrder, at10Min);
  assert.equal(normal.estimatedMinutes, 15);
  assert.equal(normal.elapsedMinutes, 10);
  assert.equal(normal.urgency, 'normal');
  assert.equal(normal.progressPct, 67);

  // 80%+ enters warning buffer before actual overdue
  const at13Min = Date.parse('2026-12-07T18:13:00.000Z');
  const warning = computeCookingProgress(baseOrder, at13Min);
  assert.equal(warning.urgency, 'warning');
  assert.equal(warning.isOverdue, false);

  // Even 7 hours later (>6h), still computes real overdue instead of snapping back by ID parity!
  const at7HoursLater = Date.parse('2026-12-08T01:00:00.000Z');
  const longOverdue = computeCookingProgress(baseOrder, at7HoursLater);
  assert.equal(longOverdue.isOverdue, true);
  assert.equal(longOverdue.urgency, 'overdue');
  assert.equal(longOverdue.elapsedMinutes, 420);
  assert.equal(longOverdue.overdueMinutes, 405);
});

test('store heatmap excludes completed orders and SCADA alarm applies hysteresis & cooldown', () => {
  const stores: StoreProfile[] = [
    { ...sampleStore, id: 'wenjiang-shiliujing', kitchenCapacity: 6 },
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  // 6 completed orders in zigong-yan must NOT trigger active overload when kitchen is idle!
  const completedOrders: AdminOrder[] = Array.from({ length: 6 }, (_, i) => ({
    id: `HSL-DONE-${i}`,
    storeId: 'zigong-yan' as const,
    storeName: '何世榴 · 自贡宴',
    tableOrCode: `雅席 0${i + 1}`,
    diningType: '堂食' as const,
    guestName: '客',
    createdAt: '2026-12-07 12:00',
    status: '已完成' as const,
    originalTotal: 200,
    savedAmount: 0,
    total: 200,
    paidByBalance: false,
    earnedPoints: 200,
    items: [{ name: '开水白菜', photo: '/assets/dishes/hsl-01.jpg', spec: '标准', price: 68, qty: 4 }],
  }));

  const activeBusyOrders: AdminOrder[] = [
    {
      id: 'HSL-H1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-07 18:10',
      status: '炒制中',
      originalTotal: 180,
      savedAmount: 0,
      total: 180,
      paidByBalance: false,
      earnedPoints: 180,
      items: [{ name: '鲜锅兔', photo: '/assets/dishes/hsl-63.jpg', spec: '标准', price: 88, qty: 4 }],
    },
    {
      id: 'HSL-H2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-07 18:12',
      status: '待接单',
      originalTotal: 120,
      savedAmount: 0,
      total: 120,
      paidByBalance: false,
      earnedPoints: 120,
      items: [{ name: '火爆腰花', photo: '/assets/dishes/hsl-64.jpg', spec: '标准', price: 62, qty: 2 }],
    },
  ];

  const rows = computeStoreHeatmap(stores, [...completedOrders, ...activeBusyOrders]);
  const busyStore = rows.find((r) => r.storeId === 'wenjiang-shiliujing')!;
  const idleStore = rows.find((r) => r.storeId === 'zigong-yan')!;
  assert.equal(busyStore.busyLevel, 'overload');
  assert.equal(idleStore.busyLevel, 'idle');
  assert.equal(idleStore.rawLoadPct, 0);
  assert.equal(idleStore.completedCount, 6);

  // SCADA voice state machine: latches at >=85%, suppresses inside cooldown, respects hysteresis & ack
  const t0 = 1_000_000;
  const c1 = evaluateVoiceAlertCycle(rows, createInitialVoiceAlertState(), t0, 180_000);
  assert.equal(c1.storesToAnnounce.length, 1);
  assert.equal(c1.storesToAnnounce[0].storeId, 'wenjiang-shiliujing');

  // Inside 180s cooldown, even if active count changes, does NOT re-announce
  const c2 = evaluateVoiceAlertCycle(rows, c1.nextState, t0 + 30_000, 180_000);
  assert.equal(c2.storesToAnnounce.length, 0);
  assert.equal(c2.activeLatchedRows.length, 1);

  // Hysteresis keeps store latched at 78% (>=75%) without re-announcing
  const hysteresisRows = rows.map((r) =>
    r.storeId === 'wenjiang-shiliujing' ? { ...r, rawLoadPct: 78, loadPct: 78 } : r,
  );
  const c3 = evaluateVoiceAlertCycle(hysteresisRows, c2.nextState, t0 + 40_000, 180_000);
  assert.equal(c3.activeLatchedRows.length, 1);

  // Acknowledge silences store even after cooldown passes
  const acked = acknowledgeStoreAlert(c3.nextState, ['wenjiang-shiliujing'], t0 + 50_000, 600_000);
  const c4 = evaluateVoiceAlertCycle(rows, acked, t0 + 200_000, 180_000);
  assert.equal(c4.storesToAnnounce.length, 0);
});

test('dynamic snooze queue mutes only the ignored store for 15 minutes and auto-expires', () => {
  assert.equal(STORE_SNOOZE_DURATION_MS, 15 * 60_000);

  const twoOverloadedRows = [
    {
      storeId: 'wenjiang-shiliujing' as const,
      shortName: '温江拾六井',
      name: '温江 · 拾六井',
      orderCount: 2,
      activeCount: 2,
      completedCount: 0,
      portionCount: 6,
      activePortionCount: 6,
      kitchenCapacity: 6,
      rawLoadPct: 122,
      loadPct: 100,
      busyLevel: 'overload' as const,
      busyLabel: '超负荷',
    },
    {
      storeId: 'zigong-shiliujing' as const,
      shortName: '自贡拾六井',
      name: '自贡 · 拾六井',
      orderCount: 2,
      activeCount: 2,
      completedCount: 0,
      portionCount: 5,
      activePortionCount: 5,
      kitchenCapacity: 6,
      rawLoadPct: 108,
      loadPct: 100,
      busyLevel: 'overload' as const,
      busyLabel: '超负荷',
    },
  ];

  const t0 = 5_000_000;
  const c1 = evaluateVoiceAlertCycle(twoOverloadedRows, createInitialVoiceAlertState(), t0, 180_000);
  assert.equal(c1.storesToAnnounce.length, 2);

  // Snooze ONLY 温江拾六井 for 15 minutes (900,000ms)
  const snoozedOne = snoozeStoreAlert(
    c1.nextState,
    { storeId: 'wenjiang-shiliujing', shortName: '温江拾六井' },
    t0 + 10_000,
  );
  const queueAtSnooze = getActiveSnoozeQueue(snoozedOne, t0 + 10_000);
  assert.equal(queueAtSnooze.length, 1);
  assert.equal(queueAtSnooze[0].storeId, 'wenjiang-shiliujing');
  assert.equal(queueAtSnooze[0].remainingMinutes, 15);

  // After cooldown passes (190s), 自贡拾六井 MUST still re-announce while 温江拾六井 stays muted!
  const c2 = evaluateVoiceAlertCycle(twoOverloadedRows, snoozedOne, t0 + 190_000, 180_000);
  assert.deepEqual(
    c2.storesToAnnounce.map((r) => r.storeId),
    ['zigong-shiliujing'],
  );
  assert.equal(getActiveSnoozeQueue(c2.nextState, t0 + 190_000).length, 1);
  assert.equal(getActiveSnoozeQueue(c2.nextState, t0 + 190_000)[0].remainingMinutes, 12);

  // Even if 温江拾六井 briefly dips below 75% and bounces back within 15 minutes, snooze remains active
  const dippedRows = twoOverloadedRows.map((r) =>
    r.storeId === 'wenjiang-shiliujing' ? { ...r, rawLoadPct: 40, loadPct: 40, busyLevel: 'moderate' as const } : r,
  );
  const cDip = evaluateVoiceAlertCycle(dippedRows, c2.nextState, t0 + 300_000, 180_000);
  const cBounce = evaluateVoiceAlertCycle(twoOverloadedRows, cDip.nextState, t0 + 400_000, 180_000);
  assert.equal(
    cBounce.storesToAnnounce.some((r) => r.storeId === 'wenjiang-shiliujing'),
    false,
  );

  // Once 15 minutes elapse (t0 + 10_000 + 900_000), queue expires and 温江拾六井 resumes announcing
  const after15Min = t0 + 10_000 + STORE_SNOOZE_DURATION_MS;
  assert.equal(getActiveSnoozeQueue(cBounce.nextState, after15Min).length, 0);
  const cExpired = evaluateVoiceAlertCycle(twoOverloadedRows, cBounce.nextState, after15Min, 180_000);
  assert.equal(
    cExpired.storesToAnnounce.some((r) => r.storeId === 'wenjiang-shiliujing'),
    true,
  );

  // Manual unsnooze immediately removes only the target store from the queue
  const snoozedTwo = snoozeStoreAlert(
    snoozeStoreAlert(c1.nextState, { storeId: 'wenjiang-shiliujing', shortName: '温江拾六井' }, t0, 900_000),
    { storeId: 'zigong-shiliujing', shortName: '自贡拾六井' },
    t0 + 60_000,
    900_000,
  );
  const unsnoozedOne = unsnoozeStoreAlert(snoozedTwo, 'wenjiang-shiliujing', t0 + 70_000);
  assert.deepEqual(
    getActiveSnoozeQueue(unsnoozedOne, t0 + 70_000).map((s) => s.storeId),
    ['zigong-shiliujing'],
  );
});

test('filterOverdueOrdersForStore isolates target store and surfaces only overdue cooking orders by urgency', () => {
  const nowMs = Date.parse('2026-12-07T18:30:00.000Z');
  const orders: AdminOrder[] = [
    {
      id: 'HSL-OVER-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈先生',
      createdAt: '2026-12-07 18:10',
      acceptedAtIso: '2026-12-07T18:10:00.000Z', // elapsed 20m > 14m (+6m overdue)
      status: '炒制中',
      originalTotal: 120,
      savedAmount: 0,
      total: 120,
      paidByBalance: false,
      earnedPoints: 120,
      prepMinutes: 14,
      items: [],
    },
    {
      id: 'HSL-WAIT-2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-07 18:00',
      status: '待接单',
      originalTotal: 150,
      savedAmount: 0,
      total: 150,
      paidByBalance: false,
      earnedPoints: 150,
      prepMinutes: 10,
      items: [],
    },
    {
      id: 'HSL-OTHER-3',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '周先生',
      createdAt: '2026-12-07 18:05',
      acceptedAtIso: '2026-12-07T18:05:00.000Z', // elapsed 25m > 15m (+10m overdue)
      status: '炒制中',
      originalTotal: 200,
      savedAmount: 0,
      total: 200,
      paidByBalance: true,
      earnedPoints: 200,
      prepMinutes: 15,
      items: [],
    },
  ];

  assert.equal(isOrderCurrentlyOverdue(orders[0], nowMs), true);
  assert.equal(isOrderCurrentlyOverdue(orders[1], nowMs), false); // 待接单 excluded

  const shiliujingOverdue = filterOverdueOrdersForStore(orders, 'wenjiang-shiliujing', nowMs);
  assert.deepEqual(
    shiliujingOverdue.map((o) => o.id),
    ['HSL-OVER-1'],
  );

  const allOverdue = filterOverdueOrdersForStore(orders, 'all', nowMs);
  assert.deepEqual(
    allOverdue.map((o) => o.id),
    ['HSL-OTHER-3', 'HSL-OVER-1'], // -10m slack precedes -6m slack
  );
});

test('computeStoreThroughputTrend aggregates hourly traffic per store and enforces single-store isolation', () => {
  const stores: StoreProfile[] = [
    sampleStore, // wenjiang-shiliujing
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const orders: AdminOrder[] = [
    {
      id: 'HSL-TR-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-07 18:10',
      status: '炒制中',
      originalTotal: 150,
      savedAmount: 0,
      total: 150,
      paidByBalance: false,
      earnedPoints: 150,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 3 }],
    },
    {
      id: 'HSL-TR-2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-07 18:30',
      status: '待接单',
      originalTotal: 200,
      savedAmount: 0,
      total: 200,
      paidByBalance: true,
      earnedPoints: 200,
      items: [{ name: '开水白菜', photo: '', spec: '标准', price: 68, qty: 2 }],
    },
    {
      id: 'HSL-TR-3',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '丙',
      createdAt: '2026-12-07 18:45',
      status: '已取消',
      originalTotal: 100,
      savedAmount: 0,
      total: 100,
      paidByBalance: false,
      earnedPoints: 0,
      items: [{ name: '火爆腰花', photo: '', spec: '标准', price: 62, qty: 4 }],
    },
  ];

  const portionsTrend = computeStoreThroughputTrend(stores, orders, 'all', 'portions');
  assert.equal(portionsTrend.series.length, 2);
  assert.equal(portionsTrend.totalValue, 5); // cancelled order excluded
  assert.equal(portionsTrend.peakTimeLabel, '18:00');
  assert.equal(portionsTrend.peakTimeValue, 5);
  const slot18 = portionsTrend.points.find((p) => p.time === '18:00')!;
  assert.equal(slot18['wenjiang-shiliujing'], 3);
  assert.equal(slot18['zigong-yan'], 2);

  const ordersTrend = computeStoreThroughputTrend(stores, orders, 'zigong-yan', 'orders');
  assert.equal(ordersTrend.series.length, 1);
  assert.equal(ordersTrend.series[0].storeId, 'zigong-yan');
  assert.equal(ordersTrend.totalValue, 1);
});

test('computeStoreThroughputComparison compares today vs yesterday throughput & revenue with store isolation', () => {
  const stores: StoreProfile[] = [
    sampleStore,
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const todayOrders: AdminOrder[] = [
    {
      id: 'T-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-06 18:10',
      status: '炒制中',
      originalTotal: 300,
      savedAmount: 0,
      total: 300,
      paidByBalance: false,
      earnedPoints: 300,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 6 }],
    },
  ];
  const yesterdayOrders: AdminOrder[] = [
    {
      id: 'Y-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-05 18:20',
      status: '已完成',
      originalTotal: 200,
      savedAmount: 0,
      total: 200,
      paidByBalance: false,
      earnedPoints: 200,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 3 }],
    },
    {
      id: 'Y-2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '丙',
      createdAt: '2026-12-05 12:15',
      status: '已完成',
      originalTotal: 400,
      savedAmount: 0,
      total: 400,
      paidByBalance: true,
      earnedPoints: 400,
      items: [{ name: '开水白菜', photo: '', spec: '标准', price: 68, qty: 4 }],
    },
  ];

  // Isolated to wenjiang-shiliujing: ignores zigong-yan yesterday order
  const isolated = computeStoreThroughputComparison(
    stores,
    todayOrders,
    yesterdayOrders,
    'wenjiang-shiliujing',
    'portions',
  );
  assert.equal(isolated.scopeLabel, '温江拾六井');
  assert.equal(isolated.todayTotal, 6);
  assert.equal(isolated.yesterdayTotal, 3);
  assert.equal(isolated.trafficDeltaPct, 100);
  assert.equal(isolated.todayRevenue, 300);
  assert.equal(isolated.yesterdayRevenue, 200);
  assert.equal(isolated.revenueDeltaPct, 50);
  const slot18 = isolated.points.find((p) => p.time === '18:00')!;
  assert.equal(slot18.today, 6);
  assert.equal(slot18.yesterday, 3);
  assert.equal(slot18.delta, 3);
});

test('computeThroughputForecast predicts next 4 hours with anchor continuity, historical weighting, and store isolation', () => {
  const stores: StoreProfile[] = [
    sampleStore,
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const todayOrders: AdminOrder[] = [
    {
      id: 'F-T1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-06 18:20',
      status: '炒制中',
      originalTotal: 176,
      savedAmount: 0,
      total: 176,
      paidByBalance: false,
      earnedPoints: 176,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 4 }],
    },
    {
      id: 'F-T2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-06 12:15',
      status: '已完成',
      originalTotal: 136,
      savedAmount: 0,
      total: 136,
      paidByBalance: true,
      earnedPoints: 136,
      items: [{ name: '开水白菜', photo: '', spec: '标准', price: 68, qty: 2 }],
    },
  ];
  const yesterdayOrders: AdminOrder[] = [
    {
      id: 'F-Y1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '丙',
      createdAt: '2026-12-05 18:10',
      status: '已完成',
      originalTotal: 176,
      savedAmount: 0,
      total: 176,
      paidByBalance: false,
      earnedPoints: 176,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 2 }],
    },
    {
      id: 'F-Y2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '丁',
      createdAt: '2026-12-05 19:20',
      status: '已完成',
      originalTotal: 150,
      savedAmount: 0,
      total: 150,
      paidByBalance: false,
      earnedPoints: 150,
      items: [
        { name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 2 },
        { name: '火爆腰花', photo: '', spec: '标准', price: 62, qty: 2 },
      ],
    },
    {
      id: 'F-Y3',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '戊',
      createdAt: '2026-12-05 19:30',
      status: '已完成',
      originalTotal: 256,
      savedAmount: 0,
      total: 256,
      paidByBalance: true,
      earnedPoints: 256,
      items: [{ name: '双味脆皮鱼', photo: '', spec: '标准', price: 128, qty: 2 }],
    },
  ];

  const scoped = computeThroughputForecast(
    stores,
    todayOrders,
    yesterdayOrders,
    'wenjiang-shiliujing',
    'portions',
    18,
  );
  assert.equal(scoped.scopeLabel, '温江拾六井');
  assert.equal(scoped.anchorHour, 18);
  assert.equal(scoped.horizonLabel, '19:00–22:00');
  const forecastWindow = scoped.points.filter((p) => p.isForecastWindow);
  assert.equal(forecastWindow.length, 4);
  assert.deepEqual(
    forecastWindow.map((p) => p.time),
    ['19:00', '20:00', '21:00', '22:00'],
  );
  // Anchor point (18:00) bridges both actual and forecast seamlessly
  const anchorPt = scoped.points.find((p) => p.hour === 18)!;
  assert.equal(anchorPt.actual, 4);
  assert.equal(anchorPt.forecast, 4);
  assert.ok(anchorPt.prepPriority && anchorPt.prepPriorityLabel);
  assert.ok(scoped.forecast4hTotal > 0);
  // Forecast window points include stocking & dispatch priority recommendations
  for (const pt of forecastWindow) {
    assert.ok(pt.prepPriority, `Missing prepPriority for ${pt.time}`);
    assert.ok(pt.prepPriorityLabel && pt.prepPriorityLabel.length > 0);
    assert.ok(pt.prepActionHint && pt.prepActionHint.length > 0);
  }
  const peakPt = forecastWindow.find((p) => p.time === scoped.peakForecastTime)!;
  assert.ok(peakPt.prepPriority === 'urgent' || peakPt.prepPriority === 'high');
  // Single-store isolation must exclude zigong-yan's 双味脆皮鱼 from prepTargets
  assert.equal(
    scoped.prepTargets.some((t) => t.name === '双味脆皮鱼'),
    false,
  );
  assert.equal(scoped.prepTargets[0].name, '鲜锅兔');
});

test('applyStaffDispatchToStore boosts target store capacity, records feedback, and reduces heatmap load below overload', () => {
  const stores: StoreProfile[] = [
    { ...sampleStore, id: 'wenjiang-shiliujing', kitchenCapacity: 6 },
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const orders: AdminOrder[] = [
    {
      id: 'D-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-06 18:45',
      status: '待接单',
      originalTotal: 184,
      savedAmount: 0,
      total: 184,
      paidByBalance: false,
      earnedPoints: 184,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 3 }],
    },
    {
      id: 'D-2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈志强',
      createdAt: '2026-12-06 18:28',
      status: '炒制中',
      originalTotal: 188,
      savedAmount: 0,
      total: 188,
      paidByBalance: true,
      earnedPoints: 188,
      items: [{ name: '火爆腰花', photo: '', spec: '标准', price: 62, qty: 3 }],
    },
  ];

  const beforeRows = computeStoreHeatmap(stores, orders);
  assert.equal(beforeRows[0].busyLevel, 'overload');
  assert.equal(beforeRows[0].rawLoadPct, 122);

  // Emergency center lists only overloaded un-snoozed stores
  const emergencyBefore = getEmergencyCenterRows(beforeRows, [], []);
  assert.deepEqual(
    emergencyBefore.map((r) => r.storeId),
    ['wenjiang-shiliujing'],
  );

  // Dispatch +2 staff (+4 capacityBoost) to 温江拾六井
  const dispatched = applyStaffDispatchToStore(stores, 'wenjiang-shiliujing', {
    addedStaff: 2,
    capacityBoost: 4,
    dispatchedAt: '2026-12-07 23:30',
  });
  assert.equal(dispatched.updatedStore.kitchenCapacity, 10);
  assert.equal(dispatched.stores.find((s) => s.id === 'zigong-yan')?.kitchenCapacity, 10);
  assert.equal(dispatched.dispatchRecord.previousCapacity, 6);
  assert.equal(dispatched.dispatchRecord.newCapacity, 10);
  assert.equal(dispatched.dispatchRecord.addedStaff, 2);

  const afterRows = computeStoreHeatmap(dispatched.stores, orders);
  const targetAfter = afterRows.find((r) => r.storeId === 'wenjiang-shiliujing')!;
  assert.equal(targetAfter.rawLoadPct, 73);
  assert.equal(targetAfter.busyLevel, 'busy');

  // Tracked store stays visible inside active emergency modal session so user sees confirmation
  const emergencyAfter = getEmergencyCenterRows(afterRows, ['wenjiang-shiliujing'], []);
  assert.equal(emergencyAfter.length, 1);
  assert.equal(emergencyAfter[0].rawLoadPct, 73);

  // Invalid inputs throw clean validation errors
  assert.throws(() => applyStaffDispatchToStore(stores, 'missing-store' as never));
  assert.throws(() => applyStaffDispatchToStore(stores, 'wenjiang-shiliujing', { addedStaff: 0 }));
});

test('shouldRefetchForSseRevision deduplicates self-echo revisions and applyOptimisticOrderAdvance updates safely', () => {
  assert.equal(shouldRefetchForSseRevision(12, undefined), false);
  assert.equal(shouldRefetchForSseRevision(12, Number.NaN), false);
  assert.equal(shouldRefetchForSseRevision(12, 11), false);
  assert.equal(shouldRefetchForSseRevision(12, 12), false);
  assert.equal(shouldRefetchForSseRevision(12, 13), true);

  const orders: AdminOrder[] = [
    {
      id: 'OPT-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-07 18:10',
      status: '待接单',
      demoElapsedMinutes: 8,
      originalTotal: 120,
      savedAmount: 0,
      total: 120,
      paidByBalance: false,
      earnedPoints: 120,
      items: [],
    },
    {
      id: 'OPT-2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '陈先生',
      createdAt: '2026-12-07 18:00',
      status: '已完成',
      originalTotal: 200,
      savedAmount: 0,
      total: 200,
      paidByBalance: true,
      earnedPoints: 200,
      items: [],
    },
  ];

  const nowIso = '2026-12-07T18:20:00.000Z';
  const next = applyOptimisticOrderAdvance(orders, 'OPT-1', '炒制中', nowIso);
  assert.equal(next[0].status, '炒制中');
  assert.equal(next[0].acceptedAtIso, nowIso);
  assert.equal(next[0].demoElapsedMinutes, undefined);
  assert.equal(next[1].status, '已完成');

  // Invalid transition leaves order untouched
  const invalid = applyOptimisticOrderAdvance(orders, 'OPT-1', '已完成', nowIso);
  assert.equal(invalid[0].status, '待接单');
});

test('computeDispatchLoadReductionPrediction projects 30-min load drop from rawLoadPct and historical orders', () => {
  const stores: StoreProfile[] = [
    { ...sampleStore, id: 'wenjiang-shiliujing', kitchenCapacity: 6 },
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const todayOrders: AdminOrder[] = [
    {
      id: 'P-T1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-06 18:20',
      status: '炒制中',
      originalTotal: 184,
      savedAmount: 0,
      total: 184,
      paidByBalance: false,
      earnedPoints: 184,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 3 }],
    },
    {
      id: 'P-T2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈志强',
      createdAt: '2026-12-06 18:35',
      status: '待接单',
      originalTotal: 188,
      savedAmount: 0,
      total: 188,
      paidByBalance: true,
      earnedPoints: 188,
      items: [{ name: '火爆腰花', photo: '', spec: '标准', price: 62, qty: 3 }],
    },
  ];
  const yesterdayOrders: AdminOrder[] = [
    {
      id: 'P-Y1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '周客',
      createdAt: '2026-12-05 18:15',
      status: '已完成',
      originalTotal: 140,
      savedAmount: 0,
      total: 140,
      paidByBalance: false,
      earnedPoints: 140,
      items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 88, qty: 2 }],
    },
    {
      id: 'P-Y2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '刘客',
      createdAt: '2026-12-05 18:40',
      status: '已完成',
      originalTotal: 500,
      savedAmount: 0,
      total: 500,
      paidByBalance: true,
      earnedPoints: 500,
      items: [{ name: '开水白菜', photo: '', spec: '标准', price: 68, qty: 8 }],
    },
  ];

  const dispatched = applyStaffDispatchToStore(stores, 'wenjiang-shiliujing', {
    addedStaff: 2,
    capacityBoost: 4,
    dispatchedAt: '2026-12-08 02:45',
  });
  const afterHeatmapRow = computeStoreHeatmap(dispatched.stores, todayOrders).find(
    (r) => r.storeId === 'wenjiang-shiliujing',
  )!;

  const prediction = computeDispatchLoadReductionPrediction(
    afterHeatmapRow,
    todayOrders,
    yesterdayOrders,
    { dispatchRecord: dispatched.dispatchRecord, anchorHourOverride: 18 },
  );

  assert.equal(prediction.baselineLoadPct, 122);
  assert.equal(prediction.immediateLoadPct, 73);
  assert.ok(prediction.projectedLoadPct30m < prediction.immediateLoadPct);
  assert.ok(prediction.dropPctPoints >= 50);
  assert.ok(prediction.relativeDropPct > 40);
  assert.equal(prediction.historicalRefSlot, '18:00–19:00');
  // Store isolation: zigong-yan's 8 portions must not inflate wenjiang-shiliujing's incoming estimate
  assert.ok(prediction.historicalIncoming30mPortions <= 3);
});

test('sortAndFilterEmergencyRows sorts by busyLevel or estimated overdue duration and filters by busy status', () => {
  const nowMs = Date.parse('2026-12-08T18:40:00.000Z');
  const rows = [
    {
      storeId: 'zigong-shiliujing' as const,
      shortName: '自贡拾六井',
      name: '自贡 · 拾六井',
      orderCount: 2,
      activeCount: 2,
      completedCount: 0,
      portionCount: 7,
      activePortionCount: 7,
      kitchenCapacity: 6,
      rawLoadPct: 140,
      loadPct: 100,
      busyLevel: 'overload' as const,
      busyLabel: '超负荷',
    },
    {
      storeId: 'wenjiang-shiliujing' as const,
      shortName: '温江拾六井',
      name: '温江 · 拾六井',
      orderCount: 2,
      activeCount: 2,
      completedCount: 0,
      portionCount: 5,
      activePortionCount: 5,
      kitchenCapacity: 6,
      rawLoadPct: 95,
      loadPct: 95,
      busyLevel: 'overload' as const,
      busyLabel: '超负荷',
    },
    {
      storeId: 'zigong-yan' as const,
      shortName: '自贡宴',
      name: '何世榴 · 自贡宴',
      orderCount: 1,
      activeCount: 1,
      completedCount: 0,
      portionCount: 4,
      activePortionCount: 4,
      kitchenCapacity: 10,
      rawLoadPct: 70,
      loadPct: 70,
      busyLevel: 'busy' as const,
      busyLabel: '繁忙',
    },
  ];
  const orders: AdminOrder[] = [
    {
      id: 'E-1',
      storeId: 'zigong-shiliujing',
      storeName: '自贡 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-08 18:24',
      acceptedAtIso: '2026-12-08T18:24:00.000Z', // 16m elapsed vs 14m prep -> +2m overdue
      status: '炒制中',
      originalTotal: 150,
      savedAmount: 0,
      total: 150,
      paidByBalance: false,
      earnedPoints: 150,
      prepMinutes: 14,
      items: [],
    },
    {
      id: 'E-2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-08 18:10',
      acceptedAtIso: '2026-12-08T18:10:00.000Z', // 30m elapsed vs 15m prep -> +15m overdue
      status: '炒制中',
      originalTotal: 180,
      savedAmount: 0,
      total: 180,
      paidByBalance: true,
      earnedPoints: 180,
      prepMinutes: 15,
      items: [],
    },
  ];

  // Sort by busyLevel: higher rawLoadPct (140% zigong-shiliujing) precedes 95% wenjiang-shiliujing
  const byBusy = sortAndFilterEmergencyRows(rows, orders, {
    sortBy: 'busyLevel',
    busyFilter: 'all',
    nowMs,
  });
  assert.deepEqual(
    byBusy.map((r) => r.storeId),
    ['zigong-shiliujing', 'wenjiang-shiliujing', 'zigong-yan'],
  );
  assert.equal(byBusy[0].estimatedOverdueMinutes, 2);
  assert.equal(byBusy[1].estimatedOverdueMinutes, 15);

  // Sort by overdueMinutes: deeper overdue (+15m wenjiang-shiliujing) bubbles to the very top
  const byOverdue = sortAndFilterEmergencyRows(rows, orders, {
    sortBy: 'overdueMinutes',
    busyFilter: 'all',
    nowMs,
  });
  assert.deepEqual(
    byOverdue.map((r) => r.storeId),
    ['wenjiang-shiliujing', 'zigong-shiliujing', 'zigong-yan'],
  );

  // Busy filter isolates only overload stores
  const overloadOnly = sortAndFilterEmergencyRows(rows, orders, {
    sortBy: 'overdueMinutes',
    busyFilter: 'overload',
    nowMs,
  });
  assert.deepEqual(
    overloadOnly.map((r) => r.storeId),
    ['wenjiang-shiliujing', 'zigong-shiliujing'],
  );
});

test('computeOverloadAlertCountdown ticks remaining processing & recovery countdown per second and tracks latchedAt', () => {
  const row = {
    storeId: 'wenjiang-shiliujing' as const,
    shortName: '温江拾六井',
    name: '温江 · 拾六井',
    orderCount: 2,
    activeCount: 2,
    completedCount: 0,
    portionCount: 6,
    activePortionCount: 6,
    kitchenCapacity: 6,
    rawLoadPct: 122,
    loadPct: 100,
    busyLevel: 'overload' as const,
    busyLabel: '超负荷',
  };
  const orders: AdminOrder[] = [
    {
      id: 'O-WAIT',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-06 18:45',
      status: '待接单',
      originalTotal: 184,
      savedAmount: 0,
      total: 184,
      paidByBalance: false,
      earnedPoints: 184,
      prepMinutes: 16,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 3 }],
    },
    {
      id: 'O-COOK',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈志强',
      createdAt: '2026-12-06 18:28',
      status: '炒制中',
      originalTotal: 188,
      savedAmount: 0,
      total: 188,
      paidByBalance: true,
      earnedPoints: 188,
      prepMinutes: 14,
      demoElapsedMinutes: 18,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 3 }],
    },
  ];

  const t0 = Date.UTC(2026, 11, 8, 11, 0, 0);
  const cycle1 = evaluateVoiceAlertCycle([row], createInitialVoiceAlertState(), t0, 180_000);
  assert.equal(cycle1.nextState.latchedAt?.['wenjiang-shiliujing'], t0);

  // Subsequent evaluation while latched preserves original latchedAt timestamp
  const cycle2 = evaluateVoiceAlertCycle([row], cycle1.nextState, t0 + 5_000, 180_000);
  assert.equal(cycle2.nextState.latchedAt?.['wenjiang-shiliujing'], t0);

  const c0 = computeOverloadAlertCountdown(row, orders, { anchorMs: t0, nowMs: t0 });
  const c1 = computeOverloadAlertCountdown(row, orders, { anchorMs: t0, nowMs: t0 + 1000 });
  const c15 = computeOverloadAlertCountdown(row, orders, { anchorMs: t0, nowMs: t0 + 15_000 });

  assert.equal(c0.remainingProcessingSeconds, 960);
  assert.equal(c0.remainingFormatted, '16:00');
  assert.ok(c0.recoveryCountdownSeconds > 0 && c0.recoveryCountdownSeconds < c0.remainingProcessingSeconds);

  // Exactly 1-second and 15-second decrements without jittering estimatedNormalAtMs
  assert.equal(c1.remainingProcessingSeconds, c0.remainingProcessingSeconds - 1);
  assert.equal(c1.recoveryCountdownSeconds, c0.recoveryCountdownSeconds - 1);
  assert.equal(c1.remainingFormatted, '15:59');
  assert.equal(c15.remainingProcessingSeconds, c0.remainingProcessingSeconds - 15);
  assert.equal(c15.recoveryCountdownSeconds, c0.recoveryCountdownSeconds - 15);
  assert.equal(c1.estimatedNormalAtMs, c0.estimatedNormalAtMs);
  assert.equal(c15.estimatedNormalAtMs, c0.estimatedNormalAtMs);
  assert.equal(c0.overdueOrderCount, 1);

  // Clamps cleanly at 0 when elapsed exceeds base duration
  const cExpired = computeOverloadAlertCountdown(row, orders, {
    anchorMs: t0,
    nowMs: t0 + 3_600_000,
  });
  assert.equal(cExpired.remainingProcessingSeconds, 0);
  assert.equal(cExpired.recoveryCountdownSeconds, 0);
  assert.equal(cExpired.remainingFormatted, '00:00');
  assert.equal(cExpired.recoveryFormatted, '00:00');

  // Releasing latch clears latchedAt entry
  const released = evaluateVoiceAlertCycle(
    [{ ...row, rawLoadPct: 40, loadPct: 40, busyLevel: 'moderate' }],
    cycle2.nextState,
    t0 + 20_000,
    180_000,
  );
  assert.equal(released.nextState.latchedAt?.['wenjiang-shiliujing'], undefined);
});

test('configurable overload threshold adjusts heatmap classification and suppresses false voice alarms when raised', () => {
  const stores: StoreProfile[] = [
    {
      ...sampleStore,
      id: 'wenjiang-shiliujing',
      name: '温江 · 拾六井',
      shortName: '温江拾六井',
      kitchenCapacity: 6,
    },
  ];
  // wipUnits = (1.2 + 3*0.85) + (1.0 + 3*0.85) = 3.75 + 3.55 = 7.3 -> 7.3/6 = 122%
  const orders: AdminOrder[] = [
    {
      id: 'S-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-08 18:45',
      status: '待接单',
      originalTotal: 184,
      savedAmount: 0,
      total: 184,
      paidByBalance: false,
      earnedPoints: 184,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 3 }],
    },
    {
      id: 'S-2',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈志强',
      createdAt: '2026-12-08 18:28',
      status: '炒制中',
      originalTotal: 188,
      savedAmount: 0,
      total: 188,
      paidByBalance: true,
      earnedPoints: 188,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 3 }],
    },
  ];

  // At default 85% threshold, 122% triggers overload & voice alert
  const defaultRows = computeStoreHeatmap(stores, orders, 85);
  assert.equal(defaultRows[0].rawLoadPct, 122);
  assert.equal(defaultRows[0].busyLevel, 'overload');

  const t0 = 2_000_000;
  const latchedAt85 = evaluateVoiceAlertCycle(
    defaultRows,
    createInitialVoiceAlertState(),
    t0,
    180_000,
    85,
  );
  assert.equal(latchedAt85.storesToAnnounce.length, 1);

  // Raising threshold to 130% drops 122% out of overload and releases active latch to suppress false alarms
  const relaxedRows = computeStoreHeatmap(stores, orders, 130);
  assert.equal(relaxedRows[0].busyLevel, 'busy');
  const releasedAt130 = evaluateVoiceAlertCycle(
    relaxedRows,
    latchedAt85.nextState,
    t0 + 5_000,
    180_000,
    130,
  );
  assert.equal(releasedAt130.activeLatchedRows.length, 0);
  assert.equal(releasedAt130.storesToAnnounce.length, 0);
});

test('voice presets rank Web Speech API voices, resolve auto vs manual voice selection, and tailor alert copy', () => {
  assert.ok(VOICE_PRESETS.some((p) => p.id === 'steady-announcer' && p.label === '沉稳播音员'));
  assert.ok(VOICE_PRESETS.some((p) => p.id === 'warm-manager' && p.label === '亲和店长'));

  const mockVoices = [
    { voiceURI: 'en-US-Alex', name: 'Alex', lang: 'en-US', default: true, localService: true },
    { voiceURI: 'zh-CN-Yaoyao', name: 'Microsoft Yaoyao', lang: 'zh-CN', localService: true },
    { voiceURI: 'zh-CN-Kangkang', name: 'Microsoft Kangkang', lang: 'zh-CN', localService: true },
  ];

  // Auto mode picks preset-aligned Chinese voice (Kangkang for steady-announcer, Yaoyao for warm-manager)
  const steadyRanked = rankAndFilterSpeechVoices(mockVoices, 'steady-announcer');
  assert.equal(steadyRanked[0].voiceURI, 'zh-CN-Kangkang');
  assert.equal(steadyRanked[0].isChinese, true);
  assert.equal(steadyRanked[0].isRecommendedForPreset, true);

  const warmConfig = resolveSpeechSynthesisConfig('warm-manager', 'auto', mockVoices);
  assert.equal(warmConfig.matchedVoiceURI, 'zh-CN-Yaoyao');
  assert.equal(warmConfig.preset.label, '亲和店长');
  assert.ok(warmConfig.pitch > 1);

  // Explicit voice selection overrides auto-matching while keeping preset rate/pitch tuning
  const explicitConfig = resolveSpeechSynthesisConfig(
    'steady-announcer',
    'zh-CN-Yaoyao',
    mockVoices,
  );
  assert.equal(explicitConfig.matchedVoiceURI, 'zh-CN-Yaoyao');
  assert.equal(explicitConfig.rate, 0.94);
  assert.equal(explicitConfig.pitch, 0.86);

  // Graceful fallback when browser returns empty voice list
  const emptyFallback = resolveSpeechSynthesisConfig('warm-manager', 'auto', []);
  assert.equal(emptyFallback.matchedVoiceURI, null);
  assert.equal(emptyFallback.lang, 'zh-CN');

  assert.match(buildVoiceAlertMessage(['温江拾六井'], 'steady-announcer'), /有序增派/);
  assert.match(buildVoiceAlertMessage(['温江拾六井'], 'warm-manager'), /辛苦伙伴们/);
  assert.match(buildVoicePreviewText('warm-manager'), /亲和店长音色试听/);
});

test('computeAiStockingPlan estimates per-store signature dish consumption from forecast peak and builds restock order', () => {
  const stores: StoreProfile[] = [
    { ...sampleStore, id: 'wenjiang-shiliujing', name: '温江 · 拾六井', shortName: '温江拾六井', kitchenCapacity: 6 },
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const dishes: AdminDish[] = [
    { ...sampleDishes[0], id: 'wj-sig-1', storeId: 'wenjiang-shiliujing', category: 'signature', name: '鲜锅兔', price: 88, available: true },
    { ...sampleDishes[0], id: 'wj-sig-2', storeId: 'wenjiang-shiliujing', category: 'signature', name: '火爆腰花', price: 62, available: true },
    { ...sampleDishes[0], id: 'wj-sig-3', storeId: 'wenjiang-shiliujing', category: 'signature', name: '冷吃牛肉', price: 76, available: true },
    { ...sampleDishes[0], id: 'wj-off', storeId: 'wenjiang-shiliujing', category: 'signature', name: '估清招牌', price: 99, available: false },
    { ...sampleDishes[0], id: 'zg-sig-1', storeId: 'zigong-yan', category: 'signature', name: '开水白菜', price: 68, available: true },
    { ...sampleDishes[0], id: 'zg-sig-2', storeId: 'zigong-yan', category: 'signature', name: '脆皮乳鸽', price: 78, available: true },
  ];
  const todayOrders: AdminOrder[] = [
    {
      id: 'ST-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-08 18:20',
      status: '炒制中',
      originalTotal: 352,
      savedAmount: 0,
      total: 352,
      paidByBalance: false,
      earnedPoints: 352,
      items: [{ dishId: 'wj-sig-1', name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 4 }],
    },
  ];
  const yesterdayOrders: AdminOrder[] = [
    {
      id: 'SY-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '05桌',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-07 19:15',
      status: '已完成',
      originalTotal: 264,
      savedAmount: 0,
      total: 264,
      paidByBalance: true,
      earnedPoints: 264,
      items: [
        { dishId: 'wj-sig-1', name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 3 },
        { dishId: 'wj-sig-2', name: '火爆腰花', photo: '', spec: '', price: 62, qty: 2 },
      ],
    },
  ];

  // All-stores plan surfaces both stores and excludes unavailable dishes
  const allPlan = computeAiStockingPlan(stores, dishes, todayOrders, yesterdayOrders, 'all', 18);
  assert.equal(allPlan.storePlans.length, 2);
  assert.equal(allPlan.peakTimeLabel, '19:00');
  const wjPlan = allPlan.storePlans.find((s) => s.storeId === 'wenjiang-shiliujing')!;
  assert.equal(wjPlan.dishes.length, 3);
  assert.equal(wjPlan.dishes[0].dishName, '鲜锅兔');
  assert.equal(wjPlan.dishes.some((d) => d.dishName === '估清招牌'), false);
  assert.ok(wjPlan.totalRestockPortions > wjPlan.totalPredictedPortions);

  // Detailed calculation logic breakdown reflects real store-isolated order quantities & math
  const topCalc = wjPlan.dishes[0].calculation;
  assert.equal(topCalc.storeId, 'wenjiang-shiliujing');
  assert.equal(topCalc.todayOrderQty, 4);
  assert.equal(topCalc.yesterdayOrderQty, 3);
  assert.equal(topCalc.orderAffinityScore, Math.round((4 * 1.35 + 3 * 1.0) * 10) / 10);
  assert.equal(topCalc.signatureBoost, 2.4);
  assert.equal(topCalc.signatureShareFactorPct, 72);
  assert.equal(topCalc.costRatePct, 38);
  assert.ok(topCalc.dishWeight > 0 && topCalc.storeTotalWeight >= topCalc.dishWeight);
  assert.ok(topCalc.formulaSummary.includes(`预计消耗 ${wjPlan.dishes[0].predictedPortions} 份`));
  assert.ok(topCalc.formulaSummary.includes(`建议补货 ${wjPlan.dishes[0].recommendedRestockQty} 份`));

  // Single-store scope isolates exclusively to zigong-yan
  const scopedPlan = computeAiStockingPlan(stores, dishes, todayOrders, yesterdayOrders, 'zigong-yan', 18);
  assert.equal(scopedPlan.storePlans.length, 1);
  assert.equal(scopedPlan.storePlans[0].storeId, 'zigong-yan');
  assert.equal(scopedPlan.storePlans[0].dishes.some((d) => d.dishName === '鲜锅兔'), false);
  assert.equal(scopedPlan.storePlans[0].dishes[0].calculation.todayOrderQty, 0);

  // One-click restock order builder accurately aggregates items & costs
  const order = buildRestockOrderRecord(allPlan, '2026-12-08 18:30');
  assert.match(order.id, /^BH-/);
  assert.equal(order.status, '已下发采购');
  assert.equal(order.storeCount, 2);
  assert.equal(order.items.length, 5);
  assert.equal(
    order.totalRestockPortions,
    order.items.reduce((sum, it) => sum + it.restockQty, 0),
  );
  assert.equal(
    order.estimatedTotalCost,
    order.items.reduce((sum, it) => sum + it.estimatedCost, 0),
  );
});

test('computeThroughputForecast computes dynamic confidence intervals from historical volatility with horizon widening and store isolation', () => {
  const stores: StoreProfile[] = [
    sampleStore,
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];

  const makeOrder = (
    id: string,
    storeId: StoreId,
    hour: number,
    qty: number,
  ): AdminOrder => ({
    id,
    storeId,
    storeName: storeId === 'wenjiang-shiliujing' ? '温江 · 拾六井' : '何世榴 · 自贡宴',
    tableOrCode: '01桌',
    diningType: '堂食',
    guestName: '客',
    createdAt: `2026-12-07 ${String(hour).padStart(2, '0')}:15`,
    status: '已完成',
    originalTotal: qty * 50,
    savedAmount: 0,
    total: qty * 50,
    paidByBalance: false,
    earnedPoints: qty * 50,
    items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 50, qty }],
  });

  // Smooth historical curve closely following natural lunch/dinner dining cadence
  const smoothYesterday: AdminOrder[] = [
    makeOrder('SM-11', 'wenjiang-shiliujing', 11, 4),
    makeOrder('SM-12', 'wenjiang-shiliujing', 12, 10),
    makeOrder('SM-13', 'wenjiang-shiliujing', 13, 6),
    makeOrder('SM-14', 'wenjiang-shiliujing', 14, 3),
    makeOrder('SM-15', 'wenjiang-shiliujing', 15, 1),
    makeOrder('SM-16', 'wenjiang-shiliujing', 16, 2),
    makeOrder('SM-17', 'wenjiang-shiliujing', 17, 6),
    makeOrder('SM-18', 'wenjiang-shiliujing', 18, 11),
    makeOrder('SM-19', 'wenjiang-shiliujing', 19, 9),
    makeOrder('SM-20', 'wenjiang-shiliujing', 20, 5),
    makeOrder('SM-21', 'wenjiang-shiliujing', 21, 2),
    makeOrder('SM-22', 'wenjiang-shiliujing', 22, 1),
  ];

  // Volatile/erratic historical curve with sharp off-peak spikes & drops
  const volatileYesterday: AdminOrder[] = [
    makeOrder('VL-11', 'wenjiang-shiliujing', 11, 14),
    makeOrder('VL-12', 'wenjiang-shiliujing', 12, 1),
    makeOrder('VL-15', 'wenjiang-shiliujing', 15, 16),
    makeOrder('VL-18', 'wenjiang-shiliujing', 18, 2),
    makeOrder('VL-19', 'wenjiang-shiliujing', 19, 18),
    makeOrder('VL-20', 'wenjiang-shiliujing', 20, 0),
    makeOrder('VL-21', 'wenjiang-shiliujing', 21, 14),
    // Different store extreme spike must NOT leak into wenjiang-shiliujing when filtered
    makeOrder('VL-ZG-19', 'zigong-yan', 19, 30),
  ];

  const smoothToday: AdminOrder[] = [
    makeOrder('TD-12', 'wenjiang-shiliujing', 12, 10),
    makeOrder('TD-18', 'wenjiang-shiliujing', 18, 11),
  ];

  const smoothRes = computeThroughputForecast(
    stores,
    smoothToday,
    smoothYesterday,
    'wenjiang-shiliujing',
    'portions',
    18,
  );
  const volatileRes = computeThroughputForecast(
    stores,
    smoothToday,
    volatileYesterday,
    'wenjiang-shiliujing',
    'portions',
    18,
  );

  // Anchor pinches cleanly to exact actual value; pre-anchor points have null confidence bands
  const preAnchor = smoothRes.points.find((p) => p.hour === 17)!;
  assert.equal(preAnchor.confidenceRange, null);
  const anchor = smoothRes.points.find((p) => p.hour === 18)!;
  assert.deepEqual(anchor.confidenceRange, [anchor.actual, anchor.actual]);
  assert.equal(anchor.volatilityPct, 0);

  // Forecast bounds always satisfy 0 <= lower <= forecast <= upper
  for (const pt of [...smoothRes.points, ...volatileRes.points].filter((p) => p.isForecastWindow)) {
    assert.ok(pt.confidenceLower !== null && pt.confidenceUpper !== null && pt.confidenceRange !== null);
    assert.ok(pt.confidenceLower >= 0);
    assert.ok(pt.confidenceLower <= (pt.forecast ?? 0));
    assert.ok(pt.confidenceUpper >= (pt.forecast ?? 0));
    assert.deepEqual(pt.confidenceRange, [pt.confidenceLower, pt.confidenceUpper]);
  }

  // Erratic historical data yields significantly higher volatility & wider relative confidence interval
  assert.ok(
    volatileRes.historicalVolatilityPct > smoothRes.historicalVolatilityPct,
    `Expected volatile (${volatileRes.historicalVolatilityPct}%) > smooth (${smoothRes.historicalVolatilityPct}%)`,
  );
  const smoothAvgVol =
    smoothRes.points
      .filter((p) => p.isForecastWindow)
      .reduce((s, p) => s + (p.volatilityPct ?? 0), 0) / 4;
  const volatileAvgVol =
    volatileRes.points
      .filter((p) => p.isForecastWindow)
      .reduce((s, p) => s + (p.volatilityPct ?? 0), 0) / 4;
  assert.ok(volatileAvgVol > smoothAvgVol);
  assert.ok(volatileRes.highUncertaintyTimes.length > 0);

  // Store isolation: adding zigong-yan spikes should not alter wenjiang-shiliujing volatility
  const isolatedCheck = computeThroughputForecast(
    stores,
    smoothToday,
    smoothYesterday.concat([makeOrder('ZG-SPIKE', 'zigong-yan', 19, 40)]),
    'wenjiang-shiliujing',
    'portions',
    18,
  );
  assert.equal(isolatedCheck.historicalVolatilityPct, smoothRes.historicalVolatilityPct);
});

test('computeForecastSlotDispatchPlan identifies linked pending anomaly stores and ranks dispatch priorities per forecast timestamp', () => {
  const stores: StoreProfile[] = [
    { ...sampleStore, id: 'wenjiang-shiliujing', shortName: '温江拾六井', kitchenCapacity: 6 },
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
    { ...sampleStore, id: 'wenjiang-yuanzi', name: '何世榴 · 院子店', shortName: '院子店', kitchenCapacity: 8 },
  ];

  const todayOrders: AdminOrder[] = [
    {
      id: 'D-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '甲',
      createdAt: '2026-12-08 18:10',
      status: '炒制中',
      originalTotal: 300,
      savedAmount: 0,
      total: 300,
      paidByBalance: false,
      earnedPoints: 300,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 6 }],
    },
    {
      id: 'D-2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 02',
      diningType: '堂食',
      guestName: '乙',
      createdAt: '2026-12-08 18:15',
      status: '炒制中',
      originalTotal: 200,
      savedAmount: 0,
      total: 200,
      paidByBalance: true,
      earnedPoints: 200,
      items: [{ name: '脆皮乳鸽', photo: '', spec: '', price: 68, qty: 4 }],
    },
  ];
  const yesterdayOrders: AdminOrder[] = [
    {
      id: 'DY-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '02桌',
      diningType: '堂食',
      guestName: '丙',
      createdAt: '2026-12-07 19:15',
      status: '已完成',
      originalTotal: 264,
      savedAmount: 0,
      total: 264,
      paidByBalance: false,
      earnedPoints: 264,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 5 }],
    },
    {
      id: 'DY-2',
      storeId: 'zigong-yan',
      storeName: '何世榴 · 自贡宴',
      tableOrCode: '雅席 01',
      diningType: '堂食',
      guestName: '丁',
      createdAt: '2026-12-07 19:20',
      status: '已完成',
      originalTotal: 272,
      savedAmount: 0,
      total: 272,
      paidByBalance: true,
      earnedPoints: 272,
      items: [{ name: '脆皮乳鸽', photo: '', spec: '', price: 68, qty: 4 }],
    },
  ];

  const plan19 = computeForecastSlotDispatchPlan(stores, todayOrders, yesterdayOrders, 19, 'all', 85, 18);
  assert.equal(plan19.timeLabel, '19:00');
  assert.equal(plan19.isForecastWindow, true);
  assert.equal(plan19.items[0].storeId, 'wenjiang-shiliujing');
  assert.equal(plan19.items[0].priority, 'P1');
  assert.equal(plan19.items[0].isAnomalyLinked, true);
  assert.ok(plan19.linkedAnomalyStoreIds.includes('wenjiang-shiliujing'));
  // Idle store should be ranked last as P3 standby
  const idleRow = plan19.items.find((it) => it.storeId === 'wenjiang-yuanzi')!;
  assert.equal(idleRow.priority, 'P3');
  assert.equal(idleRow.isAnomalyLinked, false);

  // Later slot 22:00 shows lower projected load than peak 19:00
  const plan22 = computeForecastSlotDispatchPlan(stores, todayOrders, yesterdayOrders, 22, 'all', 85, 18);
  assert.equal(plan22.timeLabel, '22:00');
  const wj19 = plan19.items.find((it) => it.storeId === 'wenjiang-shiliujing')!;
  const wj22 = plan22.items.find((it) => it.storeId === 'wenjiang-shiliujing')!;
  assert.ok(wj19.projectedLoadPct >= wj22.projectedLoadPct);

  // Single-store scope isolates strictly to selected store
  const scoped = computeForecastSlotDispatchPlan(stores, todayOrders, yesterdayOrders, 19, 'zigong-yan', 85, 18);
  assert.equal(scoped.items.length, 1);
  assert.equal(scoped.items[0].storeId, 'zigong-yan');
});

test('computeThroughputForecast derives store-isolated lastWeek and lastYear long-cycle baseline curves with growth metrics', () => {
  const stores: StoreProfile[] = [
    { ...sampleStore, id: 'wenjiang-shiliujing', shortName: '温江拾六井', kitchenCapacity: 8 },
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴', kitchenCapacity: 10 },
  ];
  const makeOrder = (id: string, storeId: StoreId, hour: number, qty: number): AdminOrder => ({
    id,
    storeId,
    storeName: storeId === 'wenjiang-shiliujing' ? '温江 · 拾六井' : '何世榴 · 自贡宴',
    tableOrCode: '01桌',
    diningType: '堂食',
    guestName: '客',
    createdAt: `2026-12-07 ${String(hour).padStart(2, '0')}:15`,
    status: '已完成',
    originalTotal: qty * 60,
    savedAmount: 0,
    total: qty * 60,
    paidByBalance: false,
    earnedPoints: qty * 60,
    items: [{ name: '鲜锅兔', photo: '', spec: '', price: 60, qty }],
  });

  const todayOrders = [
    makeOrder('LC-T1', 'wenjiang-shiliujing', 12, 6),
    makeOrder('LC-T2', 'wenjiang-shiliujing', 18, 12),
    makeOrder('LC-T3', 'zigong-yan', 18, 8),
  ];
  const yesterdayOrders = [
    makeOrder('LC-Y1', 'wenjiang-shiliujing', 12, 5),
    makeOrder('LC-Y2', 'wenjiang-shiliujing', 18, 10),
    makeOrder('LC-Y3', 'wenjiang-shiliujing', 19, 8),
    makeOrder('LC-Y4', 'zigong-yan', 18, 16),
  ];

  const allRes = computeThroughputForecast(stores, todayOrders, yesterdayOrders, 'all', 'portions', 18);
  const wjRes = computeThroughputForecast(stores, todayOrders, yesterdayOrders, 'wenjiang-shiliujing', 'portions', 18);

  assert.ok(allRes.lastWeekTotal > 0);
  assert.ok(allRes.lastYearTotal > 0);
  assert.ok(allRes.lastWeekTotal > allRes.lastYearTotal);
  assert.equal(
    allRes.lastWeekTotal,
    allRes.points.reduce((s, p) => s + p.lastWeekBaseline, 0),
  );
  assert.equal(
    allRes.lastYearTotal,
    allRes.points.reduce((s, p) => s + p.lastYearBaseline, 0),
  );
  assert.equal(typeof allRes.vsLastWeekPct, 'number');
  assert.equal(typeof allRes.vsLastYearPct, 'number');
  // Single-store baseline must be strictly smaller than all-stores aggregate
  assert.ok(wjRes.lastWeekTotal < allRes.lastWeekTotal);
  assert.ok(wjRes.lastYearTotal < allRes.lastYearTotal);
});

test('applySnapshotDeltaPatch applies incremental SSE mutations immutably without full refetch', () => {
  const baseSnapshot: AdminSnapshot = {
    revision: 10,
    serverNow: '2026-12-08T10:00:00.000Z',
    stores: [sampleStore],
    dishes: [...sampleDishes],
    orders: [
      {
        id: 'ORD-DELTA-1',
        storeId: 'zigong-yan',
        storeName: '何世榴 · 自贡宴',
        tableOrCode: '02桌',
        diningType: '堂食',
        guestName: '张先生',
        createdAt: '2026-12-08 18:10',
        status: '待接单',
        originalTotal: 118,
        savedAmount: 0,
        total: 118,
        paidByBalance: false,
        earnedPoints: 118,
        items: [{ dishId: 'zigong-yan-01', name: '自贡鲜锅兔', photo: '', spec: '标准', price: 118, qty: 1 }],
      },
    ],
    yesterdayOrders: [],
    members: [],
    signageBoards: [],
    collabTasks: [],
    themeSpec: deriveThemeSpec('#B53226', '盐帮朱红'),
    staffDispatches: [],
    restockOrders: [],
  };

  // Update existing order status + delete a dish in one patch
  const patched1 = applySnapshotDeltaPatch(
    baseSnapshot,
    {
      orderUpsert: { ...baseSnapshot.orders[0], status: '炒制中' },
      dishDeleteId: 'zigong-yan-01',
    },
    11,
    '2026-12-08T10:00:05.000Z',
  );
  assert.equal(patched1.revision, 11);
  assert.equal(patched1.orders[0].status, '炒制中');
  assert.equal(patched1.dishes.some((d) => d.id === 'zigong-yan-01'), false);
  // Original snapshot remains untouched
  assert.equal(baseSnapshot.orders[0].status, '待接单');
  assert.equal(baseSnapshot.dishes.some((d) => d.id === 'zigong-yan-01'), true);

  // Prepend new order + batch dish update + theme update
  const newOrder: AdminOrder = { ...baseSnapshot.orders[0], id: 'ORD-DELTA-2', status: '待接单' };
  const newTheme = deriveThemeSpec('#2E7D5B', '青瓷绿');
  const patched2 = applySnapshotDeltaPatch(
    patched1,
    {
      orderUpsert: newOrder,
      dishesUpsert: [{ ...sampleDishes[0], price: 128 }],
      themeSpec: newTheme,
    },
    12,
    '2026-12-08T10:00:09.000Z',
  );
  assert.equal(patched2.orders.length, 2);
  assert.equal(patched2.orders[0].id, 'ORD-DELTA-2');
  assert.equal(patched2.dishes[0].price, 128);
  assert.equal(patched2.themeSpec.seedColor, '#2E7D5B');
});

test('IncrementalAnalyticsState epoch-keyed projection cache returns identical cached outputs and invalidates on delta mutations', () => {
  const stores = [sampleStore];
  const orders1: AdminOrder[] = [
    {
      id: 'WM-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '01桌',
      diningType: '堂食',
      guestName: '客',
      createdAt: '2026-12-08 18:10',
      status: '炒制中',
      originalTotal: 118,
      savedAmount: 0,
      total: 118,
      paidByBalance: false,
      earnedPoints: 118,
      items: [{ dishId: 'zigong-yan-01', name: '自贡鲜锅兔', photo: '', spec: '', price: 118, qty: 2 }],
    },
  ];

  const state = createIncrementalAnalyticsState({ stores, orders: orders1 });
  const hmA = projectIncrementalStoreHeatmap(state, stores, 85);
  const hmB = projectIncrementalStoreHeatmap(state, stores, 85);
  assert.equal(hmA, hmB, 'same analyticsEpoch & stores ref hit projection cache');

  applyDeltaToIncrementalAnalytics(state, {
    orderUpsert: { ...orders1[0], id: 'WM-2', status: '待接单' as const },
  });
  const hmC = projectIncrementalStoreHeatmap(state, stores, 85);
  assert.notEqual(hmC, hmA, 'delta mutation advances analyticsEpoch and invalidates cache');
  assert.equal(hmC[0].activeCount, 2);
});

test('storeDb coalesced async write-back, pre-gzipped bootstrap ETag cache, and export payload cache work end-to-end', async () => {
  const initial = resetDb();
  const rev0 = initial.revision ?? 1;

  const entryRaw0 = getSerializedBootstrap(false);
  const entryGzip0 = getSerializedBootstrap(true);
  assert.equal(entryRaw0.etag, `W/"rev-${rev0}"`);
  assert.equal(entryGzip0.etag, entryRaw0.etag);
  assert.equal(entryGzip0.encoding, 'gzip');
  assert.ok(entryGzip0.body.byteLength < entryRaw0.body.byteLength, 'gzip payload is smaller than raw JSON');

  const parsedGzip = JSON.parse(gunzipSync(entryGzip0.body).toString('utf8')) as AdminSnapshot;
  assert.equal(parsedGzip.revision, rev0);
  assert.equal(parsedGzip.stores.length, initial.stores.length);

  // Repeated export payload hits revision cache
  const exp1 = buildYanhuExportPayload(getDb());
  const exp2 = buildYanhuExportPayload(getDb());
  assert.equal(exp1, exp2);

  // Rapid burst mutations coalesce disk flushes while immediately advancing revision & invalidating caches
  for (let i = 0; i < 5; i += 1) {
    const db = getDb();
    persistDb({ ...db }, { themeSpec: db.themeSpec });
  }
  await flushDbNow();

  const revAfter = getDb().revision ?? 0;
  assert.equal(revAfter, rev0 + 5);
  const entryGzipAfter = getSerializedBootstrap(true);
  assert.equal(entryGzipAfter.etag, `W/"rev-${revAfter}"`);
  assert.notEqual(entryGzipAfter.etag, entryGzip0.etag);

  // Restore clean seed state
  resetDb();
  await flushDbNow();
});

test('IncrementalAnalyticsState stays strictly equivalent to full recomputation across random delta mutation sequences', () => {
  const initialSnap = getDb();
  let snap: AdminSnapshot = {
    ...initialSnap,
    stores: [...initialSnap.stores],
    dishes: [...initialSnap.dishes],
    orders: [...initialSnap.orders],
    yesterdayOrders: [...(initialSnap.yesterdayOrders ?? [])],
    members: [...initialSnap.members],
  };

  const incState = createIncrementalAnalyticsState(snap);

  // Deterministic PRNG for reproducible fuzz sequence
  let seed = 42197;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const storeIds = snap.stores.map((s) => s.id);
  const statuses: AdminOrder['status'][] = ['待接单', '炒制中', '待取餐', '已完成', '已取消'];

  for (let step = 0; step < 60; step++) {
    const roll = rand();
    let patch: Parameters<typeof applySnapshotDeltaPatch>[1];

    if (roll < 0.35 || snap.orders.length === 0) {
      // Create new order at a store
      const st = snap.stores[Math.floor(rand() * snap.stores.length)];
      const storeDishes = snap.dishes.filter((d) => d.storeId === st.id);
      const picked = storeDishes[Math.floor(rand() * storeDishes.length)] ?? snap.dishes[0];
      const qty = 1 + Math.floor(rand() * 3);
      const hour = 11 + Math.floor(rand() * 11);
      const newOrder: AdminOrder = {
        id: `FUZZ-ORD-${step}`,
        storeId: st.id,
        storeName: st.name,
        tableOrCode: `F-${step}`,
        diningType: rand() > 0.5 ? '堂食' : '自提',
        guestName: '测试客',
        createdAt: `2026-12-08 ${String(hour).padStart(2, '0')}:20`,
        status: statuses[Math.floor(rand() * 2)], // 待接单 or 炒制中
        originalTotal: picked.price * qty,
        savedAmount: 0,
        total: picked.price * qty,
        paidByBalance: rand() > 0.5,
        earnedPoints: Math.round(picked.price * qty),
        items: [
          {
            dishId: picked.id,
            name: picked.name,
            photo: picked.photo,
            spec: '标准',
            price: picked.price,
            qty,
          },
        ],
      };
      patch = { orderUpsert: newOrder };
    } else if (roll < 0.7) {
      // Transition an existing order status (including cancellation & completion)
      const targetOrder = snap.orders[Math.floor(rand() * snap.orders.length)];
      const nextStatus = statuses[Math.floor(rand() * statuses.length)];
      patch = {
        orderUpsert: {
          ...targetOrder,
          status: nextStatus,
        },
      };
    } else if (roll < 0.85) {
      // Toggle availability on 1 or 2 dishes
      const d1 = snap.dishes[Math.floor(rand() * snap.dishes.length)];
      patch = {
        dishesUpsert: [{ ...d1, available: !d1.available }],
      };
    } else if (roll < 0.95 && snap.members.length > 0) {
      // Recharge member balance or toggle salt plan
      const m = snap.members[Math.floor(rand() * snap.members.length)];
      patch = {
        memberUpsert: {
          ...m,
          balance: Math.round((m.balance + 200) * 100) / 100,
          activePlan: m.activePlan ?? { id: 'month', name: '盐引月卡', discount: 0.95, expireAt: '2027-01-01' },
        },
      };
    } else {
      // New dish added
      const st = snap.stores[Math.floor(rand() * snap.stores.length)];
      const customDish: AdminDish = {
        ...sampleDishes[0],
        id: `FUZZ-DISH-${step}`,
        storeId: st.id,
        name: `新菜-${step}`,
        available: rand() > 0.3,
      };
      patch = { dishUpsert: customDish };
    }

    snap = applySnapshotDeltaPatch(snap, patch, (snap.revision ?? 1) + 1);
    applyDeltaToIncrementalAnalytics(incState, patch);

    // Check full-store and single-store equivalence every step
    for (const scope of ['all', ...storeIds] as Array<StoreId | 'all'>) {
      assert.deepEqual(
        projectIncrementalOverviewMetrics(incState, scope),
        computeOverviewMetrics(snap.dishes, snap.orders, snap.members, scope),
        `Mismatch in overview metrics at step ${step}, scope ${scope}`,
      );
      assert.deepEqual(
        projectIncrementalDishSalesTrends(incState, snap.dishes, scope),
        computeDishSalesTrends(snap.dishes, snap.orders, scope),
        `Mismatch in dish sales trends at step ${step}, scope ${scope}`,
      );
    }
    assert.deepEqual(
      projectIncrementalStoreHeatmap(incState, snap.stores, 85),
      computeStoreHeatmap(snap.stores, snap.orders, 85),
      `Mismatch in store heatmap at step ${step}`,
    );
    assert.deepEqual(
      projectIncrementalStoreSummaries(incState, snap.stores),
      computeStoreSummaries(snap.stores, snap.dishes, snap.orders),
      `Mismatch in store summaries at step ${step}`,
    );
  }
});

test('chartMath computeNiceAxisTicks and Fritsch-Carlson buildMonotonePath preserve bounds and SVG validity', () => {
  const ticks1 = computeNiceAxisTicks(0, 4);
  assert.ok(ticks1.max >= 1);
  assert.equal(ticks1.ticks[0], ticks1.max);
  assert.equal(ticks1.ticks[ticks1.ticks.length - 1], 0);

  const ticks2 = computeNiceAxisTicks(37, 4);
  assert.ok(ticks2.max >= 37);
  assert.equal(ticks2.ticks.length, 5);
  for (let i = 1; i < ticks2.ticks.length; i++) {
    assert.ok(ticks2.ticks[i - 1] > ticks2.ticks[i], 'ticks must strictly descend');
  }

  const pts = [
    { x: 0, y: 380 },
    { x: 200, y: 120 },
    { x: 400, y: 120 },
    { x: 600, y: 260 },
    { x: 800, y: 40 },
  ];
  const path = buildMonotonePath(pts);
  assert.ok(path.startsWith('M 0.0,380.0'));
  assert.equal(path.includes('NaN'), false);
  // Flat segment [200..400] at y=120 must have flat tangent control points (c1y === 120, c2y === 120)
  assert.ok(path.includes('266.7,120.0 333.3,120.0 400.0,120.0'));

  const bandPath = buildLinearBandPath(
    [
      { x: 500, y: 100 },
      { x: 750, y: 60 },
      { x: 1000, y: 140 },
    ],
    [
      { x: 500, y: 200 },
      { x: 750, y: 180 },
      { x: 1000, y: 260 },
    ],
  );
  assert.ok(bandPath.startsWith('M 500.0,100.0') && bandPath.endsWith('Z'));
  assert.equal(bandPath.includes('NaN'), false);
});

test('storeDb serves revision-cached br/gzip/identity endpoints, XSS-safe inline bootstrap script, and 1-shot SSE frames', async () => {
  resetDb();
  assert.equal(negotiateAcceptEncoding('gzip, deflate, br, zstd'), 'br');
  assert.equal(negotiateAcceptEncoding('gzip, deflate'), 'gzip');
  assert.equal(negotiateAcceptEncoding(undefined), 'identity');

  const brDishes = getSerializedReadEndpoint('dishes', 'br', 'zigong-yan');
  assert.equal(brDishes.encoding, 'br');
  const decodedBr = JSON.parse(zlib.brotliDecompressSync(brDishes.body).toString('utf-8')) as {
    dishes: AdminDish[];
  };
  assert.ok(decodedBr.dishes.length > 0);
  assert.ok(decodedBr.dishes.every((d) => d.storeId === 'zigong-yan'));

  const gzStores = getSerializedReadEndpoint('stores', 'gzip');
  assert.equal(gzStores.encoding, 'gzip');
  const decodedStores = JSON.parse(zlib.gunzipSync(gzStores.body).toString('utf-8')) as {
    stores: StoreProfile[];
  };
  assert.equal(decodedStores.stores.length, 5);

  // Cache hit returns identical Buffer reference without re-compressing
  assert.equal(getSerializedReadEndpoint('dishes', 'br', 'zigong-yan').body, brDishes.body);

  // Test inline script XSS escape when a dish contains </script>
  const snap = getDb();
  const prevTitle = snap.themeSpec.brandName;
  let capturedFrame = '';
  const unsub = subscribeDbChanges((_meta, preformattedFrame) => {
    capturedFrame = preformattedFrame;
  });
  try {
    persistDb(
      {
        ...snap,
        themeSpec: { ...snap.themeSpec, brandName: '</script><script>alert(1)</script>' },
      },
      { themeSpec: { ...snap.themeSpec, brandName: '</script><script>alert(1)</script>' } },
    );
    assert.ok(capturedFrame.startsWith('event: snapshot\ndata: '));
    assert.ok(capturedFrame.endsWith('\n\n'));
    const inline = getBootstrapInlineScript();
    assert.ok(inline.startsWith('<script id="__HSL_BOOT__" type="application/json">'));
    assert.ok(inline.endsWith('</script>'));
    const bodyJson = inline.slice('<script id="__HSL_BOOT__" type="application/json">'.length, -'</script>'.length);
    assert.equal(bodyJson.includes('</script>'), false);
    assert.ok(bodyJson.includes('\\u003c/script\\u003e'));
    assert.equal(JSON.parse(bodyJson).themeSpec.brandName, '</script><script>alert(1)</script>');
  } finally {
    unsub();
    persistDb({ ...getDb(), themeSpec: { ...snap.themeSpec, brandName: prevTitle } });
    resetDb();
    await flushDbNow();
  }
});

test('batchUrgeCookingOrders batch-urges only cooking orders in scope, increments urgeCount, and syncs via ordersUpsert delta patch', () => {
  const baseOrders: AdminOrder[] = [
    {
      id: 'URG-1',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '08桌',
      diningType: '堂食',
      guestName: '陈先生',
      createdAt: '2026-12-08 18:28',
      status: '炒制中',
      originalTotal: 173,
      savedAmount: 0,
      total: 173,
      paidByBalance: true,
      earnedPoints: 173,
      items: [
        { name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 1 },
        { name: '火爆腰花', photo: '', spec: '', price: 62, qty: 2 },
      ],
    },
    {
      id: 'URG-2',
      storeId: 'wenjiang-yazhouwan',
      storeName: '何世榴 · 温江亚洲湾店',
      tableOrCode: '荷风包厢',
      diningType: '堂食',
      guestName: '周女士',
      createdAt: '2026-12-08 18:30',
      status: '炒制中',
      originalTotal: 234,
      savedAmount: 0,
      total: 234,
      paidByBalance: false,
      earnedPoints: 234,
      items: [{ name: '坛子肉', photo: '', spec: '', price: 118, qty: 2 }],
    },
    {
      id: 'URG-3',
      storeId: 'wenjiang-shiliujing',
      storeName: '温江 · 拾六井',
      tableOrCode: '03桌',
      diningType: '堂食',
      guestName: '张敏',
      createdAt: '2026-12-08 18:45',
      status: '待接单',
      originalTotal: 184,
      savedAmount: 0,
      total: 184,
      paidByBalance: false,
      earnedPoints: 184,
      items: [{ name: '鲜锅兔', photo: '', spec: '', price: 88, qty: 1 }],
    },
  ];

  // Store-scoped batch urge only affects '炒制中' orders in wenjiang-shiliujing
  const scopedRes = batchUrgeCookingOrders(baseOrders, 'wenjiang-shiliujing', '2026-12-08 19:02');
  assert.equal(scopedRes.urgedCount, 1);
  assert.equal(scopedRes.urgedStoreCount, 1);
  assert.equal(scopedRes.totalUrgedDishes, 3);
  assert.equal(scopedRes.updatedOrders[0].id, 'URG-1');
  assert.equal(scopedRes.updatedOrders[0].urgeCount, 1);
  assert.equal(scopedRes.updatedOrders[0].lastUrgedAt, '2026-12-08 19:02');
  assert.equal(scopedRes.orders[1].urgeCount, undefined);
  assert.equal(scopedRes.orders[2].urgeCount, undefined);

  // All-stores batch urge updates all '炒制中' orders and increments cumulative urgeCount
  const allRes = batchUrgeCookingOrders(scopedRes.orders, 'all', '2026-12-08 19:05');
  assert.equal(allRes.urgedCount, 2);
  assert.equal(allRes.urgedStoreCount, 2);
  assert.equal(allRes.totalUrgedDishes, 5);
  assert.equal(allRes.orders[0].urgeCount, 2);
  assert.equal(allRes.orders[0].lastUrgedAt, '2026-12-08 19:05');
  assert.equal(allRes.orders[1].urgeCount, 1);
  assert.equal(allRes.orders[1].lastUrgedAt, '2026-12-08 19:05');
  assert.equal(allRes.orders[2].urgeCount, undefined);

  // Verify applySnapshotDeltaPatch applies ordersUpsert cleanly
  const snap: AdminSnapshot = {
    ...getDb(),
    orders: baseOrders,
  };
  const patched = applySnapshotDeltaPatch(snap, { ordersUpsert: allRes.updatedOrders }, 99);
  assert.equal(patched.orders[0].urgeCount, 2);
  assert.equal(patched.orders[1].urgeCount, 1);
  assert.equal(patched.orders[2].urgeCount, undefined);
});

test('non-analytical order mutations (batchUrgeCookingOrders / note) short-circuit analyticsEpoch and preserve O(1) projection references at 2000 orders', () => {
  const baseDb = getDb();
  const stores = baseDb.stores;
  const dishes = baseDb.dishes;
  const yesterdayOrders = baseDb.yesterdayOrders ?? [];

  const orders2000: AdminOrder[] = Array.from({ length: 2000 }, (_, i) => {
    const seed = baseDb.orders[i % baseDb.orders.length];
    return {
      ...seed,
      id: `ORD-2K-${i}`,
      status: i % 5 === 0 ? '炒制中' : i % 5 === 1 ? '待接单' : '已完成',
      createdAt: `2026-12-08 ${String(11 + (i % 10)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
    };
  });

  // Prime single unified incremental state and all projections
  const incState = createIncrementalAnalyticsState({
    ...baseDb,
    orders: orders2000,
    yesterdayOrders,
  });
  const epoch0 = incState.analyticsEpoch;
  const trafficEpoch0 = incState.trafficEpoch;
  const metrics0 = projectIncrementalOverviewMetrics(incState, 'all');
  const heatmap0 = projectIncrementalStoreHeatmap(incState, stores, 85);
  const forecast0 = projectIncrementalThroughputForecast(incState, stores, 'all', 'portions', 18);
  const stocking0 = projectIncrementalAiStockingPlan(incState, stores, dishes, 'all');
  const dispatch0 = projectIncrementalForecastSlotDispatchPlan(incState, stores, 19, 'all', 85, 18);
  const trends0 = projectIncrementalDishSalesTrends(incState, dishes, 'all');
  const eff0 = projectIncrementalStoreEfficiencyInsights(incState, stores, 'all');
  const dist0 = projectIncrementalOrderStatusDistribution(incState, 'all');

  // Execute batch urge on all cooking orders in the 2,000-order array (including JSON-cloned items!)
  const urgeRes = batchUrgeCookingOrders(orders2000, 'all', '2026-12-08 19:10');
  assert.ok(urgeRes.urgedCount > 0);
  const sseClonedUrged: AdminOrder[] = JSON.parse(JSON.stringify(urgeRes.updatedOrders));

  const t0 = performance.now();
  applyDeltaToIncrementalAnalytics(incState, {
    ordersUpsert: sseClonedUrged,
  });
  assert.equal(
    incState.analyticsEpoch,
    epoch0,
    'analyticsEpoch must remain unchanged when only urgeCount/lastUrgedAt mutate',
  );
  assert.equal(incState.trafficEpoch, trafficEpoch0);

  const metrics1 = projectIncrementalOverviewMetrics(incState, 'all');
  const heatmap1 = projectIncrementalStoreHeatmap(incState, stores, 85);
  const forecast1 = projectIncrementalThroughputForecast(incState, stores, 'all', 'portions', 18);
  const stocking1 = projectIncrementalAiStockingPlan(incState, stores, dishes, 'all');
  const dispatch1 = projectIncrementalForecastSlotDispatchPlan(incState, stores, 19, 'all', 85, 18);
  const trends1 = projectIncrementalDishSalesTrends(incState, dishes, 'all');
  const eff1 = projectIncrementalStoreEfficiencyInsights(incState, stores, 'all');
  const dist1 = projectIncrementalOrderStatusDistribution(incState, 'all');
  const elapsedMs = performance.now() - t0;

  // All 8 analytical projections hit O(1) epoch cache and return identical references
  assert.equal(metrics1, metrics0);
  assert.equal(heatmap1, heatmap0);
  assert.equal(forecast1, forecast0);
  assert.equal(stocking1, stocking0);
  assert.equal(dispatch1, dispatch0);
  assert.equal(trends1, trends0);
  assert.equal(eff1, eff0);
  assert.equal(dist1, dist0);
  assert.ok(
    elapsedMs < 15,
    `Expected incremental O(Δ) update + O(1) cache hits to finish under 15ms, got ${elapsedMs.toFixed(3)}ms`,
  );
});

test('pure WIP status transitions (待接单 -> 炒制中 -> 待取餐 -> 已完成) preserve trafficEpoch O(1) cache while updating WIP metrics accurately', () => {
  const baseDb = getDb();
  const stores = baseDb.stores;
  const dishes = baseDb.dishes;
  const yesterdayOrders = baseDb.yesterdayOrders ?? [];

  const orders500: AdminOrder[] = Array.from({ length: 500 }, (_, i) => {
    const seed = baseDb.orders[i % baseDb.orders.length];
    return {
      ...seed,
      id: `ORD-WIP-${i}`,
      status: i === 0 ? '待接单' : '已完成',
      createdAt: `2026-12-08 ${String(11 + (i % 10)).padStart(2, '0')}:15`,
    };
  });

  const incState = createIncrementalAnalyticsState({
    ...baseDb,
    orders: orders500,
    yesterdayOrders,
  });
  const trafficEpoch0 = incState.trafficEpoch;

  const metricsBefore = projectIncrementalOverviewMetrics(incState, 'all');
  const heatmapBefore = projectIncrementalStoreHeatmap(incState, stores, 85);
  const forecastBefore = projectIncrementalThroughputForecast(incState, stores, 'all', 'portions', 18);
  const stockingBefore = projectIncrementalAiStockingPlan(incState, stores, dishes, 'all');
  const trendsBefore = projectIncrementalDishSalesTrends(incState, dishes, 'all');

  // Advance order 0 from '待接单' -> '炒制中' (even with SSE JSON-cloned payload)
  const orderCooking: AdminOrder = JSON.parse(
    JSON.stringify({ ...orders500[0], status: '炒制中' }),
  );
  applyDeltaToIncrementalAnalytics(incState, { orderUpsert: orderCooking });
  assert.equal(incState.trafficEpoch, trafficEpoch0, 'pure WIP transition keeps trafficEpoch invariant');

  const metricsCooking = projectIncrementalOverviewMetrics(incState, 'all');
  const heatmapCooking = projectIncrementalStoreHeatmap(incState, stores, 85);
  const forecastCooking = projectIncrementalThroughputForecast(incState, stores, 'all', 'portions', 18);
  const stockingCooking = projectIncrementalAiStockingPlan(incState, stores, dishes, 'all');
  const trendsCooking = projectIncrementalDishSalesTrends(incState, dishes, 'all');

  // Traffic projections depend only on trafficEpoch, so they return exact same cached reference
  assert.equal(forecastCooking, forecastBefore);
  assert.equal(stockingCooking, stockingBefore);
  assert.equal(trendsCooking, trendsBefore);

  // WIP heatmap updates rawLoadPct (cooking base 120 > pending base 100)
  const targetStoreId = orders500[0].storeId;
  const storeHeatBefore = heatmapBefore.find((r) => r.storeId === targetStoreId)!;
  const storeHeatCooking = heatmapCooking.find((r) => r.storeId === targetStoreId)!;
  assert.equal(storeHeatCooking.activeCount, storeHeatBefore.activeCount);
  assert.ok(storeHeatCooking.rawLoadPct >= storeHeatBefore.rawLoadPct);
  assert.equal(metricsCooking.pendingKitchenCount, metricsBefore.pendingKitchenCount);
  assert.equal(incState.activeCookingById.has(orderCooking.id), true);

  // Now complete order 0 ('炒制中' -> '已完成')
  const orderDone: AdminOrder = { ...orderCooking, status: '已完成' };
  applyDeltaToIncrementalAnalytics(incState, { orderUpsert: orderDone });
  assert.equal(incState.trafficEpoch, trafficEpoch0);
  assert.equal(incState.activeCookingById.has(orderDone.id), false);

  const metricsDone = projectIncrementalOverviewMetrics(incState, 'all');
  const heatmapDone = projectIncrementalStoreHeatmap(incState, stores, 85);
  const storeHeatDone = heatmapDone.find((r) => r.storeId === targetStoreId)!;
  const forecastDone = projectIncrementalThroughputForecast(incState, stores, 'all', 'portions', 18);
  assert.equal(forecastDone, forecastBefore);
  assert.equal(storeHeatDone.activeCount, storeHeatBefore.activeCount - 1);
  assert.equal(storeHeatDone.completedCount, storeHeatBefore.completedCount + 1);
  assert.equal(metricsDone.pendingKitchenCount, metricsBefore.pendingKitchenCount - 1);
});

test('domain-partitioned server cache keeps unrelated endpoints 100% cached across order mutations', () => {
  resetDb();
  const db0 = getDb();

  // Warm read endpoint caches across domains
  const dishesEntry0 = getSerializedReadEndpoint('dishes', 'br');
  const storesEntry0 = getSerializedReadEndpoint('stores', 'br');
  const membersEntry0 = getSerializedReadEndpoint('members', 'br');
  const themeEntry0 = getSerializedReadEndpoint('theme-spec', 'br');
  const yanhuEntry0 = getSerializedReadEndpoint('export-yanhu', 'br');
  const ordersEntry0 = getSerializedReadEndpoint('orders', 'br');

  // Mutate an order (advance or urge)
  const updatedOrder: AdminOrder = {
    ...db0.orders[0],
    urgeCount: (db0.orders[0].urgeCount ?? 0) + 1,
    lastUrgedAt: '2026-12-08 19:20',
  };
  const nextOrders = db0.orders.slice();
  nextOrders[0] = updatedOrder;
  persistDb({ ...db0, orders: nextOrders }, { orderUpsert: updatedOrder });

  // Unrelated domains MUST return identical cached Buffer and ETag references
  const dishesEntry1 = getSerializedReadEndpoint('dishes', 'br');
  const storesEntry1 = getSerializedReadEndpoint('stores', 'br');
  const membersEntry1 = getSerializedReadEndpoint('members', 'br');
  const themeEntry1 = getSerializedReadEndpoint('theme-spec', 'br');
  const yanhuEntry1 = getSerializedReadEndpoint('export-yanhu', 'br');
  const ordersEntry1 = getSerializedReadEndpoint('orders', 'br');

  assert.equal(dishesEntry1.etag, dishesEntry0.etag);
  assert.equal(dishesEntry1.body, dishesEntry0.body);
  assert.equal(storesEntry1.etag, storesEntry0.etag);
  assert.equal(storesEntry1.body, storesEntry0.body);
  assert.equal(membersEntry1.etag, membersEntry0.etag);
  assert.equal(membersEntry1.body, membersEntry0.body);
  assert.equal(themeEntry1.etag, themeEntry0.etag);
  assert.equal(themeEntry1.body, themeEntry0.body);
  assert.equal(yanhuEntry1.etag, yanhuEntry0.etag);
  assert.equal(yanhuEntry1.body, yanhuEntry0.body);
  assert.notEqual(ordersEntry1.etag, ordersEntry0.etag);

  resetDb();
  flushDbNow();
});

test('Phase 2 eviction parity: 0..2,500 orders crossing 2,000 cap stay 100% equal to full scan across all 12 projections', () => {
  resetDb();
  const seedDb = getDb();
  const MAX_RETAINED = 2000;
  let snap: AdminSnapshot = {
    ...seedDb,
    stores: [...seedDb.stores],
    dishes: [...seedDb.dishes],
    orders: [],
    yesterdayOrders: [...(seedDb.yesterdayOrders ?? [])],
    members: [...seedDb.members],
  };
  const inc = createIncrementalAnalyticsState(snap);
  const nowMs = Date.parse('2026-12-08T11:30:00.000Z'); // 19:30 Asia/Shanghai
  const checkpoints = new Set([500, 1500, 2000, 2001, 2250, 2500]);

  const assertFullParity = (label: string) => {
    assert.equal(
      inc.todayOrdersById.size,
      snap.orders.length,
      `todayOrdersById bounded at ${label}`,
    );
    const filters: Array<StoreId | 'all'> = ['all', snap.stores[0].id, snap.stores[3].id];
    for (const filter of filters) {
      assert.deepEqual(
        projectIncrementalOverviewMetrics(inc, filter),
        computeOverviewMetrics(snap.dishes, snap.orders, snap.members, filter),
        `overviewMetrics mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalOrderStatusDistribution(inc, filter),
        computeOrderStatusDistribution(snap.orders, filter),
        `orderDistribution mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalDishSalesTrends(inc, snap.dishes, filter),
        computeDishSalesTrends(snap.dishes, snap.orders, filter),
        `dishSalesTrends mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalThroughputTrend(inc, snap.stores, filter, 'portions'),
        computeStoreThroughputTrend(snap.stores, snap.orders, filter, 'portions'),
        `throughputTrend mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalThroughputComparison(inc, snap.stores, filter, 'portions'),
        computeStoreThroughputComparison(
          snap.stores,
          snap.orders,
          snap.yesterdayOrders ?? [],
          filter,
          'portions',
        ),
        `throughputComparison mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalThroughputForecast(inc, snap.stores, filter, 'portions'),
        computeThroughputForecast(
          snap.stores,
          snap.orders,
          snap.yesterdayOrders ?? [],
          filter,
          'portions',
        ),
        `throughputForecast mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalAiStockingPlan(inc, snap.stores, snap.dishes, filter),
        computeAiStockingPlan(
          snap.stores,
          snap.dishes,
          snap.orders,
          snap.yesterdayOrders ?? [],
          filter,
        ),
        `aiStockingPlan mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalStoreEfficiencyInsights(inc, snap.stores, filter),
        computeStoreEfficiencyInsights(snap.stores, snap.orders, filter, snap.dishes),
        `storeEfficiency mismatch (${filter}) at ${label}`,
      );
      assert.deepEqual(
        projectIncrementalOverdueOrders(inc, filter, nowMs),
        filterOverdueOrdersForStore(snap.orders, filter, nowMs, snap.dishes),
        `overdueOrders mismatch (${filter}) at ${label}`,
      );
    }
    assert.deepEqual(
      projectIncrementalStoreHeatmap(inc, snap.stores, 85),
      computeStoreHeatmap(snap.stores, snap.orders, 85),
      `heatmap mismatch at ${label}`,
    );
    assert.deepEqual(
      projectIncrementalStoreSummaries(inc, snap.stores),
      computeStoreSummaries(snap.stores, snap.dishes, snap.orders),
      `storeSummaries mismatch at ${label}`,
    );

    // Complete bundle parity check
    const bundle = projectCompleteOverviewBundle(inc, snap, 'all', nowMs, 85, 'portions');
    assert.deepEqual(
      bundle.overviewMetrics,
      computeOverviewMetrics(snap.dishes, snap.orders, snap.members, 'all'),
    );
    assert.deepEqual(bundle.heatmapRows, computeStoreHeatmap(snap.stores, snap.orders, 85));
    assert.deepEqual(bundle.storeSummaries, computeStoreSummaries(snap.stores, snap.dishes, snap.orders));
    assert.deepEqual(bundle.dishSalesTrends, computeDishSalesTrends(snap.dishes, snap.orders, 'all'));
    assert.deepEqual(bundle.orderDistribution, computeOrderStatusDistribution(snap.orders, 'all'));
    assert.deepEqual(bundle.overdueOrders, filterOverdueOrdersForStore(snap.orders, 'all', nowMs, snap.dishes));
    const slotHours = Object.keys(bundle.forecastSlotDispatch).map(Number);
    assert.ok(slotHours.length > 0);
    for (const h of slotHours) {
      assert.deepEqual(
        bundle.forecastSlotDispatch[h],
        computeForecastSlotDispatchPlan(
          snap.stores,
          snap.orders,
          snap.yesterdayOrders ?? [],
          h,
          'all',
          85,
          bundle.throughputForecast.anchorHour,
        ),
        `forecastSlotDispatch[${h}] mismatch at ${label}`,
      );
    }
  };

  const statuses: AdminOrder['status'][] = ['待接单', '炒制中', '待取餐', '已完成', '已取消'];
  const decimalPrices = [19.99, 58.1, 68.7, 84.25, 118.33];
  let evictDeltaMs = 0;
  let evictOps = 0;

  for (let i = 1; i <= 2500; i++) {
    const store = snap.stores[i % snap.stores.length];
    const storeDishes = snap.dishes.filter((d) => d.storeId === store.id);
    const dish = storeDishes[i % storeDishes.length] ?? snap.dishes[0];
    const qty = 1 + (i % 3);
    const unitPrice = decimalPrices[i % decimalPrices.length];
    const total = Math.round(unitPrice * qty * 100) / 100;
    const hour = 11 + (i % 12);
    const status = statuses[i % statuses.length];
    const newOrder: AdminOrder = {
      id: `EVICT-ORD-${i}`,
      storeId: store.id,
      storeName: store.name,
      tableOrCode: `T-${i % 40}`,
      diningType: i % 2 === 0 ? '堂食' : '自提',
      guestName: `客${i}`,
      createdAt: `2026-12-08 ${String(hour).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
      status,
      originalTotal: total,
      savedAmount: 0,
      total,
      paidByBalance: i % 3 === 0,
      earnedPoints: Math.round(total),
      prepMinutes: 12,
      items: [
        {
          dishId: dish.id,
          name: dish.name,
          photo: dish.photo,
          spec: '标准',
          price: unitPrice,
          qty,
        },
      ],
    };

    const evictedOrderIds: string[] = [];
    if (snap.orders.length >= MAX_RETAINED) {
      // Evict oldest order at tail of array (matching server retention cap)
      evictedOrderIds.push(snap.orders[snap.orders.length - 1].id);
    }
    const patch =
      evictedOrderIds.length > 0
        ? { orderUpsert: newOrder, evictedOrderIds }
        : { orderUpsert: newOrder };

    snap = applySnapshotDeltaPatch(snap, patch, i);
    const t0 = performance.now();
    applyDeltaToIncrementalAnalytics(inc, patch);
    if (evictedOrderIds.length > 0) {
      evictDeltaMs += performance.now() - t0;
      evictOps += 1;
    }

    if (checkpoints.has(i)) {
      assertFullParity(`step=${i}`);
    }
  }

  assert.equal(snap.orders.length, MAX_RETAINED);
  assert.equal(inc.todayOrdersById.size, MAX_RETAINED);
  assert.ok(evictOps === 500);
  const avgEvictMs = evictDeltaMs / evictOps;
  assert.ok(
    avgEvictMs < 0.25,
    `Expected O(1) incremental insert+evict < 0.25ms avg, got ${avgEvictMs.toFixed(4)}ms`,
  );
});

test('Phase 2 integer cents & wipUnitsX100: 1,000 shuffled add/advance/cancel/evict cycles end at exact zero with zero IEEE-754 drift', () => {
  resetDb();
  const seedDb = getDb();
  const emptySnap: AdminSnapshot = {
    ...seedDb,
    orders: [],
    yesterdayOrders: [],
    members: seedDb.members.map((m) => ({ ...m, balance: 0 })),
  };
  const inc = createIncrementalAnalyticsState(emptySnap);

  // Deterministic LCG PRNG for reproducible non-LIFO shuffled mutations
  let seed = 987654321;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const trickyPrices = [0.1, 0.2, 19.99, 33.33, 68.7, 84.25, 118.95, 299.99];
  const activePool: AdminOrder[] = [];
  let nextId = 1;

  // 1,000 shuffled mutations mixing inserts, WIP advances, edits, cancels, and evictions
  for (let step = 0; step < 1000; step++) {
    const roll = rand();
    if (roll < 0.48 || activePool.length === 0) {
      const store = seedDb.stores[Math.floor(rand() * seedDb.stores.length)];
      const dish = seedDb.dishes.find((d) => d.storeId === store.id) ?? seedDb.dishes[0];
      const price = trickyPrices[Math.floor(rand() * trickyPrices.length)];
      const qty = 1 + Math.floor(rand() * 4);
      const total = Math.round(price * qty * 100) / 100;
      const ord: AdminOrder = {
        id: `DRIFT-${nextId++}`,
        storeId: store.id,
        storeName: store.name,
        tableOrCode: `D-${step}`,
        diningType: '堂食',
        guestName: '精度测试',
        createdAt: `2026-12-08 ${String(11 + (step % 12)).padStart(2, '0')}:15`,
        status: rand() < 0.5 ? '待接单' : '炒制中',
        originalTotal: total,
        savedAmount: 0,
        total,
        paidByBalance: false,
        earnedPoints: 0,
        items: [
          {
            dishId: dish.id,
            name: dish.name,
            photo: '',
            spec: '标准',
            price,
            qty,
          },
        ],
      };
      activePool.push(ord);
      applyDeltaToIncrementalAnalytics(inc, { orderUpsert: ord });
    } else if (roll < 0.72) {
      // Advance a random order through WIP statuses
      const idx = Math.floor(rand() * activePool.length);
      const target = activePool[idx];
      const nextSt: AdminOrder['status'] =
        target.status === '待接单'
          ? '炒制中'
          : target.status === '炒制中'
            ? '待取餐'
            : '已完成';
      const updated: AdminOrder = { ...target, status: nextSt };
      activePool[idx] = updated;
      applyDeltaToIncrementalAnalytics(inc, { orderUpsert: updated });
    } else if (roll < 0.86) {
      // Cancel a random order (non-LIFO order)
      const idx = Math.floor(rand() * activePool.length);
      const target = activePool[idx];
      const cancelled: AdminOrder = { ...target, status: '已取消' };
      activePool[idx] = cancelled;
      applyDeltaToIncrementalAnalytics(inc, { orderUpsert: cancelled });
    } else {
      // Evict a random order (non-LIFO)
      const idx = Math.floor(rand() * activePool.length);
      const [evicted] = activePool.splice(idx, 1);
      applyDeltaToIncrementalAnalytics(inc, { evictedOrderIds: [evicted.id] });
    }
  }

  // Drain all remaining orders in shuffled non-LIFO order via alternating cancel & evict
  while (activePool.length > 0) {
    const idx = Math.floor(rand() * activePool.length);
    const [target] = activePool.splice(idx, 1);
    if (activePool.length % 2 === 0 && target.status !== '已取消') {
      applyDeltaToIncrementalAnalytics(inc, { orderUpsert: { ...target, status: '已取消' } });
    }
    applyDeltaToIncrementalAnalytics(inc, { evictedOrderIds: [target.id] });
  }

  // Strict exact-zero assertions (NO epsilon tolerance!)
  assert.equal(inc.todayOrdersById.size, 0);
  assert.equal(inc.activeCookingById.size, 0);
  assert.equal(inc.orderBasePrepMinutesById.size, 0);
  for (const rollup of inc.todayRollupByStore.values()) {
    assert.equal(rollup.revenueCents, 0);
    assert.equal(rollup.wipUnitsX100, 0);
    assert.equal(rollup.orderCount, 0);
    assert.equal(rollup.activeCount, 0);
    assert.equal(rollup.completedCount, 0);
    assert.equal(rollup.cancelledCount, 0);
    assert.equal(rollup.portionCount, 0);
    assert.equal(rollup.activePortionCount, 0);
    assert.deepEqual(rollup.buckets8RevenueCents, [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(rollup.dishQtyByName.size, 0);
    assert.equal(rollup.dishQtyByKey.size, 0);
    assert.equal(rollup.dishQtyByHourAndName.size, 0);
  }
  const finalMetrics = projectIncrementalOverviewMetrics(inc, 'all');
  assert.equal(finalMetrics.totalRevenue, 0);
  assert.equal(finalMetrics.validOrderCount, 0);
  assert.equal(finalMetrics.pendingKitchenCount, 0);
  const finalHeatmap = projectIncrementalStoreHeatmap(inc, seedDb.stores, 85);
  for (const row of finalHeatmap) {
    assert.equal(row.rawLoadPct, 0);
    assert.equal(row.activeCount, 0);
    assert.equal(row.orderCount, 0);
  }
});

test('Phase 2 Asia/Shanghai (+08:00) canonical timestamp & hour parsing parity across ISO Z, offsets, and timezone-less stamps', () => {
  // Explicit UTC ISO timestamp -> must convert to UTC+8 (10:30Z => 18:30 Shanghai, hour 18, NOT 10 or 11!)
  assert.equal(parseOrderHour('2026-12-08T10:30:00.000Z'), 18);
  assert.equal(parseOrderHour('2026-12-08T17:30:00.000Z'), 1); // wraps past midnight in UTC+8
  assert.equal(parseOrderHour('2026-12-08T18:30:00+08:00'), 18);
  assert.equal(parseOrderHour('2026-12-08T05:30:00-05:00'), 18);
  assert.equal(parseOrderHour('2026-12-08 18:30'), 18);
  assert.equal(parseOrderHour('2026-12-08 18:30:45'), 18);
  assert.equal(parseOrderHour('19:15'), 19);

  // Timezone-less strings ALWAYS interpret as Asia/Shanghai (+08:00) regardless of host TZ
  const expectedUtcMs = Date.UTC(2026, 11, 8, 10, 30, 0, 0); // 2026-12-08 18:30:00+08:00
  assert.equal(parseOrderTimestampMs('2026-12-08 18:30'), expectedUtcMs);
  assert.equal(parseOrderTimestampMs('2026-12-08T18:30'), expectedUtcMs);
  assert.equal(parseOrderTimestampMs('2026-12-08 18:30:00'), expectedUtcMs);
  assert.equal(parseOrderTimestampMs('2026-12-08T10:30:00.000Z'), expectedUtcMs);
  assert.equal(parseOrderTimestampMs('2026-12-08T18:30:00+08:00'), expectedUtcMs);
  assert.equal(parseOrderTimestampMs('2026-12-08T05:30:00-05:00'), expectedUtcMs);
  assert.equal(parseOrderTimestampMs('18:30', expectedUtcMs), expectedUtcMs);

  // Cooking progress elapsedMinutes must be TZ-independent for timezone-less Shanghai createdAt
  const localOrder: AdminOrder = {
    id: 'TZ-ORD-1',
    storeId: 'zigong-yan',
    storeName: '何世榴 · 自贡宴',
    tableOrCode: '01桌',
    diningType: '堂食',
    guestName: '时区校验',
    createdAt: '2026-12-08 18:10',
    status: '炒制中',
    originalTotal: 120,
    savedAmount: 0,
    total: 120,
    paidByBalance: false,
    earnedPoints: 120,
    prepMinutes: 15,
    items: [{ name: '鲜锅兔', photo: '', spec: '标准', price: 120, qty: 1 }],
  };
  const utcOrder: AdminOrder = {
    ...localOrder,
    id: 'TZ-ORD-2',
    createdAt: '2026-12-08T10:10:00.000Z',
  };
  const nowAt1830Shanghai = Date.UTC(2026, 11, 8, 10, 30, 0, 0);
  const localProg = computeCookingProgress(localOrder, nowAt1830Shanghai);
  const utcProg = computeCookingProgress(utcOrder, nowAt1830Shanghai);
  assert.equal(localProg.elapsedMinutes, 20);
  assert.equal(utcProg.elapsedMinutes, 20);
  assert.equal(localProg.isOverdue, true);
  assert.equal(utcProg.isOverdue, true);

  // Dinner UTC ISO order must bucket into 18:00 (NOT 11:00 lunch!)
  const trend = computeStoreThroughputTrend([sampleStore, { ...sampleStore, id: 'zigong-yan', shortName: '自贡宴' }], [utcOrder], 'zigong-yan', 'orders');
  assert.equal(trend.peakTimeLabel, '18:00');
  assert.equal(trend.points.find((p) => p.time === '18:00')?.total, 1);
  assert.equal(trend.points.find((p) => p.time === '11:00')?.total, 0);
});

test('Official PDF brand VI presets pass WCAG AA on Xuan paper & white, and flagship store phones are seeded', () => {
  assert.ok(VI_PRESETS.some((p) => p.hex === '#432B27' && p.name === '封底酱褐'));
  assert.ok(VI_PRESETS.some((p) => p.hex === '#7A5E2E' && p.name === '盐商古铜'));
  for (const preset of VI_PRESETS) {
    const spec = deriveThemeSpec(preset.hex, preset.name);
    assert.ok(
      spec.contrastOnSurface >= 4.5,
      `${preset.name} (${preset.hex}) contrastOnSurface ${spec.contrastOnSurface} < 4.5`,
    );
    assert.ok(
      spec.contrastOnPrimary >= 4.5,
      `${preset.name} (${preset.hex}) contrastOnPrimary ${spec.contrastOnPrimary} < 4.5`,
    );
  }
  const snap = createInitialSnapshot();
  const phoneById = Object.fromEntries(snap.stores.map((s) => [s.id, s.phone]));
  assert.equal(phoneById['zigong-yan'], '0813-2208898');
  assert.equal(phoneById['wenjiang-yazhouwan'], '028-65484646');
  assert.equal(phoneById['wenjiang-yuanzi'], '028-82782033');

  // Verify official 27-page PDF standard menu prices & synced flagship dishes
  const byId = Object.fromEntries(snap.dishes.map((d) => [d.id, d]));
  assert.equal(byId['zigong-yan-05']?.name, '传统坛子肉');
  assert.equal(byId['zigong-yan-05']?.price, 498);
  assert.equal(byId['zigong-yan-77']?.name, '石榴红烧肉');
  assert.equal(byId['zigong-yan-77']?.price, 108);
  assert.equal(byId['zigong-yan-80']?.price, 268); // 宫保鹅肝
  assert.equal(byId['wenjiang-yazhouwan-44']?.price, 188); // 糖醋脆皮鱼
  assert.equal(byId['wenjiang-yazhouwan-47']?.name, '风声水起三文鱼');
  assert.equal(byId['wenjiang-yazhouwan-47']?.price, 228);
  assert.equal(byId['wenjiang-yazhouwan-50']?.price, 38); // 老火靓汤
  assert.equal(byId['wenjiang-yuanzi-56']?.name, '樱花虾脆香芹');
  assert.equal(byId['wenjiang-yuanzi-56']?.price, 68);
  assert.equal(byId['wenjiang-yuanzi-58']?.price, 168); // 京葱爆黄玉参
  assert.equal(byId['wenjiang-yuanzi-60']?.name, '红油蒜泥大剑鱿');
  assert.equal(byId['wenjiang-yuanzi-60']?.price, 288);
  assert.equal(byId['zigong-yan-pdf-05']?.name, '红烩汉寿甲鱼');
  assert.equal(byId['zigong-yan-pdf-05']?.price, 388);
  assert.equal(byId['zigong-yan-pdf-10']?.name, '盐商五谷花胶');
  assert.equal(byId['zigong-yan-pdf-10']?.price, 288);
  assert.equal(byId['zigong-yan-pdf-14']?.name, '盐帮鲜锅兔');
  assert.equal(byId['zigong-yan-pdf-14']?.price, 128);
  // Shi Liu Jing sub-brand retains independent casual pricing
  assert.equal(byId['wenjiang-shiliujing-63']?.price, 88);
  // 如实核价标记：官方 PDF 页码菜品与拾六井品牌价目为 true，早期占位估算价为 false
  assert.equal(byId['zigong-yan-pdf-05']?.priceVerified, true); // 红烩汉寿甲鱼 · 官方菜谱 P10
  assert.equal(byId['zigong-yan-05']?.priceVerified, true); // 传统坛子肉 · 官方菜谱 P25
  assert.equal(byId['wenjiang-shiliujing-63']?.priceVerified, true); // 拾六井品牌价目
  assert.equal(byId['zigong-yan-01']?.priceVerified, false); // 开水白菜 · 早期占位估算价（无官方页码引用）
});










