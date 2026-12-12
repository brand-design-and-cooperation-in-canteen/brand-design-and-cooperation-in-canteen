import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInitialSnapshot } from '../data/seedData.ts';
import { applySnapshotDeltaPatch } from '../lib/adminLogic.ts';
import type { AdminOrder, AdminSnapshot, SseSnapshotEvent } from '../types/admin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SERVER_ENTRY = path.join(REPO_ROOT, 'server.ts');
// Native Node 24 TypeScript stripping: spawn `node server.ts` directly (no tsx)

interface ParsedSseFrame {
  id?: string;
  event?: string;
  data: string;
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
        res.on('data', (chunk) =>
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
        );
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
      // Still booting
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

interface SseClientHandle {
  frames: ParsedSseFrame[];
  events: SseSnapshotEvent[];
  waitForRevision: (targetRev: number, timeoutMs?: number) => Promise<void>;
  waitForEventCount: (count: number, timeoutMs?: number) => Promise<void>;
  close: () => void;
}

function connectSseClient(
  port: number,
  reqPath = '/api/v1/events',
  headers: Record<string, string> = {},
): Promise<SseClientHandle> {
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
        path: reqPath,
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          ...headers,
        },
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
          waitForRevision(targetRev: number, timeoutMs = 5_000) {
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
          waitForEventCount(targetCount: number, timeoutMs = 5_000) {
            return new Promise<void>((resWait, rejWait) => {
              const check = () => {
                if (events.length >= targetCount) {
                  clearTimeout(timer);
                  resWait();
                  return true;
                }
                if (closed) {
                  clearTimeout(timer);
                  rejWait(
                    new Error(
                      `SSE closed with ${events.length} events before reaching ${targetCount}`,
                    ),
                  );
                  return true;
                }
                return false;
              };
              const timer = setTimeout(() => {
                rejWait(
                  new Error(
                    `Timed out waiting for ${targetCount} SSE events, got=${events.length}`,
                  ),
                );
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

function buildOrderPayload(seq: number, noteExtra = ''): string {
  return JSON.stringify({
    storeId: 'zigong-yan',
    tableOrCode: `T-${seq}`,
    guestName: `食客${seq}`,
    note: noteExtra || `批次测试订单-${seq}`,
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

describe('Phase 1 — Zero-Copy Coalesced SSE Hub, Last-Event-ID Ring Buffer, Backpressure & Hot-Write Fast-Path', () => {
  it('coalesces rapid burst writes into fewer frames with exact delta continuity and zero lost orders', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-p1-sse-coalesce-'));
    fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.data', 'heshiliu-db.json'),
      JSON.stringify({ ...createInitialSnapshot(), revision: 10 }),
      'utf-8',
    );

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const clients: SseClientHandle[] = [];

    try {
      srv = await startIsolatedServer(tmpDir);

      // Fetch initial bootstrap snapshot
      const bootRes = await httpRequest(srv.port, '/api/v1/bootstrap');
      assert.equal(bootRes.statusCode, 200);
      let clientSnap = JSON.parse(bootRes.body.toString('utf-8')) as AdminSnapshot;
      const startRev = clientSnap.revision ?? 10;

      // Connect two concurrent SSE subscribers
      const c1 = await connectSseClient(srv.port);
      const c2 = await connectSseClient(srv.port);
      clients.push(c1, c2);
      await Promise.all([c1.waitForEventCount(1), c2.waitForEventCount(1)]);

      assert.equal(c1.events[0].revision, startRev);
      assert.equal(c1.frames[0].id, String(startRev));

      // Fire 24 concurrent POST /api/v1/orders writes in a single burst
      const burstCount = 24;
      const createResponses = await Promise.all(
        Array.from({ length: burstCount }, (_, i) =>
          httpRequest(srv!.port, '/api/v1/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: buildOrderPayload(i + 1),
          }),
        ),
      );

      const createdIds: string[] = [];
      let maxRev = startRev;
      for (const res of createResponses) {
        assert.equal(res.statusCode, 201, res.body.toString('utf-8'));
        const parsed = JSON.parse(res.body.toString('utf-8')) as {
          order: AdminOrder;
          revision: number;
        };
        createdIds.push(parsed.order.id);
        if (parsed.revision > maxRev) maxRev = parsed.revision;
      }

      // Immediately patch status of the first order within the same burst window
      const patchedOrderId = createdIds[0];
      const patchRes = await httpRequest(
        srv.port,
        `/api/v1/orders/${encodeURIComponent(patchedOrderId)}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: '炒制中' }),
        },
      );
      assert.equal(patchRes.statusCode, 200, patchRes.body.toString('utf-8'));
      const patchedBody = JSON.parse(patchRes.body.toString('utf-8')) as {
        order: AdminOrder;
        revision: number;
      };
      maxRev = Math.max(maxRev, patchedBody.revision);
      assert.equal(maxRev, startRev + burstCount + 1);

      // Both subscribers must reach maxRev promptly
      await Promise.all([c1.waitForRevision(maxRev), c2.waitForRevision(maxRev)]);

      // Verify burst coalescing: 25 mutations must coalesce into far fewer than 25 delta frames
      const deltaEvents1 = c1.events.slice(1);
      const deltaEvents2 = c2.events.slice(1);
      assert.ok(deltaEvents1.length >= 1, 'Must receive at least 1 coalesced delta frame');
      assert.ok(
        deltaEvents1.length < burstCount,
        `Expected 16ms coalescing (< ${burstCount} frames), got ${deltaEvents1.length}`,
      );
      assert.equal(
        deltaEvents1.length,
        deltaEvents2.length,
        'All concurrent subscribers must receive identical broadcast frames',
      );

      // Verify frame id header parity, continuous prevRevision chain, and lossless patch application
      let expectedPrev = startRev;
      for (let i = 0; i < deltaEvents1.length; i++) {
        const evt = deltaEvents1[i];
        const frame = c1.frames[i + 1];
        assert.equal(frame.id, String(evt.revision), 'SSE id: field must equal event.revision');
        assert.equal(
          evt.prevRevision,
          expectedPrev,
          `Frame ${i} prevRevision ${evt.prevRevision} must chain from ${expectedPrev}`,
        );
        assert.ok(evt.patch && !evt.patch.fullReset, 'Burst of order mutations must stay incremental');
        clientSnap = applySnapshotDeltaPatch(clientSnap, evt.patch, evt.revision, evt.serverNow);
        expectedPrev = evt.revision;
      }
      assert.equal(expectedPrev, maxRev);

      const snapOrderById = new Map(clientSnap.orders.map((o) => [o.id, o]));
      for (const id of createdIds) {
        assert.ok(snapOrderById.has(id), `Order ${id} lost during SSE coalescing`);
      }
      assert.equal(
        snapOrderById.get(patchedOrderId)?.status,
        '炒制中',
        'Coalesced upsert must retain latest status for order updated in same burst',
      );
    } finally {
      for (const c of clients) c.close();
      if (srv) await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('replays missed events via Last-Event-ID header & query fallback, and falls back to fullReset when outside ring buffer', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-p1-sse-ring-'));
    fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.data', 'heshiliu-db.json'),
      JSON.stringify({ ...createInitialSnapshot(), revision: 20 }),
      'utf-8',
    );

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const clients: SseClientHandle[] = [];

    try {
      // Use deterministic ring capacity=6 and coalesce=0ms to verify exact ring boundary & overflow fast
      srv = await startIsolatedServer(tmpDir, {
        HSL_SSE_RING_CAPACITY: '6',
        HSL_SSE_COALESCE_MS: '0',
      });

      const createdOrderIds: string[] = [];
      for (let i = 1; i <= 10; i++) {
        const res = await httpRequest(srv.port, '/api/v1/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: buildOrderPayload(i),
        });
        assert.equal(res.statusCode, 201);
        const body = JSON.parse(res.body.toString('utf-8')) as { order: AdminOrder };
        createdOrderIds.push(body.order.id);
      }
      // Revisions are now 20 -> 30; 6-slot ring holds transitions 24->25 .. 29->30.

      // 1. Reconnect with Last-Event-ID: 24 (exact oldest boundary in 6-slot ring) -> lossless replay of 6 frames
      const replayHeaderClient = await connectSseClient(srv.port, '/api/v1/events', {
        'Last-Event-ID': '24',
      });
      clients.push(replayHeaderClient);
      await replayHeaderClient.waitForRevision(30);

      assert.equal(replayHeaderClient.events.length, 6);
      assert.equal(replayHeaderClient.events[0].prevRevision, 24);
      assert.equal(replayHeaderClient.events[5].revision, 30);
      for (const evt of replayHeaderClient.events) {
        assert.ok(!evt.patch?.fullReset, 'In-range Last-Event-ID replay must NOT send fullReset');
      }
      const replayedOrderIds = replayHeaderClient.events.map((e) => e.patch?.orderUpsert?.id);
      assert.deepEqual(replayedOrderIds, createdOrderIds.slice(4, 10));

      // 2. Reconnect with ?lastEventId=27 query fallback -> lossless replay of 3 frames (28, 29, 30)
      const replayQueryClient = await connectSseClient(srv.port, '/api/v1/events?lastEventId=27');
      clients.push(replayQueryClient);
      await replayQueryClient.waitForRevision(30);
      assert.equal(replayQueryClient.events.length, 3);
      assert.equal(replayQueryClient.events[0].prevRevision, 27);
      assert.equal(replayQueryClient.events[2].revision, 30);

      // 3. Reconnect with Last-Event-ID: 23 (evicted from 6-slot ring) -> compact fullReset fallback
      const tooOldClient = await connectSseClient(srv.port, '/api/v1/events', {
        'Last-Event-ID': '23',
      });
      clients.push(tooOldClient);
      await tooOldClient.waitForEventCount(1);
      assert.equal(tooOldClient.events[0].revision, 30);
      assert.equal(tooOldClient.events[0].patch?.fullReset, true);
      assert.equal(tooOldClient.frames[0].id, '30');

      // 4. Reconnect with Last-Event-ID: 999 (ahead of restarted server) -> compact fullReset fallback
      const futureClient = await connectSseClient(srv.port, '/api/v1/events', {
        'Last-Event-ID': '999',
      });
      clients.push(futureClient);
      await futureClient.waitForEventCount(1);
      assert.equal(futureClient.events[0].revision, 30);
      assert.equal(futureClient.events[0].patch?.fullReset, true);

      // 5. Reconnect with Last-Event-ID: 30 (already current) -> normal sync without fullReset
      const currentClient = await connectSseClient(srv.port, '/api/v1/events', {
        'Last-Event-ID': '30',
      });
      clients.push(currentClient);
      await currentClient.waitForEventCount(1);
      assert.equal(currentClient.events[0].revision, 30);
      assert.equal(currentClient.events[0].patch, undefined);
    } finally {
      for (const c of clients) c.close();
      if (srv) await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('evicts paused/stalled SSE sockets cleanly above 256 KB without leaking listeners or hurting healthy clients', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-p1-sse-backpressure-'));
    fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.data', 'heshiliu-db.json'),
      JSON.stringify({ ...createInitialSnapshot(), revision: 1 }),
      'utf-8',
    );

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const pausedSockets: net.Socket[] = [];
    let healthyClient: SseClientHandle | null = null;

    try {
      srv = await startIsolatedServer(tmpDir);

      // 1 healthy SSE subscriber
      healthyClient = await connectSseClient(srv.port);
      await healthyClient.waitForEventCount(1);

      // 5 stalled/paused raw TCP SSE clients that never read from their socket
      const pausedCount = 5;
      let evictedSocketEvents = 0;
      await Promise.all(
        Array.from({ length: pausedCount }, () => {
          return new Promise<void>((resolve, reject) => {
            const sock = net.connect(srv!.port, '127.0.0.1', () => {
              sock.write(
                'GET /api/v1/events HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept: text/event-stream\r\n\r\n',
              );
              sock.pause();
              resolve();
            });
            sock.on('error', () => {
              // Server destroy() may emit ECONNRESET on Windows
            });
            sock.on('close', () => {
              evictedSocketEvents += 1;
            });
            sock.once('error', reject);
            pausedSockets.push(sock);
          });
        }),
      );

      // Wait briefly until server registers all 6 SSE clients (1 healthy + 5 paused)
      const waitClientsDeadline = Date.now() + 3_000;
      let registeredClients = 0;
      while (Date.now() < waitClientsDeadline) {
        const h = await httpRequest(srv.port, '/api/v1/health');
        const info = JSON.parse(h.body.toString('utf-8')) as { sseClients: number };
        registeredClients = info.sseClients;
        if (registeredClients >= pausedCount + 1) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(registeredClients, pausedCount + 1);

      // Generate > 500 KB of SSE traffic in chunks to fill kernel + >256 KB userspace buffer on paused sockets
      // Each order with 140-char note is ~1 KB; 600 orders -> ~600 KB of delta frames.
      const padNote = '盐帮灶头大火快炒测试备注文案'.repeat(9);
      const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 16 });
      let latestRev = 1;
      try {
        for (let batch = 0; batch < 24; batch++) {
          const resList = await Promise.all(
            Array.from({ length: 30 }, (_, j) =>
              httpRequest(srv!.port, '/api/v1/orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: buildOrderPayload(batch * 30 + j + 1, `${padNote}-${batch}-${j}`),
                agent: keepAliveAgent,
              }),
            ),
          );
          for (const r of resList) {
            assert.equal(r.statusCode, 201);
            const parsed = JSON.parse(r.body.toString('utf-8')) as { revision: number };
            if (parsed.revision > latestRev) latestRev = parsed.revision;
          }
          // Give 16ms coalescer a tick to flush each wave to SSE sockets
          await new Promise((r) => setTimeout(r, 20));
          const healthNow = await httpRequest(srv.port, '/api/v1/health', { agent: keepAliveAgent });
          const { sseClients } = JSON.parse(healthNow.body.toString('utf-8')) as {
            sseClients: number;
          };
          if (sseClients === 1) break;
        }
      } finally {
        keepAliveAgent.destroy();
      }

      // Healthy client must stay alive and reach the latest revision
      await healthyClient.waitForRevision(latestRev);

      // Server must have evicted all 5 paused clients, leaving ONLY the 1 healthy client
      const finalHealthRes = await httpRequest(srv.port, '/api/v1/health');
      assert.equal(finalHealthRes.statusCode, 200);
      const finalHealth = JSON.parse(finalHealthRes.body.toString('utf-8')) as {
        ok: boolean;
        sseClients: number;
      };
      assert.equal(finalHealth.ok, true);
      assert.equal(
        finalHealth.sseClients,
        1,
        `All ${pausedCount} paused clients must be evicted; remaining sseClients=${finalHealth.sseClients}`,
      );

      // Resume paused sockets briefly so OS delivers FIN/RST close events cleanly
      for (const s of pausedSockets) {
        s.resume();
      }
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(evictedSocketEvents, pausedCount, 'All paused sockets should observe server disconnect');
    } finally {
      healthyClient?.close();
      for (const s of pausedSockets) s.destroy();
      if (srv) await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves 100% Idempotency-Key, If-Match 409, keep-alive, and validation parity on native HTTP hot-write fast-path', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-p1-fastwrite-'));
    fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.data', 'heshiliu-db.json'),
      JSON.stringify({ ...createInitialSnapshot(), revision: 5 }),
      'utf-8',
    );

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });

    try {
      srv = await startIsolatedServer(tmpDir);

      // 1. Idempotency-Key header replay
      const payload = buildOrderPayload(1);
      const r1 = await httpRequest(srv.port, '/api/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'order-idem-test-001',
        },
        body: payload,
        agent,
      });
      assert.equal(r1.statusCode, 201);
      const b1 = JSON.parse(r1.body.toString('utf-8')) as { order: AdminOrder; revision: number };

      const r2 = await httpRequest(srv.port, '/api/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'order-idem-test-001',
        },
        body: payload,
        agent,
      });
      assert.equal(r2.statusCode, 201);
      assert.equal(r2.headers['x-idempotent-replay'], 'true');
      const b2 = JSON.parse(r2.body.toString('utf-8')) as { order: AdminOrder; revision: number };
      assert.equal(b2.order.id, b1.order.id);
      assert.equal(b2.revision, b1.revision);

      // 2. If-Match stale revision returns 409 and does NOT break keep-alive socket
      const conflictRes = await httpRequest(srv.port, '/api/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'If-Match': 'W/"rev-1"',
        },
        body: buildOrderPayload(2),
        agent,
      });
      assert.equal(conflictRes.statusCode, 409);
      const conflictBody = JSON.parse(conflictRes.body.toString('utf-8')) as {
        error: string;
        currentRevision: number;
      };
      assert.equal(conflictBody.currentRevision, b1.revision);

      // 3. Invalid JSON returns 400 with exact error message
      const badJsonRes = await httpRequest(srv.port, '/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
        agent,
      });
      assert.equal(badJsonRes.statusCode, 400);
      assert.equal(
        (JSON.parse(badJsonRes.body.toString('utf-8')) as { error: string }).error,
        '请求格式无效',
      );

      // 4. PATCH /api/v1/orders/:id/status happy path + invalid transition + 404 + If-Match 409
      const patchOk = await httpRequest(
        srv.port,
        `/api/v1/orders/${encodeURIComponent(b1.order.id)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'If-Match': `W/"rev-${b1.revision}"`,
          },
          body: JSON.stringify({ status: '炒制中' }),
          agent,
        },
      );
      assert.equal(patchOk.statusCode, 200);
      const patchOkBody = JSON.parse(patchOk.body.toString('utf-8')) as {
        order: AdminOrder;
        revision: number;
      };
      assert.equal(patchOkBody.order.status, '炒制中');
      assert.equal(patchOkBody.revision, b1.revision + 1);

      const patchBadTrans = await httpRequest(
        srv.port,
        `/api/v1/orders/${encodeURIComponent(b1.order.id)}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: '待接单' }),
          agent,
        },
      );
      assert.equal(patchBadTrans.statusCode, 400);

      const patchMissing = await httpRequest(srv.port, '/api/v1/orders/NON-EXISTENT-ID/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: '炒制中' }),
        agent,
      });
      assert.equal(patchMissing.statusCode, 404);
    } finally {
      agent.destroy();
      if (srv) await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('retains all orders without a hard cap and caps oversized batch-urge frames in the ring buffer', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-p1-2000-cap-'));
    fs.mkdirSync(path.join(tmpDir, '.data'), { recursive: true });

    const seed = createInitialSnapshot();
    const storeIds = seed.stores.map((s) => s.id);
    const storeNames = new Map(seed.stores.map((s) => [s.id, s.name]));
    const orders: AdminOrder[] = Array.from({ length: 2000 }, (_, i) => ({
      id: `HSL-261210-${String(i + 1).padStart(4, '0')}`,
      storeId: storeIds[i % storeIds.length],
      storeName: storeNames.get(storeIds[i % storeIds.length])!,
      tableOrCode: `A${String((i % 50) + 1).padStart(2, '0')}`,
      diningType: '堂食',
      guestName: `食客${i}`,
      createdAt: '2026-12-10 12:00',
      createdAtIso: new Date().toISOString(),
      status: i < 150 ? '炒制中' : i === 1999 ? '待接单' : '已完成',
      originalTotal: 68,
      savedAmount: 0,
      total: 68,
      paidByBalance: false,
      earnedPoints: 68,
      prepMinutes: 12,
      items: [
        {
          dishId: `${storeIds[i % storeIds.length]}-01`,
          name: '冷吃牛肉',
          photo: '/assets/dishes/hsl-01.jpg',
          spec: '标准份',
          price: 68,
          qty: 1,
        },
      ],
    }));

    fs.writeFileSync(
      path.join(tmpDir, '.data', 'heshiliu-db.json'),
      JSON.stringify({ ...seed, orders, revision: 50 }),
      'utf-8',
    );

    let srv: Awaited<ReturnType<typeof startIsolatedServer>> | null = null;
    const clients: SseClientHandle[] = [];

    try {
      srv = await startIsolatedServer(tmpDir);

      // 1. Prepend new order on top of 2,000 retained orders: no hard cap any
      //    more (SQLite-backed retention), so nothing is evicted — neither the
      //    active tail order (index 1999) nor the oldest terminal order (1998).
      const createRes = await httpRequest(srv.port, '/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: buildOrderPayload(1),
      });
      assert.equal(createRes.statusCode, 201);
      const created = JSON.parse(createRes.body.toString('utf-8')) as {
        order: AdminOrder;
        revision: number;
      };
      assert.equal(created.revision, 51);

      const listRes = await httpRequest(srv.port, '/api/v1/orders');
      assert.equal(listRes.statusCode, 200);
      const { orders: retained } = JSON.parse(listRes.body.toString('utf-8')) as {
        orders: AdminOrder[];
      };
      assert.equal(retained.length, 2001);
      const retainedIds = new Set(retained.map((o) => o.id));
      assert.ok(retainedIds.has(created.order.id), 'New order must be retained');
      assert.ok(retainedIds.has('HSL-261210-2000'), 'Active order at tail must NOT be evicted');
      assert.ok(retainedIds.has('HSL-261210-1999'), 'Oldest terminal order must be retained (no hard cap)');

      // 2. Oversized batch-urge (> 64 KB) still broadcasts live to connected clients,
      //    while Last-Event-ID replay crossing it safely falls back to compact fullReset
      const liveClient = await connectSseClient(srv.port);
      clients.push(liveClient);
      await liveClient.waitForEventCount(1);
      const revBeforeUrge = liveClient.events[0].revision;

      const urgeRes = await httpRequest(srv.port, '/api/v1/orders/batch-urge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeFilter: 'all' }),
      });
      assert.equal(urgeRes.statusCode, 200);
      const urgeBody = JSON.parse(urgeRes.body.toString('utf-8')) as {
        urgedCount: number;
        revision: number;
      };
      assert.equal(urgeBody.urgedCount, 150);

      await liveClient.waitForRevision(urgeBody.revision);
      const liveFrame = liveClient.events[liveClient.events.length - 1];
      assert.equal(liveFrame.patch?.ordersUpsert?.length, 150);

      const reconnectClient = await connectSseClient(srv.port, '/api/v1/events', {
        'Last-Event-ID': String(revBeforeUrge),
      });
      clients.push(reconnectClient);
      await reconnectClient.waitForEventCount(1);
      assert.equal(reconnectClient.events[0].revision, urgeBody.revision);
      assert.equal(reconnectClient.events[0].patch?.fullReset, true);
    } finally {
      for (const c of clients) c.close();
      if (srv) await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
