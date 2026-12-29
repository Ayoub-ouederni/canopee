/**
 * Fills `data/images` and `data/radar` from the original files: for each image, the signed receipt
 * and the pieces that show the places of the demo. Run it again to check that nobody altered them.
 *
 * The radar images weigh 1.7 GB each, and are downloaded only the first time: see `openRadar`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dayOf, tileOf } from "../sdk/copernicus.js";
import { keyId } from "../sdk/evidence.js";
import { FILES } from "../sdk/prover.js";
import { BANDS, packBand } from "../sdk/radar.js";
import { fetchFiles, fetchReceipt, prover, root } from "./copernicus.mjs";
import { cutRadar, openRadar } from "./radar.mjs";

const { areas, images, radar, parcels } = JSON.parse(
  fs.readFileSync(path.join(root, "data/demo.json")),
);

const photos = [];
for (const product of images) {
  const receipt = await fetchReceipt(product);
  const files = await fetchFiles(product, receipt);
  const shown = areas.filter(({ tile }) => tile === tileOf(product));
  const packs = FILES.map((name) => [`${name}.pack`, prover.cutFile(name, files[name], shown)]);
  photos.push(await write("images", { product, day: dayOf(product), ...receipt }, packs));
}
writeIndex("images", photos);

const echoes = [];
for (const product of [...radar.references, ...radar.passes]) {
  const image = await openRadar(product);
  const packs = [];
  for (const id of radar.parcels) {
    const { area, column, row, width, height } = parcels.find((parcel) => parcel.id === id);
    const { tile } = areas.find(({ name }) => name === area);
    const { bands } = await cutRadar(image, { tile, column, row, width, height });
    packs.push(...BANDS.map((band) => [`${id}-${band}.pack`, packBand(bands[band])]));
  }
  echoes.push({ ...(await write("radar", image, packs)), entries: image.entries });
}
writeIndex("radar", echoes);

/** Writes the receipt and the pieces of an image, and returns its line in the index. */
async function write(kind, { product, day, message, signature, certificate }, packs) {
  const folder = path.join(root, "data", kind, day);
  fs.mkdirSync(folder, { recursive: true });
  let size = 0;
  for (const [name, data] of [["receipt.txt", message], ["receipt.sig", signature], ...packs]) {
    fs.writeFileSync(path.join(folder, name), data);
    size += data.length;
  }
  const { raw, validFrom } = new crypto.X509Certificate(certificate);
  const file = `copernicus-${new Date(validFrom).toISOString().slice(0, 10)}.der`;
  fs.writeFileSync(path.join(root, "data/certificates", file), raw);
  console.log(`${product}  ${Math.round(size / 1024)} KB`);
  return { day, product, key: await keyId(prover, raw), certificate: file };
}

function writeIndex(kind, list) {
  const file = path.join(root, "data", kind, "index.json");
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
}
