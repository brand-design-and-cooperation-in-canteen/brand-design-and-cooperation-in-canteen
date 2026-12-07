import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batchUpdateDishAvailability,
  canTransitionOrderStatus,
  computeContrastRatio,
  computeDishSalesTrends,
  computeMemberTier,
  computeOrderStatusDistribution,
  computeOverviewMetrics,
  computeStoreEfficiencyInsights,
  deriveThemeSpec,
  generateSignageFromSpeech,
  getNextCollabStage,
  getNextOrderStatus,
  getOrderActionLabel,
  updateDishPriceIsolated,
} from './adminLogic';
import type { AdminDish, AdminOrder, MemberRecord, StoreProfile } from '../types/admin';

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
};

test('single-store price isolation only updates targeted dish id', () => {
  const updated = updateDishPriceIsolated(sampleDishes, 'wenjiang-shiliujing-01', 62);
  assert.equal(updated.find((d) => d.id === 'wenjiang-shiliujing-01')?.price, 62);
  assert.equal(updated.find((d) => d.id === 'zigong-yan-01')?.price, 118);
  assert.throws(() => updateDishPriceIsolated(sampleDishes, 'wenjiang-shiliujing-01', -5));
});

test('batch dish availability updates only targeted dish ids and validates input', () => {
  const extraDish: AdminDish = {
    ...sampleDishes[0],
    id: 'zigong-yan-02',
    name: '脆皮乳鸽',
    available: true,
  };
  const catalog = [...sampleDishes, extraDish];

  const soldOut = batchUpdateDishAvailability(
    catalog,
    ['zigong-yan-01', 'zigong-yan-02', 'zigong-yan-01'],
    false,
  );
  assert.equal(soldOut.updatedCount, 2);
  assert.equal(soldOut.dishes.find((d) => d.id === 'zigong-yan-01')?.available, false);
  assert.equal(soldOut.dishes.find((d) => d.id === 'zigong-yan-02')?.available, false);
  assert.equal(soldOut.dishes.find((d) => d.id === 'wenjiang-shiliujing-01')?.available, false);

  const restored = batchUpdateDishAvailability(
    soldOut.dishes,
    ['zigong-yan-01', 'wenjiang-shiliujing-01'],
    true,
  );
  assert.equal(restored.updatedCount, 2);
  assert.equal(restored.dishes.find((d) => d.id === 'zigong-yan-01')?.available, true);
  assert.equal(restored.dishes.find((d) => d.id === 'wenjiang-shiliujing-01')?.available, true);
  assert.equal(restored.dishes.find((d) => d.id === 'zigong-yan-02')?.available, false);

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
  const draft = generateSignageFromSpeech(
    '今天温江拾六井嫩仔姜刚到，自贡鲜锅兔特别脆，顺带提醒客人现炒要等十分钟',
    '今日灶头推荐',
    sampleStore,
    sampleDishes.filter((d) => d.storeId === 'wenjiang-shiliujing'),
  );
  assert.match(draft.headline, /自贡鲜锅兔/);
  assert.match(draft.lifeNote, /8–10 分钟/);
  assert.match(draft.priceNote, /¥58/);
  assert.equal(draft.featuredDishName, '自贡鲜锅兔');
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

test('dish sales trend sparkline integrates live orders and cross-store totals', () => {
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
  ];
  const baseTrends = computeDishSalesTrends(sampleDishes, []);
  const liveTrends = computeDishSalesTrends(sampleDishes, sampleOrders);

  assert.equal(liveTrends['zigong-yan-01'].hourlySeries.length, 6);
  // 18:10 maps to slot index 3, so live order adds +2 to slot 3 and total
  assert.equal(
    liveTrends['zigong-yan-01'].hourlySeries[3],
    baseTrends['zigong-yan-01'].hourlySeries[3] + 2,
  );
  assert.equal(
    liveTrends['zigong-yan-01'].todayTotal,
    baseTrends['zigong-yan-01'].todayTotal + 2,
  );
  // Both sample dishes are named 自贡鲜锅兔 across two stores
  assert.equal(
    liveTrends['zigong-yan-01'].crossStoreTotal,
    liveTrends['zigong-yan-01'].todayTotal + liveTrends['wenjiang-shiliujing-01'].todayTotal,
  );
});

test('store efficiency insights calculate avg processing minutes and peak-hour alert', () => {
  const stores: StoreProfile[] = [
    sampleStore,
    { ...sampleStore, id: 'zigong-yan', name: '何世榴 · 自贡宴', shortName: '自贡宴' },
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

  const summary = computeStoreEfficiencyInsights(stores, orders);
  assert.equal(summary.peakWindow, '18:00–19:00');
  assert.equal(summary.peakAlertLevel, 'high');
  assert.equal(summary.overallAvgMinutes, 15);
  const shiliujingRow = summary.stores.find((s) => s.storeId === 'wenjiang-shiliujing');
  assert.equal(shiliujingRow?.avgProcessMinutes, 19);
  assert.equal(shiliujingRow?.alertLevel, 'high');
  const zigongRow = summary.stores.find((s) => s.storeId === 'zigong-yan');
  assert.equal(zigongRow?.avgProcessMinutes, 11);
  assert.equal(zigongRow?.alertLevel, 'normal');
});
