/** Real pictures for the contract: from public servers to evidence that a transaction can carry. */
import * as sdk from "../sdk/evidence.js";
import { dayOf } from "../sdk/copernicus.js";
import { FILES } from "../sdk/prover.js";
import { fetchFiles, fetchIssuer, fetchReceipt, prover } from "./copernicus.mjs";

/** Downloads a photo and checks it. */
export async function openPhoto(product) {
  const receipt = await fetchReceipt(product);
  const files = await fetchFiles(product, receipt);
  const key = await sdk.keyId(prover, receipt.certificate);
  return { product, day: dayOf(product), key, ...receipt, files };
}

/** Cuts out of an open photo the pieces that show a parcel. */
export function cutPhoto({ files, ...photo }, parcel) {
  prover.check(parcel);
  const cut = (name) => [name, prover.cutFile(name, files[name], [parcel])];
  return { ...photo, packs: Object.fromEntries(FILES.map(cut)), parcel };
}

export async function openPicture(product, parcel) {
  prover.check(parcel);
  return cutPhoto(await openPhoto(product), parcel);
}

/** What this computer reads in a picture, with the same code as the contract. */
export function look({ packs, parcel }) {
  return prover.look(packs, parcel);
}

/** Evidence for a picture, ready for the contract: see `prepare` in `sdk/evidence.js`. */
export function prepare(picture, contracts, sender) {
  return sdk.prepare(...what(picture, contracts, sender));
}

/** Has the contract read a picture, if nobody did yet: see `bring` in `sdk/evidence.js`. */
export function bring(picture, contracts, sender) {
  return sdk.bring(...what(picture, contracts, sender));
}

function what(picture, { reader }, sender) {
  const issuer = () => fetchIssuer(picture.certificate);
  return [prover, picture, picture.parcel, reader, sender, issuer, report(picture)];
}

/** Same for a radar image that `cutRadar` cut: see `bringRadar` in `sdk/evidence.js`. */
export function bringRadar(image, contracts, sender) {
  const issuer = () => fetchIssuer(image.certificate);
  return sdk.bringRadar(image, image.parcel, contracts, sender, issuer, report(image));
}

function report({ day }) {
  return (what, { hash, fee }) =>
    console.log(`${what} (${day})\n  ${hash}  ${(fee / 1e7).toFixed(2)} XLM`);
}
