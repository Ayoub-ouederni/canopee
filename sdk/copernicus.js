/**
 * Where to find signed receipts and images. This module only knows names and addresses: the caller
 * downloads, in a browser or in Node.
 *
 * The catalogue of Copernicus tells what was seen and the clouds, and its Traceability Service gives
 * the receipts. Images come from the public copy of Sentinel-2 on Google Cloud, which needs no
 * account. Where they come from does not matter: a file is only good if its BLAKE3 hash is in the
 * receipt.
 */
import { IMAGE, middle, pixelAt } from "./place.js";

const CATALOGUE = "https://stac.dataspace.copernicus.eu/v1/search";
const TRACES = "https://trace.dataspace.copernicus.eu/api/v1/traces/name/";
const BUCKET = "https://storage.googleapis.com/storage/v1/b/gcp-public-data-sentinel-2/o";
/** How Copernicus calls the three files: classification, band 8A, band 12. */
export const FILE_NAMES = { classes: "SCL_20m", near: "B8A_60m", short: "B12_60m" };

/** Names of images, such as `S2B_MSIL2A_20260904T143739_N0512_R096_T20LKP_20260904T181301`. */
export const PRODUCT = /^S2[A-D]_MSIL2A_\d{8}T\d{6}_N05\d\d_R\d{3}_T\d\d[A-Z]{3}_\d{8}T\d{6}$/;

/** `20260904` */
export function dayOf(product) {
  return product.slice(11, 19);
}

/** The day that comes some days after another one: `daysAfter("20261231", 1)` is `20270101`. */
export function daysAfter(day, count) {
  const [year, month, date] = [day.slice(0, 4), day.slice(4, 6), day.slice(6)].map(Number);
  const later = new Date(Date.UTC(year, month - 1, date + count));
  return later.toISOString().slice(0, 10).replaceAll("-", "");
}

/** Days between two dates, whatever their order. */
export function daysBetween(first, second) {
  const time = (day) => Date.UTC(day.slice(0, 4), day.slice(4, 6) - 1, day.slice(6));
  return Math.abs(time(first) - time(second)) / 86_400_000;
}

/**
 * Whether a day is at most 30 days from the date of a reference, in any year. The contract only
 * believes a loss at that time of the year: trees can be bare at another one.
 */
export function isSameSeason(day, reference) {
  const year = Number(day.slice(0, 4));
  // Most years have no 29 February: the day before stands for it.
  const isLeap = (year) => daysAfter(`${year}0228`, 1).endsWith("0229");
  const date = (year) =>
    isLeap(year) ? reference.slice(4) : reference.slice(4).replace("0229", "0228");
  return [year - 1, year, year + 1].some((year) => daysBetween(day, `${year}${date(year)}`) <= 30);
}

/** Copernicus signed no list of files for an image. */
export class NoReceipt extends Error {}

/**
 * The pixel at some coordinates: `{ tile, column, row }`. Tiles overlap and do not fill the whole
 * grid that names them, so the catalogue tells which ones show this place. The best one is where the
 * place is the farthest from the edges.
 *
 * @param json downloads an address and reads it as JSON
 */
export async function locate(latitude, longitude, json) {
  if (!(Math.abs(latitude) <= 84 && Math.abs(longitude) <= 180)) {
    throw new RangeError("These coordinates are out of the grid of images");
  }
  const query = { ...at(latitude, longitude), fields: "id,-links,-assets,-geometry,-bbox" };
  const { features } = await json(`${CATALOGUE}?${new URLSearchParams(query)}`);
  const tiles = new Set(features.map(({ id }) => tileOf(id)));
  const margin = ({ column, row }) => Math.min(column, row, IMAGE - 1 - column, IMAGE - 1 - row);
  const [best] = [...tiles]
    .map((tile) => pixelAt(tile, latitude, longitude))
    .sort((a, b) => margin(b) - margin(a));
  if (!best || margin(best) < 0) throw new Error("The satellites do not look at this place");
  return best;
}

/** A search for the latest images of a place. */
function at(latitude, longitude) {
  const box = [longitude, latitude, longitude + 1e-4, latitude + 1e-4];
  return {
    collections: "sentinel-2-l2a",
    bbox: box.map((side) => side.toFixed(4)).join(),
    sortby: "-datetime",
    limit: "100",
  };
}

/** The tile of an image, such as `20LKP`. */
export function tileOf(product) {
  return product.slice(39, 44);
}

/**
 * Images that show a parcel and can be downloaded, the latest first: `[{ product, day, clouds }]`.
 * `clouds` is the share of the whole image under clouds, in percent.
 *
 * @param parcel `{ tile, column, row, width, height }`
 * @param json downloads an address and reads it as JSON
 * @param {{ date?: string, clouds?: number, clearest?: boolean, limit?: number }} options
 *   `date`: a day (`yyyymmdd`), a month (`yyyymm`), a year (`yyyy`), or two of them with a dash in
 *   between; `clouds`: the most clouds to accept; `clearest`: start with the clearest image
 *   instead; `limit`: at most 1000
 */
export async function search(parcel, json, { date, clouds = 100, clearest, limit = 100 } = {}) {
  // The satellite only sees a part of some tiles: the parcel must be on that part.
  const { latitude, longitude } = middle(parcel);
  const query = new URLSearchParams({
    ...at(latitude, longitude),
    filter: `grid:code='MGRS-${parcel.tile}' AND eo:cloud_cover<=${clouds}`,
    "filter-lang": "cql2-text",
    fields: "id,properties.eo:cloud_cover,-links,-assets,-geometry,-bbox",
    limit: String(limit),
  });
  if (clearest) query.set("sortby", "+eo:cloud_cover");
  if (date) query.set("datetime", interval(date));
  const [{ features }, copies] = await Promise.all([
    json(`${CATALOGUE}?${query}`),
    listCopies(parcel.tile, json),
  ]);
  return features.flatMap(({ id, properties }) => {
    // Copernicus made some images again, without a detailed receipt. The catalogue only names the
    // new version, and the public copy still has the first one. Two images of one shot with the same
    // processing version are something else: two halves of a tile.
    const versions = copies.get(shot(id)) ?? [];
    const product = versions.find((name) => name === id || processing(name) !== processing(id));
    return product ? [{ product, day: dayOf(id), clouds: properties["eo:cloud_cover"] }] : [];
  });
}

/** Images of a tile in the public copy, by shot, and the version made first comes first. */
async function listCopies(tile, json) {
  const copies = new Map();
  const list = `${BUCKET}?prefix=${folder(tile)}/S2&delimiter=/&maxResults=5000`;
  let page = "";
  do {
    const { prefixes = [], nextPageToken } = await json(
      `${list}&fields=prefixes,nextPageToken&pageToken=${encodeURIComponent(page)}`,
    );
    for (const prefix of prefixes) {
      const product = prefix.split("/").at(-2).replace(".SAFE", "");
      // The values of the pixels are only understood since processing version 05.00.
      if (!PRODUCT.test(product)) continue;
      copies.set(shot(product), [...(copies.get(shot(product)) ?? []), product]);
    }
    page = nextPageToken;
  } while (page);
  const madeOn = (product) => product.slice(45);
  copies.forEach((versions) => versions.sort((a, b) => (madeOn(a) < madeOn(b) ? -1 : 1)));
  return copies;
}

/** The satellite and the time of an image. All its versions have the same. */
function shot(product) {
  return product.slice(0, 26);
}

/** The version of the processing, such as `N0512`. */
function processing(product) {
  return product.slice(27, 32);
}

/** From the first to the last second of a day, a month or a year, or from one to another. */
function interval(date) {
  const ends = date.split("-").map((date) => {
    const [year, month, day] = [date.slice(0, 4), date.slice(4, 6), date.slice(6, 8)].map(Number);
    const start = Date.UTC(year, (month || 1) - 1, day || 1);
    const next = Date.UTC(year + (month ? 0 : 1), month - (day ? 1 : 0), day ? day + 1 : 1);
    return [start, next - 1000];
  });
  const [start, end] = [ends[0][0], ends.at(-1)[1]].map((time) => new Date(time).toISOString());
  return `${start}/${end}`;
}

export function receiptUrl(product) {
  return `${TRACES}${product}.SAFE.zip`;
}

/**
 * The receipt that Copernicus signed when it made an image, from the answer of its service. There can
 * be others: without the list of files, or with another order of the words.
 */
export function readTraces(traces, product) {
  const list = /^\{"contents":\[\{"hash":"/;
  const trace = traces.find(
    ({ event, signature }) => event === "CREATE" && list.test(signature.message),
  );
  if (!trace) throw new NoReceipt(`Copernicus has no detailed receipt for ${product}`);
  const { message, signature, certificate } = trace.signature;
  return {
    message: new TextEncoder().encode(message),
    signature: fromBase64(signature),
    certificate: fromBase64(certificate),
  };
}

/** Addresses of the three files of an image that the contract reads. */
export async function fileUrls(product, json) {
  const prefix = `${folder(tileOf(product))}/${product}.SAFE/GRANULE/`;
  const { items = [] } = await json(`${BUCKET}?prefix=${prefix}&maxResults=500&fields=items(name)`);
  const address = ([name, ending]) => {
    const item = items.find((item) => item.name.endsWith(`_${ending}.jp2`));
    if (!item) throw new Error(`${ending} is not in the public copy of ${product}`);
    return [name, media(item.name)];
  };
  return Object.fromEntries(Object.entries(FILE_NAMES).map(address));
}

/**
 * Address of the certificate of the authority that issued a certificate (DER), if it is written
 * inside. Such an authority is itself vouched for by another one.
 */
export function issuerUrl(certificate) {
  const text = Array.from(certificate, (byte) => String.fromCharCode(byte)).join("");
  // Object identifier 1.3.6.1.5.5.7.48.2, then an address after its type and its length.
  const at = text.indexOf("\x2b\x06\x01\x05\x05\x07\x30\x02\x86");
  return at < 0 ? undefined : text.slice(at + 10, at + 10 + certificate[at + 9]);
}

function folder(tile) {
  return `L2/tiles/${tile.slice(0, 2)}/${tile[2]}/${tile.slice(3)}`;
}

function media(name) {
  return `${BUCKET}/${encodeURIComponent(name)}?alt=media`;
}

function fromBase64(text) {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}
