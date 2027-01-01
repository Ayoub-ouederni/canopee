/** Builds the arguments that the contracts expect, from receipts and packs. */
import { FILES, readReceipt } from "./prover.js";

/** Above this size, in bytes, the receipt of a picture goes in a transaction of its own. */
const HEAVY = 80_000;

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

/**
 * Evidence for some lines of one band of a radar image.
 *
 * @param image `{ product, key, message, signature, entries, bands }`: see `openRadar` in
 *   `tools/radar.mjs`
 * @param part `{ first_line, lines, image }`: one of the parts of this band
 */
export function buildRadarEvidence(image, band, part, recorded = false) {
  const { product, key, message, signature, entries } = image;
  const { window, gains, calibration } = image.bands[band];
  return {
    product,
    key: fromHex(key),
    origin: recorded
      ? { tag: "Recorded", values: undefined }
      : { tag: "Signed", values: [{ message, signature, entries }] },
    band: { tag: band === "vh" ? "Vh" : "Vv", values: undefined },
    window,
    ...part,
    calibration,
    gains,
  };
}

/** A picture as the contracts call it: its name and the key that signed it. */
export function pictureOf({ product, key }) {
  return { product, key: fromHex(key) };
}

/** Bytes of images and hashes in some evidence. The receipt adds up to 21 KB. */
export function weigh(evidence) {
  const parts = FILES.map((name) => evidence[name]);
  return parts.reduce((sum, { data, siblings }) => sum + data.length + siblings.length, 0);
}

/**
 * Evidence that the reader will accept in one transaction. If it does not know the key of the
 * picture yet, or if everything does not fit in one transaction, this first teaches it to the
 * reader. Anyone can do it: the reader checks signatures.
 *
 * @param prover a loaded `Prover`
 * @param picture what `buildEvidence` needs, with its `product` and the `certificate` of its key
 * @param reader the contract that reads photos
 * @param sender opens the same contracts with an account that can pay, if there is something to send
 * @param fetchIssuer downloads the certificate of the authority that issued the one of the picture
 * @param {(what: string, sent: { hash: string, fee: number }) => void} report is told about each
 *   transaction
 */
export async function prepare(prover, picture, parcel, reader, sender, fetchIssuer, report) {
  await bringKey(picture, reader, sender, fetchIssuer, report);
  const { result: recorded } = await reader.simulate("is_recorded", pictureOf(picture));
  const evidence = buildEvidence(prover, picture, parcel, recorded);
  if (recorded || weigh(evidence) < HEAVY) return evidence;

  // One pixel is enough to have the receipt checked.
  const pixel = { ...parcel, width: 1, height: 1 };
  const small = buildEvidence(prover, picture, pixel);
  const sent = await (await sender()).reader.send("read", { evidence: small, parcel: pixel });
  report("Receipt checked", sent);
  return buildEvidence(prover, picture, parcel, true);
}

/**
 * Has the contract read a photo of a parcel, unless someone already did in the last days. Anyone can
 * do it. The contract then remembers what it saw for a month, and any agreement can use it. Takes
 * the same as `prepare`.
 */
export async function bring(prover, picture, parcel, reader, sender, fetchIssuer, report) {
  const land = [parcel];
  const { result } = await reader.simulate("seen", { land, pictures: [pictureOf(picture)] });
  if (result[0]) return;
  const evidence = await prepare(prover, picture, parcel, reader, sender, fetchIssuer, report);
  report("Photo read", await (await sender()).reader.send("read", { evidence, parcel }));
}

/**
 * Has the contract read the two bands of a radar image of a parcel: at least one transaction each.
 * What someone already read in the last days is not sent again.
 *
 * @param image what `buildRadarEvidence` needs, with the `certificate` of its key
 * @param {{ reader, radar }} contracts the two readers: the first one knows the keys
 */
export async function bringRadar(image, parcel, contracts, sender, fetchIssuer, report) {
  const { reader, radar } = contracts;
  const picture = pictureOf(image);
  for (const [band, { parts }] of Object.entries(image.bands)) {
    const tag = band === "vh" ? "Vh" : "Vv";
    const { result } = await radar.simulate("level", { parcel, picture, band: { tag } });
    if (result) continue;
    await bringKey(image, reader, sender, fetchIssuer, report);
    let { result: recorded } = await radar.simulate("is_recorded", picture);
    for (const part of parts) {
      const evidence = buildRadarEvidence(image, band, part, recorded);
      const sent = await (await sender()).radar.send("read", { evidence, parcel });
      report(`Radar read, ${tag.toUpperCase()}`, sent);
      recorded = true;
    }
  }
}

/** Teaches the key of a picture to the reader, if it is new. */
async function bringKey({ key, certificate }, reader, sender, fetchIssuer, report) {
  const { result } = await reader.simulate("key", { id: fromHex(key) });
  if (result) return;
  const sent = await addCertificate((await sender()).reader, certificate, fetchIssuer);
  report("New key of Copernicus added", sent);
}

/** Identifier of a signing key in the reader: the SHA-256 of its modulus, in hexadecimal. */
export async function keyId(prover, certificate) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", prover.modulus(certificate))));
}

/**
 * Proves a key of Copernicus to the reader. Anyone can do it: the contract checks that one of its
 * pinned authorities issued the certificate.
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

/** Reads bits of the contracts: one boolean per pixel, row by row. */
export function readBits(bytes, count) {
  return Array.from({ length: count }, (_, i) => ((bytes[i >> 3] >> (7 - (i & 7))) & 1) === 1);
}

export function fromHex(text) {
  return Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));
}

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
