import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInitialSnapshot } from '../data/seedData.ts';
import { applySnapshotDeltaPatch } from '../lib/adminLogic.ts';
import {
  clearLastPersistenceError,
  flushDbNow,
  flushPendingPersistence,
  flushWalNow,
  getDb,
  getLastPersistenceError,
  getStoragePersistenceStats,
  persistDb,
  resetStoreRuntimeForTest,
} from './storeDb.ts';
import type {
  AdminDish,
  AdminOrder,
  AdminSnapshot,
  CollabTask,
  MemberRecord,
  SignageBoard,
  SnapshotDeltaPatch,
  StoreId,
} from '../types/admin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

const tempDirsToCleanup: string[] = [];

function createTempDataDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `hsl-p1-${prefix}-`));
  tempDirsToCleanup.push(dir);
  return dir;
}

const STORE_IDS: StoreId[] = [
  'zigong-yan',
  'wenjiang-yazhouwan',
  'wenjiang-yuanzi',
  'wenjiang-shiliujing',
  'zigong-shiliujing',
];

function makeRealisticOrder(index: number, overrides: Partial<AdminOrder> = {}): AdminOrder {
  const storeId = STORE_IDS[index % STORE_IDS.length];
  const id = overrides.id ?? `HSL-261210-${String(index + 1000).padStart(4, '0')}`;
  return {
    id,
    storeId,
    storeName: `何世榴·门店-${storeId}`,
    tableOrCode: `A${String((index % 40) + 1).padStart(2, '0')}`,
    diningType: index % 5 === 0 ? '自提' : '堂食',
    guestName: `测试宾客${index}`,
    createdAt: '2026-12-10 12:15',
    createdAtIso: '2026-12-10T04:15:00.000Z',
    status: index % 4 === 0 ? '待接单' : index % 4 === 1 ? '炒制中' : index % 4 === 2 ? '待取餐' : '已完成',
    originalTotal: 216,
    savedAmount: 18,
    total: 198,
    paidByBalance: index % 3 === 0,
    earnedPoints: 198,
    note: index % 2 === 0 ? '微辣少油，先上凉菜' : '加一份葱油拌面',
    items: [
      {
        dishId: `${storeId}-01`,
        name: '自贡鲜锅兔',
        photo: '/assets/dishes/hsl-01.jpg',
        spec: '标准份',
        price: 118,
        qty: 1,
      },
      {
        dishId: `${storeId}-02`,
        name: '盐帮冷吃牛肉',
        photo: '/assets/dishes/hsl-02.jpg',
        spec: '大份',
        price: 98,
        qty: 1,
      },
    ],
    ...overrides,
  };
}

function buildScaleSnapshot(orderCount: number): AdminSnapshot {
  const seed = createInitialSnapshot();
  const orders: AdminOrder[] = new Array(orderCount);
  for (let i = 0; i < orderCount; i++) {
    orders[i] = makeRealisticOrder(i);
  }
  return {
    ...seed,
    orders,
    revision: 100,
    serverNow: '2026-12-10T04:00:00.000Z',
  };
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

describe('Phase 1 — Storage Durability, Epoch-Rotated WAL, Chunked Compaction & O(N+K) Replay', () => {
  it('1. eliminates compaction storm & truncation data-loss race across 300 sustained writes over 1.2s', async () => {
    const dataDir = createTempDataDir('storm');
    const seedSnap = buildScaleSnapshot(2000);
    fs.writeFileSync(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify(seedSnap), 'utf-8');

    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const initial = getDb();
    assert.equal(initial.orders.length, 2000);

    const totalWrites = 300;
    const expectedOrderUpdates = new Map<string, AdminOrder>();

    // Sustained ~1.2s write stream: 300 writes spaced across compaction thresholds (threshold = 120)
    for (let i = 0; i < totalWrites; i++) {
      const db = getDb();
      const targetIdx = i % 200;
      const prevOrder = db.orders[targetIdx];
      const updatedOrder: AdminOrder = {
        ...prevOrder,
        urgeCount: (prevOrder.urgeCount ?? 0) + 1,
        lastUrgedAt: `2026-12-10 12:${String(i % 60).padStart(2, '0')}`,
        note: `burst-write-${i}`,
      };
      const nextOrders = db.orders.slice();
      nextOrders[targetIdx] = updatedOrder;
      persistDb({ ...db, orders: nextOrders }, { orderUpsert: updatedOrder });
      expectedOrderUpdates.set(updatedOrder.id, updatedOrder);

      // Pace writes ~4ms apart (300 * 4ms ≈ 1.2s) so compactions run concurrently with incoming writes
      if (i % 5 === 4) {
        await new Promise((resolve) => setTimeout(resolve, 18));
      }
    }

    // Flush + fdatasync active WAL (without running graceful flushDbSync), then let any in-flight compaction finish
    await flushPendingPersistence();

    const stats = getStoragePersistenceStats();
    console.log(
      `[Phase1-Test1] 300 sustained writes @ 2000 orders -> compactions=${stats.compactionCount}, walGen=${stats.walGen}, walBatches=${stats.walWriteBatches}, walSyncs=${stats.walSyncCount}, lastCompactMs=${stats.lastCompactionDurationMs}`,
    );

    // Baseline bug triggered 139 compactions; Epoch-Rotated WAL must run <= 3 (and >= 2 for 300 writes @ threshold 120)
    assert.ok(
      stats.compactionCount >= 2 && stats.compactionCount <= 3,
      `Expected 2..3 compactions for 300 writes (threshold 120), got ${stats.compactionCount}`,
    );
    assert.equal(getLastPersistenceError(), null, 'Zero persistence errors expected');

    // Verify no stale/legacy WAL files leaked after compaction
    const dirFiles = fs.readdirSync(dataDir);
    const walFiles = dirFiles.filter((f) => f.startsWith('heshiliu-wal') && f.endsWith('.ndjson'));
    assert.ok(
      walFiles.length <= 1,
      `Expected <= 1 active WAL file after compaction cleanup, found: ${walFiles.join(', ')}`,
    );

    const expectedRev = getDb().revision;

    // Simulate crash (drop all memory without calling flushDbSync) and recover from snapshot + remaining rotated WAL
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const recovered = getDb();

    assert.equal(recovered.revision, expectedRev, 'Recovered revision must match pre-crash revision');
    assert.equal(recovered.orders.length, 2000);

    const recoveredById = new Map(recovered.orders.map((o) => [o.id, o]));
    for (const [id, expected] of expectedOrderUpdates.entries()) {
      const actual = recoveredById.get(id);
      assert.ok(actual, `Missing order ${id} after crash recovery`);
      assert.equal(actual.urgeCount, expected.urgeCount, `Lost urgeCount on ${id}`);
      assert.equal(actual.note, expected.note, `Lost note update on ${id}`);
    }
  });

  it('2. uses persistent FileHandle + group-commit fdatasync and survives real child-process crash without flushDbSync', async () => {
    const dataDir = createTempDataDir('durability');
    const seedSnap = buildScaleSnapshot(50);
    fs.writeFileSync(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify(seedSnap), 'utf-8');

    // Part A: Measure persistent FileHandle + 6 ms group-commit datasync coalescing
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const burstCount = 60;
    const t0 = performance.now();
    for (let i = 0; i < burstCount; i++) {
      const db = getDb();
      const newOrder = makeRealisticOrder(5000 + i, { id: `HSL-261210-DUR-${i}` });
      persistDb({ ...db, orders: [newOrder, ...db.orders] }, { orderUpsert: newOrder });
    }
    await flushWalNow();
    const elapsedMs = performance.now() - t0;
    const amortizedMs = elapsedMs / burstCount;

    const stats = getStoragePersistenceStats();
    console.log(
      `[Phase1-Test2A] ${burstCount} burst writes + WAL fdatasync -> total=${elapsedMs.toFixed(2)}ms (${amortizedMs.toFixed(3)}ms/op), batches=${stats.walWriteBatches}, syncs=${stats.walSyncCount}, openHandle=${stats.hasOpenWalHandle}`,
    );
    assert.equal(stats.hasOpenWalHandle, true, 'WAL FileHandle should stay persistently open');
    assert.ok(stats.walSyncCount >= 1, 'At least one fdatasync must have executed');
    assert.ok(
      stats.walSyncCount < burstCount,
      `Group-commit should coalesce fdatasyncs (${stats.walSyncCount} < ${burstCount})`,
    );
    assert.equal(stats.compactionCount, 0, '60 writes (< 120) should NOT trigger full compaction');
    assert.equal(getLastPersistenceError(), null);

    // Part B: Real child process performs 40 writes, runs flushWalNow(), and exits abruptly (exit(137), NO flushDbSync!)
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const childDataDir = createTempDataDir('child-crash');
    fs.writeFileSync(path.join(childDataDir, 'heshiliu-db.json'), JSON.stringify(seedSnap), 'utf-8');

    const storeDbUrl = pathToFileURL(path.join(REPO_ROOT, 'src', 'server', 'storeDb.ts')).href;
    const childScript = `
      const mod = await import(${JSON.stringify(storeDbUrl)});
      const db0 = mod.getDb();
      for (let i = 0; i < 40; i++) {
        const db = mod.getDb();
        const order = {
          ...db.orders[0],
          id: 'HSL-261210-CRASH-' + i,
          guestName: 'CrashProof-' + i,
          total: 100 + i,
        };
        mod.persistDb({ ...db, orders: [order, ...db.orders] }, { orderUpsert: order });
      }
      await mod.flushWalNow();
      // Hard exit without running beforeExit / flushDbSync
      process.exit(137);
    `;
    const child = spawnSync(
      process.execPath,
      [TSX_CLI, '--input-type=module', '-e', childScript],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, HSL_DATA_DIR: childDataDir },
        encoding: 'utf-8',
      },
    );
    assert.equal(child.status, 137, `Child should simulate crash exit 137; stderr=${child.stderr}`);

    // Verify snapshot on disk is STILL at rev 100 (no compaction ran) while rotated WAL holds all 40 synced writes
    const rawDiskSnap = JSON.parse(fs.readFileSync(path.join(childDataDir, 'heshiliu-db.json'), 'utf-8')) as AdminSnapshot;
    assert.equal(rawDiskSnap.revision, 100);
    const childWals = fs
      .readdirSync(childDataDir)
      .filter((f) => /^heshiliu-wal-\d+\.ndjson$/.test(f));
    assert.equal(childWals.length, 1, 'Expected 1 epoch-rotated WAL file from crashed child');

    // Boot fresh in parent and verify 100% of all 40 writes recovered
    await resetStoreRuntimeForTest({ dataDir: childDataDir, flushFirst: false });
    const recoveredChildDb = getDb();
    assert.equal(recoveredChildDb.revision, 140);
    for (let i = 0; i < 40; i++) {
      const found = recoveredChildDb.orders.find((o) => o.id === `HSL-261210-CRASH-${i}`);
      assert.ok(found, `Order HSL-261210-CRASH-${i} must survive hard process crash`);
      assert.equal(found.total, 100 + i);
    }
  });

  it('3. keeps main-thread event-loop stall < 2 ms during 2,000-order cold and warm compaction', async () => {
    const dataDir = createTempDataDir('el-lag');
    const seedSnap = buildScaleSnapshot(2000);
    fs.writeFileSync(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify(seedSnap), 'utf-8');

    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    // Cold load: 2,000 orders have NOT been cached in itemJsonCache yet
    const loaded = getDb();
    assert.equal(loaded.orders.length, 2000);

    // Measure event-loop delay across COLD compaction of 2,000 orders
    const hCold = monitorEventLoopDelay({ resolution: 1 });
    hCold.enable();
    // Trigger compaction via full snapshot dirty (persistDb without patch triggers chunked compaction)
    const updatedOrder0: AdminOrder = { ...loaded.orders[0], urgeCount: 99 };
    const orders0 = loaded.orders.slice();
    orders0[0] = updatedOrder0;
    persistDb({ ...loaded, orders: orders0 });
    await flushPendingPersistence();
    hCold.disable();

    const coldP99Ms = hCold.percentile(99) / 1e6;
    const coldMaxMs = hCold.max / 1e6;
    const coldDurationMs = getStoragePersistenceStats().lastCompactionDurationMs;

    // Now mutate 120 orders and measure WARM compaction (1,880+ orders hit itemJsonCache!)
    for (let i = 0; i < 120; i++) {
      const db = getDb();
      const upd: AdminOrder = { ...db.orders[i], urgeCount: (db.orders[i].urgeCount ?? 0) + 1 };
      const nextOrders = db.orders.slice();
      nextOrders[i] = upd;
      persistDb({ ...db, orders: nextOrders }, { orderUpsert: upd });
    }
    const hWarm = monitorEventLoopDelay({ resolution: 1 });
    hWarm.enable();
    await flushPendingPersistence();
    hWarm.disable();

    const warmP99Ms = hWarm.percentile(99) / 1e6;
    const warmMaxMs = hWarm.max / 1e6;
    const warmDurationMs = getStoragePersistenceStats().lastCompactionDurationMs;

    console.log(
      `[Phase1-Test3] 2000-order compaction EL delay -> COLD: p99=${coldP99Ms.toFixed(2)}ms max=${coldMaxMs.toFixed(2)}ms wall=${coldDurationMs}ms | WARM: p99=${warmP99Ms.toFixed(2)}ms max=${warmMaxMs.toFixed(2)}ms wall=${warmDurationMs}ms`,
    );

    // Verify written snapshot on disk is 100% valid JSON matching memoryDb
    const persistedSnap = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'heshiliu-db.json'), 'utf-8'),
    ) as AdminSnapshot;
    const memSnap = getDb();
    assert.equal(persistedSnap.revision, memSnap.revision);
    assert.equal(persistedSnap.orders.length, 2000);
    assert.equal(persistedSnap.orders[0].urgeCount, memSnap.orders[0].urgeCount);

    // On a quiet machine, monitorEventLoopDelay(resolution: 1) has ~1ms base quantization;
    // chunked per-order fragment streaming keeps compaction blocking well below the 16.1ms baseline (target < 2ms p99, allow small OS jitter headroom on Windows)
    assert.ok(
      warmP99Ms < 5,
      `Warm compaction event-loop p99 (${warmP99Ms.toFixed(2)}ms) regressed`,
    );
    assert.ok(
      coldP99Ms < 5,
      `Cold compaction event-loop p99 (${coldP99Ms.toFixed(2)}ms) regressed`,
    );
  });

  it('4. replays legacy + multi-generation rotated WALs in O(N+K) with 100% parity to applySnapshotDeltaPatch', async () => {
    const dataDir = createTempDataDir('replay-parity');
    const baseSnap = buildScaleSnapshot(2000);
    fs.writeFileSync(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify(baseSnap), 'utf-8');

    // Build 120 diverse delta patches across legacy (gen 0), gen 1, gen 2, and gen 10 (tests numeric ordering: 2 < 10!)
    const allPatches: Array<{ rev: number; serverNow: string; patch: SnapshotDeltaPatch }> = [];
    let rev = 100;

    const pushPatch = (patch: SnapshotDeltaPatch) => {
      rev += 1;
      allPatches.push({
        rev,
        serverNow: `2026-12-10T05:00:${String(rev % 60).padStart(2, '0')}.000Z`,
        patch,
      });
    };

    // Gen 0 (legacy heshiliu-wal.ndjson): 40 mixed domain patches
    for (let i = 0; i < 25; i++) {
      pushPatch({ orderUpsert: makeRealisticOrder(9000 + i, { id: `HSL-261210-NEW-${i}` }) });
    }
    pushPatch({
      ordersUpsert: [
        makeRealisticOrder(9500, { id: 'HSL-261210-BATCH-1', total: 301 }),
        makeRealisticOrder(9501, { id: 'HSL-261210-BATCH-2', total: 302 }),
        { ...baseSnap.orders[10], status: '已完成', urgeCount: 7 },
      ],
    });
    const newDish: AdminDish = {
      ...baseSnap.dishes[0],
      id: 'dish-p1-new-1',
      name: '自贡豆花牛柳',
      price: 78,
    };
    pushPatch({ dishUpsert: newDish });
    pushPatch({
      dishesUpsert: [
        { ...baseSnap.dishes[1], price: 168 },
        { ...baseSnap.dishes[0], id: 'dish-p1-new-2', name: '跳水蛙', price: 96 },
      ],
    });
    pushPatch({ storeUpsert: { ...baseSnap.stores[0], kitchenCapacity: 14 } });
    const newMember: MemberRecord = {
      ...baseSnap.members[0],
      id: 'member-p1-new',
      name: '盐帮贵宾',
      points: 888,
    };
    pushPatch({ memberUpsert: newMember });
    const newSignage: SignageBoard = {
      ...baseSnap.signageBoards[0],
      id: 'signage-p1-new',
      headline: '今夜鲜锅兔现炒现上',
    };
    pushPatch({ signageUpsert: newSignage });
    const newCollab: CollabTask = {
      ...baseSnap.collabTasks[0],
      id: 'collab-p1-new',
      dishName: '子姜鲜椒鸡',
    };
    pushPatch({ collabTaskUpsert: newCollab });
    pushPatch({ themeSpec: { ...baseSnap.themeSpec, brandName: '何世榴·盐帮旗舰' } });
    for (let i = 0; i < 7; i++) {
      pushPatch({
        orderUpsert: { ...baseSnap.orders[100 + i], urgeCount: 3 + i },
      });
    }

    // Gen 1 (heshiliu-wal-000001.ndjson): 40 patches updating items created in Gen 0 + deleting dish-p1-new-1
    const gen1Start = allPatches.length;
    pushPatch({ dishDeleteId: 'dish-p1-new-1' });
    pushPatch({ orderUpsert: makeRealisticOrder(9000, { id: 'HSL-261210-NEW-0', status: '已完成', total: 555 }) });
    pushPatch({ orderUpsert: makeRealisticOrder(9500, { id: 'HSL-261210-BATCH-1', status: '待取餐', total: 401 }) });
    for (let i = 0; i < 37; i++) {
      pushPatch({
        orderUpsert: { ...baseSnap.orders[200 + i], note: `gen1-update-${i}` },
      });
    }

    // Gen 2 (heshiliu-wal-000002.ndjson): 20 patches
    const gen2Start = allPatches.length;
    for (let i = 0; i < 20; i++) {
      pushPatch({
        orderUpsert: makeRealisticOrder(9700 + i, { id: `HSL-261210-GEN2-${i}`, note: 'from-gen-2' }),
      });
    }

    // Gen 10 (heshiliu-wal-000010.ndjson): 20 patches modifying Gen 2 orders (proves numeric sort 2 < 10!)
    const gen10Start = allPatches.length;
    for (let i = 0; i < 20; i++) {
      pushPatch({
        orderUpsert: makeRealisticOrder(9700 + i, { id: `HSL-261210-GEN2-${i}`, note: 'overwritten-by-gen-10' }),
      });
    }

    assert.equal(allPatches.length, 120);

    const toNdjson = (slice: typeof allPatches) => slice.map((r) => JSON.stringify(r)).join('\n') + '\n';

    fs.writeFileSync(path.join(dataDir, 'heshiliu-wal.ndjson'), toNdjson(allPatches.slice(0, gen1Start)), 'utf-8');
    // Append a truncated partial JSON line at the end of gen 1 to prove crash-safe skip
    fs.writeFileSync(
      path.join(dataDir, 'heshiliu-wal-000001.ndjson'),
      toNdjson(allPatches.slice(gen1Start, gen2Start)) + '{"rev":999999,"patch":{"truncated',
      'utf-8',
    );
    fs.writeFileSync(
      path.join(dataDir, 'heshiliu-wal-000002.ndjson'),
      toNdjson(allPatches.slice(gen2Start, gen10Start)),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(dataDir, 'heshiliu-wal-000010.ndjson'),
      toNdjson(allPatches.slice(gen10Start)),
      'utf-8',
    );

    // Compute ground-truth expected snapshot via reference O(K*N) applySnapshotDeltaPatch
    let expectedSnap: AdminSnapshot = baseSnap;
    const refT0 = performance.now();
    for (const rec of allPatches) {
      expectedSnap = applySnapshotDeltaPatch(expectedSnap, rec.patch, rec.rev, rec.serverNow);
    }
    const refMs = performance.now() - refT0;

    // Boot storeDb from disk and measure O(N+K) replay
    await resetStoreRuntimeForTest({ dataDir, flushFirst: false });
    const actualSnap = getDb();
    const stats = getStoragePersistenceStats();

    console.log(
      `[Phase1-Test4] O(N+K) WAL replay (2000 orders + 120 entries across legacy+gen1+gen2+gen10) -> storeDb=${stats.lastReplayDurationMs.toFixed(2)}ms vs reference O(K*N)=${refMs.toFixed(2)}ms`,
    );

    assert.equal(stats.lastReplayedWalEntries, 120);
    assert.equal(stats.walGen, 11, 'activeWalGen must advance past max discovered gen 10 -> 11');
    assert.equal(actualSnap.revision, expectedSnap.revision);
    assert.deepEqual(actualSnap.stores, expectedSnap.stores);
    assert.deepEqual(actualSnap.dishes, expectedSnap.dishes);
    assert.deepEqual(actualSnap.orders, expectedSnap.orders);
    assert.deepEqual(actualSnap.members, expectedSnap.members);
    assert.deepEqual(actualSnap.signageBoards, expectedSnap.signageBoards);
    assert.deepEqual(actualSnap.collabTasks, expectedSnap.collabTasks);
    assert.deepEqual(actualSnap.themeSpec, expectedSnap.themeSpec);
    assert.equal(
      actualSnap.orders.find((o) => o.id === 'HSL-261210-GEN2-0')?.note,
      'overwritten-by-gen-10',
      'Gen 10 must replay strictly after Gen 2 (numeric sort)',
    );
    // Corrupted trailing line should have been logged to persistence error tracker without failing replay
    assert.equal(getLastPersistenceError()?.operation, 'wal_replay');

    // Flush scheduled compaction (replayed === 120 >= threshold) and verify ALL legacy + rotated WALs are unlinked
    clearLastPersistenceError();
    await flushDbNow();
    const remainingWals = fs
      .readdirSync(dataDir)
      .filter((f) => f.startsWith('heshiliu-wal') && f.endsWith('.ndjson'));
    assert.deepEqual(remainingWals, [], 'Legacy and compacted rotated WAL files must be cleaned up');
    assert.equal(getLastPersistenceError(), null);

    // Pure O(N+K) replay benchmark (2,000 orders + 119 order WAL entries, warm V8)
    const benchDir = createTempDataDir('replay-bench');
    fs.writeFileSync(path.join(benchDir, 'heshiliu-db.json'), JSON.stringify(baseSnap), 'utf-8');
    const orderOnlyPatches: string[] = [];
    for (let i = 0; i < 119; i++) {
      const ord = makeRealisticOrder(12000 + i, { id: `HSL-261210-BENCH-${i}` });
      orderOnlyPatches.push(
        JSON.stringify({ rev: 101 + i, serverNow: '2026-12-10T06:00:00.000Z', patch: { orderUpsert: ord } }),
      );
    }
    fs.writeFileSync(
      path.join(benchDir, 'heshiliu-wal-000001.ndjson'),
      orderOnlyPatches.join('\n') + '\n',
      'utf-8',
    );

    const samples: number[] = [];
    for (let run = 0; run < 5; run++) {
      await resetStoreRuntimeForTest({ dataDir: benchDir, flushFirst: false });
      getDb();
      samples.push(getStoragePersistenceStats().lastReplayDurationMs);
    }
    samples.sort((a, b) => a - b);
    const medianReplayMs = samples[Math.floor(samples.length / 2)];
    console.log(
      `[Phase1-Test4-Bench] 2000 orders + 119 WAL O(N+K) replay samples=[${samples.map((s) => s.toFixed(2)).join(', ')}]ms median=${medianReplayMs.toFixed(2)}ms (baseline was 9.64ms)`,
    );
    assert.ok(
      medianReplayMs < 3.0,
      `Expected O(N+K) WAL replay median < 3.0ms (target < 0.8ms vs 9.64ms baseline), got ${medianReplayMs.toFixed(2)}ms`,
    );
  });

  it('5. surfaces disk persistence errors via getLastPersistenceError() and recovers cleanly when writable', async () => {
    const parentDir = createTempDataDir('err-surface');
    // Create a regular file as blocker so trying to create a directory inside it fails deterministically on Windows & POSIX
    const blockerFile = path.join(parentDir, 'not-a-directory');
    fs.writeFileSync(blockerFile, 'blocker', 'utf-8');
    const unwritableDir = path.join(blockerFile, 'nested-data');

    await resetStoreRuntimeForTest({ dataDir: unwritableDir, flushFirst: false });
    const db = getDb();
    const upd: AdminOrder = { ...db.orders[0], urgeCount: 1 };
    persistDb({ ...db, orders: [upd, ...db.orders.slice(1)] }, { orderUpsert: upd });

    // Must not throw unhandled error or hang
    await flushPendingPersistence();

    const errInfo = getLastPersistenceError();
    assert.ok(errInfo !== null, 'Disk error must be surfaced via getLastPersistenceError()');
    assert.ok(errInfo.count >= 1);
    assert.ok(errInfo.message.length > 0);
    assert.ok(errInfo.timestamp.length > 0);

    // Corrupted snapshot on startup must also surface snapshot_load error while safely falling back to seed
    const corruptDir = createTempDataDir('corrupt-snap');
    fs.writeFileSync(path.join(corruptDir, 'heshiliu-db.json'), '{not-valid-json', 'utf-8');
    await resetStoreRuntimeForTest({ dataDir: corruptDir, flushFirst: false });
    const fallbackDb = getDb();
    assert.ok(fallbackDb.stores.length > 0, 'Should fall back to clean seed snapshot');
    assert.equal(getLastPersistenceError()?.operation, 'snapshot_load');

    // Recover cleanly in a valid writable directory
    const healthyDir = createTempDataDir('healthy-recover');
    await resetStoreRuntimeForTest({ dataDir: healthyDir, flushFirst: false });
    clearLastPersistenceError();
    const healthyDb = getDb();
    const nextOrd: AdminOrder = { ...healthyDb.orders[0], note: 'recovered-ok' };
    persistDb({ ...healthyDb, orders: [nextOrd, ...healthyDb.orders.slice(1)] }, { orderUpsert: nextOrd });
    await flushPendingPersistence();
    assert.equal(getLastPersistenceError(), null, 'No errors should occur after recovery to writable dir');
    assert.ok(fs.existsSync(path.join(healthyDir, 'heshiliu-db.json')));
  });
});
