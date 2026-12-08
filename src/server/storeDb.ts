import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInitialSnapshot } from '../data/seedData.ts';
import type { AdminSnapshot } from '../types/admin.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'heshiliu-db.json');

let memoryDb: AdminSnapshot | null = null;

function ensureLoaded(): AdminSnapshot {
  if (memoryDb) return memoryDb;
  let raw: string;
  try {
    raw = fs.readFileSync(DB_FILE, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const fresh = createInitialSnapshot();
    persistDb(fresh);
    return fresh;
  }

  // Preserve the original file on parse and migration errors.
  const parsed: AdminSnapshot = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.stores) || !Array.isArray(parsed.dishes)) {
    throw new Error('无法读取门店数据文件，请检查或恢复备份');
  }
  if (parsed.orders?.some((o) => (o.status as string) === '已出菜')) {
    parsed.orders = parsed.orders.map((o) =>
      (o.status as string) === '已出菜' ? { ...o, status: '待取餐' } : o,
    );
    persistDb(parsed);
  }
  memoryDb = parsed;
  return parsed;
}

export function persistDb(next: AdminSnapshot): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = DB_FILE + '.' + randomUUID() + '.tmp';
  const descriptor = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(descriptor, JSON.stringify(next), 'utf8');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    fs.renameSync(temp, DB_FILE);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  memoryDb = next;
}

export function getDb(): AdminSnapshot {
  return ensureLoaded();
}

export function resetDb(): AdminSnapshot {
  const fresh = createInitialSnapshot();
  persistDb(fresh);
  return fresh;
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

export function buildYanhuExportPayload(db: AdminSnapshot) {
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
      dishCount: db.dishes.filter((d) => d.storeId === s.id).length,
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
