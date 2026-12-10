import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  applyStaffDispatchToStore,
  batchUpdateDishAvailability,
  batchUrgeCookingOrders,
  buildRestockOrderRecord,
  canTransitionOrderStatus,
  computeAiStockingPlan,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  deriveThemeSpec,
  estimateOrderCriticalPathMinutes,
  generateSignageFromSpeech,
  restoreDishAvailabilityBatch,
} from './src/lib/adminLogic.ts';
import {
  addYuanExact,
  BoundedIdempotencyStore,
  fromCents,
  normalizeIdempotencyKey,
  sumOrderItemsExact,
  toCents,
} from './src/lib/money.ts';
import {
  allocateNextOrderId,
  findByIdIndex,
  flushDbSync,
  formatNowStamp,
  getBootstrapEtag,
  getBootstrapInlineScript,
  getDb,
  getDbEtagState,
  getDbRevision,
  getOverviewViewEtag,
  getReadEndpointEtag,
  getSerializedBootstrapAsync,
  getSerializedOverviewViewAsync,
  getSerializedReadEndpointAsync,
  getSsrShellHtml,
  negotiateAcceptEncoding,
  persistDb,
  replaceByIdAt,
  resetDb,
  resetOrderSeqCounter,
  subscribeDbChanges,
  type PrecompressedEncoding,
  type ReadEndpointKind,
} from './src/server/storeDb.ts';
import { ensureCustomerAssetsHydrated } from './src/server/hydrateAssets.ts';

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);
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
  SseSnapshotEvent,
  StoreId,
} from './src/types/admin.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// All-day bounded collection limits to prevent unbounded memory/disk growth over 24/7 operation
const MAX_ORDERS_RETAINED = 2000;
const MAX_SIGNAGE_BOARDS = 80;
const MAX_MEMBER_LOGS = 100;
const MAX_STAFF_DISPATCHES = 50;
const MAX_RESTOCK_ORDERS = 30;
const MAX_SSE_CLIENTS = 200;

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

const VALID_COLLAB_STAGES = new Set<CollabStage>([
  'design',
  'kitchen_trial',
  'foh_tasting',
  'published',
]);

const SALT_PLAN_META: Record<SaltPlanId, { name: string; discount: number; days: number }> = {
  year: { name: '盐引年卡', discount: 0.88, days: 365 },
  quarter: { name: '盐引季卡', discount: 0.92, days: 90 },
  month: { name: '盐引月卡', discount: 0.95, days: 30 },
};

let idCounter = 0;
function nextMonotonicId(prefix: string): string {
  idCounter = (idCounter + 1) % 100000;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function nextOrderCode(
  existingOrders: readonly AdminOrder[],
  yesterdayOrders: readonly AdminOrder[] = [],
): string {
  return allocateNextOrderId(existingOrders, yesterdayOrders);
}

function clampText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.html', '.txt']);

interface PreloadedPublicAsset {
  contentType: string;
  raw: Buffer;
  rawEtag: string;
  webp: Buffer | null;
  webpEtag: string | null;
}

interface PreloadedDistAsset {
  contentType: string;
  cacheControl: string;
  etag: string;
  raw: Buffer;
  gzip: Buffer | null;
  br: Buffer | null;
}

function safeResolveUnderDir(baseDir: string, relPosix: string): string | null {
  if (!relPosix || relPosix.includes('\0') || relPosix.includes('\\') || relPosix.includes('..')) {
    return null;
  }
  const normalized = path.posix.normalize(`/${relPosix}`).slice(1);
  if (!normalized || normalized.startsWith('..') || normalized.includes('..')) {
    return null;
  }
  const fullPath = path.resolve(baseDir, normalized);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    return null;
  }
  return fullPath;
}

const MAX_NEGATIVE_STATIC_CACHE = 512;

function createPublicAssetLoader(rootDir: string) {
  const cache = new Map<string, PreloadedPublicAsset>();
  const negativeCache = new Set<string>();
  const publicAssetsDir = path.resolve(rootDir, 'public', 'assets');
  const publicWebpDir = path.resolve(rootDir, 'public', 'assets-webp');

  return function getOrLoadPublicAsset(pathname: string): PreloadedPublicAsset | null {
    const cached = cache.get(pathname);
    if (cached) return cached;
    if (negativeCache.has(pathname)) return null;
    if (!pathname.startsWith('/assets/')) return null;

    const relPosix = pathname.slice('/assets/'.length);
    const fullPath = safeResolveUnderDir(publicAssetsDir, relPosix);
    if (!fullPath) return null;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
      if (!stat.isFile()) {
        if (negativeCache.size < MAX_NEGATIVE_STATIC_CACHE) negativeCache.add(pathname);
        return null;
      }
    } catch {
      if (negativeCache.size < MAX_NEGATIVE_STATIC_CACHE) negativeCache.add(pathname);
      return null;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const raw = fs.readFileSync(fullPath);
    const rawEtag = `W/"pa-${raw.byteLength}-${Math.round(stat.mtimeMs)}"`;

    let webp: Buffer | null = null;
    let webpEtag: string | null = null;
    if (ext === '.jpg' || ext === '.jpeg' || ext === '.png') {
      const relNoExt = relPosix.slice(0, relPosix.length - ext.length);
      const webpPath = safeResolveUnderDir(publicWebpDir, `${relNoExt}.webp`);
      if (webpPath && fs.existsSync(webpPath)) {
        try {
          webp = fs.readFileSync(webpPath);
          webpEtag = `W/"pw-${webp.byteLength}-${Math.round(stat.mtimeMs)}"`;
        } catch {
          webp = null;
          webpEtag = null;
        }
      }
    }

    const entry: PreloadedPublicAsset = {
      contentType,
      raw,
      rawEtag,
      webp,
      webpEtag,
    };
    cache.set(pathname, entry);
    return entry;
  };
}

function createDistStaticLoader(distDir: string) {
  const cache = new Map<string, PreloadedDistAsset>();
  const negativeCache = new Set<string>();
  const resolvedDistDir = path.resolve(distDir);

  function buildDistAssetSync(relPosix: string, fullPath: string): PreloadedDistAsset {
    const ext = path.extname(fullPath).toLowerCase();
    const raw = fs.readFileSync(fullPath);
    const isImmutable = relPosix.startsWith('assets/');
    const compressible = COMPRESSIBLE_EXTS.has(ext) && raw.byteLength >= 512;

    let gzip: Buffer | null = null;
    let br: Buffer | null = null;
    if (compressible) {
      const brSidecar = `${fullPath}.br`;
      const gzSidecar = `${fullPath}.gz`;
      br = fs.existsSync(brSidecar)
        ? fs.readFileSync(brSidecar)
        : zlib.brotliCompressSync(raw, {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 },
          });
      gzip = fs.existsSync(gzSidecar) ? fs.readFileSync(gzSidecar) : zlib.gzipSync(raw, { level: 6 });
    }

    return {
      contentType: MIME_BY_EXT[ext] ?? 'application/octet-stream',
      cacheControl: isImmutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      etag: `W/"da-${raw.byteLength}"`,
      raw,
      gzip,
      br,
    };
  }

  function getOrLoadDistAsset(pathname: string): PreloadedDistAsset | null {
    const cached = cache.get(pathname);
    if (cached) return cached;
    if (negativeCache.has(pathname)) return null;

    const relPosix = pathname.startsWith('/') ? pathname.slice(1) : pathname;
    if (
      !relPosix ||
      relPosix === 'index.html' ||
      relPosix === 'assets-webp' ||
      relPosix.startsWith('assets-webp/') ||
      relPosix.endsWith('.br') ||
      relPosix.endsWith('.gz')
    ) {
      return null;
    }

    const fullPath = safeResolveUnderDir(resolvedDistDir, relPosix);
    if (!fullPath) return null;

    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) {
        if (negativeCache.size < MAX_NEGATIVE_STATIC_CACHE) negativeCache.add(pathname);
        return null;
      }
    } catch {
      if (negativeCache.size < MAX_NEGATIVE_STATIC_CACHE) negativeCache.add(pathname);
      return null;
    }

    const entry = buildDistAssetSync(relPosix, fullPath);
    cache.set(pathname, entry);
    return entry;
  }

  async function prewarmBundlesAsync(): Promise<void> {
    const assetsDir = path.join(resolvedDistDir, 'assets');
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(assetsDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.endsWith('.br') || entry.name.endsWith('.gz')) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!COMPRESSIBLE_EXTS.has(ext) && ext !== '.woff2') continue;
      const routeKey = `/assets/${entry.name}`;
      if (cache.has(routeKey)) continue;
      const fullPath = path.join(assetsDir, entry.name);
      try {
        const raw = await fs.promises.readFile(fullPath);
        const compressible = COMPRESSIBLE_EXTS.has(ext) && raw.byteLength >= 512;
        let br: Buffer | null = null;
        let gzip: Buffer | null = null;
        if (compressible) {
          br = await fs.promises
            .readFile(`${fullPath}.br`)
            .catch(() =>
              brotliCompressAsync(raw, {
                params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 },
              }),
            );
          gzip = await fs.promises
            .readFile(`${fullPath}.gz`)
            .catch(() => gzipAsync(raw, { level: 6 }));
        }
        cache.set(routeKey, {
          contentType: MIME_BY_EXT[ext] ?? 'application/octet-stream',
          cacheControl: 'public, max-age=31536000, immutable',
          etag: `W/"da-${raw.byteLength}"`,
          raw,
          gzip,
          br,
        });
      } catch {
        // Ignore transient read failure during background prewarm
      }
    }
  }

  return { getOrLoadDistAsset, prewarmBundlesAsync };
}

function matchesIfNoneMatch(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (raw === etag) return true;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed === '*' || trimmed === etag) return true;
  const normalizeWeak = (tag: string) => (tag.startsWith('W/') ? tag.slice(2) : tag);
  const targetNorm = normalizeWeak(etag);
  if (!trimmed.includes(',')) {
    return normalizeWeak(trimmed) === targetNorm;
  }
  const parts = trimmed.split(',');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    if (part === '*' || part === etag || normalizeWeak(part) === targetNorm) {
      return true;
    }
  }
  return false;
}

function sendNotModified304(
  res: http.ServerResponse,
  etag: string,
  cacheControl: string,
  vary?: string,
): void {
  const headers304: Record<string, string> = {
    ETag: etag,
    'Cache-Control': cacheControl,
  };
  if (vary) headers304.Vary = vary;
  res.writeHead(304, headers304);
  res.end();
}

function sendRawFastResponse(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  opts: {
    contentType: string;
    body: Buffer;
    encoding: PrecompressedEncoding;
    etag: string;
    cacheControl: string;
    vary?: string;
    isHead: boolean;
  },
): void {
  if (matchesIfNoneMatch(req.headers['if-none-match'], opts.etag)) {
    sendNotModified304(res, opts.etag, opts.cacheControl, opts.vary);
    return;
  }

  const headers: Record<string, string | number> = {
    'Content-Type': opts.contentType,
    'Cache-Control': opts.cacheControl,
    ETag: opts.etag,
    'Content-Length': opts.body.byteLength,
  };
  if (opts.vary) headers.Vary = opts.vary;
  if (opts.encoding !== 'identity') {
    headers['Content-Encoding'] = opts.encoding;
  }
  res.writeHead(200, headers);
  res.end(opts.isHead ? undefined : opts.body);
}

/**
 * Keeps active/pending kitchen orders intact while bounding total retained orders across long shifts.
 */
function capOrdersList(orders: AdminOrder[]): AdminOrder[] {
  if (orders.length <= MAX_ORDERS_RETAINED) return orders;
  const active: AdminOrder[] = [];
  const terminal: AdminOrder[] = [];
  for (const o of orders) {
    if (o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐') {
      active.push(o);
    } else {
      terminal.push(o);
    }
  }
  const allowedTerminal = Math.max(0, MAX_ORDERS_RETAINED - active.length);
  return [...active, ...terminal.slice(0, allowedTerminal)];
}

async function startServer() {
  ensureCustomerAssetsHydrated(__dirname);
  const getOrLoadPublicAsset = createPublicAssetLoader(__dirname);
  const distDir = process.env.HSL_DIST_DIR
    ? path.resolve(process.env.HSL_DIST_DIR)
    : path.resolve(__dirname, 'dist');
  const distStaticLoader = IS_PROD ? createDistStaticLoader(distDir) : null;

  const idempotencyStore = new BoundedIdempotencyStore(2000, 10 * 60_000);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Bounded LRU Idempotency-Key / requestId replay guard + optional If-Match optimistic concurrency (409)
  app.use('/api/v1/', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const ifMatch = req.headers['if-match'];
    if (typeof ifMatch === 'string' && ifMatch.trim()) {
      const m = ifMatch.match(/rev-(\d+)/);
      if (m) {
        const expectedRev = Number(m[1]);
        const currentRev = getDbRevision();
        if (Number.isFinite(expectedRev) && expectedRev !== currentRev) {
          res.status(409).json({
            error: '数据已被其他终端更新，请刷新后重试',
            currentRevision: currentRev,
          });
          return;
        }
      }
    }

    if (req.method === 'POST') {
      const rawKey = req.headers['idempotency-key'] ?? req.body?.requestId;
      const key = normalizeIdempotencyKey(rawKey);
      if (key) {
        const scopedKey = `${req.path}:${key}`;
        const cached = idempotencyStore.get(scopedKey);
        if (cached) {
          res.setHeader('X-Idempotent-Replay', 'true');
          res.status(cached.status).json(cached.body);
          return;
        }
        const origJson = res.json.bind(res);
        res.json = ((body: unknown) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            idempotencyStore.set(scopedKey, res.statusCode, body);
          }
          return origJson(body);
        }) as typeof res.json;
      }
    }

    next();
  });

  // Shared SSE connection pool with a SINGLE server-wide heartbeat timer (eliminates N per-client timers)
  const activeSseClients = new Set<Response>();
  const globalSseHeartbeat = setInterval(() => {
    for (const client of activeSseClients) {
      if (client.writableEnded || client.destroyed) {
        activeSseClients.delete(client);
        continue;
      }
      try {
        client.write(': ping\n\n');
      } catch {
        activeSseClients.delete(client);
      }
    }
  }, 25000);
  if (typeof globalSseHeartbeat.unref === 'function') {
    globalSseHeartbeat.unref();
  }

  // Delta-push SSE stream (eliminates N x full-DB refetch thundering herd + 1-shot frame serialization)
  app.get('/api/v1/events', (req, res) => {
    if (activeSseClients.size >= MAX_SSE_CLIENTS) {
      const oldest = activeSseClients.values().next().value;
      if (oldest) {
        activeSseClients.delete(oldest);
        try {
          oldest.end();
        } catch {
          // Ignore already closed socket
        }
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 3000\n\n');

    activeSseClients.add(res);

    const writeInitialEvent = (meta: SseSnapshotEvent) => {
      if (res.writableEnded || res.destroyed) {
        activeSseClients.delete(res);
        return;
      }
      try {
        res.write(`event: snapshot\ndata: ${JSON.stringify(meta)}\n\n`);
      } catch {
        activeSseClients.delete(res);
      }
    };

    const writeBroadcastFrame = (_meta: SseSnapshotEvent, preformattedFrame: string) => {
      if (res.writableEnded || res.destroyed) {
        activeSseClients.delete(res);
        return;
      }
      try {
        res.write(preformattedFrame);
      } catch {
        activeSseClients.delete(res);
      }
    };

    const currentRev = getDbRevision();
    writeInitialEvent({
      revision: currentRev,
      prevRevision: currentRev,
      serverNow: new Date().toISOString(),
    });

    const unsubscribe = subscribeDbChanges(writeBroadcastFrame);
    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      activeSseClients.delete(res);
      unsubscribe();
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // Ignore socket close error
        }
      }
    };

    req.on('close', cleanup);
    res.on('error', cleanup);
  });

  app.post('/api/v1/reset', (_req, res) => {
    resetOrderSeqCounter();
    res.json(resetDb());
  });

  // Stores mutations (reads served via native HTTP fast-path)

  app.patch('/api/v1/stores/:id', (req, res) => {
    const db = getDb();
    const storeId = req.params.id as StoreId;
    const idx = findByIdIndex(db.stores, storeId);
    if (idx === -1) {
      res.status(404).json({ error: '门店不存在' });
      return;
    }
    const current = db.stores[idx];
    const body = req.body ?? {};
    const hours = clampText(body.hours, 80);
    const welcome = clampText(body.welcome, 160);
    const tagline = clampText(body.tagline, 120);
    const updated = {
      ...current,
      hours: hours || current.hours,
      welcome: welcome || current.welcome,
      tagline: tagline || current.tagline,
      perCapita:
        typeof body.perCapita === 'number' && Number.isFinite(body.perCapita) && body.perCapita > 0 && body.perCapita <= 5000
          ? Math.round(body.perCapita)
          : current.perCapita,
      privateRooms:
        typeof body.privateRooms === 'number' && Number.isFinite(body.privateRooms) && body.privateRooms >= 0 && body.privateRooms <= 200
          ? Math.round(body.privateRooms)
          : current.privateRooms,
      dineInOpen: typeof body.dineInOpen === 'boolean' ? body.dineInOpen : current.dineInOpen,
      pickupOpen: typeof body.pickupOpen === 'boolean' ? body.pickupOpen : current.pickupOpen,
    };
    const nextStores = replaceByIdAt(db.stores, idx, updated);
    persistDb({ ...db, stores: nextStores }, { storeUpsert: updated });
    res.json({ store: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/stores/:id/dispatch-staff', (req, res) => {
    const db = getDb();
    const storeId = req.params.id as StoreId;
    const body = req.body ?? {};
    try {
      const result = applyStaffDispatchToStore(db.stores, storeId, {
        addedStaff: body.addedStaff !== undefined ? Number(body.addedStaff) : 2,
        capacityBoost: body.capacityBoost !== undefined ? Number(body.capacityBoost) : 4,
        note: clampText(body.note, 200) || undefined,
        dispatchedAt: formatNowStamp(),
      });
      const nextDispatches = [result.dispatchRecord, ...(db.staffDispatches ?? [])].slice(
        0,
        MAX_STAFF_DISPATCHES,
      );
      persistDb(
        {
          ...db,
          stores: result.stores,
          staffDispatches: nextDispatches,
        },
        {
          storeUpsert: result.updatedStore,
          staffDispatches: nextDispatches,
        },
      );
      res.status(201).json({
        store: result.updatedStore,
        dispatchRecord: result.dispatchRecord,
        staffDispatches: nextDispatches,
        revision: getDbRevision(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '人手调配失败';
      res.status(msg === '门店不存在' ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/v1/restock-orders', (req, res) => {
    const db = getDb();
    const rawScope = typeof req.body?.storeFilter === 'string' ? req.body.storeFilter : 'all';
    const scope: StoreId | 'all' =
      rawScope === 'all' || VALID_STORES.has(rawScope as StoreId)
        ? (rawScope as StoreId | 'all')
        : 'all';

    const plan = computeAiStockingPlan(
      db.stores,
      db.dishes,
      db.orders,
      db.yesterdayOrders ?? [],
      scope,
    );
    if (plan.storePlans.length === 0 || plan.totalRestockPortions <= 0) {
      res.status(400).json({ error: '当前门店范围暂无可生成的招牌菜补货明细' });
      return;
    }

    const createdAt = formatNowStamp();
    idCounter = (idCounter + 1) % 100000;
    const id = `BH-${Date.now().toString().slice(-6)}-${String(idCounter % 100).padStart(2, '0')}`;
    const restockOrder = buildRestockOrderRecord(plan, createdAt, id);
    const nextRestockOrders = [restockOrder, ...(db.restockOrders ?? [])].slice(
      0,
      MAX_RESTOCK_ORDERS,
    );
    persistDb(
      {
        ...db,
        restockOrders: nextRestockOrders,
      },
      { restockOrders: nextRestockOrders },
    );
    res.status(201).json({
      restockOrder,
      restockOrders: nextRestockOrders,
      revision: getDbRevision(),
    });
  });

  // Dishes (strict single-store price isolation; reads served via native HTTP fast-path)

  app.post('/api/v1/dishes', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const storeId = body.storeId as StoreId;
    const category = body.category as DishCategory;
    const name = clampText(body.name, 60);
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
    if (!Number.isFinite(price) || price <= 0 || price > 99999) {
      res.status(400).json({ error: '请输入大于 0 的单店核实价格' });
      return;
    }

    const photo =
      typeof body.photo === 'string' && body.photo.startsWith('/assets/') && !body.photo.includes('..')
        ? body.photo.slice(0, 160)
        : '/assets/dishes/hsl-01.jpg';

    const newDish: AdminDish = {
      id: nextMonotonicId(`${storeId}-custom`),
      storeId,
      category,
      name,
      photo,
      price: Math.round(price * 100) / 100,
      priceVerified: body.priceVerified !== false,
      available: true,
      tag: clampText(body.tag, 30) || '门店新品',
      desc: clampText(body.desc, 200) || '何世榴门店新品，现烹现上。',
      spicyLevel: body.spicyLevel || '盐帮鲜辣',
      fohScript:
        clampText(body.fohScript, 200) || `「${name}是本店新上的时令风味，趁热品尝最地道。」`,
      bilingualName: clampText(body.bilingualName, 120) || `${name} · House Special`,
      bilingualGuide:
        clampText(body.bilingualGuide, 240) ||
        'Prepared fresh to order with seasonal Sichuan ingredients.',
      updatedAt: new Date().toISOString(),
    };

    persistDb({ ...db, dishes: [newDish, ...db.dishes] }, { dishUpsert: newDish });
    res.status(201).json({ dish: newDish, revision: getDbRevision() });
  });

  app.patch('/api/v1/dishes/batch-availability', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const restoreStates = Array.isArray(body.restoreStates) ? body.restoreStates : null;

    if (restoreStates && restoreStates.length > 0) {
      try {
        const result = restoreDishAvailabilityBatch(db.dishes, restoreStates);
        persistDb(
          { ...db, dishes: result.dishes },
          result.updatedDishes.length > 0 ? { dishesUpsert: result.updatedDishes } : undefined,
        );
        res.json({
          dishes: result.updatedDishes,
          updatedCount: result.updatedCount,
          skippedCount: result.skippedCount,
          previousStates: result.previousStates,
          revision: getDbRevision(),
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : '撤销失败' });
      }
      return;
    }

    const ids = Array.isArray(body.ids) ? body.ids : [];
    const storeScope: StoreId | 'all' =
      typeof body.storeScope === 'string' && VALID_STORES.has(body.storeScope as StoreId)
        ? (body.storeScope as StoreId)
        : 'all';
    if (ids.length === 0) {
      res.status(400).json({ error: '请先勾选至少一道菜品' });
      return;
    }
    if (typeof body.available !== 'boolean') {
      res.status(400).json({ error: '请指定有效的在售状态' });
      return;
    }
    try {
      const result = batchUpdateDishAvailability(
        db.dishes,
        ids,
        body.available,
        storeScope,
      );
      persistDb(
        { ...db, dishes: result.dishes },
        result.updatedDishes.length > 0 ? { dishesUpsert: result.updatedDishes } : undefined,
      );
      res.json({
        dishes: result.updatedDishes,
        updatedCount: result.updatedCount,
        skippedCount: result.skippedCount,
        previousStates: result.previousStates,
        revision: getDbRevision(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '批量更新失败' });
    }
  });

  app.patch('/api/v1/dishes/:id', (req, res) => {
    const db = getDb();
    const dishId = req.params.id;
    const dishIdx = findByIdIndex(db.dishes, dishId);
    if (dishIdx === -1) {
      res.status(404).json({ error: '菜品不存在' });
      return;
    }
    const existing = db.dishes[dishIdx];
    const body = req.body ?? {};
    let nextPrice = existing.price;
    let nextPriceVerified =
      typeof body.priceVerified === 'boolean' ? body.priceVerified : existing.priceVerified;

    if (body.price !== undefined) {
      const parsed = Number(body.price);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 99999) {
        res.status(400).json({ error: '菜品价格必须为正数' });
        return;
      }
      nextPrice = Math.round(parsed * 100) / 100;
      if (body.priceVerified === undefined) {
        nextPriceVerified = existing.priceVerified;
      }
    }

    const nextName = clampText(body.name, 60);
    const updated: AdminDish = {
      ...existing,
      price: nextPrice,
      priceVerified: nextPriceVerified,
      name: nextName || existing.name,
      category: VALID_CATEGORIES.has(body.category) ? body.category : existing.category,
      available: typeof body.available === 'boolean' ? body.available : existing.available,
      desc: typeof body.desc === 'string' ? clampText(body.desc, 200) : existing.desc,
      spicyLevel: body.spicyLevel || existing.spicyLevel,
      fohScript:
        typeof body.fohScript === 'string' ? clampText(body.fohScript, 200) : existing.fohScript,
      bilingualName:
        typeof body.bilingualName === 'string'
          ? clampText(body.bilingualName, 120)
          : existing.bilingualName,
      bilingualGuide:
        typeof body.bilingualGuide === 'string'
          ? clampText(body.bilingualGuide, 240)
          : existing.bilingualGuide,
      updatedAt: new Date().toISOString(),
    };

    const nextDishes = replaceByIdAt(db.dishes, dishIdx, updated);
    persistDb({ ...db, dishes: nextDishes }, { dishUpsert: updated });
    res.json({ dish: updated, revision: getDbRevision() });
  });

  app.delete('/api/v1/dishes/:id', (req, res) => {
    const db = getDb();
    const dishId = req.params.id;
    const dishIdx = findByIdIndex(db.dishes, dishId);
    if (dishIdx === -1) {
      res.status(404).json({ error: '菜品不存在' });
      return;
    }
    const nextDishes = db.dishes.slice();
    nextDishes.splice(dishIdx, 1);
    persistDb({ ...db, dishes: nextDishes }, { dishDeleteId: dishId });
    res.json({ ok: true, id: dishId, revision: getDbRevision() });
  });

  // Orders & KDS dispatch (reads served via native HTTP fast-path)

  app.post('/api/v1/orders', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const storeId = body.storeId as StoreId;
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) {
      res.status(400).json({ error: '请选择有效门店' });
      return;
    }
    const tableOrCode = clampText(body.tableOrCode, 40);
    const guestName = clampText(body.guestName, 40);
    const items = Array.isArray(body.items) ? body.items.slice(0, 60) : [];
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

    const sanitizedItems = items.map(
      (it: {
        dishId?: string;
        name: string;
        photo?: string;
        spec?: string;
        price: number;
        qty?: number;
      }) => {
        const safePrice = Math.max(0, Math.min(99999, Number(it.price || 0)));
        const safeQty = Math.max(1, Math.min(99, Math.round(Number(it.qty || 1))));
        const safePhoto =
          typeof it.photo === 'string' && it.photo.startsWith('/assets/') && !it.photo.includes('..')
            ? it.photo.slice(0, 160)
            : '/assets/dishes/hsl-01.jpg';
        return {
          dishId: typeof it.dishId === 'string' ? it.dishId.slice(0, 80) : undefined,
          name: clampText(it.name, 60) || '招牌菜品',
          photo: safePhoto,
          spec: clampText(it.spec, 60) || '标准口味',
          price: safePrice,
          qty: safeQty,
        };
      },
    );

    const { totalCents: originalCents, totalYuan: originalTotal } = sumOrderItemsExact(sanitizedItems);
    const savedCents = Math.max(0, Math.min(originalCents, toCents(Number(body.savedAmount || 0))));
    const totalCents = Math.max(0, originalCents - savedCents);
    const savedAmount = fromCents(savedCents);
    const total = fromCents(totalCents);
    const nowIso = new Date().toISOString();
    const draftOrder: AdminOrder = {
      id: nextOrderCode(db.orders, db.yesterdayOrders ?? []),
      storeId,
      storeName: store.name,
      tableOrCode,
      diningType: body.diningType === '自提' ? '自提' : '堂食',
      guestName,
      createdAt: formatNowStamp(),
      createdAtIso: nowIso,
      status: '待接单',
      originalTotal,
      savedAmount,
      total,
      paidByBalance: Boolean(body.paidByBalance),
      earnedPoints: Math.round(total),
      note: clampText(body.note, 160) || undefined,
      items: sanitizedItems,
    };
    draftOrder.prepMinutes = estimateOrderCriticalPathMinutes(draftOrder, db.dishes);

    const nextOrders = capOrdersList([draftOrder, ...db.orders]);
    persistDb({ ...db, orders: nextOrders }, { orderUpsert: draftOrder });
    res.status(201).json({ order: draftOrder, totalCents, revision: getDbRevision() });
  });

  app.patch('/api/v1/orders/:id/status', (req, res) => {
    const db = getDb();
    const orderId = req.params.id;
    const nextStatus = req.body?.status as OrderStatus;
    const orderIdx = findByIdIndex(db.orders, orderId);
    if (orderIdx === -1) {
      res.status(404).json({ error: '订单不存在' });
      return;
    }
    const order = db.orders[orderIdx];
    if (!canTransitionOrderStatus(order.status, nextStatus)) {
      res.status(400).json({ error: `订单当前为「${order.status}」，无法直接切换为「${nextStatus}」` });
      return;
    }
    const stamp = formatNowStamp();
    const nowIso = new Date().toISOString();
    const updatedOrder: AdminOrder = { ...order, status: nextStatus };
    if (nextStatus === '炒制中') {
      updatedOrder.acceptedAt = stamp;
      updatedOrder.acceptedAtIso = nowIso;
      delete updatedOrder.demoElapsedMinutes;
      if (!updatedOrder.prepMinutes) {
        updatedOrder.prepMinutes = estimateOrderCriticalPathMinutes(order, db.dishes);
      }
    } else if (nextStatus === '待取餐') {
      updatedOrder.readyAt = stamp;
      if (!updatedOrder.prepMinutes) {
        updatedOrder.prepMinutes = estimateOrderCriticalPathMinutes(order, db.dishes);
      }
    } else if (nextStatus === '已完成') {
      updatedOrder.completedAt = stamp;
    }
    const nextOrders = replaceByIdAt(db.orders, orderIdx, updatedOrder);
    persistDb({ ...db, orders: nextOrders }, { orderUpsert: updatedOrder });
    res.json({ order: updatedOrder, revision: getDbRevision() });
  });

  app.post('/api/v1/orders/batch-urge', (req, res) => {
    const db = getDb();
    const rawScope = typeof req.body?.storeFilter === 'string' ? req.body.storeFilter : 'all';
    const scope: StoreId | 'all' =
      rawScope === 'all' || VALID_STORES.has(rawScope as StoreId)
        ? (rawScope as StoreId | 'all')
        : 'all';

    const urgedAt = formatNowStamp();
    const result = batchUrgeCookingOrders(db.orders, scope, urgedAt);
    if (result.urgedCount === 0) {
      res.status(400).json({ error: '当前门店范围暂无烹饪中的订单可催菜' });
      return;
    }

    persistDb(
      { ...db, orders: result.orders },
      { ordersUpsert: result.updatedOrders },
    );
    res.json({
      orders: result.updatedOrders,
      urgedCount: result.urgedCount,
      urgedStoreCount: result.urgedStoreCount,
      totalUrgedDishes: result.totalUrgedDishes,
      urgedAt: result.urgedAt,
      revision: getDbRevision(),
    });
  });

  // Members (Salt Pass; reads served via native HTTP fast-path)

  app.post('/api/v1/members', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const name = clampText(body.name, 40);
    const phone = clampText(body.phone, 20);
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
    const initialPrincipal = Math.max(0, Math.min(200000, Number(body.initialRecharge || 0)));
    const bonus =
      initialPrincipal >= 1000
        ? Math.round(initialPrincipal * 0.12)
        : initialPrincipal >= 500
          ? Math.round(initialPrincipal * 0.08)
          : 0;
    const member: MemberRecord = {
      id: nextMonotonicId('mem'),
      name,
      phone,
      cardNo: `HSL-${String(880700 + db.members.length)}`,
      homeStoreId,
      tastePref: body.tastePref || '盐商鲜麻',
      birthday: typeof body.birthday === 'string' && body.birthday ? body.birthday.slice(0, 16) : '1990-01-01',
      balance: initialPrincipal + bonus,
      principalBalance: initialPrincipal,
      bonusBalance: bonus,
      points: 100 + initialPrincipal,
      growth: 100 + initialPrincipal,
      activePlan: null,
      coupons: [],
      logs: [
        {
          id: nextMonotonicId('lg'),
          time: formatNowStamp(),
          title: initialPrincipal > 0 ? `门店建档并储值 ¥${initialPrincipal}` : '门店建档入会赠礼',
          delta: initialPrincipal > 0 ? `+¥${initialPrincipal + bonus}` : '+100 盐晶',
          category: initialPrincipal > 0 ? 'balance' : 'points',
        },
      ],
      createdAt: formatNowStamp().slice(0, 10),
    };
    persistDb({ ...db, members: [member, ...db.members] }, { memberUpsert: member });
    res.status(201).json({ member, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/recharge', (req, res) => {
    const db = getDb();
    const memberIdx = findByIdIndex(db.members, req.params.id);
    if (memberIdx === -1) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const member = db.members[memberIdx];
    const principal = Number(req.body?.principal);
    const bonus = Math.max(0, Math.min(100000, Number(req.body?.bonus || 0)));
    if (!Number.isFinite(principal) || principal <= 0 || principal > 200000) {
      res.status(400).json({ error: '储值本金必须大于 0' });
      return;
    }
    const totalAddedYuan = addYuanExact(principal, bonus);
    const updated: MemberRecord = {
      ...member,
      principalBalance: addYuanExact(member.principalBalance, principal),
      bonusBalance: addYuanExact(member.bonusBalance, bonus),
      balance: addYuanExact(member.balance, totalAddedYuan),
      growth: member.growth + Math.round(principal),
      logs: [
        {
          id: nextMonotonicId('lg'),
          time: formatNowStamp(),
          title: bonus > 0 ? `后台储值 ¥${principal}（加赠 ¥${bonus}）` : `后台储值 ¥${principal}`,
          delta: `+¥${totalAddedYuan.toFixed(2)}`,
          category: 'balance' as const,
        },
        ...member.logs,
      ].slice(0, MAX_MEMBER_LOGS),
    };
    persistDb(
      {
        ...db,
        members: replaceByIdAt(db.members, memberIdx, updated),
      },
      { memberUpsert: updated },
    );
    res.json({ member: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/points', (req, res) => {
    const db = getDb();
    const memberIdx = findByIdIndex(db.members, req.params.id);
    if (memberIdx === -1) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const member = db.members[memberIdx];
    const delta = Math.round(Number(req.body?.delta));
    const reason = clampText(req.body?.reason, 120) || '后台盐晶积分调整';
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 500000) {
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
          id: nextMonotonicId('lg'),
          time: formatNowStamp(),
          title: reason,
          delta: `${delta > 0 ? '+' : ''}${delta} 盐晶`,
          category: 'points' as const,
        },
        ...member.logs,
      ].slice(0, MAX_MEMBER_LOGS),
    };
    persistDb(
      {
        ...db,
        members: replaceByIdAt(db.members, memberIdx, updated),
      },
      { memberUpsert: updated },
    );
    res.json({ member: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/coupons', (req, res) => {
    const db = getDb();
    const memberIdx = findByIdIndex(db.members, req.params.id);
    if (memberIdx === -1) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const member = db.members[memberIdx];
    const title = clampText(req.body?.title, 60);
    const amount = Math.max(0, Math.min(50000, Number(req.body?.amount || 0)));
    const minSpend = Math.max(0, Math.min(50000, Number(req.body?.minSpend || 0)));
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
      id: nextMonotonicId('cp'),
      amount,
      amountLabel: type === 'dish' ? '赠菜' : `¥${amount}`,
      minSpend,
      type,
      title,
      scope: clampText(req.body?.scope, 60) || '五店堂食通用',
      expire: clampText(req.body?.expire, 20) || '2027-03-31',
      used: false,
    };
    const updated: MemberRecord = {
      ...member,
      coupons: [coupon, ...member.coupons],
      logs: [
        {
          id: nextMonotonicId('lg'),
          time: formatNowStamp(),
          title: `定向发放礼券：${title}`,
          delta: coupon.amountLabel,
          category: 'coupon' as const,
        },
        ...member.logs,
      ].slice(0, MAX_MEMBER_LOGS),
    };
    persistDb(
      {
        ...db,
        members: replaceByIdAt(db.members, memberIdx, updated),
      },
      { memberUpsert: updated },
    );
    res.json({ member: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/plan', (req, res) => {
    const db = getDb();
    const memberIdx = findByIdIndex(db.members, req.params.id);
    if (memberIdx === -1) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
    const member = db.members[memberIdx];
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
          id: nextMonotonicId('lg'),
          time: formatNowStamp(),
          title: `后台开通 / 续期${planMeta.name}`,
          delta: `${Math.round(planMeta.discount * 100)}折至 ${expireDate}`,
          category: 'plan' as const,
        },
        ...member.logs,
      ].slice(0, MAX_MEMBER_LOGS),
    };
    persistDb(
      {
        ...db,
        members: replaceByIdAt(db.members, memberIdx, updated),
      },
      { memberUpsert: updated },
    );
    res.json({ member: updated, revision: getDbRevision() });
  });

  // Spoken-to-Signage (Invisible AI per design.md)
  app.post('/api/v1/signage/from-speech', (req, res) => {
    const db = getDb();
    const storeId = req.body?.storeId as StoreId;
    const tone = (req.body?.tone as SignageTone) || '今日灶头推荐';
    const spokenInput = clampText(req.body?.spokenInput, 400);
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) {
      res.status(400).json({ error: '请选择目标门店' });
      return;
    }
    try {
      const storeDishes = db.dishes.filter((d) => d.storeId === storeId);
      const draft = generateSignageFromSpeech(spokenInput, tone, store, storeDishes);
      const board: SignageBoard = {
        id: nextMonotonicId('sig'),
        storeId,
        storeName: store.name,
        tone,
        spokenInput,
        ...draft,
        activeOnScreen: true,
        createdAt: formatNowStamp(),
      };
      const nextBoards = [board, ...db.signageBoards].slice(0, MAX_SIGNAGE_BOARDS);
      persistDb({ ...db, signageBoards: nextBoards }, { signageUpsert: board });
      res.status(201).json({ board, revision: getDbRevision() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '生成水牌失败' });
    }
  });

  app.patch('/api/v1/signage/:id', (req, res) => {
    const db = getDb();
    const boardIdx = findByIdIndex(db.signageBoards, req.params.id);
    if (boardIdx === -1) {
      res.status(404).json({ error: '水牌记录不存在' });
      return;
    }
    const existing = db.signageBoards[boardIdx];
    const body = req.body ?? {};
    const nextHeadline = clampText(body.headline, 80);
    const updated: SignageBoard = {
      ...existing,
      headline: nextHeadline || existing.headline,
      subhead: typeof body.subhead === 'string' ? clampText(body.subhead, 160) : existing.subhead,
      lifeNote: typeof body.lifeNote === 'string' ? clampText(body.lifeNote, 200) : existing.lifeNote,
      fohScript: typeof body.fohScript === 'string' ? clampText(body.fohScript, 200) : existing.fohScript,
      activeOnScreen:
        typeof body.activeOnScreen === 'boolean' ? body.activeOnScreen : existing.activeOnScreen,
    };
    persistDb(
      {
        ...db,
        signageBoards: replaceByIdAt(db.signageBoards, boardIdx, updated),
      },
      { signageUpsert: updated },
    );
    res.json({ board: updated, revision: getDbRevision() });
  });

  // FOH/BOH 4-stage Collaboration Board
  app.post('/api/v1/collab/tasks', (req, res) => {
    const db = getDb();
    const body = req.body ?? {};
    const storeId = body.storeId as StoreId;
    const dishName = clampText(body.dishName, 60);
    const owner = clampText(body.owner, 40);
    const visualBrief = clampText(body.visualBrief, 300);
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
    const photo =
      typeof body.photo === 'string' && body.photo.startsWith('/assets/') && !body.photo.includes('..')
        ? body.photo.slice(0, 160)
        : '/assets/dishes/hsl-08.jpg';

    const task: CollabTask = {
      id: nextMonotonicId('col'),
      storeId,
      dishName,
      photo,
      stage: 'design',
      owner,
      targetDate: clampText(body.targetDate, 20) || '2026-12-15',
      visualBrief: visualBrief || '自然光实拍，保留食材本色，照片下方配素净菜名与价目。',
      bohNotes: clampText(body.bohNotes, 300) || '待厨师长试菜确认火候与出菜时长。',
      fohScript: clampText(body.fohScript, 300) || '待前厅试吃后补充 3 秒说菜词。',
      storyboardHook:
        clampText(body.storyboardHook, 300) || '0–3秒：起锅装盘特写，突出锅气与色泽。',
      updatedAt: formatNowStamp(),
    };
    persistDb({ ...db, collabTasks: [task, ...db.collabTasks] }, { collabTaskUpsert: task });
    res.status(201).json({ task, revision: getDbRevision() });
  });

  app.patch('/api/v1/collab/tasks/:id', (req, res) => {
    const db = getDb();
    const taskIdx = findByIdIndex(db.collabTasks, req.params.id);
    if (taskIdx === -1) {
      res.status(404).json({ error: '协同任务不存在' });
      return;
    }
    const existing = db.collabTasks[taskIdx];
    const body = req.body ?? {};
    const updated: CollabTask = {
      ...existing,
      stage: VALID_COLLAB_STAGES.has(body.stage) ? body.stage : existing.stage,
      bohNotes: typeof body.bohNotes === 'string' ? clampText(body.bohNotes, 300) : existing.bohNotes,
      fohScript: typeof body.fohScript === 'string' ? clampText(body.fohScript, 300) : existing.fohScript,
      visualBrief:
        typeof body.visualBrief === 'string' ? clampText(body.visualBrief, 300) : existing.visualBrief,
      updatedAt: formatNowStamp(),
    };
    persistDb(
      {
        ...db,
        collabTasks: replaceByIdAt(db.collabTasks, taskIdx, updated),
      },
      { collabTaskUpsert: updated },
    );
    res.json({ task: updated, revision: getDbRevision() });
  });

  // Brand VI Theme Engine (reads served via native HTTP fast-path)
  app.put('/api/v1/theme-spec', (req, res) => {
    const db = getDb();
    const seedColor = clampText(req.body?.seedColor, 20);
    const seedColorName = clampText(req.body?.seedColorName, 40) || '自定义品牌色';
    try {
      const themeSpec = deriveThemeSpec(seedColor, seedColorName);
      persistDb({ ...db, themeSpec }, { themeSpec });
      res.json({ themeSpec, revision: getDbRevision() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '色值格式无效' });
    }
  });

  // Centralized API error handler (prevents malformed JSON or unexpected errors from crashing server or leaking stack traces)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    res.status(status).json({
      error: status === 400 ? '请求格式无效' : '服务暂时繁忙，请稍后重试',
    });
  });

  let htmlTemplate: {
    beforeRoot: string;
    betweenRootAndBodyEnd: string;
    afterBodyEnd: string;
  } | null = null;
  let htmlTemplateHash = 'none';

  function splitHtmlTemplate(rawHtml: string) {
    const rootMarker = '<div id="root"></div>';
    const rootIdx = rawHtml.indexOf(rootMarker);
    const bodyEndIdx = rawHtml.lastIndexOf('</body>');
    if (rootIdx !== -1 && bodyEndIdx !== -1 && bodyEndIdx > rootIdx) {
      return {
        beforeRoot: rawHtml.slice(0, rootIdx + '<div id="root">'.length),
        betweenRootAndBodyEnd: rawHtml.slice(rootIdx + '<div id="root">'.length, bodyEndIdx),
        afterBodyEnd: rawHtml.slice(bodyEndIdx),
      };
    }
    const headCloseIdx = rawHtml.indexOf('</head>');
    if (headCloseIdx !== -1) {
      return {
        beforeRoot: rawHtml.slice(0, headCloseIdx),
        betweenRootAndBodyEnd: '',
        afterBodyEnd: rawHtml.slice(headCloseIdx),
      };
    }
    return null;
  }

  if (IS_PROD) {
    const prodIndexPath = path.join(distDir, 'index.html');
    if (fs.existsSync(prodIndexPath)) {
      const rawProdHtml = fs.readFileSync(prodIndexPath, 'utf-8');
      htmlTemplateHash = crypto
        .createHash('sha256')
        .update(rawProdHtml, 'utf-8')
        .digest('hex')
        .slice(0, 12);
      htmlTemplate = splitHtmlTemplate(rawProdHtml);
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    const rawDevHtml = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
    const transformedDevHtml = await vite.transformIndexHtml('/', rawDevHtml);
    htmlTemplateHash = crypto
      .createHash('sha256')
      .update(transformedDevHtml, 'utf-8')
      .digest('hex')
      .slice(0, 12);
    htmlTemplate = splitHtmlTemplate(transformedDevHtml);
    app.use(vite.middlewares);
  }

  let cachedHtmlRev = -1;
  let cachedHtmlEtag = '';
  let cachedHtmlIdentity: Buffer = Buffer.alloc(0);
  let cachedHtmlGzip: Buffer | null = null;
  let cachedHtmlBr: Buffer | null = null;
  let cachedHtmlGzipPromise: Promise<Buffer> | null = null;
  let cachedHtmlBrPromise: Promise<Buffer> | null = null;

  function getCurrentHtmlEtag(): { rev: number; etag: string } {
    const { token, revision } = getDbEtagState();
    return {
      rev: revision,
      etag: `W/"html-${token}-${htmlTemplateHash}-rev-${revision}"`,
    };
  }

  function ensureHtmlCacheCurrent(): { rev: number; etag: string; identity: Buffer } {
    const { rev, etag } = getCurrentHtmlEtag();
    if ((cachedHtmlRev !== rev || cachedHtmlEtag !== etag) && htmlTemplate) {
      const ssrShell = htmlTemplate.betweenRootAndBodyEnd ? getSsrShellHtml() : '';
      const fullHtml =
        `${htmlTemplate.beforeRoot}${ssrShell}${htmlTemplate.betweenRootAndBodyEnd}` +
        `${getBootstrapInlineScript()}${htmlTemplate.afterBodyEnd}`;
      cachedHtmlIdentity = Buffer.from(fullHtml, 'utf-8');
      cachedHtmlGzip = null;
      cachedHtmlBr = null;
      cachedHtmlGzipPromise = null;
      cachedHtmlBrPromise = null;
      cachedHtmlEtag = etag;
      cachedHtmlRev = rev;
    }
    return { rev: cachedHtmlRev, etag: cachedHtmlEtag, identity: cachedHtmlIdentity };
  }

  function serveBootstrappedHtml(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    isHead: boolean,
  ): boolean {
    if (!htmlTemplate) return false;
    // Early 304 short-circuit BEFORE building SSR shell, inline JSON bootstrap, or Brotli/Gzip compression
    const currentHtmlMeta = getCurrentHtmlEtag();
    if (matchesIfNoneMatch(req.headers['if-none-match'], currentHtmlMeta.etag)) {
      sendNotModified304(res, currentHtmlMeta.etag, 'no-cache', 'Accept-Encoding');
      return true;
    }
    const { rev, etag, identity } = ensureHtmlCacheCurrent();
    const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);

    // Fast synchronous hit if already compressed or identity
    if (enc === 'identity' || (enc === 'br' && cachedHtmlBr) || (enc === 'gzip' && cachedHtmlGzip)) {
      const body = enc === 'br' ? cachedHtmlBr! : enc === 'gzip' ? cachedHtmlGzip! : identity;
      sendRawFastResponse(req, res, {
        contentType: 'text/html; charset=utf-8',
        body,
        encoding: enc,
        etag,
        cacheControl: 'no-cache',
        vary: 'Accept-Encoding',
        isHead,
      });
      return true;
    }

    // Non-blocking Singleflight compression on libuv thread pool (0 ms event-loop block)
    const compressPromise =
      enc === 'br'
        ? (cachedHtmlBrPromise ??= brotliCompressAsync(identity, {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 },
          }).then((buf) => {
            if (cachedHtmlRev === rev) cachedHtmlBr = buf;
            cachedHtmlBrPromise = null;
            return buf;
          }))
        : (cachedHtmlGzipPromise ??= gzipAsync(identity, { level: 1 }).then((buf) => {
            if (cachedHtmlRev === rev) cachedHtmlGzip = buf;
            cachedHtmlGzipPromise = null;
            return buf;
          }));

    compressPromise
      .then((body) => {
        if (res.writableEnded || res.destroyed) return;
        sendRawFastResponse(req, res, {
          contentType: 'text/html; charset=utf-8',
          body,
          encoding: enc,
          etag,
          cacheControl: 'no-cache',
          vary: 'Accept-Encoding',
          isHead,
        });
      })
      .catch(() => {
        if (res.writableEnded || res.destroyed) return;
        sendRawFastResponse(req, res, {
          contentType: 'text/html; charset=utf-8',
          body: identity,
          encoding: 'identity',
          etag,
          cacheControl: 'no-cache',
          vary: 'Accept-Encoding',
          isHead,
        });
      });

    return true;
  }

  function handleFastPath(req: http.IncomingMessage, res: http.ServerResponse): boolean {
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD') return false;
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
    const isHead = method === 'HEAD';

    // 1. Hot in-memory read API endpoints (zero Express overhead + async Singleflight compression)
    if (pathname.startsWith('/api/v1/')) {
      if (pathname === '/api/v1/health') {
        const body = Buffer.from(
          JSON.stringify({
            ok: true,
            service: 'heshiliu-admin-backend',
            revision: getDbRevision(),
            sseClients: activeSseClients.size,
            uptimeSec: Math.round(process.uptime()),
          }),
          'utf-8',
        );
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Content-Length': body.byteLength,
        });
        res.end(isHead ? undefined : body);
        return true;
      }

      if (pathname === '/api/v1/views/overview') {
        const params = qIdx !== -1 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : null;
        const rawStore = params?.get('storeId') || 'all';
        const storeFilter: StoreId | 'all' =
          rawStore === 'all' || VALID_STORES.has(rawStore as StoreId)
            ? (rawStore as StoreId | 'all')
            : 'all';
        const rawThreshold = Number(params?.get('threshold') ?? DEFAULT_OVERLOAD_THRESHOLD_PCT);
        const threshold = Number.isFinite(rawThreshold) ? rawThreshold : DEFAULT_OVERLOAD_THRESHOLD_PCT;
        const earlyEtag = getOverviewViewEtag(storeFilter, threshold);
        if (matchesIfNoneMatch(req.headers['if-none-match'], earlyEtag)) {
          sendNotModified304(res, earlyEtag, 'no-cache', 'Accept-Encoding');
          return true;
        }
        const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
        void getSerializedOverviewViewAsync(storeFilter, threshold, enc)
          .then((payload) => {
            if (res.writableEnded || res.destroyed) return;
            sendRawFastResponse(req, res, {
              contentType: 'application/json; charset=utf-8',
              body: payload.body,
              encoding: payload.encoding,
              etag: payload.etag,
              cacheControl: 'no-cache',
              vary: 'Accept-Encoding',
              isHead,
            });
          })
          .catch(() => {
            if (!res.writableEnded && !res.destroyed) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end('{"error":"视图计算失败"}');
            }
          });
        return true;
      }

      if (pathname === '/api/v1/bootstrap') {
        const earlyEtag = getBootstrapEtag();
        if (matchesIfNoneMatch(req.headers['if-none-match'], earlyEtag)) {
          sendNotModified304(res, earlyEtag, 'no-cache', 'Accept-Encoding');
          return true;
        }
        const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
        void getSerializedBootstrapAsync(enc)
          .then((payload) => {
            if (res.writableEnded || res.destroyed) return;
            sendRawFastResponse(req, res, {
              contentType: 'application/json; charset=utf-8',
              body: payload.body,
              encoding: payload.encoding,
              etag: payload.etag,
              cacheControl: 'no-cache',
              vary: 'Accept-Encoding',
              isHead,
            });
          })
          .catch(() => {
            if (!res.writableEnded && !res.destroyed) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end('{"error":"数据读取失败"}');
            }
          });
        return true;
      }

      let endpointKind: ReadEndpointKind | null = null;
      let storeIdFilter = '';
      if (pathname === '/api/v1/dishes') {
        endpointKind = 'dishes';
        if (qIdx !== -1) {
          storeIdFilter = new URLSearchParams(rawUrl.slice(qIdx + 1)).get('storeId') || '';
        }
      } else if (pathname === '/api/v1/stores') {
        endpointKind = 'stores';
      } else if (pathname === '/api/v1/orders') {
        endpointKind = 'orders';
      } else if (pathname === '/api/v1/members') {
        endpointKind = 'members';
      } else if (pathname === '/api/v1/export/yanhu') {
        endpointKind = 'export-yanhu';
      } else if (pathname === '/api/v1/theme-spec') {
        endpointKind = 'theme-spec';
      }

      if (endpointKind) {
        const earlyEtag = getReadEndpointEtag(endpointKind, storeIdFilter);
        if (matchesIfNoneMatch(req.headers['if-none-match'], earlyEtag)) {
          sendNotModified304(res, earlyEtag, 'no-cache', 'Accept-Encoding');
          return true;
        }
        const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
        void getSerializedReadEndpointAsync(endpointKind, enc, storeIdFilter)
          .then((payload) => {
            if (res.writableEnded || res.destroyed) return;
            sendRawFastResponse(req, res, {
              contentType: 'application/json; charset=utf-8',
              body: payload.body,
              encoding: payload.encoding,
              etag: payload.etag,
              cacheControl: 'no-cache',
              vary: 'Accept-Encoding',
              isHead,
            });
          })
          .catch(() => {
            if (!res.writableEnded && !res.destroyed) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end('{"error":"接口读取失败"}');
            }
          });
        return true;
      }

      return false;
    }

    // 2. On-demand cached public/assets/* with automatic Accept: image/webp negotiation
    if (pathname.startsWith('/assets/')) {
      const publicAsset = getOrLoadPublicAsset(pathname);
      if (publicAsset) {
        const accept = req.headers.accept || '';
        const useWebp = Boolean(publicAsset.webp && accept.includes('image/webp'));
        sendRawFastResponse(req, res, {
          contentType: useWebp ? 'image/webp' : publicAsset.contentType,
          body: useWebp && publicAsset.webp ? publicAsset.webp : publicAsset.raw,
          encoding: 'identity',
          etag: useWebp && publicAsset.webpEtag ? publicAsset.webpEtag : publicAsset.rawEtag,
          cacheControl: 'public, max-age=604800',
          vary: publicAsset.webp ? 'Accept' : undefined,
          isHead,
        });
        return true;
      }
    }

    // 3. On-demand + post-listen prewarmed production Vite dist/* bundles & static assets
    if (IS_PROD && distStaticLoader) {
      const distAsset = distStaticLoader.getOrLoadDistAsset(pathname);
      if (distAsset) {
        const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
        let body = distAsset.raw;
        let chosenEnc: PrecompressedEncoding = 'identity';
        if (enc === 'br' && distAsset.br) {
          body = distAsset.br;
          chosenEnc = 'br';
        } else if (enc === 'gzip' && distAsset.gzip) {
          body = distAsset.gzip;
          chosenEnc = 'gzip';
        }
        sendRawFastResponse(req, res, {
          contentType: distAsset.contentType,
          body,
          encoding: chosenEnc,
          etag: distAsset.etag,
          cacheControl: distAsset.cacheControl,
          vary: distAsset.br || distAsset.gzip ? 'Accept-Encoding' : undefined,
          isHead,
        });
        return true;
      }
    }

    // 4. Zero-waterfall SSR shell + deferred application/json bootstrap
    if (pathname === '/' || pathname === '/index.html') {
      return serveBootstrappedHtml(req, res, isHead);
    }

    if (
      !pathname.startsWith('/assets/') &&
      !pathname.startsWith('/src/') &&
      !pathname.startsWith('/@') &&
      !pathname.startsWith('/node_modules/')
    ) {
      const baseName = path.posix.basename(pathname);
      if (!baseName.includes('.')) {
        const accept = req.headers.accept || '';
        if (accept.includes('text/html') || accept === '*/*' || accept === '') {
          return serveBootstrappedHtml(req, res, isHead);
        }
      }
    }

    return false;
  }

  const server = http.createServer((req, res) => {
    if (handleFastPath(req, res)) return;
    app(req, res);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`何世榴运营与品牌协同后台已启动：http://localhost:${PORT}`);
    if (IS_PROD && distStaticLoader) {
      setImmediate(() => {
        void distStaticLoader.prewarmBundlesAsync();
      });
    }
  });

  // Graceful shutdown: flush coalesced DB writes atomically & close SSE sockets cleanly
  let shuttingDown = false;
  const gracefulShutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(globalSseHeartbeat);
    for (const client of activeSseClients) {
      try {
        client.end();
      } catch {
        // Ignore close error
      }
    }
    activeSseClients.clear();
    flushDbSync();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
  process.on('beforeExit', () => flushDbSync());
}

startServer();
