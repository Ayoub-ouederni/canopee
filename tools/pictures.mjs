/** Real pictures for the contract: from public servers to evidence that a transaction can carry. */
import { buildEvidence, fromHex, keyId, toHex } from "../sdk/evidence.js";
import { dayOf } from "../sdk/copernicus.js";
import { FILES } from "../sdk/prover.js";
import { fetchFiles, fetchIssuer, fetchReceipt, prover } from "./copernicus.mjs";

/** Above this size, in bytes, the receipt of a picture goes in a transaction of its own. */
const HEAVY = 80_000;

/** Downloads a picture, checks it, and cuts out the pieces that show a parcel. */
export async function openPicture(product, parcel) {
  prover.check(parcel);
  const receipt = await fetchReceipt(product);
  const files = await fetchFiles(product, receipt);
  const cut = (name) => [name, prover.cutFile(name, files[name], [parcel])];
  const packs = Object.fromEntries(FILES.map(cut));
  const key = await keyId(prover, receipt.certificate);
  return { product, day: dayOf(product), key, ...receipt, packs, parcel };
}

/** What this computer reads in a picture, with the same code as the contract. */
export function look({ packs, parcel }) {
  return prover.look(packs, parcel);
}

/**
 * Evidence for a picture, ready for the contracts. If the reader does not know the key of the
 * picture yet, or if everything does not fit in one transaction, this first teaches it to the
 * reader, with the account that `sender()` opens. Anyone can do it: the reader checks signatures.
 */
export async function prepare(picture, contracts, sender) {
  const { product, key, certificate, parcel } = picture;
  const { reader } = contracts;
  const id = fromHex(key);
  if (!(await reader.simulate("key", { id })).result) {
    console.log("The reader does not know the key of this picture yet. Adding its certificate…");
    await addCertificate((await sender()).reader, certificate);
  }
  const { result: recorded } = await reader.simulate("is_recorded", { product, key: id });
  const evidence = buildEvidence(prover, picture, parcel, recorded);
  const size = FILES.reduce((sum, name) => sum + evidence[name].data.length, 0);
  if (recorded || size < HEAVY) return evidence;

  // One pixel is enough to have the receipt checked.
  const pixel = { ...parcel, width: 1, height: 1 };
  const small = buildEvidence(prover, picture, pixel);
  const { hash } = await (
    await sender()
  ).reader.send("observe", { evidence: small, parcel: pixel });
  console.log(`Receipt of ${dayOf(product)} checked\n  ${hash}`);
  return buildEvidence(prover, picture, parcel, true);
}

/** Proves a key of Copernicus to the reader. Returns its identifier. */
export async function addCertificate(reader, certificate) {
  const add = (intermediate) => reader.send("add_certificate", { certificate, intermediate });
  let sent;
  try {
    sent = await add(undefined);
  } catch (error) {
    if (error.reason !== "UnknownAuthority") throw error;
    // The certificate may come from an authority that a pinned one vouches for.
    const intermediate = await fetchIssuer(certificate);
    if (!intermediate) throw error;
    sent = await add(intermediate);
  }
  console.log(`Key ${toHex(sent.result).slice(0, 8)}… added\n  ${sent.hash}`);
  return sent;
}
