import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  applyDeltaToIncrementalAnalytics,
  applySnapshotDeltaPatch,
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

// ---------------------------------------------------------------------------
// Persistence: Node 24 built-in node:sqlite (DatabaseSync, zero dependencies)
// Replaces the hand-written JSON snapshot + NDJSON WAL. Legacy
// heshiliu-db.json (+ legacy WAL files) are migrated losslessly on first
// open into heshiliu.db; afterwards SQLite is the only store.
// ---------------------------------------------------------------------------

type DatabaseSyncCtor = typeof import('node:sqlite').DatabaseSync;
let cachedDatabaseSyncCtor: DatabaseSyncCtor | null = null;
function loadDatabaseSyncCtor(): DatabaseSyncCtor {
  if (cachedDatabaseSyncCtor) return cachedDatabaseSyncCtor;
  const major = Number.parseInt(String(process.versions.node ?? '').split('.')[0], 10);
  if (!Number.isFinite(major) || major < 22) {
    throw new Error(
      `node:sqlite requires Node >= 22 (detected ${process.versions.node}); this server requires Node >= 24`,
    );
  }
  const mod = requireFromStoreDb('node:sqlite') as typeof import('node:sqlite');
  cachedDatabaseSyncCtor = mod.DatabaseSync;
  return cachedDatabaseSyncCtor;
}

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

let activeDataDir = path.resolve(process.env.HSL_DATA_DIR || path.join(process.cwd(), '.data'));
const SQLITE_FILE_NAME = 'heshiliu.db';
const DB_FILE_NAME = 'heshiliu-db.json';
const LEGACY_WAL_FILE_NAME = 'heshiliu-wal.ndjson';
const WAL_FILE_PATTERN = /^heshiliu-wal-(\d+)\.ndjson$/;

function getDbFilePath(): string {
  return path.join(activeDataDir, DB_FILE_NAME);
}

function getSqliteFilePath(): string {
  return path.join(activeDataDir, SQLITE_FILE_NAME);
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
let dbInstanceToken = crypto.randomBytes(6).toString('hex');
let loadedFromDisk = false;
let usedSeedFallback = false;
let orderSeqCounter = 0;

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_SAFE_ORDER_SEQ = Number.MAX_SAFE_INTEGER - 1_000_000;

// SQLite handle + prepared statements (lazily opened, single per process)
type SqliteDb = import('node:sqlite').DatabaseSync;
let sqliteDb: SqliteDb | null = null;
let orderSeqMax = 0;
let compactionCount = 0;
let walWriteBatches = 0;
let walSyncCount = 0;
let lastReplayedWalEntries = 0;
let lastReplayDurationMs = 0;
let lastCompactionDurationMs = 0;

export function getStoragePersistenceStats(): StoragePersistenceStats {
  return {
    compactionCount,
    walGen: 1,
    walEntriesSinceCompaction: 0,
    walWriteBatches,
    walSyncCount,
    lastReplayedWalEntries,
    lastReplayDurationMs,
    lastCompactionDurationMs,
    hasOpenWalHandle: sqliteDb !== null,
    lastError: getLastPersistenceError(),
  };
}

function ensureSqlite(): SqliteDb {
  if (sqliteDb) return sqliteDb;
  fs.mkdirSync(activeDataDir, { recursive: true });
  const Ctor = loadDatabaseSyncCtor();
  const db = new Ctor(assertInsideDataDir(getSqliteFilePath()));
  db.exec('PRAGMA busy_timeout = 5000;'); db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collections (
      name TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      seq INTEGER PRIMARY KEY,
      id TEXT UNIQUE NOT NULL,
      store_id TEXT,
      status TEXT,
      dining_type TEXT,
      payload TEXT NOT NULL,
      search_text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_orders_store_status_seq ON orders(store_id, status, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status_seq ON orders(status, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_store_seq ON orders(store_id, seq DESC);
  `);
  sqliteDb = db;
  return db;
}

function metaGet(key: string): string | null {
  if (!sqliteDb) return null;
  const row = sqliteDb.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? String(row.value) : null;
}

const COLLECTION_NAMES = [
  'stores',
  'dishes',
  'members',
  'signageBoards',
  'collabTasks',
  'themeSpec',
  'staffDispatches',
  'restockOrders',
  'yesterdayOrders',
] as const;

function collectionPayload(snap: AdminSnapshot, name: (typeof COLLECTION_NAMES)[number]): unknown {
  switch (name) {
    case 'stores': return snap.stores ?? [];
    case 'dishes': return snap.dishes ?? [];
    case 'members': return snap.members ?? [];
    case 'signageBoards': return snap.signageBoards ?? [];
    case 'collabTasks': return snap.collabTasks ?? [];
    case 'themeSpec': return snap.themeSpec ?? {};
    case 'staffDispatches': return snap.staffDispatches ?? [];
    case 'restockOrders': return snap.restockOrders ?? [];
    case 'yesterdayOrders': return snap.yesterdayOrders ?? [];
  }
}

function orderSearchText(o: AdminOrder): string {
  const parts = [
    o.id,
    o.guestName ?? '',
    o.tableOrCode ?? '',
    o.storeName ?? '',
    o.note ?? '',
    ...(o.items ?? []).map((i) => i.name ?? ''),
  ];
  return parts.join(' ').toLowerCase();
}

function writeCollection(db: SqliteDb, snap: AdminSnapshot, name: (typeof COLLECTION_NAMES)[number]): void {
  db.prepare('INSERT OR REPLACE INTO collections(name, payload) VALUES (?, ?)')
    .run(name, JSON.stringify(collectionPayload(snap, name)));
}

function writeAllCollections(db: SqliteDb, snap: AdminSnapshot): void {
  const stmt = db.prepare('INSERT OR REPLACE INTO collections(name, payload) VALUES (?, ?)');
  for (const name of COLLECTION_NAMES) {
    stmt.run(name, JSON.stringify(collectionPayload(snap, name)));
  }
}

function writeMeta(db: SqliteDb, revision: number, serverNow: string): void {
  const stmt = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)');
  stmt.run('initialized', '1');
  stmt.run('revision', String(revision));
  stmt.run('serverNow', serverNow);
  stmt.run('orderSeqMax', String(orderSeqMax));
}

function upsertOrderRow(db: SqliteDb, order: AdminOrder, seq?: number): void {
  let resolvedSeq = seq;
  if (resolvedSeq === undefined) {
    const existing = db.prepare('SELECT seq FROM orders WHERE id = ?').get(order.id);
    if (existing) {
      resolvedSeq = Number(existing.seq);
    } else {
      orderSeqMax += 1;
      resolvedSeq = orderSeqMax;
    }
  } else if (resolvedSeq > orderSeqMax) {
    orderSeqMax = resolvedSeq;
  }
  db.prepare(
    'INSERT OR REPLACE INTO orders(seq, id, store_id, status, dining_type, payload, search_text) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    resolvedSeq,
    order.id,
    order.storeId ?? null,
    order.status ?? null,
    order.diningType ?? null,
    JSON.stringify(order),
    orderSearchText(order),
  );
}

function hasStoredData(db: SqliteDb): boolean {
  return Boolean(db.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM meta)
    OR EXISTS (SELECT 1 FROM collections) OR EXISTS (SELECT 1 FROM orders)`).get());
}

function writeFullSnapshotToSqlite(snap: AdminSnapshot, revision: number, serverNow: string, initializing = false): void {
  const startMs = performance.now();
  const db = ensureSqlite();
  db.exec('BEGIN IMMEDIATE');
  try {
    // Another process may have initialized the store while we read legacy files.
    if (initializing && hasStoredData(db)) throw new Error('Store changed during initialization. Retry startup.');
    writeAllCollections(db, snap);
    db.prepare('DELETE FROM orders').run();
    const orders = snap.orders ?? [];
    // seq DESC mirrors the in-memory newest-first array order
    orderSeqMax = orders.length;
    const stmt = db.prepare(
      'INSERT INTO orders(seq, id, store_id, status, dining_type, payload, search_text) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      stmt.run(
        orders.length - i,
        o.id,
        o.storeId ?? null,
        o.status ?? null,
        o.diningType ?? null,
        JSON.stringify(o),
        orderSearchText(o),
      );
    }
    writeMeta(db, revision, serverNow);
    db.exec('COMMIT');
    compactionCount += 1;
    walWriteBatches += 1;
    lastCompactionDurationMs = Math.round((performance.now() - startMs) * 100) / 100;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function writePatchToSqlite(snap: AdminSnapshot, patch: SnapshotDeltaPatch, revision: number, serverNow: string): void {
  const db = ensureSqlite();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (patch.storeUpsert || patch.staffDispatches) writeCollection(db, snap, 'stores');
    if (patch.staffDispatches) writeCollection(db, snap, 'staffDispatches');
    if (
      patch.dishUpsert ||
      (patch.dishesUpsert && patch.dishesUpsert.length > 0) ||
      patch.dishDeleteId
    ) {
      writeCollection(db, snap, 'dishes');
    }
    if (patch.memberUpsert) writeCollection(db, snap, 'members');
    if (patch.signageUpsert) writeCollection(db, snap, 'signageBoards');
    if (patch.collabTaskUpsert) writeCollection(db, snap, 'collabTasks');
    if (patch.themeSpec) writeCollection(db, snap, 'themeSpec');
    if (patch.restockOrders) writeCollection(db, snap, 'restockOrders');
    if (patch.orderUpsert) upsertOrderRow(db, patch.orderUpsert);
    if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
      for (const o of patch.ordersUpsert) upsertOrderRow(db, o);
    }
    if (patch.evictedOrderIds && patch.evictedOrderIds.length > 0) {
      const stmt = db.prepare('DELETE FROM orders WHERE id = ?');
      for (const id of patch.evictedOrderIds) stmt.run(id);
    }
    writeMeta(db, revision, serverNow);
    db.exec('COMMIT');
    walWriteBatches += 1;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function loadSnapshotFromSqlite(): AdminSnapshot | null {
  const db = ensureSqlite();
  if (metaGet('initialized') !== '1') {
    if (hasStoredData(db)) throw new Error('SQLite data exists without a valid initialization marker');
    return null;
  }
  const collections = new Map<string, unknown>();
  const rows = db.prepare('SELECT name, payload FROM collections').all();
  for (const row of rows) {
    const name = String(row.name);
    const value = JSON.parse(String(row.payload));
    if (name === 'themeSpec' ? !value || typeof value !== 'object' || Array.isArray(value) : !Array.isArray(value)) {
      throw new Error('Invalid SQLite collection: ' + name);
    }
    collections.set(name, value);
  }
  if (!collections.has('stores') || !collections.has('dishes')) throw new Error('Missing core SQLite collections');
  const orderRows = db.prepare('SELECT id, payload FROM orders ORDER BY seq DESC').all();
  const orders: AdminOrder[] = [];
  for (const row of orderRows) {
    const order = JSON.parse(String(row.payload)) as AdminOrder;
    if (order?.id !== row.id || !Array.isArray(order.items)) throw new Error('Invalid SQLite order: ' + row.id);
    orders.push(order);
  }
  const revisionRaw = metaGet('revision');
  const revision = revisionRaw ? Number(revisionRaw) : undefined;
  orderSeqMax = Number(metaGet('orderSeqMax') ?? orders.length) || orders.length;
  const snap: AdminSnapshot = {
    stores: (collections.get('stores') as StoreProfile[]) ?? [],
    dishes: (collections.get('dishes') as AdminDish[]) ?? [],
    orders,
    yesterdayOrders: (collections.get('yesterdayOrders') as AdminOrder[]) ?? [],
    members: (collections.get('members') as MemberRecord[]) ?? [],
    signageBoards: (collections.get('signageBoards') as SignageBoard[]) ?? [],
    collabTasks: (collections.get('collabTasks') as CollabTask[]) ?? [],
    themeSpec: collections.get('themeSpec') as AdminSnapshot['themeSpec'],
    staffDispatches: (collections.get('staffDispatches') as AdminSnapshot['staffDispatches']) ?? [],
    restockOrders: (collections.get('restockOrders') as AdminSnapshot['restockOrders']) ?? [],
    revision: revision && Number.isFinite(revision) ? revision : 1,
    serverNow: metaGet('serverNow') ?? new Date().toISOString(),
  };
  return snap;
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

// Deferred (never synchronous) HTML cache warm-up: writes schedule a
// setImmediate pre-warm so the next GET / is a cache hit without the write
// path paying thin-bootstrap + SSR projection costs synchronously. GET /
// still computes lazily (single-flight per revision in server.ts) if it
// arrives before the scheduled warm-up runs.
let htmlPrewarmScheduled = false;
function scheduleHtmlPrewarm(): void {
  if (htmlPrewarmScheduled) return;
  htmlPrewarmScheduled = true;
  const scheduledRevision = currentRevision;
  const handle = setImmediate(() => {
    htmlPrewarmScheduled = false;
    if (currentRevision !== scheduledRevision) {
      scheduleHtmlPrewarm();
      return;
    }
    try {
      getSsrShellHtml();
      getBootstrapInlineScript();
    } catch {
      // Lazy GET / will retry; pre-warm failures must never break writes.
    }
  });
  handle.unref?.();
}

// WeakMap per-collection / per-item JSON fragment caches
const collectionJsonCache = new WeakMap<object, string>();
const itemJsonCache = new WeakMap<object, string>();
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

function normalizeLoadedSnapshot(parsed: AdminSnapshot): AdminSnapshot {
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

  const stores =
    needsKitchenCapacityBackfill && initialSeed
      ? parsed.stores.map((s) => ({
          ...s,
          kitchenCapacity:
            typeof s.kitchenCapacity === 'number' && s.kitchenCapacity > 0
              ? s.kitchenCapacity
              : (initialSeed.stores.find((x) => x.id === s.id)?.kitchenCapacity ?? 8),
        }))
      : parsed.stores;

  const yesterdayOrders =
    needsYesterdayOrdersBackfill && initialSeed ? initialSeed.yesterdayOrders : parsed.yesterdayOrders ?? [];

  let orders = Array.isArray(parsed.orders) ? parsed.orders : [];
  let migrated = false;
  for (let i = 0; i < orders.length; i++) {
    if ((orders[i].status as string) === '已出菜') {
      migrated = true;
      break;
    }
  }
  if (migrated) {
    orders = orders.map((o) => ((o.status as string) === '已出菜' ? { ...o, status: '待取餐' as OrderStatus } : o));
  }

  return {
    ...parsed,
    stores,
    yesterdayOrders,
    orders,
    staffDispatches: Array.isArray(parsed.staffDispatches) ? parsed.staffDispatches : [],
    restockOrders: Array.isArray(parsed.restockOrders) ? parsed.restockOrders : [],
    members: Array.isArray(parsed.members) ? parsed.members : [],
    signageBoards: Array.isArray(parsed.signageBoards) ? parsed.signageBoards : [],
    collabTasks: Array.isArray(parsed.collabTasks) ? parsed.collabTasks : [],
  };
}

/**
 * One-time lossless migration from the legacy JSON snapshot + NDJSON WAL
 * files (`heshiliu-db.json`, `heshiliu-wal.ndjson`, `heshiliu-wal-*.ndjson`)
 * into SQLite. WAL entries are replayed in generation order through the
 * shared applySnapshotDeltaPatch semantics.
 */
function migrateLegacySnapshot(): AdminSnapshot | null {
  const safeDbFile = assertInsideDataDir(getDbFilePath());
  const walFiles: Array<{ gen: number; filePath: string }> = [];
  const entries = fs.readdirSync(activeDataDir);
  for (const name of entries) {
    if (name === LEGACY_WAL_FILE_NAME) {
      walFiles.push({ gen: 0, filePath: assertInsideDataDir(path.join(activeDataDir, name)) });
      continue;
    }
    const match = WAL_FILE_PATTERN.exec(name);
    if (match) {
      const gen = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(gen) && gen > 0) {
        walFiles.push({ gen, filePath: assertInsideDataDir(path.join(activeDataDir, name)) });
      }
    }
  }
  walFiles.sort((a, b) => a.gen - b.gen);

  if (!entries.includes(DB_FILE_NAME)) {
    if (walFiles.some(({ filePath }) => fs.statSync(filePath).size > 0)) {
      throw new Error('Legacy WAL exists without its snapshot');
    }
    return null;
  }
  const startMs = performance.now();
  const parsed = JSON.parse(fs.readFileSync(safeDbFile, 'utf-8')) as AdminSnapshot;
  if (!parsed || !Array.isArray(parsed.stores) || !Array.isArray(parsed.dishes) || !Array.isArray(parsed.orders)) {
    throw new Error('Invalid legacy snapshot');
  }
  let snapshot = normalizeLoadedSnapshot(parsed);

  let replayed = 0;
  for (const { filePath } of walFiles) {
    let rawWal: string;
    try {
      rawWal = fs.readFileSync(filePath, 'utf-8');
    } catch (err) {
      recordPersistenceError('wal_replay', err, filePath);
      throw err;
    }
    for (const line of rawWal.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec: { rev?: number; serverNow?: string; patch?: SnapshotDeltaPatch };
      try {
        rec = JSON.parse(trimmed) as { rev?: number; serverNow?: string; patch?: SnapshotDeltaPatch };
      } catch (err) {
        recordPersistenceError('wal_replay', err, filePath);
        throw err;
      }
      if (typeof rec?.rev !== 'number' || !Number.isSafeInteger(rec.rev)) throw new Error('Invalid WAL revision');
      if (rec.rev <= (snapshot.revision ?? 0)) continue;
      if (!rec.patch || typeof rec.patch !== 'object' || Array.isArray(rec.patch) || rec.patch.fullReset ||
          (snapshot.revision !== undefined && rec.rev !== snapshot.revision + 1)) {
        throw new Error('Incomplete legacy WAL at revision ' + rec.rev);
      }
      snapshot = applySnapshotDeltaPatch(snapshot, rec.patch, rec.rev, rec.serverNow);
      replayed += 1;
    }
  }

  lastReplayedWalEntries = replayed;
  lastReplayDurationMs = Math.round((performance.now() - startMs) * 100) / 100;
  return snapshot;
}

function ensureLoaded(): AdminSnapshot {
  if (memoryDb) return memoryDb;
  dbInstanceToken = crypto.randomBytes(6).toString('hex');
  loadedFromDisk = false;
  usedSeedFallback = false;
  try {
    const fromSqlite = loadSnapshotFromSqlite();
    const existing = fromSqlite ? normalizeLoadedSnapshot(fromSqlite) : migrateLegacySnapshot();
    const snapshot = existing ?? loadCreateInitialSnapshot()();
    const revision = Math.max(currentRevision, snapshot.revision ?? 1);
    const serverNow = new Date().toISOString();
    const loaded = { ...snapshot, revision, serverNow };
    const analytics = createIncrementalAnalyticsState(loaded);
    if (!fromSqlite) writeFullSnapshotToSqlite(loaded, revision, serverNow, true);
    currentRevision = revision;
    syncAllDomainRevs(revision);
    loadedFromDisk = existing !== null;
    usedSeedFallback ||= !existing;
    memoryDb = loaded;
    incrementalState = analytics;
    return loaded;
  } catch (err) {
    recordPersistenceError('snapshot_load', err, getSqliteFilePath());
    throw err;
  }
}

/**
 * Isolated test / lifecycle helper: checkpoints + closes the SQLite handle,
 * resets in-memory state/counters, and optionally redirects persistence to
 * an isolated temp directory. Passing flushFirst: false leaves the previous
 * directory's committed SQLite data untouched (simulating crash after the
 * last synchronous commit).
 */
export async function resetStoreRuntimeForTest(options: {
  dataDir?: string;
  flushFirst?: boolean;
} = {}): Promise<void> {
  if (options.flushFirst) {
    await flushPendingPersistence();
  }
  if (sqliteDb) {
    try {
      sqliteDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      sqliteDb.close();
    } catch {
      // ignore close errors during reset
    }
    sqliteDb = null;
  }

  if (options.dataDir) {
    activeDataDir = path.resolve(options.dataDir);
  }
  memoryDb = null;
  incrementalState = null;
  currentRevision = 1;
  loadedFromDisk = false;
  usedSeedFallback = false;
  orderSeqCounter = 0;
  orderSeqMax = 0;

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
  const nextRevision = currentRevision + 1;
  const serverNow = new Date().toISOString();
  const stamped: AdminSnapshot = {
    ...next,
    revision: nextRevision,
    serverNow,
  };
  const prevDb = memoryDb;

  // Commit to SQLite FIRST; if durable write fails, throw without mutating
  // in-memory state, incrementing revision, or emitting SSE events.
  try {
    if (patch && !patch.fullReset && prevDb) {
      writePatchToSqlite(stamped, patch, nextRevision, serverNow);
    } else {
      writeFullSnapshotToSqlite(stamped, nextRevision, serverNow);
    }
    walSyncCount += 1;
  } catch (err) {
    recordPersistenceError('snapshot_write', err, getSqliteFilePath());
    throw err;
  }

  currentRevision = nextRevision;
  memoryDb = stamped;
  invalidateDerivedCaches(patch);

  // NO synchronous pre-warm of getBootstrapInlineScript() / getSsrShellHtml()
  // on the hot mutation path: both are computed lazily on GET / (single-flight
  // per revision via ensureHtmlCacheCurrent in server.ts), with only a
  // deferred setImmediate warm-up scheduled at the end of persistDb.

  if (patch?.orderUpsert) {
    stringifyItemCached(patch.orderUpsert);
  } else if (patch?.ordersUpsert && patch.ordersUpsert.length > 0 && patch.ordersUpsert.length <= 64) {
    for (let i = 0; i < patch.ordersUpsert.length; i++) {
      stringifyItemCached(patch.ordersUpsert[i]);
    }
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

  scheduleHtmlPrewarm();
}

export function getDb(): AdminSnapshot {
  return withServerMeta(ensureLoaded());
}

/** Shared incremental analytics state for server-side incremental projections (e.g. restock planning). */
export function getDbIncrementalState(): IncrementalAnalyticsState {
  return ensureIncrementalState(ensureLoaded());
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

/** 30s time bucket (ms) used to keep overdueOrders ETag/cache coherent. */
export function getOverviewTimeBucketMs(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 30_000) * 30_000;
}

export function getOverviewViewEtag(
  storeFilter: StoreId | 'all',
  overloadThresholdPct: number,
  metric: 'portions' | 'orders' = 'portions',
  includeDishTrends = true,
  nowMs?: number,
): string {
  ensureLoaded();
  const clampedThreshold = clampOverloadThresholdPct(overloadThresholdPct);
  const metricSuffix = metric === 'orders' ? '-orders' : '';
  const trendsSuffix = includeDishTrends ? '' : '-nodishtrends';
  const bucketSuffix = nowMs !== undefined ? `-b${getOverviewTimeBucketMs(nowMs)}` : '';
  return `W/"${dbInstanceToken}-ov-${domainRevs.overview}-${storeFilter}-${clampedThreshold}${metricSuffix}${trendsSuffix}${bucketSuffix}"`;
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
 * no full-order dump — only active orders (topped up with newest terminal orders to 30)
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
 *   `options.includeDishTrends === false` returns `dishSalesTrends: {}`.
 *   `options.nowMs` is floored to a single 30s bucket shared by the cache key
 *   and the overdueOrders serializer, so ETag/cache/serialization agree.
 * - Omitted `metric` (legacy direct callers): keeps the compact projection shape
 *   (< 4 KB br) that existing unit tests assert on.
 */
export async function getSerializedOverviewViewAsync(
  storeFilter: StoreId | 'all',
  overloadThresholdPct: number,
  encoding: PrecompressedEncoding,
  metric?: 'portions' | 'orders',
  options?: { includeDishTrends?: boolean; nowMs?: number },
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
    const includeDishTrends = options?.includeDishTrends !== false;
    const bucketMs = getOverviewTimeBucketMs(options?.nowMs ?? Date.now());
    const cacheKey = `overview:${storeFilter}:${clampedThreshold}:${metric}:${bucketMs}:${includeDishTrends ? 'trends' : 'notrends'}`;
    const etag = getOverviewViewEtag(storeFilter, clampedThreshold, metric, includeDishTrends, bucketMs);
    const entry = getOrBuildEndpointEntry(cacheKey, domainRevs.overview, etag, () =>
      JSON.stringify(
        projectCompleteOverviewBundle(inc, loaded, storeFilter, bucketMs, clampedThreshold, metric, {
          includeDishSalesTrends: includeDishTrends,
        }),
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

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const orderSearchTextCache = new WeakMap<AdminOrder, string>();
function getOrderSearchText(o: AdminOrder): string {
  let cached = orderSearchTextCache.get(o);
  if (cached === undefined) {
    const itemNames = o.items.map((it) => it.name).join(' ');
    cached = `${o.id} ${o.guestName} ${o.tableOrCode} ${o.storeName} ${o.note ?? ''} ${itemNames}`.toLowerCase();
    orderSearchTextCache.set(o, cached);
  }
  return cached;
}

const MAX_ORDERS_PAGE_CACHE = 64;
let ordersPageCacheRev = -1;
const ordersPageCache = new Map<string, { etag: string; body: Buffer }>();

export function getPaginatedOrdersEtag(normalizedQuery: string): string {
  ensureLoaded();
  return `W/"${dbInstanceToken}-orders-page-${domainRevs.orders}-${crypto
    .createHash('sha256')
    .update(normalizedQuery, 'utf-8')
    .digest('hex')
    .slice(0, 12)}"`;
}

export function getSerializedPaginatedOrders(
  params: {
    storeId?: string;
    status?: string;
    diningType?: string;
    q?: string;
    limit?: number;
    cursor?: string;
  },
  normalizedQuery: string,
): { etag: string; body: Buffer } {
  ensureLoaded();
  if (ordersPageCacheRev !== domainRevs.orders) {
    ordersPageCache.clear();
    ordersPageCacheRev = domainRevs.orders;
  }
  const cached = ordersPageCache.get(normalizedQuery);
  if (cached) {
    ordersPageCache.delete(normalizedQuery);
    ordersPageCache.set(normalizedQuery, cached);
    return cached;
  }
  const etag = getPaginatedOrdersEtag(normalizedQuery);
  const result = queryPaginatedOrders(params);
  const entry = { etag, body: Buffer.from(JSON.stringify(result), 'utf-8') };
  if (ordersPageCache.size >= MAX_ORDERS_PAGE_CACHE) {
    const oldestKey = ordersPageCache.keys().next().value;
    if (oldestKey !== undefined) ordersPageCache.delete(oldestKey);
  }
  ordersPageCache.set(normalizedQuery, entry);
  return entry;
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

  const distribution = projectIncrementalOrderStatusDistribution(inc, storeFilter);

  // Cold search fast-path: when q is non-empty and retained orders <= 5,000,
  // scan pre-lowercased WeakMap searchText in memory (< 0.5 ms, zero JSON.parse)
  // instead of SQLite leading-wildcard LIKE full-table scan.
  if (q.length > 0 && loaded.orders.length <= 5000) {
    const isActiveFilter = statusParam === 'active';
    const exactStatus =
      !isActiveFilter && statusParam && statusParam !== 'all' && VALID_ORDER_STATUSES.has(statusParam as OrderStatus)
        ? (statusParam as OrderStatus)
        : null;
    const items: AdminOrder[] = [];
    let totalCount = 0;
    for (let i = 0; i < loaded.orders.length; i++) {
      const o = loaded.orders[i];
      if (storeFilter !== 'all' && o.storeId !== storeFilter) continue;
      if (isActiveFilter) {
        if (o.status !== '待接单' && o.status !== '炒制中' && o.status !== '待取餐') continue;
      } else if (exactStatus && o.status !== exactStatus) {
        continue;
      }
      if (diningType !== undefined && o.diningType !== diningType) continue;
      if (!getOrderSearchText(o).includes(q)) continue;
      if (totalCount >= cursor && items.length < limit) {
        items.push(o);
      }
      totalCount += 1;
    }
    const hasMore = cursor + items.length < totalCount;
    return {
      revision: currentRevision,
      serverNow: loaded.serverNow || new Date().toISOString(),
      items,
      totalCount,
      hasMore,
      nextCursor: hasMore ? String(cursor + items.length) : null,
      distribution,
    };
  }

  // Indexed SQLite path: composite (store_id, status, seq DESC) / (status, seq DESC)
  // indexes serve filtered pagination in O(log N + page) without scanning the
  // retained history (no MAX_ORDERS_RETAINED cap any more).
  const db = ensureSqlite();
  const clauses: string[] = [];
  const args: Array<string | number> = [];
  if (storeFilter !== 'all') {
    clauses.push('store_id = ?');
    args.push(storeFilter);
  }
  if (statusParam === 'active') {
    clauses.push('status IN (?, ?, ?)');
    args.push('待接单', '炒制中', '待取餐');
  } else if (statusParam && statusParam !== 'all' && VALID_ORDER_STATUSES.has(statusParam as OrderStatus)) {
    clauses.push('status = ?');
    args.push(statusParam);
  }
  if (diningType !== undefined) {
    clauses.push('dining_type = ?');
    args.push(diningType);
  }
  if (q.length > 0) {
    clauses.push("search_text LIKE ? ESCAPE '\\'");
    args.push(`%${escapeLikePattern(q)}%`);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const countRow = db
    .prepare(`SELECT COUNT(*) AS total FROM orders ${whereSql}`)
    .get(...args);
  const totalCount = Number(countRow?.total ?? 0);

  const rows = db
    .prepare(`SELECT payload FROM orders ${whereSql} ORDER BY seq DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, cursor);

  const items: AdminOrder[] = [];
  for (const row of rows) {
    try {
      items.push(JSON.parse(String(row.payload)) as AdminOrder);
    } catch {
      // Skip corrupt row payloads
    }
  }

  const hasMore = cursor + items.length < totalCount;

  return {
    revision: currentRevision,
    serverNow: loaded.serverNow || new Date().toISOString(),
    items,
    totalCount,
    hasMore,
    nextCursor: hasMore ? String(cursor + items.length) : null,
    distribution,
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

// ---------------------------------------------------------------------------
// Flush helpers: SQLite commits synchronously inside persistDb transactions,
// so flushing is just a WAL checkpoint for backward compatibility.
// ---------------------------------------------------------------------------

function checkpointSqliteSync(): void {
  if (!sqliteDb) return;
  try {
    sqliteDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    walSyncCount += 1;
  } catch (err) {
    recordPersistenceError('wal_datasync', err, getSqliteFilePath());
  }
}

export async function flushWalNow(): Promise<void> {
  checkpointSqliteSync();
}

export async function flushPendingPersistence(): Promise<void> {
  checkpointSqliteSync();
}

export async function flushDbNow(): Promise<void> {
  await flushPendingPersistence();
}

export function flushDbSync(): void {
  checkpointSqliteSync();
}

/**
 * XSS-safe pre-rendered first-paint SSR KPI shell cached per revision.
 * Computed lazily on first GET / after a revision change (never pre-warmed
 * on the write path).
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
 * Computed lazily on first GET / after a revision change.
 */
const BOOTSTRAP_HTML_ESCAPES: Record<string, string> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
};

export function getBootstrapInlineScript(): string {
  if (bootstrapInlineScriptCache && bootstrapInlineScriptCache.revision === currentRevision) {
    return bootstrapInlineScriptCache.script;
  }
  const entry = ensureThinBootstrapEntry();
  // Single-pass escaping (was five sequential full-string replaces).
  let safeJson = entry.jsonBuffer
    .toString('utf-8')
    .replace(/[<>&]/g, (ch) => BOOTSTRAP_HTML_ESCAPES[ch]);
  const lineSeparator = String.fromCharCode(0x2028);
  if (safeJson.includes(lineSeparator)) {
    safeJson = safeJson.split(lineSeparator).join('\\u2028');
  }
  const paragraphSeparator = String.fromCharCode(0x2029);
  if (safeJson.includes(paragraphSeparator)) {
    safeJson = safeJson.split(paragraphSeparator).join('\\u2029');
  }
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
