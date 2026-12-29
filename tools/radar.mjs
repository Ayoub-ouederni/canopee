/** Fetches radar images: signed receipts, calibration files, and the parts that show a parcel. */
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { keyId } from "../sdk/evidence.js";
import {
  BANDS,
  RadarFile,
  radarDay,
  radarUrls,
  readRadarReceipt,
  searchRadar,
  splitLines,
  weighPieces,
} from "../sdk/radar.js";
import { bytes, fetchReceipt, json, prover, root } from "./copernicus.mjs";

const openers = { deflate: promisify(zlib.inflate), zstd: promisify(zlib.zstdDecompress) };
const unzip = (data, packing) => openers[packing](data);
/** A server gives a large part faster in several pieces. */
const PIECE = 8 << 20;

/** Radar images of a parcel: see `searchRadar` in `sdk/radar.js`. */
export function search(parcel, from, to) {
  return searchRadar(parcel, json, from, to);
}

/** The outline of a band, if someone already made it: in `data/outlines/`, or on this computer. */
function outlineFile(product, band) {
  const [shared, own] = [`data/outlines/${product}-${band}`, `cache/${product}/${band}/outline`];
  return [shared, own].map((file) => path.join(root, file)).find(fs.existsSync);
}

/** Whether `openRadar` can open an image without downloading all of it. */
export function isOutlined(product) {
  return BANDS.every((band) => outlineFile(product, band));
}

/**
 * Opens a radar image, checks it against its receipt, and keeps what any proof needs in `cache/`.
 *
 * The first time, this downloads the whole image, 600 MB per band. Then its outline is enough: only
 * the parts that show a parcel are fetched again.
 */
export async function openRadar(product, report = () => {}) {
  const receipt = await fetchReceipt(product);
  const { entries, hashes } = readRadarReceipt(receipt.message, product);
  const key = await keyId(prover, receipt.certificate);
  let urls;
  const address = async (band, what) => (urls ??= await radarUrls(product, json))[band][what];
  const bands = {};
  for (const band of BANDS) {
    const folder = path.join(root, "cache", product, band);
    const keep = async (name, make) => {
      const file = path.join(folder, name);
      if (!fs.existsSync(file)) {
        const data = await make();
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(file, data);
      }
      return new Uint8Array(fs.readFileSync(file));
    };
    let opened;
    const file = () => (opened ??= address(band, "image").then((url) => open(url)));
    const calibration = await keep("calibration.xml", async () =>
      bytes(await address(band, "calibration")),
    );
    const shared = outlineFile(product, band);
    const outline = await keep("outline", async () => {
      if (shared) return fs.readFileSync(shared);
      const { chunks, hashes } = await (
        await file()
      ).outline(prover, (share) => report(band, share));
      return Buffer.concat(
        [Uint32Array.of(chunks), hashes].map((part) => Buffer.from(part.buffer)),
      );
    }).then((data) => ({ chunks: new Uint32Array(data.buffer, 0, 1)[0], hashes: data.slice(4) }));
    const block = (index) =>
      keep(`block-${index}`, async () => (await (await file()).blocks([index]))[0][1]);
    const blocks = async (list) => {
      const found = [];
      for (const index of list) found.push([index, await block(index)]);
      return found;
    };
    const [[, first]] = await blocks([0]);
    const ends = await blocks(prover.endBlocks(outline, first));
    bands[band] = { calibration, outline, ends, blocks, hashes: hashes[band] };
  }
  return { product, day: radarDay(product), key, entries, ...receipt, bands };
}

/** What an image shows of a parcel, for each band, without any proof: see `RadarFile.sketch`. */
export async function sketchRadar(product, parcel) {
  const urls = await radarUrls(product, json);
  const read = async (band) => {
    const [file, calibration] = await Promise.all([
      open(urls[band].image),
      bytes(urls[band].calibration),
    ]);
    return [band, await file.sketch(prover, parcel, calibration)];
  };
  return Object.fromEntries(await Promise.all(BANDS.map(read)));
}

/**
 * What the contract would say if someone brought three passes and their six references: nobody has to
 * download whole images to know it. Nothing if some pixels are missing.
 *
 * @param forest one boolean per pixel of the parcel: the pixels that count
 */
export async function sketchChange({ passes, references }, parcel, forest) {
  const images = [...passes, ...references];
  const seen = await inParallel(images, ({ product }) => sketchRadar(product, parcel));
  const levels = BANDS.map((band) => seen.map((image) => image[band].levels));
  return prover.radarChange(
    images.map(({ day }) => Number(day)),
    forest,
    levels,
  );
}

/** Does a job for each item, five at a time. */
async function inParallel(items, job) {
  const results = [];
  const queue = [...items.entries()];
  const worker = async () => {
    for (let next; (next = queue.shift());) results[next[0]] = await job(next[1]);
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  return results;
}

/**
 * Everything that proves what an open image shows of a parcel: what `buildRadarEvidence` needs, and
 * what the contract will find, `view` and `levels`, for each band.
 */
export async function cutRadar(image, parcel) {
  const bands = {};
  for (const band of BANDS) bands[band] = await cutBand(image, band, parcel);
  return { ...image, parcel, bands };
}

async function cutBand(image, band, parcel) {
  const { outline, ends, blocks, calibration: file, hashes } = image.bands[band];
  const gains = prover.gains(file);
  if (gains.root !== hashes.calibration) {
    throw new Error("This is not the calibration that Copernicus signed");
  }
  const { window, blocks: wanted } = prover.radarWindow(outline, ends, parcel);
  const all = [...new Map([...ends, ...(await blocks(wanted))])];
  const used = weighPieces(gains.pieces) + image.message.length + image.signature.length;
  const pieces = (first, end) => {
    const found = prover.radarPieces(outline, all, parcel, first, end);
    if (found.root === hashes.image) return found.pieces;
    throw new Error("This is not the image that Copernicus signed");
  };
  return {
    window,
    gains: gains.at,
    calibration: gains.pieces,
    parts: splitLines(window, pieces, used),
    ...prover.radarLevels(outline, all, parcel, file),
  };
}

async function open(url) {
  const part = async (start, end) => {
    const data = await bytes(url, { range: `bytes=${start}-${end - 1}` });
    if (data.length !== end - start) throw new Error("The public copy is not complete");
    return data;
  };
  const range = async (start, end) => {
    const starts = [];
    for (let at = start; at < end; at += PIECE) starts.push(at);
    const parts = starts.map((at) => part(at, Math.min(at + PIECE, end)));
    return Buffer.concat(await Promise.all(parts));
  };
  return RadarFile.open(range, unzip);
}
