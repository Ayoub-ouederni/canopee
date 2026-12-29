/** Real pictures for the contract: from public servers to evidence that a transaction can carry. */
import * as sdk from "../sdk/evidence.js";
import { dayOf } from "../sdk/copernicus.js";
import { FILES } from "../sdk/prover.js";
import { fetchFiles, fetchIssuer, fetchReceipt, prover } from "./copernicus.mjs";

/** Downloads a picture, checks it, and cuts out the pieces that show a parcel. */
export async function openPicture(product, parcel) {
  prover.check(parcel);
  const receipt = await fetchReceipt(product);
  const files = await fetchFiles(product, receipt);
  const cut = (name) => [name, prover.cutFile(name, files[name], [parcel])];
  const packs = Object.fromEntries(FILES.map(cut));
  const key = await sdk.keyId(prover, receipt.certificate);
  return { product, day: dayOf(product), key, ...receipt, packs, parcel };
}

/** What this computer reads in a picture, with the same code as the contract. */
export function look({ packs, parcel }) {
  return prover.look(packs, parcel);
}

/**
 * Evidence for a picture, ready for the contracts. This sends a transaction only if the reader has
 * something to learn first, with the contracts that `sender()` opens.
 */
export function prepare(picture, { reader }, sender) {
  const open = async () => (await sender()).reader;
  const issuer = () => fetchIssuer(picture.certificate);
  const report = (what, hash) => console.log(`${what} (${picture.day})\n  ${hash}`);
  return sdk.prepare(prover, picture, picture.parcel, reader, open, issuer, report);
}
