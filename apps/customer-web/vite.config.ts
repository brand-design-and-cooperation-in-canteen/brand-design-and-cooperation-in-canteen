import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const customerApiProxy = {
  "^/api/customer/(menu|orders(?:/[A-Za-z0-9-]+)?)(?:\\?|$)": {
    target: process.env.HSL_KITCHEN_ORIGIN || "http://127.0.0.1:3000",
    changeOrigin: true,
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: customerApiProxy },
  preview: { proxy: customerApiProxy },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
