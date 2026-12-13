import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORES as ADMIN_STORES, ALL_DISHES as ADMIN_DISHES } from '../src/data/rawStoresAndDishes.ts';
import { OFFICIAL_STORE_PHONES, OFFICIAL_BRAND_SPEC } from '../src/data/officialBrandSpec.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const catalogPath = path.join(REPO_ROOT, 'packages', 'brand-catalog', 'catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

// 1. Store parity (5/5 stores + official reservation phones)
assert.equal(catalog.stores.length, ADMIN_STORES.length, `Store count mismatch: ${catalog.stores.length} vs ${ADMIN_STORES.length}`);
const adminStoreById = new Map(ADMIN_STORES.map((s) => [s.id, s]));
for (const store of catalog.stores) {
  const adminStore = adminStoreById.get(store.id);
  assert.ok(adminStore, `Unexpected store in brand-catalog: ${store.id}`);
  for (const field of ['name', 'shortName', 'brandLine', 'seal', 'tableLabel', 'city', 'welcome', 'tagline']) {
    assert.equal(store[field], adminStore[field], `Store ${store.id}.${field} mismatch`);
  }
  const expectedPhone = OFFICIAL_STORE_PHONES[store.id];
  assert.equal(store.phone ?? undefined, expectedPhone, `Store ${store.id}.phone mismatch`);
}
assert.deepEqual(catalog.storePhones, OFFICIAL_STORE_PHONES, 'OFFICIAL_STORE_PHONES drift detected');
assert.equal(catalog.brand.brandZh, OFFICIAL_BRAND_SPEC.brandZh, 'Brand zh mismatch');
assert.equal(catalog.brand.primarySlogan, OFFICIAL_BRAND_SPEC.primarySlogan, 'Primary slogan mismatch');

// 2. Dish parity across all 113 official dishes (0 ID/price/verified drift)
assert.equal(catalog.dishes.length, ADMIN_DISHES.length, `Dish count mismatch: ${catalog.dishes.length} vs ${ADMIN_DISHES.length}`);
assert.equal(catalog.dishes.length, 113, `Expected 113 official dishes, got ${catalog.dishes.length}`);

const adminDishById = new Map(ADMIN_DISHES.map((d) => [d.id, d]));
const priceDrifts = [];
const missingAssets = [];
const webpRoot = path.join(REPO_ROOT, 'public', 'assets-webp');

for (const dish of catalog.dishes) {
  const adminDish = adminDishById.get(dish.id);
  assert.ok(adminDish, `Dish ID ${dish.id} exists in brand-catalog but missing from Admin rawStoresAndDishes.ts`);
  assert.equal(dish.storeId, adminDish.storeId, `Dish ${dish.id}.storeId mismatch`);
  assert.equal(dish.category, adminDish.category, `Dish ${dish.id}.category mismatch`);
  assert.equal(dish.name, adminDish.name, `Dish ${dish.id}.name mismatch`);
  assert.equal(dish.photo, adminDish.photo, `Dish ${dish.id}.photo mismatch`);
  assert.equal(dish.priceVerified, adminDish.priceVerified, `Dish ${dish.id}.priceVerified mismatch`);
  if (dish.price !== adminDish.price) {
    priceDrifts.push(`${dish.id} (${dish.name}): catalog=¥${dish.price} vs admin=¥${adminDish.price}`);
  }
  for (const field of ['photo', 'inkImg']) {
    const url = dish[field];
    if (typeof url === 'string' && url.startsWith('/assets/')) {
      const rel = url.slice('/assets/'.length);
      if (!fs.existsSync(path.join(webpRoot, rel))) {
        missingAssets.push(`${dish.id}.${field} -> ${rel}`);
      }
    }
  }
}

assert.equal(priceDrifts.length, 0, `Price drift detected (${priceDrifts.length}):\n${priceDrifts.join('\n')}`);
assert.equal(missingAssets.length, 0, `Missing WebP assets (${missingAssets.length}):\n${missingAssets.join('\n')}`);

// 3. Verify Customer App consumes packages/brand-catalog (no detached frozen copy)
const customerDataPath = path.join(REPO_ROOT, 'apps', 'customer-web', 'src', 'data', 'storesAndDishes.ts');
const customerDataSrc = fs.readFileSync(customerDataPath, 'utf8');
assert.match(
  customerDataSrc,
  /packages\/brand-catalog\/catalog\.json/,
  'apps/customer-web/src/data/storesAndDishes.ts must import from packages/brand-catalog/catalog.json',
);

// 4. Verify Pages Portal reflects canonical store phones & dish count
const portalHtmlPath = path.join(REPO_ROOT, 'pages-portal', 'index.html');
const portalHtml = fs.readFileSync(portalHtmlPath, 'utf8');
for (const [storeId, phone] of Object.entries(OFFICIAL_STORE_PHONES)) {
  assert.ok(portalHtml.includes(phone), `pages-portal/index.html missing official phone for ${storeId}: ${phone}`);
}

console.log(
  `[check-catalog-parity] PASS: ${catalog.stores.length}/${ADMIN_STORES.length} stores, ` +
    `${catalog.dishes.length}/${ADMIN_DISHES.length} dishes, 0 price drift, 0 missing WebP assets.`,
);
