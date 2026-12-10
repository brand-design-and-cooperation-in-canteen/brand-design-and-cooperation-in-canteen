import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { OrderItem } from '../types/admin.ts';
import { fromCents, toCents } from '../lib/money.ts';
import { findByIdIndex, getClaimedCustomerOrder, getDb } from './storeDb.ts';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function customerKey(raw: string | undefined): string | undefined {
  if (!raw || !UUID_V4.test(raw)) return undefined;
  return createHash('sha256').update(raw.toLowerCase()).digest('hex');
}

function bearer(header?: string): string | undefined {
  const match = header?.match(/^Bearer ([^\s]+)$/i);
  return customerKey(match?.[1]);
}

export const readCustomerOrder: RequestHandler = (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const key = bearer(req.get('authorization'));
  if (!key) {
    res.status(401).json({ error: '需要订单查询凭证' });
    return;
  }
  const claim = getClaimedCustomerOrder(key);
  if (!claim || claim.order.id !== req.params.id) {
    res.status(404).json({ error: '订单不存在或已归档' });
    return;
  }
  res.json({ order: claim.order });
};

export const prepareCustomerOrder: RequestHandler = (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const key = customerKey(req.get('idempotency-key'));
  if (!key || (req.get('authorization') !== undefined && bearer(req.get('authorization')) !== key)) {
    res.status(400).json({ error: '下单凭证无效' });
    return;
  }
  const body = req.body ?? {};
  const fields = [body.storeId, body.diningType, body.tableOrCode, body.guestName,
    Array.isArray(body.items) ? body.items.map((line: Record<string, unknown> | null) =>
      [line?.dishId, line?.spec, line?.qty, line?.expectedUnitPrice]) : null];
  const bodyHash = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  const claim = getClaimedCustomerOrder(key);
  if (claim) {
    if (bodyHash !== claim.bodyHash) {
      res.status(409).json({ error: '此凭证已用于另一份订单内容' });
      return;
    }
    res.setHeader('X-Idempotent-Replay', 'true');
    res.status(201).json({ order: claim.order });
    return;
  }

  const db = getDb();
  const store = db.stores.find(store => store.id === body.storeId);
  if (!store || (body.diningType !== '堂食' && body.diningType !== '自提')) {
    res.status(400).json({ error: '请选择有效门店及就餐方式' });
    return;
  }
  if (!(body.diningType === '堂食' ? store.dineInOpen : store.pickupOpen)) {
    res.status(409).json({ error: '本店暂未开放该就餐方式' });
    return;
  }
  if (typeof body.tableOrCode !== 'string' || !body.tableOrCode.trim() || body.tableOrCode.length > 40 ||
      typeof body.guestName !== 'string' || !body.guestName.trim() || body.guestName.length > 40 ||
      !Array.isArray(body.items) || !body.items.length || body.items.length > 60) {
    res.status(400).json({ error: '请核对桌号或取餐码、顾客称呼和所选菜品' });
    return;
  }

  const items: OrderItem[] = [];
  for (const line of body.items) {
    if (!line || typeof line.dishId !== 'string' || !Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99 ||
        typeof line.spec !== 'string' || line.spec.length > 60 ||
        !Number.isFinite(line.expectedUnitPrice) || line.expectedUnitPrice < 0 ||
        fromCents(toCents(line.expectedUnitPrice)) !== line.expectedUnitPrice) {
      res.status(400).json({ error: '菜品数量、规格或预期价格无效' });
      return;
    }
    const dish = db.dishes[findByIdIndex(db.dishes, line.dishId)];
    if (!dish || dish.storeId !== store.id || !dish.available) {
      res.status(409).json({ error: '所选菜品已下架或不在本店菜单' });
      return;
    }
    if (!Number.isFinite(dish.price) || dish.price < 0 || toCents(line.expectedUnitPrice) !== toCents(dish.price)) {
      res.status(409).json({ error: '菜品价格已变化，请刷新菜单后确认' });
      return;
    }
    items.push({ dishId: dish.id, name: dish.name, photo: dish.photo, price: fromCents(toCents(dish.price)), spec: line.spec, qty: line.qty });
  }

  res.locals.customerOrder = { keyHash: key, bodyHash };
  req.body = { storeId: store.id, diningType: body.diningType, tableOrCode: body.tableOrCode, guestName: body.guestName, items };
  next();
};
