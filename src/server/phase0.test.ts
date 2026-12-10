import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInitialSnapshot } from '../data/seedData';
import { DEFAULT_OVERLOAD_THRESHOLD_PCT } from '../lib/adminLogic';
import {
  allocateNextOrderId,
  formatShanghaiDateYYMMDD,
  resetOrderSeqCounter,
} from './storeDb';
import type { AdminOrder } from '../types/admin';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SERVER_ENTRY = path.join(REPO_ROOT, 'server.ts');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function makeOrder(id: string): AdminOrder {
  return {
    id,
    storeId: 'zigong-yan',
    storeName: '何世榴·自贡盐帮菜（东方广场）',
    tableOrCode: 'A01',
    diningType: '堂食',
    guestName: '测试食客',
    createdAt: '2026-12-10 12:00',
    status: '待接单',
    originalTotal: 88,
    savedAmount: 0,
    total: 88,
    paidByBalance: false,
    earnedPoints: 88,
    items: [
      {
        dishId: 'zigong-yan-01',
        name: '开水白菜',
        photo: '/assets/dishes/hsl-01.jpg',
        spec: '标准份',
        price: 88,
        qty: 1,
      },
    ],
  };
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
): Promise<{ port: number; proc: ChildProcess; stop: () => Promise<void> }> {
  const port = await getFreePort();
  const proc = spawn(process.execPath, [TSX_CLI, SERVER_ENTRY], {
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

  const stop = () =>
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
      proc.kill('SIGTERM');
    });

  return { port, proc, stop };
}

describe('Phase 0 — Order ID generation & restart collision safety', () => {
  it('formats Asia/Shanghai (UTC+8) YYMMDD business date independent of host timezone', () => {
    // 2026-12-10 15:59:59 UTC == 2026-12-10 23:59:59 CST (Asia/Shanghai)
    assert.equal(formatShanghaiDateYYMMDD(new Date('2026-12-10T15:59:59.000Z')), '261210');
    // 2026-12-10 16:00:00 UTC == 2026-12-11 00:00:00 CST (Asia/Shanghai)
    assert.equal(formatShanghaiDateYYMMDD(new Date('2026-12-10T16:00:00.000Z')), '261211');
    // Year boundary crossing into 2027-01-01 CST
    assert.equal(formatShanghaiDateYYMMDD(new Date('2026-12-31T16:00:00.000Z')), '270101');
  });

  it('scans existing today + yesterday orders on restart and produces strictly monotonic unique IDs', () => {
    const fixedNow = new Date('2026-12-10T04:00:00.000Z'); // 2026-12-10 12:00 CST
    resetOrderSeqCounter();

    const todayOrders = [makeOrder('HSL-261206-2083'), makeOrder('HSL-261210-082')];
    const yesterdayOrders = [makeOrder('HSL-261209-3050')];

    const first = allocateNextOrderId(todayOrders, yesterdayOrders, fixedNow);
    assert.equal(first, 'HSL-261210-3051');

    // Inject the next expected candidate into memory to verify unused-ID guard
    const withInjected = [makeOrder('HSL-261210-3052'), makeOrder(first), ...todayOrders];
    const second = allocateNextOrderId(withInjected, yesterdayOrders, fixedNow);
    assert.equal(second, 'HSL-261210-3053');

    // Simulate process restart (counter reset to 0) with persisted orders
    resetOrderSeqCounter();
    const afterRestart = allocateNextOrderId([makeOrder(second), ...withInjected], yesterdayOrders, fixedNow);
    assert.equal(afterRestart, 'HSL-261210-3054');
  });
});

describe('Phase 0 — Dynamic Vite import & lazy seed snapshot skipping', () => {
  it('loads Vite dynamically only inside the non-production branch in server.ts', () => {
    const src = fs.readFileSync(SERVER_ENTRY, 'utf-8');
    assert.equal(
      /^\s*import\s+.*from\s+['"]vite['"]/m.test(src),
      false,
      'server.ts must NOT contain a top-level static import from vite',
    );
    assert.ok(
      src.includes("await import('vite')"),
      'server.ts must dynamically import vite in dev mode',
    );
  });

  it('skips createInitialSnapshot() on startup when valid DB exists on disk, and backfills when legacy fields are missing', () => {
    const tmpClean = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase0-clean-'));
    const tmpLegacy = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase0-legacy-'));
    const storeDbUrl = pathToFileURL(path.join(REPO_ROOT, 'src', 'server', 'storeDb.ts')).href;

    try {
      const seed = createInitialSnapshot();
      fs.mkdirSync(path.join(tmpClean, '.data'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpClean, '.data', 'heshiliu-db.json'),
        JSON.stringify({ ...seed, revision: 42 }),
        'utf-8',
      );

      const cleanProbe = spawnSync(
        process.execPath,
        [
          TSX_CLI,
          '-e',
          `import { getDb, getStoreStartupStats } from ${JSON.stringify(storeDbUrl)}; const db = getDb(); console.log(JSON.stringify({ stats: getStoreStartupStats(), rev: db.revision, storeCount: db.stores.length }));`,
        ],
        { cwd: tmpClean, encoding: 'utf-8' },
      );
      assert.equal(cleanProbe.status, 0, cleanProbe.stderr);
      const cleanOut = JSON.parse(cleanProbe.stdout.trim()) as {
        stats: { loadedFromDisk: boolean; usedSeedFallback: boolean; dbInstanceToken: string };
        rev: number;
        storeCount: number;
      };
      assert.equal(cleanOut.stats.loadedFromDisk, true);
      assert.equal(cleanOut.stats.usedSeedFallback, false);
      assert.equal(cleanOut.rev, 42);
      assert.equal(cleanOut.storeCount, 5);

      // Legacy DB missing yesterdayOrders & kitchenCapacity still backfills safely
      fs.mkdirSync(path.join(tmpLegacy, '.data'), { recursive: true });
      const legacySnapshot = {
        ...seed,
        stores: seed.stores.map((s) => ({ ...s, kitchenCapacity: 0 })),
        yesterdayOrders: [],
        revision: 7,
      };
      fs.writeFileSync(
        path.join(tmpLegacy, '.data', 'heshiliu-db.json'),
        JSON.stringify(legacySnapshot),
        'utf-8',
      );

      const legacyProbe = spawnSync(
        process.execPath,
        [
          TSX_CLI,
          '-e',
          `import { getDb, getStoreStartupStats } from ${JSON.stringify(storeDbUrl)}; const db = getDb(); console.log(JSON.stringify({ stats: getStoreStartupStats(), minCap: Math.min(...db.stores.map(s => s.kitchenCapacity)), yestLen: db.yesterdayOrders.length }));`,
        ],
        { cwd: tmpLegacy, encoding: 'utf-8' },
      );
      assert.equal(legacyProbe.status, 0, legacyProbe.stderr);
      const legacyOut = JSON.parse(legacyProbe.stdout.trim()) as {
        stats: { loadedFromDisk: boolean; usedSeedFallback: boolean };
        minCap: number;
        yestLen: number;
      };
      assert.equal(legacyOut.stats.loadedFromDisk, true);
      assert.equal(legacyOut.stats.usedSeedFallback, true);
      assert.ok(legacyOut.minCap > 0);
      assert.ok(legacyOut.yestLen > 0);
    } finally {
      fs.rmSync(tmpClean, { recursive: true, force: true });
      fs.rmSync(tmpLegacy, { recursive: true, force: true });
    }
  });
});

describe('Phase 0 — Live HTTP early 304, restart ETag safety, HTML hash & order ID persistence', () => {
  it('short-circuits If-None-Match with 304, invalidates on mutation/restart/HTML rebuild, and never collides order IDs across restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-phase0-http-'));
    const tmpDist = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });
    fs.mkdirSync(tmpDist, { recursive: true });

    const htmlV1 =
      '<!doctype html><html><head><script type="module" src="/assets/index-v1.js"></script></head><body><div id="root"></div></body></html>';
    const htmlV2 =
      '<!doctype html><html><head><script type="module" src="/assets/index-v2.js"></script></head><body><div id="root"></div></body></html>';
    const htmlHashV1 = crypto.createHash('sha256').update(htmlV1, 'utf-8').digest('hex').slice(0, 12);
    const htmlHashV2 = crypto.createHash('sha256').update(htmlV2, 'utf-8').digest('hex').slice(0, 12);
    assert.notEqual(htmlHashV1, htmlHashV2);
    fs.writeFileSync(path.join(tmpDist, 'index.html'), htmlV1, 'utf-8');

    const todayStamp = formatShanghaiDateYYMMDD();
    const seed = createInitialSnapshot();
    const preExistingHighOrder = makeOrder(`HSL-${todayStamp}-2083`);
    const preExistingLegacyHighOrder = makeOrder('HSL-261206-2082');
    const initialDb = {
      ...seed,
      orders: [preExistingHighOrder, preExistingLegacyHighOrder, ...seed.orders],
      revision: 15,
    };
    const dbFilePath = path.join(tmpDir, '.data', 'heshiliu-db.json');
    fs.writeFileSync(dbFilePath, JSON.stringify(initialDb), 'utf-8');

    let server1: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    let server2: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;

    try {
      server1 = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      // 1. Initial 200 responses with ETags on all hot read endpoints
      const bootRes = await httpRequest(server1.port, '/api/v1/bootstrap');
      assert.equal(bootRes.statusCode, 200);
      const bootEtag = String(bootRes.headers.etag || '');
      assert.ok(bootEtag.includes('-rev-15"'), `Unexpected bootstrap ETag: ${bootEtag}`);

      const ordersRes = await httpRequest(server1.port, '/api/v1/orders');
      assert.equal(ordersRes.statusCode, 200);
      const ordersEtag = String(ordersRes.headers.etag || '');
      assert.ok(ordersEtag.includes('-drev-15-orders"'), `Unexpected orders ETag: ${ordersEtag}`);

      const overviewRes = await httpRequest(server1.port, '/api/v1/views/overview');
      assert.equal(overviewRes.statusCode, 200);
      const overviewEtag = String(overviewRes.headers.etag || '');
      assert.ok(
        overviewEtag.includes(`-ov-15-all-${DEFAULT_OVERLOAD_THRESHOLD_PCT}"`),
        `Unexpected overview ETag: ${overviewEtag}`,
      );

      const htmlRes = await httpRequest(server1.port, '/');
      assert.equal(htmlRes.statusCode, 200);
      const htmlEtag = String(htmlRes.headers.etag || '');
      assert.ok(
        htmlEtag.includes(`-${htmlHashV1}-rev-15"`),
        `HTML ETag must include dist/index.html SHA-256 prefix ${htmlHashV1}, got: ${htmlEtag}`,
      );

      // 2. Early 304 short-circuit (including with Accept-Encoding: br when br was never built yet)
      for (const [ep, tag] of [
        ['/api/v1/bootstrap', bootEtag],
        ['/api/v1/orders', ordersEtag],
        ['/api/v1/views/overview', overviewEtag],
        ['/', htmlEtag],
      ] as const) {
        const res304 = await httpRequest(server1.port, ep, {
          headers: {
            'If-None-Match': tag,
            'Accept-Encoding': 'br, gzip',
          },
        });
        assert.equal(res304.statusCode, 304, `Expected 304 for ${ep}`);
        assert.equal(res304.body.byteLength, 0, `Expected empty body for 304 on ${ep}`);
        assert.equal(res304.headers.etag, tag);
      }

      // Comma-separated If-None-Match list also matches
      const multiMatch304 = await httpRequest(server1.port, '/api/v1/bootstrap', {
        headers: { 'If-None-Match': `W/"stale-tag", ${bootEtag}` },
      });
      assert.equal(multiMatch304.statusCode, 304);

      // 3. Create order via POST /api/v1/orders -> must get seq 2084 (no collision with 2083) & invalidate ETags
      const orderPayload = JSON.stringify({
        storeId: 'zigong-yan',
        tableOrCode: 'B08',
        guestName: '张先生',
        items: [{ dishId: 'zigong-yan-01', name: '开水白菜', price: 68, qty: 1 }],
      });
      const createRes1 = await httpRequest(server1.port, '/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: orderPayload,
      });
      assert.equal(createRes1.statusCode, 201, createRes1.body.toString('utf-8'));
      const created1 = JSON.parse(createRes1.body.toString('utf-8')) as { order: AdminOrder; revision: number };
      assert.equal(created1.order.id, `HSL-${todayStamp}-2084`);

      // Old ETags must now return 200 with updated ETags
      const bootAfterMut = await httpRequest(server1.port, '/api/v1/bootstrap', {
        headers: { 'If-None-Match': bootEtag },
      });
      assert.equal(bootAfterMut.statusCode, 200);
      const bootEtagAfterMut = String(bootAfterMut.headers.etag || '');
      assert.notEqual(bootEtagAfterMut, bootEtag);

      const htmlAfterMut = await httpRequest(server1.port, '/', {
        headers: { 'If-None-Match': htmlEtag },
      });
      assert.equal(htmlAfterMut.statusCode, 200);
      const htmlEtagAfterMut = String(htmlAfterMut.headers.etag || '');
      assert.notEqual(htmlEtagAfterMut, htmlEtag);

      // Cleanly stop server 1 (graceful SIGTERM flushes DB atomically to disk)
      await server1.stop();
      server1 = null;

      // 4. Simulate frontend asset rebuild (new dist/index.html) AND restart server 2
      fs.writeFileSync(path.join(tmpDist, 'index.html'), htmlV2, 'utf-8');
      server2 = await startIsolatedServer(tmpDir, { HSL_DIST_DIR: tmpDist });

      // Pre-restart ETags MUST NOT falsely return 304 after restart
      const bootAfterRestart = await httpRequest(server2.port, '/api/v1/bootstrap', {
        headers: { 'If-None-Match': bootEtagAfterMut },
      });
      assert.equal(bootAfterRestart.statusCode, 200, 'Pre-restart bootstrap ETag must not return 304');
      assert.notEqual(bootAfterRestart.headers.etag, bootEtagAfterMut);

      const htmlAfterRestart = await httpRequest(server2.port, '/', {
        headers: { 'If-None-Match': htmlEtagAfterMut },
      });
      assert.equal(htmlAfterRestart.statusCode, 200, 'Pre-restart HTML ETag must not return 304');
      const htmlEtagV2 = String(htmlAfterRestart.headers.etag || '');
      assert.ok(
        htmlEtagV2.includes(`-${htmlHashV2}-rev-`),
        `Rebuilt HTML ETag must include new hash ${htmlHashV2}, got: ${htmlEtagV2}`,
      );
      assert.ok(htmlAfterRestart.body.toString('utf-8').includes('/assets/index-v2.js'));

      // 5. New order after restart must get seq 2085 and preserve both 2083 & 2084
      const createRes2 = await httpRequest(server2.port, '/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: orderPayload,
      });
      assert.equal(createRes2.statusCode, 201, createRes2.body.toString('utf-8'));
      const created2 = JSON.parse(createRes2.body.toString('utf-8')) as { order: AdminOrder };
      assert.equal(created2.order.id, `HSL-${todayStamp}-2085`);

      const allOrdersRes = await httpRequest(server2.port, '/api/v1/orders');
      assert.equal(allOrdersRes.statusCode, 200);
      const { orders } = JSON.parse(allOrdersRes.body.toString('utf-8')) as { orders: AdminOrder[] };
      const ids = new Set(orders.map((o) => o.id));
      assert.ok(ids.has(`HSL-${todayStamp}-2083`), 'Pre-existing order 2083 must still exist');
      assert.ok(ids.has(`HSL-${todayStamp}-2084`), 'Pre-restart order 2084 must still exist');
      assert.ok(ids.has(`HSL-${todayStamp}-2085`), 'Post-restart order 2085 must exist');
    } finally {
      if (server1) await server1.stop();
      if (server2) await server2.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
