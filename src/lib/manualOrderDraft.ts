import type { AdminDish } from '../types/admin.ts';
import { fromCents, sumOrderItemsExact, toCents } from './money.ts';

export const MAX_MANUAL_ORDER_QTY = 99;

export interface ManualOrderDraftItem {
  dishId: string;
  name: string;
  photo: string;
  spec: string;
  price: number;
  qty: number;
  subtotalYuan: number;
}

export interface ManualOrderDraftSummary {
  items: ManualOrderDraftItem[];
  selectedDishCount: number;
  totalQty: number;
  totalYuan: number;
}

export function toggleManualDishSelection(
  quantities: Record<string, number>,
  dishId: string,
): Record<string, number> {
  if ((quantities[dishId] ?? 0) > 0) {
    const next = { ...quantities };
    delete next[dishId];
    return next;
  }
  return {
    ...quantities,
    [dishId]: 1,
  };
}

export function setManualDishQuantity(
  quantities: Record<string, number>,
  dishId: string,
  rawQty: number,
): Record<string, number> {
  if (!Number.isFinite(rawQty) || Math.floor(rawQty) <= 0) {
    if (!(dishId in quantities)) return quantities;
    const next = { ...quantities };
    delete next[dishId];
    return next;
  }
  const clamped = Math.min(MAX_MANUAL_ORDER_QTY, Math.max(1, Math.round(rawQty)));
  if (quantities[dishId] === clamped) return quantities;
  return {
    ...quantities,
    [dishId]: clamped,
  };
}

export function adjustManualDishQuantity(
  quantities: Record<string, number>,
  dishId: string,
  delta: number,
): Record<string, number> {
  const current = quantities[dishId] ?? 0;
  return setManualDishQuantity(quantities, dishId, current + delta);
}

export function buildManualOrderDraftSummary(
  storeDishes: ReadonlyArray<AdminDish>,
  quantities: Record<string, number>,
): ManualOrderDraftSummary {
  const items: ManualOrderDraftItem[] = [];
  let totalQty = 0;

  for (let i = 0; i < storeDishes.length; i++) {
    const dish = storeDishes[i];
    const rawQty = quantities[dish.id];
    if (!rawQty || !Number.isFinite(rawQty) || rawQty <= 0) continue;
    const qty = Math.min(MAX_MANUAL_ORDER_QTY, Math.max(1, Math.round(rawQty)));
    totalQty += qty;
    items.push({
      dishId: dish.id,
      name: dish.name,
      photo: dish.photo,
      spec: `${dish.spicyLevel} · 标准份`,
      price: dish.price,
      qty,
      subtotalYuan: fromCents(toCents(dish.price) * qty),
    });
  }

  const { totalYuan } = sumOrderItemsExact(items);

  return {
    items,
    selectedDishCount: items.length,
    totalQty,
    totalYuan,
  };
}
