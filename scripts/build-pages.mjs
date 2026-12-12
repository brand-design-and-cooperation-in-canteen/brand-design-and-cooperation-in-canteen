import { execSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ensureCustomerAssetsHydrated } from '../src/server/hydrateAssets.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PAGES_DIST = path.join(REPO_ROOT, 'pages-dist');
// Unique shared asset source for Admin + Customer: pages-dist/assets/
const SHARED_ASSETS_DIST = path.join(PAGES_DIST, 'assets');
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

/**
 * Copies assets into the shared pages-dist/assets/ source. WebP files are
 * copied first; legacy .jpg/.png originals whose .webp counterpart already
 * exists in the shared source are skipped (single source, no duplicates),
 * while everything else (including wave-border.png) is retained verbatim.
 */
function copySharedAssets(src, dest) {
  if (!src || !fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copySharedAssets(srcPath, destPath);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === '.jpg' || ext === '.jpeg' || ext === '.png') {
        const webpCounterpart = destPath.slice(0, destPath.length - ext.length) + '.webp';
        if (fs.existsSync(webpCounterpart)) continue;
      }
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function assembleSharedAssets(customerPublicAssetsDir) {
  console.log('[build-pages] Assembling shared asset source -> pages-dist/assets/ (all WebP + retained originals such as wave-border.png)...');
  fs.mkdirSync(SHARED_ASSETS_DIST, { recursive: true });
  // 1) All WebP assets first (preferred format)
  copySharedAssets(path.join(REPO_ROOT, 'public', 'assets-webp'), SHARED_ASSETS_DIST);
  // 2) Hydrated legacy originals not shadowed by a WebP (keeps wave-border.png etc.)
  copySharedAssets(path.join(REPO_ROOT, 'public', 'assets'), SHARED_ASSETS_DIST);
  // 3) Customer app public assets (same de-duplication rule)
  if (customerPublicAssetsDir) {
    copySharedAssets(customerPublicAssetsDir, SHARED_ASSETS_DIST);
  }
  // Explicit retention check for the decorative border asset
  const waveBorder = path.join(SHARED_ASSETS_DIST, 'wave-border.png');
  if (!fs.existsSync(waveBorder)) {
    for (const candidate of [
      path.join(REPO_ROOT, 'public', 'assets', 'wave-border.png'),
      customerPublicAssetsDir ? path.join(customerPublicAssetsDir, 'wave-border.png') : null,
    ]) {
      if (candidate && fs.existsSync(candidate)) {
        fs.copyFileSync(candidate, waveBorder);
        console.log('[build-pages] Explicitly retained wave-border.png in shared assets.');
        break;
      }
    }
  }
}

/**
 * Every literal `${BASE_PREFIX}/assets/...` reference under `dir` must exist
 * in the shared asset source; otherwise the build fails loudly.
 */
function validateSharedAssetReferences(dir, extensions) {
  const missing = [];
  const pattern = new RegExp(`${escapeRegExp(`${BASE_PREFIX}/assets/`)}([^"'()\x60\\s]+)`, 'g');
  function scan(currentDir) {
    if (!fs.existsSync(currentDir)) return;
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') scan(fullPath);
      } else if (entry.isFile() && extensions.test(entry.name)) {
        const content = fs.readFileSync(fullPath, 'utf8');
        for (const match of content.matchAll(pattern)) {
          const rel = match[1].split(/[?#]/)[0];
          if (!rel || rel.includes('${')) continue;
          if (!fs.existsSync(path.join(SHARED_ASSETS_DIST, rel))) {
            missing.push(rel);
          }
        }
      }
    }
  }
  scan(dir);
  if (missing.length > 0) {
    const unique = [...new Set(missing)];
    throw new Error(
      `[build-pages] Shared-asset validation failed: ${unique.length} referenced asset(s) missing from pages-dist/assets/: ${unique.slice(0, 20).join(', ')}`,
    );
  }
  console.log('[build-pages] Shared-asset validation passed: every rewritten /assets/ target exists in pages-dist/assets/.');
}

function customerNodeModulesCacheDir(lockFilePath) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(lockFilePath)).digest('hex');
  // The cache root itself must be named `node_modules`: Node resolves the
  // realpath of files reached through the junction, and sibling-package
  // lookup (e.g. vite -> rolldown) walks ancestors looking for a
  // `node_modules` directory — a bare hash-named directory breaks it.
  return path.join(os.tmpdir(), `hsl-customer-nm-${hash.slice(0, 16)}`, 'node_modules');
}

function linkCachedCustomerNodeModules(tmpDir) {
  const nmDir = path.join(tmpDir, 'node_modules');
  const lockPath = path.join(tmpDir, 'package-lock.json');
  if (!fs.existsSync(lockPath)) {
    throw new Error(`[build-pages] Customer package-lock.json not found at ${lockPath}; cannot cache node_modules by lockfile hash.`);
  }
  const cacheDir = customerNodeModulesCacheDir(lockPath);
  const marker = path.join(cacheDir, '.hsl-nm-cache-complete');
  if (fs.existsSync(nmDir)) {
    fs.rmSync(nmDir, { recursive: true, force: true });
  }
  if (fs.existsSync(marker)) {
    console.log(`[build-pages] Reusing cached Customer node_modules (${cacheDir})...`);
    fs.symlinkSync(cacheDir, nmDir, process.platform === 'win32' ? 'junction' : 'dir');
    return;
  }
  console.log('[build-pages] Installing Customer dependencies (npm ci) to populate the tmpdir cache...');
  execSync('npm ci --no-audit --no-fund', { cwd: tmpDir, stdio: 'inherit' });
  fs.mkdirSync(path.dirname(cacheDir), { recursive: true });
  try {
    fs.renameSync(nmDir, cacheDir);
  } catch {
    fs.cpSync(nmDir, cacheDir, { recursive: true });
    fs.rmSync(nmDir, { recursive: true, force: true });
  }
  fs.writeFileSync(marker, 'ok\n');
  fs.symlinkSync(cacheDir, nmDir, process.platform === 'win32' ? 'junction' : 'dir');
}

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

async function buildAdminDemo() {
  console.log('[build-pages] Hydrating legacy customer assets (read-only from zip)...');
  ensureCustomerAssetsHydrated(REPO_ROOT);

  const adminBase = `${BASE_PREFIX}/admin/`;
  console.log(`[build-pages] Building Admin Console Static Demo (base=${adminBase}, shared assets=${BASE_PREFIX}/assets/)...`);
  // vite.config.ts (VITE_STATIC_DEMO=true) emits directly to pages-dist/admin
  // with copyPublicDir off and no Brotli-11 — local dist/ is never touched,
  // and there is no per-app admin/assets-webp copy any more.
  await runAsync('npx vite build', {
    cwd: REPO_ROOT,
    env: {
      VITE_STATIC_DEMO: 'true',
      VITE_BASE_PATH: adminBase,
      VITE_ASSET_BASE: `${BASE_PREFIX}/assets/`,
    },
  });

  const deadDir = path.join(PAGES_DIST, 'admin', 'assets-webp');
  if (fs.existsSync(deadDir)) {
    fs.rmSync(deadDir, { recursive: true, force: true });
  }

  // Validate that every shared /assets/<file> referenced by Admin JS bundles exists in pages-dist/assets/
  const adminAssetsDir = path.join(PAGES_DIST, 'admin', 'assets');
  if (fs.existsSync(adminAssetsDir)) {
    const missingAdminAssets = [];
    const prefix = `${BASE_PREFIX}/assets/`;
    const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:"|')(${escapedPrefix}[^"'\\s?]+)(?:\\?[^"'\\s]*)?(?:"|')`, 'g');
    for (const entry of fs.readdirSync(adminAssetsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const content = fs.readFileSync(path.join(adminAssetsDir, entry.name), 'utf8');
      let m;
      while ((m = re.exec(content)) !== null) {
        const rel = m[1].slice(prefix.length);
        if (!rel || rel.endsWith('/')) continue;
        if (!fs.existsSync(path.join(SHARED_ASSETS_DIST, rel))) {
          missingAdminAssets.push(`${entry.name} -> ${rel}`);
        }
      }
    }
    if (missingAdminAssets.length > 0) {
      throw new Error(`[build-pages] Admin JS references missing shared assets:\n  ${missingAdminAssets.slice(0, 12).join('\n  ')}`);
    }
    console.log('[build-pages] Admin JS shared-asset validation passed.');
  }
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
      // Prefer the shared WebP rendition whenever one exists in pages-dist/assets/
      // (tolerates cache-busting query suffixes such as `.png?v=2` and
      // template-literal terminators)
      const withWebpExts = orig.replace(
        /\/assets\/([^"'()\s]+?)\.(jpe?g|png)((?:\?[^"'()\s]*)?)(?=["'`)\s])/g,
        (match, rel, _ext, suffix) =>
          fs.existsSync(path.join(SHARED_ASSETS_DIST, `${rel}.webp`)) ? `/assets/${rel}.webp${suffix}` : match,
      );
      const next = withWebpExts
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
function patchCustomerAppForSubpath(tmpDir, customerBase, sharedAssetPrefix) {
  const srcDir = path.join(tmpDir, 'src');
  rewriteCustomerAssetsRecursive(srcDir, sharedAssetPrefix ?? `${customerBase}assets/`);

  // Graceful fallback for PromoLandingPage's missing ink-wave.png decorative watermark
  const inkWavePath = path.join(tmpDir, 'public', 'assets', 'ink-wave.png');
  const inkSplashPath = path.join(tmpDir, 'public', 'assets', 'ink-splash.png');
  if (!fs.existsSync(inkWavePath) && fs.existsSync(inkSplashPath)) {
    fs.copyFileSync(inkSplashPath, inkWavePath);
  }

  // Graceful fallbacks for CmsContext decoration presets referencing
  // ink-plum.png / ink-cloud.png, which ship in no asset source (repo public,
  // WebP set, or customer zip): synthesize from ink-splash.png at build time
  // (source zip untouched), mirroring the ink-wave fallback above. They are
  // folded into the shared asset source after patching.
  for (const fallbackName of ['ink-plum.png', 'ink-cloud.png']) {
    const fallbackPath = path.join(tmpDir, 'public', 'assets', fallbackName);
    if (!fs.existsSync(fallbackPath) && fs.existsSync(inkSplashPath)) {
      fs.copyFileSync(inkSplashPath, fallbackPath);
    }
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

function prepareCustomerApp() {
  const customerZip = path.join(REPO_ROOT, '何世榴顾客端UI与项目交付', 'heshiliu-customer-app.zip');

  if (process.env.SKIP_CUSTOMER_BUILD === 'true') {
    console.log('[build-pages] SKIP_CUSTOMER_BUILD=true, skipping ./customer/ build.');
    assembleSharedAssets(null);
    return null;
  }

  if (!fs.existsSync(customerZip)) {
    // 非 SKIP 模式下顾客端缺失即构建失败：显式抛出阻断，严禁 console.warn 静默降级放出 404 门户
    throw new Error(
      `[build-pages] Customer app zip not found (expected at ${customerZip}) and SKIP_CUSTOMER_BUILD is not 'true' — refusing to publish a portal with a dead ./customer/ route (404).`,
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsl-customer-pages-'));
  console.log('[build-pages] Extracting Customer App (read-only from zip)...');
  extractZipSafe(customerZip, tmpDir);

  // Shared asset source first (WebP + retained originals incl. wave-border.png)
  assembleSharedAssets(path.join(tmpDir, 'public', 'assets'));

  const customerBase = `${BASE_PREFIX}/customer/`;
  // Build-period path rewrite ONLY (team zip source is never modified):
  // root-relative /assets/... now points at the shared ${BASE_PREFIX}/assets/
  patchCustomerAppForSubpath(tmpDir, customerBase, `${BASE_PREFIX}/assets/`);

  // The patch may synthesize fallback artwork into the extracted public dir;
  // fold any such files into the shared source before validation.
  const tmpPublicAssets = path.join(tmpDir, 'public', 'assets');
  if (fs.existsSync(tmpPublicAssets)) {
    copySharedAssets(tmpPublicAssets, SHARED_ASSETS_DIST);
  }

  // Every rewritten target must exist in pages-dist/assets/
  validateSharedAssetReferences(path.join(tmpDir, 'src'), /\.(ts|tsx|css)$/i);

  linkCachedCustomerNodeModules(tmpDir);
  return tmpDir;
}

async function buildCustomerApp(tmpDir) {
  if (!tmpDir) return false;
  const customerOut = path.join(PAGES_DIST, 'customer');
  const customerBase = `${BASE_PREFIX}/customer/`;
  try {
    console.log('[build-pages] Building Customer App (in parallel with Admin)...');
    // Public assets now live in the shared source — do not duplicate them
    // into the customer bundle via Vite's public-dir copying.
    const tmpPublicAssets = path.join(tmpDir, 'public', 'assets');
    if (fs.existsSync(tmpPublicAssets)) {
      fs.rmSync(tmpPublicAssets, { recursive: true, force: true });
    }
    await runAsync(`npx vite build --base=${customerBase}`, { cwd: tmpDir });

    // Post-build validation on the emitted bundle itself
    validateSharedAssetReferences(path.join(tmpDir, 'dist'), /\.(js|css|html)$/i);

    copyRecursive(path.join(tmpDir, 'dist'), customerOut);
    console.log('[build-pages] Customer App assembled -> pages-dist/customer/');
    return true;
  } catch (err) {
    // 构建失败必须显式阻断（非零退出）：严禁仅 console.warn 静默降级，否则门户会放出 404 的 ./customer/
    console.error('[build-pages] Customer App build failed (fatal unless SKIP_CUSTOMER_BUILD=true):', err);
    throw err;
  }
}

function assemblePortal() {
  console.log('[build-pages] Writing Brand Portal index.html & .nojekyll...');
  const portalSrc = path.join(REPO_ROOT, 'pages-portal', 'index.html');
  fs.copyFileSync(portalSrc, path.join(PAGES_DIST, 'index.html'));
  fs.copyFileSync(portalSrc, path.join(PAGES_DIST, '404.html'));
  fs.writeFileSync(path.join(PAGES_DIST, '.nojekyll'), '');
}

fs.rmSync(PAGES_DIST, { recursive: true, force: true });
fs.mkdirSync(PAGES_DIST, { recursive: true });

const customerTmpDir = prepareCustomerApp();
try {
  // Admin + Customer builds run in parallel
  await Promise.all([buildAdminDemo(), buildCustomerApp(customerTmpDir)]);
} finally {
  if (customerTmpDir) {
    try {
      fs.rmSync(customerTmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors on CI runners
    }
  }
}
assemblePortal();

console.log(`[build-pages] Done! Ready to publish ${PAGES_DIST} (base=${BASE_PREFIX}/)`);
