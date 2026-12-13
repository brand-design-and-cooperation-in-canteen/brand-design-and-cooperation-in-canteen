import fs from "node:fs"
import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const SHARED_WEBP_DIR = path.resolve(import.meta.dirname, "../../public/assets-webp")

function sharedAssetsPlugin(): Plugin {
  const assetBase = (process.env.VITE_ASSET_BASE || "/assets/").replace(/\/+$/, "") + "/"
  const needsRewrite = assetBase !== "/assets/"
  return {
    name: "heshiliu-customer-shared-assets",
    enforce: "pre",
    transform(code, id) {
      if (!needsRewrite) return null
      if (id.includes("node_modules")) return null
      if (!/\.(ts|tsx|js|jsx|css|json)(\?.*)?$/.test(id)) return null
      if (!code.includes("/assets/")) return null
      const next = code
        .replace(/(["'`])\/assets\//g, `$1${assetBase}`)
        .replace(/url\(\s*(['"]?)\/assets\//g, `url($1${assetBase}`)
      return next !== code ? { code: next, map: null } : null
    },
    configureServer(server) {
      server.middlewares.use("/assets", (req, res, next) => {
        const cleanUrl = (req.url || "/").split(/[?#]/)[0].replace(/^\/+/, "")
        const target = path.resolve(SHARED_WEBP_DIR, cleanUrl)
        if (!target.startsWith(SHARED_WEBP_DIR + path.sep)) return next()
        if (fs.existsSync(target) && fs.statSync(target).isFile()) {
          res.setHeader("Content-Type", target.endsWith(".webp") ? "image/webp" : "application/octet-stream")
          fs.createReadStream(target).pipe(res)
          return
        }
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [sharedAssetsPlugin(), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    fs: {
      allow: [path.resolve(import.meta.dirname, "../..")],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined
          if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/scheduler/")) {
            return "react-vendor"
          }
          if (id.includes("/motion/") || id.includes("/framer-motion/") || id.includes("/motion-dom/") || id.includes("/motion-utils/")) {
            return "motion-vendor"
          }
          if (id.includes("/@base-ui/") || id.includes("/lucide-react/")) {
            return "ui-vendor"
          }
          return undefined
        },
      },
    },
  },
})
