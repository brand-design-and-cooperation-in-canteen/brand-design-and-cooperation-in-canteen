import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSnapshot } from '../data/seedData.ts';
import {
  applyDeltaToIncrementalAnalytics,
  applySnapshotDeltaPatch,
  applyOrderRetention,
  computeOverviewMetrics,
  computeStoreThroughputComparison,
  computeStoreThroughputTrend,
  selectReportingDays,
  createIncrementalAnalyticsState,
  projectIncrementalDishSalesTrends,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  retainOrdersAfterInsert,
} from './adminLogic.ts';
import type { AdminOrder } from '../types/admin.ts';

test('create responses, SSE and legacy WAL retain the same order and analytics at capacity', () => {
  const seed = createInitialSnapshot();
  const sample = seed.orders[0];
  const orders = Array.from({ length: 2000 }, (_, i): AdminOrder => ({
    ...sample,
    id: String(i),
    status: i === 5 ? '炒制中' : '已完成',
    total: i + 1,
  }));
  const before = { ...seed, orders };
  const order: AdminOrder = { ...sample, status: '待接单', id: 'new' };
  const retained = retainOrdersAfterInsert([order, ...orders]);
  const expected = [order, orders[5], ...orders.filter(o => o.id !== '5' && o.id !== '1999')];
  assert.deepEqual(retained.orders, expected);
  assert.deepEqual(retained.evictedOrderIds, ['1999']);
  const patch = { orderUpsert: order, evictedOrderIds: retained.evictedOrderIds };
  assert.deepEqual(applySnapshotDeltaPatch(before, patch).orders, expected);
  assert.deepEqual(applySnapshotDeltaPatch(before, { orderUpsert: order }).orders, expected);

  const state = createIncrementalAnalyticsState(before);
  applyDeltaToIncrementalAnalytics(state, patch);
  applyDeltaToIncrementalAnalytics(state, patch);
  const rebuilt = createIncrementalAnalyticsState(applySnapshotDeltaPatch(before, patch));
  assert.equal(state.todayOrdersById.size, 2000);
  assert.ok(!state.todayOrdersById.has('1999'));
  assert.deepEqual(projectIncrementalOverviewMetrics(state, 'all'), projectIncrementalOverviewMetrics(rebuilt, 'all'));
  assert.deepEqual(projectIncrementalStoreHeatmap(state, seed.stores), projectIncrementalStoreHeatmap(rebuilt, seed.stores));
  assert.deepEqual(projectIncrementalStoreSummaries(state, seed.stores), projectIncrementalStoreSummaries(rebuilt, seed.stores));
  assert.deepEqual(projectIncrementalDishSalesTrends(state, seed.dishes), projectIncrementalDishSalesTrends(rebuilt, seed.dishes));
});

test('active orders can exceed the cap; a status change does not evict until the next insert', () => {
  const seed = createInitialSnapshot();
  const orders = Array.from({ length: 2001 }, (_, i): AdminOrder => ({
    ...seed.orders[0], id: String(i), status: '待取餐',
  }));
  assert.deepEqual(retainOrdersAfterInsert(orders), { orders, evictedOrderIds: [] });
  const terminal: AdminOrder = { ...orders[10], status: '已完成' };
  const updated = applySnapshotDeltaPatch({ ...seed, orders }, { orderUpsert: terminal });
  assert.equal(updated.orders.length, 2001);
  assert.equal(updated.orders[10], terminal);
  const order = { ...orders[0], id: 'new' };
  const retained = retainOrdersAfterInsert([order, ...updated.orders]);
  assert.equal(retained.orders.length, 2001);
  assert.deepEqual(retained.evictedOrderIds, [terminal.id]);
  assert.deepEqual(retained.orders, applySnapshotDeltaPatch(updated, { orderUpsert: order }).orders);
});

test('eviction moves a final receipt to the correct store and business day exactly once', () => {
  const seed = createInitialSnapshot();
  const sample = seed.orders[0];
  const day = '2026-12-07';
  const orders = Array.from({ length: 2000 }, (_, i): AdminOrder => ({
    ...sample, id: String(i), storeId: 'zigong-yan', status: '已完成', total: 10,
    createdAt: '2026-12-07 12:30', createdAtIso: undefined,
  }));
  const order = { ...orders[0], id: 'new', total: 12.5, storeId: 'wenjiang-shiliujing' as const, status: '待接单' as const };
  const before = { ...seed, orders, yesterdayOrders: [orders[1999]] };
  const { snapshot, evictedOrderIds } = applyOrderRetention(before, [order, ...orders]);
  const delta = { orderUpsert: order, evictedOrderIds };
  const replayed = applySnapshotDeltaPatch(before, { orderUpsert: order });
  assert.deepEqual(replayed, snapshot);
  assert.deepEqual(applySnapshotDeltaPatch(replayed, delta), snapshot);
  assert.deepEqual(snapshot.yesterdayOrders, []);
  const state = createIncrementalAnalyticsState(before);
  applyDeltaToIncrementalAnalytics(state, delta);
  applyDeltaToIncrementalAnalytics(state, delta);
  for (const value of [state, createIncrementalAnalyticsState(snapshot)]) {
    const all = projectIncrementalOverviewMetrics(value, 'all', day);
    assert.deepEqual([all.validOrderCount, all.totalRevenue], [2001, 20012.5]);
    assert.equal(projectIncrementalOverviewMetrics(value, 'zigong-yan', day).totalRevenue, 20000);
    assert.equal(projectIncrementalOverviewMetrics(value, 'wenjiang-shiliujing', day).totalRevenue, 12.5);
    assert.deepEqual(computeOverviewMetrics(seed.dishes, snapshot.orders, seed.members, 'all', day, snapshot.archivedReceipts), all);
    assert.equal(projectIncrementalStoreSummaries(value, seed.stores, day).find(s => s.store.id === 'zigong-yan')?.revenue, 20000);
    assert.equal(projectIncrementalOverviewMetrics(value, 'all', '2026-12-08').validOrderCount, 0);
  }
  const tomorrow = selectReportingDays(snapshot.orders, snapshot.yesterdayOrders ?? [], '2026-12-08');
  const compare = computeStoreThroughputComparison(seed.stores, tomorrow.todayOrders, tomorrow.yesterdayOrders,
    'all', 'orders', undefined, snapshot.archivedReceipts?.[day]);
  assert.deepEqual([compare.todayTotal, compare.yesterdayTotal, compare.yesterdayRevenue], [0, 2001, 20012.5]);
  const trend = computeStoreThroughputTrend(seed.stores, snapshot.orders, 'all', 'orders', snapshot.archivedReceipts?.[day]);
  assert.equal(trend.series.reduce((n, store) => n + store.totalValue, 0), 2001);
  applyDeltaToIncrementalAnalytics(state, { orderUpsert: { ...order, status: '已取消' } });
  assert.equal(projectIncrementalOverviewMetrics(state, 'all', day).totalRevenue, 20000);
  const cancelled = { ...orders[1999], status: '已取消' as const };
  const cancelledBase = { ...before, orders: [...orders.slice(0, 1999), cancelled] };
  const next = applyOrderRetention(cancelledBase, [order, ...cancelledBase.orders]).snapshot;
  assert.equal(next.archivedReceipts, undefined);
});
