/**
 * Where to find signed receipts and images. This module only knows names and addresses: the caller
 * downloads, in a browser or in Node.
 *
 * Receipts come from the Copernicus Traceability Service. Images come from the public copy of
 * Sentinel-2 on Google Cloud, which needs no account. Where they come from does not matter: a file
 * is only good if its BLAKE3 hash is in the signed receipt.
 */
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

/**
 * Names of the images of a tile, from the oldest to the latest.
 *
 * @param date a day (`yyyymmdd`), a month (`yyyymm`) or a year (`yyyy`)
 * @param json downloads an address and reads it as JSON
 */
export async function findProducts(tile, date, json) {
  const found = await Promise.all(
    ["A", "B", "C"].map(async (satellite) => {
      const prefix = `${folder(tile)}/S2${satellite}_MSIL2A_${date}`;
      const { prefixes = [] } = await json(`${BUCKET}?prefix=${prefix}&delimiter=/`);
      return prefixes.map((name) => name.split("/").at(-2).replace(".SAFE", ""));
    }),
  );
  // The values of the pixels are only understood since processing version 05.00.
  const usable = found.flat().filter((name) => PRODUCT.test(name));
  return usable.sort((a, b) => a.slice(11).localeCompare(b.slice(11)));
}

export function receiptUrl(product) {
  return `${TRACES}${product}.SAFE.zip`;
}

/** The receipt that Copernicus signed when it made an image, from the answer of its service. */
export function readTraces(traces, product) {
  const trace = traces.find(
    ({ event, signature }) => event === "CREATE" && signature.message.includes("_B8A_60m.jp2"),
  );
  if (!trace) throw new Error(`Copernicus has no detailed receipt for ${product}`);
  const { message, signature, certificate } = trace.signature;
  return {
    message: new TextEncoder().encode(message),
    signature: fromBase64(signature),
    certificate: fromBase64(certificate),
  };
}

/** Addresses of the three files of an image that the contract reads. */
export async function fileUrls(product, json) {
  const prefix = `${folder(product.slice(39, 44))}/${product}.SAFE/GRANULE/`;
  const { items = [] } = await json(`${BUCKET}?prefix=${prefix}&maxResults=500&fields=items(name)`);
  const address = ([name, ending]) => {
    const item = items.find((item) => item.name.endsWith(`_${ending}.jp2`));
    if (!item) throw new Error(`${ending} is not in the public copy of ${product}`);
    return [name, media(item.name)];
  };
  return Object.fromEntries(Object.entries(FILE_NAMES).map(address));
}

/** Address of the description of an image, with its share of clouds. */
export function descriptionUrl(product) {
  return media(`${folder(product.slice(39, 44))}/${product}.SAFE/MTD_MSIL2A.xml`);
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
