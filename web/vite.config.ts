import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backend = process.env.ACSERVER_URL ?? "http://127.0.0.1:18080";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // the mock inlines the plugin page helpers from internal/server/api
    fs: { allow: [".."] },
    proxy: {
      "/api": { target: backend, ws: true, changeOrigin: false },
      "/install.sh": backend,
      "/install.ps1": backend,
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: false,
    chunkSizeWarningLimit: 800,
  },
});
