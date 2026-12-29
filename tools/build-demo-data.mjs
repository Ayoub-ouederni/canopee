/**
 * Fills `data/images` from the original files: for each image, the signed receipt and the pieces
 * that cover the demo areas. Run it again to check that the committed data was not altered.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keyId } from "../sdk/evidence.js";
import { FILES } from "../sdk/prover.js";
import { fetchFiles, fetchReceipt, prover, root } from "./copernicus.mjs";

const { areas, images } = JSON.parse(fs.readFileSync(path.join(root, "data/demo.json")));
const index = [];

for (const product of images) {
  const receipt = await fetchReceipt(product);
  const files = await fetchFiles(product, receipt);
  const folder = path.join(root, "data/images", product.slice(11, 19));
  fs.mkdirSync(folder, { recursive: true });
  const outputs = { "receipt.txt": receipt.message, "receipt.sig": receipt.signature };
  for (const name of FILES) outputs[`${name}.pack`] = prover.cutFile(name, files[name], areas);
  let size = 0;
  for (const [name, data] of Object.entries(outputs)) {
    fs.writeFileSync(path.join(folder, name), data);
    size += data.length;
  }
  const certificate = new crypto.X509Certificate(receipt.certificate);
  const start = new Date(certificate.validFrom).toISOString().slice(0, 10);
  const file = `copernicus-${start}.der`;
  fs.writeFileSync(path.join(root, "data/certificates", file), certificate.raw);
  const day = product.slice(11, 19);
  index.push({ day, product, key: await keyId(prover, certificate.raw), certificate: file });
  console.log(`${product}  ${Math.round(size / 1024)} KB`);
}
fs.writeFileSync(path.join(root, "data/images/index.json"), `${JSON.stringify(index, null, 2)}\n`);
