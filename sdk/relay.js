/**
 * Passes on two things that a browser cannot download by itself, because their servers do not allow
 * it: the signed receipt of an image, and the certificate of the authority that issued a new key.
 * Nobody has to trust this relay, since the contract checks both.
 *
 *   /receipt/<name of an image>    /issuer/<name of an image>
 */
import { issuerUrl, PRODUCT, readTraces, receiptUrl } from "./copernicus.js";

/** The answer to a path, or nothing if it is not for the relay. */
export async function relay(path) {
  const [, what, product] = /^\/(receipt|issuer)\/(\w+)$/.exec(path) ?? [];
  if (!what || !PRODUCT.test(product)) return undefined;
  const receipt = await get(receiptUrl(product));
  if (what === "receipt" || !receipt.ok) return receipt;
  const url = issuerUrl(readTraces(await receipt.json(), product).certificate);
  return url && get(url);
}

function get(url) {
  return fetch(url, { signal: AbortSignal.timeout(30_000) });
}
