import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import {
  accumulateMemberIntoIncrementalState,
  accumulateOrderIntoIncrementalState,
  ANALYTICS_CHECKPOINT_VERSION,
  applyDeltaToIncrementalAnalytics,
  applySnapshotDeltaPatch,
  clampOverloadThresholdPct,
  createIncrementalAnalyticsState,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  hydrateIncrementalAnalyticsFromCheckpoints,
  projectCompleteOverviewBundle,
  projectIncrementalDishSalesTrends,
  projectIncrementalMemberSummary,
  projectIncrementalOrdersCount,
  projectIncrementalOrderStatusDistribution,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  serializeMembersAnalyticsCheckpoint,
  serializeOrdersAnalyticsCheckpoint,
  type IncrementalAnalyticsState,
  type IncrementalDeltaHints,
  type SerializedMembersAnalyticsCheckpoint,
  type SerializedOrdersAnalyticsCheckpoint,
} from '../lib/adminLogic.ts';
import type {
  AdminDish,
  AdminOrder,
  AdminSnapshot,
  CollabTask,
  MemberRecord,
  OrderStatus,
  PaginatedMembersResponse,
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

// SQLite handle + cached prepared statements (lazily opened, single per process)
type SqliteDb = import('node:sqlite').DatabaseSync;
type SqliteStmt = ReturnType<SqliteDb['prepare']>;

interface CachedSqliteStatements {
  metaGet: SqliteStmt;
  metaSet: SqliteStmt;
  collectionSet: SqliteStmt;
  collectionDelete: SqliteStmt;
  orderById: SqliteStmt;
  orderSeqAndSearchById: SqliteStmt;
  orderUpsert: SqliteStmt;
  orderDeleteById: SqliteStmt;
  orderFtsInsert: SqliteStmt;
  orderFtsDelete: SqliteStmt;
  orderTokenInsert: SqliteStmt;
  orderTokenDelete: SqliteStmt;
  orderActiveNewest: SqliteStmt;
  orderRecentWindow: SqliteStmt;
  orderCountAll: SqliteStmt;
  memberById: SqliteStmt;
  memberSeqAndSearchById: SqliteStmt;
  memberPhoneExists: SqliteStmt;
  memberUpsert: SqliteStmt;
  memberFtsInsert: SqliteStmt;
  memberFtsDelete: SqliteStmt;
  memberRecentWindow: SqliteStmt;
  memberCountAll: SqliteStmt;
}

const FULL_MEMORY_ORDERS_THRESHOLD = 2050;
const HOT_ORDERS_WINDOW = 200;
const FULL_MEMORY_MEMBERS_THRESHOLD = 2000;
const HOT_MEMBERS_WINDOW = 50;

let sqliteDb: SqliteDb | null = null;
let sqliteStmts: CachedSqliteStatements | null = null;
let orderSeqMax = 0;
let memberSeqMax = 0;
let ordersTotalCount = 0;
let membersTotalCount = 0;
let isOrdersBounded = false;
let isMembersBounded = false;
let activeBusinessDay = '';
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

function formatShanghaiDateYYYYMMDD(isoOrDate?: string | Date): string {
  const baseMs =
    isoOrDate instanceof Date
      ? isoOrDate.getTime()
      : typeof isoOrDate === 'string' && isoOrDate
        ? Date.parse(isoOrDate)
        : Date.now();
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const shanghai = new Date(safeMs + SHANGHAI_OFFSET_MS);
  const yyyy = String(shanghai.getUTCFullYear());
  const mm = String(shanghai.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shanghai.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function buildPreparedStatements(db: SqliteDb): CachedSqliteStatements {
  return {
    metaGet: db.prepare('SELECT value FROM meta WHERE key = ?'),
    metaSet: db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)'),
    collectionSet: db.prepare('INSERT OR REPLACE INTO collections(name, payload) VALUES (?, ?)'),
    collectionDelete: db.prepare('DELETE FROM collections WHERE name = ?'),
    orderById: db.prepare('SELECT payload FROM orders WHERE id = ?'),
    orderSeqAndSearchById: db.prepare('SELECT seq, search_text FROM orders WHERE id = ?'),
    orderUpsert: db.prepare(
      'INSERT OR REPLACE INTO orders(seq, id, store_id, status, dining_type, payload, search_text) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ),
    orderDeleteById: db.prepare('DELETE FROM orders WHERE id = ?'),
    orderFtsInsert: db.prepare('INSERT INTO orders_fts(rowid, search_text) VALUES (?, ?)'),
    orderFtsDelete: db.prepare("INSERT INTO orders_fts(orders_fts, rowid, search_text) VALUES ('delete', ?, ?)"),
    orderTokenInsert: db.prepare('INSERT OR IGNORE INTO order_search_tokens(token, seq) VALUES (?, ?)'),
    orderTokenDelete: db.prepare('DELETE FROM order_search_tokens WHERE token = ? AND seq = ?'),
    orderActiveNewest: db.prepare(
      "SELECT seq, id, payload FROM orders WHERE status IN ('待接单', '炒制中', '待取餐') ORDER BY seq DESC",
    ),
    orderRecentWindow: db.prepare('SELECT seq, id, payload FROM orders ORDER BY seq DESC LIMIT ?'),
    orderCountAll: db.prepare('SELECT COUNT(*) AS cnt FROM orders'),
    memberById: db.prepare('SELECT payload FROM members WHERE id = ?'),
    memberSeqAndSearchById: db.prepare('SELECT seq, search_text FROM members WHERE id = ?'),
    memberPhoneExists: db.prepare('SELECT 1 FROM members WHERE phone = ? LIMIT 1'),
    memberUpsert: db.prepare(
      'INSERT OR REPLACE INTO members(seq, id, home_store_id, phone, has_plan, search_text, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    memberFtsInsert: db.prepare('INSERT INTO members_fts(rowid, search_text) VALUES (?, ?)'),
    memberFtsDelete: db.prepare("INSERT INTO members_fts(members_fts, rowid, search_text) VALUES ('delete', ?, ?)"),
    memberRecentWindow: db.prepare('SELECT seq, id, payload FROM members ORDER BY seq DESC LIMIT ?'),
    memberCountAll: db.prepare('SELECT COUNT(*) AS cnt FROM members'),
  };
}

function ensureSqlite(): SqliteDb {
  if (sqliteDb) return sqliteDb;
  fs.mkdirSync(activeDataDir, { recursive: true });
  const Ctor = loadDatabaseSyncCtor();
  const db = new Ctor(assertInsideDataDir(getSqliteFilePath()));
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA journal_mode = WAL;');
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
    CREATE INDEX IF NOT EXISTS idx_orders_dining_seq ON orders(dining_type, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_store_dining_seq ON orders(store_id, dining_type, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status_dining_seq ON orders(status, dining_type, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_store_status_dining_seq ON orders(store_id, status, dining_type, seq DESC);
    CREATE VIRTUAL TABLE IF NOT EXISTS orders_fts USING fts5(
      search_text,
      content='orders',
      content_rowid='seq',
      tokenize='trigram'
    );
    CREATE TABLE IF NOT EXISTS order_search_tokens (
      token TEXT NOT NULL,
      seq INTEGER NOT NULL,
      PRIMARY KEY (token, seq DESC)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS members (
      seq INTEGER PRIMARY KEY,
      id TEXT UNIQUE NOT NULL,
      home_store_id TEXT NOT NULL,
      phone TEXT,
      has_plan INTEGER NOT NULL DEFAULT 0,
      search_text TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_members_store_seq ON members(home_store_id, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_members_plan_seq ON members(has_plan, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_members_store_plan_seq ON members(home_store_id, has_plan, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_members_phone ON members(phone);
    CREATE VIRTUAL TABLE IF NOT EXISTS members_fts USING fts5(
      search_text,
      content='members',
      content_rowid='seq',
      tokenize='trigram'
    );
  `);
  sqliteDb = db;
  sqliteStmts = buildPreparedStatements(db);
  return db;
}

function getStmts(): CachedSqliteStatements {
  ensureSqlite();
  return sqliteStmts!;
}

function metaGet(key: string): string | null {
  if (!sqliteDb || !sqliteStmts) return null;
  const row = sqliteStmts.metaGet.get(key);
  return row ? String(row.value) : null;
}

const COLLECTION_NAMES = [
  'stores',
  'dishes',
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

function memberSearchText(m: MemberRecord): string {
  return `${m.name ?? ''} ${m.phone ?? ''} ${m.cardNo ?? ''}`.toLowerCase();
}

/**
 * Extracts deduplicated 1-char and 2-char tokens for O(log N + page) exact
 * parity with SQLite LIKE '%q%' on 1-2 character queries (incl. CJK like '牛肉' and rare '鹅肝').
 */
function extractShortTokens(searchText: string): Set<string> {
  const tokens = new Set<string>();
  const len = searchText.length;
  for (let i = 0; i < len; i++) {
    const c1 = searchText[i];
    if (c1 === ' ' || c1 === '\t' || c1 === '\n' || c1 === '\r') continue;
    tokens.add(`1:${c1}`);
    if (i + 1 < len) {
      const c2 = searchText[i + 1];
      if (c2 !== ' ' && c2 !== '\t' && c2 !== '\n' && c2 !== '\r') {
        tokens.add(`2:${c1}${c2}`);
      }
    }
  }
  return tokens;
}

function writeCollection(db: SqliteDb, snap: AdminSnapshot, name: (typeof COLLECTION_NAMES)[number]): void {
  void db;
  getStmts().collectionSet.run(name, JSON.stringify(collectionPayload(snap, name)));
}

function writeAllCollections(db: SqliteDb, snap: AdminSnapshot): void {
  void db;
  const stmt = getStmts().collectionSet;
  for (const name of COLLECTION_NAMES) {
    stmt.run(name, JSON.stringify(collectionPayload(snap, name)));
  }
  // Remove legacy members blob from collections now that members live in normalized table
  getStmts().collectionDelete.run('members');
}

function writeMeta(db: SqliteDb, revision: number, serverNow: string): void {
  void db;
  const stmt = getStmts().metaSet;
  stmt.run('initialized', '1');
  stmt.run('revision', String(revision));
  stmt.run('serverNow', serverNow);
  stmt.run('orderSeqMax', String(orderSeqMax));
  stmt.run('memberSeqMax', String(memberSeqMax));
  stmt.run('ordersTotalCount', String(ordersTotalCount));
  stmt.run('membersTotalCount', String(membersTotalCount));
  stmt.run('members_migrated', '1');
  stmt.run('orders_search_v2', '1');
  if (activeBusinessDay) {
    stmt.run('businessDay', activeBusinessDay);
  }
}

let lastPersistedTrafficEpoch = -1;

function writeAnalyticsCheckpoints(
  state: IncrementalAnalyticsState | null,
  revision: number,
  options: { orders?: boolean; members?: boolean; forceTraffic?: boolean } = { orders: true, members: true },
): void {
  if (!state) return;
  const stmt = getStmts().metaSet;
  if (options.orders) {
    const ordersCp = serializeOrdersAnalyticsCheckpoint(
      state,
      revision,
      ordersTotalCount,
      activeBusinessDay || formatShanghaiDateYYYYMMDD(),
    );
    const trafficChanged = options.forceTraffic || state.trafficEpoch !== lastPersistedTrafficEpoch;
    if (trafficChanged) {
      stmt.run(
        'analytics_orders_traffic',
        JSON.stringify({
          v: ordersCp.v,
          todayTrafficByStore: ordersCp.todayRollupByStore.map(([sid, r]) => [
            sid,
            {
              buckets8Portions: r.buckets8Portions,
              buckets8Orders: r.buckets8Orders,
              buckets8RevenueCents: r.buckets8RevenueCents,
              hours12Portions: r.hours12Portions,
              hours12Orders: r.hours12Orders,
              hours24OrderCount: r.hours24OrderCount,
              hours24RawPortions: r.hours24RawPortions,
              dishQtyByKey: r.dishQtyByKey,
              dishQtyByName: r.dishQtyByName,
              dishQtyByHourAndName: r.dishQtyByHourAndName,
            },
          ]),
          dishSalesById: ordersCp.dishSalesById,
          dishCrossStoreTotalByName: ordersCp.dishCrossStoreTotalByName,
        }),
      );
      lastPersistedTrafficEpoch = state.trafficEpoch;
    }
    stmt.run(
      'analytics_orders_checkpoint',
      JSON.stringify({
        v: ordersCp.v,
        revision: ordersCp.revision,
        ordersCount: ordersCp.ordersCount,
        businessDay: ordersCp.businessDay,
        todayWipByStore: ordersCp.todayRollupByStore.map(([sid, r]) => [
          sid,
          {
            orderCount: r.orderCount,
            pendingAcceptCount: r.pendingAcceptCount,
            cookingCount: r.cookingCount,
            waitPickupCount: r.waitPickupCount,
            finishedCount: r.finishedCount,
            cancelledCount: r.cancelledCount,
            dineInCount: r.dineInCount,
            pickupCount: r.pickupCount,
            dineInByStatus: r.dineInByStatus,
            pickupByStatus: r.pickupByStatus,
            activeCount: r.activeCount,
            completedCount: r.completedCount,
            portionCount: r.portionCount,
            activePortionCount: r.activePortionCount,
            pendingDishQty: r.pendingDishQty,
            cookingDishQty: r.cookingDishQty,
            readyDishQty: r.readyDishQty,
            wipUnitsX100: r.wipUnitsX100,
            revenueCents: r.revenueCents,
            hasObservedHour: r.hasObservedHour,
            maxObservedHour: r.maxObservedHour,
            hours24ActiveCount: r.hours24ActiveCount,
            hours24BasePrepMins: r.hours24BasePrepMins,
          },
        ]),
      }),
    );
  }
  if (options.members) {
    const membersCp = serializeMembersAnalyticsCheckpoint(state, revision, membersTotalCount);
    stmt.run('analytics_members_checkpoint', JSON.stringify(membersCp));
  }
}

function upsertOrderRow(db: SqliteDb, order: AdminOrder, seq?: number): { inserted: boolean; seq: number } {
  void db;
  const s = getStmts();
  const newSearchText = orderSearchText(order);
  let resolvedSeq = seq;
  let existingSearchText: string | null = null;
  let inserted = false;

  if (resolvedSeq === undefined) {
    const existing = s.orderSeqAndSearchById.get(order.id) as { seq: number; search_text: string } | undefined;
    if (existing) {
      resolvedSeq = Number(existing.seq);
      existingSearchText = String(existing.search_text ?? '');
    } else {
      orderSeqMax += 1;
      resolvedSeq = orderSeqMax;
      inserted = true;
    }
  } else {
    inserted = true;
    if (resolvedSeq > orderSeqMax) {
      orderSeqMax = resolvedSeq;
    }
  }

  s.orderUpsert.run(
    resolvedSeq,
    order.id,
    order.storeId ?? null,
    order.status ?? null,
    order.diningType ?? null,
    JSON.stringify(order),
    newSearchText,
  );

  // Skip touching FTS5 & short-token inverted index on pure status/urge updates
  if (existingSearchText === null || existingSearchText !== newSearchText) {
    if (existingSearchText !== null) {
      s.orderFtsDelete.run(resolvedSeq, existingSearchText);
      const oldTokens = extractShortTokens(existingSearchText);
      for (const tok of oldTokens) {
        s.orderTokenDelete.run(tok, resolvedSeq);
      }
    }
    s.orderFtsInsert.run(resolvedSeq, newSearchText);
    const newTokens = extractShortTokens(newSearchText);
    for (const tok of newTokens) {
      s.orderTokenInsert.run(tok, resolvedSeq);
    }
  }

  if (inserted) {
    ordersTotalCount += 1;
  }
  return { inserted, seq: resolvedSeq };
}

function deleteOrderRowById(orderId: string): boolean {
  const s = getStmts();
  const existing = s.orderSeqAndSearchById.get(orderId) as { seq: number; search_text: string } | undefined;
  if (!existing) return false;
  const seq = Number(existing.seq);
  const oldSearch = String(existing.search_text ?? '');
  s.orderDeleteById.run(orderId);
  s.orderFtsDelete.run(seq, oldSearch);
  const oldTokens = extractShortTokens(oldSearch);
  for (const tok of oldTokens) {
    s.orderTokenDelete.run(tok, seq);
  }
  ordersTotalCount = Math.max(0, ordersTotalCount - 1);
  return true;
}

function upsertMemberRow(
  member: MemberRecord,
  serverNow: string,
  seq?: number,
): { inserted: boolean; seq: number } {
  const s = getStmts();
  const newSearchText = memberSearchText(member);
  let resolvedSeq = seq;
  let existingSearchText: string | null = null;
  let inserted = false;

  if (resolvedSeq === undefined) {
    const existing = s.memberSeqAndSearchById.get(member.id) as { seq: number; search_text: string } | undefined;
    if (existing) {
      resolvedSeq = Number(existing.seq);
      existingSearchText = String(existing.search_text ?? '');
    } else {
      memberSeqMax += 1;
      resolvedSeq = memberSeqMax;
      inserted = true;
    }
  } else {
    inserted = true;
    if (resolvedSeq > memberSeqMax) {
      memberSeqMax = resolvedSeq;
    }
  }

  s.memberUpsert.run(
    resolvedSeq,
    member.id,
    member.homeStoreId,
    member.phone ?? '',
    member.activePlan ? 1 : 0,
    newSearchText,
    JSON.stringify(member),
    serverNow,
  );

  if (existingSearchText === null || existingSearchText !== newSearchText) {
    if (existingSearchText !== null) {
      s.memberFtsDelete.run(resolvedSeq, existingSearchText);
    }
    s.memberFtsInsert.run(resolvedSeq, newSearchText);
  }

  if (inserted) {
    membersTotalCount += 1;
  }
  return { inserted, seq: resolvedSeq };
}

function hasStoredData(db: SqliteDb): boolean {
  return Boolean(db.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM meta)
    OR EXISTS (SELECT 1 FROM collections) OR EXISTS (SELECT 1 FROM orders) OR EXISTS (SELECT 1 FROM members)`).get());
}

function writeFullSnapshotToSqlite(
  snap: AdminSnapshot,
  revision: number,
  serverNow: string,
  initializing = false,
  analyticsOverride?: IncrementalAnalyticsState | null,
): void {
  const startMs = performance.now();
  const db = ensureSqlite();
  const s = getStmts();
  activeBusinessDay = formatShanghaiDateYYYYMMDD(serverNow);
  db.exec('BEGIN IMMEDIATE');
  try {
    // Another process may have initialized the store while we read legacy files.
    if (initializing && hasStoredData(db)) throw new Error('Store changed during initialization. Retry startup.');
    writeAllCollections(db, snap);

    db.exec('DELETE FROM orders');
    db.exec("INSERT INTO orders_fts(orders_fts) VALUES ('delete-all')");
    db.exec('DELETE FROM order_search_tokens');
    const orders = snap.orders ?? [];
    orderSeqMax = orders.length;
    ordersTotalCount = orders.length;
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      const seq = orders.length - i;
      const st = orderSearchText(o);
      s.orderUpsert.run(
        seq,
        o.id,
        o.storeId ?? null,
        o.status ?? null,
        o.diningType ?? null,
        JSON.stringify(o),
        st,
      );
      s.orderFtsInsert.run(seq, st);
      const tokens = extractShortTokens(st);
      for (const tok of tokens) {
        s.orderTokenInsert.run(tok, seq);
      }
    }

    db.exec('DELETE FROM members');
    db.exec("INSERT INTO members_fts(members_fts) VALUES ('delete-all')");
    const members = snap.members ?? [];
    memberSeqMax = members.length;
    membersTotalCount = members.length;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      const seq = members.length - i;
      const mst = memberSearchText(m);
      s.memberUpsert.run(
        seq,
        m.id,
        m.homeStoreId,
        m.phone ?? '',
        m.activePlan ? 1 : 0,
        mst,
        JSON.stringify(m),
        serverNow,
      );
      s.memberFtsInsert.run(seq, mst);
    }

    const cpState = analyticsOverride ?? createIncrementalAnalyticsState(snap);
    writeAnalyticsCheckpoints(cpState, revision, { orders: true, members: true, forceTraffic: true });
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

function getOrderByIdFromSqlite(orderId: string): AdminOrder | null {
  const row = getStmts().orderById.get(orderId) as { payload: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(String(row.payload)) as AdminOrder;
  } catch {
    return null;
  }
}

function getMemberByIdFromSqlite(memberId: string): MemberRecord | null {
  const row = getStmts().memberById.get(memberId) as { payload: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(String(row.payload)) as MemberRecord;
  } catch {
    return null;
  }
}

function collectDeltaHintsForPatch(patch: SnapshotDeltaPatch): IncrementalDeltaHints {
  const hints: IncrementalDeltaHints = {
    keepTerminalOrdersInMap: !isOrdersBounded,
    keepMembersInMap: !isMembersBounded,
  };
  if (isOrdersBounded && incrementalState) {
    const prevOrderById = new Map<string, AdminOrder>();
    const loadIfMissing = (id: string) => {
      if (!incrementalState!.todayOrdersById.has(id) && !prevOrderById.has(id)) {
        const fromSql = getOrderByIdFromSqlite(id);
        if (fromSql) prevOrderById.set(id, fromSql);
      }
    };
    if (patch.orderUpsert) loadIfMissing(patch.orderUpsert.id);
    if (patch.ordersUpsert) {
      for (let i = 0; i < patch.ordersUpsert.length; i++) loadIfMissing(patch.ordersUpsert[i].id);
    }
    if (patch.evictedOrderIds) {
      for (let i = 0; i < patch.evictedOrderIds.length; i++) loadIfMissing(patch.evictedOrderIds[i]);
    }
    if (prevOrderById.size > 0) hints.prevOrderById = prevOrderById;
  }
  if (patch.memberUpsert && isMembersBounded && incrementalState && !incrementalState.memberById.has(patch.memberUpsert.id)) {
    hints.prevMember = getMemberByIdFromSqlite(patch.memberUpsert.id);
  }
  return hints;
}

function writePatchToSqlite(
  snap: AdminSnapshot,
  patch: SnapshotDeltaPatch,
  revision: number,
  serverNow: string,
  hints: IncrementalDeltaHints,
): void {
  const db = ensureSqlite();
  const prevOrdersTotal = ordersTotalCount;
  const prevMembersTotal = membersTotalCount;
  const prevOrderSeq = orderSeqMax;
  const prevMemberSeq = memberSeqMax;

  let ordersTouched = false;
  let membersTouched = false;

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
      ordersTouched = true;
    }
    if (patch.memberUpsert) {
      upsertMemberRow(patch.memberUpsert, serverNow);
      membersTouched = true;
    }
    if (patch.signageUpsert) writeCollection(db, snap, 'signageBoards');
    if (patch.collabTaskUpsert) writeCollection(db, snap, 'collabTasks');
    if (patch.themeSpec) writeCollection(db, snap, 'themeSpec');
    if (patch.restockOrders) writeCollection(db, snap, 'restockOrders');
    if (patch.orderUpsert) {
      upsertOrderRow(db, patch.orderUpsert);
      ordersTouched = true;
    }
    if (patch.ordersUpsert && patch.ordersUpsert.length > 0) {
      for (let i = 0; i < patch.ordersUpsert.length; i++) {
        upsertOrderRow(db, patch.ordersUpsert[i]);
      }
      ordersTouched = true;
    }
    if (patch.evictedOrderIds && patch.evictedOrderIds.length > 0) {
      for (let i = 0; i < patch.evictedOrderIds.length; i++) {
        deleteOrderRowById(patch.evictedOrderIds[i]);
      }
      ordersTouched = true;
    }

    if (incrementalState) {
      applyDeltaToIncrementalAnalytics(incrementalState, patch, hints);
      if (ordersTouched || membersTouched) {
        writeAnalyticsCheckpoints(incrementalState, revision, {
          orders: ordersTouched,
          members: membersTouched,
        });
      }
    }

    writeMeta(db, revision, serverNow);
    db.exec('COMMIT');
    walWriteBatches += 1;
  } catch (err) {
    ordersTotalCount = prevOrdersTotal;
    membersTotalCount = prevMembersTotal;
    orderSeqMax = prevOrderSeq;
    memberSeqMax = prevMemberSeq;
    // Discard in-memory analytics state if it was mutated prior to rollback so next read re-hydrates cleanly
    incrementalState = null;
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function backfillOrderSearchIndexesIfNeeded(db: SqliteDb): void {
  if (metaGet('orders_search_v2') === '1') return;
  const s = getStmts();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec("INSERT INTO orders_fts(orders_fts) VALUES ('delete-all')");
    db.exec('DELETE FROM order_search_tokens');
    const batchStmt = db.prepare('SELECT seq, search_text FROM orders WHERE seq > ? ORDER BY seq ASC LIMIT 2000');
    let lastSeq = 0;
    while (true) {
      const batch = batchStmt.all(lastSeq) as Array<{ seq: number; search_text: string }>;
      if (batch.length === 0) break;
      for (let i = 0; i < batch.length; i++) {
        const seq = Number(batch[i].seq);
        const st = String(batch[i].search_text ?? '');
        s.orderFtsInsert.run(seq, st);
        const tokens = extractShortTokens(st);
        for (const tok of tokens) {
          s.orderTokenInsert.run(tok, seq);
        }
        lastSeq = seq;
      }
    }
    s.metaSet.run('orders_search_v2', '1');
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function migrateLegacyMembersCollectionIfNeeded(
  db: SqliteDb,
  legacyMembers: MemberRecord[] | undefined,
  serverNow: string,
): void {
  const s = getStmts();
  const existingCount = Number((s.memberCountAll.get() as { cnt?: number } | undefined)?.cnt ?? 0);
  if (existingCount > 0 || !legacyMembers) {
    if (legacyMembers !== undefined && metaGet('members_migrated') !== '1') {
      db.exec('BEGIN IMMEDIATE');
      try {
        s.collectionDelete.run('members');
        s.metaSet.run('members_migrated', '1');
        db.exec('COMMIT');
      } catch {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      }
    }
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec("INSERT INTO members_fts(members_fts) VALUES ('delete-all')");
    memberSeqMax = legacyMembers.length;
    membersTotalCount = legacyMembers.length;
    for (let i = 0; i < legacyMembers.length; i++) {
      const m = legacyMembers[i];
      const seq = legacyMembers.length - i;
      const mst = memberSearchText(m);
      s.memberUpsert.run(
        seq,
        m.id,
        m.homeStoreId,
        m.phone ?? '',
        m.activePlan ? 1 : 0,
        mst,
        JSON.stringify(m),
        serverNow,
      );
      s.memberFtsInsert.run(seq, mst);
    }
    s.collectionDelete.run('members');
    s.metaSet.run('members_migrated', '1');
    s.metaSet.run('memberSeqMax', String(memberSeqMax));
    s.metaSet.run('membersTotalCount', String(membersTotalCount));
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function parseOrdersCheckpoint(): SerializedOrdersAnalyticsCheckpoint | null {
  const rawWip = metaGet('analytics_orders_checkpoint');
  if (!rawWip) return null;
  try {
    const parsedWip = JSON.parse(rawWip) as Record<string, unknown>;
    if (!parsedWip || parsedWip.v !== ANALYTICS_CHECKPOINT_VERSION) return null;
    // Support both split (wip + traffic) and legacy unified checkpoint format
    if (Array.isArray(parsedWip.todayRollupByStore)) {
      return parsedWip as unknown as SerializedOrdersAnalyticsCheckpoint;
    }
    const rawTraffic = metaGet('analytics_orders_traffic');
    if (!rawTraffic || !Array.isArray(parsedWip.todayWipByStore)) return null;
    const parsedTraffic = JSON.parse(rawTraffic) as {
      v: number;
      todayTrafficByStore: Array<[StoreId, Record<string, unknown>]>;
      dishSalesById: Array<[string, number[]]>;
      dishCrossStoreTotalByName: Array<[string, number]>;
    };
    if (!parsedTraffic || parsedTraffic.v !== ANALYTICS_CHECKPOINT_VERSION || !Array.isArray(parsedTraffic.todayTrafficByStore)) {
      return null;
    }
    const trafficMap = new Map<StoreId, Record<string, unknown>>(parsedTraffic.todayTrafficByStore);
    const merged: SerializedOrdersAnalyticsCheckpoint['todayRollupByStore'] = [];
    for (const [sid, wip] of parsedWip.todayWipByStore as Array<[StoreId, Record<string, unknown>]>) {
      const tr = trafficMap.get(sid);
      if (!tr) return null;
      merged.push([sid, { ...wip, ...tr } as unknown as SerializedOrdersAnalyticsCheckpoint['todayRollupByStore'][number][1]]);
    }
    return {
      v: ANALYTICS_CHECKPOINT_VERSION,
      revision: Number(parsedWip.revision),
      ordersCount: Number(parsedWip.ordersCount),
      businessDay: String(parsedWip.businessDay ?? ''),
      todayRollupByStore: merged,
      dishSalesById: parsedTraffic.dishSalesById,
      dishCrossStoreTotalByName: parsedTraffic.dishCrossStoreTotalByName,
    };
  } catch {
    // ignore corrupt checkpoint
  }
  return null;
}

function parseMembersCheckpoint(): SerializedMembersAnalyticsCheckpoint | null {
  const raw = metaGet('analytics_members_checkpoint');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SerializedMembersAnalyticsCheckpoint;
    if (parsed && parsed.v === ANALYTICS_CHECKPOINT_VERSION && Array.isArray(parsed.memberSummaryByStore)) {
      return parsed;
    }
  } catch {
    // ignore corrupt checkpoint
  }
  return null;
}

function streamRebuildAnalyticsFromSqlite(
  db: SqliteDb,
  dishes: AdminDish[],
  yesterdayOrders: AdminOrder[],
  keepTerminalOrdersInMap: boolean,
  keepMembersInMap: boolean,
): IncrementalAnalyticsState {
  const state = createIncrementalAnalyticsState({
    dishes,
    orders: [],
    yesterdayOrders,
    members: [],
  });
  const orderBatchStmt = db.prepare('SELECT seq, payload FROM orders WHERE seq > ? ORDER BY seq ASC LIMIT 2000');
  let lastOrderSeq = 0;
  while (true) {
    const rows = orderBatchStmt.all(lastOrderSeq) as Array<{ seq: number; payload: string }>;
    if (rows.length === 0) break;
    for (let i = 0; i < rows.length; i++) {
      const order = JSON.parse(String(rows[i].payload)) as AdminOrder;
      accumulateOrderIntoIncrementalState(state, order, keepTerminalOrdersInMap);
      lastOrderSeq = Number(rows[i].seq);
    }
  }
  const memberBatchStmt = db.prepare('SELECT seq, payload FROM members WHERE seq > ? ORDER BY seq ASC LIMIT 2000');
  let lastMemberSeq = 0;
  while (true) {
    const rows = memberBatchStmt.all(lastMemberSeq) as Array<{ seq: number; payload: string }>;
    if (rows.length === 0) break;
    for (let i = 0; i < rows.length; i++) {
      const member = JSON.parse(String(rows[i].payload)) as MemberRecord;
      accumulateMemberIntoIncrementalState(state, member, keepMembersInMap);
      lastMemberSeq = Number(rows[i].seq);
    }
  }
  return state;
}

function loadBoundedWorkingSetOrders(): AdminOrder[] {
  const s = getStmts();
  const bySeq = new Map<number, AdminOrder>();
  const activeRows = s.orderActiveNewest.all() as Array<{ seq: number; id: string; payload: string }>;
  for (let i = 0; i < activeRows.length; i++) {
    const row = activeRows[i];
    const order = JSON.parse(String(row.payload)) as AdminOrder;
    if (order?.id !== row.id || !Array.isArray(order.items)) throw new Error('Invalid SQLite order: ' + row.id);
    bySeq.set(Number(row.seq), order);
  }
  const recentRows = s.orderRecentWindow.all(HOT_ORDERS_WINDOW) as Array<{ seq: number; id: string; payload: string }>;
  for (let i = 0; i < recentRows.length; i++) {
    const row = recentRows[i];
    const seq = Number(row.seq);
    if (bySeq.has(seq)) continue;
    const order = JSON.parse(String(row.payload)) as AdminOrder;
    if (order?.id !== row.id || !Array.isArray(order.items)) throw new Error('Invalid SQLite order: ' + row.id);
    bySeq.set(seq, order);
  }
  const sortedSeqs = Array.from(bySeq.keys()).sort((a, b) => b - a);
  return sortedSeqs.map((seq) => bySeq.get(seq)!);
}

function loadSnapshotFromSqlite(): { snapshot: AdminSnapshot; analytics: IncrementalAnalyticsState } | null {
  const db = ensureSqlite();
  const s = getStmts();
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

  const revisionRaw = metaGet('revision');
  const revision = revisionRaw && Number.isFinite(Number(revisionRaw)) ? Number(revisionRaw) : 1;
  const serverNow = metaGet('serverNow') ?? new Date().toISOString();
  activeBusinessDay = metaGet('businessDay') ?? formatShanghaiDateYYYYMMDD(serverNow);

  // Transparently migrate legacy collections('members') JSON blob -> normalized members table
  const legacyMembers = collections.get('members') as MemberRecord[] | undefined;
  migrateLegacyMembersCollectionIfNeeded(db, legacyMembers, serverNow);
  backfillOrderSearchIndexesIfNeeded(db);

  // Determine exact counts and whether to load bounded working sets (O(1) RAM & <30ms cold boot at 100k)
  const metaOrdersCount = Number(metaGet('ordersTotalCount'));
  const metaMembersCount = Number(metaGet('membersTotalCount'));
  const ordersCp = parseOrdersCheckpoint();
  const membersCp = parseMembersCheckpoint();

  const checkpointsFresh = Boolean(
    ordersCp &&
    membersCp &&
    Number.isFinite(metaOrdersCount) &&
    Number.isFinite(metaMembersCount) &&
    ordersCp.ordersCount === metaOrdersCount &&
    membersCp.membersCount === metaMembersCount &&
    ordersCp.revision <= revision &&
    membersCp.revision <= revision &&
    (ordersCp.revision === revision || membersCp.revision === revision),
  );

  if (checkpointsFresh) {
    ordersTotalCount = metaOrdersCount;
    membersTotalCount = metaMembersCount;
  } else {
    ordersTotalCount = Number((s.orderCountAll.get() as { cnt?: number } | undefined)?.cnt ?? 0);
    membersTotalCount = Number((s.memberCountAll.get() as { cnt?: number } | undefined)?.cnt ?? 0);
  }

  isOrdersBounded = ordersTotalCount > FULL_MEMORY_ORDERS_THRESHOLD;
  isMembersBounded = membersTotalCount > FULL_MEMORY_MEMBERS_THRESHOLD;

  let orders: AdminOrder[];
  if (isOrdersBounded) {
    orders = loadBoundedWorkingSetOrders();
  } else {
    const orderRows = db.prepare('SELECT id, payload FROM orders ORDER BY seq DESC').all();
    orders = [];
    for (const row of orderRows) {
      const order = JSON.parse(String(row.payload)) as AdminOrder;
      if (order?.id !== row.id || !Array.isArray(order.items)) throw new Error('Invalid SQLite order: ' + row.id);
      orders.push(order);
    }
    ordersTotalCount = orders.length;
  }

  let members: MemberRecord[];
  if (isMembersBounded) {
    const memberRows = s.memberRecentWindow.all(HOT_MEMBERS_WINDOW) as Array<{ id: string; payload: string }>;
    members = memberRows.map((row) => JSON.parse(String(row.payload)) as MemberRecord);
  } else {
    const memberRows = db.prepare('SELECT id, payload FROM members ORDER BY seq DESC').all() as Array<{ id: string; payload: string }>;
    members = memberRows.map((row) => JSON.parse(String(row.payload)) as MemberRecord);
    membersTotalCount = members.length;
  }

  const maxOrderSeqRow = db.prepare('SELECT MAX(seq) AS maxSeq FROM orders').get() as { maxSeq?: number | null } | undefined;
  orderSeqMax = Math.max(Number(metaGet('orderSeqMax') ?? 0) || 0, Number(maxOrderSeqRow?.maxSeq ?? 0) || 0, ordersTotalCount);
  const maxMemberSeqRow = db.prepare('SELECT MAX(seq) AS maxSeq FROM members').get() as { maxSeq?: number | null } | undefined;
  memberSeqMax = Math.max(Number(metaGet('memberSeqMax') ?? 0) || 0, Number(maxMemberSeqRow?.maxSeq ?? 0) || 0, membersTotalCount);

  const dishes = (collections.get('dishes') as AdminDish[]) ?? [];
  const yesterdayOrders = (collections.get('yesterdayOrders') as AdminOrder[]) ?? [];

  let analytics: IncrementalAnalyticsState;
  if (checkpointsFresh && ordersCp && membersCp) {
    analytics = hydrateIncrementalAnalyticsFromCheckpoints({
      dishes,
      yesterdayOrders,
      loadedOrders: orders,
      loadedMembers: members,
      ordersCheckpoint: ordersCp,
      membersCheckpoint: membersCp,
      keepTerminalOrdersInMap: !isOrdersBounded,
      keepMembersInMap: !isMembersBounded,
    });
  } else {
    analytics = streamRebuildAnalyticsFromSqlite(
      db,
      dishes,
      yesterdayOrders,
      !isOrdersBounded,
      !isMembersBounded,
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      writeAnalyticsCheckpoints(analytics, revision, { orders: true, members: true, forceTraffic: true });
      writeMeta(db, revision, serverNow);
      db.exec('COMMIT');
    } catch {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    }
  }

  const snap: AdminSnapshot = {
    stores: (collections.get('stores') as StoreProfile[]) ?? [],
    dishes,
    orders,
    yesterdayOrders,
    members,
    signageBoards: (collections.get('signageBoards') as SignageBoard[]) ?? [],
    collabTasks: (collections.get('collabTasks') as CollabTask[]) ?? [],
    themeSpec: collections.get('themeSpec') as AdminSnapshot['themeSpec'],
    staffDispatches: (collections.get('staffDispatches') as AdminSnapshot['staffDispatches']) ?? [],
    restockOrders: (collections.get('restockOrders') as AdminSnapshot['restockOrders']) ?? [],
    revision,
    serverNow,
  };
  return { snapshot: snap, analytics };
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

function serializeOrdersFromSqliteRaw(): string {
  const db = ensureSqlite();
  const rows = db.prepare('SELECT payload FROM orders ORDER BY seq DESC').all() as Array<{ payload: string }>;
  if (rows.length === 0) return '[]';
  const parts = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    parts[i] = String(rows[i].payload);
  }
  return `[${parts.join(',')}]`;
}

function serializeMembersFromSqliteRaw(): string {
  const db = ensureSqlite();
  const rows = db.prepare('SELECT payload FROM members ORDER BY seq DESC').all() as Array<{ payload: string }>;
  if (rows.length === 0) return '[]';
  const parts = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    parts[i] = String(rows[i].payload);
  }
  return `[${parts.join(',')}]`;
}

function serializeSnapshotFast(loaded: AdminSnapshot, rev: number): string {
  const serverNow = loaded.serverNow || new Date().toISOString();
  const ordersJson = isOrdersBounded ? serializeOrdersFromSqliteRaw() : stringifyOrdersRef(loaded.orders);
  const membersJson = isMembersBounded ? serializeMembersFromSqliteRaw() : stringifyCollectionRef(loaded.members);
  return (
    `{"stores":${stringifyCollectionRef(loaded.stores)}` +
    `,"dishes":${stringifyCollectionRef(loaded.dishes)}` +
    `,"orders":${ordersJson}` +
    `,"yesterdayOrders":${stringifyOrdersRef(loaded.yesterdayOrders)}` +
    `,"members":${membersJson}` +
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
    if (isOrdersBounded || isMembersBounded) {
      incrementalState = streamRebuildAnalyticsFromSqlite(
        ensureSqlite(),
        loaded.dishes,
        loaded.yesterdayOrders ?? [],
        !isOrdersBounded,
        !isMembersBounded,
      );
    } else {
      incrementalState = createIncrementalAnalyticsState(loaded);
    }
  }
  return incrementalState;
}

function invalidateDerivedCaches(patch?: SnapshotDeltaPatch, analyticsAlreadyApplied = false): void {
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
    ordersPageCache.clear();
    membersPageCache.clear();
    yanhuExportCache = null;
    ssrShellCache = null;
    if (!analyticsAlreadyApplied) {
      incrementalState = memoryDb ? createIncrementalAnalyticsState(memoryDb) : null;
    }
    return;
  }

  if (incrementalState && !analyticsAlreadyApplied) {
    applyDeltaToIncrementalAnalytics(incrementalState, patch, {
      keepTerminalOrdersInMap: !isOrdersBounded,
      keepMembersInMap: !isMembersBounded,
    });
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
    ordersPageCache.clear();
    overviewTouched = true;
  }

  if (patch.memberUpsert) {
    domainRevs.members = currentRevision;
    endpointCache.delete('members');
    membersPageCache.clear();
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
    if (fromSqlite) {
      const normalized = normalizeLoadedSnapshot(fromSqlite.snapshot);
      const revision = Math.max(currentRevision, normalized.revision ?? 1);
      const serverNow = normalized.serverNow || new Date().toISOString();
      const loaded = { ...normalized, revision, serverNow };
      currentRevision = revision;
      syncAllDomainRevs(revision);
      loadedFromDisk = true;
      memoryDb = loaded;
      incrementalState = fromSqlite.analytics;
      return loaded;
    }

    const migrated = migrateLegacySnapshot();
    const snapshot = migrated ?? loadCreateInitialSnapshot()();
    const revision = Math.max(currentRevision, snapshot.revision ?? 1);
    const serverNow = new Date().toISOString();
    const loadedFull = { ...snapshot, revision, serverNow };
    const analytics = createIncrementalAnalyticsState(loadedFull);
    writeFullSnapshotToSqlite(loadedFull, revision, serverNow, true, analytics);

    isOrdersBounded = ordersTotalCount > FULL_MEMORY_ORDERS_THRESHOLD;
    isMembersBounded = membersTotalCount > FULL_MEMORY_MEMBERS_THRESHOLD;
    const loaded: AdminSnapshot =
      isOrdersBounded || isMembersBounded
        ? {
            ...loadedFull,
            orders: isOrdersBounded ? loadBoundedWorkingSetOrders() : loadedFull.orders,
            members: isMembersBounded ? loadedFull.members.slice(0, HOT_MEMBERS_WINDOW) : loadedFull.members,
          }
        : loadedFull;

    if (isOrdersBounded) {
      analytics.todayOrdersById.clear();
      analytics.orderBasePrepMinutesById.clear();
      for (const o of loaded.orders) {
        if (ACTIVE_ORDER_STATUSES.has(o.status)) {
          analytics.todayOrdersById.set(o.id, o);
        }
      }
    }
    if (isMembersBounded) {
      analytics.memberById.clear();
    }

    currentRevision = revision;
    syncAllDomainRevs(revision);
    loadedFromDisk = migrated !== null;
    usedSeedFallback ||= !migrated;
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
    sqliteStmts = null;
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
  memberSeqMax = 0;
  ordersTotalCount = 0;
  membersTotalCount = 0;
  isOrdersBounded = false;
  isMembersBounded = false;
  activeBusinessDay = '';
  lastPersistedTrafficEpoch = -1;

  compactionCount = 0;
  walWriteBatches = 0;
  walSyncCount = 0;
  lastReplayedWalEntries = 0;
  lastReplayDurationMs = 0;
  lastCompactionDurationMs = 0;
  clearLastPersistenceError();

  endpointCache.clear();
  ordersPageCache.clear();
  ordersPageCacheRev = -1;
  membersPageCache.clear();
  membersPageCacheRev = -1;
  bootstrapInlineScriptCache = null;
  ssrShellCache = null;
  yanhuExportCache = null;
  syncAllDomainRevs(1);
}

function updateBoundedOrdersInMemory(
  prevOrders: readonly AdminOrder[],
  upserts: readonly AdminOrder[],
  evictedIds?: readonly string[],
): AdminOrder[] {
  const evictedSet = evictedIds && evictedIds.length > 0 ? new Set(evictedIds) : null;
  const upsertById = new Map<string, AdminOrder>();
  for (let i = 0; i < upserts.length; i++) {
    upsertById.set(upserts[i].id, upserts[i]);
  }
  const seen = new Set<string>();
  const next: AdminOrder[] = [];
  for (let i = 0; i < upserts.length; i++) {
    const o = upserts[i];
    if (evictedSet?.has(o.id) || seen.has(o.id)) continue;
    seen.add(o.id);
    next.push(o);
  }
  for (let i = 0; i < prevOrders.length; i++) {
    const o = prevOrders[i];
    if (evictedSet?.has(o.id) || seen.has(o.id)) continue;
    if (isOrdersBounded && next.length >= HOT_ORDERS_WINDOW && !ACTIVE_ORDER_STATUSES.has(o.status)) {
      continue;
    }
    seen.add(o.id);
    next.push(o);
  }
  return next;
}

function updateBoundedMembersInMemory(
  prevMembers: readonly MemberRecord[],
  upserted: MemberRecord,
): MemberRecord[] {
  const idx = prevMembers.findIndex((m) => m.id === upserted.id);
  if (idx !== -1) {
    const next = prevMembers.slice();
    next[idx] = upserted;
    return next;
  }
  const next = [upserted, ...prevMembers];
  if (isMembersBounded && next.length > HOT_MEMBERS_WINDOW) {
    next.length = HOT_MEMBERS_WINDOW;
  }
  return next;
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
  let analyticsApplied = false;
  let fullAnalytics: IncrementalAnalyticsState | null = null;

  // Commit to SQLite FIRST; if durable write fails, throw without mutating
  // in-memory state, incrementing revision, or emitting SSE events.
  try {
    if (patch && !patch.fullReset && prevDb) {
      const hints = collectDeltaHintsForPatch(patch);
      writePatchToSqlite(stamped, patch, nextRevision, serverNow, hints);
      analyticsApplied = incrementalState !== null;
    } else {
      fullAnalytics = createIncrementalAnalyticsState(stamped);
      writeFullSnapshotToSqlite(stamped, nextRevision, serverNow, false, fullAnalytics);
      analyticsApplied = true;
    }
    walSyncCount += 1;
  } catch (err) {
    recordPersistenceError('snapshot_write', err, getSqliteFilePath());
    throw err;
  }

  isOrdersBounded = ordersTotalCount > FULL_MEMORY_ORDERS_THRESHOLD;
  isMembersBounded = membersTotalCount > FULL_MEMORY_MEMBERS_THRESHOLD;

  let committedSnap = stamped;
  if (!patch || patch.fullReset || !prevDb) {
    if (isOrdersBounded || isMembersBounded) {
      committedSnap = {
        ...stamped,
        orders: isOrdersBounded ? loadBoundedWorkingSetOrders() : stamped.orders,
        members: isMembersBounded ? stamped.members.slice(0, HOT_MEMBERS_WINDOW) : stamped.members,
      };
    }
    if (fullAnalytics) {
      if (isOrdersBounded) {
        fullAnalytics.todayOrdersById.clear();
        fullAnalytics.orderBasePrepMinutesById.clear();
        for (const o of committedSnap.orders) {
          if (ACTIVE_ORDER_STATUSES.has(o.status)) {
            fullAnalytics.todayOrdersById.set(o.id, o);
          }
        }
      }
      if (isMembersBounded) {
        fullAnalytics.memberById.clear();
      }
      incrementalState = fullAnalytics;
    }
  } else if (isOrdersBounded || isMembersBounded) {
    const nextOrders =
      isOrdersBounded && (patch.orderUpsert || patch.ordersUpsert || patch.evictedOrderIds)
        ? updateBoundedOrdersInMemory(
            prevDb.orders,
            [
              ...(patch.orderUpsert ? [patch.orderUpsert] : []),
              ...(patch.ordersUpsert ?? []),
            ],
            patch.evictedOrderIds,
          )
        : stamped.orders;
    const nextMembers =
      isMembersBounded && patch.memberUpsert
        ? updateBoundedMembersInMemory(prevDb.members, patch.memberUpsert)
        : stamped.members;
    if (nextOrders !== stamped.orders || nextMembers !== stamped.members) {
      committedSnap = { ...stamped, orders: nextOrders, members: nextMembers };
    }
  }

  currentRevision = nextRevision;
  memoryDb = committedSnap;
  invalidateDerivedCaches(patch, analyticsApplied);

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

// ---------------------------------------------------------------------------
// O(1) / O(log N) Atomic Entity Helpers for server.ts (zero N-element copies)
// ---------------------------------------------------------------------------

export function getOrderById(orderId: string): AdminOrder | null {
  const db = ensureLoaded();
  const inc = ensureIncrementalState(db);
  const inActive = inc.todayOrdersById.get(orderId);
  if (inActive) return inActive;
  if (!isOrdersBounded) {
    const idx = findByIdIndex(db.orders, orderId);
    return idx !== -1 ? db.orders[idx] : null;
  }
  return getOrderByIdFromSqlite(orderId);
}

export function getOrdersTotalCount(): number {
  ensureLoaded();
  return ordersTotalCount;
}

export function upsertOrdersAtomic(
  upsertedOrders: AdminOrder[],
  evictedOrderIds?: string[],
): void {
  if (upsertedOrders.length === 0 && (!evictedOrderIds || evictedOrderIds.length === 0)) return;
  const db = ensureLoaded();
  const patch: SnapshotDeltaPatch =
    upsertedOrders.length === 1
      ? {
          orderUpsert: upsertedOrders[0],
          ...(evictedOrderIds && evictedOrderIds.length > 0 ? { evictedOrderIds } : {}),
        }
      : {
          ordersUpsert: upsertedOrders,
          ...(evictedOrderIds && evictedOrderIds.length > 0 ? { evictedOrderIds } : {}),
        };

  let nextOrders: AdminOrder[];
  if (isOrdersBounded) {
    nextOrders = updateBoundedOrdersInMemory(db.orders, upsertedOrders, evictedOrderIds);
  } else if (upsertedOrders.length === 1 && (!evictedOrderIds || evictedOrderIds.length === 0)) {
    const target = upsertedOrders[0];
    const idx = findByIdIndex(db.orders, target.id);
    if (idx !== -1) {
      nextOrders = replaceByIdAt(db.orders, idx, target);
    } else {
      nextOrders = [target, ...db.orders];
    }
  } else {
    nextOrders = updateBoundedOrdersInMemory(db.orders, upsertedOrders, evictedOrderIds);
  }
  persistDb({ ...db, orders: nextOrders }, patch);
}

export function getMemberById(memberId: string): MemberRecord | null {
  const db = ensureLoaded();
  if (!isMembersBounded) {
    const idx = findByIdIndex(db.members, memberId);
    return idx !== -1 ? db.members[idx] : null;
  }
  return getMemberByIdFromSqlite(memberId);
}

export function memberPhoneExists(phone: string): boolean {
  ensureLoaded();
  return Boolean(getStmts().memberPhoneExists.get(phone));
}

export function getMembersTotalCount(): number {
  ensureLoaded();
  return membersTotalCount;
}

export function upsertMemberAtomic(member: MemberRecord): void {
  const db = ensureLoaded();
  let nextMembers: MemberRecord[];
  if (isMembersBounded) {
    nextMembers = updateBoundedMembersInMemory(db.members, member);
  } else {
    const idx = findByIdIndex(db.members, member.id);
    nextMembers = idx !== -1 ? replaceByIdAt(db.members, idx, member) : [member, ...db.members];
  }
  persistDb({ ...db, members: nextMembers }, { memberUpsert: member });
}

/**
 * Atomic business-day rollover inside BEGIN IMMEDIATE:
 * archives completed/cancelled orders into yesterdayOrders, retains still-active
 * kitchen orders (待接单/炒制中/待取餐) into the new business day, rebuilds
 * todayRollupByStore & checkpoints atomically, and increments revision.
 */
export function rolloverBusinessDay(nextBusinessDay?: string): {
  archivedCount: number;
  activeRetainedCount: number;
  businessDay: string;
  revision: number;
} {
  const loaded = ensureLoaded();
  const db = ensureSqlite();
  const s = getStmts();
  const prevRevision = currentRevision;
  const nextRevision = currentRevision + 1;
  const serverNow = new Date().toISOString();
  const targetDay = nextBusinessDay || formatShanghaiDateYYYYMMDD(serverNow);

  const terminalRows = db
    .prepare("SELECT payload FROM orders WHERE status NOT IN ('待接单', '炒制中', '待取餐') ORDER BY seq DESC")
    .all() as Array<{ payload: string }>;
  const activeRows = s.orderActiveNewest.all() as Array<{ seq: number; id: string; payload: string }>;
  const archivedOrders = terminalRows.map((r) => JSON.parse(String(r.payload)) as AdminOrder);
  const retainedActiveOrders = activeRows.map((r) => JSON.parse(String(r.payload)) as AdminOrder);

  const nextSnap: AdminSnapshot = {
    ...loaded,
    orders: retainedActiveOrders,
    yesterdayOrders: archivedOrders,
    revision: nextRevision,
    serverNow,
  };

  const nextAnalytics = createIncrementalAnalyticsState({
    stores: nextSnap.stores,
    dishes: nextSnap.dishes,
    orders: retainedActiveOrders,
    yesterdayOrders: archivedOrders,
    members: [],
  });
  // Preserve member summaries from existing incremental state or checkpoint
  const curInc = ensureIncrementalState(loaded);
  for (const [sid, sum] of curInc.memberSummaryByStore.entries()) {
    nextAnalytics.memberSummaryByStore.set(sid, { ...sum });
  }
  if (!isMembersBounded) {
    for (const m of loaded.members) nextAnalytics.memberById.set(m.id, m);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    activeBusinessDay = targetDay;
    writeCollection(db, nextSnap, 'yesterdayOrders');
    db.exec('DELETE FROM orders');
    db.exec("INSERT INTO orders_fts(orders_fts) VALUES ('delete-all')");
    db.exec('DELETE FROM order_search_tokens');
    orderSeqMax = retainedActiveOrders.length;
    ordersTotalCount = retainedActiveOrders.length;
    for (let i = 0; i < retainedActiveOrders.length; i++) {
      const o = retainedActiveOrders[i];
      const seq = retainedActiveOrders.length - i;
      const st = orderSearchText(o);
      s.orderUpsert.run(seq, o.id, o.storeId ?? null, o.status ?? null, o.diningType ?? null, JSON.stringify(o), st);
      s.orderFtsInsert.run(seq, st);
      for (const tok of extractShortTokens(st)) s.orderTokenInsert.run(tok, seq);
    }
    writeAnalyticsCheckpoints(nextAnalytics, nextRevision, { orders: true, members: true, forceTraffic: true });
    writeMeta(db, nextRevision, serverNow);
    db.exec('COMMIT');
    walSyncCount += 1;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }

  isOrdersBounded = ordersTotalCount > FULL_MEMORY_ORDERS_THRESHOLD;
  currentRevision = nextRevision;
  memoryDb = nextSnap;
  incrementalState = nextAnalytics;
  invalidateDerivedCaches({ fullReset: true }, true);

  if (subscribers.size > 0) {
    const eventMeta: SseSnapshotEvent = {
      revision: currentRevision,
      prevRevision,
      serverNow,
      patch: { fullReset: true },
    };
    const preformattedFrame = `event: snapshot\ndata: ${JSON.stringify(eventMeta)}\n\n`;
    for (const listener of subscribers) {
      try {
        listener(eventMeta, preformattedFrame);
      } catch {
        // ignore
      }
    }
  }
  scheduleHtmlPrewarm();

  return {
    archivedCount: archivedOrders.length,
    activeRetainedCount: retainedActiveOrders.length,
    businessDay: targetDay,
    revision: currentRevision,
  };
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
 * Builds the thin SSR bootstrap: no dishes (deferred to /api/v1/dishes),
 * no members (deferred to /api/v1/members), no yesterdayOrders, no full-order
 * dump — only active orders (topped up with newest terminal orders to 30 via
 * O(active + 30) indexed SQLite lookups) plus the precomputed 'all' overview bundle.
 */
function buildThinBootstrap(loaded: AdminSnapshot): ThinAdminBootstrap {
  const inc = ensureIncrementalState(loaded);
  const workingOrders = loaded.orders ?? [];

  // Working set already holds all active orders + newest 200 in seq DESC order
  // (zero SQLite roundtrip & zero JSON.parse on the hot GET / rebuild path).
  const activeOrders: AdminOrder[] = [];
  const selectedIds = new Set<string>();
  const scanLimit = isOrdersBounded ? workingOrders.length : Math.min(workingOrders.length, 250);
  for (let i = 0; i < scanLimit; i++) {
    const o = workingOrders[i];
    if (ACTIVE_ORDER_STATUSES.has(o.status)) {
      selectedIds.add(o.id);
    }
  }
  // If any active orders exist beyond the first 250 in an unbounded small DB, include them too
  if (!isOrdersBounded && workingOrders.length > 250) {
    for (const o of inc.activeCookingById.values()) selectedIds.add(o.id);
    for (const storeMap of inc.activeOrdersByStore.values()) {
      for (const id of storeMap.keys()) selectedIds.add(id);
    }
    const pendingPickup = projectIncrementalOrdersCount(inc, 'all', '待取餐');
    if (pendingPickup > 0) {
      let seenPickup = 0;
      for (let i = 0; i < workingOrders.length && seenPickup < pendingPickup; i++) {
        if (workingOrders[i].status === '待取餐') {
          selectedIds.add(workingOrders[i].id);
          seenPickup += 1;
        }
      }
    }
  }
  if (selectedIds.size < 30) {
    for (let i = 0; i < workingOrders.length && selectedIds.size < 30; i++) {
      if (!selectedIds.has(workingOrders[i].id)) {
        selectedIds.add(workingOrders[i].id);
      }
    }
  }
  for (let i = 0; i < workingOrders.length; i++) {
    if (selectedIds.has(workingOrders[i].id)) {
      activeOrders.push(workingOrders[i]);
      if (activeOrders.length >= selectedIds.size) break;
    }
  }

  const totalOrders = ordersTotalCount;
  const hasMore = activeOrders.length < totalOrders;
  let lastSeq: number | null = null;
  if (hasMore && activeOrders.length > 0) {
    const lastRow = getStmts().orderSeqAndSearchById.get(activeOrders[activeOrders.length - 1].id) as
      | { seq?: number }
      | undefined;
    if (lastRow?.seq !== undefined) lastSeq = Number(lastRow.seq);
  }

  return {
    revision: currentRevision,
    serverNow: loaded.serverNow || new Date().toISOString(),
    stores: loaded.stores,
    dishes: [],
    dishesDeferred: true,
    members: [],
    membersDeferred: true,
    membersTotalCount,
    signageBoards: loaded.signageBoards,
    collabTasks: loaded.collabTasks,
    restockOrders: loaded.restockOrders ?? [],
    staffDispatches: loaded.staffDispatches ?? [],
    themeSpec: loaded.themeSpec,
    activeOrders,
    ordersTotalCount: totalOrders,
    ordersHasMore: hasMore,
    ordersNextCursor: hasMore ? String(activeOrders.length) : null,
    ordersNextKeysetCursor: hasMore && lastSeq !== null ? `seq:${lastSeq}` : null,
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
const ordersPageCache = new Map<string, SerializedEndpointEntry>();

const MAX_MEMBERS_PAGE_CACHE = 64;
let membersPageCacheRev = -1;
const membersPageCache = new Map<string, SerializedEndpointEntry>();

const ORDER_ID_PREFIX_RE = /^hsl-[0-9a-z-]+$/i;

function computePrefixUpperBound(prefix: string): string {
  return prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
}

function parseKeysetSeqCursor(rawCursor: string | undefined): number | null {
  if (!rawCursor || !rawCursor.startsWith('seq:')) return null;
  const parsed = Number.parseInt(rawCursor.slice(4), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function getPaginatedOrdersEtag(normalizedQuery: string): string {
  ensureLoaded();
  return `W/"${dbInstanceToken}-orders-page-${domainRevs.orders}-${crypto
    .createHash('sha256')
    .update(normalizedQuery, 'utf-8')
    .digest('hex')
    .slice(0, 12)}"`;
}

function getOrBuildPaginatedOrdersEntry(
  params: {
    storeId?: string;
    status?: string;
    diningType?: string;
    q?: string;
    limit?: number;
    cursor?: string;
  },
  normalizedQuery: string,
): SerializedEndpointEntry {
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
  const entry: SerializedEndpointEntry = {
    domainRev: domainRevs.orders,
    snapshotRev: currentRevision,
    etag,
    jsonBuffer: Buffer.from(JSON.stringify(result), 'utf-8'),
    gzipBuffer: null,
    brBuffer: null,
    gzipPromise: null,
    brPromise: null,
  };
  if (ordersPageCache.size >= MAX_ORDERS_PAGE_CACHE) {
    const oldestKey = ordersPageCache.keys().next().value;
    if (oldestKey !== undefined) ordersPageCache.delete(oldestKey);
  }
  ordersPageCache.set(normalizedQuery, entry);
  return entry;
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
  const entry = getOrBuildPaginatedOrdersEntry(params, normalizedQuery);
  return { etag: entry.etag, body: entry.jsonBuffer };
}

export async function getSerializedPaginatedOrdersAsync(
  params: {
    storeId?: string;
    status?: string;
    diningType?: string;
    q?: string;
    limit?: number;
    cursor?: string;
  },
  normalizedQuery: string,
  encoding: PrecompressedEncoding,
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const entry = getOrBuildPaginatedOrdersEntry(params, normalizedQuery);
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

  const keysetSeq = parseKeysetSeqCursor(params.cursor);
  const rawOffset = keysetSeq !== null || params.cursor === undefined ? 0 : Number.parseInt(params.cursor, 10);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;

  const distribution = projectIncrementalOrderStatusDistribution(inc, storeFilter);
  const db = ensureSqlite();

  const buildFilterClauses = (colPrefix: string): { clauses: string[]; args: Array<string | number> } => {
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (storeFilter !== 'all') {
      clauses.push(`${colPrefix}store_id = ?`);
      args.push(storeFilter);
    }
    if (statusParam === 'active') {
      clauses.push(`${colPrefix}status IN (?, ?, ?)`);
      args.push('待接单', '炒制中', '待取餐');
    } else if (statusParam && statusParam !== 'all' && VALID_ORDER_STATUSES.has(statusParam as OrderStatus)) {
      clauses.push(`${colPrefix}status = ?`);
      args.push(statusParam);
    }
    if (diningType !== undefined) {
      clauses.push(`${colPrefix}dining_type = ?`);
      args.push(diningType);
    }
    return { clauses, args };
  };

  // Path 0: No text search (q === '') — O(1) incremental count + indexed/keyset page fetch
  if (q.length === 0) {
    const totalCount = projectIncrementalOrdersCount(inc, storeFilter, statusParam, diningType);
    const { clauses, args } = buildFilterClauses('');
    if (keysetSeq !== null) {
      clauses.push('seq < ?');
      args.push(keysetSeq);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT seq, payload FROM orders ${whereSql} ORDER BY seq DESC LIMIT ?`)
            .all(...args, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT seq, payload FROM orders ${whereSql} ORDER BY seq DESC LIMIT ? OFFSET ?`)
            .all(...args, limit, offset) as Array<{ seq: number; payload: string }>);

    const hasMore =
      keysetSeq !== null ? rows.length > limit : offset + rows.length < totalCount;
    const pageRows = keysetSeq !== null && rows.length > limit ? rows.slice(0, limit) : rows;
    const items: AdminOrder[] = [];
    let lastSeq: number | null = null;
    for (let i = 0; i < pageRows.length; i++) {
      lastSeq = Number(pageRows[i].seq);
      try {
        items.push(JSON.parse(String(pageRows[i].payload)) as AdminOrder);
      } catch {
        // Skip corrupt row payloads
      }
    }
    const nextKeysetCursor = hasMore && lastSeq !== null ? `seq:${lastSeq}` : null;
    const nextCursor =
      keysetSeq !== null
        ? nextKeysetCursor
        : hasMore
          ? String(offset + items.length)
          : null;

    return {
      revision: currentRevision,
      serverNow: loaded.serverNow || new Date().toISOString(),
      items,
      totalCount,
      hasMore,
      nextCursor,
      nextKeysetCursor,
      distribution,
    };
  }

  // Hybrid zero-false-negative text search across ALL query lengths:
  //   (A) Order ID prefix/exact ('HSL-...') -> existing orders(id) UNIQUE B-tree (~0.02 ms)
  //   (B) q.length >= 3 -> SQLite FTS5 trigram (~0.4 ms) + residual LIKE check + LIMIT (limit+1)
  //   (C) q.length <= 2 -> order_search_tokens(token, seq DESC) WITHOUT ROWID (<0.5 ms common & rare)
  const escapedLike = `%${escapeLikePattern(q)}%`;
  let rows: Array<{ seq: number; payload: string }> = [];
  let countBaseFromAndWhere = '';
  let countBaseArgs: Array<string | number> = [];

  if (q.length >= 6 && ORDER_ID_PREFIX_RE.test(q)) {
    const upperPrefix = q.toUpperCase();
    const upperBound = computePrefixUpperBound(upperPrefix);
    const { clauses, args } = buildFilterClauses('');
    const baseClauses = ['id >= ? AND id < ?', ...clauses];
    const baseArgs: Array<string | number> = [upperPrefix, upperBound, ...args];
    const pageClauses = keysetSeq !== null ? [...baseClauses, 'seq < ?'] : baseClauses;
    const pageArgs = keysetSeq !== null ? [...baseArgs, keysetSeq] : baseArgs;
    const whereSql = `WHERE ${pageClauses.join(' AND ')}`;
    rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT seq, payload FROM orders ${whereSql} ORDER BY seq DESC LIMIT ?`)
            .all(...pageArgs, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT seq, payload FROM orders ${whereSql} ORDER BY seq DESC LIMIT ? OFFSET ?`)
            .all(...pageArgs, limit + 1, offset) as Array<{ seq: number; payload: string }>);
    if (rows.length > 0) {
      countBaseFromAndWhere = `FROM orders WHERE ${baseClauses.join(' AND ')}`;
      countBaseArgs = baseArgs;
    }
  }

  if (countBaseFromAndWhere === '' && q.length >= 3) {
    const ftsQuery = `"${q.replace(/"/g, '""')}"`;
    const { clauses, args } = buildFilterClauses('o.');
    const baseClauses = ["orders_fts MATCH ?", "o.search_text LIKE ? ESCAPE '\\'", ...clauses];
    const baseArgs: Array<string | number> = [ftsQuery, escapedLike, ...args];
    const pageClauses = keysetSeq !== null ? [...baseClauses, 'o.seq < ?'] : baseClauses;
    const pageArgs = keysetSeq !== null ? [...baseArgs, keysetSeq] : baseArgs;
    const fromJoin = 'FROM orders_fts f JOIN orders o ON o.seq = f.rowid';
    const whereSql = `WHERE ${pageClauses.join(' AND ')}`;
    rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT o.seq, o.payload ${fromJoin} ${whereSql} ORDER BY o.seq DESC LIMIT ?`)
            .all(...pageArgs, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT o.seq, o.payload ${fromJoin} ${whereSql} ORDER BY o.seq DESC LIMIT ? OFFSET ?`)
            .all(...pageArgs, limit + 1, offset) as Array<{ seq: number; payload: string }>);
    if (clauses.length === 0) {
      // Index-only FTS5 count avoids reading 1,001 payload rows when no store/status/dining filter applies
      countBaseFromAndWhere = 'FROM orders_fts WHERE orders_fts MATCH ?';
      countBaseArgs = [ftsQuery];
    } else {
      countBaseFromAndWhere = `${fromJoin} WHERE ${baseClauses.join(' AND ')}`;
      countBaseArgs = baseArgs;
    }
  } else if (countBaseFromAndWhere === '') {
    // 1-char or 2-char query: WITHOUT ROWID inverted index (token, seq DESC)
    const tokenKey = q.length === 1 ? `1:${q}` : `2:${q}`;
    const { clauses, args } = buildFilterClauses('o.');
    const baseClauses = ['t.token = ?', ...clauses];
    const baseArgs: Array<string | number> = [tokenKey, ...args];
    const pageClauses = keysetSeq !== null ? [...baseClauses, 't.seq < ?'] : baseClauses;
    const pageArgs = keysetSeq !== null ? [...baseArgs, keysetSeq] : baseArgs;
    const fromJoin = 'FROM order_search_tokens t JOIN orders o ON o.seq = t.seq';
    const whereSql = `WHERE ${pageClauses.join(' AND ')}`;
    rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT o.seq, o.payload ${fromJoin} ${whereSql} ORDER BY t.seq DESC LIMIT ?`)
            .all(...pageArgs, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT o.seq, o.payload ${fromJoin} ${whereSql} ORDER BY t.seq DESC LIMIT ? OFFSET ?`)
            .all(...pageArgs, limit + 1, offset) as Array<{ seq: number; payload: string }>);
    if (clauses.length === 0) {
      // Index-only count on WITHOUT ROWID B-tree (<0.1ms vs 7ms joining orders table)
      countBaseFromAndWhere = 'FROM order_search_tokens WHERE token = ?';
      countBaseArgs = [tokenKey];
    } else {
      countBaseFromAndWhere = `${fromJoin} WHERE ${baseClauses.join(' AND ')}`;
      countBaseArgs = baseArgs;
    }
  }

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items: AdminOrder[] = [];
  let lastSeq: number | null = null;
  for (let i = 0; i < pageRows.length; i++) {
    lastSeq = Number(pageRows[i].seq);
    try {
      items.push(JSON.parse(String(pageRows[i].payload)) as AdminOrder);
    } catch {
      // Skip corrupt row payloads
    }
  }

  // Exact count on single-page results with zero extra SQL; bounded count (<=1001) on multi-page search
  let totalCount: number;
  if (!hasMore && keysetSeq === null) {
    totalCount = offset + items.length;
  } else {
    const cntRow = db
      .prepare(`SELECT COUNT(*) AS total FROM (SELECT 1 ${countBaseFromAndWhere} LIMIT 1001)`)
      .get(...countBaseArgs) as { total?: number } | undefined;
    totalCount = Math.max(offset + items.length, Number(cntRow?.total ?? items.length));
  }

  const nextKeysetCursor = hasMore && lastSeq !== null ? `seq:${lastSeq}` : null;
  const nextCursor =
    keysetSeq !== null
      ? nextKeysetCursor
      : hasMore
        ? String(offset + items.length)
        : null;

  return {
    revision: currentRevision,
    serverNow: loaded.serverNow || new Date().toISOString(),
    items,
    totalCount,
    hasMore,
    nextCursor,
    nextKeysetCursor,
    distribution,
  };
}

// ---------------------------------------------------------------------------
// Paginated Members Directory (Normalized SQLite + O(1) Fleet Summary + Br/Gz)
// ---------------------------------------------------------------------------

export function getPaginatedMembersEtag(normalizedQuery: string): string {
  ensureLoaded();
  return `W/"${dbInstanceToken}-members-page-${domainRevs.members}-${crypto
    .createHash('sha256')
    .update(normalizedQuery, 'utf-8')
    .digest('hex')
    .slice(0, 12)}"`;
}

export function queryPaginatedMembers(params: {
  storeId?: string;
  plan?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}): PaginatedMembersResponse {
  const loaded = ensureLoaded();
  const inc = ensureIncrementalState(loaded);

  const storeFilter: StoreId | 'all' =
    params.storeId === 'all' || (params.storeId !== undefined && VALID_STORE_IDS.has(params.storeId as StoreId))
      ? (params.storeId as StoreId | 'all')
      : 'all';

  const planFilter: 'all' | 'active' | 'none' =
    params.plan === 'active' || params.plan === 'none' ? params.plan : 'all';
  const q = (params.q ?? '').trim().toLowerCase();

  const rawLimit = params.limit === undefined ? 50 : params.limit;
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 50;

  const keysetSeq = parseKeysetSeqCursor(params.cursor);
  const rawOffset = keysetSeq !== null || params.cursor === undefined ? 0 : Number.parseInt(params.cursor, 10);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;

  const summary = projectIncrementalMemberSummary(inc, storeFilter);
  const db = ensureSqlite();

  const clauses: string[] = [];
  const args: Array<string | number> = [];
  const colPrefix = q.length >= 3 ? 'm.' : '';
  if (storeFilter !== 'all') {
    clauses.push(`${colPrefix}home_store_id = ?`);
    args.push(storeFilter);
  }
  if (planFilter === 'active') {
    clauses.push(`${colPrefix}has_plan = 1`);
  } else if (planFilter === 'none') {
    clauses.push(`${colPrefix}has_plan = 0`);
  }

  let rows: Array<{ seq: number; payload: string }>;
  let totalCount: number;

  if (q.length === 0) {
    totalCount =
      planFilter === 'active'
        ? summary.activePlanCount
        : planFilter === 'none'
          ? summary.nonePlanCount
          : summary.totalCount;
    if (keysetSeq !== null) {
      clauses.push('seq < ?');
      args.push(keysetSeq);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT seq, payload FROM members ${whereSql} ORDER BY seq DESC LIMIT ?`)
            .all(...args, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT seq, payload FROM members ${whereSql} ORDER BY seq DESC LIMIT ? OFFSET ?`)
            .all(...args, limit + 1, offset) as Array<{ seq: number; payload: string }>);
  } else if (q.length >= 3) {
    const ftsQuery = `"${q.replace(/"/g, '""')}"`;
    const escapedLike = `%${escapeLikePattern(q)}%`;
    const baseClauses = ['members_fts MATCH ?', "m.search_text LIKE ? ESCAPE '\\'", ...clauses];
    const baseArgs: Array<string | number> = [ftsQuery, escapedLike, ...args];
    const pageClauses = keysetSeq !== null ? [...baseClauses, 'm.seq < ?'] : baseClauses;
    const pageArgs = keysetSeq !== null ? [...baseArgs, keysetSeq] : baseArgs;
    const fromJoin = 'FROM members_fts f JOIN members m ON m.seq = f.rowid';
    rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT m.seq, m.payload ${fromJoin} WHERE ${pageClauses.join(' AND ')} ORDER BY m.seq DESC LIMIT ?`)
            .all(...pageArgs, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT m.seq, m.payload ${fromJoin} WHERE ${pageClauses.join(' AND ')} ORDER BY m.seq DESC LIMIT ? OFFSET ?`)
            .all(...pageArgs, limit + 1, offset) as Array<{ seq: number; payload: string }>);
    if (rows.length <= limit && keysetSeq === null) {
      totalCount = offset + rows.length;
    } else {
      const cnt = db
        .prepare(`SELECT COUNT(*) AS total FROM (SELECT 1 ${fromJoin} WHERE ${baseClauses.join(' AND ')} LIMIT 1001)`)
        .get(...baseArgs) as { total?: number } | undefined;
      totalCount = Math.max(offset + Math.min(rows.length, limit), Number(cnt?.total ?? rows.length));
    }
  } else {
    const escapedLike = `%${escapeLikePattern(q)}%`;
    const baseClauses = ["search_text LIKE ? ESCAPE '\\'", ...clauses];
    const baseArgs: Array<string | number> = [escapedLike, ...args];
    const pageClauses = keysetSeq !== null ? [...baseClauses, 'seq < ?'] : baseClauses;
    const pageArgs = keysetSeq !== null ? [...baseArgs, keysetSeq] : baseArgs;
    rows =
      keysetSeq !== null
        ? (db
            .prepare(`SELECT seq, payload FROM members WHERE ${pageClauses.join(' AND ')} ORDER BY seq DESC LIMIT ?`)
            .all(...pageArgs, limit + 1) as Array<{ seq: number; payload: string }>)
        : (db
            .prepare(`SELECT seq, payload FROM members WHERE ${pageClauses.join(' AND ')} ORDER BY seq DESC LIMIT ? OFFSET ?`)
            .all(...pageArgs, limit + 1, offset) as Array<{ seq: number; payload: string }>);
    if (rows.length <= limit && keysetSeq === null) {
      totalCount = offset + rows.length;
    } else {
      const cnt = db
        .prepare(`SELECT COUNT(*) AS total FROM (SELECT 1 FROM members WHERE ${baseClauses.join(' AND ')} LIMIT 1001)`)
        .get(...baseArgs) as { total?: number } | undefined;
      totalCount = Math.max(offset + Math.min(rows.length, limit), Number(cnt?.total ?? rows.length));
    }
  }

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items: MemberRecord[] = [];
  let lastSeq: number | null = null;
  for (let i = 0; i < pageRows.length; i++) {
    lastSeq = Number(pageRows[i].seq);
    try {
      items.push(JSON.parse(String(pageRows[i].payload)) as MemberRecord);
    } catch {
      // skip corrupt payload
    }
  }

  const nextCursor = hasMore && lastSeq !== null ? `seq:${lastSeq}` : null;

  return {
    revision: currentRevision,
    serverNow: loaded.serverNow || new Date().toISOString(),
    items,
    totalCount,
    hasMore,
    nextCursor,
    summary,
  };
}

export async function getSerializedPaginatedMembersAsync(
  params: {
    storeId?: string;
    plan?: string;
    q?: string;
    limit?: number;
    cursor?: string;
  },
  normalizedQuery: string,
  encoding: PrecompressedEncoding,
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  ensureLoaded();
  if (membersPageCacheRev !== domainRevs.members) {
    membersPageCache.clear();
    membersPageCacheRev = domainRevs.members;
  }
  let entry = membersPageCache.get(normalizedQuery);
  if (!entry) {
    const etag = getPaginatedMembersEtag(normalizedQuery);
    const result = queryPaginatedMembers(params);
    entry = {
      domainRev: domainRevs.members,
      snapshotRev: currentRevision,
      etag,
      jsonBuffer: Buffer.from(JSON.stringify(result), 'utf-8'),
      gzipBuffer: null,
      brBuffer: null,
      gzipPromise: null,
      brPromise: null,
    };
    if (membersPageCache.size >= MAX_MEMBERS_PAGE_CACHE) {
      const oldestKey = membersPageCache.keys().next().value;
      if (oldestKey !== undefined) membersPageCache.delete(oldestKey);
    }
    membersPageCache.set(normalizedQuery, entry);
  } else {
    membersPageCache.delete(normalizedQuery);
    membersPageCache.set(normalizedQuery, entry);
  }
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
        return `{"orders":${isOrdersBounded ? serializeOrdersFromSqliteRaw() : stringifyOrdersRef(loaded.orders)}}`;
      case 'members':
        return `{"members":${isMembersBounded ? serializeMembersFromSqliteRaw() : stringifyCollectionRef(loaded.members)}}`;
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
        return `{"orders":${isOrdersBounded ? serializeOrdersFromSqliteRaw() : stringifyOrdersRef(loaded.orders)}}`;
      case 'members':
        return `{"members":${isMembersBounded ? serializeMembersFromSqliteRaw() : stringifyCollectionRef(loaded.members)}}`;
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
