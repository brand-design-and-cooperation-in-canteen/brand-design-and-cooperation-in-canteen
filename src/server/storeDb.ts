import { storeBusinessDay } from '../lib/storeTime.ts';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { createInitialSnapshot } from '../data/seedData.ts';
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

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'heshiliu-db.json');
const WAL_FILE = path.join(DATA_DIR, 'heshiliu-wal.ndjson');
const WAL_COMPACT_THRESHOLD = 120;

// Receipts belong exclusively to the storage layer; never include them in a public snapshot or SSE patch.
interface OrderReceipt {
  keyHash: string;
  bodyHash: string;
  expiresAt: number;
  response: { order: AdminOrder; totalCents: number; revision: number };
}

interface CustomerClaim {
  keyHash: string;
  bodyHash: string;
  orderId: string;
}

const customerClaims = new Map<string, CustomerClaim>();

export function getClaimedCustomerOrder(keyHash: string) {
  const db = ensureLoaded();
  const claim = customerClaims.get(keyHash);
  if (!claim) return undefined;
  const order = db.orders[findByIdIndex(db.orders, claim.orderId)];
  return order ? { order, bodyHash: claim.bodyHash } : undefined;
}

const orderReceipts = new Map<string, OrderReceipt>();
export const ORDER_RETRY_WINDOW_MS = 10 * 60_000;

export function identifyOrderRequest(key: string, body: unknown) {
  const canonical = JSON.stringify(body, (_property, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]));
  });
  return {
    keyHash: createHash('sha256').update(key).digest('hex'),
    bodyHash: createHash('sha256').update(canonical).digest('hex'),
  };
}

function pruneOrderReceipts(now = Date.now()): void {
  for (const [key, receipt] of orderReceipts) {
    if (receipt.expiresAt > now) break;
    orderReceipts.delete(key);
  }
}

export function getOrderReceipt(keyHash: string): OrderReceipt | undefined {
  ensureLoaded();
  pruneOrderReceipts();
  const receipt = orderReceipts.get(keyHash);
  return receipt && receipt.expiresAt > Date.now() ? receipt : undefined;
}

let memoryDb: AdminSnapshot | null = null;
let incrementalState: IncrementalAnalyticsState | null = null;
let currentRevision = 1;
let walEntriesSinceCompaction = 0;
let walRepairOffset: number | undefined;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

// Pre-serialized + pre-compressed response cache partitioned by domain revision
export type PrecompressedEncoding = 'br' | 'gzip' | 'identity';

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
let ssrShellCache: { revision: number; businessDay: string; html: string } | null = null;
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
    `,"archivedReceipts":${stringifyCollectionRef(loaded.archivedReceipts, '{}')}` +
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

function readOptionalFile(file: string): Buffer | undefined {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function replaceSnapshot(snapshot: AdminSnapshot): void {
  const temporary = path.join(DATA_DIR, `heshiliu-db.${randomUUID()}.tmp`);
  const retainedIds = new Set(snapshot.orders.map(order => order.id));
  const retainedClaims = [...customerClaims.values()].filter(claim => retainedIds.has(claim.orderId));
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      pruneOrderReceipts();
      const json = serializeSnapshotFast(snapshot, snapshot.revision!);
      const privateReceipts = JSON.stringify([...orderReceipts.values()]);
      fs.writeFileSync(fd, json.slice(0, -1) + ',"orderReceipts":' + privateReceipts +
        ',"customerClaims":' + JSON.stringify(retainedClaims) + '}');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, DB_FILE);
    for (const [key, claim] of customerClaims) {
      if (!retainedIds.has(claim.orderId)) customerClaims.delete(key);
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function appendWal(rev: number, serverNow: string, patch: SnapshotDeltaPatch, receipt?: OrderReceipt, claim?: CustomerClaim): void {
  // The order is already in the public delta. Store its replay metadata once beside that delta.
  let retry;
  if (receipt) {
    const { order, ...response } = receipt.response;
    retry = { ...receipt, response };
  }
  const line = Buffer.from(JSON.stringify({ rev, serverNow, patch, retry, claim }) + '\n');
  const fd = fs.openSync(WAL_FILE, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
  try {
    if (walRepairOffset !== undefined) {
      fs.ftruncateSync(fd, walRepairOffset);
      walRepairOffset = undefined;
    }
    const offset = fs.fstatSync(fd).size;
    try {
      let written = 0;
      while (written < line.length) {
        const count = fs.writeSync(fd, line, written, line.length - written, offset + written);
        if (count === 0) throw new Error('No progress writing WAL record');
        written += count;
      }
      fs.fsyncSync(fd);
    } catch (error) {
      // A short write must never be joined to the next committed record.
      walRepairOffset = offset;
      fs.ftruncateSync(fd, offset);
      fs.fsyncSync(fd);
      walRepairOffset = undefined;
      throw error;
    }
  } finally {
    fs.closeSync(fd);
  }
}

// Snapshot replacement is the commit point. Older WAL revisions can safely be
// replayed after an unlink failure because recovery skips checkpointed revisions.
function discardCheckpointedWal(): void {
  try {
    fs.rmSync(WAL_FILE, { force: true });
    walRepairOffset = undefined;
    walEntriesSinceCompaction = 0;
  } catch (error) {
    console.warn('Could not discard checkpointed WAL', error);
  }
}

export function flushDbSync(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (!memoryDb || walEntriesSinceCompaction === 0) return;
  replaceSnapshot(memoryDb);
  discardCheckpointedWal();
}

export async function flushDbNow(): Promise<void> {
  flushDbSync();
}

function scheduleDiskCompaction(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    try {
      flushDbSync();
    } catch (error) {
      // The committed records are still in the WAL. Retry on a later mutation.
      console.warn('Could not checkpoint committed WAL', error);
    }
  }, 40);
  flushTimer.unref();
}

function replayWal(base: AdminSnapshot, raw: Buffer): AdminSnapshot {
  // Every acknowledged append includes a newline. Retain the committed prefix
  // and trim a torn tail just before the next append.
  const end = raw.lastIndexOf(10) + 1;
  walRepairOffset = end < raw.length ? end : undefined;
  let snapshot = base;
  let replayed = 0;
  for (const line of raw.toString('utf8', 0, end).split('\n')) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    if (!Number.isSafeInteger(record.rev) || !record.patch || record.patch.fullReset) {
      throw new Error('Invalid WAL record');
    }
    if (record.rev <= base.revision!) continue;
    if (record.rev !== snapshot.revision! + 1) throw new Error('Unexpected WAL revision');
    snapshot = applySnapshotDeltaPatch(snapshot, record.patch, record.rev, record.serverNow);
    if (record.claim) {
      if (record.claim.orderId !== record.patch.orderUpsert?.id) throw new Error('Customer claim and order do not match');
      customerClaims.set(record.claim.keyHash, record.claim);
    }
    if (record.retry && record.retry.expiresAt > Date.now()) {
      if (!record.patch.orderUpsert) throw new Error('Order receipt is missing its committed order');
      const receipt = { ...record.retry, response: { ...record.retry.response, order: record.patch.orderUpsert } };
      orderReceipts.set(receipt.keyHash, receipt);
    }
    replayed++;
  }
  walEntriesSinceCompaction = replayed;
  return snapshot;
}

function ensureLoaded(): AdminSnapshot {
  if (memoryDb) return memoryDb;
  const raw = readOptionalFile(DB_FILE);
  const wal = readOptionalFile(WAL_FILE);
  if (!raw && wal?.length) throw new Error('Cannot replay WAL without a base snapshot');
  const stored: AdminSnapshot & { orderReceipts?: OrderReceipt[]; customerClaims?: CustomerClaim[] } = raw ? JSON.parse(raw.toString('utf8')) : createInitialSnapshot();
  const { orderReceipts: receipts = [], customerClaims: claims = [], ...parsed } = stored;
  customerClaims.clear();
  for (const claim of claims) customerClaims.set(claim.keyHash, claim);
  orderReceipts.clear();
  for (const receipt of receipts) {
    if (receipt.expiresAt > Date.now()) orderReceipts.set(receipt.keyHash, receipt);
  }
  if (!parsed ||
      ![parsed.stores, parsed.dishes, parsed.orders, parsed.members, parsed.signageBoards, parsed.collabTasks].every(Array.isArray) ||
      !parsed.themeSpec || (parsed.revision !== undefined && (!Number.isSafeInteger(parsed.revision) || parsed.revision < 1))) {
    throw new Error('Invalid database snapshot');
  }
  const initialSeed = raw ? createInitialSnapshot() : parsed;
  const seedStores = initialSeed.stores;
  const capByStore = new Map(seedStores.map((s) => [s.id, s.kitchenCapacity]));
  parsed.stores = parsed.stores.map((s) => ({
    ...s,
    kitchenCapacity:
      typeof s.kitchenCapacity === 'number' && s.kitchenCapacity > 0
        ? s.kitchenCapacity
        : capByStore.get(s.id) ?? 8,
  }));
  if (!Array.isArray(parsed.yesterdayOrders)) {
    parsed.yesterdayOrders = initialSeed.yesterdayOrders;
  }
  if (!Array.isArray(parsed.staffDispatches)) {
    parsed.staffDispatches = [];
  }
  if (!Array.isArray(parsed.restockOrders)) {
    parsed.restockOrders = [];
  }
  let migrated = false;
  parsed.orders = parsed.orders.map((o) => {
    if ((o.status as string) === '已出菜') {
      migrated = true;
      return { ...o, status: '待取餐' };
    }
    return o;
  });
  const base = { ...parsed, revision: parsed.revision ?? 1, serverNow: new Date().toISOString() };
  const loaded = wal ? replayWal(base, wal) : base;
  const analytics = createIncrementalAnalyticsState(loaded);
  if (!raw || migrated) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    replaceSnapshot(loaded);
    if (wal?.length) discardCheckpointedWal();
  }
  currentRevision = loaded.revision!;
  for (const domain of Object.keys(domainRevs) as Array<keyof typeof domainRevs>) {
    domainRevs[domain] = currentRevision;
  }
  incrementalState = analytics;
  memoryDb = loaded;
  if (walEntriesSinceCompaction >= WAL_COMPACT_THRESHOLD) scheduleDiskCompaction();
  return loaded;
}

export function persistDb(next: AdminSnapshot, patch?: SnapshotDeltaPatch, receipt?: OrderReceipt, claim?: CustomerClaim): void {
  ensureLoaded();
  const prevRevision = currentRevision;
  const revision = prevRevision + 1;
  const serverNow = new Date().toISOString();
  const stamped = { ...next, revision, serverNow };
  if (patch && !patch.fullReset) {
    appendWal(revision, serverNow, patch, receipt, claim);
    if (claim) customerClaims.set(claim.keyHash, claim);
    if (receipt) orderReceipts.set(receipt.keyHash, receipt);
    walEntriesSinceCompaction++;
    if (walEntriesSinceCompaction >= WAL_COMPACT_THRESHOLD) scheduleDiskCompaction();
  } else {
    replaceSnapshot(stamped);
    discardCheckpointedWal();
  }

  currentRevision = revision;
  memoryDb = stamped;
  invalidateDerivedCaches(patch);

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

function ensureBootstrapEntry(): SerializedEndpointEntry {
  const loaded = ensureLoaded();
  return getOrBuildEndpointEntry(
    'bootstrap',
    currentRevision,
    `W/"rev-${currentRevision}"`,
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
  return encodeEntrySync(entry, encoding);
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
  const businessDay = storeBusinessDay();
  const etag = `W/"ov-${domainRevs.overview}-${storeFilter}-${clampedThreshold}-${businessDay}"`;

  const entry = getOrBuildEndpointEntry(cacheKey, domainRevs.overview, etag, () => {
    const metrics = projectIncrementalOverviewMetrics(inc, storeFilter, businessDay);
    const heatmapRows = projectIncrementalStoreHeatmap(inc, loaded.stores, clampedThreshold);
    const storeSummaries = projectIncrementalStoreSummaries(inc, loaded.stores, businessDay);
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
  kind: 'stores' | 'orders' | 'members' | 'dishes' | 'export-yanhu' | 'theme-spec',
  encoding: PrecompressedEncoding,
  storeIdFilter = '',
): Promise<{
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
}> {
  const loaded = ensureLoaded();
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

  const etag = `W/"drev-${domainRev}-${cacheKey}"`;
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
  kind: 'stores' | 'orders' | 'members' | 'dishes' | 'export-yanhu' | 'theme-spec',
  encoding: PrecompressedEncoding,
  storeIdFilter = '',
): {
  etag: string;
  revision: number;
  body: Buffer;
  encoding: PrecompressedEncoding;
} {
  const loaded = ensureLoaded();
  const cacheKey =
    kind === 'dishes' && storeIdFilter && storeIdFilter !== 'all'
      ? `dishes:${storeIdFilter}`
      : kind;
  const domainRev =
    kind === 'stores'
      ? domainRevs.stores
      : kind === 'orders'
        ? domainRevs.orders
        : kind === 'members'
          ? domainRevs.members
          : kind === 'theme-spec'
            ? domainRevs.theme
            : kind === 'export-yanhu'
              ? domainRevs.yanhu
              : domainRevs.dishes;
  const etag = `W/"drev-${domainRev}-${cacheKey}"`;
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
export function getSsrShellHtml(businessDay = storeBusinessDay()): string {
  if (ssrShellCache?.revision === currentRevision && ssrShellCache.businessDay === businessDay) {
    return ssrShellCache.html;
  }
  const loaded = ensureLoaded();
  const inc = ensureIncrementalState(loaded);
  const metrics = projectIncrementalOverviewMetrics(inc, 'all', businessDay);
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

  ssrShellCache = { revision: currentRevision, businessDay, html };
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
  const fresh = createInitialSnapshot();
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
