/** Puts everything that `serve.mjs` serves in one folder, `dist/`, for a static host. */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "site"), dist, { recursive: true });
for (const folder of ["data", "artifacts", "deployments"]) {
  // The complete images are only for `npm run verify`.
  const filter = (file) => path.basename(file) !== "originals";
  fs.cpSync(path.join(root, folder), path.join(dist, folder), { recursive: true, filter });
}
