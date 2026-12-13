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
  batchUrgeCookingOrdersFromState,
  buildRestockOrderRecord,
  canTransitionOrderStatus,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  deriveThemeSpec,
  estimateOrderCriticalPathMinutes,
  generateSignageFromSpeech,
  projectIncrementalAiStockingPlan,
  restoreDishAvailabilityBatch,
  validateBrandThemeWcag,
} from './src/lib/adminLogic.ts';
import {
  addYuanExact,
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
  getDbIncrementalState,
  getDbRevision,
  getMemberById,
  getMembersTotalCount,
  getOrderById,
  getOverviewViewEtag,
  getPaginatedMembersEtag,
  getPaginatedOrdersEtag,
  getReadEndpointEtag,
  getSerializedBootstrapAsync,
  getSerializedOverviewViewAsync,
  getSerializedPaginatedMembersAsync,
  getSerializedPaginatedOrdersAsync,
  getSerializedReadEndpointAsync,
  getSsrShellHtml,
  getSerializedThinBootstrapAsync,
  getThinBootstrapEtag,
  memberPhoneExists,
  negotiateAcceptEncoding,
  persistDb,
  replaceByIdAt,
  resetDb,
  resetOrderSeqCounter,
  subscribeDbChanges,
  upsertMemberAtomic,
  upsertOrdersAtomic,
  type PrecompressedEncoding,
  type ReadEndpointKind,
} from './src/server/storeDb.ts';
import { ensureCustomerAssetsHydrated } from './src/server/hydrateAssets.ts';

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);
import type {
  AdminDish,
  AdminOrder,
  BrandThemeSpec,
  CollabStage,
  CollabTask,
  DishCategory,
  MemberCoupon,
  MemberRecord,
  OrderStatus,
  RestockOrderRecord,
  SaltPlanId,
  SignageBoard,
  SignageTone,
  SnapshotDeltaPatch,
  SseSnapshotEvent,
  StaffDispatchRecord,
  StoreId,
  StoreProfile,
} from './src/types/admin.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// All-day bounded collection limits to prevent unbounded memory/disk growth over 24/7 operation
// NOTE: orders are no longer capped (SQLite retains 50,000+ history orders with
// indexed O(log N) pagination); only the small satellite collections stay bounded.
const MAX_SIGNAGE_BOARDS = 80;
const MAX_MEMBER_LOGS = 100;
const MAX_STAFF_DISPATCHES = 50;
const MAX_RESTOCK_ORDERS = 30;
const MAX_SSE_CLIENTS = 200;
const MAX_JSON_BODY_BYTES = 512 * 1024;

// Phase 1 Zero-Copy Coalesced SSE Hub parameters
const MAX_SSE_CLIENT_BUFFER_BYTES = 256 * 1024;
const MAX_SSE_RING_BYTES = 512 * 1024; // 512 KB strict byte ceiling for 512-event Last-Event-ID ring buffer
const MAX_SSE_RING_ENTRY_BYTES = 64 * 1024;
const SSE_FANOUT_SLICE_SIZE = 16;
const SSE_COALESCE_WINDOW_MS = (() => {
  const raw = process.env.HSL_SSE_COALESCE_MS;
  if (raw === undefined || raw === '') return 16;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 250 ? Math.round(parsed) : 16;
})();
const SSE_RING_BUFFER_CAPACITY = (() => {
  const raw = process.env.HSL_SSE_RING_CAPACITY;
  if (raw === undefined || raw === '') return 512;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 4096 ? Math.round(parsed) : 512;
})();
const SSE_RETRY_BUFFER = Buffer.from('retry: 3000\n\n', 'utf-8');
const SSE_PING_BUFFER = Buffer.from(': ping\n\n', 'utf-8');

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

const EMPTY_ORDERS: readonly AdminOrder[] = [];
let orderIdSeeded = false;
const knownOrderIds = new Set<string>();

function resetServerOrderIdCache(): void {
  orderIdSeeded = false;
  knownOrderIds.clear();
}

function nextOrderCode(
  existingOrders: readonly AdminOrder[],
  yesterdayOrders: readonly AdminOrder[] = [],
): string {
  if (!orderIdSeeded) {
    knownOrderIds.clear();
    for (let i = 0; i < existingOrders.length; i++) {
      knownOrderIds.add(existingOrders[i].id);
    }
    for (let i = 0; i < yesterdayOrders.length; i++) {
      knownOrderIds.add(yesterdayOrders[i].id);
    }
    const firstId = allocateNextOrderId(existingOrders, yesterdayOrders);
    knownOrderIds.add(firstId);
    orderIdSeeded = true;
    return firstId;
  }

  // O(1) collision-safe allocation against both active cache and SQLite UNIQUE index
  let candidate = allocateNextOrderId(EMPTY_ORDERS, EMPTY_ORDERS);
  while (knownOrderIds.has(candidate) || getOrderById(candidate) !== null) {
    candidate = allocateNextOrderId(EMPTY_ORDERS, EMPTY_ORDERS);
  }
  knownOrderIds.add(candidate);
  return candidate;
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
const MAX_PUBLIC_ASSET_CACHE_BYTES = 16 * 1024 * 1024;

function createPublicAssetLoader(rootDir: string) {
  const cache = new Map<string, PreloadedPublicAsset>();
  const negativeCache = new Set<string>();
  const publicAssetsDir = path.resolve(rootDir, 'public', 'assets');
  const publicWebpDir = path.resolve(rootDir, 'public', 'assets-webp');
  let cacheBytes = 0;

  function entryBytes(entry: PreloadedPublicAsset): number {
    return entry.raw.byteLength + (entry.webp ? entry.webp.byteLength : 0);
  }

  function setCacheEntry(pathname: string, entry: PreloadedPublicAsset): void {
    const bytes = entryBytes(entry);
    if (bytes > MAX_PUBLIC_ASSET_CACHE_BYTES) return; // oversized: serve uncached
    const existing = cache.get(pathname);
    if (existing) {
      cacheBytes -= entryBytes(existing);
      cache.delete(pathname);
    }
    cache.set(pathname, entry);
    cacheBytes += bytes;
    while (cacheBytes > MAX_PUBLIC_ASSET_CACHE_BYTES && cache.size > 1) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined || oldestKey === pathname) break;
      const oldest = cache.get(oldestKey);
      if (oldest) cacheBytes -= entryBytes(oldest);
      cache.delete(oldestKey);
    }
  }

  return function getOrLoadPublicAsset(pathname: string): PreloadedPublicAsset | null {
    const cached = cache.get(pathname);
    if (cached) {
      // LRU refresh
      cache.delete(pathname);
      cache.set(pathname, cached);
      return cached;
    }
    if (negativeCache.has(pathname)) return null;
    if (!pathname.startsWith('/assets/')) return null;

    const relPosix = pathname.slice('/assets/'.length);
    const fullPath = safeResolveUnderDir(publicAssetsDir, relPosix);
    if (!fullPath) return null;

    let stat: fs.Stats | null = null;
    try {
      const candidate = fs.statSync(fullPath);
      if (candidate.isFile()) {
        stat = candidate;
      }
    } catch {
      stat = null;
    }

    // Fallback: serve WebP-only assets stored under public/assets-webp/ via /assets/* URLs
    if (!stat) {
      const reqExt = path.extname(relPosix).toLowerCase();
      if (reqExt === '.webp' || reqExt === '.jpg' || reqExt === '.jpeg' || reqExt === '.png') {
        const relNoExt = relPosix.slice(0, relPosix.length - reqExt.length);
        const webpOnlyPath = safeResolveUnderDir(publicWebpDir, `${relNoExt}.webp`);
        if (webpOnlyPath) {
          try {
            const wStat = fs.statSync(webpOnlyPath);
            if (wStat.isFile()) {
              const raw = fs.readFileSync(webpOnlyPath);
              const rawEtag = `W/"pwo-${raw.byteLength}-${Math.round(wStat.mtimeMs)}"`;
              const entry: PreloadedPublicAsset = {
                contentType: 'image/webp',
                raw,
                rawEtag,
                webp: null,
                webpEtag: null,
              };
              setCacheEntry(pathname, entry);
              return entry;
            }
          } catch {
            // Fall through to negative cache
          }
        }
      }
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
    setCacheEntry(pathname, entry);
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

// --- Phase 1 Zero-Copy Coalesced SSE Hub Helpers ---

interface SseClientEntry {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  cleanup: (destroySocket?: boolean) => void;
}

interface SseRingEntry {
  prevRevision: number;
  revision: number;
  isFullReset: boolean;
  buffer: Buffer;
}

class SseEventRingBuffer {
  private readonly capacity: number;
  private readonly maxBytes: number;
  private readonly slots: Array<SseRingEntry | undefined>;
  private head = 0;
  private count = 0;
  private totalBytes = 0;

  constructor(capacity: number, maxBytes = MAX_SSE_RING_BYTES) {
    this.capacity = Math.max(1, capacity);
    this.maxBytes = Math.max(4096, maxBytes);
    this.slots = new Array<SseRingEntry | undefined>(this.capacity);
  }

  private evictOldest(): void {
    if (this.count === 0) return;
    const evicted = this.slots[this.head];
    this.slots[this.head] = undefined;
    if (evicted) {
      this.totalBytes = Math.max(0, this.totalBytes - evicted.buffer.byteLength);
    }
    this.head = (this.head + 1) % this.capacity;
    this.count -= 1;
  }

  push(entry: SseRingEntry): void {
    let stored = entry;
    if (stored.buffer.byteLength > MAX_SSE_RING_ENTRY_BYTES || stored.buffer.byteLength > this.maxBytes) {
      // Cap oversized frames in ring buffer as a compact fullReset marker to bound RAM strictly
      stored = {
        prevRevision: entry.prevRevision,
        revision: entry.revision,
        isFullReset: true,
        buffer: Buffer.alloc(0),
      };
    }

    const entryBytes = stored.buffer.byteLength;
    while (
      this.count >= this.capacity ||
      (this.count > 0 && this.totalBytes + entryBytes > this.maxBytes)
    ) {
      this.evictOldest();
    }

    this.slots[(this.head + this.count) % this.capacity] = stored;
    this.count += 1;
    this.totalBytes += entryBytes;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  resolveReplay(
    lastRev: number,
    currentRev: number,
  ): { kind: 'replay'; buffers: Buffer[] } | { kind: 'fullReset' } {
    if (this.count === 0) return { kind: 'fullReset' };
    const oldest = this.slots[this.head]!;
    if (lastRev < oldest.prevRevision) {
      return { kind: 'fullReset' };
    }

    let startOffset = -1;
    for (let i = 0; i < this.count; i++) {
      const entry = this.slots[(this.head + i) % this.capacity]!;
      if (entry.prevRevision === lastRev) {
        startOffset = i;
        break;
      }
      if (entry.prevRevision > lastRev) {
        break;
      }
    }
    if (startOffset === -1) {
      return { kind: 'fullReset' };
    }

    const buffers: Buffer[] = [];
    let expectedPrev = lastRev;
    for (let i = startOffset; i < this.count; i++) {
      const entry = this.slots[(this.head + i) % this.capacity]!;
      if (entry.prevRevision !== expectedPrev || entry.isFullReset) {
        return { kind: 'fullReset' };
      }
      buffers.push(entry.buffer);
      expectedPrev = entry.revision;
      if (expectedPrev === currentRev) {
        return { kind: 'replay', buffers };
      }
    }
    return { kind: 'fullReset' };
  }
}

interface PendingSseBatch {
  prevRevision: number;
  revision: number;
  serverNow: string;
  eventCount: number;
  singlePreformattedFrame: string | null;
  fullReset: boolean;
  ordersById: Map<string, AdminOrder>;
  evictedOrderIds: Set<string>;
  dishesById: Map<string, AdminDish>;
  dishDeleteId: string | null;
  storeUpsert: StoreProfile | null;
  staffDispatches: StaffDispatchRecord[] | null;
  restockOrders: RestockOrderRecord[] | null;
  memberUpsert: MemberRecord | null;
  signageUpsert: SignageBoard | null;
  collabTaskUpsert: CollabTask | null;
  themeSpec: BrandThemeSpec | null;
}

function createPendingSseBatch(
  meta: SseSnapshotEvent,
  preformattedFrame?: string,
): PendingSseBatch {
  const batch: PendingSseBatch = {
    prevRevision: meta.prevRevision,
    revision: meta.prevRevision,
    serverNow: meta.serverNow,
    eventCount: 0,
    singlePreformattedFrame: preformattedFrame ?? null,
    fullReset: false,
    ordersById: new Map(),
    evictedOrderIds: new Set(),
    dishesById: new Map(),
    dishDeleteId: null,
    storeUpsert: null,
    staffDispatches: null,
    restockOrders: null,
    memberUpsert: null,
    signageUpsert: null,
    collabTaskUpsert: null,
    themeSpec: null,
  };
  mergeEventIntoPendingBatch(batch, meta);
  return batch;
}

function mergeEventIntoPendingBatch(batch: PendingSseBatch, meta: SseSnapshotEvent): void {
  batch.eventCount += 1;
  if (batch.eventCount > 1) {
    batch.singlePreformattedFrame = null;
  }
  if (meta.prevRevision !== batch.revision) {
    batch.fullReset = true;
  }
  batch.revision = meta.revision;
  batch.serverNow = meta.serverNow;
  if (batch.fullReset) return;

  const patch = meta.patch;
  if (!patch || patch.fullReset) {
    batch.fullReset = true;
    return;
  }

  if (patch.orderUpsert) {
    batch.evictedOrderIds.delete(patch.orderUpsert.id);
    batch.ordersById.set(patch.orderUpsert.id, patch.orderUpsert);
  }
  if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
    // Insert in reverse so reversing on materialize preserves newest-first order
    for (let i = patch.ordersUpsert.length - 1; i >= 0; i--) {
      const order = patch.ordersUpsert[i];
      batch.evictedOrderIds.delete(order.id);
      batch.ordersById.set(order.id, order);
    }
  }
  if (patch.evictedOrderIds && patch.evictedOrderIds.length > 0) {
    for (let i = 0; i < patch.evictedOrderIds.length; i++) {
      const evictedId = patch.evictedOrderIds[i];
      batch.evictedOrderIds.add(evictedId);
      batch.ordersById.delete(evictedId);
    }
  }

  if (patch.dishUpsert) {
    if (batch.dishDeleteId === patch.dishUpsert.id) {
      batch.dishDeleteId = null;
    }
    batch.dishesById.set(patch.dishUpsert.id, patch.dishUpsert);
  }
  if (patch.dishesUpsert && patch.dishesUpsert.length > 0) {
    for (let i = patch.dishesUpsert.length - 1; i >= 0; i--) {
      const dish = patch.dishesUpsert[i];
      if (batch.dishDeleteId === dish.id) {
        batch.dishDeleteId = null;
      }
      batch.dishesById.set(dish.id, dish);
    }
  }
  if (patch.dishDeleteId) {
    batch.dishesById.delete(patch.dishDeleteId);
    if (batch.dishDeleteId === null || batch.dishDeleteId === patch.dishDeleteId) {
      batch.dishDeleteId = patch.dishDeleteId;
    } else {
      batch.fullReset = true;
      return;
    }
  }

  if (patch.storeUpsert) {
    if (batch.storeUpsert === null || batch.storeUpsert.id === patch.storeUpsert.id) {
      batch.storeUpsert = patch.storeUpsert;
    } else {
      batch.fullReset = true;
      return;
    }
  }

  if (patch.memberUpsert) {
    if (batch.memberUpsert === null || batch.memberUpsert.id === patch.memberUpsert.id) {
      batch.memberUpsert = patch.memberUpsert;
    } else {
      batch.fullReset = true;
      return;
    }
  }

  if (patch.signageUpsert) {
    if (batch.signageUpsert === null || batch.signageUpsert.id === patch.signageUpsert.id) {
      batch.signageUpsert = patch.signageUpsert;
    } else {
      batch.fullReset = true;
      return;
    }
  }

  if (patch.collabTaskUpsert) {
    if (
      batch.collabTaskUpsert === null ||
      batch.collabTaskUpsert.id === patch.collabTaskUpsert.id
    ) {
      batch.collabTaskUpsert = patch.collabTaskUpsert;
    } else {
      batch.fullReset = true;
      return;
    }
  }

  if (patch.staffDispatches) {
    batch.staffDispatches = patch.staffDispatches;
  }
  if (patch.restockOrders) {
    batch.restockOrders = patch.restockOrders;
  }
  if (patch.themeSpec) {
    batch.themeSpec = patch.themeSpec;
  }
}

function materializePendingBatch(batch: PendingSseBatch): {
  event: SseSnapshotEvent;
  isFullReset: boolean;
} {
  if (batch.fullReset) {
    return {
      isFullReset: true,
      event: {
        revision: batch.revision,
        prevRevision: batch.prevRevision,
        serverNow: batch.serverNow,
        patch: { fullReset: true },
      },
    };
  }

  const patch: SnapshotDeltaPatch = {};
  if (batch.storeUpsert) patch.storeUpsert = batch.storeUpsert;
  if (batch.staffDispatches) patch.staffDispatches = batch.staffDispatches;
  if (batch.restockOrders) patch.restockOrders = batch.restockOrders;
  if (batch.dishesById.size === 1) {
    patch.dishUpsert = batch.dishesById.values().next().value;
  } else if (batch.dishesById.size > 1) {
    patch.dishesUpsert = Array.from(batch.dishesById.values()).reverse();
  }
  if (batch.dishDeleteId) patch.dishDeleteId = batch.dishDeleteId;
  if (batch.ordersById.size === 1) {
    patch.orderUpsert = batch.ordersById.values().next().value;
  } else if (batch.ordersById.size > 1) {
    patch.ordersUpsert = Array.from(batch.ordersById.values()).reverse();
  }
  if (batch.evictedOrderIds.size > 0) {
    patch.evictedOrderIds = Array.from(batch.evictedOrderIds);
  }
  if (batch.memberUpsert) patch.memberUpsert = batch.memberUpsert;
  if (batch.signageUpsert) patch.signageUpsert = batch.signageUpsert;
  if (batch.collabTaskUpsert) patch.collabTaskUpsert = batch.collabTaskUpsert;
  if (batch.themeSpec) patch.themeSpec = batch.themeSpec;

  return {
    isFullReset: false,
    event: {
      revision: batch.revision,
      prevRevision: batch.prevRevision,
      serverNow: batch.serverNow,
      patch,
    },
  };
}

function encodeSseSnapshotFrame(event: SseSnapshotEvent): Buffer {
  return Buffer.from(
    `id: ${event.revision}\nevent: snapshot\ndata: ${JSON.stringify(event)}\n\n`,
    'utf-8',
  );
}

function parseLastEventId(
  req: http.IncomingMessage,
  rawUrl: string,
  qIdx: number,
): number | null {
  const headerVal = req.headers['last-event-id'];
  let raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!raw && qIdx !== -1) {
    raw = new URLSearchParams(rawUrl.slice(qIdx + 1)).get('lastEventId') ?? undefined;
  }
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

// --- Native HTTP Fast-Path JSON Helpers ---

function sendJsonFast(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded || res.destroyed) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf-8');
  sendBufferFast(res, status, body, extraHeaders);
}

function sendBufferFast(
  res: http.ServerResponse,
  status: number,
  body: Buffer,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded || res.destroyed) return;
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
  };
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers[k] = v;
    }
  }
  res.writeHead(status, headers);
  res.end(body);
}

/**
 * Idempotency replay store holding PRE-ENCODED response Buffers (encoded once
 * at store time, replayed byte-for-byte with zero re-stringification), with
 * per-entry and total byte ceilings so replay memory stays bounded.
 */
const IDEMPOTENCY_MAX_ENTRIES = 2000;
const IDEMPOTENCY_MAX_ENTRY_BYTES = 256 * 1024;
const IDEMPOTENCY_MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const IDEMPOTENCY_TTL_MS = 10 * 60_000;

interface BufferedIdempotentResponse {
  status: number;
  body: Buffer;
  expiresAt: number;
}

class BufferIdempotencyStore {
  private readonly map = new Map<string, BufferedIdempotentResponse>();
  private totalBytes = 0;

  get(key: string, nowMs = Date.now()): BufferedIdempotentResponse | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= nowMs) {
      this.map.delete(key);
      this.totalBytes -= hit.body.byteLength;
      return null;
    }
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, status: number, payload: unknown, nowMs = Date.now()): void {
    const body = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload), 'utf-8');
    if (body.byteLength > IDEMPOTENCY_MAX_ENTRY_BYTES) return;
    const existing = this.map.get(key);
    if (existing) {
      this.map.delete(key);
      this.totalBytes -= existing.body.byteLength;
    }
    while (
      this.map.size >= IDEMPOTENCY_MAX_ENTRIES ||
      this.totalBytes + body.byteLength > IDEMPOTENCY_MAX_TOTAL_BYTES
    ) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) this.totalBytes -= oldest.body.byteLength;
      this.map.delete(oldestKey);
    }
    if (this.totalBytes + body.byteLength > IDEMPOTENCY_MAX_TOTAL_BYTES) return;
    this.map.set(key, { status, body, expiresAt: nowMs + IDEMPOTENCY_TTL_MS });
    this.totalBytes += body.byteLength;
  }
}

type FastJsonReadResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; error: string };

function readJsonBodyFast(
  req: http.IncomingMessage,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<FastJsonReadResult> {
  return new Promise((resolve) => {
    const contentLengthHeader = req.headers['content-length'];
    if (typeof contentLengthHeader === 'string') {
      const declaredLen = Number(contentLengthHeader);
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
        req.resume();
        resolve({ ok: false, status: 413, error: '服务暂时繁忙，请稍后重试' });
        return;
      }
    }

    let totalBytes = 0;
    let firstChunk: Buffer | null = null;
    let extraChunks: Buffer[] | null = null;
    let done = false;

    const finish = (result: FastJsonReadResult) => {
      if (done) return;
      done = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (done) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        finish({ ok: false, status: 413, error: '服务暂时繁忙，请稍后重试' });
        return;
      }
      if (firstChunk === null) {
        firstChunk = buf;
      } else {
        if (extraChunks === null) {
          extraChunks = [firstChunk, buf];
        } else {
          extraChunks.push(buf);
        }
      }
    });

    req.on('end', () => {
      if (done) return;
      if (totalBytes === 0 || firstChunk === null) {
        finish({ ok: true, body: {} });
        return;
      }
      const rawBuf = extraChunks ? Buffer.concat(extraChunks, totalBytes) : firstChunk;
      const text = rawBuf.toString('utf-8').trim();
      if (!text) {
        finish({ ok: true, body: {} });
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed === null || typeof parsed !== 'object') {
          finish({ ok: false, status: 400, error: '请求格式无效' });
          return;
        }
        finish({ ok: true, body: parsed as Record<string, unknown> });
      } catch {
        finish({ ok: false, status: 400, error: '请求格式无效' });
      }
    });

    req.on('aborted', () => {
      finish({ ok: false, status: 400, error: '请求格式无效' });
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, error: '请求格式无效' });
    });
  });
}

function matchOrderStatusPatchPath(pathname: string): { ok: true; orderId: string } | { ok: false } | null {
  const prefix = '/api/v1/orders/';
  const suffix = '/status';
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) return null;
  const rawId = pathname.slice(prefix.length, pathname.length - suffix.length);
  if (!rawId || rawId.includes('/')) return null;
  try {
    return { ok: true, orderId: decodeURIComponent(rawId) };
  } catch {
    return { ok: false };
  }
}

async function startServer() {
  ensureCustomerAssetsHydrated(__dirname);
  const getOrLoadPublicAsset = createPublicAssetLoader(__dirname);
  const distDir = process.env.HSL_DIST_DIR
    ? path.resolve(process.env.HSL_DIST_DIR)
    : path.resolve(__dirname, 'dist');
  const distStaticLoader = IS_PROD ? createDistStaticLoader(distDir) : null;

  const idempotencyStore = new BufferIdempotencyStore();

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.use(express.json({ limit: '512kb' }));

  function checkIfMatchConflict(
    ifMatchHeader: string | string[] | undefined,
  ): { error: string; currentRevision: number } | null {
    if (typeof ifMatchHeader !== 'string' || !ifMatchHeader.trim()) return null;
    const m = ifMatchHeader.match(/rev-(\d+)/);
    if (!m) return null;
    const expectedRev = Number(m[1]);
    const currentRev = getDbRevision();
    if (Number.isFinite(expectedRev) && expectedRev !== currentRev) {
      return {
        error: '数据已被其他终端更新，请刷新后重试',
        currentRevision: currentRev,
      };
    }
    return null;
  }

  // Bounded LRU Idempotency-Key / requestId replay guard + optional If-Match optimistic concurrency (409)
  app.use('/api/v1/', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const conflict = checkIfMatchConflict(req.headers['if-match']);
    if (conflict) {
      res.status(409).json(conflict);
      return;
    }

    if (req.method === 'POST') {
      const rawKey = req.headers['idempotency-key'] ?? req.body?.requestId;
      const key = normalizeIdempotencyKey(rawKey);
      if (key) {
        const scopedKey = `${req.path}:${key}`;
        const cached = idempotencyStore.get(scopedKey);
        if (cached) {
          res.setHeader('X-Idempotent-Replay', 'true');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.status(cached.status);
          res.end(cached.body);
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

  // Zero-Copy Coalesced SSE Hub:
  // - Single DB subscription -> 16ms burst coalescing -> 1 shared pre-encoded UTF-8 Buffer per frame
  // - 512-event bounded circular buffer for Last-Event-ID reconnect replay (with fullReset fallback)
  // - Per-client 256 KB backpressure eviction + guaranteed idempotent listener cleanup
  const activeSseClients = new Set<SseClientEntry>();
  const sseRingBuffer = new SseEventRingBuffer(SSE_RING_BUFFER_CAPACITY);
  let pendingSseBatch: PendingSseBatch | null = null;
  let sseFlushTimer: ReturnType<typeof setTimeout> | null = null;

  function writeSseBufferToClient(client: SseClientEntry, buf: Buffer): boolean {
    const { res } = client;
    if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
      client.cleanup(false);
      return false;
    }
    const buffered = res.writableLength;
    if (
      buffered > MAX_SSE_CLIENT_BUFFER_BYTES ||
      (buffered > 0 && buffered + buf.byteLength > MAX_SSE_CLIENT_BUFFER_BYTES)
    ) {
      client.cleanup(true);
      return false;
    }
    try {
      res.write(buf);
      if (res.destroyed || res.writableLength > MAX_SSE_CLIENT_BUFFER_BYTES) {
        client.cleanup(true);
        return false;
      }
      return true;
    } catch {
      client.cleanup(true);
      return false;
    }
  }

  interface QueuedSseBroadcast {
    buffer: Buffer;
    targets: SseClientEntry[];
    cursor: number;
  }

  const broadcastQueue: QueuedSseBroadcast[] = [];
  let broadcastDraining = false;

  function drainBroadcastQueueSlice(): void {
    let budget = SSE_FANOUT_SLICE_SIZE;
    while (broadcastQueue.length > 0 && budget > 0) {
      const job = broadcastQueue[0];
      const end = Math.min(job.targets.length, job.cursor + budget);
      for (let i = job.cursor; i < end; i++) {
        const client = job.targets[i];
        if (activeSseClients.has(client)) {
          writeSseBufferToClient(client, job.buffer);
        }
      }
      budget -= end - job.cursor;
      job.cursor = end;
      if (job.cursor >= job.targets.length) {
        broadcastQueue.shift();
      }
    }
    if (broadcastQueue.length > 0) {
      setImmediate(drainBroadcastQueueSlice);
    } else {
      broadcastDraining = false;
    }
  }

  function enqueueBroadcastFrame(frameBuffer: Buffer): void {
    if (activeSseClients.size === 0) return;
    // Fast synchronous pass when client count fits in a single slice and queue is empty
    if (!broadcastDraining && activeSseClients.size <= SSE_FANOUT_SLICE_SIZE) {
      for (const client of activeSseClients) {
        writeSseBufferToClient(client, frameBuffer);
      }
      return;
    }
    broadcastQueue.push({
      buffer: frameBuffer,
      targets: Array.from(activeSseClients),
      cursor: 0,
    });
    if (!broadcastDraining) {
      broadcastDraining = true;
      setImmediate(drainBroadcastQueueSlice);
    }
  }

  function flushPendingSseBatch(): void {
    // SSE frames are serialized with JSON.stringify only here, at flush time:
    // coalesced batches keep event objects while merging, so bursts never pay
    // per-event stringification for frames that get merged away.
    if (sseFlushTimer !== null) {
      clearTimeout(sseFlushTimer);
      sseFlushTimer = null;
    }
    const batch = pendingSseBatch;
    if (!batch) return;
    pendingSseBatch = null;

    let frameBuffer: Buffer;
    let isFullReset: boolean;
    let prevRevision = batch.prevRevision;
    let revision = batch.revision;

    if (batch.eventCount === 1 && !batch.fullReset && batch.singlePreformattedFrame) {
      // Zero duplicate JSON.stringify: reuse storeDb's pre-serialized frame for single-event flushes
      isFullReset = false;
      frameBuffer = Buffer.from(`id: ${revision}\n${batch.singlePreformattedFrame}`, 'utf-8');
    } else {
      const materialized = materializePendingBatch(batch);
      isFullReset = materialized.isFullReset;
      prevRevision = materialized.event.prevRevision;
      revision = materialized.event.revision;
      frameBuffer = encodeSseSnapshotFrame(materialized.event);
    }

    sseRingBuffer.push({
      prevRevision,
      revision,
      isFullReset,
      buffer: frameBuffer,
    });

    enqueueBroadcastFrame(frameBuffer);
  }

  const unsubscribeSseHub = subscribeDbChanges((meta, preformattedFrame) => {
    if (pendingSseBatch === null) {
      pendingSseBatch = createPendingSseBatch(meta, preformattedFrame);
    } else {
      mergeEventIntoPendingBatch(pendingSseBatch, meta);
    }

    if (SSE_COALESCE_WINDOW_MS === 0) {
      flushPendingSseBatch();
      return;
    }

    if (sseFlushTimer === null) {
      sseFlushTimer = setTimeout(flushPendingSseBatch, SSE_COALESCE_WINDOW_MS);
      if (typeof sseFlushTimer.unref === 'function') {
        sseFlushTimer.unref();
      }
    }
  });

  const globalSseHeartbeat = setInterval(() => {
    for (const client of activeSseClients) {
      writeSseBufferToClient(client, SSE_PING_BUFFER);
    }
  }, 25000);
  if (typeof globalSseHeartbeat.unref === 'function') {
    globalSseHeartbeat.unref();
  }

  function handleSseConnect(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    rawUrl: string,
    qIdx: number,
  ): void {
    // Synchronize pending coalesced deltas into the ring buffer before onboarding the client
    flushPendingSseBatch();

    if (activeSseClients.size >= MAX_SSE_CLIENTS) {
      const oldest = activeSseClients.values().next().value;
      if (oldest) {
        oldest.cleanup(false);
      }
    }

    req.socket?.setNoDelay?.(true);
    req.socket?.setTimeout?.(0);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    let cleanedUp = false;
    const onClose = () => client.cleanup(false);
    const onError = () => client.cleanup(true);

    const client: SseClientEntry = {
      req,
      res,
      cleanup: (destroySocket = false) => {
        if (cleanedUp) return;
        cleanedUp = true;
        activeSseClients.delete(client);
        req.off('close', onClose);
        req.off('aborted', onClose);
        res.off('close', onClose);
        res.off('error', onError);
        if (destroySocket) {
          try {
            res.destroy();
          } catch {
            // Ignore already destroyed socket
          }
          if (res.socket && !res.socket.destroyed) {
            try {
              res.socket.destroy();
            } catch {
              // Ignore socket destroy error
            }
          }
        } else if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
            // Ignore socket close error
          }
        }
      },
    };

    req.on('close', onClose);
    req.on('aborted', onClose);
    res.on('close', onClose);
    res.on('error', onError);

    activeSseClients.add(client);
    if (!writeSseBufferToClient(client, SSE_RETRY_BUFFER)) return;

    const currentRev = getDbRevision();
    const lastRev = parseLastEventId(req, rawUrl, qIdx);

    if (lastRev === null || lastRev === currentRev) {
      const initBuf = encodeSseSnapshotFrame({
        revision: currentRev,
        prevRevision: currentRev,
        serverNow: new Date().toISOString(),
      });
      writeSseBufferToClient(client, initBuf);
      return;
    }

    if (lastRev < currentRev) {
      const replay = sseRingBuffer.resolveReplay(lastRev, currentRev);
      if (replay.kind === 'replay') {
        for (let i = 0; i < replay.buffers.length; i++) {
          if (!writeSseBufferToClient(client, replay.buffers[i])) {
            return;
          }
        }
        return;
      }
    }

    // Missed events fell outside the 512-event ring buffer, crossed a fullReset, or client revision > server revision
    const resetBuf = encodeSseSnapshotFrame({
      revision: currentRev,
      prevRevision: currentRev,
      serverNow: new Date().toISOString(),
      patch: { fullReset: true },
    });
    writeSseBufferToClient(client, resetBuf);
  }

  // Fallback Express route (primary path served via handleFastPath)
  app.get('/api/v1/events', (req, res) => {
    const rawUrl = req.originalUrl || req.url || '/api/v1/events';
    handleSseConnect(req, res, rawUrl, rawUrl.indexOf('?'));
  });

  app.post('/api/v1/reset', (_req, res) => {
    resetOrderSeqCounter();
    resetServerOrderIdCache();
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
    const phone = typeof body.phone === 'string' ? clampText(body.phone, 40) : undefined;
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
      kitchenCapacity:
        typeof body.kitchenCapacity === 'number' && Number.isFinite(body.kitchenCapacity) && body.kitchenCapacity >= 1 && body.kitchenCapacity <= 200
          ? Math.round(body.kitchenCapacity)
          : current.kitchenCapacity,
      dineInOpen: typeof body.dineInOpen === 'boolean' ? body.dineInOpen : current.dineInOpen,
      pickupOpen: typeof body.pickupOpen === 'boolean' ? body.pickupOpen : current.pickupOpen,
    };
    if (phone !== undefined) {
      if (phone) {
        updated.phone = phone;
      } else {
        delete updated.phone;
      }
    }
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

    // Incremental projection from the shared analytics state (no full order scan)
    const plan = projectIncrementalAiStockingPlan(
      getDbIncrementalState(),
      db.stores,
      db.dishes,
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
    const nextPhoto =
      typeof body.photo === 'string' && body.photo.startsWith('/assets/') && !body.photo.includes('..')
        ? body.photo.slice(0, 160)
        : existing.photo;
    const updated: AdminDish = {
      ...existing,
      price: nextPrice,
      priceVerified: nextPriceVerified,
      name: nextName || existing.name,
      photo: nextPhoto,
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

  // Orders & KDS dispatch (reads & hot writes served via native HTTP fast-path; shared logic)

  function handleCreateOrder(body: Record<string, unknown>): { status: number; payload: unknown } {
    const db = getDb();
    const storeId = body.storeId as StoreId;
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) {
      return { status: 400, payload: { error: '请选择有效门店' } };
    }
    const tableOrCode = clampText(body.tableOrCode, 40);
    const guestName = clampText(body.guestName, 40);
    const items = Array.isArray(body.items) ? body.items.slice(0, 60) : [];
    if (!tableOrCode) {
      return { status: 400, payload: { error: '请填写桌号或自提取餐码' } };
    }
    if (!guestName) {
      return { status: 400, payload: { error: '请填写顾客称呼' } };
    }
    if (items.length === 0) {
      return { status: 400, payload: { error: '请至少选择一道菜品' } };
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

    upsertOrdersAtomic([draftOrder]);
    return { status: 201, payload: { order: draftOrder, totalCents, revision: getDbRevision() } };
  }

  function handlePatchOrderStatus(
    orderId: string,
    body: Record<string, unknown>,
  ): { status: number; payload: unknown } {
    const db = getDb();
    const nextStatus = body.status as OrderStatus;
    const order = getOrderById(orderId);
    if (!order) {
      return { status: 404, payload: { error: '订单不存在' } };
    }
    if (!canTransitionOrderStatus(order.status, nextStatus)) {
      return {
        status: 400,
        payload: { error: `订单当前为「${order.status}」，无法直接切换为「${nextStatus}」` },
      };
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
    upsertOrdersAtomic([updatedOrder]);
    return { status: 200, payload: { order: updatedOrder, revision: getDbRevision() } };
  }

  app.post('/api/v1/orders', (req, res) => {
    const result = handleCreateOrder((req.body ?? {}) as Record<string, unknown>);
    res.status(result.status).json(result.payload);
  });

  app.patch('/api/v1/orders/:id/status', (req, res) => {
    const result = handlePatchOrderStatus(req.params.id, (req.body ?? {}) as Record<string, unknown>);
    res.status(result.status).json(result.payload);
  });

  function handleBatchUrgeOrders(body: Record<string, unknown>): {
    status: number;
    payload: unknown;
  } {
    const rawScope = typeof body.storeFilter === 'string' ? body.storeFilter : 'all';
    const scope: StoreId | 'all' =
      rawScope === 'all' || VALID_STORES.has(rawScope as StoreId)
        ? (rawScope as StoreId | 'all')
        : 'all';

    const urgedAt = formatNowStamp();
    const result = batchUrgeCookingOrdersFromState(getDbIncrementalState(), scope, urgedAt);
    if (result.urgedCount === 0) {
      return { status: 400, payload: { error: '当前门店范围暂无烹饪中的订单可催菜' } };
    }

    upsertOrdersAtomic(result.updatedOrders);
    return {
      status: 200,
      payload: {
        orders: result.updatedOrders,
        urgedCount: result.urgedCount,
        urgedStoreCount: result.urgedStoreCount,
        totalUrgedDishes: result.totalUrgedDishes,
        urgedAt: result.urgedAt,
        revision: getDbRevision(),
      },
    };
  }

  app.post('/api/v1/orders/batch-urge', (req, res) => {
    const result = handleBatchUrgeOrders((req.body ?? {}) as Record<string, unknown>);
    res.status(result.status).json(result.payload);
  });

  // Members (Salt Pass; reads served via native HTTP fast-path)

  app.post('/api/v1/members', (req, res) => {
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
    if (memberPhoneExists(phone)) {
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
      cardNo: `HSL-${String(880700 + getMembersTotalCount())}`,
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
    upsertMemberAtomic(member);
    res.status(201).json({ member, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/recharge', (req, res) => {
    const member = getMemberById(req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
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
    upsertMemberAtomic(updated);
    res.json({ member: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/points', (req, res) => {
    const member = getMemberById(req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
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
    upsertMemberAtomic(updated);
    res.json({ member: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/coupons', (req, res) => {
    const member = getMemberById(req.params.id);
    if (!member) {
      res.status(404).json({ error: '会员不存在' });
      return;
    }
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
    upsertMemberAtomic(updated);
    res.json({ member: updated, revision: getDbRevision() });
  });

  app.post('/api/v1/members/:id/plan', (req, res) => {
    const member = getMemberById(req.params.id);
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
          id: nextMonotonicId('lg'),
          time: formatNowStamp(),
          title: `后台开通 / 续期${planMeta.name}`,
          delta: `${Math.round(planMeta.discount * 100)}折至 ${expireDate}`,
          category: 'plan' as const,
        },
        ...member.logs,
      ].slice(0, MAX_MEMBER_LOGS),
    };
    upsertMemberAtomic(updated);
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
      // WCAG AA 门禁：对比度不达 4.5:1 时以 400 拦截，不落库
      const check = validateBrandThemeWcag(themeSpec);
      if (!check.ok) {
        res.status(400).json({ error: check.reason });
        return;
      }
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
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);

    // 0. Native HTTP fast-path for hot write routes (zero Express/body-parser overhead, 100% parity)
    if (
      method === 'POST' &&
      (pathname === '/api/v1/orders' || pathname === '/api/v1/orders/batch-urge') &&
      !req.headers['content-encoding']
    ) {
      const isBatchUrge = pathname === '/api/v1/orders/batch-urge';
      void readJsonBodyFast(req).then((parsed) => {
        if (res.writableEnded || res.destroyed) return;
        if (!parsed.ok) {
          sendJsonFast(
            res,
            parsed.status,
            { error: parsed.error },
            parsed.status === 413 ? { Connection: 'close' } : undefined,
          );
          return;
        }
        const conflict = checkIfMatchConflict(req.headers['if-match']);
        if (conflict) {
          sendJsonFast(res, 409, conflict);
          return;
        }
        const rawKey = req.headers['idempotency-key'] ?? parsed.body.requestId;
        const key = normalizeIdempotencyKey(rawKey);
        const scopePath = isBatchUrge ? '/orders/batch-urge' : '/orders';
        const scopedKey = key ? `${scopePath}:${key}` : null;
        if (scopedKey) {
          const cached = idempotencyStore.get(scopedKey);
          if (cached) {
            sendBufferFast(res, cached.status, cached.body, { 'X-Idempotent-Replay': 'true' });
            return;
          }
        }
        const result = isBatchUrge
          ? handleBatchUrgeOrders(parsed.body)
          : handleCreateOrder(parsed.body);
        if (scopedKey && result.status >= 200 && result.status < 300) {
          idempotencyStore.set(scopedKey, result.status, result.payload);
        }
        sendJsonFast(res, result.status, result.payload);
      });
      return true;
    }

    if (method === 'PATCH' && pathname.startsWith('/api/v1/orders/') && !req.headers['content-encoding']) {
      const matched = matchOrderStatusPatchPath(pathname);
      if (matched) {
        if (!matched.ok) {
          sendJsonFast(res, 400, { error: '请求格式无效' });
          return true;
        }
        void readJsonBodyFast(req).then((parsed) => {
          if (res.writableEnded || res.destroyed) return;
          if (!parsed.ok) {
            sendJsonFast(
              res,
              parsed.status,
              { error: parsed.error },
              parsed.status === 413 ? { Connection: 'close' } : undefined,
            );
            return;
          }
          const conflict = checkIfMatchConflict(req.headers['if-match']);
          if (conflict) {
            sendJsonFast(res, 409, conflict);
            return;
          }
          const result = handlePatchOrderStatus(matched.orderId, parsed.body);
          sendJsonFast(res, result.status, result.payload);
        });
        return true;
      }
    }

    if (method !== 'GET' && method !== 'HEAD') return false;
    const isHead = method === 'HEAD';

    // 1. Hot in-memory read API endpoints + SSE stream (zero Express overhead + async Singleflight compression)
    if (pathname.startsWith('/api/v1/')) {
      if (method === 'GET' && pathname === '/api/v1/events') {
        handleSseConnect(req, res, rawUrl, qIdx);
        return true;
      }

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
        const metric: 'portions' | 'orders' = params?.get('metric') === 'orders' ? 'orders' : 'portions';
        // `?includeDishTrends=0` drops dishSalesTrends ({}), saving ~17 KB; absent = full bundle
        const includeDishTrends = params?.get('includeDishTrends') !== '0';
        const overviewNowMs = Date.now();
        const earlyEtag = getOverviewViewEtag(storeFilter, threshold, metric, includeDishTrends, overviewNowMs);
        if (matchesIfNoneMatch(req.headers['if-none-match'], earlyEtag)) {
          sendNotModified304(res, earlyEtag, 'no-cache', 'Accept-Encoding');
          return true;
        }
        const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
        void getSerializedOverviewViewAsync(storeFilter, threshold, enc, metric, {
          includeDishTrends,
          nowMs: overviewNowMs,
        })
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
        const bootParams = qIdx !== -1 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : null;
        const isThin = bootParams?.get('mode') === 'thin';
        const earlyEtag = isThin ? getThinBootstrapEtag() : getBootstrapEtag();
        if (matchesIfNoneMatch(req.headers['if-none-match'], earlyEtag)) {
          sendNotModified304(res, earlyEtag, 'no-cache', 'Accept-Encoding');
          return true;
        }
        const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
        void (isThin ? getSerializedThinBootstrapAsync(enc) : getSerializedBootstrapAsync(enc))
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

      if (pathname === '/api/v1/orders' && qIdx !== -1) {
        const ordersParams = new URLSearchParams(rawUrl.slice(qIdx + 1));
        const isPaginated = ['limit', 'cursor', 'status', 'storeId', 'diningType', 'q'].some((key) =>
          ordersParams.has(key),
        );
        if (isPaginated) {
          const rawLimit = ordersParams.get('limit');
          const normalizedQuery = [
            ordersParams.get('storeId') ?? '',
            ordersParams.get('status') ?? '',
            ordersParams.get('diningType') ?? '',
            ordersParams.get('q') ?? '',
            rawLimit ?? '',
            ordersParams.get('cursor') ?? '',
          ].join('|');
          // ETag/domainRev checked BEFORE any DB query so a 304 never touches SQLite
          const pageEtag = getPaginatedOrdersEtag(normalizedQuery);
          if (matchesIfNoneMatch(req.headers['if-none-match'], pageEtag)) {
            sendNotModified304(res, pageEtag, 'no-cache', 'Accept-Encoding');
            return true;
          }
          const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
          void getSerializedPaginatedOrdersAsync(
            {
              storeId: ordersParams.get('storeId') ?? undefined,
              status: ordersParams.get('status') ?? undefined,
              diningType: ordersParams.get('diningType') ?? undefined,
              q: ordersParams.get('q') ?? undefined,
              limit: rawLimit === null ? undefined : Number(rawLimit),
              cursor: ordersParams.get('cursor') ?? undefined,
            },
            normalizedQuery,
            enc,
          )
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
                res.end('{"error":"订单分页查询失败"}');
              }
            });
          return true;
        }
      }

      if (pathname === '/api/v1/members' && qIdx !== -1) {
        const membersParams = new URLSearchParams(rawUrl.slice(qIdx + 1));
        const isPaginated = ['limit', 'cursor', 'storeId', 'plan', 'q'].some((key) =>
          membersParams.has(key),
        );
        if (isPaginated) {
          const rawLimit = membersParams.get('limit');
          const normalizedQuery = [
            membersParams.get('storeId') ?? '',
            membersParams.get('plan') ?? '',
            membersParams.get('q') ?? '',
            rawLimit ?? '',
            membersParams.get('cursor') ?? '',
          ].join('|');
          const pageEtag = getPaginatedMembersEtag(normalizedQuery);
          if (matchesIfNoneMatch(req.headers['if-none-match'], pageEtag)) {
            sendNotModified304(res, pageEtag, 'no-cache', 'Accept-Encoding');
            return true;
          }
          const enc = negotiateAcceptEncoding(req.headers['accept-encoding']);
          void getSerializedPaginatedMembersAsync(
            {
              storeId: membersParams.get('storeId') ?? undefined,
              plan: membersParams.get('plan') ?? undefined,
              q: membersParams.get('q') ?? undefined,
              limit: rawLimit === null ? undefined : Number(rawLimit),
              cursor: membersParams.get('cursor') ?? undefined,
            },
            normalizedQuery,
            enc,
          )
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
                res.end('{"error":"会员分页查询失败"}');
              }
            });
          return true;
        }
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
    unsubscribeSseHub();
    clearInterval(globalSseHeartbeat);
    if (sseFlushTimer !== null) {
      clearTimeout(sseFlushTimer);
      sseFlushTimer = null;
    }
    pendingSseBatch = null;
    broadcastQueue.length = 0;
    broadcastDraining = false;
    for (const client of Array.from(activeSseClients)) {
      client.cleanup(false);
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
