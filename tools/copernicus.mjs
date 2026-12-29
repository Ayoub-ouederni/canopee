/**
 * Fetches signed receipts and images from public servers, and checks them.
 *
 * Receipts come from the Copernicus Traceability Service. Images come from the public copy of
 * Sentinel-2 on Google Cloud, which needs no account. Where they come from does not matter: a file
 * is only kept if its BLAKE3 hash is in the signed receipt.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FILES, Prover, readReceipt } from "../sdk/prover.js";

const TRACES = "https://trace.dataspace.copernicus.eu/api/v1/traces/name/";
const BUCKET = "https://storage.googleapis.com/storage/v1/b/gcp-public-data-sentinel-2/o";
const FILE_NAMES = { classes: "SCL_20m", near: "B8A_60m", short: "B12_60m" };

export const root = path.resolve(import.meta.dirname, "..");
export const prover = await Prover.load(fs.readFileSync(path.join(root, "sdk/prover.wasm")));

/** Names of the images of a tile for a day (`yyyymmdd`) or a month (`yyyymm`). */
export async function findProducts(tile, date) {
  const [zone, band, square] = [tile.slice(0, 2), tile.slice(2, 3), tile.slice(3)];
  const found = await Promise.all(
    ["A", "B", "C"].map(async (satellite) => {
      const prefix = `L2/tiles/${zone}/${band}/${square}/S2${satellite}_MSIL2A_${date}`;
      const { prefixes = [] } = await json(`${BUCKET}?prefix=${prefix}&delimiter=/`);
      return prefixes.map((name) => name.split("/").at(-2).replace(".SAFE", ""));
    }),
  );
  // Values are only understood since processing version 05.00.
  const usable = found.flat().filter((name) => /_N05\d\d_/.test(name));
  return usable.sort((a, b) => a.slice(11).localeCompare(b.slice(11)));
}

/** The receipt that Copernicus signed when it made an image. */
export async function fetchReceipt(product) {
  const saved = path.join(root, "cache", product, "trace.json");
  const traces = JSON.parse(
    await cached(saved, () => bytes(`${TRACES}${product}.SAFE.zip`)).then((data) =>
      data.toString(),
    ),
  );
  const trace = traces.find(
    ({ event, signature }) => event === "CREATE" && signature.message.includes("_B8A_60m.jp2"),
  );
  if (!trace) throw new Error(`Copernicus has no detailed receipt for ${product}`);
  const { message, signature, certificate } = trace.signature;
  return {
    message: Buffer.from(message),
    signature: Buffer.from(signature, "base64"),
    certificate: Buffer.from(certificate, "base64"),
  };
}

/** The three complete files of an image, checked against its receipt. */
export async function fetchFiles(product, receipt) {
  const { hashes } = readReceipt(receipt.message);
  const tile = product.slice(39, 44);
  const folder = `L2/tiles/${tile.slice(0, 2)}/${tile[2]}/${tile.slice(3)}/${product}.SAFE/GRANULE/`;
  let names;
  const files = {};
  for (const name of FILES) {
    const saved = path.join(root, "cache", product, `${FILE_NAMES[name]}.jp2`);
    files[name] = await cached(saved, async () => {
      names ??= (await json(`${BUCKET}?prefix=${folder}&maxResults=500`)).items ?? [];
      const item = names.find((item) => item.name.endsWith(`_${FILE_NAMES[name]}.jp2`));
      if (!item) throw new Error(`${FILE_NAMES[name]} is not in the public copy of ${product}`);
      return bytes(`${BUCKET}/${encodeURIComponent(item.name)}?alt=media`);
    });
    if (prover.fileHash(name, files[name]) !== hashes[name]) {
      throw new Error(`${saved} is not the file that Copernicus signed`);
    }
  }
  return files;
}

/** Identifier of a signing key in the reader: the SHA-256 of its modulus. */
export function keyId(certificate) {
  const { n } = certificate.publicKey.export({ format: "jwk" });
  return crypto.createHash("sha256").update(Buffer.from(n, "base64url")).digest("hex");
}

async function cached(file, download) {
  if (!fs.existsSync(file)) {
    const data = await download();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  return fs.readFileSync(file);
}

async function json(url) {
  return JSON.parse((await bytes(url)).toString());
}

async function bytes(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`${response.status} from ${new URL(url).host}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}
