import test from 'node:test';
import assert from 'node:assert/strict';
import type { AdminDish } from '../types/admin.ts';
import {
  adjustManualDishQuantity,
  buildManualOrderDraftSummary,
  MAX_MANUAL_ORDER_QTY,
  setManualDishQuantity,
  toggleManualDishSelection,
} from './manualOrderDraft.ts';

const storeADishes: AdminDish[] = [
  {
    id: 'dish-a1',
    storeId: 'zigong-yan',
    name: '自贡鲜锅兔',
    category: 'wok',
    price: 58.5,
    priceVerified: true,
    spicyLevel: '盐帮鲜辣',
    available: true,
    photo: '/assets-webp/dishes/hsl-01.webp',
    tag: '招牌现炒',
    desc: '',
    fohScript: '',
    bilingualName: 'Zigong Fresh Pot Rabbit',
    bilingualGuide: '',
    updatedAt: '2026-12-10T00:00:00Z',
  },
  {
    id: 'dish-a2',
    storeId: 'zigong-yan',
    name: '冷吃牛肉',
    category: 'cold_dessert',
    price: 42.34,
    priceVerified: true,
    spicyLevel: '自贡烈焰',
    available: true,
    photo: '/assets-webp/dishes/hsl-02.webp',
    tag: '盐帮冷吃',
    desc: '',
    fohScript: '',
    bilingualName: 'Spicy Cold Beef',
    bilingualGuide: '',
    updatedAt: '2026-12-10T00:00:00Z',
  },
];

const storeBDishes: AdminDish[] = [
  {
    id: 'dish-b1',
    storeId: 'wenjiang-shiliujing',
    name: '开水白菜',
    category: 'signature',
    price: 38,
    priceVerified: true,
    spicyLevel: '清鲜不辣',
    available: true,
    photo: '/assets-webp/dishes/hsl-03.webp',
    tag: '雅席汤品',
    desc: '',
    fohScript: '',
    bilingualName: 'Supreme Consomme Cabbage',
    bilingualGuide: '',
    updatedAt: '2026-12-10T00:00:00Z',
  },
];

test('manual order draft supports multiple quantities and computes exact totals', () => {
  let draft: Record<string, number> = {};
  draft = toggleManualDishSelection(draft, 'dish-a1');
  draft = adjustManualDishQuantity(draft, 'dish-a1', 1); // 2 portions of dish-a1
  draft = toggleManualDishSelection(draft, 'dish-a2'); // 1 portion of dish-a2

  const summary = buildManualOrderDraftSummary(storeADishes, draft);
  assert.equal(summary.selectedDishCount, 2);
  assert.equal(summary.totalQty, 3);
  assert.equal(summary.items[0].qty, 2);
  assert.equal(summary.items[0].subtotalYuan, 117);
  assert.equal(summary.items[1].qty, 1);
  assert.equal(summary.items[1].subtotalYuan, 42.34);
  assert.equal(summary.totalYuan, 159.34);
});

test('unchecking a dish clears its old quantity so re-checking starts at 1', () => {
  let draft: Record<string, number> = {};
  draft = setManualDishQuantity(draft, 'dish-a1', 4);
  assert.equal(draft['dish-a1'], 4);

  draft = toggleManualDishSelection(draft, 'dish-a1');
  assert.equal(draft['dish-a1'], undefined);

  draft = toggleManualDishSelection(draft, 'dish-a1');
  assert.equal(draft['dish-a1'], 1);
});

test('decrementing below 1 removes dish and quantities clamp at MAX_MANUAL_ORDER_QTY', () => {
  let draft: Record<string, number> = { 'dish-a1': 1 };
  draft = adjustManualDishQuantity(draft, 'dish-a1', -1);
  assert.equal(draft['dish-a1'], undefined);

  draft = setManualDishQuantity(draft, 'dish-a2', 999);
  assert.equal(draft['dish-a2'], MAX_MANUAL_ORDER_QTY);
});

test('switching store ignores dishes from previous store', () => {
  const draft: Record<string, number> = { 'dish-a1': 3, 'dish-a2': 2 };
  const summaryAfterSwitch = buildManualOrderDraftSummary(storeBDishes, draft);
  assert.equal(summaryAfterSwitch.selectedDishCount, 0);
  assert.equal(summaryAfterSwitch.totalQty, 0);
  assert.equal(summaryAfterSwitch.totalYuan, 0);
});
