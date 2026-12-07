import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  batchUpdateDishAvailability,
  canTransitionOrderStatus,
  deriveThemeSpec,
  generateSignageFromSpeech,
  updateDishPriceIsolated,
} from './src/lib/adminLogic.ts';
import {
  buildYanhuExportPayload,
  formatNowStamp,
  getDb,
  persistDb,
  resetDb,
} from './src/server/storeDb.ts';
import { ensureCustomerAssetsHydrated } from './src/server/hydrateAssets.ts';
import type {
  AdminDish,
  AdminOrder,
  CollabStage,
  CollabTask,
  DishCategory,
  MemberCoupon,
  MemberRecord,
  OrderStatus,
  SaltPlanId,
  SignageBoard,
  SignageTone,
  StoreId,
} from './src/types/admin.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const VALID_STORES = new Set<StoreId>([
  'zigong-yan',
  'wenjiang-yazhouwan',
  'wenjiang-yuanzi',
  'wenjiang-shiliujing',
  'zigong-shiliujing',
]);

const VALID_CATEGORIES = new Set<DishCategory>([
  'signature',
  'wok',
  'braise',
  'cold_dessert',
]);

const SALT_PLAN_META: Record<SaltPlanId, { name: string; discount: number; days: number }> = {
  year: { name: '盐引年卡', discount: 0.88, days: 365 },
  quarter: { name: '盐引季卡', discount: 0.92, days: 90 },
  month: { name: '盐引月卡', discount: 0.95, days: 30 },
};

async function startServer() {
  ensureCustomerAssetsHydrated(__dirname);

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/assets', express.static(path.resolve(__dirname, 'public', 'assets')));

  // Health & bootstrap
  app.get('/api/v1/health', (_req, res) => {
    res.json({ ok: true, service: 'heshiliu-admin-backend' });
  });

  app.get('/api/v1/bootstrap', (_req, res) => {
    res.json(getDb());
  });

  app.post('/api/v1/reset', (_req, res) => {
    res.json(resetDb());
  });

  // Stores
  app.get('/api/v1/stores', (_req, res) => {
    res.json({ stores: getDb().stores });
  });

  app.patch('/api/v1/stores/:id', (req, res) => {
    const db = getDb();
    const storeId = req.params.id as StoreId;
    const idx = db.stores.findIndex((s) => s.id === storeId);
    if (idx === -1) {
      res.status(404).json({ error: '门店不存在' });
      return;
    }
    const current = db.stores[idx];
    const body = req.body ?? {};
    const updated = {
      ...current,
      hours: typeof body.hours === 'string' && body.hours.trim() ? body.hours.trim() : current.hours,
      welcome: typeof body.welcome === 'string' && body.welcome.trim() ? body.welcome.trim() : current.welcome,
      tagline: typeof body.tagline === 'string' && body.tagline.trim() ? body.tagline.trim() : current.tagline,
      perCapita:
        typeof body.perCapita === 'number' && Number.isFinite(body.perCapita) && body.perCapita > 0
          ? Math.round(body.perCapita)
          : current.perCapita,
      privateRooms:
        typeof body.privateRooms === 'number' && Number.isFinite(body.privateRooms) && body.privateRooms >= 0
          ? Math.round(body.privateRooms)
          : current.privateRooms,
      dineInOpen: typeof body.dineInOpen === 'boolean' ? body.dineInOpen : current.dineInOpen,
      pickupOpen: typeof body.pickupOpen === 'boolean' ? body.pickupOpen : current.pickupOpen,
    };
    const nextStores = [...db.stores];
    nextStores[idx] = updated;
    persistDb({ ...db, stores: nextStores });
    res.json({ store: updated });
  });

  // Dishes (strict single-store price isolation)
  app.get('/api/v1/dishes', (req, res) => {
    const db = getDb();
    const storeId = typeof req.query.storeId === 'string' ? req.query.storeId : '';
    const list =
      storeId && storeId !== 'all'
        ? db.dishes.filter((d) => d.storeId === storeId)
        : db.dishes;
    res.json({ dishes: list });
  });

  app.post('/api/v1/dishes', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const storeId = body.storeId as StoreId;
    const category = body.category as DishCategory;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const price = Number(body.price);

    if (!VALID_STORES.has(storeId)) {
      res.status(400).json({ error: '请选择有效门店' });
      return;
    }
    if (!VALID_CATEGORIES.has(category)) {
      res.status(400).json({ error: '请选择有效菜品分类' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: '请输入至少 2 个字的菜品名称' });
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: '请输入大于 0 的单店核实价格' });
      return;
    }

    const newDish: AdminDish = {
      id: `${storeId}-custom-${Date.now()}`,
      storeId,
      category,
      name,
      photo:
        typeof body.photo === 'string' && body.photo.startsWith('/assets/')
          ? body.photo
          : '/assets/dishes/hsl-01.jpg',
      price: Math.round(price * 100) / 100,
      priceVerified: body.priceVerified !== false,
      available: true,
      tag: typeof body.tag === 'string' && body.tag.trim() ? body.tag.trim() : '门店新品',
      desc:
        typeof body.desc === 'string' && body.desc.trim()
          ? body.desc.trim()
          : '何世榴门店新品，现烹现上。',
      spicyLevel: body.spicyLevel || '盐帮鲜辣',
      fohScript:
        typeof body.fohScript === 'string' && body.fohScript.trim()
          ? body.fohScript.trim()
          : `「${name}是本店新上的时令风味，趁热品尝最地道。」`,
      bilingualName:
        typeof body.bilingualName === 'string' && body.bilingualName.trim()
          ? body.bilingualName.trim()
          : `${name} · House Special`,
      bilingualGuide:
        typeof body.bilingualGuide === 'string' && body.bilingualGuide.trim()
          ? body.bilingualGuide.trim()
          : 'Prepared fresh to order with seasonal Sichuan ingredients.',
      updatedAt: new Date().toISOString(),
    };

    persistDb({ ...db, dishes: [newDish, ...db.dishes] });
    res.status(201).json({ dish: newDish });
  });

  app.patch('/api/v1/dishes/batch-availability', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const ids = Array.isArray(body.ids) ? body.ids : [];
    if (ids.length === 0) {
      res.status(400).json({ error: '请先勾选至少一道菜品' });
      return;
    }
    if (typeof body.available !== 'boolean') {
      res.status(400).json({ error: '请指定有效的在售状态' });
      return;
    }
    try {
      const { dishes: nextDishes, updatedDishes, updatedCount } = batchUpdateDishAvailability(
        db.dishes,
        ids,
        body.available,
      );
      persistDb({ ...db, dishes: nextDishes });
      res.json({ dishes: updatedDishes, updatedCount });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '批量更新失败' });
    }
  });

  app.patch('/api/v1/dishes/:id', (req, res) => {
    const db = getDb();
    const dishId = req.params.id;
    const existing = db.dishes.find((d) => d.id === dishId);
    if (!existing) {
      res.status(404).json({ error: '菜品不存在' });
      return;
    }
    const body = req.body ?? {};
    let nextDishes = db.dishes;

    if (body.price !== undefined) {
      const parsed = Number(body.price);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        res.status(400).json({ error: '菜品价格必须为正数' });
        return;
      }
      nextDishes = updateDishPriceIsolated(
        nextDishes,
        dishId,
        parsed,
        body.priceVerified !== undefined ? Boolean(body.priceVerified) : existing.priceVerified,
      );
    }

    nextDishes = nextDishes.map((d) => {
      if (d.id !== dishId) return d;
      return {
        ...d,
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : d.name,
        category: VALID_CATEGORIES.has(body.category) ? body.category : d.category,
        available: typeof body.available === 'boolean' ? body.available : d.available,
        priceVerified:
          typeof body.priceVerified === 'boolean' ? body.priceVerified : d.priceVerified,
        desc: typeof body.desc === 'string' ? body.desc.trim() : d.desc,
        spicyLevel: body.spicyLevel || d.spicyLevel,
        fohScript: typeof body.fohScript === 'string' ? body.fohScript.trim() : d.fohScript,
        bilingualName:
          typeof body.bilingualName === 'string' ? body.bilingualName.trim() : d.bilingualName,
        bilingualGuide:
          typeof body.bilingualGuide === 'string' ? body.bilingualGuide.trim() : d.bilingualGuide,
        updatedAt: new Date().toISOString(),
      };
    });

    persistDb({ ...db, dishes: nextDishes });
    const updated = nextDishes.find((d) => d.id === dishId)!;
    res.json({ dish: updated });
  });

  app.delete('/api/v1/dishes/:id', (req, res) => {
    const db = getDb();
    const dishId = req.params.id;
    if (!db.dishes.some((d) => d.id === dishId)) {
      res.status(404).json({ error: '菜品不存在' });
      return;
    }
    persistDb({ ...db, dishes: db.dishes.filter((d) => d.id !== dishId) });
    res.json({ ok: true, id: dishId });
  });

  // Orders & KDS dispatch
  app.get('/api/v1/orders', (_req, res) => {
    res.json({ orders: getDb().orders });
  });

  app.post('/api/v1/orders', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const storeId = body.storeId as StoreId;
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) {
      res.status(400).json({ error: '请选择有效门店' });
      return;
    }
    const tableOrCode = typeof body.tableOrCode === 'string' ? body.tableOrCode.trim() : '';
    const guestName = typeof body.guestName === 'string' ? body.guestName.trim() : '';
    const items = Array.isArray(body.items) ? body.items : [];
    if (!tableOrCode) {
      res.status(400).json({ error: '请填写桌号或自提取餐码' });
      return;
    }
    if (!guestName) {
      res.status(400).json({ error: '请填写顾客称呼' });
      return;
    }
    if (items.length === 0) {
      res.status(400).json({ error: '请至少选择一道菜品' });
      return;
    }

    const originalTotal = items.reduce(
      (sum: number, it: { price: number; qty: number }) =>
        sum + Number(it.price || 0) * Math.max(1, Number(it.qty || 1)),
      0,
    );
    const savedAmount = Math.max(0, Number(body.savedAmount || 0));
    const total = Math.max(0, Math.round((originalTotal - savedAmount) * 100) / 100);
    const seq = String(82 + db.orders.length).padStart(3, '0');
    const newOrder: AdminOrder = {
      id: `HSL-261206-${seq}`,
      storeId,
      storeName: store.name,
      tableOrCode,
      diningType: body.diningType === '自提' ? '自提' : '堂食',
      guestName,
      createdAt: formatNowStamp(),
      status: '待接单',
      originalTotal: Math.round(originalTotal * 100) / 100,
      savedAmount,
      total,
      paidByBalance: Boolean(body.paidByBalance),
      earnedPoints: Math.round(total),
      note: typeof body.note === 'string' ? body.note.trim() : undefined,
      items: items.map((it: { dishId?: string; name: string; photo?: string; spec?: string; price: number; qty?: number }) => ({
        dishId: it.dishId,
        name: it.name,
        photo: it.photo || '/assets/dishes/hsl-01.jpg',
        spec: it.spec || '标准口味',
        price: Number(it.price || 0),
        qty: Math.max(1, Number(it.qty || 1)),
      })),
    };

    persistDb({ ...db, orders: [newOrder, ...db.orders] });
    res.status(201).json({ order: newOrder });
  });

  app.patch('/api/v1/orders/:id/status', (req, res) => {
    const db = getDb();
    const orderId = req.params.id;
    const nextStatus = req.body?.status as OrderStatus;
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) {
      res.status(404).json({ error: '订单不存在' });
      return;
    }
    if (!canTransitionOrderStatus(order.status, nextStatus)) {
      res.status(400).json({ error: `订单当前为「${order.status}」，无法直接切换为「${nextStatus}」` });
      return;
    }
    const stamp = formatNowStamp();
    const nextOrders = db.orders.map((o) => {
      if (o.id !== orderId) return o;
      const updated: AdminOrder = { ...o, status: nextStatus };
      if (nextStatus === '炒制中') {
        updated.acceptedAt = stamp;
      } else if (nextStatus === '待取餐') {
        updated.readyAt = stamp;
        if (!updated.prepMinutes) {
          const dishQty = o.items.reduce((s, it) => s + it.qty, 0);
          updated.prepMinutes = Math.max(8, 8 + dishQty * 2);
        }
      } else if (nextStatus === '已完成') {
        updated.completedAt = stamp;
      }
      return updated;
    });
    persistDb({ ...db, orders: nextOrders });
    res.json({ order: nextOrders.find((o) => o.id === orderId) });
  });

  // Members (Salt Pass)
  app.get('/api/v1/members', (_req, res) => {
    res.json({ members: getDb().members });
  });

  app.post('/api/v1/members', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const homeStoreId = body.homeStoreId as StoreId;
    if (name.length < 2) {
      res.status(400).json({ error: '请输入至少 2 个字的会员姓名' });
      return;
    }
    if (!/^1\d{10}$/.test(phone)) {
      res.status(400).json({ error: '请输入 11 位有效手机号' });
      return;
    }
    if (!VALID_STORES.has(homeStoreId)) {
      res.status(400).json({ error: '请选择开卡门店' });
      return;
    }
    if (db.members.some((m) => m.phone === phone)) {
      res.status(400).json({ error: '该手机号已注册盐引会员' });
      return;
    }
    const initialPrincipal = Math.max(0, Number(body.initialRecharge || 0));
    const bonus = initialPrincipal >= 1000 ? Math.round(initialPrincipal * 0.12) : initialPrincipal >= 500 ? Math.round(initialPrincipal * 0.08) : 0;
    const member: MemberRecord = {
      id: `mem-${Date.now()}`,
      name,
      phone,
      cardNo: `HSL-${String(880700 + db.members.length)}`,
      homeStoreId,
      tastePref: body.tastePref || '盐商鲜麻',
      birthday: typeof body.birthday === 'string' && body.birthday ? body.birthday : '1990-01-01',
      balance: initialPrincipal + bonus,
      principalBalance: initialPrincipal,
      bonusBalance: bonus,
      points: 100 + initialPrincipal,
      growth: 100 + initialPrincipal,
      activePlan: null,
      coupons: [],
      logs: [
        {
          id: `lg-${Date.now()}`,
          time: formatNowStamp(),
          title: initialPrincipal > 0 ? `门店建档并储值 ¥${initialPrincipal}` : '门店建档入会赠礼',
          delta: initialPrincipal > 0 ? `+¥${initialPrincipal + bonus}` : '+100 盐晶',
          category: initialPrincipal > 0 ? 'balance' : 'points',
        },
      ],
      createdAt: formatNowStamp().slice(0, 10),
    };
    persistDb({ ...db, members: [member, ...db.members] });
    res.status(201).json({ member });
  });

  app.post('/api/v1/members/:id/recharge', (req, res) => {
    const db = getDb();
    const member = db.members.find((m) => m.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const principal = Number(req.body?.principal);
    const bonus = Math.max(0, Number(req.body?.bonus || 0));
    if (!Number.isFinite(principal) || principal <= 0) {
      res.status(400).json({ error: '储值本金必须大于 0' });
      return;
    }
    const updated: MemberRecord = {
      ...member,
      principalBalance: Math.round((member.principalBalance + principal) * 100) / 100,
      bonusBalance: Math.round((member.bonusBalance + bonus) * 100) / 100,
      balance: Math.round((member.balance + principal + bonus) * 100) / 100,
      growth: member.growth + Math.round(principal),
      logs: [
        {
          id: `lg-${Date.now()}`,
          time: formatNowStamp(),
          title: bonus > 0 ? `后台储值 ¥${principal}（加赠 ¥${bonus}）` : `后台储值 ¥${principal}`,
          delta: `+¥${(principal + bonus).toFixed(2)}`,
          category: 'balance',
        },
        ...member.logs,
      ],
    };
    persistDb({
      ...db,
      members: db.members.map((m) => (m.id === member.id ? updated : m)),
    });
    res.json({ member: updated });
  });

  app.post('/api/v1/members/:id/points', (req, res) => {
    const db = getDb();
    const member = db.members.find((m) => m.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const delta = Math.round(Number(req.body?.delta));
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : '后台盐晶积分调整';
    if (!Number.isFinite(delta) || delta === 0) {
      res.status(400).json({ error: '积分变更值不能为 0' });
      return;
    }
    if (member.points + delta < 0) {
      res.status(400).json({ error: '扣减后盐晶积分不能为负' });
      return;
    }
    const updated: MemberRecord = {
      ...member,
      points: member.points + delta,
      growth: delta > 0 ? member.growth + delta : member.growth,
      logs: [
        {
          id: `lg-${Date.now()}`,
          time: formatNowStamp(),
          title: reason,
          delta: `${delta > 0 ? '+' : ''}${delta} 盐晶`,
          category: 'points',
        },
        ...member.logs,
      ],
    };
    persistDb({
      ...db,
      members: db.members.map((m) => (m.id === member.id ? updated : m)),
    });
    res.json({ member: updated });
  });

  app.post('/api/v1/members/:id/coupons', (req, res) => {
    const db = getDb();
    const member = db.members.find((m) => m.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const amount = Math.max(0, Number(req.body?.amount || 0));
    const minSpend = Math.max(0, Number(req.body?.minSpend || 0));
    const type = req.body?.type === 'dish' ? 'dish' : 'cash';
    if (title.length < 2) {
      res.status(400).json({ error: '请输入礼券名称' });
      return;
    }
    if (type === 'cash' && amount <= 0) {
      res.status(400).json({ error: '代金券面额必须大于 0' });
      return;
    }
    const coupon: MemberCoupon = {
      id: `cp-${Date.now()}`,
      amount,
      amountLabel: type === 'dish' ? '赠菜' : `¥${amount}`,
      minSpend,
      type,
      title,
      scope: typeof req.body?.scope === 'string' && req.body.scope.trim() ? req.body.scope.trim() : '五店堂食通用',
      expire: typeof req.body?.expire === 'string' && req.body.expire ? req.body.expire : '2027-03-31',
      used: false,
    };
    const updated: MemberRecord = {
      ...member,
      coupons: [coupon, ...member.coupons],
      logs: [
        {
          id: `lg-${Date.now()}`,
          time: formatNowStamp(),
          title: `定向发放礼券：${title}`,
          delta: coupon.amountLabel,
          category: 'coupon',
        },
        ...member.logs,
      ],
    };
    persistDb({
      ...db,
      members: db.members.map((m) => (m.id === member.id ? updated : m)),
    });
    res.json({ member: updated });
  });

  app.post('/api/v1/members/:id/plan', (req, res) => {
    const db = getDb();
    const member = db.members.find((m) => m.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const planId = req.body?.planId as SaltPlanId;
    const planMeta = SALT_PLAN_META[planId];
    if (!planMeta) {
      res.status(400).json({ error: '请选择有效盐引卡方案' });
      return;
    }
    const expireDate = new Date(Date.now() + planMeta.days * 86400_000).toISOString().slice(0, 10);
    const updated: MemberRecord = {
      ...member,
      activePlan: {
        id: planId,
        name: planMeta.name,
        discount: planMeta.discount,
        expireAt: expireDate,
      },
      logs: [
        {
          id: `lg-${Date.now()}`,
          time: formatNowStamp(),
          title: `后台开通 / 续期${planMeta.name}`,
          delta: `${Math.round(planMeta.discount * 100)}折至 ${expireDate}`,
          category: 'plan',
        },
        ...member.logs,
      ],
    };
    persistDb({
      ...db,
      members: db.members.map((m) => (m.id === member.id ? updated : m)),
    });
    res.json({ member: updated });
  });

  // Spoken-to-Signage (Invisible AI per design.md)
  app.post('/api/v1/signage/from-speech', (req, res) => {
    const db = getDb();
    const storeId = req.body?.storeId as StoreId;
    const tone = (req.body?.tone as SignageTone) || '今日灶头推荐';
    const spokenInput = typeof req.body?.spokenInput === 'string' ? req.body.spokenInput : '';
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) {
      res.status(400).json({ error: '请选择目标门店' });
      return;
    }
    try {
      const storeDishes = db.dishes.filter((d) => d.storeId === storeId);
      const draft = generateSignageFromSpeech(spokenInput, tone, store, storeDishes);
      const board: SignageBoard = {
        id: `sig-${Date.now()}`,
        storeId,
        storeName: store.name,
        tone,
        spokenInput: spokenInput.trim(),
        ...draft,
        activeOnScreen: true,
        createdAt: formatNowStamp(),
      };
      persistDb({ ...db, signageBoards: [board, ...db.signageBoards] });
      res.status(201).json({ board });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '生成水牌失败' });
    }
  });

  app.patch('/api/v1/signage/:id', (req, res) => {
    const db = getDb();
    const existing = db.signageBoards.find((b) => b.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: '水牌记录不存在' });
      return;
    }
    const body = req.body ?? {};
    const updated: SignageBoard = {
      ...existing,
      headline: typeof body.headline === 'string' && body.headline.trim() ? body.headline.trim() : existing.headline,
      subhead: typeof body.subhead === 'string' ? body.subhead.trim() : existing.subhead,
      lifeNote: typeof body.lifeNote === 'string' ? body.lifeNote.trim() : existing.lifeNote,
      fohScript: typeof body.fohScript === 'string' ? body.fohScript.trim() : existing.fohScript,
      activeOnScreen:
        typeof body.activeOnScreen === 'boolean' ? body.activeOnScreen : existing.activeOnScreen,
    };
    persistDb({
      ...db,
      signageBoards: db.signageBoards.map((b) => (b.id === existing.id ? updated : b)),
    });
    res.json({ board: updated });
  });

  // FOH/BOH 4-stage Collaboration Board
  app.post('/api/v1/collab/tasks', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const storeId = body.storeId as StoreId;
    const dishName = typeof body.dishName === 'string' ? body.dishName.trim() : '';
    const owner = typeof body.owner === 'string' ? body.owner.trim() : '';
    const visualBrief = typeof body.visualBrief === 'string' ? body.visualBrief.trim() : '';
    if (!VALID_STORES.has(storeId)) {
      res.status(400).json({ error: '请选择门店' });
      return;
    }
    if (dishName.length < 2) {
      res.status(400).json({ error: '请输入菜品或协同主题名称' });
      return;
    }
    if (!owner) {
      res.status(400).json({ error: '请填写负责人' });
      return;
    }
    const task: CollabTask = {
      id: `col-${Date.now()}`,
      storeId,
      dishName,
      photo:
        typeof body.photo === 'string' && body.photo.startsWith('/assets/')
          ? body.photo
          : '/assets/dishes/hsl-08.jpg',
      stage: 'design',
      owner,
      targetDate: typeof body.targetDate === 'string' && body.targetDate ? body.targetDate : '2026-12-15',
      visualBrief: visualBrief || '自然光实拍，保留食材本色，照片下方配素净菜名与价目。',
      bohNotes: typeof body.bohNotes === 'string' ? body.bohNotes.trim() : '待厨师长试菜确认火候与出菜时长。',
      fohScript: typeof body.fohScript === 'string' ? body.fohScript.trim() : '待前厅试吃后补充 3 秒说菜词。',
      storyboardHook:
        typeof body.storyboardHook === 'string' && body.storyboardHook.trim()
          ? body.storyboardHook.trim()
          : '0–3秒：起锅装盘特写，突出锅气与色泽。',
      updatedAt: formatNowStamp(),
    };
    persistDb({ ...db, collabTasks: [task, ...db.collabTasks] });
    res.status(201).json({ task });
  });

  app.patch('/api/v1/collab/tasks/:id', (req, res) => {
    const db = getDb();
    const existing = db.collabTasks.find((t) => t.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: '协同任务不存在' });
      return;
    }
    const body = req.body ?? {};
    const validStages = new Set<CollabStage>(['design', 'kitchen_trial', 'foh_tasting', 'published']);
    const updated: CollabTask = {
      ...existing,
      stage: validStages.has(body.stage) ? body.stage : existing.stage,
      bohNotes: typeof body.bohNotes === 'string' ? body.bohNotes.trim() : existing.bohNotes,
      fohScript: typeof body.fohScript === 'string' ? body.fohScript.trim() : existing.fohScript,
      visualBrief: typeof body.visualBrief === 'string' ? body.visualBrief.trim() : existing.visualBrief,
      updatedAt: formatNowStamp(),
    };
    persistDb({
      ...db,
      collabTasks: db.collabTasks.map((t) => (t.id === existing.id ? updated : t)),
    });
    res.json({ task: updated });
  });

  // Brand VI Theme Engine
  app.get('/api/v1/theme-spec', (_req, res) => {
    res.json({ themeSpec: getDb().themeSpec });
  });

  app.put('/api/v1/theme-spec', (req, res) => {
    const db = getDb();
    const seedColor = typeof req.body?.seedColor === 'string' ? req.body.seedColor : '';
    const seedColorName =
      typeof req.body?.seedColorName === 'string' && req.body.seedColorName.trim()
        ? req.body.seedColorName.trim()
        : '自定义品牌色';
    try {
      const themeSpec = deriveThemeSpec(seedColor, seedColorName);
      persistDb({ ...db, themeSpec });
      res.json({ themeSpec });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '色值格式无效' });
    }
  });

  // Export compatible bundle for Yanhu video workbench & customer app sync
  app.get('/api/v1/export/yanhu', (_req, res) => {
    res.json(buildYanhuExportPayload(getDb()));
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`何世榴运营与品牌协同后台已启动：http://localhost:${PORT}`);
  });
}

startServer();
