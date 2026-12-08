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
    `import { getDb, persistDb } from ${JSON.stringify(storage)};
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
  const result = runStore(dir, 'assert.throws(() => getDb());');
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
