import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function runStore(cwd: string, source: string) {
  const storage = new URL('./storeDb.ts', import.meta.url).href;
  return spawnSync(process.execPath, [
    '--import', import.meta.resolve('tsx'), '--input-type=module', '-e',
    `import { getDb, persistDb, resetDb, getSerializedBootstrap, subscribeDbChanges, flushDbSync, identifyOrderRequest, getOrderReceipt, ORDER_RETRY_WINDOW_MS } from ${JSON.stringify(storage)};
     import fs from 'node:fs'; import assert from 'node:assert/strict';
     ${source}`,
  ], { cwd, encoding: 'utf8' });
}

test('damaged snapshot is preserved during a failed read', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-damaged-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.data'));
  const file = path.join(dir, '.data', 'heshiliu-db.json');
  fs.writeFileSync(file, '{"orders":');
  const result = runStore(dir, 'assert.throws(() => getDb()); assert.throws(() => resetDb());');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"orders":');
});

test('failed replacement keeps last successful snapshot; retry survives restart', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-retry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = runStore(dir, `
    const first = getDb();
    const updated = { ...first, orders: [] };
    const file = '.data/heshiliu-db.json';
    fs.renameSync(file, file + '.saved');
    fs.mkdirSync(file);
    assert.throws(() => persistDb(updated));
    assert.strictEqual(getDb(), first);
    fs.rmdirSync(file);
    fs.renameSync(file + '.saved', file);
    assert.deepEqual(fs.readdirSync('.data'), ['heshiliu-db.json']);
    persistDb(updated);
  `);
  assert.equal(result.status, 0, result.stderr);
  const restarted = runStore(dir, 'assert.deepEqual(getDb().orders, []);');
  assert.equal(restarted.status, 0, restarted.stderr);
});

test('partial WAL failure preserves revision, cached response and subscribers, and a retry survives restart', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-wal-retry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = runStore(dir, `
    const before = getDb();
    const cached = getSerializedBootstrap(false);
    const themeSpec = { ...before.themeSpec, brandName: 'WAL retry' };
    let events = 0;
    subscribeDbChanges(() => events++);
    const write = fs.writeSync;
    fs.writeSync = (fd, buffer, offset, length, position) => { write(fd, buffer, offset, 3, position); throw new Error('short write'); };
    assert.throws(() => persistDb({ ...before, themeSpec }, { themeSpec }), /short write/);
    fs.writeSync = write;
    assert.strictEqual(getDb(), before);
    assert.strictEqual(getSerializedBootstrap(false).body, cached.body);
    assert.equal(events, 0);
    assert.equal(fs.statSync('.data/heshiliu-wal.ndjson').size, 0);
    persistDb({ ...before, themeSpec }, { themeSpec });
    assert.equal(events, 1);
    assert.equal(getDb().revision, before.revision + 1);
  `);
  assert.equal(result.status, 0, result.stderr);
  const wal = path.join(dir, '.data', 'heshiliu-wal.ndjson');
  const committed = fs.readFileSync(wal);
  fs.appendFileSync(wal, '{"torn":');
  const replay = runStore(dir, `
    const db = getDb();
    assert.equal(db.themeSpec.brandName, 'WAL retry');
    const themeSpec = { ...db.themeSpec, brandName: 'After torn tail' };
    persistDb({ ...db, themeSpec }, { themeSpec });
  `);
  assert.equal(replay.status, 0, replay.stderr);
  assert.deepEqual(fs.readFileSync(wal).subarray(0, committed.length), committed);
  const restarted = runStore(dir, `
    assert.equal(getDb().themeSpec.brandName, 'After torn tail');
    assert.equal(getDb().revision, 3);
    flushDbSync();
    assert.equal(fs.existsSync('.data/heshiliu-wal.ndjson'), false);
  `);
  assert.equal(restarted.status, 0, restarted.stderr);
  const compacted = runStore(dir, "assert.equal(getDb().themeSpec.brandName, 'After torn tail');");
  assert.equal(compacted.status, 0, compacted.stderr);
});

test('startup preserves orphaned and malformed committed WAL records', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-wal-corrupt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = path.join(dir, '.data');
  fs.mkdirSync(data);
  const wal = path.join(data, 'heshiliu-wal.ndjson');
  fs.writeFileSync(wal, 'broken\n');
  const orphan = runStore(dir, 'assert.throws(() => resetDb(), /without a base snapshot/);');
  assert.equal(orphan.status, 0, orphan.stderr);
  assert.deepEqual(fs.readdirSync(data), ['heshiliu-wal.ndjson']);
  fs.unlinkSync(wal);
  const fresh = runStore(dir, 'getDb();');
  assert.equal(fresh.status, 0, fresh.stderr);
  const snapshot = path.join(data, 'heshiliu-db.json');
  const original = fs.readFileSync(snapshot);
  fs.writeFileSync(wal, 'broken\n');
  const corrupt = runStore(dir, 'assert.throws(() => getDb());');
  assert.equal(corrupt.status, 0, corrupt.stderr);
  assert.deepEqual(fs.readFileSync(snapshot), original);
  assert.equal(fs.readFileSync(wal, 'utf8'), 'broken\n');
});

test('a receipt and its order commit together and survive WAL replay, retention and checkpoint until expiry', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-order-receipt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prepare = `
    const identity = identifyOrderRequest('retry-key', { qty: 1, table: 'R-31' });
    assert.deepEqual(identity, identifyOrderRequest('retry-key', { table: 'R-31', qty: 1 }));
    assert.notEqual(identity.bodyHash, identifyOrderRequest('retry-key', { qty: 2, table: 'R-31' }).bodyHash);
    const base = getDb();
    const order = { ...base.orders[0], id: 'R-31' };
    const response = { order, totalCents: 100, revision: base.revision + 1 };
    const receipt = { ...identity, expiresAt: Date.now() + ORDER_RETRY_WINDOW_MS, response };
    const add = () => persistDb({ ...base, orders: [order, ...base.orders] }, { orderUpsert: order }, receipt);
    fs.mkdirSync('.data/heshiliu-wal.ndjson');
    assert.throws(add);
    assert.equal(getOrderReceipt(identity.keyHash), undefined);
    assert.equal(getDb().revision, base.revision);
    fs.rmdirSync('.data/heshiliu-wal.ndjson');
    add();
  `;
  const first = runStore(dir, prepare);
  assert.equal(first.status, 0, first.stderr);
  const check = `
    const { keyHash } = identifyOrderRequest('retry-key', {});
    const receipt = getOrderReceipt(keyHash);
    assert.equal(receipt.response.order.id, 'R-31');
    assert.equal(getDb().orderReceipts, undefined);
    const bytes = getSerializedBootstrap(false).body.toString();
    assert.ok(!bytes.includes(keyHash) && !bytes.includes('orderReceipts'));
  `;
  const replay = runStore(dir, check + `
    assert.equal(getDb().orders[0].id, 'R-31');
    persistDb({ ...getDb(), orders: [] });
  `);
  assert.equal(replay.status, 0, replay.stderr);
  const compacted = runStore(dir, check + `
    assert.deepEqual(getDb().orders, []);
    Date.now = () => receipt.expiresAt;
    assert.equal(getOrderReceipt(keyHash), undefined);
  `);
  assert.equal(compacted.status, 0, compacted.stderr);
});
