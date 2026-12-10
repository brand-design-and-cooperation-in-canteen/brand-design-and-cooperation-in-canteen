import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createInitialSnapshot } from '../data/seedData.ts';

test('customer HTTP orders use catalog prices, track the kitchen order, and keep a private claim after restart', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hsl-customer-http-'));
  const dataDir = path.join(dir, '.data');
  await mkdir(dataDir);
  const seed = createInitialSnapshot();
  const [store, otherStore] = seed.stores;
  const fixture = seed.orders[0];
  seed.orders = Array.from({ length: 2000 }, (_, i) => ({
    ...fixture, id: 'historic-' + i, storeId: store.id, status: '已完成', total: 5,
  }));
  store.dineInOpen = true;
  store.pickupOpen = false;
  const dish = seed.dishes.find(d => d.storeId === store.id)!;
  dish.available = true;
  dish.price = 12.34;
  const unavailable = seed.dishes.find(d => d.storeId === store.id && d.id !== dish.id)!;
  unavailable.available = false;
  const elsewhere = seed.dishes.find(d => d.storeId === otherStore.id)!;
  // Previous releases stored live customer claims directly in the checkpoint.
  const legacyKey = randomUUID();
  const legacyClaim = { keyHash: createHash('sha256').update(legacyKey).digest('hex'),
    bodyHash: 'legacy-body', orderId: seed.orders.at(-1)!.id };
  await writeFile(path.join(dataDir, 'heshiliu-db.json'), JSON.stringify({ ...seed, customerClaims: [legacyClaim] }));
  const wal = path.join(dataDir, 'heshiliu-wal.ndjson');
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address() as net.AddressInfo;
  await new Promise<void>(resolve => listener.close(() => resolve()));
  const url = 'http://127.0.0.1:' + port;
  const loader = import.meta.resolve('tsx');
  let server: ReturnType<typeof spawn> | undefined;
  const stop = async () => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, 'exit');
    server.kill('SIGKILL');
    await exited;
  };
  t.after(async () => { await stop(); await rm(dir, { recursive: true, force: true }); });
  const start = async () => {
    server = spawn(process.execPath, ['--import', loader, fileURLToPath(new URL('../../server.ts', import.meta.url))], {
      cwd: dir, env: { ...process.env, PORT: String(port), NODE_ENV: 'production' }, stdio: 'ignore',
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      const health = await fetch(url + '/api/v1/health').catch(() => null);
      if (health?.ok) return;
      assert.equal(server.exitCode, null, 'server exited during startup');
      await delay(50);
    }
    assert.fail('server readiness timeout');
  };
  await start();

  const read = (id: string, token?: string) => fetch(url + '/api/customer/orders/' + id, {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
  assert.equal((await read(legacyClaim.orderId, legacyKey)).status, 200);
  const menu = await fetch(url + '/api/customer/menu?storeId=' + store.id).then(r => r.json());
  assert.ok(menu.dishes.length > 0 && menu.dishes.every((d: { storeId: string }) => d.storeId === store.id));
  assert.equal((await fetch(url + '/api/customer/menu?storeId=unknown')).status, 400);
  const key = randomUUID();
  const line = { dishId: dish.id, spec: '标准份', qty: 3, expectedUnitPrice: 12.34 };
  const body = {
    storeId: store.id, diningType: '堂食', guestName: '测试顾客', tableOrCode: 'C4',
    items: [line], savedAmount: 1000, earnedPoints: 1000, paidByBalance: true,
  };
  const post = (data: unknown, token: string = key) => fetch(url + '/api/customer/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': token }, body: JSON.stringify(data),
  });
  assert.equal((await post({ ...body, diningType: '自提' })).status, 409);
  for (const invalid of [{ ...line, expectedUnitPrice: 12 }, { ...line, dishId: unavailable.id }, { ...line, dishId: elsewhere.id }]) {
    assert.equal((await post({ ...body, items: [invalid] })).status, 409);
  }
  assert.equal((await post({ ...body, items: [{ ...line, qty: 1.5 }] })).status, 400);
  const dbFile = path.join(dataDir, 'heshiliu-db.json');
  await mkdir(wal);
  assert.equal((await post(body)).status, 500);
  await rm(wal, { recursive: true });
  const responses = await Promise.all(Array.from({ length: 4 }, () => post(body)));
  assert.ok(responses.every(r => r.status === 201));
  assert.equal(responses.filter(r => r.headers.has('x-idempotent-replay')).length, 3);
  const response = await responses[0].json();
  assert.deepEqual(Object.keys(response), ['order']);
  const { order } = response;
  assert.equal(order.total, 37.02);
  assert.equal(order.paidByBalance, false);
  assert.equal(order.savedAmount, 0);
  assert.equal(order.earnedPoints, 0);
  assert.equal(order.items[0].name, dish.name);
  assert.equal((await read(legacyClaim.orderId, legacyKey)).status, 404);
  assert.equal((await read(order.id)).status, 401);
  assert.equal((await read(order.id, randomUUID())).status, 404);
  assert.equal((await read(seed.orders[0].id, key)).status, 404);
  assert.equal((await post({ ...body, guestName: '另一个人' })).status, 409);
  const kitchen = await fetch(url + '/api/v1/orders').then(r => r.json());
  assert.deepEqual(kitchen.orders.filter((o: { id: string }) => o.id === order.id), [order]);
  const advanced = await fetch(url + '/api/v1/orders/' + order.id + '/status', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: '炒制中' }),
  });
  assert.equal(advanced.status, 200);
  assert.equal((await (await read(order.id, key)).json()).order.status, '炒制中');
  // The staff endpoint can independently use the same UUID without revealing or replacing the customer claim.
  const staffPost = () => fetch(url + '/api/v1/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ storeId: store.id, tableOrCode: 'staff', guestName: 'staff',
      items: [{ name: dish.name, qty: 1, price: dish.price }] }),
  });
  const staff = await staffPost();
  assert.equal(staff.status, 201);
  const staffOrder = (await staff.json()).order;
  assert.notEqual(staffOrder.id, order.id);
  assert.equal((await read(staffOrder.id, key)).status, 404);
  const keyHash = createHash('sha256').update(key).digest('hex');
  const verifyState = async () => {
    const retried = await post(body);
    assert.equal(retried.headers.get('x-idempotent-replay'), 'true');
    assert.equal((await retried.json()).order.id, order.id);
    const staffRetry = await staffPost();
    assert.equal(staffRetry.headers.get('x-idempotent-replay'), 'true');
    assert.equal((await staffRetry.json()).order.id, staffOrder.id);
    assert.equal((await (await read(order.id, key)).json()).order.status, '炒制中');
    const publicSnapshot = await fetch(url + '/api/v1/bootstrap').then(r => r.text());
    for (const privateField of ['customerClaims', 'orderReceipts', keyHash, key]) {
      assert.ok(!publicSnapshot.includes(privateField));
    }
    const snapshot = JSON.parse(publicSnapshot);
    assert.equal(snapshot.orders.length, 2000);
    const slots = Object.values(snapshot.archivedReceipts).flatMap(day =>
      Object.values(day as Record<string, Array<{ orders: number; cents: number }>>).flat());
    assert.equal(slots.reduce((sum, slot) => sum + slot.orders, 0), 2);
    assert.equal(slots.reduce((sum, slot) => sum + slot.cents, 0), 1000);
  };

  const journal = await readFile(wal, 'utf8');
  assert.ok(!journal.includes(key));
  const record = journal.trim().split('\n').map(line => JSON.parse(line)).find(entry => entry.claim);
  assert.equal(record.claim.keyHash, keyHash);
  assert.equal(record.patch.orderUpsert.id, order.id);
  assert.equal(record.patch.evictedOrderIds.length, 1);
  assert.ok(!record.patch.claim && !record.patch.keyHash);
  assert.ok(!(await readFile(dbFile, 'utf8')).includes(order.id), 'first placement should only append to the WAL');
  await verifyState();
  await stop();
  await start();
  await verifyState();
  await stop();
  const storage = new URL('./storeDb.ts', import.meta.url).href;
  const checkpoint = spawnSync(process.execPath, ['--import', loader, '--input-type=module', '-e',
    `import { getDb, flushDbSync } from ${JSON.stringify(storage)}; getDb(); flushDbSync();`], { cwd: dir, encoding: 'utf8' });
  assert.equal(checkpoint.status, 0, checkpoint.stderr);
  const stored = await readFile(dbFile, 'utf8');
  assert.ok(!stored.includes(key));
  assert.ok(stored.includes(keyHash));
  assert.ok(!stored.includes(legacyClaim.keyHash));
  await start();
  await verifyState();
});
