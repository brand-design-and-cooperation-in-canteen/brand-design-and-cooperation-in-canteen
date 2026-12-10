import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInitialSnapshot } from '../data/seedData.ts';

test('restarted order readers reject the previous process validator', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hsl-order-etags-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = path.join(dir, '.data');
  mkdirSync(data);
  const snapshot = createInitialSnapshot();
  const file = path.join(data, 'heshiliu-db.json');
  writeFileSync(file, JSON.stringify(snapshot));

  // A fresh process loads each snapshot with its per-domain revision starting at one.
  const storeModule = new URL('./storeDb.ts', import.meta.url).href;
  function readOrders() {
    const script = `
      import { getSerializedReadEndpointAsync } from ${JSON.stringify(storeModule)};
      const identity = await getSerializedReadEndpointAsync('orders', 'identity');
      const compressed = await getSerializedReadEndpointAsync('orders', 'gzip');
      console.log(JSON.stringify({
        tag: identity.etag, gzipTag: compressed.etag,
        count: JSON.parse(identity.body.toString()).orders.length,
      }));
    `;
    return JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script],
      { cwd: dir, encoding: 'utf8' })) as { tag: string; gzipTag: string; count: number };
  }

  const before = readOrders();
  writeFileSync(file, JSON.stringify({ ...snapshot, orders: [] }));
  const after = readOrders();
  assert.ok(before.count > 0);
  assert.equal(after.count, 0);
  assert.equal(before.tag, before.gzipTag);
  assert.equal(after.tag, after.gzipTag);
  assert.notEqual(after.tag, before.tag);
});
