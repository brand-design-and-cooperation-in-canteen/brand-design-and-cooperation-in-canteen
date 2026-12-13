import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CUSTOMER_APP_DIR = path.join(REPO_ROOT, 'apps', 'customer-web');
const PAGES_DIST = path.join(REPO_ROOT, 'pages-dist');
// Single canonical shared WebP asset source for Admin + Customer: pages-dist/assets/
const SHARED_ASSETS_DIST = path.join(PAGES_DIST, 'assets');
const WEBP_SOURCE_DIR = path.join(REPO_ROOT, 'public', 'assets-webp');
const BASE_PREFIX = (process.env.PAGES_BASE_PATH || '/brand-design-and-cooperation-in-canteen').replace(/\/+$/, '');

function runAsync(command, { cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      env: { ...process.env, ...(env ?? {}) },
      stdio: 'inherit',
      shell: true,
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Command failed (${signal ?? code}): ${command}`));
    });
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function copyRecursive(src, dest) {
  if (!src || !fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function assembleSharedAssets() {
  console.log('[build-pages] Assembling canonical WebP shared asset source -> pages-dist/assets/...');
  fs.mkdirSync(SHARED_ASSETS_DIST, { recursive: true });
  copyRecursive(WEBP_SOURCE_DIR, SHARED_ASSETS_DIST);
}

/**
 * Collects all literal `${BASE_PREFIX}/assets/...` and runtime-resolved `/assets/...`
 * media references under `dir` and fails loudly if any target is missing from `pages-dist/assets/`.
 */
function validateSharedAssetReferences(dir, extensions, label, { matchRootRelative = false } = {}) {
  const missing = [];
  const referenced = new Set();
  const patterns = [
    new RegExp(`${escapeRegExp(`${BASE_PREFIX}/assets/`)}([^"'()\x60\\s]+)`, 'g'),
  ];
  if (matchRootRelative) {
    patterns.push(/(?:["'`(])\/assets\/([^"'()`\s]+\.(?:webp|png|jpe?g|svg))/gi);
  }
  function scan(currentDir) {
    if (!fs.existsSync(currentDir)) return;
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') scan(fullPath);
      } else if (entry.isFile() && extensions.test(entry.name)) {
        const content = fs.readFileSync(fullPath, 'utf8');
        for (const pattern of patterns) {
          for (const match of content.matchAll(pattern)) {
            const rel = match[1].split(/[?#]/)[0];
            if (!rel || rel.includes('${') || rel.endsWith('/')) continue;
            referenced.add(rel);
            if (!fs.existsSync(path.join(SHARED_ASSETS_DIST, rel))) {
              missing.push(`${entry.name} -> ${rel}`);
            }
          }
        }
      }
    }
  }
  scan(dir);
  if (missing.length > 0) {
    const unique = [...new Set(missing)];
    throw new Error(
      `[build-pages] ${label} shared-asset validation failed (${unique.length} missing):\n  ${unique.slice(0, 20).join('\n  ')}`,
    );
  }
  console.log(`[build-pages] ${label} shared-asset validation passed (${referenced.size} unique assets verified).`);
  return referenced;
}

function listRelativeFiles(dir, prefix = '') {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listRelativeFiles(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

function ensureCustomerDependencies() {
  if (!fs.existsSync(CUSTOMER_APP_DIR)) {
    throw new Error(
      `[build-pages] Customer app source not found at ${CUSTOMER_APP_DIR} and SKIP_CUSTOMER_BUILD is not 'true'.`,
    );
  }
  const viteBin = path.join(
    CUSTOMER_APP_DIR,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vite.cmd' : 'vite',
  );
  if (fs.existsSync(viteBin)) {
    console.log('[build-pages] Reusing installed apps/customer-web/node_modules...');
    return;
  }
  console.log('[build-pages] Installing Customer App dependencies (npm ci)...');
  execSync('npm ci --no-audit --no-fund', { cwd: CUSTOMER_APP_DIR, stdio: 'inherit' });
}

async function buildAdminDemo() {
  const adminBase = `${BASE_PREFIX}/admin/`;
  console.log(`[build-pages] Building Admin Console Static Demo (base=${adminBase}, shared assets=${BASE_PREFIX}/assets/)...`);
  await runAsync('npx vite build', {
    cwd: REPO_ROOT,
    env: {
      VITE_STATIC_DEMO: 'true',
      VITE_BASE_PATH: adminBase,
      VITE_ASSET_BASE: `${BASE_PREFIX}/assets/`,
    },
  });
  const refs = validateSharedAssetReferences(path.join(PAGES_DIST, 'admin'), /\.(js|css|html)$/i, 'Admin', {
    matchRootRelative: true,
  });
  console.log('[build-pages] Admin Console static demo assembled -> pages-dist/admin/');
  return refs;
}

async function buildCustomerApp() {
  if (process.env.SKIP_CUSTOMER_BUILD === 'true') {
    console.log('[build-pages] SKIP_CUSTOMER_BUILD=true, skipping ./customer/ build.');
    return new Set();
  }
  ensureCustomerDependencies();
  const customerBase = `${BASE_PREFIX}/customer/`;
  const customerOut = path.join(PAGES_DIST, 'customer');
  console.log(`[build-pages] Building Customer App directly from apps/customer-web/ (base=${customerBase})...`);
  await runAsync(`npx vite build --base=${customerBase} --outDir="${customerOut}" --emptyOutDir`, {
    cwd: CUSTOMER_APP_DIR,
    env: {
      VITE_ASSET_BASE: `${BASE_PREFIX}/assets/`,
    },
  });
  const refs = validateSharedAssetReferences(customerOut, /\.(js|css|html)$/i, 'Customer');
  console.log('[build-pages] Customer App assembled -> pages-dist/customer/');
  return refs;
}

function assemblePortal() {
  console.log('[build-pages] Writing Brand Portal index.html & .nojekyll (synced with brand-catalog)...');
  const catalogPath = path.join(REPO_ROOT, 'packages', 'brand-catalog', 'catalog.json');
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const portalSrc = path.join(REPO_ROOT, 'pages-portal', 'index.html');
  let html = fs.readFileSync(portalSrc, 'utf8');
  html = html
    .replaceAll('{{DISH_COUNT}}', String(catalog.dishes.length))
    .replaceAll('{{STORE_COUNT}}', String(catalog.stores.length))
    .replaceAll('{{PHONE_WENJIANG}}', catalog.storePhones['wenjiang-yazhouwan'] ?? '028-65484646')
    .replaceAll('{{PHONE_YUANZI}}', catalog.storePhones['wenjiang-yuanzi'] ?? '028-82782033')
    .replaceAll('{{PHONE_ZIGONG}}', catalog.storePhones['zigong-yan'] ?? '0813-2208898');
  fs.writeFileSync(path.join(PAGES_DIST, 'index.html'), html, 'utf8');
  fs.writeFileSync(path.join(PAGES_DIST, '404.html'), html, 'utf8');
  fs.writeFileSync(path.join(PAGES_DIST, '.nojekyll'), '');
}

fs.rmSync(PAGES_DIST, { recursive: true, force: true });
fs.mkdirSync(PAGES_DIST, { recursive: true });

assembleSharedAssets();

// Build Admin Console + Customer App in parallel (zero zip extraction, zero source monkey-patching)
const [adminRefs, customerRefs] = await Promise.all([buildAdminDemo(), buildCustomerApp()]);

// Verify zero unused orphan files remain in pages-dist/assets/ when both apps are built
if (process.env.SKIP_CUSTOMER_BUILD !== 'true') {
  const allRefs = new Set([...adminRefs, ...customerRefs]);
  const allFiles = listRelativeFiles(SHARED_ASSETS_DIST);
  const unused = allFiles.filter((rel) => !allRefs.has(rel));
  if (unused.length > 0) {
    console.warn(`[build-pages] Note: ${unused.length} asset(s) in pages-dist/assets/ not statically matched: ${unused.slice(0, 10).join(', ')}`);
  } else {
    console.log(`[build-pages] Zero-orphan check passed: all ${allFiles.length} shared WebP assets are referenced.`);
  }
}

assemblePortal();
console.log(`[build-pages] Done! Ready to publish ${PAGES_DIST} (base=${BASE_PREFIX}/)`);
