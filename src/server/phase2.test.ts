import { after, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInitialSnapshot } from '../data/seedData.ts';
import {
  applySnapshotDeltaPatch,
  computeOrderStatusDistribution,
  computeOverviewMetrics,
  projectIncrementalOverviewMetrics,
} from '../lib/adminLogic.ts';
import {
  getBootstrapInlineScript,
  getDb,
  getDbIncrementalState,
  getMemberById,
  getMembersTotalCount,
  getOrderById,
  getOrdersTotalCount,
  getOverviewTimeBucketMs,
  getSerializedOverviewViewAsync,
  getSerializedPaginatedOrdersAsync,
  getSerializedReadEndpointAsync,
  persistDb,
  queryPaginatedMembers,
  queryPaginatedOrders,
  resetStoreRuntimeForTest,
  rolloverBusinessDay,
  upsertMemberAtomic,
  upsertOrdersAtomic,
} from './storeDb.ts';
import type {
  AdminOrder,
  AdminSnapshot,
  MemberRecord,
  OrderStatus,
  OverviewPrecomputedBundle,
  PaginatedMembersResponse,
  PaginatedOrdersResponse,
  SseSnapshotEvent,
  ThinAdminBootstrap,
} from '../types/admin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SERVER_ENTRY = path.join(REPO_ROOT, 'server.ts');
// Native Node 24 TypeScript stripping: spawn `node server.ts` directly (no tsx)

const tempDirsToCleanup: string[] = [];

describe('Storage initialization and recovery', () => {
  it('preserves existing SQLite orders when a collection cannot load', async () => {
    const dataDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-recovery-')));
    await resetStoreRuntimeForTest({ dataDir });
    const seed = createInitialSnapshot();
    const order = { ...seed.orders[0], id: 'RECOVERY-ORDER' };
    persistDb({ ...seed, orders: [order] });
    await resetStoreRuntimeForTest({ dataDir });
    const db = new DatabaseSync(path.join(dataDir, 'heshiliu.db'));
    try {
      const save = db.prepare("UPDATE collections SET payload = ? WHERE name = 'stores'");
      for (const malformed of ['{}', '{']) {
        save.run(malformed);
        assert.throws(() => getDb());
        assert.equal(db.prepare('SELECT id FROM orders').get()?.id, order.id);
      }
      save.run(JSON.stringify(seed.stores));
      db.exec("DELETE FROM meta WHERE key = 'initialized'");
      assert.throws(() => getDb(), /initialization marker/);
      assert.equal(db.prepare('SELECT id FROM orders').get()?.id, order.id);
      db.exec("INSERT INTO meta VALUES ('initialized', '1')");
      assert.equal(getDb().orders[0].id, order.id);
    } finally {
      db.close();
      await resetStoreRuntimeForTest();
    }
  });

  it('retries an incomplete legacy migration after the missing data is repaired', async () => {
    const dataDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-migration-')));
    await resetStoreRuntimeForTest({ dataDir });
    const snapshot = path.join(dataDir, 'heshiliu-db.json');
    const wal = path.join(dataDir, 'heshiliu-wal-1.ndjson');
    const seed = createInitialSnapshot();
    const order = { ...seed.orders[0], id: 'RECOVERED-FROM-WAL' };
    const record = JSON.stringify({ rev: 9, patch: { orderUpsert: order } });
    fs.writeFileSync(wal, record);
    assert.throws(() => getDb());
    fs.writeFileSync(snapshot, '{');
    assert.throws(() => getDb());
    fs.writeFileSync(snapshot, JSON.stringify({ ...seed, orders: [], revision: 8 }));
    fs.writeFileSync(wal, '{\n' + record);
    assert.throws(() => getDb());
    fs.writeFileSync(wal, JSON.stringify({ rev: 10, patch: { orderUpsert: order } }));
    assert.throws(() => getDb(), /Incomplete legacy WAL/);
    fs.writeFileSync(wal, record);
    assert.equal(getDb().revision, 9);
    await resetStoreRuntimeForTest({ dataDir });
    assert.deepEqual(getDb().orders.map(o => o.id), [order.id]);
    await resetStoreRuntimeForTest();
  });
});

function registerTempDir(dir: string): string {
  tempDirsToCleanup.push(dir);
  return dir;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to bind ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function httpRequest(
  port: number,
  reqPath: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    agent?: http.Agent;
  } = {},
): Promise<{
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: opts.method ?? 'GET',
        headers: opts.headers,
        agent: opts.agent,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function waitForHealth(port: number, proc: ChildProcess, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Server exited early with code ${proc.exitCode}`);
    }
    try {
      const res = await httpRequest(port, '/api/v1/health');
      if (res.statusCode === 200) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for server on port ${port}`);
}

async function startIsolatedServer(
  cwd: string,
  extraEnv: Record<string, string> = {},
): Promise<{ port: number; proc: ChildProcess; stop: () => Promise<void>; stopHard: () => Promise<void> }> {
  const port = await getFreePort();
  const proc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  proc.stderr?.on('data', (d) => {
    stderrBuf += d.toString('utf-8');
  });

  try {
    await waitForHealth(port, proc);
  } catch (err) {
    proc.kill();
    throw new Error(`${err instanceof Error ? err.message : String(err)}\nstderr:\n${stderrBuf}`);
  }

  const stopWithSignal = (signal: NodeJS.Signals) =>
    new Promise<void>((resolve) => {
      if (proc.exitCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 3_000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      proc.kill(signal);
    });

  return {
    port,
    proc,
    stop: () => stopWithSignal('SIGTERM'),
    stopHard: () => stopWithSignal('SIGKILL'),
  };
}

// ---------------------------------------------------------------------------
// 2,000-order fixture (newest-first, like the live orders array)
// ---------------------------------------------------------------------------

function buildOrders2000(mutate?: (orders: AdminOrder[]) => void): AdminOrder[] {
  const seed = createInitialSnapshot();
  const storeIds = seed.stores.map((s) => s.id);
  const storeNames = new Map(seed.stores.map((s) => [s.id, s.name] as const));
  const baseTime = Date.parse('2026-12-10T04:00:00.000Z');
  const activeCycle: OrderStatus[] = ['待接单', '炒制中', '待取餐'];

  const orders: AdminOrder[] = Array.from({ length: 2000 }, (_, i) => {
    const storeId = storeIds[i % storeIds.length];
    const total = 88 + (i % 5) * 20;
    return {
      id: `HSL-261210-${String(5000 - i).padStart(4, '0')}`,
      storeId,
      storeName: storeNames.get(storeId)!,
      tableOrCode: `A${String((i % 50) + 1).padStart(2, '0')}`,
      diningType: i % 5 === 0 ? '自提' : '堂食',
      guestName: `食客${i}`,
      createdAt: '2026-12-10 12:00',
      createdAtIso: new Date(baseTime - i * 60_000).toISOString(),
      status: i < 10 ? activeCycle[i % 3] : i % 97 === 0 ? '已取消' : '已完成',
      originalTotal: total + 20,
      savedAmount: 20,
      total,
      paidByBalance: i % 3 === 0,
      earnedPoints: total,
      note: i % 2 === 0 ? '微辣少油' : '加葱',
      items: [
        {
          dishId: `${storeId}-01`,
          name: '自贡鲜锅兔',
          photo: '/assets/dishes/hsl-01.jpg',
          spec: '标准份',
          price: total - 20,
          qty: 1,
        },
        {
          dishId: `${storeId}-02`,
          name: '开水白菜',
          photo: '/assets/dishes/hsl-02.jpg',
          spec: '标准份',
          price: 20,
          qty: 1,
        },
      ],
    };
  });
  mutate?.(orders);
  return orders;
}

function writeDbFile(tmpDir: string, orders: AdminOrder[], revision = 100): AdminSnapshot {
  const db: AdminSnapshot = {
    ...createInitialSnapshot(),
    orders,
    revision,
    serverNow: '2026-12-10T04:00:00.000Z',
  };
  fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, '.data', 'heshiliu-db.json'), JSON.stringify(db), 'utf-8');
  return db;
}

function makeTmpServerEnv(): { tmpDir: string; tmpDist: string } {
  const tmpDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase2-')));
  const tmpDist = path.join(tmpDir, 'dist');
  fs.mkdirSync(tmpDist, { recursive: true });
  fs.writeFileSync(
    path.join(tmpDist, 'index.html'),
    '<!doctype html><html><head><script type="module" src="/assets/index-p2.js"></script></head><body><div id="root"></div></body></html>',
    'utf-8',
  );
  return { tmpDir, tmpDist };
}

function extractBootJson(html: string): ThinAdminBootstrap {
  const marker = '<script id="__HSL_BOOT__" type="application/json">';
  const start = html.indexOf(marker);
  assert.ok(start !== -1, 'GET / must embed #__HSL_BOOT__ payload');
  const jsonStart = start + marker.length;
  const jsonEnd = html.indexOf('</script>', jsonStart);
  assert.ok(jsonEnd > jsonStart, 'boot script must terminate properly');
  return JSON.parse(html.slice(jsonStart, jsonEnd)) as ThinAdminBootstrap;
}

function buildOrderPayload(seq: number): string {
  return JSON.stringify({
    storeId: 'zigong-yan',
    tableOrCode: `T-${seq}`,
    guestName: `食客${seq}`,
    items: [
      {
        dishId: 'zigong-yan-01',
        name: '冷吃牛肉',
        price: 68,
        qty: 1,
      },
    ],
  });
}

interface ParsedSseFrame {
  id?: string;
  event?: string;
  data: string;
}

interface SseClientHandle {
  frames: ParsedSseFrame[];
  events: SseSnapshotEvent[];
  waitForRevision: (targetRev: number, timeoutMs?: number) => Promise<void>;
  close: () => void;
}

function connectSseClient(port: number): Promise<SseClientHandle> {
  return new Promise((resolve, reject) => {
    const frames: ParsedSseFrame[] = [];
    const events: SseSnapshotEvent[] = [];
    const waiters: Array<() => void> = [];
    let buffer = '';
    let closed = false;
    const notifyWaiters = () => {
      const pending = waiters.splice(0, waiters.length);
      for (const fn of pending) fn();
    };
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/v1/events',
        method: 'GET',
        headers: { Accept: 'text/event-stream' },
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`SSE connect failed with status ${res.statusCode}`));
          return;
        }
        res.setEncoding('utf-8');
        res.on('data', (chunk: string) => {
          buffer += chunk;
          let idx: number;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const rawBlock = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const lines = rawBlock.split('\n');
            let id: string | undefined;
            let event: string | undefined;
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('id:')) id = line.slice(3).trim();
              else if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) {
              const data = dataLines.join('\n');
              frames.push({ id, event, data });
              if (event === 'snapshot') {
                events.push(JSON.parse(data) as SseSnapshotEvent);
              }
              notifyWaiters();
            }
          }
        });
        res.on('end', () => {
          closed = true;
          notifyWaiters();
        });
        res.on('close', () => {
          closed = true;
          notifyWaiters();
        });
        const handle: SseClientHandle = {
          frames,
          events,
          waitForRevision(targetRev: number, timeoutMs = 8_000) {
            return new Promise<void>((resWait, rejWait) => {
              const check = () => {
                const latest = events.length > 0 ? events[events.length - 1].revision : -1;
                if (latest >= targetRev) {
                  clearTimeout(timer);
                  resWait();
                  return true;
                }
                if (closed) {
                  clearTimeout(timer);
                  rejWait(new Error(`SSE closed at rev ${latest} before reaching ${targetRev}`));
                  return true;
                }
                return false;
              };
              const timer = setTimeout(() => {
                const latest = events.length > 0 ? events[events.length - 1].revision : -1;
                rejWait(new Error(`Timed out waiting for SSE rev ${targetRev}, latest=${latest}`));
              }, timeoutMs);
              const loop = () => {
                if (!check()) waiters.push(loop);
              };
              loop();
            });
          },
          close() {
            closed = true;
            req.destroy();
            res.destroy();
          },
        };
        resolve(handle);
      },
    );
    req.on('error', (err) => {
      if (!closed) reject(err);
    });
    req.end();
  });
}

after(async () => {
  await resetStoreRuntimeForTest({ flushFirst: false });
  for (const dir of tempDirsToCleanup) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('Phase 2B — Thin GET / bootstrap & /api/v1/bootstrap?mode=thin', () => {
  it('serves thin < 85 KB raw / < 20 KB br HTML at N=2,000 with a valid ThinAdminBootstrap, and keeps bare bootstrap backward-compatible', async () => {
    const { tmpDir, tmpDist } = makeTmpServerEnv();
    const fixtureOrders = buildOrders2000();
    writeDbFile(tmpDir, fixtureOrders, 100);

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    try {
      srv = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      // --- GET / identity: raw size gate + ThinAdminBootstrap shape ---
      const htmlRes = await httpRequest(srv.port, '/');
      assert.equal(htmlRes.statusCode, 200);
      assert.ok(
        htmlRes.body.byteLength < 85 * 1024,
        `Thin GET / raw HTML must be < 85 KB at N=2,000, got ${htmlRes.body.byteLength}B`,
      );
      const boot = extractBootJson(htmlRes.body.toString('utf-8'));
      assert.equal(boot.dishesDeferred, true);
      assert.deepEqual(boot.dishes, []);
      assert.equal('yesterdayOrders' in boot, false, 'Thin bootstrap must not carry yesterdayOrders');
      assert.equal('orders' in boot, false, 'Thin bootstrap must use activeOrders, not a full orders dump');
      assert.equal(boot.ordersTotalCount, 2000);
      assert.equal(boot.ordersHasMore, true);
      assert.equal(boot.ordersNextCursor, String(boot.activeOrders.length));
      assert.equal(boot.activeOrders.length, 30, '10 active + 20 newest terminal top-up to 30');
      const bootIds = boot.activeOrders.map((o) => o.id);
      assert.equal(new Set(bootIds).size, bootIds.length, 'activeOrders must be deduplicated');
      for (let i = 0; i < 10; i++) {
        assert.ok(bootIds.includes(fixtureOrders[i].id), `active order ${fixtureOrders[i].id} must be included`);
      }
      assert.equal(boot.activeOrders[0].id, fixtureOrders[0].id, 'newest-first order must be preserved');
      assert.ok(boot.precomputedAll, 'precomputedAll bundle must be present');
      assert.equal(boot.precomputedAll.storeFilter, 'all');
      assert.equal(boot.precomputedAll.metric, 'portions');
      assert.ok(boot.precomputedAll.overviewMetrics.totalRevenue > 0);
      assert.equal(boot.precomputedAll.orderDistribution.totalCount, 2000);
      assert.deepEqual(boot.precomputedAll.dishSalesTrends, {}, 'SSR thin bundle defers dish sales trends');
      assert.deepEqual(boot.precomputedAll.forecastSlotDispatch, {}, 'SSR thin bundle defers forecast slot dispatch');
      assert.equal(boot.revision, 100);

      // --- GET / Brotli size gate ---
      const htmlBr = await httpRequest(srv.port, '/', { headers: { 'Accept-Encoding': 'br' } });
      assert.equal(htmlBr.statusCode, 200);
      assert.equal(htmlBr.headers['content-encoding'], 'br');
      assert.ok(
        htmlBr.body.byteLength < 20 * 1024,
        `Thin GET / Brotli must be < 20 KB at N=2,000, got ${htmlBr.body.byteLength}B`,
      );
      const decodedHtml = zlib.brotliDecompressSync(htmlBr.body).toString('utf-8');
      assert.equal(extractBootJson(decodedHtml).ordersTotalCount, 2000);

      // --- /api/v1/bootstrap?mode=thin with early 304 ---
      const thinRes = await httpRequest(srv.port, '/api/v1/bootstrap?mode=thin');
      assert.equal(thinRes.statusCode, 200);
      const thinEtag = String(thinRes.headers.etag || '');
      assert.ok(thinEtag.includes('-thin-100"'), `Unexpected thin bootstrap ETag: ${thinEtag}`);
      const thinBody = JSON.parse(thinRes.body.toString('utf-8')) as ThinAdminBootstrap;
      assert.equal(thinBody.dishesDeferred, true);
      assert.equal(thinBody.ordersTotalCount, 2000);
      assert.equal(thinBody.ordersHasMore, true);
      assert.ok(thinBody.precomputedAll.overviewMetrics);
      const thin304 = await httpRequest(srv.port, '/api/v1/bootstrap?mode=thin', {
        headers: { 'If-None-Match': thinEtag },
      });
      assert.equal(thin304.statusCode, 304);
      assert.equal(thin304.body.byteLength, 0);

      // --- Bare /api/v1/bootstrap stays 100% backward-compatible (full snapshot) ---
      const bareRes = await httpRequest(srv.port, '/api/v1/bootstrap');
      assert.equal(bareRes.statusCode, 200);
      const bareBoot = JSON.parse(bareRes.body.toString('utf-8')) as AdminSnapshot;
      assert.equal(bareBoot.revision, 100);
      assert.equal(bareBoot.orders.length, 2000);
      assert.ok(bareBoot.dishes.length > 0, 'bare bootstrap keeps the full dishes catalog');
      assert.ok(Array.isArray(bareBoot.yesterdayOrders), 'bare bootstrap keeps yesterdayOrders');

      // --- /api/v1/dishes now carries revision (filtered + unfiltered) ---
      const dishesAll = JSON.parse(
        (await httpRequest(srv.port, '/api/v1/dishes')).body.toString('utf-8'),
      ) as { dishes: AdminSnapshot['dishes']; revision?: number };
      assert.equal(typeof dishesAll.revision, 'number');
      assert.ok(dishesAll.dishes.length > 0);
      const dishesFiltered = JSON.parse(
        (await httpRequest(srv.port, '/api/v1/dishes?storeId=zigong-yan')).body.toString('utf-8'),
      ) as { dishes: AdminSnapshot['dishes']; revision?: number };
      assert.equal(typeof dishesFiltered.revision, 'number');
      assert.ok(dishesFiltered.dishes.length > 0);
      assert.ok(dishesFiltered.dishes.every((d) => d.storeId === 'zigong-yan'));
    } finally {
      if (srv) await srv.stop();
    }
  });

  it('keeps post-write cold GET / under 5 ms after warm-up + a POST /api/v1/orders mutation', async () => {
    const { tmpDir, tmpDist } = makeTmpServerEnv();
    writeDbFile(tmpDir, buildOrders2000(), 100);

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
      srv = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      // Warm-up over a reused keep-alive socket: server caches + client socket both hot
      const warm1 = await httpRequest(srv.port, '/', { agent });
      assert.equal(warm1.statusCode, 200);
      const warm2 = await httpRequest(srv.port, '/', { agent });
      assert.equal(warm2.statusCode, 200);

      const createRes = await httpRequest(srv.port, '/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: buildOrderPayload(991),
        agent,
      });
      assert.equal(createRes.statusCode, 201, createRes.body.toString('utf-8'));
      const created = JSON.parse(createRes.body.toString('utf-8')) as { order: AdminOrder };

      // Cold GET / (no If-None-Match, full 200 body) immediately after the write.
      // Writes no longer pre-warm synchronously (lazy-on-GET + deferred
      // setImmediate warm-up), so the first GET after a write pays ~1 ms of
      // thin-bootstrap rebuild on top of the ~0.5-1 ms warm round-trip; the
      // 5 ms bound still catches pathological full-dump regressions.
      const t0 = performance.now();
      const coldRes = await httpRequest(srv.port, '/', { agent });
      const elapsedMs = performance.now() - t0;
      assert.equal(coldRes.statusCode, 200);
      console.log(`[Phase2B] post-write cold GET / latency: ${elapsedMs.toFixed(3)}ms`);
      assert.ok(elapsedMs < 5, `Post-write cold GET / must be < 5 ms, got ${elapsedMs.toFixed(3)}ms`);

      const bootAfterWrite = extractBootJson(coldRes.body.toString('utf-8'));
      assert.equal(bootAfterWrite.activeOrders[0].id, created.order.id, 'new order must lead the thin bootstrap');
      // No hard retention cap any more: the POST grows the retained total to 2,001
      assert.equal(bootAfterWrite.ordersTotalCount, 2001);
    } finally {
      agent.destroy();
      if (srv) await srv.stop();
    }
  });
});

describe('Phase 2B — GET /api/v1/views/overview full bundle, metric & ETag', () => {
  it('returns the complete OverviewPrecomputedBundle for storeId/threshold/metric with early-304 ETags', async () => {
    const { tmpDir, tmpDist } = makeTmpServerEnv();
    const fixtureOrders = buildOrders2000();
    writeDbFile(tmpDir, fixtureOrders, 100);

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    try {
      srv = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      const resAll = await httpRequest(srv.port, '/api/v1/views/overview');
      assert.equal(resAll.statusCode, 200);
      const etagAll = String(resAll.headers.etag || '');
      assert.ok(/-ov-100-all-85-b\d+"$/.test(etagAll), `portions ETag must include 30s time bucket, got: ${etagAll}`);
      const bundleAll = JSON.parse(resAll.body.toString('utf-8')) as OverviewPrecomputedBundle;
      assert.equal(bundleAll.storeFilter, 'all');
      assert.equal(bundleAll.overloadThresholdPct, 85);
      assert.equal(bundleAll.metric, 'portions');
      assert.ok(bundleAll.overviewMetrics.totalRevenue > 0);
      assert.equal(bundleAll.heatmapRows.length, 5);
      assert.equal(bundleAll.storeSummaries.length, 5);
      assert.ok(Object.keys(bundleAll.dishSalesTrends).length > 0, 'HTTP overview includes dish sales trends');
      assert.equal(bundleAll.orderDistribution.totalCount, 2000);
      assert.equal(bundleAll.throughputTrend.metric, 'portions');
      assert.equal(bundleAll.throughputComparison.scopeStoreId, 'all');
      assert.ok(bundleAll.throughputForecast.points.length > 0);
      assert.equal(bundleAll.aiStockingPlan.storePlans.length, 5);
      assert.equal(bundleAll.storeEfficiency.stores.length, 5);
      assert.ok(Object.keys(bundleAll.forecastSlotDispatch).length > 0, 'HTTP overview includes forecast slot dispatch');
      assert.ok(Array.isArray(bundleAll.overdueOrders));

      const res304 = await httpRequest(srv.port, '/api/v1/views/overview', {
        headers: { 'If-None-Match': etagAll },
      });
      assert.equal(res304.statusCode, 304);
      assert.equal(res304.body.byteLength, 0);

      // Cross-check bundle metrics against a fresh full-scan recomputation from the bare snapshot
      const bare = JSON.parse(
        (await httpRequest(srv.port, '/api/v1/bootstrap')).body.toString('utf-8'),
      ) as AdminSnapshot;
      const expectedAll = computeOverviewMetrics(bare.dishes, bare.orders, bare.members, 'all');
      assert.equal(bundleAll.overviewMetrics.totalRevenue, expectedAll.totalRevenue);
      assert.equal(bundleAll.overviewMetrics.validOrderCount, expectedAll.validOrderCount);

      // metric=orders + explicit store/threshold (75 is inside the [70,140] clamp range)
      const resOrders = await httpRequest(
        srv.port,
        '/api/v1/views/overview?storeId=zigong-yan&threshold=75&metric=orders',
      );
      assert.equal(resOrders.statusCode, 200);
      const etagOrders = String(resOrders.headers.etag || '');
      assert.ok(/-ov-100-zigong-yan-75-orders-b\d+"$/.test(etagOrders), `orders ETag must append -orders and 30s bucket, got: ${etagOrders}`);
      const bundleOrders = JSON.parse(resOrders.body.toString('utf-8')) as OverviewPrecomputedBundle;
      assert.equal(bundleOrders.storeFilter, 'zigong-yan');
      assert.equal(bundleOrders.overloadThresholdPct, 75);
      assert.equal(bundleOrders.metric, 'orders');
      assert.equal(bundleOrders.throughputTrend.metric, 'orders');
      const expectedStore = computeOverviewMetrics(bare.dishes, bare.orders, bare.members, 'zigong-yan');
      assert.equal(bundleOrders.overviewMetrics.totalRevenue, expectedStore.totalRevenue);
      assert.equal(bundleOrders.overviewMetrics.validOrderCount, expectedStore.validOrderCount);
      assert.equal(
        bundleOrders.orderDistribution.totalCount,
        fixtureOrders.filter((o) => o.storeId === 'zigong-yan').length,
      );

      const resOrders304 = await httpRequest(
        srv.port,
        '/api/v1/views/overview?storeId=zigong-yan&threshold=75&metric=orders',
        { headers: { 'If-None-Match': etagOrders } },
      );
      assert.equal(resOrders304.statusCode, 304);

      // Cross-30s-bucket stale ETag (same revision, previous 30s bucket) must return 200, NOT 304
      const staleBucketEtag = etagAll.replace(/-b(\d+)"$/, (_m, b) => `-b${Number(b) - 30_000}"`);
      assert.notEqual(staleBucketEtag, etagAll);
      const resCrossBucket200 = await httpRequest(srv.port, '/api/v1/views/overview', {
        headers: { 'If-None-Match': staleBucketEtag },
      });
      assert.equal(resCrossBucket200.statusCode, 200, 'cross-30s-bucket If-None-Match must return 200, not stale 304');
    } finally {
      if (srv) await srv.stop();
    }
  });

  it('buckets overdueOrders serialization into a single 30s window shared with the cache key', async () => {
    // Pure bucket math
    assert.equal(getOverviewTimeBucketMs(0), 0);
    assert.equal(getOverviewTimeBucketMs(29_999), 0);
    assert.equal(getOverviewTimeBucketMs(30_000), 30_000);
    assert.equal(getOverviewTimeBucketMs(45_000), 30_000);
    assert.equal(getOverviewTimeBucketMs(60_001), 60_000);

    const dataDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase2-bucket-')));
    const seedDb: AdminSnapshot = {
      ...createInitialSnapshot(),
      orders: buildOrders2000(),
      revision: 100,
      serverNow: '2026-12-10T04:00:00.000Z',
    };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify(seedDb), 'utf-8');
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });

    const t0 = 1_700_000_010_000; // inside one 30s bucket
    const sameBucket = await getSerializedOverviewViewAsync('all', 85, 'identity', 'portions', { nowMs: t0 + 5_000 });
    const first = await getSerializedOverviewViewAsync('all', 85, 'identity', 'portions', { nowMs: t0 });
    assert.ok(first.body.equals(sameBucket.body), 'same 30s bucket must serialize/cache identically');
    assert.equal(first.etag, sameBucket.etag);
    assert.ok(first.etag.includes(`-ov-100-all-85-b${getOverviewTimeBucketMs(t0)}"`), `ETag must include 30s bucket, got: ${first.etag}`);

    const nextBucket = await getSerializedOverviewViewAsync('all', 85, 'identity', 'portions', {
      nowMs: t0 + 30_000,
    });
    assert.ok(nextBucket.etag.includes(`-ov-100-all-85-b${getOverviewTimeBucketMs(t0 + 30_000)}"`), 'ETag must advance across 30s buckets');
    assert.notEqual(nextBucket.etag, first.etag, 'cross-30s-bucket ETag must differ so clients never receive stale 304');

    const noTrends = await getSerializedOverviewViewAsync('all', 85, 'identity', 'portions', {
      nowMs: t0,
      includeDishTrends: false,
    });
    const noTrendsBundle = JSON.parse(noTrends.body.toString('utf-8')) as OverviewPrecomputedBundle;
    assert.deepEqual(noTrendsBundle.dishSalesTrends, {}, 'includeDishTrends=0 returns empty trends');
    assert.ok(noTrends.etag.includes(`-nodishtrends-b${getOverviewTimeBucketMs(t0)}"`), `no-trends ETag variant, got: ${noTrends.etag}`);
  });
});

describe('Phase 2B — GET /api/v1/orders indexed pagination & filters', () => {
  it('paginates with limit/cursor/status/storeId/diningType/q and keeps bare GET 100% backward-compatible', async () => {
    const { tmpDir, tmpDist } = makeTmpServerEnv();
    const fixtureOrders = buildOrders2000((orders) => {
      orders[42].guestName = 'ZZQ-找我';
      orders[7].items[0].name = '绝密菜品XYZ';
    });
    writeDbFile(tmpDir, fixtureOrders, 100);

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    try {
      srv = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });
      const getPage = async (qs: string): Promise<PaginatedOrdersResponse> => {
        const res = await httpRequest(srv!.port, `/api/v1/orders?${qs}`);
        assert.equal(res.statusCode, 200, res.body.toString('utf-8').slice(0, 200));
        return JSON.parse(res.body.toString('utf-8')) as PaginatedOrdersResponse;
      };

      // Bare GET stays exactly { orders }
      const bareRes = await httpRequest(srv.port, '/api/v1/orders');
      assert.equal(bareRes.statusCode, 200);
      const bare = JSON.parse(bareRes.body.toString('utf-8')) as { orders: AdminOrder[]; items?: unknown };
      assert.equal(bare.items, undefined);
      assert.equal(bare.orders.length, 2000);
      assert.equal(bare.orders[0].id, fixtureOrders[0].id);

      // Basic pagination walk
      const page1 = await getPage('limit=30');
      assert.equal(page1.revision, 100);
      assert.equal(page1.items.length, 30);
      assert.equal(page1.totalCount, 2000);
      assert.equal(page1.hasMore, true);
      assert.equal(page1.nextCursor, '30');
      assert.equal(page1.items[0].id, fixtureOrders[0].id);
      assert.equal(page1.distribution.totalCount, 2000);
      assert.equal(page1.distribution.completed, fixtureOrders.filter((o) => o.status === '已完成').length);
      assert.equal(page1.distribution.cancelled, fixtureOrders.filter((o) => o.status === '已取消').length);

      const page2 = await getPage('limit=30&cursor=30');
      assert.equal(page2.items.length, 30);
      assert.equal(page2.items[0].id, fixtureOrders[30].id);
      const page1Ids = new Set(page1.items.map((o) => o.id));
      assert.ok(page2.items.every((o) => !page1Ids.has(o.id)), 'pages must be disjoint');

      // Tail page
      const tail = await getPage('limit=5&cursor=1998');
      assert.equal(tail.items.length, 2);
      assert.equal(tail.hasMore, false);
      assert.equal(tail.nextCursor, null);

      // Limit clamping
      assert.equal((await getPage('limit=0')).items.length, 1);
      assert.equal((await getPage('limit=999')).items.length, 100);

      // status=active / exact status
      const active = await getPage('status=active&limit=100');
      const expectedActive = fixtureOrders.filter((o) =>
        o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐',
      );
      assert.equal(active.totalCount, expectedActive.length);
      assert.ok(active.items.every((o) => o.status !== '已完成' && o.status !== '已取消'));

      const completed = await getPage(`status=${encodeURIComponent('已完成')}&limit=100`);
      assert.equal(completed.totalCount, fixtureOrders.filter((o) => o.status === '已完成').length);
      assert.ok(completed.items.every((o) => o.status === '已完成'));

      // storeId filter: items + distribution follow the store scope
      const byStore = await getPage('storeId=zigong-yan&limit=100');
      assert.equal(byStore.totalCount, fixtureOrders.filter((o) => o.storeId === 'zigong-yan').length);
      assert.ok(byStore.items.every((o) => o.storeId === 'zigong-yan'));
      assert.equal(byStore.distribution.totalCount, byStore.totalCount);

      // diningType filter
      const pickup = await getPage(`diningType=${encodeURIComponent('自提')}&limit=100`);
      assert.equal(pickup.totalCount, fixtureOrders.filter((o) => o.diningType === '自提').length);
      assert.ok(pickup.items.every((o) => o.diningType === '自提'));

      // q: guestName substring (case-insensitive) and item-name substring
      const byGuest = await getPage('q=zzq');
      assert.equal(byGuest.totalCount, 1);
      assert.equal(byGuest.items[0].id, fixtureOrders[42].id);
      const byItem = await getPage('q=xyz');
      assert.equal(byItem.totalCount, 1);
      assert.equal(byItem.items[0].id, fixtureOrders[7].id);

      // Revision-based ETag + early 304 on the paginated variant
      const pageRes = await httpRequest(srv.port, '/api/v1/orders?limit=30');
      assert.equal(pageRes.statusCode, 200);
      const pageEtag = String(pageRes.headers.etag || '');
      assert.ok(pageEtag.includes('-orders-page-100-'), `Unexpected paginated ETag: ${pageEtag}`);
      const page304 = await httpRequest(srv.port, '/api/v1/orders?limit=30', {
        headers: { 'If-None-Match': pageEtag },
      });
      assert.equal(page304.statusCode, 304);
      assert.equal(page304.body.byteLength, 0);
    } finally {
      if (srv) await srv.stop();
    }
  });
});

describe('Phase 2B — 2,000 -> 2,050 uncapped retention parity (SSE, SQLite, restart, zero drift)', () => {
  it('retains all 2,050 orders through every channel with 0 phantom evictions and 0 revenue drift', async () => {
    const { tmpDir, tmpDist } = makeTmpServerEnv();
    const fixtureOrders = buildOrders2000((orders) => {
      for (const order of orders) {
        order.status = '已完成';
        order.total = 50 + (orders.indexOf(order) % 7) * 10;
        order.originalTotal = order.total;
        order.savedAmount = 0;
        order.items = [{ ...order.items[0], price: order.total }];
      }
    });
    // With the hard retention cap removed, every fixture order must survive
    // the 50-order burst (previously the 50 oldest terminal orders were evicted).
    const expectedRetainedIds = new Set(fixtureOrders.map((o) => o.id));
    assert.equal(expectedRetainedIds.size, 2000);
    writeDbFile(tmpDir, fixtureOrders, 100);

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    let srvAfterRestart: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const sseClients: SseClientHandle[] = [];
    try {
      srv = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      // Client snapshot before the burst (drives applySnapshotDeltaPatch parity)
      const bootBefore = JSON.parse(
        (await httpRequest(srv.port, '/api/v1/bootstrap')).body.toString('utf-8'),
      ) as AdminSnapshot;
      assert.equal(bootBefore.revision, 100);

      const sse = await connectSseClient(srv.port);
      sseClients.push(sse);
      await sse.waitForRevision(100);

      const createdIds: string[] = [];
      for (let k = 1; k <= 50; k++) {
        const res = await httpRequest(srv.port, '/api/v1/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: buildOrderPayload(2000 + k),
        });
        assert.equal(res.statusCode, 201, res.body.toString('utf-8'));
        const created = JSON.parse(res.body.toString('utf-8')) as { order: AdminOrder; revision: number };
        createdIds.push(created.order.id);
        assert.equal(created.revision, 100 + k);
      }

      await sse.waitForRevision(150);

      // SSE channel: burst stays incremental and must never evict anything
      const sseEvicted = new Set<string>();
      let clientSnap: AdminSnapshot = bootBefore;
      for (const evt of sse.events.slice(1)) {
        assert.ok(evt.patch && !evt.patch.fullReset, 'retention burst must stay incremental, not fullReset');
        for (const id of evt.patch?.evictedOrderIds ?? []) {
          sseEvicted.add(id);
        }
        clientSnap = applySnapshotDeltaPatch(clientSnap, evt.patch!, evt.revision, evt.serverNow);
      }
      assert.deepEqual([...sseEvicted].sort(), [], 'SSE must emit zero evictedOrderIds without a hard cap');
      assert.equal(clientSnap.orders.length, 2050, 'client snapshot must retain all 2,050 orders');
      const clientIds = new Set(clientSnap.orders.map((o) => o.id));
      for (const id of expectedRetainedIds) assert.ok(clientIds.has(id), `retained order ${id} missing on client`);
      for (const id of createdIds) assert.ok(clientIds.has(id), `created order ${id} missing on client`);

      // Server truth before restart + zero revenue drift vs fresh full-scan recomputation
      const overviewBefore = JSON.parse(
        (await httpRequest(srv.port, '/api/v1/views/overview?metric=portions')).body.toString('utf-8'),
      ) as OverviewPrecomputedBundle;
      const bareAfter = JSON.parse(
        (await httpRequest(srv.port, '/api/v1/bootstrap')).body.toString('utf-8'),
      ) as AdminSnapshot;
      assert.equal(bareAfter.orders.length, 2050);
      const expectedMetrics = computeOverviewMetrics(bareAfter.dishes, bareAfter.orders, bareAfter.members, 'all');
      assert.equal(overviewBefore.overviewMetrics.totalRevenue, expectedMetrics.totalRevenue, 'revenue drift before restart');
      assert.equal(
        overviewBefore.overviewMetrics.validOrderCount,
        expectedMetrics.validOrderCount,
        'validOrderCount drift before restart',
      );

      // Crash hard (SIGKILL, no graceful flush): SQLite WAL mode must have
      // durably committed every synchronous write before its HTTP response.
      await new Promise((r) => setTimeout(r, 500));
      await srv.stopHard();
      srv = null;
      sse.close();

      // Persistence channel: node:sqlite database file exists and is non-empty
      // (the legacy JSON+NDJSON WAL files are no longer written).
      const sqlitePath = path.join(tmpDir, '.data', 'heshiliu.db');
      assert.ok(fs.existsSync(sqlitePath), 'SQLite database file must exist after the burst');
      assert.ok(fs.statSync(sqlitePath).size > 0, 'SQLite database file must be non-empty');

      // Restart: SQLite state must reproduce the exact uncapped state with 0 drift
      srvAfterRestart = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });
      const overviewAfter = JSON.parse(
        (await httpRequest(srvAfterRestart.port, '/api/v1/views/overview?metric=portions')).body.toString('utf-8'),
      ) as OverviewPrecomputedBundle;
      assert.equal(overviewAfter.overviewMetrics.totalRevenue, overviewBefore.overviewMetrics.totalRevenue, 'revenue drift after SQLite reopen');
      assert.equal(
        overviewAfter.overviewMetrics.validOrderCount,
        overviewBefore.overviewMetrics.validOrderCount,
        'validOrderCount drift after SQLite reopen',
      );

      const bareRestarted = JSON.parse(
        (await httpRequest(srvAfterRestart.port, '/api/v1/bootstrap')).body.toString('utf-8'),
      ) as AdminSnapshot;
      assert.equal(bareRestarted.orders.length, 2050);
      const restartedIds = new Set(bareRestarted.orders.map((o) => o.id));
      for (const id of expectedRetainedIds) assert.ok(restartedIds.has(id), `retained order ${id} lost after restart`);
      for (const id of createdIds) assert.ok(restartedIds.has(id), `created order ${id} lost after restart`);

      const thinRestarted = JSON.parse(
        (await httpRequest(srvAfterRestart.port, '/api/v1/bootstrap?mode=thin')).body.toString('utf-8'),
      ) as ThinAdminBootstrap;
      assert.equal(thinRestarted.ordersTotalCount, 2050);
    } finally {
      for (const client of sseClients) client.close();
      if (srv) await srv.stop();
      if (srvAfterRestart) await srvAfterRestart.stop();
    }
  });
});

describe('Phase 2B — Mixed write+read RSS discipline at 2,000 orders (in-process)', () => {
  it('keeps retained heap < 20 MB and RSS < 48 MB over 50 write+read cycles', async () => {
    const dataDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase2-rss-')));
    const fixtureOrders = buildOrders2000();
    const seedDb: AdminSnapshot = {
      ...createInitialSnapshot(),
      orders: fixtureOrders,
      revision: 100,
      serverNow: '2026-12-10T04:00:00.000Z',
    };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify(seedDb), 'utf-8');

    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const loaded = getDb();
    assert.equal(loaded.orders.length, 2000);

    const runCycle = async (seq: number): Promise<void> => {
      const db = getDb();
      const newOrder: AdminOrder = {
        ...db.orders[0],
        id: `HSL-261210-RSS-${String(seq).padStart(3, '0')}`,
        status: '待接单',
        guestName: `RSS客户${seq}`,
        createdAtIso: new Date().toISOString(),
      };
      const evicted = db.orders[db.orders.length - 1];
      const nextOrders = [newOrder, ...db.orders.slice(0, -1)];
      persistDb({ ...db, orders: nextOrders }, { orderUpsert: newOrder, evictedOrderIds: [evicted.id] });

      // Mixed reads across every Phase 2B surface (thin inline bootstrap, paginated orders,
      // full overview bundles in both metrics, compressed dishes catalog)
      getBootstrapInlineScript();
      queryPaginatedOrders({ limit: 30, cursor: '30' });
      queryPaginatedOrders({ status: 'active', limit: 30 });
      queryPaginatedOrders({ q: 'rss客户', limit: 100 });
      await getSerializedOverviewViewAsync('all', 85, 'identity', 'portions');
      await getSerializedOverviewViewAsync('all', 70, 'identity', 'orders');
      await getSerializedReadEndpointAsync('dishes', 'br');
    };

    const settle = async (): Promise<void> => {
      // Let async WAL writes drain and young-generation churn be reclaimed before sampling RSS,
      // mirroring steady-state server operation between requests.
      await new Promise((r) => setTimeout(r, 250));
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setImmediate(r));
      }
    };

    // Two warm-up cycles absorb one-time cache allocations before the baseline snapshot
    await runCycle(0);
    await runCycle(1);
    await settle();

    const rssBefore = process.memoryUsage().rss;
    const heapBefore = process.memoryUsage().heapUsed;
    for (let seq = 2; seq < 52; seq++) {
      await runCycle(seq);
    }
    await settle();
    const rssAfter = process.memoryUsage().rss;
    const heapAfter = process.memoryUsage().heapUsed;
    const deltaMB = (rssAfter - rssBefore) / (1024 * 1024);
    const heapDeltaMB = (heapAfter - heapBefore) / (1024 * 1024);
    console.log(
      `[Phase2B] RSS delta over 50 mixed cycles: ${deltaMB.toFixed(2)} MB (${(rssBefore / 1048576).toFixed(1)} -> ${(rssAfter / 1048576).toFixed(1)} MB), retained heapUsed delta: ${heapDeltaMB.toFixed(2)} MB`,
    );
    // Retained heap is the leak signal: per-cycle caches must be replaced, not
    // accumulated. (RSS on Windows additionally tracks V8 committed-heap
    // expansion under allocation churn, so it is only a loose sanity bound;
    // measured retained growth is ~3 MB while RSS grows ~28 MB of churn.)
    assert.ok(heapDeltaMB < 20, `Retained heap delta must be < 20 MB over 50 cycles, got ${heapDeltaMB.toFixed(2)} MB`);
    assert.ok(deltaMB < 48, `RSS delta must be < 48 MB over 50 cycles, got ${deltaMB.toFixed(2)} MB`);
    assert.equal(getDb().orders.length, 2000);
  });
});

describe('Phase 3 — 100x Scale Parity: Hybrid Search, Keyset, Normalized Members, Checkpoints & StaticDemo Burst', () => {
  it('matches SQLite LIKE 100% across 1-char, common/rare/zero 2-char CJK, 3+ char, and ID prefix + keyset & br compression', async () => {
    const dataDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase3-search-')));
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });

    const fixtureOrders = buildOrders2000((orders) => {
      orders[12].guestName = '稀有鹅肝老饕';
      orders[42].guestName = '宾客1999';
      orders[77].items[0].name = '绝密菜品XYZ';
      orders[120].items[0].name = '冷吃牛肉丝';
      orders[121].items[0].name = '仔姜鲜椒牛肉';
      orders[500].guestName = '鹅城贵宾';
    });
    const seed = { ...createInitialSnapshot(), orders: fixtureOrders, revision: 10 };
    persistDb(seed, { fullReset: true });

    const rawDb = new DatabaseSync(path.join(dataDir, 'heshiliu.db'));
    try {
      const queries = [
        '牛',        // 1-char common
        '鹅',        // 1-char rare
        '牛肉',      // 2-char common CJK
        '鹅肝',      // 2-char rare CJK
        '龙虾',      // 2-char zero-match CJK
        '宾客1999',  // 3+ char FTS5 trigram
        '绝密菜品',  // 3+ char CJK FTS5 trigram
        'HSL-261210-499', // Order ID prefix B-tree
      ];
      const likeStmt = rawDb.prepare(
        "SELECT id FROM orders WHERE search_text LIKE ? ESCAPE '\\' ORDER BY seq DESC LIMIT 30",
      );
      for (const q of queries) {
        const expectedIds = (likeStmt.all(`%${q.toLowerCase()}%`) as Array<{ id: string }>).map((r) => r.id);
        const actual = queryPaginatedOrders({ q, limit: 30 });
        assert.deepEqual(
          actual.items.map((o) => o.id),
          expectedIds,
          `Hybrid search mismatch vs LIKE for q="${q}"`,
        );
      }

      // Keyset cursor walk must be strictly disjoint and identical to offset walk
      const p1 = queryPaginatedOrders({ limit: 30 });
      assert.ok(p1.nextKeysetCursor?.startsWith('seq:'), 'page 1 must expose nextKeysetCursor');
      const p2Keyset = queryPaginatedOrders({ limit: 30, cursor: p1.nextKeysetCursor! });
      const p2Offset = queryPaginatedOrders({ limit: 30, cursor: '30' });
      assert.deepEqual(
        p2Keyset.items.map((o) => o.id),
        p2Offset.items.map((o) => o.id),
        'Keyset page 2 must match offset page 2 identically',
      );
      assert.ok(p2Keyset.nextCursor?.startsWith('seq:'), 'keyset request keeps keyset cursor format');

      // Paginated orders async Brotli compression (>= 80% wire reduction)
      const serId = await getSerializedPaginatedOrdersAsync({ limit: 30 }, '||||30|', 'identity');
      const serBr = await getSerializedPaginatedOrdersAsync({ limit: 30 }, '||||30|', 'br');
      assert.equal(serBr.encoding, 'br');
      assert.ok(
        serBr.body.byteLength < serId.body.byteLength * 0.2,
        `Paginated orders br should cut >=80% bytes (${serId.body.byteLength} -> ${serBr.body.byteLength})`,
      );
    } finally {
      rawDb.close();
      await resetStoreRuntimeForTest({ flushFirst: false });
    }
  });

  it('preserves exact integer-cent checkpoint parity across bounded restart, historical refund/cancel, and atomic day rollover', async () => {
    const dataDir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase3-checkpoint-')));
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });

    const base = createInitialSnapshot();
    const orders2200 = buildOrders2000();
    // Push above FULL_MEMORY_ORDERS_THRESHOLD (2050) to exercise bounded working-set mode
    for (let k = 0; k < 200; k++) {
      orders2200.push({
        ...orders2200[50 + (k % 10)],
        id: `HSL-261210-HIST-${String(k).padStart(4, '0')}`,
        status: '已完成',
      });
    }
    persistDb({ ...base, orders: orders2200, revision: 50 }, { fullReset: true });

    // Cold restart into bounded working-set mode (ordersTotalCount=2200 > 2050)
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const loaded = getDb();
    assert.equal(getOrdersTotalCount(), 2200);
    assert.ok(loaded.orders.length <= 250, `Bounded working set must stay <= 250 orders, got ${loaded.orders.length}`);

    // Mutate a historical order NOT in the 200-order RAM working set (refund -> 已取消)
    const deepHistoricalId = 'HSL-261210-HIST-0150';
    assert.ok(!loaded.orders.some((o) => o.id === deepHistoricalId), 'target order should be outside RAM window');
    const fetched = getOrderById(deepHistoricalId);
    assert.ok(fetched, 'getOrderById must find historical order via SQLite');
    const refunded: AdminOrder = { ...fetched!, status: '已取消' };
    upsertOrdersAtomic([refunded]);

    const metricsBeforeRestart = projectIncrementalOverviewMetrics(getDbIncrementalState(), 'all');

    // Restart again and compare checkpoint-hydrated metrics against fresh full SQLite recomputation
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const metricsAfterRestart = projectIncrementalOverviewMetrics(getDbIncrementalState(), 'all');
    assert.deepEqual(metricsAfterRestart, metricsBeforeRestart, 'Checkpoint metrics must survive restart with 0 drift');

    const rawDb = new DatabaseSync(path.join(dataDir, 'heshiliu.db'));
    try {
      const allOrders = (rawDb.prepare('SELECT payload FROM orders ORDER BY seq DESC').all() as Array<{ payload: string }>)
        .map((r) => JSON.parse(r.payload) as AdminOrder);
      const allMembers = (rawDb.prepare('SELECT payload FROM members ORDER BY seq DESC').all() as Array<{ payload: string }>)
        .map((r) => JSON.parse(r.payload) as MemberRecord);
      const expected = computeOverviewMetrics(getDb().dishes, allOrders, allMembers, 'all');
      assert.equal(metricsAfterRestart.totalRevenue, expected.totalRevenue, 'Revenue cents must match full scan');
      assert.equal(metricsAfterRestart.validOrderCount, expected.validOrderCount);
      assert.equal(metricsAfterRestart.pendingKitchenCount, expected.pendingKitchenCount);
      const expectedDist = computeOrderStatusDistribution(allOrders, 'all');
      assert.equal(expectedDist.totalCount, 2200);
    } finally {
      rawDb.close();
    }

    // Atomic day rollover: archives terminal orders, retains active kitchen orders, survives restart
    const rollover = rolloverBusinessDay('2026-12-14');
    assert.equal(rollover.activeRetainedCount, 10, '10 active kitchen orders must carry over');
    assert.equal(rollover.archivedCount, 2190, '2190 terminal orders must archive to yesterdayOrders');
    const metricsAfterRollover = projectIncrementalOverviewMetrics(getDbIncrementalState(), 'all');

    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    assert.equal(getOrdersTotalCount(), 10);
    assert.equal(getDb().yesterdayOrders?.length, 2190);
    assert.deepEqual(
      projectIncrementalOverviewMetrics(getDbIncrementalState(), 'all'),
      metricsAfterRollover,
      'Post-rollover checkpoint must match across restart',
    );
    await resetStoreRuntimeForTest({ flushFirst: false });
  });

  it('auto-migrates legacy collections(members) blob -> normalized members table & serves deferred/paginated br API', async () => {
    const { tmpDir, tmpDist } = makeTmpServerEnv();
    const seed = createInitialSnapshot();
    const baseM = seed.members[0];
    const extraMembers: MemberRecord[] = Array.from({ length: 65 }, (_, i) => ({
      ...baseM,
      id: `mem-mig-${String(i + 1).padStart(3, '0')}`,
      name: i === 5 ? '张无忌VIP' : `盐商客${i + 1}`,
      phone: `139${String(10000000 + i).slice(-8)}`,
      cardNo: `HSL-M-${1000 + i}`,
      homeStoreId: seed.stores[i % seed.stores.length].id,
      activePlan: i % 2 === 0 ? baseM.activePlan : null,
      balance: 300 + i * 10,
      principalBalance: 250 + i * 10,
      bonusBalance: 50,
      points: 500 + i,
    }));

    // Create a legacy SQLite DB that stores members ONLY in collections(name='members')
    const dataDir = path.join(tmpDir, '.data');
    fs.mkdirSync(dataDir, { recursive: true });
    const legacyDb = new DatabaseSync(path.join(dataDir, 'heshiliu.db'));
    legacyDb.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE collections (name TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE orders (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, store_id TEXT, status TEXT, dining_type TEXT, payload TEXT NOT NULL, search_text TEXT NOT NULL);
    `);
    const insC = legacyDb.prepare('INSERT INTO collections(name, payload) VALUES (?, ?)');
    insC.run('stores', JSON.stringify(seed.stores));
    insC.run('dishes', JSON.stringify(seed.dishes));
    insC.run('members', JSON.stringify(extraMembers));
    insC.run('signageBoards', JSON.stringify(seed.signageBoards));
    insC.run('collabTasks', JSON.stringify(seed.collabTasks));
    insC.run('themeSpec', JSON.stringify(seed.themeSpec));
    insC.run('staffDispatches', '[]');
    insC.run('restockOrders', '[]');
    insC.run('yesterdayOrders', JSON.stringify(seed.yesterdayOrders ?? []));
    const insM = legacyDb.prepare('INSERT INTO meta(key, value) VALUES (?, ?)');
    insM.run('initialized', '1');
    insM.run('revision', '20');
    insM.run('serverNow', '2026-12-13T04:00:00.000Z');
    insM.run('orderSeqMax', '0');
    legacyDb.close();

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    try {
      srv = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      // Thin bootstrap defers members and keeps HTML small
      const thinRes = await httpRequest(srv.port, '/api/v1/bootstrap?mode=thin');
      const thin = JSON.parse(thinRes.body.toString('utf-8')) as ThinAdminBootstrap;
      assert.equal(thin.membersDeferred, true);
      assert.deepEqual(thin.members, []);
      assert.equal(thin.membersTotalCount, 65);
      assert.equal(thin.precomputedAll.overviewMetrics.memberCount, 65);

      // Paginated members API with br compression + ETag 304 + summary parity
      const page1Res = await httpRequest(srv.port, '/api/v1/members?limit=20', {
        headers: { 'Accept-Encoding': 'br' },
      });
      assert.equal(page1Res.statusCode, 200);
      assert.equal(page1Res.headers['content-encoding'], 'br');
      const page1 = JSON.parse(zlib.brotliDecompressSync(page1Res.body).toString('utf-8')) as PaginatedMembersResponse;
      assert.equal(page1.items.length, 20);
      assert.equal(page1.totalCount, 65);
      assert.equal(page1.hasMore, true);
      assert.ok(page1.nextCursor?.startsWith('seq:'));
      assert.equal(page1.summary.totalCount, 65);
      assert.equal(page1.summary.activePlanCount, extraMembers.filter((m) => m.activePlan).length);

      const page304 = await httpRequest(srv.port, '/api/v1/members?limit=20', {
        headers: { 'If-None-Match': String(page1Res.headers.etag || '') },
      });
      assert.equal(page304.statusCode, 304);

      // Search & plan filter
      const searchRes = await httpRequest(srv.port, `/api/v1/members?q=${encodeURIComponent('张无忌')}&limit=20`);
      const searchPage = JSON.parse(searchRes.body.toString('utf-8')) as PaginatedMembersResponse;
      assert.equal(searchPage.items.length, 1);
      assert.equal(searchPage.items[0].id, 'mem-mig-006');

      // Row-level mutation updates summary & persists cleanly
      const ptsRes = await httpRequest(srv.port, '/api/v1/members/mem-mig-006/points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta: 200, reason: 'Phase3校验' }),
      });
      assert.equal(ptsRes.statusCode, 200);

      // Verify legacy collections('members') blob was cleaned up & normalized table populated
      const checkDb = new DatabaseSync(path.join(dataDir, 'heshiliu.db'));
      try {
        const legacyBlob = checkDb.prepare("SELECT 1 FROM collections WHERE name = 'members'").get();
        assert.equal(legacyBlob, undefined, 'Legacy members blob must be removed after migration');
        const normCount = Number((checkDb.prepare('SELECT COUNT(*) AS c FROM members').get() as { c: number }).c);
        assert.equal(normCount, 65);
      } finally {
        checkDb.close();
      }
    } finally {
      if (srv) await srv.stop();
    }
  });

  it('defers staticDemoApi JSON.stringify to the debounce timer (1x stringify per 10-mutation burst)', async () => {
    // Provide minimal localStorage stub in Node test environment
    const origWindow = (globalThis as Record<string, unknown>).window;
    const storageMap = new Map<string, string>();
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => { storageMap.set(k, v); },
        removeItem: (k: string) => { storageMap.delete(k); },
      },
    };
    const origStringify = JSON.stringify;
    let stringifyCalls = 0;
    try {
      const demoMod = await import('../lib/staticDemoApi.ts');
      await demoMod.resetStaticDemoDb();
      // Wait for initial seed persist to flush before counting burst mutations
      await new Promise((r) => setTimeout(r, 320));
      const snap = await demoMod.staticDemoApi.bootstrap();
      const targetMemberId = snap.members[0].id;

      JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
        stringifyCalls += 1;
        return origStringify(...args);
      }) as typeof JSON.stringify;

      for (let i = 0; i < 10; i++) {
        await demoMod.staticDemoApi.adjustMemberPoints(targetMemberId, 10, `burst-${i}`);
      }
      assert.equal(stringifyCalls, 0, 'JSON.stringify must NOT run synchronously during burst before debounce fires');
      await new Promise((r) => setTimeout(r, 350));
      assert.equal(stringifyCalls, 1, `10-mutation burst must call JSON.stringify exactly once, got ${stringifyCalls}`);
    } finally {
      JSON.stringify = origStringify;
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = origWindow;
      }
    }
  });
});
