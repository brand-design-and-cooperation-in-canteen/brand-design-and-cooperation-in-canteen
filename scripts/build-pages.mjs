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

function rewriteCustomerAssetsRecursive(dir, assetPrefix) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      rewriteCustomerAssetsRecursive(fullPath, assetPrefix);
    } else if (entry.isFile() && /\.(ts|tsx|css)$/i.test(entry.name)) {
      const orig = fs.readFileSync(fullPath, 'utf8');
      const next = orig
        .replace(/(["'`])\/assets\//g, `$1${assetPrefix}`)
        .replace(/url\(\s*(['"]?)\/assets\//g, `url($1${assetPrefix}`);
      if (next !== orig) {
        fs.writeFileSync(fullPath, next, 'utf8');
      }
    }
  }
}

/**
 * Adapts the extracted temporary copy of heshiliu-customer-app.zip for static GitHub Pages subpath hosting
 * (without ever modifying the source zip in Git):
 * 1. Rewrites root-relative `/assets/...` references to `${customerBase}assets/...` (0 broken images).
 * 2. Enables hash + subpath routing (`#/order`, `#/editor`, `#/promo`) so Customer Terminal,
 *    Content Editor (AdminStudio), and Promo Landing Page are all directly accessible & refresh-safe.
 * 3. Rewrites AdminStudio top-bar links (`href="/"` / `href="/order"`) to hash links (`#/promo` / `#/order`).
 */
function patchCustomerAppForSubpath(tmpDir, customerBase) {
  const srcDir = path.join(tmpDir, 'src');
  rewriteCustomerAssetsRecursive(srcDir, `${customerBase}assets/`);

  // Graceful fallback for PromoLandingPage's missing ink-wave.png decorative watermark
  const inkWavePath = path.join(tmpDir, 'public', 'assets', 'ink-wave.png');
  const inkSplashPath = path.join(tmpDir, 'public', 'assets', 'ink-splash.png');
  if (!fs.existsSync(inkWavePath) && fs.existsSync(inkSplashPath)) {
    fs.copyFileSync(inkSplashPath, inkWavePath);
  }

  const appTsxPath = path.join(srcDir, 'App.tsx');
  if (!fs.existsSync(appTsxPath)) {
    throw new Error(
      `[build-pages] patchCustomerAppForSubpath: App.tsx not found under ${srcDir} — upstream customer zip layout changed, refusing to silently skip the subpath routing patch.`,
    );
  }
  {
    let appSrc = fs.readFileSync(appTsxPath, 'utf8');
    // 实际命中断言：每处补丁须替换前后字符串不同（命中数 ≥1），未命中即阻断，防止上游 zip 改版后补丁静默失效
    const replaceMustHit = (src, pattern, replacement, label) => {
      const next = src.replace(pattern, replacement);
      if (next === src) {
        throw new Error(
          `[build-pages] patchCustomerAppForSubpath: App.tsx subpath patch "${label}" matched nothing — upstream zip may have changed; refusing to silently degrade to broken routing.`,
        );
      }
      return next;
    };
    const routeHelpers = `function readLogicalRoutePath(): string {
  if (typeof window === "undefined") return "/"
  const rawHash = window.location.hash.replace(/^#/, "").trim()
  if (rawHash) {
    return rawHash.startsWith("/") ? rawHash : "/" + rawHash
  }
  const base = (import.meta.env.BASE_URL || "/").replace(/\\/+$/, "")
  let pathname = window.location.pathname || "/"
  if (base && pathname.toLowerCase().startsWith(base.toLowerCase())) {
    pathname = pathname.slice(base.length) || "/"
  }
  return pathname
}

function resolveRoute(pathname: string): AppRoute {
  const p = pathname.toLowerCase().replace(/\\/+$/, "") || "/"
  if (p === "/admin" || p === "/editor" || p.startsWith("/admin/") || p.startsWith("/editor/")) {
    return "admin"
  }
  if (p === "/order" || p === "/app" || p === "/customer" || p.startsWith("/order/")) {
    return "order"
  }
  return "promo"
}`;

    appSrc = replaceMustHit(
      appSrc,
      /function resolveRoute\(pathname: string\): AppRoute \{[\s\S]*?\n\}/,
      routeHelpers,
      'resolveRoute/readLogicalRoutePath helper injection',
    );
    appSrc = replaceMustHit(
      appSrc,
      /typeof window === "undefined" \? "promo" : resolveRoute\(window\.location\.pathname\)/,
      'typeof window === "undefined" ? "promo" : resolveRoute(readLogicalRoutePath())',
      'initial route resolution via readLogicalRoutePath()',
    );
    appSrc = replaceMustHit(
      appSrc,
      /const onPopState = \(\) => setRoute\(resolveRoute\(window\.location\.pathname\)\)\s*window\.addEventListener\("popstate", onPopState\)\s*return \(\) => window\.removeEventListener\("popstate", onPopState\)/,
      `const onRouteChange = () => setRoute(resolveRoute(readLogicalRoutePath()))
    window.addEventListener("popstate", onRouteChange)
    window.addEventListener("hashchange", onRouteChange)
    return () => {
      window.removeEventListener("popstate", onRouteChange)
      window.removeEventListener("hashchange", onRouteChange)
    }`,
      'popstate -> popstate+hashchange listener',
    );
    appSrc = replaceMustHit(
      appSrc,
      /const navigateTo = \(targetPath: string\) => \{[\s\S]*?\n  \}/,
      `const navigateTo = (targetPath: string) => {
    const normalized = targetPath.startsWith("/") ? targetPath : "/" + targetPath
    const nextHash = "#" + normalized
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash
    }
    setRoute(resolveRoute(normalized))
  }`,
      'navigateTo hash navigation',
    );
    fs.writeFileSync(appTsxPath, appSrc, 'utf8');
  }

  const studioPath = path.join(srcDir, 'components', 'admin', 'AdminStudio.tsx');
  if (!fs.existsSync(studioPath)) {
    throw new Error(
      `[build-pages] patchCustomerAppForSubpath: AdminStudio.tsx not found at ${studioPath} — upstream customer zip layout changed, refusing to silently skip the href patch.`,
    );
  }
  {
    const orig = fs.readFileSync(studioPath, 'utf8');
    const next = orig
      .replace(/href="\/order"/g, 'href="#/order"')
      .replace(/href="\/"/g, 'href="#/promo"');
    // 实际命中断言：两处 href 补丁至少须命中一处（替换前后整体字符串不同），否则阻断
    if (next === orig) {
      throw new Error(
        '[build-pages] patchCustomerAppForSubpath: AdminStudio.tsx href patch matched nothing (neither href="/order" nor href="/") — upstream zip may have changed; refusing to silently degrade to broken top-bar links.',
      );
    }
    fs.writeFileSync(studioPath, next, 'utf8');
  }
}

function buildCustomerApp() {
  const customerZip = path.join(REPO_ROOT, '何世榴顾客端UI与项目交付', 'heshiliu-customer-app.zip');
  const customerOut = path.join(PAGES_DIST, 'customer');

  if (process.env.SKIP_CUSTOMER_BUILD === 'true') {
    console.log('[build-pages] SKIP_CUSTOMER_BUILD=true, skipping ./customer/ build.');
    return false;
  }

  if (!fs.existsSync(customerZip)) {
    // 非 SKIP 模式下顾客端缺失即构建失败：显式抛出阻断，严禁 console.warn 静默降级放出 404 门户
    throw new Error(
      `[build-pages] Customer app zip not found (expected at ${customerZip}) and SKIP_CUSTOMER_BUILD is not 'true' — refusing to publish a portal with a dead ./customer/ route (404).`,
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-customer-pages-'));
  try {
    console.log('[build-pages] 3/4 Extracting & building Customer App (read-only from zip)...');
    extractZipSafe(customerZip, tmpDir);

    const customerBase = `${BASE_PREFIX}/customer/`;
    patchCustomerAppForSubpath(tmpDir, customerBase);
    execSync('npm ci --no-audit --no-fund', { cwd: tmpDir, stdio: 'inherit' });
    execSync(`npx vite build --base=${customerBase}`, { cwd: tmpDir, stdio: 'inherit' });
    copyRecursive(path.join(tmpDir, 'dist'), customerOut);
    console.log('[build-pages] Customer App assembled -> pages-dist/customer/');
    return true;
  } catch (err) {
    // 构建失败必须显式阻断（非零退出）：严禁仅 console.warn 静默降级，否则门户会放出 404 的 ./customer/
    console.error('[build-pages] Customer App build failed (fatal unless SKIP_CUSTOMER_BUILD=true):', err);
    throw err;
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
