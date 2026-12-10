import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  toCents,
  fromCents,
  addYuanExact,
  sumOrderItemsExact,
  normalizeIdempotencyKey,
  BoundedIdempotencyStore,
} from './money';
import {
  createIncrementalAnalyticsState,
  applyDeltaToIncrementalAnalytics,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  projectIncrementalDishSalesTrends,
  computeOverviewMetrics,
  computeStoreHeatmap,
  computeStoreSummaries,
  computeDishSalesTrends,
  applySnapshotDeltaPatch,
} from './adminLogic';
import {
  getDb,
  getSsrShellHtml,
  getSerializedOverviewViewAsync,
  resetDb,
} from '../server/storeDb';
import type { AdminOrder, StoreId } from '../types/admin';

describe('money exact integer-cent arithmetic', () => {
  it('eliminates IEEE-754 floating-point drift on decimal sums', () => {
    assert.equal(addYuanExact(0.1, 0.2), 0.3);
    assert.equal(addYuanExact(addYuanExact(19.99, 19.99), 19.99), 59.97);
    assert.equal(toCents(12.345), 1235);
    assert.equal(fromCents(toCents(100.05) + toCents(0.05)), 100.1);
  });

  it('handles non-finite inputs safely and computes order totals accurately', () => {
    assert.equal(toCents(Number.NaN), 0);
    assert.equal(toCents(Number.POSITIVE_INFINITY), 0);
    const total = sumOrderItemsExact([
      { price: 68.1, qty: 3 },
      { price: 19.95, qty: 2 },
      { price: 0.1, qty: 3 },
    ]);
    assert.equal(total.totalYuan, 244.5);
    assert.equal(total.totalCents, 24450);
  });
});

describe('BoundedIdempotencyStore & key validation', () => {
  it('normalizes valid keys and rejects malformed or oversized keys', () => {
    assert.equal(normalizeIdempotencyKey('  req_2026-abc.01:xyz  '), 'req_2026-abc.01:xyz');
    assert.equal(normalizeIdempotencyKey(''), null);
    assert.equal(normalizeIdempotencyKey('   '), null);
    assert.equal(normalizeIdempotencyKey('bad key with spaces'), null);
    assert.equal(normalizeIdempotencyKey('<script>alert(1)</script>'), null);
    assert.equal(normalizeIdempotencyKey('a'.repeat(129)), null);
    assert.equal(normalizeIdempotencyKey(undefined), null);
  });

  it('enforces bounded LRU eviction and TTL expiration', () => {
    const store = new BoundedIdempotencyStore(2, 1_000);
    store.set('k1', 201, { id: 1 }, 100);
    store.set('k2', 201, { id: 2 }, 200);
    // Touch k1 so k2 becomes least-recently-used
    assert.deepEqual(store.get('k1', 300)?.body, { id: 1 });
    // Inserting k3 must evict k2, keeping size <= 2
    store.set('k3', 201, { id: 3 }, 400);
    assert.equal(store.size, 2);
    assert.equal(store.get('k2', 450), null);
    assert.deepEqual(store.get('k1', 450)?.body, { id: 1 });
    assert.deepEqual(store.get('k3', 450)?.body, { id: 3 });

    // Entries expire strictly after TTL
    assert.equal(store.get('k1', 1_101), null);
    assert.equal(store.get('k3', 1_401), null);
    assert.equal(store.size, 0);
  });
});

describe('IncrementalAnalyticsState & server projections exact equivalence', () => {
  it('matches full analytics recomputation across order, dish, member, and urge patches', () => {
    resetDb();
    let snap = structuredClone(getDb());
    const inc = createIncrementalAnalyticsState(snap);
    const storeFilters: (StoreId | 'all')[] = [
      'all',
      ...snap.stores.map((s) => s.id),
    ];

    const assertAllProjectionsEqual = (stepLabel: string) => {
      for (const filter of storeFilters) {
        assert.deepEqual(
          projectIncrementalOverviewMetrics(inc, filter),
          computeOverviewMetrics(snap.dishes, snap.orders, snap.members, filter),
          `Overview metrics mismatch (${filter}) at ${stepLabel}`,
        );
        assert.deepEqual(
          projectIncrementalDishSalesTrends(inc, snap.dishes, filter),
          computeDishSalesTrends(snap.dishes, snap.orders, filter),
          `Dish sales trends mismatch (${filter}) at ${stepLabel}`,
        );
      }
      assert.deepEqual(
        projectIncrementalStoreHeatmap(inc, snap.stores, 80),
        computeStoreHeatmap(snap.stores, snap.orders, 80),
        `Store heatmap mismatch at ${stepLabel}`,
      );
      assert.deepEqual(
        projectIncrementalStoreSummaries(inc, snap.stores),
        computeStoreSummaries(snap.stores, snap.dishes, snap.orders),
        `Store summaries mismatch at ${stepLabel}`,
      );
    };

    assertAllProjectionsEqual('initial');

    const firstStore = snap.stores[0];
    const firstDish = snap.dishes.find((d) => d.storeId === firstStore.id) ?? snap.dishes[0];

    // 1. Insert a new cooking order
    const newOrder: AdminOrder = {
      id: 'HSL-TEST-9001',
      storeId: firstStore.id,
      storeName: firstStore.shortName,
      diningType: '堂食',
      tableOrCode: 'A09',
      guestName: '测试食客',
      createdAt: '2026-12-09 12:15',
      status: '炒制中',
      originalTotal: 168.5,
      savedAmount: 0,
      total: 168.5,
      paidByBalance: true,
      earnedPoints: 168,
      note: '少辣',
      items: [
        {
          dishId: firstDish?.id,
          name: firstDish?.name ?? '鲜锅盐帮兔',
          photo: firstDish?.photo ?? '',
          spec: '标准份',
          price: 84.25,
          qty: 2,
        },
      ],
    };
    const p1 = { orderUpsert: newOrder };
    snap = applySnapshotDeltaPatch(snap, p1);
    applyDeltaToIncrementalAnalytics(inc, p1);
    assertAllProjectionsEqual('after order insert');

    // 2. Advance order status 炒制中 -> 已完成
    const completedOrder: AdminOrder = { ...newOrder, status: '已完成' };
    const p2 = { orderUpsert: completedOrder };
    snap = applySnapshotDeltaPatch(snap, p2);
    applyDeltaToIncrementalAnalytics(inc, p2);
    assertAllProjectionsEqual('after order complete');

    // 3. Batch urge all remaining cooking orders
    const urgedOrders: AdminOrder[] = snap.orders
      .filter((o: AdminOrder) => o.status === '炒制中')
      .map((o: AdminOrder) => ({ ...o, urgeCount: (o.urgeCount ?? 0) + 1, lastUrgedAt: '12:20' }));
    const p3 = { ordersUpsert: urgedOrders };
    snap = applySnapshotDeltaPatch(snap, p3);
    applyDeltaToIncrementalAnalytics(inc, p3);
    assertAllProjectionsEqual('after batch urge');

    // 4. Toggle dish availability & delete a dish
    const targetDish = snap.dishes[1];
    if (targetDish) {
      const p4 = { dishUpsert: { ...targetDish, available: !targetDish.available } };
      snap = applySnapshotDeltaPatch(snap, p4);
      applyDeltaToIncrementalAnalytics(inc, p4);
      assertAllProjectionsEqual('after dish toggle');

      const p5 = { dishDeleteId: targetDish.id };
      snap = applySnapshotDeltaPatch(snap, p5);
      applyDeltaToIncrementalAnalytics(inc, p5);
      assertAllProjectionsEqual('after dish delete');
    }

    // 5. Recharge a member
    const targetMember = snap.members[0];
    if (targetMember) {
      const p6 = {
        memberUpsert: {
          ...targetMember,
          balance: addYuanExact(targetMember.balance, 580),
          principalBalance: addYuanExact(targetMember.principalBalance, 500),
          bonusBalance: addYuanExact(targetMember.bonusBalance, 80),
        },
      };
      snap = applySnapshotDeltaPatch(snap, p6);
      applyDeltaToIncrementalAnalytics(inc, p6);
      assertAllProjectionsEqual('after member recharge');
    }
  });

  it('serves compact async overview view projection and XSS-safe SSR shell', async (t) => {
    const before = Date.parse('2026-12-06T23:59:59+08:00');
    t.mock.timers.enable({ apis: ['Date'], now: before });
    resetDb();
    const overviewBr = await getSerializedOverviewViewAsync('all', 80, 'br');
    assert.equal(overviewBr.encoding, 'br');
    assert.ok(overviewBr.body.byteLength < 4096, `Expected compact br payload, got ${overviewBr.body.byteLength}B`);
    const decoded = JSON.parse(zlib.brotliDecompressSync(overviewBr.body).toString('utf-8')) as {
      metrics: { totalRevenue: number; validOrderCount: number };
      heatmapRows: unknown[];
      storeSummaries: unknown[];
    };
    assert.ok(decoded.metrics.totalRevenue > 0);
    assert.ok(decoded.heatmapRows.length === 5);
    assert.ok(decoded.storeSummaries.length === 5);

    const ssrHtml = getSsrShellHtml();
    assert.ok(ssrHtml.includes('今日实收'));
    assert.ok(ssrHtml.includes('在厨待出菜'));
    assert.equal(ssrHtml.includes('<script'), false);
    assert.ok(ssrHtml.includes('¥' + decoded.metrics.totalRevenue.toLocaleString('zh-CN')));
    assert.ok(decoded.metrics.validOrderCount > 0);
    t.mock.timers.setTime(before + 1000);
    const after = await getSerializedOverviewViewAsync('all', 80, 'identity');
    const next = JSON.parse(after.body.toString('utf8'));
    assert.equal(after.revision, overviewBr.revision);
    assert.notEqual(after.etag, overviewBr.etag);
    assert.deepEqual([next.metrics.totalRevenue, next.metrics.validOrderCount, next.metrics.avgOrderValue], [0, 0, 0]);
    assert.ok(getSsrShellHtml().includes('¥0</div>'));
    assert.ok(next.metrics.pendingKitchenCount > 0);

  });
});
