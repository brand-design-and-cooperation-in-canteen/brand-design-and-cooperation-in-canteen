import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRECOMPRESS_EXTS = new Set(['.js', '.mjs', '.css', '.svg']);

/**
 * Zero-dependency build-time Brotli-11 & Gzip-9 precompression plugin.
 * Saves ~16% transfer bytes over runtime br-q4 and eliminates server startup compression CPU.
 * Skipped entirely for the static-demo (Pages) build, which emits to
 * `pages-dist/admin` and must never write into the local `dist/`.
 */
function buildTimePrecompressPlugin(outDir: string): Plugin {
  return {
    name: 'heshiliu-build-precompress',
    apply: 'build',
    closeBundle() {
      const assetsDir = path.resolve(__dirname, outDir, 'assets');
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

export default defineConfig(() => {
  const isStaticDemo = process.env.VITE_STATIC_DEMO === 'true';
  const outDir = isStaticDemo ? 'pages-dist/admin' : 'dist';
  return {
    base: process.env.VITE_BASE_PATH || '/',
    plugins: isStaticDemo
      ? [react(), tailwindcss()]
      : [react(), tailwindcss(), buildTimePrecompressPlugin(outDir)],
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
      // Static demo builds straight into pages-dist/admin; never copy public
      // assets (shared ../assets is assembled by scripts/build-pages.mjs).
      copyPublicDir: !isStaticDemo,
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
