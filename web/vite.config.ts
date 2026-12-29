import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm start` serves `site/` together with `data/`, `artifacts/` and `deployments/`.
const files = { target: "http://localhost:4101", changeOrigin: false };

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [react()],
  build: { outDir: "../site", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 1500 },
  server: {
    port: 4102,
    fs: { allow: [".."] },
    proxy: { "/data": files, "/artifacts": files, "/deployments": files },
  },
});
