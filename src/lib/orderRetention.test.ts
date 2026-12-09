import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSnapshot } from '../data/seedData.ts';
import {
  applyDeltaToIncrementalAnalytics,
  applySnapshotDeltaPatch,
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
  const rebuilt = createIncrementalAnalyticsState({ ...before, orders: expected });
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
