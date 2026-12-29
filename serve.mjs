/**
 * Serves the web page and its data on http://localhost:4101. Needs Node and nothing else: the page
 * is already built in `site/`.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.PORT ?? 4101);
const FOLDERS = ["data", "artifacts", "deployments"];
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

export const server = http.createServer((request, response) => {
  const file = locate(request.url);
  if (!file) return response.writeHead(404).end("Not found");
  response.writeHead(200, {
    "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    "cache-control": "no-cache",
  });
  fs.createReadStream(file).pipe(response);
});

server.on("error", (error) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Port ${PORT} is taken. Try: PORT=4200 npm start`);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => console.log(`Canopée is on http://localhost:${PORT}`));

/** The file for an address, or nothing if it is not one of the public folders. */
function locate(url) {
  let address;
  try {
    address = decodeURIComponent(new URL(url, "http://localhost").pathname);
  } catch {
    return undefined;
  }
  if (address.includes("\0")) return undefined;
  const wanted = path.normalize(address === "/" ? "/index.html" : address);
  const base = FOLDERS.includes(wanted.split(path.sep)[1]) ? "" : "site";
  const root = path.join(import.meta.dirname, base);
  const file = path.join(root, wanted);
  const inside = file.startsWith(root + path.sep);
  return inside && fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
}
