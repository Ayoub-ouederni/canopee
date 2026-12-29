/** Fetches signed receipts and images, checks them, and keeps them in `cache/`. */
import fs from "node:fs";
import path from "node:path";
import * as copernicus from "../sdk/copernicus.js";
import { FILES, Prover, readReceipt } from "../sdk/prover.js";

export const root = path.resolve(import.meta.dirname, "..");
export const prover = await Prover.load(fs.readFileSync(path.join(root, "sdk/prover.wasm")));

/** Images of a parcel: see `search` in `sdk/copernicus.js`. */
export function search(parcel, options) {
  return copernicus.search(parcel, json, options);
}

/** The pixel at some coordinates: see `locate` in `sdk/copernicus.js`. */
export function locate(latitude, longitude) {
  return copernicus.locate(latitude, longitude, json);
}

/** The receipt that Copernicus signed when it made an image. */
export async function fetchReceipt(product) {
  const file = path.join(root, "cache", product, "trace.json");
  const traces = await cached(file, () => bytes(copernicus.receiptUrl(product)));
  return copernicus.readTraces(JSON.parse(traces), product);
}

/** The three complete files of an image, checked against its receipt. */
export async function fetchFiles(product, receipt) {
  const { hashes } = readReceipt(receipt.message);
  let urls;
  const files = {};
  for (const name of FILES) {
    const file = path.join(root, "cache", product, `${copernicus.FILE_NAMES[name]}.jp2`);
    files[name] = await cached(file, async () => {
      urls ??= await copernicus.fileUrls(product, json);
      return bytes(urls[name]);
    });
    if (prover.fileHash(name, files[name]) !== hashes[name]) {
      throw new Error(`${file} is not the file that Copernicus signed`);
    }
  }
  return files;
}

/** The certificate of the authority that issued a certificate, if there is a way to get it. */
export async function fetchIssuer(certificate) {
  const url = copernicus.issuerUrl(certificate);
  return url && bytes(url);
}

async function cached(file, download) {
  if (!fs.existsSync(file)) {
    const data = await download();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  return fs.readFileSync(file);
}

export async function json(url) {
  return JSON.parse((await bytes(url)).toString());
}

export async function bytes(url, headers = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`${response.status} from ${new URL(url).host}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}
