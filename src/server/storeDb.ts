import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  applyDeltaToIncrementalAnalytics,
  applySnapshotDeltaPatch,
  clampOverloadThresholdPct,
  createIncrementalAnalyticsState,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  projectIncrementalDishSalesTrends,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  type IncrementalAnalyticsState,
} from '../lib/adminLogic.ts';
import type { AdminOrder, AdminSnapshot, SnapshotDeltaPatch, SseSnapshotEvent, StoreId } from '../types/admin.ts';

const requireFromStoreDb = createRequire(import.meta.url);
let cachedCreateInitialSnapshot: (() => AdminSnapshot) | null = null;
function loadCreateInitialSnapshot(): () => AdminSnapshot {
  if (!cachedCreateInitialSnapshot) {
    const mod = requireFromStoreDb('../data/seedData.ts') as {
      createInitialSnapshot: () => AdminSnapshot;
    };
    cachedCreateInitialSnapshot = mod.createInitialSnapshot;
  }
  return cachedCreateInitialSnapshot;
}

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'heshiliu-db.json');
const WAL_FILE = path.join(DATA_DIR, 'heshiliu-wal.ndjson');
const WAL_COMPACT_THRESHOLD = 120;

function assertInsideDataDir(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (resolved !== DATA_DIR && !resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid persistence path outside data directory');
  }
  return resolved;
}

let memoryDb: AdminSnapshot | null = null;
let incrementalState: IncrementalAnalyticsState | null = null;
let currentRevision = 1;
let dataDirReady = false;
let dbInstanceToken = crypto.randomBytes(6).toString('hex');
let loadedFromDisk = false;
let usedSeedFallback = false;
let orderSeqCounter = 0;

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_SAFE_ORDER_SEQ = Number.MAX_SAFE_INTEGER - 1_000_000;

// Append-only WAL + periodic snapshot compaction state
let walEntriesSinceCompaction = 0;
let pendingWalLines: string[] = [];
let walFlushing = false;
let walFlushWaiters: Array<() => void> = [];

let diskDirty = false;
let diskFlushing = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushWaiters: Array<() => void> = [];
let flushSeq = 0;

// Pre-serialized + pre-compressed response cache partitioned by domain revision
export type PrecompressedEncoding = 'br' | 'gzip' | 'identity';
export type ReadEndpointKind =
  | 'stores'
  | 'orders'
  | 'members'
  | 'dishes'
  | 'export-yanhu'
  | 'theme-spec';

interface SerializedEndpointEntry {
  domainRev: number;
  snapshotRev: number;
  etag: string;
  jsonString: string;
  jsonBuffer: Buffer;
  gzipBuffer: Buffer | null;
  brBuffer: Buffer | null;
  gzipPromise: Promise<Buffer> | null;
  brPromise: Promise<Buffer> | null;
}

const domainRevs = {
  bootstrap: 1,
  overview: 1,
  stores: 1,
  dishes: 1,
  orders: 1,
  members: 1,
  theme: 1,
  yanhu: 1,
};

const endpointCache = new Map<string, SerializedEndpointEntry>();
let bootstrapInlineScriptCache: { revision: number; script: string } | null = null;
let ssrShellCache: { revision: number; html: string } | null = null;
let yanhuExportCache: { domainRev: number; payload: ReturnType<typeof computeYanhuExportPayload> } | null = null;

// WeakMap per-collection JSON fragment cache: unchanged domains never re-run JSON.stringify
const collectionJsonCache = new WeakMap<object, string>();

// WeakMap O(1) ID -> array index cache: preserved in O(1) across single-element replacements
const idIndexCache = new WeakMap<object, Map<string, number>>();

export function findByIdIndex<T extends { id: string }>(list: readonly T[], id: string): number {
  let map = idIndexCache.get(list);
  if (!map) {
    map = new Map<string, number>();
    for (let i = 0; i < list.length; i++) {
      map.set(list[i].id, i);
    }
    idIndexCache.set(list, map);
  }
  const idx = map.get(id);
  return idx !== undefined ? idx : -1;
}

export function replaceByIdAt<T extends { id: string }>(
  list: readonly T[],
  index: number,
  updated: T,
): T[] {
  const next = list.slice();
  next[index] = updated;
  const existingMap = idIndexCache.get(list);
  if (existingMap && list[index]?.id === updated.id) {
    idIndexCache.set(next, existingMap);
  }
  return next;
}

function stringifyCollectionRef(ref: object | undefined, fallbackJson = '[]'): string {
  if (!ref) return fallbackJson;
  let cached = collectionJsonCache.get(ref);
  if (cached !== undefined) return cached;
  cached = JSON.stringify(ref);
  collectionJsonCache.set(ref, cached);
  return cached;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeSnapshotFast(loaded: AdminSnapshot, rev: number): string {
  const serverNow = loaded.serverNow || new Date().toISOString();
  return (
    `{"stores":${stringifyCollectionRef(loaded.stores)}` +
    `,"dishes":${stringifyCollectionRef(loaded.dishes)}` +
    `,"orders":${stringifyCollectionRef(loaded.orders)}` +
    `,"yesterdayOrders":${stringifyCollectionRef(loaded.yesterdayOrders)}` +
    `,"members":${stringifyCollectionRef(loaded.members)}` +
    `,"signageBoards":${stringifyCollectionRef(loaded.signageBoards)}` +
    `,"collabTasks":${stringifyCollectionRef(loaded.collabTasks)}` +
    `,"themeSpec":${stringifyCollectionRef(loaded.themeSpec, '{}')}` +
    `,"staffDispatches":${stringifyCollectionRef(loaded.staffDispatches)}` +
    `,"restockOrders":${stringifyCollectionRef(loaded.restockOrders)}` +
    `,"serverNow":${JSON.stringify(serverNow)}` +
    `,"revision":${rev}}`
  );
}

export interface SseBroadcastListener {
  (meta: SseSnapshotEvent, preformattedFrame: string): void;
}

const subscribers = new Set<SseBroadcastListener>();

export function subscribeDbChanges(listener: SseBroadcastListener): () => void {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

export function getDbSubscriberCount(): number {
  return subscribers.size;
}

export function getDbRevision(): number {
  return currentRevision;
}

export function getStoreStartupStats(): {
  loadedFromDisk: boolean;
  usedSeedFallback: boolean;
  dbInstanceToken: string;
} {
  ensureLoaded();
  return {
    loadedFromDisk,
    usedSeedFallback,
    dbInstanceToken,
  };
}

export function getDbEtagState(): { token: string; revision: number } {
  ensureLoaded();
  return { token: dbInstanceToken, revision: currentRevision };
}

export function formatShanghaiDateYYMMDD(now: Date = new Date()): string {
  const shanghai = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const yy = String(shanghai.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(shanghai.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shanghai.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

function extractOrderSeqSuffix(id: string): number {
  const match = id.match(/-(\d+)$/);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= MAX_SAFE_ORDER_SEQ ? parsed : 0;
}

export function resetOrderSeqCounter(): void {
  orderSeqCounter = 0;
}

export function allocateNextOrderId(
  existingOrders: readonly AdminOrder[],
  yesterdayOrders: readonly AdminOrder[] = [],
  now: Date = new Date(),
): string {
  if (orderSeqCounter === 0) {
    let maxSeq = 100;
    for (let i = 0; i < existingOrders.length; i++) {
      const seq = extractOrderSeqSuffix(existingOrders[i].id);
      if (seq > maxSeq) maxSeq = seq;
    }
    for (let i = 0; i < yesterdayOrders.length; i++) {
      const seq = extractOrderSeqSuffix(yesterdayOrders[i].id);
      if (seq > maxSeq) maxSeq = seq;
    }
    orderSeqCounter = maxSeq;
  }

  const dateStamp = formatShanghaiDateYYMMDD(now);
  let candidate = '';
  do {
    orderSeqCounter += 1;
    candidate = `HSL-${dateStamp}-${String(orderSeqCounter).padStart(3, '0')}`;
  } while (
    findByIdIndex(existingOrders, candidate) !== -1 ||
    findByIdIndex(yesterdayOrders, candidate) !== -1
  );
  return candidate;
}

function ensureIncrementalState(loaded: AdminSnapshot): IncrementalAnalyticsState {
  if (!incrementalState) {
    incrementalState = createIncrementalAnalyticsState(loaded);
  }
  return incrementalState;
}

function invalidateDerivedCaches(patch?: SnapshotDeltaPatch): void {
  domainRevs.bootstrap = currentRevision;
  endpointCache.delete('bootstrap');
  bootstrapInlineScriptCache = null;

  if (!patch || patch.fullReset) {
    domainRevs.overview = currentRevision;
    domainRevs.stores = currentRevision;
    domainRevs.dishes = currentRevision;
    domainRevs.orders = currentRevision;
    domainRevs.members = currentRevision;
    domainRevs.theme = currentRevision;
    domainRevs.yanhu = currentRevision;
    endpointCache.clear();
    yanhuExportCache = null;
    ssrShellCache = null;
    incrementalState = memoryDb ? createIncrementalAnalyticsState(memoryDb) : null;
    return;
  }

  if (incrementalState) {
    applyDeltaToIncrementalAnalytics(incrementalState, patch);
  }

  let yanhuTouched = false;
  let overviewTouched = false;

  if (patch.storeUpsert) {
    domainRevs.stores = currentRevision;
    endpointCache.delete('stores');
    yanhuTouched = true;
    overviewTouched = true;
  }

  if (patch.dishUpsert || (patch.dishesUpsert && patch.dishesUpsert.length > 0) || patch.dishDeleteId) {
    domainRevs.dishes = currentRevision;
    endpointCache.delete('dishes');
    for (const key of endpointCache.keys()) {
      if (key.startsWith('dishes:')) {
        endpointCache.delete(key);
      }
    }
    yanhuTouched = true;
    overviewTouched = true;
  }

  if (patch.orderUpsert || (patch.ordersUpsert && patch.ordersUpsert.length > 0)) {
    domainRevs.orders = currentRevision;
    endpointCache.delete('orders');
    overviewTouched = true;
  }

  if (patch.memberUpsert) {
    domainRevs.members = currentRevision;
    endpointCache.delete('members');
    overviewTouched = true;
  }

  if (patch.themeSpec) {
    domainRevs.theme = currentRevision;
    endpointCache.delete('theme-spec');
    yanhuTouched = true;
    ssrShellCache = null;
  }

  if (patch.signageUpsert || patch.collabTaskUpsert) {
    yanhuTouched = true;
  }

  if (overviewTouched) {
    domainRevs.overview = currentRevision;
    ssrShellCache = null;
    for (const key of endpointCache.keys()) {
      if (key.startsWith('overview:')) {
        endpointCache.delete(key);
      }
    }
  }

  if (yanhuTouched) {
    domainRevs.yanhu = currentRevision;
    endpointCache.delete('export-yanhu');
    yanhuExportCache = null;
  }
}

function withServerMeta(db: AdminSnapshot): AdminSnapshot {
  if (db.revision === currentRevision && db.serverNow) {
    return db;
  }
  return {
    ...db,
    serverNow: new Date().toISOString(),
    revision: currentRevision,
  };
}

function ensureDataDirSync(): void {
  if (dataDirReady) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  dataDirReady = true;
}

async function ensureDataDirAsync(): Promise<void> {
  if (dataDirReady) return;
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  dataDirReady = true;
}

function resolveFlushWaiters(): void {
  if (flushWaiters.length === 0) return;
  const pending = flushWaiters;
  flushWaiters = [];
  for (const resolve of pending) resolve();
}

function resolveWalWaiters(): void {
  if (walFlushWaiters.length === 0) return;
  const pending = walFlushWaiters;
  walFlushWaiters = [];
  for (const resolve of pending) resolve();
}

/**
 * O(1) Append-Only WAL queue: writes only ~250-byte delta NDJSON lines per mutation
 * instead of rewriting the full 67KB-1.7MB database file on every change.
 */
async function runAsyncWalFlush(): Promise<void> {
  if (walFlushing) return;
  walFlushing = true;
  try {
    await ensureDataDirAsync();
    const safeWalPath = assertInsideDataDir(WAL_FILE);
    while (pendingWalLines.length > 0) {
      const batch = pendingWalLines.join('');
      pendingWalLines = [];
      await fs.promises.appendFile(safeWalPath, batch, 'utf-8');
    }
  } catch {
    // Non-fatal on read-only filesystems
  } finally {
    walFlushing = false;
    if (pendingWalLines.length > 0) {
      void runAsyncWalFlush();
    } else {
      resolveWalWaiters();
    }
  }
}

function enqueueWalRecord(rev: number, serverNow: string, patch: SnapshotDeltaPatch): void {
  const line = `${JSON.stringify({ rev, serverNow, patch })}\n`;
  pendingWalLines.push(line);
  walEntriesSinceCompaction += 1;
  void runAsyncWalFlush();
  if (walEntriesSinceCompaction >= WAL_COMPACT_THRESHOLD) {
    scheduleDiskCompaction();
  }
}

/**
 * Single-flight coalesced snapshot compaction: writes a clean atomic snapshot
 * and truncates the WAL once compacted.
 */
async function runAsyncDiskFlush(): Promise<void> {
  if (diskFlushing) return;
  diskFlushing = true;
  try {
    while (diskDirty && memoryDb) {
      diskDirty = false;
      const snapshotToPersist = memoryDb;
      const cachedBoot = endpointCache.get('bootstrap');
      const serialized =
        cachedBoot && cachedBoot.snapshotRev === snapshotToPersist.revision
          ? cachedBoot.jsonString
          : serializeSnapshotFast(snapshotToPersist, snapshotToPersist.revision ?? currentRevision);

      await ensureDataDirAsync();
      flushSeq += 1;
      const tmpFile = assertInsideDataDir(path.join(DATA_DIR, `heshiliu-db.${process.pid}.${flushSeq}.tmp`));
      const safeDbFile = assertInsideDataDir(DB_FILE);
      const safeWalFile = assertInsideDataDir(WAL_FILE);
      await fs.promises.writeFile(tmpFile, serialized, 'utf-8');
      await fs.promises.rename(tmpFile, safeDbFile);
      // Truncate compacted WAL only if no newer WAL entries were queued during compaction
      if (pendingWalLines.length === 0 && memoryDb === snapshotToPersist) {
        walEntriesSinceCompaction = 0;
        await fs.promises.writeFile(safeWalFile, '', 'utf-8').catch(() => {});
      }
    }
  } catch {
    // Non-fatal in read-only filesystem; keep in-memory state consistent
  } finally {
    diskFlushing = false;
    if (diskDirty) {
      scheduleDiskCompaction();
    } else {
      resolveFlushWaiters();
    }
  }
}

function scheduleDiskCompaction(): void {
  diskDirty = true;
  if (flushTimer || diskFlushing) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void runAsyncDiskFlush();
  }, 40);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

/**
 * Awaits completion of any queued WAL append and snapshot compaction (useful for deterministic tests).
 */
export async function flushDbNow(): Promise<void> {
  if (pendingWalLines.length > 0 || walFlushing) {
    const walWaiter = new Promise<void>((resolve) => {
      walFlushWaiters.push(resolve);
    });
    if (!walFlushing) {
      void runAsyncWalFlush();
    }
    await walWaiter;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!diskDirty && !diskFlushing) return;
  const waiter = new Promise<void>((resolve) => {
    flushWaiters.push(resolve);
  });
  if (!diskFlushing) {
    void runAsyncDiskFlush();
  }
  await waiter;
}

/**
 * Synchronous atomic flush reserved strictly for graceful shutdown (SIGTERM/SIGINT/beforeExit).
 */
export function flushDbSync(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!memoryDb) return;
  const needsCompact = diskDirty || pendingWalLines.length > 0 || walEntriesSinceCompaction > 0;
  if (!needsCompact) return;
  try {
    diskDirty = false;
    pendingWalLines = [];
    walEntriesSinceCompaction = 0;
    ensureDataDirSync();
    flushSeq += 1;
    const tmpFile = assertInsideDataDir(path.join(DATA_DIR, `heshiliu-db.sync.${process.pid}.${flushSeq}.tmp`));
    const safeDbFile = assertInsideDataDir(DB_FILE);
    const safeWalFile = assertInsideDataDir(WAL_FILE);
    const cachedBoot = endpointCache.get('bootstrap');
    const serialized =
      cachedBoot && cachedBoot.snapshotRev === memoryDb.revision
        ? cachedBoot.jsonString
        : serializeSnapshotFast(memoryDb, memoryDb.revision ?? currentRevision);
    fs.writeFileSync(tmpFile, serialized, 'utf-8');
    fs.renameSync(tmpFile, safeDbFile);
    try {
      fs.writeFileSync(safeWalFile, '', 'utf-8');
    } catch {
      // Ignore WAL truncation failure on shutdown
    }
  } catch {
    // Non-fatal in read-only filesystem
  }
}

function replayWalEntriesSync(base: AdminSnapshot): { snapshot: AdminSnapshot; replayed: number } {
  const safeWalFile = assertInsideDataDir(WAL_FILE);
  if (!fs.existsSync(safeWalFile)) return { snapshot: base, replayed: 0 };
  const rawWal = fs.readFileSync(safeWalFile, 'utf-8');
  if (!rawWal.trim()) return { snapshot: base, replayed: 0 };

  let current = base;
  let replayed = 0;
  const lines = rawWal.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const rec = JSON.parse(line) as {
        rev?: number;
        serverNow?: string;
        patch?: SnapshotDeltaPatch;
      };
      if (
        typeof rec.rev === 'number' &&
        rec.rev > (current.revision ?? 0) &&
        rec.patch &&
        !rec.patch.fullReset
      ) {
        current = applySnapshotDeltaPatch(current, rec.patch, rec.rev, rec.serverNow);
        if (rec.rev > currentRevision) {
          currentRevision = rec.rev;
        }
        replayed += 1;
      }
    } catch {
      // Skip partial/corrupted trailing WAL line safely
    }
  }
  return { snapshot: current, replayed };
}

function syncAllDomainRevs(rev: number): void {
  domainRevs.bootstrap = rev;
  domainRevs.overview = rev;
  domainRevs.stores = rev;
  domainRevs.dishes = rev;
  domainRevs.orders = rev;
  domainRevs.members = rev;
  domainRevs.theme = rev;
  domainRevs.yanhu = rev;
}

function ensureLoaded(): AdminSnapshot {
  if (memoryDb) return memoryDb;
  dbInstanceToken = crypto.randomBytes(6).toString('hex');
  loadedFromDisk = false;
  usedSeedFallback = false;
  try {
    const safeDbFile = assertInsideDataDir(DB_FILE);
    if (fs.existsSync(safeDbFile)) {
      const raw = fs.readFileSync(safeDbFile, 'utf-8');
      const parsed = JSON.parse(raw) as AdminSnapshot;
      if (parsed && Array.isArray(parsed.stores) && Array.isArray(parsed.dishes)) {
        const needsKitchenCapacityBackfill = parsed.stores.some(
          (s) => !(typeof s.kitchenCapacity === 'number' && s.kitchenCapacity > 0),
        );
        const needsYesterdayOrdersBackfill =
          !Array.isArray(parsed.yesterdayOrders) || parsed.yesterdayOrders.length === 0;

        let initialSeed: AdminSnapshot | null = null;
        if (needsKitchenCapacityBackfill || needsYesterdayOrdersBackfill) {
          initialSeed = loadCreateInitialSnapshot()();
          usedSeedFallback = true;
        }

        if (needsKitchenCapacityBackfill && initialSeed) {
          const capByStore = new Map(initialSeed.stores.map((s) => [s.id, s.kitchenCapacity]));
          parsed.stores = parsed.stores.map((s) => ({
            ...s,
            kitchenCapacity:
              typeof s.kitchenCapacity === 'number' && s.kitchenCapacity > 0
                ? s.kitchenCapacity
                : capByStore.get(s.id) ?? 8,
          }));
        }
        if (needsYesterdayOrdersBackfill && initialSeed) {
          parsed.yesterdayOrders = initialSeed.yesterdayOrders;
        }
        if (!Array.isArray(parsed.staffDispatches)) {
          parsed.staffDispatches = [];
        }
        if (!Array.isArray(parsed.restockOrders)) {
          parsed.restockOrders = [];
        }
        let migrated = false;
        if (Array.isArray(parsed.orders)) {
          for (let i = 0; i < parsed.orders.length; i++) {
            if ((parsed.orders[i].status as string) === '已出菜') {
              migrated = true;
              break;
            }
          }
          if (migrated) {
            parsed.orders = parsed.orders.map((o) =>
              (o.status as string) === '已出菜' ? { ...o, status: '待取餐' } : o,
            );
          }
        }
        if (typeof parsed.revision === 'number' && parsed.revision > currentRevision) {
          currentRevision = parsed.revision;
        }
        let hydrated: AdminSnapshot = {
          ...parsed,
          revision: currentRevision,
          serverNow: new Date().toISOString(),
        };
        const { snapshot: replayedSnap, replayed } = replayWalEntriesSync(hydrated);
        hydrated = {
          ...replayedSnap,
          revision: currentRevision,
          serverNow: new Date().toISOString(),
        };
        syncAllDomainRevs(currentRevision);
        loadedFromDisk = true;
        memoryDb = hydrated;
        incrementalState = createIncrementalAnalyticsState(hydrated);
        walEntriesSinceCompaction = replayed;
        if (migrated || replayed >= WAL_COMPACT_THRESHOLD) {
          scheduleDiskCompaction();
        }
        return memoryDb;
      }
    }
  } catch {
    // Fallback to clean seed if corrupted
  }
  usedSeedFallback = true;
  syncAllDomainRevs(currentRevision);
  memoryDb = {
    ...loadCreateInitialSnapshot()(),
    revision: currentRevision,
    serverNow: new Date().toISOString(),
  };
  incrementalState = createIncrementalAnalyticsState(memoryDb);
  scheduleDiskCompaction();
  return memoryDb;
}

export function persistDb(next: AdminSnapshot, patch?: SnapshotDeltaPatch): void {
  const prevRevision = currentRevision;
  currentRevision += 1;
  const serverNow = new Date().toISOString();
  const stamped: AdminSnapshot = {
    ...next,
    revision: currentRevision,
    serverNow,
  };
  memoryDb = stamped;
  invalidateDerivedCaches(patch);

  // Append-only O(1) WAL for delta mutations; full compaction only on reset or threshold
  if (patch && !patch.fullReset) {
    enqueueWalRecord(currentRevision, serverNow, patch);
  } else {
    walEntriesSinceCompaction = 0;
    pendingWalLines = [];
    scheduleDiskCompaction();
  }

  if (subscribers.size > 0) {
    const eventMeta: SseSnapshotEvent = patch
      ? { revision: currentRevision, prevRevision, serverNow, patch }
      : { revision: currentRevision, prevRevision, serverNow };
    const preformattedFrame = `event: snapshot\ndata: ${JSON.stringify(eventMeta)}\n\n`;
    for (const listener of subscribers) {
      try {
        listener(eventMeta, preformattedFrame);
      } catch {
        // Ignore broken client listener
      }
    }
  }
}

export function getDb(): AdminSnapshot {
  return withServerMeta(ensureLoaded());
}

export function negotiateAcceptEncoding(acceptEncodingHeader: string | string[] | undefined): PrecompressedEncoding {
  const header = typeof acceptEncodingHeader === 'string' ? acceptEncodingHeader : '';
  if (!header) return 'identity';
  if (header.includes('br')) return 'br';
  if (header.includes('gzip')) return 'gzip';
  return 'identity';
}

function getOrBuildEndpointEntry(
  cacheKey: string,
  domainRev: number,
  etag: string,
  buildJsonString: () => string,
): SerializedEndpointEntry {
  let entry = endpointCache.get(cacheKey);
  if (!entry || entry.domainRev !== domainRev || entry.etag !== etag) {
    const jsonString = buildJsonString();
    const jsonBuffer = Buffer.from(jsonString, 'utf-8');
    entry = {
      domainRev,
      snapshotRev: currentRevision,
      etag,
      jsonString,
      jsonBuffer,
      gzipBuffer: null,
      brBuffer: null,
      gzipPromise: null,
      brPromise: null,
    };
    endpointCache.set(cacheKey, entry);
  }
  return entry;
}

/**
 * Non-blocking Singleflight compression on libuv thread pool (0 ms main event-loop stall).
 */
async function encodeEntryAsync(
  entry: SerializedEndpointEntry,
  encoding: PrecompressedEncoding,
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  if (encoding === 'br' && entry.jsonBuffer.byteLength >= 512) {
    if (!entry.brBuffer) {
      if (!entry.brPromise) {
        entry.brPromise = brotliCompressAsync(entry.jsonBuffer, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 },
        })
          .then((buf) => {
            entry.brBuffer = buf;
            entry.brPromise = null;
            return buf;
          })
          .catch((err) => {
            entry.brPromise = null;
            throw err;
          });
      }
      const body = await entry.brPromise;
      return { etag: entry.etag, revision: currentRevision, body, encoding: 'br' };
    }
    return {
      etag: entry.etag,
      revision: currentRevision,
      body: entry.brBuffer,
      encoding: 'br',
    };
  }
  if (encoding === 'gzip' && entry.jsonBuffer.byteLength >= 512) {
    if (!entry.gzipBuffer) {
      if (!entry.gzipPromise) {
        entry.gzipPromise = gzipAsync(entry.jsonBuffer, { level: 1 })
          .then((buf) => {
            entry.gzipBuffer = buf;
            entry.gzipPromise = null;
            return buf;
          })
          .catch((err) => {
            entry.gzipPromise = null;
            throw err;
          });
      }
      const body = await entry.gzipPromise;
      return { etag: entry.etag, revision: currentRevision, body, encoding: 'gzip' };
    }
    return {
      etag: entry.etag,
      revision: currentRevision,
      body: entry.gzipBuffer,
      encoding: 'gzip',
    };
  }
  return {
    etag: entry.etag,
    revision: currentRevision,
    body: entry.jsonBuffer,
    encoding: 'identity',
  };
}

function encodeEntrySync(
  entry: SerializedEndpointEntry,
  encoding: PrecompressedEncoding,
): {
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
} {
  if (encoding === 'br' && entry.jsonBuffer.byteLength >= 512) {
    if (!entry.brBuffer) {
      entry.brBuffer = zlib.brotliCompressSync(entry.jsonBuffer, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 },
      });
    }
    return { etag: entry.etag, revision: currentRevision, body: entry.brBuffer, encoding: 'br' };
  }
  if (encoding === 'gzip' && entry.jsonBuffer.byteLength >= 512) {
    if (!entry.gzipBuffer) {
      entry.gzipBuffer = zlib.gzipSync(entry.jsonBuffer, { level: 1 });
    }
    return { etag: entry.etag, revision: currentRevision, body: entry.gzipBuffer, encoding: 'gzip' };
  }
  return { etag: entry.etag, revision: currentRevision, body: entry.jsonBuffer, encoding: 'identity' };
}

export function getBootstrapEtag(): string {
  ensureLoaded();
  return `W/"${dbInstanceToken}-rev-${currentRevision}"`;
}

export function getOverviewViewEtag(
  storeFilter: StoreId | 'all',
  overloadThresholdPct: number,
): string {
  ensureLoaded();
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);
  return `W/"${dbInstanceToken}-ov-${domainRevs.overview}-${storeFilter}-${clampedThreshold}"`;
}

function resolveReadEndpointMeta(
  kind: ReadEndpointKind,
  storeIdFilter = '',
): { cacheKey: string; domainRev: number; etag: string } {
  const cacheKey =
    kind === 'dishes' && storeIdFilter && storeIdFilter !== 'all'
      ? `dishes:${storeIdFilter}`
      : kind;

  let domainRev = currentRevision;
  switch (kind) {
    case 'stores':
      domainRev = domainRevs.stores;
      break;
    case 'orders':
      domainRev = domainRevs.orders;
      break;
    case 'members':
      domainRev = domainRevs.members;
      break;
    case 'theme-spec':
      domainRev = domainRevs.theme;
      break;
    case 'export-yanhu':
      domainRev = domainRevs.yanhu;
      break;
    case 'dishes':
      domainRev = domainRevs.dishes;
      break;
  }

  return {
    cacheKey,
    domainRev,
    etag: `W/"${dbInstanceToken}-drev-${domainRev}-${cacheKey}"`,
  };
}

export function getReadEndpointEtag(kind: ReadEndpointKind, storeIdFilter = ''): string {
  ensureLoaded();
  return resolveReadEndpointMeta(kind, storeIdFilter).etag;
}

function ensureBootstrapEntry(): SerializedEndpointEntry {
  const loaded = ensureLoaded();
  return getOrBuildEndpointEntry(
    'bootstrap',
    currentRevision,
    `W/"${dbInstanceToken}-rev-${currentRevision}"`,
    () => serializeSnapshotFast(loaded, currentRevision),
  );
}

export function getSerializedBootstrap(
  acceptEncoding: boolean | PrecompressedEncoding,
): {
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
} {
  const entry = ensureBootstrapEntry();
  const encoding: PrecompressedEncoding =
    typeof acceptEncoding === 'boolean' ? (acceptEncoding ? 'gzip' : 'identity') : acceptEncoding;
  const encoded = encodeEntrySync(entry, encoding);
  // Preserve legacy sync ETag format for existing unit callers; HTTP fast-path uses getBootstrapEtag()/getSerializedBootstrapAsync()
  return {
    ...encoded,
    etag: `W/"rev-${entry.domainRev}"`,
  };
}

export async function getSerializedBootstrapAsync(
  acceptEncoding: PrecompressedEncoding,
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const entry = ensureBootstrapEntry();
  return encodeEntryAsync(entry, acceptEncoding);
}

/**
 * Server-side O(1) Materialized Overview Projection (< 4 KB raw / < 1.2 KB br):
 * Directly projected from the wired IncrementalAnalyticsState without scanning orders.
 */
export async function getSerializedOverviewViewAsync(
  storeFilter: StoreId | 'all',
  overloadThresholdPct: number,
  encoding: PrecompressedEncoding,
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const loaded = ensureLoaded();
  const inc = ensureIncrementalState(loaded);
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);
  const cacheKey = `overview:${storeFilter}:${clampedThreshold}`;
  const etag = `W/"${dbInstanceToken}-ov-${domainRevs.overview}-${storeFilter}-${clampedThreshold}"`;

  const entry = getOrBuildEndpointEntry(cacheKey, domainRevs.overview, etag, () => {
    const metrics = projectIncrementalOverviewMetrics(inc, storeFilter);
    const heatmapRows = projectIncrementalStoreHeatmap(inc, loaded.stores, clampedThreshold);
    const storeSummaries = projectIncrementalStoreSummaries(inc, loaded.stores);
    const dishSalesTrends = projectIncrementalDishSalesTrends(inc, loaded.dishes, storeFilter);
    return JSON.stringify({
      revision: currentRevision,
      serverNow: loaded.serverNow || new Date().toISOString(),
      storeFilter,
      overloadThresholdPct: clampedThreshold,
      metrics,
      heatmapRows,
      storeSummaries,
      dishSalesTrends,
    });
  });
  return encodeEntryAsync(entry, encoding);
}

export async function getSerializedReadEndpointAsync(
  kind: ReadEndpointKind,
  encoding: PrecompressedEncoding,
  storeIdFilter = '',
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const loaded = ensureLoaded();
  const { cacheKey, domainRev, etag } = resolveReadEndpointMeta(kind, storeIdFilter);
  const entry = getOrBuildEndpointEntry(cacheKey, domainRev, etag, () => {
    switch (kind) {
      case 'stores':
        return `{"stores":${stringifyCollectionRef(loaded.stores)}}`;
      case 'orders':
        return `{"orders":${stringifyCollectionRef(loaded.orders)}}`;
      case 'members':
        return `{"members":${stringifyCollectionRef(loaded.members)}}`;
      case 'theme-spec':
        return `{"themeSpec":${stringifyCollectionRef(loaded.themeSpec, '{}')}}`;
      case 'export-yanhu':
        return JSON.stringify(buildYanhuExportPayload(loaded));
      case 'dishes': {
        if (storeIdFilter && storeIdFilter !== 'all') {
          const list = loaded.dishes.filter((d) => d.storeId === storeIdFilter);
          return JSON.stringify({ dishes: list });
        }
        return `{"dishes":${stringifyCollectionRef(loaded.dishes)}}`;
      }
    }
  });
  return encodeEntryAsync(entry, encoding);
}

export function getSerializedReadEndpoint(
  kind: ReadEndpointKind,
  encoding: PrecompressedEncoding,
  storeIdFilter = '',
): {
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
} {
  const loaded = ensureLoaded();
  const { cacheKey, domainRev, etag } = resolveReadEndpointMeta(kind, storeIdFilter);
  const entry = getOrBuildEndpointEntry(cacheKey, domainRev, etag, () => {
    switch (kind) {
      case 'stores':
        return `{"stores":${stringifyCollectionRef(loaded.stores)}}`;
      case 'orders':
        return `{"orders":${stringifyCollectionRef(loaded.orders)}}`;
      case 'members':
        return `{"members":${stringifyCollectionRef(loaded.members)}}`;
      case 'theme-spec':
        return `{"themeSpec":${stringifyCollectionRef(loaded.themeSpec, '{}')}}`;
      case 'export-yanhu':
        return JSON.stringify(buildYanhuExportPayload(loaded));
      case 'dishes': {
        if (storeIdFilter && storeIdFilter !== 'all') {
          return JSON.stringify({ dishes: loaded.dishes.filter((d) => d.storeId === storeIdFilter) });
        }
        return `{"dishes":${stringifyCollectionRef(loaded.dishes)}}`;
      }
    }
  });
  return encodeEntrySync(entry, encoding);
}

/**
 * XSS-safe pre-rendered first-paint SSR KPI shell cached per revision.
 * Lets the browser paint the authentic top header & live KPI summary immediately
 * on the first HTML packet before JS finishes executing.
 */
export function getSsrShellHtml(): string {
  if (ssrShellCache && ssrShellCache.revision === currentRevision) {
    return ssrShellCache.html;
  }
  const loaded = ensureLoaded();
  const inc = ensureIncrementalState(loaded);
  const metrics = projectIncrementalOverviewMetrics(inc, 'all');
  const heatmap = projectIncrementalStoreHeatmap(inc, loaded.stores, DEFAULT_OVERLOAD_THRESHOLD_PCT);
  const activeKitchenCount = heatmap.reduce((sum, r) => sum + r.activeCount, 0);
  const brandName = escapeHtml(loaded.themeSpec?.brandName || '何世榴');

  const html =
    `<div style="min-height:100dvh;display:flex;flex-direction:column;background:#F7F3EB;color:#1A1715;font-family:PingFang SC,Hiragino Sans GB,Microsoft YaHei,system-ui,sans-serif">` +
    `<header style="height:64px;background:#FAF6EE;border-bottom:1px solid #E5DCCB;display:flex;align-items:center;padding:0 24px;justify-content:space-between">` +
    `<div style="display:flex;align-items:center;gap:12px"><strong style="font-size:18px;letter-spacing:0.06em;color:#1A1715">${brandName}</strong>` +
    `<span style="font-size:12px;padding:4px 12px;border-radius:9999px;background:#EFE8D8;border:1px solid #DFD3BD;color:#4C3F31">全部门店 · ${loaded.stores.length} 家</span></div>` +
    `<span style="font-size:12px;padding:6px 14px;border-radius:9999px;background:#B53226;color:#FAF7F2;font-weight:700">待出菜 ${activeKitchenCount}</span>` +
    `</header>` +
    `<main style="max-width:1440px;width:100%;margin:0 auto;padding:24px;box-sizing:border-box">` +
    `<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px">` +
    `<div style="background:#FCFBF8;border:1px solid #E5DCCB;border-radius:6px 6px 0 0;padding:16px"><div style="font-size:12px;color:#786D61">今日实收</div><div style="font-size:24px;font-weight:700;margin-top:6px">¥${metrics.totalRevenue.toLocaleString('zh-CN')}</div></div>` +
    `<div style="background:#FCFBF8;border:1px solid #E5DCCB;border-radius:6px 6px 0 0;padding:16px"><div style="font-size:12px;color:#786D61">今日有效单</div><div style="font-size:24px;font-weight:700;margin-top:6px">${metrics.validOrderCount} 单</div></div>` +
    `<div style="background:#FCFBF8;border:1px solid #E5DCCB;border-radius:6px 6px 0 0;padding:16px"><div style="font-size:12px;color:#786D61">在厨待出菜</div><div style="font-size:24px;font-weight:700;margin-top:6px;color:#B53226">${activeKitchenCount} 单</div></div>` +
    `<div style="background:#FCFBF8;border:1px solid #E5DCCB;border-radius:6px 6px 0 0;padding:16px"><div style="font-size:12px;color:#786D61">在售菜品</div><div style="font-size:24px;font-weight:700;margin-top:6px">${metrics.totalDishCount - metrics.soldOutDishCount} / ${metrics.totalDishCount}</div></div>` +
    `</div></main></div>`;

  ssrShellCache = { revision: currentRevision, html };
  return html;
}

/**
 * Emits an XSS-safe <script id="__HSL_BOOT__" type="application/json"> payload.
 * Browsers skip JS AST parsing for type="application/json" and decode via fast native JSON.parse.
 */
export function getBootstrapInlineScript(): string {
  if (bootstrapInlineScriptCache && bootstrapInlineScriptCache.revision === currentRevision) {
    return bootstrapInlineScriptCache.script;
  }
  const entry = ensureBootstrapEntry();
  const safeJson = entry.jsonString
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const script = `<script id="__HSL_BOOT__" type="application/json">${safeJson}</script>`;
  bootstrapInlineScriptCache = { revision: currentRevision, script };
  return script;
}

export function resetDb(): AdminSnapshot {
  resetOrderSeqCounter();
  const fresh = loadCreateInitialSnapshot()();
  persistDb(fresh, { fullReset: true });
  return withServerMeta(fresh);
}

export function formatNowStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function computeYanhuExportPayload(db: AdminSnapshot) {
  const dishCountByStore = new Map<string, number>();
  for (const d of db.dishes) {
    dishCountByStore.set(d.storeId, (dishCountByStore.get(d.storeId) ?? 0) + 1);
  }
  return {
    exportedAt: new Date().toISOString(),
    source: '何世榴运营与品牌协同后台',
    brand: {
      name: db.themeSpec.brandName,
      company: db.themeSpec.companyName,
      seedColor: db.themeSpec.seedColor,
      seedColorName: db.themeSpec.seedColorName,
    },
    stores: db.stores.map((s) => ({
      id: s.id,
      name: s.name,
      city: s.city,
      perCapita: s.perCapita,
      tagline: s.tagline,
      welcome: s.welcome,
      dishCount: dishCountByStore.get(s.id) ?? 0,
    })),
    dishes: db.dishes.map((d) => ({
      id: d.id,
      storeId: d.storeId,
      name: d.name,
      category: d.category,
      price: d.price,
      available: d.available,
      fohScript: d.fohScript,
      bilingualName: d.bilingualName,
      photo: d.photo,
    })),
    activeSignageBoards: db.signageBoards.filter((b) => b.activeOnScreen),
    storyboards: db.collabTasks.map((t) => ({
      id: t.id,
      storeId: t.storeId,
      dishName: t.dishName,
      stage: t.stage,
      hook: t.storyboardHook,
      visualBrief: t.visualBrief,
      fohScript: t.fohScript,
    })),
  };
}

export function buildYanhuExportPayload(db: AdminSnapshot) {
  if (yanhuExportCache && yanhuExportCache.domainRev === domainRevs.yanhu) {
    return yanhuExportCache.payload;
  }
  const payload = computeYanhuExportPayload(db);
  yanhuExportCache = { domainRev: domainRevs.yanhu, payload };
  return payload;
}
