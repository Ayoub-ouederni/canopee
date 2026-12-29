import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm start` serves `site/` together with these folders, and relays receipts from Copernicus.
const files = { target: "http://localhost:4101", changeOrigin: false };

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [react()],
  build: { outDir: "../site", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 1500 },
  server: {
    port: 4102,
    fs: { allow: [".."] },
    proxy: Object.fromEntries(
      ["data", "artifacts", "deployments", "receipt", "issuer"].map((name) => [`/${name}`, files]),
    ),
  },
});
