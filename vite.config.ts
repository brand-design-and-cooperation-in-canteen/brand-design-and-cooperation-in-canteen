import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRECOMPRESS_EXTS = new Set(['.js', '.mjs', '.css', '.svg']);

function copyDirRecursive(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Production dist post-processor:
 * 1. Copies ONLY canonical `public/assets-webp/` into `dist/assets-webp/`
 *    (never copies legacy hydrated `public/assets/` JPG/PNG duplicates).
 * 2. Zero-dependency build-time Brotli-11 & Gzip-9 precompression of JS/CSS/SVG
 *    bundles to save ~16% transfer bytes and eliminate startup compression CPU.
 * Skipped for the static-demo (Pages) build (`pages-dist/admin`).
 */
function buildTimePrecompressAndWebpPlugin(outDir: string): Plugin {
  return {
    name: 'heshiliu-build-precompress-and-webp',
    apply: 'build',
    closeBundle() {
      const resolvedOut = path.resolve(__dirname, outDir);
      // Copy canonical WebP assets only (zero legacy JPG/PNG duplication in dist/)
      copyDirRecursive(
        path.join(__dirname, 'public', 'assets-webp'),
        path.join(resolvedOut, 'assets-webp'),
      );

      const assetsDir = path.join(resolvedOut, 'assets');
      if (!fs.existsSync(assetsDir)) return;
      for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!PRECOMPRESS_EXTS.has(ext)) continue;
        const fullPath = path.join(assetsDir, entry.name);
        const raw = fs.readFileSync(fullPath);
        if (raw.byteLength < 512) continue;
        const brBuf = zlib.brotliCompressSync(raw, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
            [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          },
        });
        const gzBuf = zlib.gzipSync(raw, { level: 9 });
        fs.writeFileSync(`${fullPath}.br`, brBuf);
        fs.writeFileSync(`${fullPath}.gz`, gzBuf);
      }
    },
  };
}

/**
 * Static-demo (GitHub Pages) helper: normalizes any legacy `/assets/*.jpg|png`
 * fallback string to its canonical `.webp` counterpart in `public/assets-webp/`
 * so Pages never serves 404s or duplicate JPG/PNGs.
 */
function staticDemoWebpRewritePlugin(): Plugin {
  const webpRoot = path.resolve(__dirname, 'public', 'assets-webp');
  return {
    name: 'heshiliu-static-demo-webp-rewrite',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('node_modules') || !/\.(ts|tsx|js|jsx|css)$/.test(id)) return null;
      if (!code.includes('/assets/')) return null;
      const next = code.replace(
        /\/assets\/([^"'()\s]+?)\.(jpe?g|png)(?=["'`)\s?])/gi,
        (match, rel) => (fs.existsSync(path.join(webpRoot, `${rel}.webp`)) ? `/assets/${rel}.webp` : match),
      );
      return next !== code ? { code: next, map: null } : null;
    },
  };
}

export default defineConfig(() => {
  const isStaticDemo = process.env.VITE_STATIC_DEMO === 'true';
  const outDir = isStaticDemo ? 'pages-dist/admin' : 'dist';
  return {
    base: process.env.VITE_BASE_PATH || '/',
    plugins: isStaticDemo
      ? [staticDemoWebpRewritePlugin(), react(), tailwindcss()]
      : [react(), tailwindcss(), buildTimePrecompressAndWebpPlugin(outDir)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: false,
    },
    build: {
      outDir,
      // Never bulk-copy public/ (which may contain hydrated legacy public/assets/ JPG/PNGs).
      // Local dist/ gets canonical WebPs via plugin; Pages build assembles shared pages-dist/assets/.
      copyPublicDir: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (
              id.includes('/react/') ||
              id.includes('/react-dom/') ||
              id.includes('/scheduler/')
            ) {
              return 'react-vendor';
            }
            return undefined;
          },
        },
      },
    },
  };
});
