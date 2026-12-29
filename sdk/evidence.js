/** Builds the arguments that the contracts expect, from receipts and packs. */
import { FILES, readReceipt } from "./prover.js";

/**
 * Evidence for one parcel in one image.
 *
 * @param prover a loaded `Prover`
 * @param image `{ key, message, signature, packs }`: identifier of the signing key (hexadecimal),
 *   signed text, signature, and one pack per file
 * @param parcel `{ tile, column, row, width, height }`
 * @param recorded true if the reader already checked the receipt of this image
 */
export function buildEvidence(prover, image, parcel, recorded = false) {
  prover.check(parcel);
  const { product, entries } = readReceipt(image.message);
  const receipt = {
    message: image.message,
    signature: image.signature,
    entries: FILES.map((name) => entries[name]),
  };
  const parts = FILES.map((name) => [name, prover.part(image.packs[name], parcel)]);
  return {
    product,
    key: fromHex(image.key),
    origin: recorded
      ? { tag: "Recorded", values: undefined }
      : { tag: "Signed", values: [receipt] },
    ...Object.fromEntries(parts),
  };
}

/** Identifier of a signing key in the reader: the SHA-256 of its modulus, in hexadecimal. */
export async function keyId(prover, certificate) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", prover.modulus(certificate))));
}

/**
 * Proves a key of Copernicus to the reader. Anyone can do it: the contract checks that one of its
 * two authorities issued the certificate.
 *
 * @param fetchIssuer downloads the certificate of the authority that issued this one
 */
export async function addCertificate(reader, certificate, fetchIssuer) {
  const add = (intermediate) => reader.send("add_certificate", { certificate, intermediate });
  try {
    return await add(undefined);
  } catch (error) {
    if (error.reason !== "UnknownAuthority") throw error;
    // The issuer may be an authority that a pinned one vouches for.
    return add(await fetchIssuer());
  }
}

/** Reads the bits of an observation: one boolean per pixel, row by row. */
export function readBits(bytes, count) {
  return Array.from({ length: count }, (_, i) => ((bytes[i >> 3] >> (7 - (i & 7))) & 1) === 1);
}

export function fromHex(text) {
  return Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));
}

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
