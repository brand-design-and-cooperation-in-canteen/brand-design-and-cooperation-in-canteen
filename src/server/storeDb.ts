import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  applyDeltaToIncrementalAnalytics,
  clampOverloadThresholdPct,
  createIncrementalAnalyticsState,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  projectCompleteOverviewBundle,
  projectIncrementalDishSalesTrends,
  projectIncrementalOrderStatusDistribution,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  type IncrementalAnalyticsState,
} from '../lib/adminLogic.ts';
import type {
  AdminDish,
  AdminOrder,
  AdminSnapshot,
  CollabTask,
  MemberRecord,
  OrderStatus,
  PaginatedOrdersResponse,
  SignageBoard,
  SnapshotDeltaPatch,
  SseSnapshotEvent,
  StoreId,
  StoreProfile,
  ThinAdminBootstrap,
} from '../types/admin.ts';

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

let activeDataDir = path.resolve(process.env.HSL_DATA_DIR || path.join(process.cwd(), '.data'));
const DB_FILE_NAME = 'heshiliu-db.json';
const LEGACY_WAL_FILE_NAME = 'heshiliu-wal.ndjson';
const WAL_FILE_PATTERN = /^heshiliu-wal-(\d+)\.ndjson$/;
const WAL_COMPACT_THRESHOLD = 120;
const WAL_GROUP_SYNC_MS = 6;
const SNAPSHOT_ORDER_CHUNK_SIZE = 100;
const EMPTY_ARRAY_BUF = Buffer.from('[]', 'utf-8');

function getDbFilePath(): string {
  return path.join(activeDataDir, DB_FILE_NAME);
}

function getLegacyWalFilePath(): string {
  return path.join(activeDataDir, LEGACY_WAL_FILE_NAME);
}

function getWalFilePath(gen: number): string {
  return path.join(activeDataDir, `heshiliu-wal-${String(gen).padStart(6, '0')}.ndjson`);
}

function assertInsideDataDir(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (resolved !== activeDataDir && !resolved.startsWith(activeDataDir + path.sep)) {
    throw new Error('Invalid persistence path outside data directory');
  }
  return resolved;
}

export interface PersistenceErrorInfo {
  operation:
    | 'wal_open'
    | 'wal_write'
    | 'wal_datasync'
    | 'wal_close'
    | 'wal_cleanup'
    | 'snapshot_write'
    | 'snapshot_sync'
    | 'snapshot_load'
    | 'wal_replay';
  message: string;
  code?: string;
  path?: string;
  timestamp: string;
  count: number;
}

export interface StoragePersistenceStats {
  compactionCount: number;
  walGen: number;
  walEntriesSinceCompaction: number;
  walWriteBatches: number;
  walSyncCount: number;
  lastReplayedWalEntries: number;
  lastReplayDurationMs: number;
  lastCompactionDurationMs: number;
  hasOpenWalHandle: boolean;
  lastError: PersistenceErrorInfo | null;
}

let lastPersistenceError: PersistenceErrorInfo | null = null;
let persistenceErrorCount = 0;

function recordPersistenceError(
  operation: PersistenceErrorInfo['operation'],
  err: unknown,
  targetPath?: string,
): void {
  const errObj = err as NodeJS.ErrnoException | Error | undefined;
  const message = errObj instanceof Error ? errObj.message : String(err);
  const code = typeof (errObj as NodeJS.ErrnoException | undefined)?.code === 'string'
    ? (errObj as NodeJS.ErrnoException).code
    : undefined;
  persistenceErrorCount += 1;
  lastPersistenceError = {
    operation,
    message,
    ...(code ? { code } : {}),
    ...(targetPath ? { path: targetPath } : {}),
    timestamp: new Date().toISOString(),
    count: persistenceErrorCount,
  };
  console.error(
    JSON.stringify({
      level: 'error',
      component: 'storeDb',
      ...lastPersistenceError,
    }),
  );
}

export function getLastPersistenceError(): PersistenceErrorInfo | null {
  return lastPersistenceError ? { ...lastPersistenceError } : null;
}

export function clearLastPersistenceError(): void {
  lastPersistenceError = null;
  persistenceErrorCount = 0;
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

// Epoch-rotated append-only WAL + persistent FileHandle + group-commit fdatasync state
interface WalWriteEntry {
  gen: number;
  line: string;
}

let activeWalGen = 1;
let highestCompactedGen = 0;
let walEntriesSinceCompaction = 0;
let pendingWalQueue: WalWriteEntry[] = [];
let walFlushing = false;
let walFlushWaiters: Array<() => void> = [];

let openWalHandle: fs.promises.FileHandle | null = null;
let openWalGen = -1;
let openWalNeedsSync = false;
let walSyncTimer: ReturnType<typeof setTimeout> | null = null;
let walSyncInFlight: Promise<void> | null = null;
let walIoTail: Promise<void> = Promise.resolve();

let compactionCount = 0;
let walWriteBatches = 0;
let walSyncCount = 0;
let lastReplayedWalEntries = 0;
let lastReplayDurationMs = 0;
let lastCompactionDurationMs = 0;

let diskDirty = false;
let diskFlushing = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushWaiters: Array<() => void> = [];
let flushSeq = 0;

function withWalIoLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = walIoTail.then(fn, fn);
  walIoTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function getStoragePersistenceStats(): StoragePersistenceStats {
  return {
    compactionCount,
    walGen: activeWalGen,
    walEntriesSinceCompaction,
    walWriteBatches,
    walSyncCount,
    lastReplayedWalEntries,
    lastReplayDurationMs,
    lastCompactionDurationMs,
    hasOpenWalHandle: openWalHandle !== null,
    lastError: getLastPersistenceError(),
  };
}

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
  // Only the encoded Buffer is retained; the transient JSON string used to build it is released
  // so large snapshots never hold duplicate string+Buffer copies in memory.
  jsonBuffer: Buffer;
  gzipBuffer: Buffer | null;
  brBuffer: Buffer | null;
  gzipPromise: Promise<Buffer> | null;
  brPromise: Promise<Buffer> | null;
}

const MAX_ENDPOINT_CACHE_ENTRIES = 64;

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
// WeakMap per-item JSON fragment cache: mutating 1 order never re-stringifies 1,999 unchanged orders
const itemJsonCache = new WeakMap<object, string>();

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

function stringifyItemCached(item: object): string {
  let cached = itemJsonCache.get(item);
  if (cached === undefined) {
    cached = JSON.stringify(item);
    itemJsonCache.set(item, cached);
  }
  return cached;
}

function stringifyCollectionRef(ref: object | undefined, fallbackJson = '[]'): string {
  if (!ref) return fallbackJson;
  let cached = collectionJsonCache.get(ref);
  if (cached !== undefined) return cached;
  cached = JSON.stringify(ref);
  collectionJsonCache.set(ref, cached);
  return cached;
}

function stringifyOrdersRef(list: readonly AdminOrder[] | undefined): string {
  if (!list || list.length === 0) return '[]';
  const cached = collectionJsonCache.get(list);
  if (cached !== undefined) return cached;
  const parts = new Array<string>(list.length);
  for (let i = 0; i < list.length; i++) {
    parts[i] = stringifyItemCached(list[i]);
  }
  const serialized = `[${parts.join(',')}]`;
  collectionJsonCache.set(list, serialized);
  return serialized;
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
    `,"orders":${stringifyOrdersRef(loaded.orders)}` +
    `,"yesterdayOrders":${stringifyOrdersRef(loaded.yesterdayOrders)}` +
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
  endpointCache.delete('bootstrap-thin');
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

  if (
    patch.orderUpsert ||
    (patch.ordersUpsert && patch.ordersUpsert.length > 0) ||
    (patch.evictedOrderIds && patch.evictedOrderIds.length > 0)
  ) {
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
  fs.mkdirSync(activeDataDir, { recursive: true });
  dataDirReady = true;
}

async function ensureDataDirAsync(): Promise<void> {
  if (dataDirReady) return;
  await fs.promises.mkdir(activeDataDir, { recursive: true });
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

async function writeBufferToHandle(handle: fs.promises.FileHandle, buf: Buffer): Promise<void> {
  let offset = 0;
  while (offset < buf.byteLength) {
    const { bytesWritten } = await handle.write(buf, offset, buf.byteLength - offset);
    if (bytesWritten <= 0) {
      throw new Error('FileHandle.write made no progress (0 bytes written)');
    }
    offset += bytesWritten;
  }
}

async function renameWithRetry(src: string, dest: string): Promise<void> {
  const delays = [5, 15];
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.promises.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if ((code === 'EPERM' || code === 'EBUSY') && attempt < delays.length) {
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        continue;
      }
      throw err;
    }
  }
}

async function closeOpenWalHandleLocked(): Promise<void> {
  const handle = openWalHandle;
  const closedGen = openWalGen;
  openWalHandle = null;
  openWalGen = -1;
  openWalNeedsSync = false;
  if (walSyncTimer) {
    clearTimeout(walSyncTimer);
    walSyncTimer = null;
  }
  if (!handle) return;
  try {
    await handle.close();
  } catch (err) {
    recordPersistenceError('wal_close', err, closedGen > 0 ? getWalFilePath(closedGen) : undefined);
  }
}

function dropPendingWalAtMost(maxGen: number): void {
  if (pendingWalQueue.length === 0) return;
  let keepIdx = 0;
  for (let i = 0; i < pendingWalQueue.length; i++) {
    if (pendingWalQueue[i].gen > maxGen) {
      pendingWalQueue[keepIdx] = pendingWalQueue[i];
      keepIdx += 1;
    }
  }
  pendingWalQueue.length = keepIdx;
}

function scheduleWalGroupSync(): void {
  if (walSyncTimer || walSyncInFlight || !openWalNeedsSync || !openWalHandle) return;
  walSyncTimer = setTimeout(() => {
    walSyncTimer = null;
    void runWalGroupSync();
  }, WAL_GROUP_SYNC_MS);
  if (typeof walSyncTimer.unref === 'function') {
    walSyncTimer.unref();
  }
}

async function runWalGroupSync(): Promise<void> {
  if (walSyncInFlight) {
    return walSyncInFlight;
  }
  if (!openWalNeedsSync || !openWalHandle) return;

  const syncTask = withWalIoLock(async () => {
    if (!openWalHandle || !openWalNeedsSync) return;
    const handle = openWalHandle;
    const syncedGen = openWalGen;
    openWalNeedsSync = false;
    try {
      await handle.datasync();
      walSyncCount += 1;
    } catch (err) {
      if (openWalHandle === handle) {
        openWalNeedsSync = true;
      }
      recordPersistenceError('wal_datasync', err, syncedGen > 0 ? getWalFilePath(syncedGen) : undefined);
    }
  }).finally(() => {
    walSyncInFlight = null;
    if (openWalNeedsSync && openWalHandle && !walSyncTimer) {
      scheduleWalGroupSync();
    }
  });

  walSyncInFlight = syncTask;
  return syncTask;
}

/**
 * O(1) Append-Only Epoch-Rotated WAL queue using a persistent FileHandle + 6 ms coalesced group-commit fdatasync.
 */
async function runAsyncWalFlush(): Promise<void> {
  if (walFlushing) return;
  walFlushing = true;
  let hadError = false;
  try {
    await ensureDataDirAsync();
    while (pendingWalQueue.length > 0) {
      const targetGen = pendingWalQueue[0].gen;
      let splitIdx = 1;
      while (splitIdx < pendingWalQueue.length && pendingWalQueue[splitIdx].gen === targetGen) {
        splitIdx += 1;
      }
      const batchEntries = pendingWalQueue.splice(0, splitIdx);
      if (targetGen <= highestCompactedGen) {
        // Already superseded by a durably committed snapshot
        continue;
      }
      const batchPayload =
        batchEntries.length === 1
          ? batchEntries[0].line
          : batchEntries.map((e) => e.line).join('');
      const batchBuf = Buffer.from(batchPayload, 'utf-8');

      await withWalIoLock(async () => {
        if (targetGen <= highestCompactedGen) {
          return;
        }
        if (openWalHandle !== null && openWalGen !== targetGen) {
          if (openWalNeedsSync) {
            try {
              await openWalHandle.datasync();
              walSyncCount += 1;
            } catch (err) {
              recordPersistenceError('wal_datasync', err, getWalFilePath(openWalGen));
            }
            openWalNeedsSync = false;
          }
          await closeOpenWalHandleLocked();
        }

        const walPath = assertInsideDataDir(getWalFilePath(targetGen));
        if (openWalHandle === null) {
          try {
            openWalHandle = await fs.promises.open(walPath, 'a');
            openWalGen = targetGen;
          } catch (err) {
            recordPersistenceError('wal_open', err, walPath);
            throw err;
          }
        }

        try {
          await writeBufferToHandle(openWalHandle, batchBuf);
          walWriteBatches += 1;
          openWalNeedsSync = true;
        } catch (err) {
          recordPersistenceError('wal_write', err, walPath);
          await closeOpenWalHandleLocked();
          throw err;
        }
      });

      scheduleWalGroupSync();
    }
  } catch (err) {
    hadError = true;
    // If ensureDataDirAsync failed before reaching wal_open/wal_write, record it explicitly
    const errCode = (err as NodeJS.ErrnoException | undefined)?.code;
    if (!lastPersistenceError || (errCode && lastPersistenceError.code !== errCode)) {
      recordPersistenceError('wal_write', err, activeDataDir);
    }
    // Mark snapshot dirty so next compaction recovers full durable state once disk recovers
    diskDirty = true;
  } finally {
    walFlushing = false;
    if (!hadError && pendingWalQueue.length > 0) {
      void runAsyncWalFlush();
    } else {
      resolveWalWaiters();
    }
  }
}

function enqueueWalRecord(rev: number, serverNow: string, patch: SnapshotDeltaPatch): void {
  const line = `${JSON.stringify({ rev, serverNow, patch })}\n`;
  pendingWalQueue.push({ gen: activeWalGen, line });
  walEntriesSinceCompaction += 1;
  void runAsyncWalFlush();
  if (walEntriesSinceCompaction >= WAL_COMPACT_THRESHOLD) {
    scheduleDiskCompaction();
  }
}

async function writeOrderArrayChunked(
  handle: fs.promises.FileHandle,
  list: readonly AdminOrder[] | undefined,
): Promise<void> {
  if (!list || list.length === 0) {
    await writeBufferToHandle(handle, EMPTY_ARRAY_BUF);
    return;
  }
  const cachedWhole = collectionJsonCache.get(list);
  if (cachedWhole !== undefined && cachedWhole.length <= 262_144) {
    await writeBufferToHandle(handle, Buffer.from(cachedWhole, 'utf-8'));
    return;
  }
  const total = list.length;
  for (let start = 0; start < total; start += SNAPSHOT_ORDER_CHUNK_SIZE) {
    const end = Math.min(total, start + SNAPSHOT_ORDER_CHUNK_SIZE);
    const parts = new Array<string>(end - start);
    for (let i = start; i < end; i++) {
      parts[i - start] = stringifyItemCached(list[i]);
    }
    const prefix = start === 0 ? '[' : ',';
    const suffix = end === total ? ']' : '';
    const chunkBuf = Buffer.from(`${prefix}${parts.join(',')}${suffix}`, 'utf-8');
    await writeBufferToHandle(handle, chunkBuf);
    if (end < total) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
}

async function writeSnapshotToHandleAsync(
  handle: fs.promises.FileHandle,
  snapshot: AdminSnapshot,
  rev: number,
): Promise<void> {
  const cachedBoot = endpointCache.get('bootstrap');
  if (cachedBoot && cachedBoot.snapshotRev === rev) {
    await writeBufferToHandle(handle, cachedBoot.jsonBuffer);
    return;
  }
  const serverNow = snapshot.serverNow || new Date().toISOString();
  const headStr =
    `{"stores":${stringifyCollectionRef(snapshot.stores)}` +
    `,"dishes":${stringifyCollectionRef(snapshot.dishes)}` +
    `,"orders":`;
  await writeBufferToHandle(handle, Buffer.from(headStr, 'utf-8'));
  await writeOrderArrayChunked(handle, snapshot.orders);
  await writeBufferToHandle(handle, Buffer.from(',"yesterdayOrders":', 'utf-8'));
  await writeOrderArrayChunked(handle, snapshot.yesterdayOrders);
  const tailStr =
    `,"members":${stringifyCollectionRef(snapshot.members)}` +
    `,"signageBoards":${stringifyCollectionRef(snapshot.signageBoards)}` +
    `,"collabTasks":${stringifyCollectionRef(snapshot.collabTasks)}` +
    `,"themeSpec":${stringifyCollectionRef(snapshot.themeSpec, '{}')}` +
    `,"staffDispatches":${stringifyCollectionRef(snapshot.staffDispatches)}` +
    `,"restockOrders":${stringifyCollectionRef(snapshot.restockOrders)}` +
    `,"serverNow":${JSON.stringify(serverNow)}` +
    `,"revision":${rev}}`;
  await writeBufferToHandle(handle, Buffer.from(tailStr, 'utf-8'));
}

async function cleanupCompactedWalFilesAsync(compactedGen: number): Promise<void> {
  let entries: string[];
  try {
    entries = await fs.promises.readdir(activeDataDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
      recordPersistenceError('wal_cleanup', err, activeDataDir);
    }
    return;
  }

  for (let i = 0; i < entries.length; i++) {
    const name = entries[i];
    let shouldUnlink = false;
    if (name === LEGACY_WAL_FILE_NAME) {
      shouldUnlink = true;
    } else {
      const match = WAL_FILE_PATTERN.exec(name);
      if (match) {
        const gen = Number.parseInt(match[1], 10);
        if (Number.isSafeInteger(gen) && gen <= compactedGen) {
          shouldUnlink = true;
        }
      }
    }
    if (!shouldUnlink) continue;
    const targetPath = assertInsideDataDir(path.join(activeDataDir, name));
    try {
      await fs.promises.unlink(targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== 'ENOENT') {
        recordPersistenceError('wal_cleanup', err, targetPath);
      }
    }
  }
}

/**
 * Single-flight coalesced snapshot compaction with epoch-rotated WAL:
 * rotates to activeWalGen + 1 and resets walEntriesSinceCompaction BEFORE async disk I/O
 * so concurrent writes land safely in the next WAL generation with zero truncation race
 * and zero compaction storms, while chunked per-order fragment streaming keeps EL lag < 2 ms.
 */
async function runAsyncDiskFlush(): Promise<void> {
  if (diskFlushing) return;
  diskFlushing = true;
  let hadError = false;
  try {
    while (diskDirty && memoryDb) {
      const compactStart = performance.now();
      diskDirty = false;
      const snapshotToPersist = memoryDb;
      const snapshotRev = snapshotToPersist.revision ?? currentRevision;

      // Atomic epoch rotation BEFORE any async yield: all concurrent new writes land in activeWalGen + 1
      const compactedGen = activeWalGen;
      activeWalGen += 1;
      walEntriesSinceCompaction = 0;

      await ensureDataDirAsync();
      flushSeq += 1;
      const tmpFile = assertInsideDataDir(
        path.join(activeDataDir, `heshiliu-db.${process.pid}.${flushSeq}.tmp`),
      );
      const safeDbFile = assertInsideDataDir(getDbFilePath());

      let tmpHandle: fs.promises.FileHandle | null = null;
      try {
        tmpHandle = await fs.promises.open(tmpFile, 'w');
        await writeSnapshotToHandleAsync(tmpHandle, snapshotToPersist, snapshotRev);
        await tmpHandle.datasync();
      } catch (err) {
        recordPersistenceError('snapshot_write', err, tmpFile);
        if (tmpHandle) {
          await tmpHandle.close().catch(() => {});
          tmpHandle = null;
        }
        await fs.promises.unlink(tmpFile).catch(() => {});
        diskDirty = true;
        hadError = true;
        break;
      }

      if (tmpHandle) {
        try {
          await tmpHandle.close();
        } catch (err) {
          recordPersistenceError('snapshot_write', err, tmpFile);
        }
        tmpHandle = null;
      }

      try {
        await renameWithRetry(tmpFile, safeDbFile);
      } catch (err) {
        recordPersistenceError('snapshot_write', err, safeDbFile);
        await fs.promises.unlink(tmpFile).catch(() => {});
        diskDirty = true;
        hadError = true;
        break;
      }

      // Snapshot is now durably committed on disk: advance watermark, close old WAL handle if <= compactedGen, and unlink old WAL files
      highestCompactedGen = Math.max(highestCompactedGen, compactedGen);
      compactionCount += 1;
      lastCompactionDurationMs = Math.round((performance.now() - compactStart) * 100) / 100;

      await withWalIoLock(async () => {
        dropPendingWalAtMost(compactedGen);
        if (openWalHandle !== null && openWalGen <= compactedGen) {
          await closeOpenWalHandleLocked();
        }
      });

      await cleanupCompactedWalFilesAsync(compactedGen);
    }
  } catch (err) {
    recordPersistenceError('snapshot_write', err, activeDataDir);
    diskDirty = true;
    hadError = true;
  } finally {
    diskFlushing = false;
    if (!hadError && diskDirty) {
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
 * Flushes all queued WAL writes and immediately runs fdatasync on the active WAL handle
 * without forcing a full snapshot compaction.
 */
export async function flushWalNow(): Promise<void> {
  let guard = 0;
  while (guard < 8) {
    guard += 1;
    const errorsBefore = persistenceErrorCount;
    if (pendingWalQueue.length > 0 || walFlushing) {
      const walWaiter = new Promise<void>((resolve) => {
        walFlushWaiters.push(resolve);
      });
      if (!walFlushing) {
        void runAsyncWalFlush();
      }
      await walWaiter;
    }
    if (walSyncTimer) {
      clearTimeout(walSyncTimer);
      walSyncTimer = null;
    }
    if (walSyncInFlight) {
      await walSyncInFlight;
    }
    if (openWalNeedsSync && openWalHandle) {
      await runWalGroupSync();
    }
    if (persistenceErrorCount > errorsBefore) {
      break;
    }
    if (pendingWalQueue.length === 0 && !walFlushing && !openWalNeedsSync && !walSyncInFlight) {
      break;
    }
  }
}

/**
 * Awaits completion of any queued WAL append + immediate fdatasync AND any scheduled/in-flight snapshot compaction.
 */
export async function flushPendingPersistence(): Promise<void> {
  await flushWalNow();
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
  // Sync any WAL writes that arrived concurrently with compaction
  if (pendingWalQueue.length > 0 || openWalNeedsSync || walFlushing || walSyncInFlight) {
    await flushWalNow();
  }
}

/**
 * Backward-compatible alias for flushPendingPersistence (used by existing tests & callers).
 */
export async function flushDbNow(): Promise<void> {
  await flushPendingPersistence();
}

function cleanupCompactedWalFilesSync(compactedGen: number): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(activeDataDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
      recordPersistenceError('wal_cleanup', err, activeDataDir);
    }
    return;
  }
  for (let i = 0; i < entries.length; i++) {
    const name = entries[i];
    let shouldUnlink = false;
    if (name === LEGACY_WAL_FILE_NAME) {
      shouldUnlink = true;
    } else {
      const match = WAL_FILE_PATTERN.exec(name);
      if (match) {
        const gen = Number.parseInt(match[1], 10);
        if (Number.isSafeInteger(gen) && gen <= compactedGen) {
          shouldUnlink = true;
        }
      }
    }
    if (!shouldUnlink) continue;
    const targetPath = assertInsideDataDir(path.join(activeDataDir, name));
    try {
      fs.unlinkSync(targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      // On Windows, an active async FileHandle being closed on shutdown may briefly hold EBUSY/EPERM
      if (code !== 'ENOENT' && code !== 'EBUSY' && code !== 'EPERM') {
        recordPersistenceError('wal_cleanup', err, targetPath);
      }
    }
  }
}

/**
 * Synchronous atomic flush reserved strictly for graceful shutdown (SIGTERM/SIGINT/beforeExit).
 */
export function flushDbSync(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (walSyncTimer) {
    clearTimeout(walSyncTimer);
    walSyncTimer = null;
  }
  if (!memoryDb) return;
  const needsCompact =
    diskDirty ||
    pendingWalQueue.length > 0 ||
    walEntriesSinceCompaction > 0 ||
    openWalNeedsSync;
  if (!needsCompact) return;
  let tmpFile = '';
  try {
    ensureDataDirSync();
    flushSeq += 1;
    tmpFile = assertInsideDataDir(
      path.join(activeDataDir, `heshiliu-db.sync.${process.pid}.${flushSeq}.tmp`),
    );
    const safeDbFile = assertInsideDataDir(getDbFilePath());
    const cachedBoot = endpointCache.get('bootstrap');
    const payloadBuf =
      cachedBoot && cachedBoot.snapshotRev === memoryDb.revision
        ? cachedBoot.jsonBuffer
        : Buffer.from(
            serializeSnapshotFast(memoryDb, memoryDb.revision ?? currentRevision),
            'utf-8',
          );
    const fd = fs.openSync(tmpFile, 'w');
    try {
      fs.writeFileSync(fd, payloadBuf);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, safeDbFile);

    const compactedGen = activeWalGen;
    activeWalGen += 1;
    highestCompactedGen = Math.max(highestCompactedGen, compactedGen);
    diskDirty = false;
    pendingWalQueue = [];
    walEntriesSinceCompaction = 0;
    openWalNeedsSync = false;
    compactionCount += 1;

    if (openWalHandle && openWalGen <= compactedGen) {
      try {
        if (typeof openWalHandle.fd === 'number' && openWalHandle.fd >= 0) {
          fs.ftruncateSync(openWalHandle.fd, 0);
          fs.fsyncSync(openWalHandle.fd);
        }
      } catch {
        // Handle may already be closing asynchronously
      }
      void withWalIoLock(() => closeOpenWalHandleLocked());
    }
    cleanupCompactedWalFilesSync(compactedGen);
  } catch (err) {
    recordPersistenceError('snapshot_sync', err, tmpFile || getDbFilePath());
    if (tmpFile) {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // Ignore orphan cleanup error
      }
    }
  }
}

/**
 * O(N + K) indexed collection accumulator for startup WAL replay.
 * Uses signed integer slots (idx >= 0 => baseList[idx], idx < 0 => prependedReversed[~idx])
 * to eliminate per-item wrapper allocations while preserving exact applySnapshotDeltaPatch order.
 */
class IndexedCollection<T extends { id: string }> {
  private baseList: Array<T | null>;
  private prependedReversed: Array<T | null> = [];
  private locById = new Map<string, number>();
  private deletedCount = 0;

  constructor(initial: readonly T[]) {
    const len = initial.length;
    this.baseList = initial.slice();
    for (let i = 0; i < len; i++) {
      this.locById.set(initial[i].id, i);
    }
  }

  upsert(item: T): void {
    const existing = this.locById.get(item.id);
    if (existing !== undefined) {
      if (existing >= 0) {
        this.baseList[existing] = item;
      } else {
        this.prependedReversed[~existing] = item;
      }
      return;
    }
    const idx = this.prependedReversed.length;
    this.prependedReversed.push(item);
    this.locById.set(item.id, ~idx);
  }

  upsertBatch(items: readonly T[]): void {
    if (items.length === 0) return;
    const toPrepend: T[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const existing = this.locById.get(item.id);
      if (existing !== undefined) {
        if (existing >= 0) {
          this.baseList[existing] = item;
        } else {
          this.prependedReversed[~existing] = item;
        }
      } else {
        toPrepend.push(item);
      }
    }
    for (let i = toPrepend.length - 1; i >= 0; i--) {
      const item = toPrepend[i];
      if (this.locById.has(item.id)) continue;
      const idx = this.prependedReversed.length;
      this.prependedReversed.push(item);
      this.locById.set(item.id, ~idx);
    }
  }

  deleteById(id: string): void {
    const existing = this.locById.get(id);
    if (existing === undefined) return;
    if (existing >= 0) {
      this.baseList[existing] = null;
    } else {
      this.prependedReversed[~existing] = null;
    }
    this.locById.delete(id);
    this.deletedCount += 1;
  }

  materialize(): T[] {
    const prepLen = this.prependedReversed.length;
    const baseLen = this.baseList.length;
    if (this.deletedCount === 0) {
      const result = new Array<T>(prepLen + baseLen);
      let out = 0;
      for (let i = prepLen - 1; i >= 0; i--) {
        result[out++] = this.prependedReversed[i] as T;
      }
      for (let i = 0; i < baseLen; i++) {
        result[out++] = this.baseList[i] as T;
      }
      return result;
    }
    const result: T[] = [];
    for (let i = prepLen - 1; i >= 0; i--) {
      const item = this.prependedReversed[i];
      if (item !== null) result.push(item);
    }
    for (let i = 0; i < baseLen; i++) {
      const item = this.baseList[i];
      if (item !== null) result.push(item);
    }
    return result;
  }
}

function discoverWalFilesSync(): Array<{ gen: number; filePath: string }> {
  let entries: string[];
  try {
    entries = fs.readdirSync(activeDataDir);
  } catch {
    return [];
  }
  const files: Array<{ gen: number; filePath: string }> = [];
  for (let i = 0; i < entries.length; i++) {
    const name = entries[i];
    if (name === LEGACY_WAL_FILE_NAME) {
      files.push({
        gen: 0,
        filePath: assertInsideDataDir(getLegacyWalFilePath()),
      });
      continue;
    }
    const match = WAL_FILE_PATTERN.exec(name);
    if (match) {
      const gen = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(gen) && gen > 0) {
        files.push({
          gen,
          filePath: assertInsideDataDir(path.join(activeDataDir, name)),
        });
      }
    }
  }
  files.sort((a, b) => a.gen - b.gen);
  return files;
}

function replayWalEntriesSync(base: AdminSnapshot): {
  snapshot: AdminSnapshot;
  replayed: number;
  maxGen: number;
} {
  const startMs = performance.now();
  const walFiles = discoverWalFilesSync();
  if (walFiles.length === 0) {
    lastReplayedWalEntries = 0;
    lastReplayDurationMs = Math.round((performance.now() - startMs) * 100) / 100;
    return { snapshot: base, replayed: 0, maxGen: 0 };
  }

  let maxGen = 0;
  let highestRev = base.revision ?? 0;
  let lastServerNow = base.serverNow;
  let replayed = 0;

  // Lazily build O(1) index maps ONLY for collections actually touched by WAL entries
  let storesIdx: IndexedCollection<StoreProfile> | null = null;
  let dishesIdx: IndexedCollection<AdminDish> | null = null;
  let ordersIdx: IndexedCollection<AdminOrder> | null = null;
  let membersIdx: IndexedCollection<MemberRecord> | null = null;
  let signageIdx: IndexedCollection<SignageBoard> | null = null;
  let collabIdx: IndexedCollection<CollabTask> | null = null;
  let nextStaffDispatches = base.staffDispatches;
  let nextRestockOrders = base.restockOrders;
  let nextThemeSpec = base.themeSpec;
  let staffDispatchesChanged = false;
  let restockOrdersChanged = false;
  let themeSpecChanged = false;

  for (let f = 0; f < walFiles.length; f++) {
    const { gen, filePath } = walFiles[f];
    if (gen > maxGen) maxGen = gen;

    let rawWal: string;
    try {
      rawWal = fs.readFileSync(filePath, 'utf-8');
    } catch (err) {
      recordPersistenceError('wal_replay', err, filePath);
      continue;
    }
    if (rawWal.length === 0) continue;

    let pos = 0;
    let lineNo = 0;
    const rawLen = rawWal.length;
    while (pos < rawLen) {
      let nl = rawWal.indexOf('\n', pos);
      if (nl === -1) nl = rawLen;
      lineNo += 1;
      const line = rawWal.slice(pos, nl).trim();
      pos = nl + 1;
      if (!line) continue;
      let rec: {
        rev?: number;
        serverNow?: string;
        patch?: SnapshotDeltaPatch;
      };
      try {
        rec = JSON.parse(line) as {
          rev?: number;
          serverNow?: string;
          patch?: SnapshotDeltaPatch;
        };
      } catch (err) {
        // Skip partial/corrupted trailing WAL line safely while logging structured warning
        recordPersistenceError('wal_replay', err, `${filePath}:${lineNo}`);
        continue;
      }

      if (
        typeof rec.rev === 'number' &&
        rec.rev > highestRev &&
        rec.patch &&
        !rec.patch.fullReset
      ) {
        const patch = rec.patch;
        if (patch.storeUpsert) {
          storesIdx ??= new IndexedCollection(base.stores);
          storesIdx.upsert(patch.storeUpsert);
        }
        if (patch.staffDispatches) {
          nextStaffDispatches = patch.staffDispatches;
          staffDispatchesChanged = true;
        }
        if (patch.restockOrders) {
          nextRestockOrders = patch.restockOrders;
          restockOrdersChanged = true;
        }
        if (patch.dishUpsert) {
          dishesIdx ??= new IndexedCollection(base.dishes);
          dishesIdx.upsert(patch.dishUpsert);
        }
        if (patch.dishesUpsert && patch.dishesUpsert.length > 0) {
          dishesIdx ??= new IndexedCollection(base.dishes);
          dishesIdx.upsertBatch(patch.dishesUpsert);
        }
        if (patch.dishDeleteId) {
          dishesIdx ??= new IndexedCollection(base.dishes);
          dishesIdx.deleteById(patch.dishDeleteId);
        }
        if (patch.orderUpsert) {
          ordersIdx ??= new IndexedCollection(base.orders);
          ordersIdx.upsert(patch.orderUpsert);
        }
        if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
          ordersIdx ??= new IndexedCollection(base.orders);
          ordersIdx.upsertBatch(patch.ordersUpsert);
        }
        if (patch.evictedOrderIds && patch.evictedOrderIds.length > 0) {
          ordersIdx ??= new IndexedCollection(base.orders);
          for (let i = 0; i < patch.evictedOrderIds.length; i++) {
            ordersIdx.deleteById(patch.evictedOrderIds[i]);
          }
        }
        if (patch.memberUpsert) {
          membersIdx ??= new IndexedCollection(base.members);
          membersIdx.upsert(patch.memberUpsert);
        }
        if (patch.signageUpsert) {
          signageIdx ??= new IndexedCollection(base.signageBoards);
          signageIdx.upsert(patch.signageUpsert);
        }
        if (patch.collabTaskUpsert) {
          collabIdx ??= new IndexedCollection(base.collabTasks);
          collabIdx.upsert(patch.collabTaskUpsert);
        }
        if (patch.themeSpec) {
          nextThemeSpec = patch.themeSpec;
          themeSpecChanged = true;
        }
        highestRev = rec.rev;
        if (rec.rev > currentRevision) {
          currentRevision = rec.rev;
        }
        if (rec.serverNow) {
          lastServerNow = rec.serverNow;
        }
        replayed += 1;
      }
    }
  }

  lastReplayedWalEntries = replayed;
  lastReplayDurationMs = Math.round((performance.now() - startMs) * 100) / 100;

  if (replayed === 0) {
    return { snapshot: base, replayed: 0, maxGen };
  }

  const nextSnapshot: AdminSnapshot = {
    ...base,
    ...(storesIdx ? { stores: storesIdx.materialize() } : {}),
    ...(dishesIdx ? { dishes: dishesIdx.materialize() } : {}),
    ...(ordersIdx ? { orders: ordersIdx.materialize() } : {}),
    ...(membersIdx ? { members: membersIdx.materialize() } : {}),
    ...(signageIdx ? { signageBoards: signageIdx.materialize() } : {}),
    ...(collabIdx ? { collabTasks: collabIdx.materialize() } : {}),
    ...(staffDispatchesChanged ? { staffDispatches: nextStaffDispatches } : {}),
    ...(restockOrdersChanged ? { restockOrders: nextRestockOrders } : {}),
    ...(themeSpecChanged ? { themeSpec: nextThemeSpec } : {}),
    revision: highestRev,
    ...(lastServerNow ? { serverNow: lastServerNow } : {}),
  };

  return { snapshot: nextSnapshot, replayed, maxGen };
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
    const safeDbFile = assertInsideDataDir(getDbFilePath());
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
        const { snapshot: replayedSnap, replayed, maxGen } = replayWalEntriesSync(hydrated);
        activeWalGen = Math.max(1, maxGen + 1);
        highestCompactedGen = 0;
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
  } catch (err) {
    recordPersistenceError('snapshot_load', err, getDbFilePath());
  }
  usedSeedFallback = true;
  activeWalGen = 1;
  highestCompactedGen = 0;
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

/**
 * Isolated test / lifecycle helper: cleanly shuts down open WAL handles, cancels timers,
 * resets in-memory state/counters, and optionally redirects persistence to an isolated temp directory.
 * Passing flushFirst: false simulates a sudden process crash without running graceful flushDbSync().
 */
export async function resetStoreRuntimeForTest(options: {
  dataDir?: string;
  flushFirst?: boolean;
} = {}): Promise<void> {
  if (options.flushFirst) {
    await flushPendingPersistence();
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (walSyncTimer) {
    clearTimeout(walSyncTimer);
    walSyncTimer = null;
  }
  if (walSyncInFlight) {
    await walSyncInFlight.catch(() => {});
  }
  if (diskFlushing) {
    await new Promise<void>((resolve) => {
      flushWaiters.push(resolve);
    });
  }
  if (walFlushing) {
    await new Promise<void>((resolve) => {
      walFlushWaiters.push(resolve);
    });
  }
  await withWalIoLock(() => closeOpenWalHandleLocked());

  if (options.dataDir) {
    activeDataDir = path.resolve(options.dataDir);
  }
  dataDirReady = false;
  memoryDb = null;
  incrementalState = null;
  currentRevision = 1;
  loadedFromDisk = false;
  usedSeedFallback = false;
  orderSeqCounter = 0;

  activeWalGen = 1;
  highestCompactedGen = 0;
  walEntriesSinceCompaction = 0;
  pendingWalQueue = [];
  walFlushing = false;
  walFlushWaiters = [];
  diskDirty = false;
  diskFlushing = false;
  flushWaiters = [];

  compactionCount = 0;
  walWriteBatches = 0;
  walSyncCount = 0;
  lastReplayedWalEntries = 0;
  lastReplayDurationMs = 0;
  lastCompactionDurationMs = 0;
  clearLastPersistenceError();

  endpointCache.clear();
  bootstrapInlineScriptCache = null;
  ssrShellCache = null;
  yanhuExportCache = null;
  syncAllDomainRevs(1);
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

  // Pre-warm the thin SSR bootstrap (and SSR shell) at write time so the first post-write
  // GET / serves from already-serialized buffers instead of paying bundle projection cold.
  try {
    getBootstrapInlineScript();
    getSsrShellHtml();
  } catch {
    // Pre-warm is best-effort only; GET / rebuilds lazily on demand if this ever fails.
  }

  // Pre-warm per-order JSON fragment cache in O(1) so subsequent compactions & reads never re-stringify unchanged orders
  if (patch?.orderUpsert) {
    stringifyItemCached(patch.orderUpsert);
  } else if (patch?.ordersUpsert && patch.ordersUpsert.length > 0 && patch.ordersUpsert.length <= 64) {
    for (let i = 0; i < patch.ordersUpsert.length; i++) {
      stringifyItemCached(patch.ordersUpsert[i]);
    }
  }

  // Append-only O(1) epoch-rotated WAL for delta mutations; full compaction only on reset or threshold
  if (patch && !patch.fullReset) {
    enqueueWalRecord(currentRevision, serverNow, patch);
  } else {
    activeWalGen += 1;
    walEntriesSinceCompaction = 0;
    pendingWalQueue = [];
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
    const jsonBuffer = Buffer.from(buildJsonString(), 'utf-8');
    entry = {
      domainRev,
      snapshotRev: currentRevision,
      etag,
      jsonBuffer,
      gzipBuffer: null,
      brBuffer: null,
      gzipPromise: null,
      brPromise: null,
    };
  }
  // Refresh LRU order, then cap total entries so parameterized queries cannot grow the cache unboundedly
  endpointCache.delete(cacheKey);
  endpointCache.set(cacheKey, entry);
  while (endpointCache.size > MAX_ENDPOINT_CACHE_ENTRIES) {
    const oldestKey = endpointCache.keys().next().value;
    if (oldestKey === undefined || oldestKey === cacheKey) break;
    endpointCache.delete(oldestKey);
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
  metric: 'portions' | 'orders' = 'portions',
): string {
  ensureLoaded();
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);
  const metricSuffix = metric === 'orders' ? '-orders' : '';
  return `W/"${dbInstanceToken}-ov-${domainRevs.overview}-${storeFilter}-${clampedThreshold}${metricSuffix}"`;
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

const VALID_STORE_IDS = new Set<StoreId>([
  'zigong-yan',
  'wenjiang-yazhouwan',
  'wenjiang-yuanzi',
  'wenjiang-shiliujing',
  'zigong-shiliujing',
]);

const ACTIVE_ORDER_STATUSES = new Set<OrderStatus>(['待接单', '炒制中', '待取餐']);
const VALID_ORDER_STATUSES = new Set<OrderStatus>([
  '待接单',
  '炒制中',
  '待取餐',
  '已完成',
  '已取消',
]);

/**
 * Builds the thin SSR bootstrap: no dishes (deferred to /api/v1/dishes), no yesterdayOrders,
 * no 2,000-order dump — only active orders (topped up with newest terminal orders to 30)
 * plus the fully precomputed 'all' overview bundle.
 */
function buildThinBootstrap(loaded: AdminSnapshot): ThinAdminBootstrap {
  const inc = ensureIncrementalState(loaded);
  const orders = loaded.orders ?? [];

  const selectedIds = new Set<string>();
  for (let i = 0; i < orders.length; i++) {
    if (ACTIVE_ORDER_STATUSES.has(orders[i].status)) {
      selectedIds.add(orders[i].id);
    }
  }
  if (selectedIds.size < 30 && orders.length >= 30) {
    for (let i = 0; i < orders.length && selectedIds.size < 30; i++) {
      if (!ACTIVE_ORDER_STATUSES.has(orders[i].status)) {
        selectedIds.add(orders[i].id);
      }
    }
  }
  const activeOrders = orders.filter((o) => selectedIds.has(o.id));

  return {
    revision: currentRevision,
    serverNow: loaded.serverNow || new Date().toISOString(),
    stores: loaded.stores,
    dishes: [],
    dishesDeferred: true,
    members: loaded.members,
    signageBoards: loaded.signageBoards,
    collabTasks: loaded.collabTasks,
    restockOrders: loaded.restockOrders ?? [],
    staffDispatches: loaded.staffDispatches ?? [],
    themeSpec: loaded.themeSpec,
    activeOrders,
    ordersTotalCount: orders.length,
    ordersHasMore: activeOrders.length < orders.length,
    ordersNextCursor: activeOrders.length < orders.length ? String(activeOrders.length) : null,
    precomputedAll: projectCompleteOverviewBundle(inc, loaded, 'all', Date.now(), DEFAULT_OVERLOAD_THRESHOLD_PCT, 'portions', {
      includeDishSalesTrends: false,
      forecastSlotHours: [],
    }),
  };
}

export function getThinBootstrapEtag(): string {
  ensureLoaded();
  return `W/"${dbInstanceToken}-thin-${currentRevision}"`;
}

function ensureThinBootstrapEntry(): SerializedEndpointEntry {
  const loaded = ensureLoaded();
  return getOrBuildEndpointEntry(
    'bootstrap-thin',
    currentRevision,
    `W/"${dbInstanceToken}-thin-${currentRevision}"`,
    () => JSON.stringify(buildThinBootstrap(loaded)),
  );
}

export async function getSerializedThinBootstrapAsync(
  acceptEncoding: PrecompressedEncoding,
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const entry = ensureThinBootstrapEntry();
  return encodeEntryAsync(entry, acceptEncoding);
}

/**
 * Server-side Materialized Overview Projection.
 * - Explicit `metric` ('portions' | 'orders', as always passed by the HTTP route):
 *   returns the full OverviewPrecomputedBundle from projectCompleteOverviewBundle.
 * - Omitted `metric` (legacy direct callers): keeps the compact projection shape
 *   (< 4 KB br) that existing unit tests assert on.
 */
export async function getSerializedOverviewViewAsync(
  storeFilter: StoreId | 'all',
  overloadThresholdPct: number,
  encoding: PrecompressedEncoding,
  metric?: 'portions' | 'orders',
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const loaded = ensureLoaded();
  const inc = ensureIncrementalState(loaded);
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);

  if (metric !== undefined) {
    const cacheKey = `overview:${storeFilter}:${clampedThreshold}:${metric}`;
    const etag = getOverviewViewEtag(storeFilter, clampedThreshold, metric);
    const entry = getOrBuildEndpointEntry(cacheKey, domainRevs.overview, etag, () =>
      JSON.stringify(
        projectCompleteOverviewBundle(inc, loaded, storeFilter, Date.now(), clampedThreshold, metric),
      ),
    );
    return encodeEntryAsync(entry, encoding);
  }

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

export function queryPaginatedOrders(params: {
  storeId?: string;
  status?: string;
  diningType?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}): PaginatedOrdersResponse {
  const loaded = ensureLoaded();
  const inc = ensureIncrementalState(loaded);

  const storeFilter: StoreId | 'all' =
    params.storeId === 'all' || (params.storeId !== undefined && VALID_STORE_IDS.has(params.storeId as StoreId))
      ? (params.storeId as StoreId | 'all')
      : 'all';

  const statusParam = params.status;
  const diningType =
    params.diningType === '堂食' || params.diningType === '自提' ? params.diningType : undefined;
  const q = (params.q ?? '').trim().toLowerCase();

  const rawLimit = params.limit === undefined ? 30 : params.limit;
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 30;

  const rawCursor = params.cursor === undefined ? 0 : Number.parseInt(params.cursor, 10);
  const cursor = Number.isFinite(rawCursor) && rawCursor > 0 ? rawCursor : 0;

  const filtered = (loaded.orders ?? []).filter((order) => {
    if (storeFilter !== 'all' && order.storeId !== storeFilter) return false;
    if (statusParam === 'active') {
      if (!ACTIVE_ORDER_STATUSES.has(order.status)) return false;
    } else if (statusParam && statusParam !== 'all' && VALID_ORDER_STATUSES.has(statusParam as OrderStatus)) {
      if (order.status !== statusParam) return false;
    }
    if (diningType !== undefined && order.diningType !== diningType) return false;
    if (q.length > 0) {
      const haystacks = [
        order.id,
        order.guestName,
        order.tableOrCode,
        order.storeName,
        order.note ?? '',
      ];
      let matched = false;
      for (let i = 0; i < haystacks.length; i++) {
        if (haystacks[i].toLowerCase().includes(q)) {
          matched = true;
          break;
        }
      }
      if (!matched) {
        for (let i = 0; i < order.items.length; i++) {
          if (order.items[i].name.toLowerCase().includes(q)) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) return false;
    }
    return true;
  });

  const items = filtered.slice(cursor, cursor + limit);
  const totalCount = filtered.length;
  const hasMore = cursor + items.length < totalCount;

  return {
    revision: currentRevision,
    serverNow: loaded.serverNow || new Date().toISOString(),
    items,
    totalCount,
    hasMore,
    nextCursor: hasMore ? String(cursor + items.length) : null,
    distribution: projectIncrementalOrderStatusDistribution(inc, storeFilter),
  };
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
        return `{"orders":${stringifyOrdersRef(loaded.orders)}}`;
      case 'members':
        return `{"members":${stringifyCollectionRef(loaded.members)}}`;
      case 'theme-spec':
        return `{"themeSpec":${stringifyCollectionRef(loaded.themeSpec, '{}')}}`;
      case 'export-yanhu':
        return JSON.stringify(buildYanhuExportPayload(loaded));
      case 'dishes': {
        if (storeIdFilter && storeIdFilter !== 'all') {
          const list = loaded.dishes.filter((d) => d.storeId === storeIdFilter);
          return `{"dishes":${JSON.stringify(list)},"revision":${currentRevision}}`;
        }
        return `{"dishes":${stringifyCollectionRef(loaded.dishes)},"revision":${currentRevision}}`;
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
        return `{"orders":${stringifyOrdersRef(loaded.orders)}}`;
      case 'members':
        return `{"members":${stringifyCollectionRef(loaded.members)}}`;
      case 'theme-spec':
        return `{"themeSpec":${stringifyCollectionRef(loaded.themeSpec, '{}')}}`;
      case 'export-yanhu':
        return JSON.stringify(buildYanhuExportPayload(loaded));
      case 'dishes': {
        if (storeIdFilter && storeIdFilter !== 'all') {
          const list = loaded.dishes.filter((d) => d.storeId === storeIdFilter);
          return `{"dishes":${JSON.stringify(list)},"revision":${currentRevision}}`;
        }
        return `{"dishes":${stringifyCollectionRef(loaded.dishes)},"revision":${currentRevision}}`;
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
 * Emits an XSS-safe <script id="__HSL_BOOT__" type="application/json"> payload carrying the
 * ThinAdminBootstrap (dishes deferred, active orders + precomputed overview only).
 * Browsers skip JS AST parsing for type="application/json" and decode via fast native JSON.parse.
 */
export function getBootstrapInlineScript(): string {
  if (bootstrapInlineScriptCache && bootstrapInlineScriptCache.revision === currentRevision) {
    return bootstrapInlineScriptCache.script;
  }
  const entry = ensureThinBootstrapEntry();
  const safeJson = entry.jsonBuffer
    .toString('utf-8')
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
