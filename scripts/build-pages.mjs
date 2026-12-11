import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ensureCustomerAssetsHydrated } from '../src/server/hydrateAssets.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PAGES_DIST = path.join(REPO_ROOT, 'pages-dist');
const BASE_PREFIX = (process.env.PAGES_BASE_PATH || '/brand-design-and-cooperation-in-canteen').replace(/\/+$/, '');

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/**
 * Pure Node.js cross-platform ZIP extractor:
 * handles Windows backslash separators cleanly on Ubuntu Linux without inheriting
 * broken Unix directory permission bits (unlike Info-ZIP `unzip`).
 */
function extractZipSafe(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Invalid ZIP archive (missing EOCD): ${zipPath}`);
  }

  const resolvedDest = path.resolve(destDir);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let offset = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(offset) !== CEN_SIG) break;
    const compression = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const rawName = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;

    const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.includes('..')) continue;
    const targetPath = path.resolve(resolvedDest, normalized);
    if (!targetPath.startsWith(`${resolvedDest}${path.sep}`) && targetPath !== resolvedDest) {
      continue;
    }

    if (normalized.endsWith('/')) {
      fs.mkdirSync(targetPath, { recursive: true, mode: 0o755 });
      continue;
    }

    if (buf.readUInt32LE(localOffset) !== LOC_SIG) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    const content = compression === 0 ? compressed : zlib.inflateRawSync(compressed);

    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o755 });
    fs.writeFileSync(targetPath, content, { mode: 0o644 });
  }
}

function copyRecursive(src, dest, skipExts = new Set()) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath, skipExts);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (skipExts.has(ext)) continue;
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function buildAdminDemo() {
  console.log('[build-pages] 1/4 Hydrating legacy customer assets (read-only from zip)...');
  ensureCustomerAssetsHydrated(REPO_ROOT);

  const adminBase = `${BASE_PREFIX}/admin/`;
  console.log(`[build-pages] 2/4 Building Admin Console Static Demo (base=${adminBase})...`);
  execSync('npx vite build', {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_STATIC_DEMO: 'true',
      VITE_BASE_PATH: adminBase,
    },
  });

  const adminOut = path.join(PAGES_DIST, 'admin');
  copyRecursive(path.join(REPO_ROOT, 'dist'), adminOut, new Set(['.br', '.gz']));

  // Copy hydrated legacy assets & 83 official WebP assets into admin/assets/
  const adminAssetsOut = path.join(adminOut, 'assets');
  copyRecursive(path.join(REPO_ROOT, 'public', 'assets'), adminAssetsOut);
  copyRecursive(path.join(REPO_ROOT, 'public', 'assets-webp'), adminAssetsOut);
  console.log('[build-pages] Admin Console static demo assembled -> pages-dist/admin/');
}

function buildCustomerApp() {
  const customerZip = path.join(REPO_ROOT, '何世榴顾客端UI与项目交付', 'heshiliu-customer-app.zip');
  const customerOut = path.join(PAGES_DIST, 'customer');
  if (!fs.existsSync(customerZip)) {
    console.warn('[build-pages] Customer app zip not found, skipping ./customer/ build.');
    return false;
  }

  if (process.env.SKIP_CUSTOMER_BUILD === 'true') {
    console.log('[build-pages] SKIP_CUSTOMER_BUILD=true, skipping ./customer/ build.');
    return false;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-customer-pages-'));
  try {
    console.log('[build-pages] 3/4 Extracting & building Customer App (read-only from zip)...');
    extractZipSafe(customerZip, tmpDir);

    const customerBase = `${BASE_PREFIX}/customer/`;
    execSync('npm ci --no-audit --no-fund', { cwd: tmpDir, stdio: 'inherit' });
    execSync(`npx vite build --base=${customerBase}`, { cwd: tmpDir, stdio: 'inherit' });
    copyRecursive(path.join(tmpDir, 'dist'), customerOut);
    console.log('[build-pages] Customer App assembled -> pages-dist/customer/');
    return true;
  } catch (err) {
    console.warn('[build-pages] Customer App build failed (non-fatal, portal & admin remain intact):', err);
    return false;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors on CI runners
    }
  }
}

function assemblePortal() {
  console.log('[build-pages] 4/4 Writing Brand Portal index.html & .nojekyll...');
  const portalSrc = path.join(REPO_ROOT, 'pages-portal', 'index.html');
  fs.copyFileSync(portalSrc, path.join(PAGES_DIST, 'index.html'));
  fs.copyFileSync(portalSrc, path.join(PAGES_DIST, '404.html'));
  fs.writeFileSync(path.join(PAGES_DIST, '.nojekyll'), '');
}

fs.rmSync(PAGES_DIST, { recursive: true, force: true });
fs.mkdirSync(PAGES_DIST, { recursive: true });

buildAdminDemo();
buildCustomerApp();
assemblePortal();

console.log(`[build-pages] Done! Ready to publish ${PAGES_DIST} (base=${BASE_PREFIX}/)`);
