/**
 * Serves the web page and its data on http://localhost:4101. Needs Node and nothing else: the page
 * is already built in `site/`.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { relay } from "./sdk/relay.js";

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

export const server = http.createServer(async (request, response) => {
  const address = pathOf(request.url);
  const file = address && locate(address);
  if (file) {
    response.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    });
    return fs.createReadStream(file).pipe(response);
  }
  try {
    const answer = address && (await relay(address));
    if (!answer) return response.writeHead(404).end("Not found");
    const body = Buffer.from(await answer.arrayBuffer());
    response.writeHead(answer.status, { "content-type": "application/octet-stream" }).end(body);
  } catch {
    response.writeHead(502).end("Copernicus does not answer");
  }
});

server.on("error", (error) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Port ${PORT} is taken. Try: PORT=4200 npm start`);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => console.log(`Canopée is on http://localhost:${PORT}`));

/** The path of an address, or nothing if it is not a good one. */
function pathOf(url) {
  try {
    const address = decodeURIComponent(new URL(url, "http://localhost").pathname);
    return address.includes("\0") ? undefined : address;
  } catch {
    return undefined;
  }
}

/** The file for a path, or nothing if it is not in one of the public folders. */
function locate(address) {
  const wanted = path.normalize(address === "/" ? "/index.html" : address);
  const base = FOLDERS.includes(wanted.split(path.sep)[1]) ? "" : "site";
  const root = path.join(import.meta.dirname, base);
  const file = path.join(root, wanted);
  const inside = file.startsWith(root + path.sep);
  return inside && fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
}
