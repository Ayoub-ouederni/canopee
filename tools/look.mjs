/**
 * Shows what the contract sees in any place on Earth: it fetches the signed receipt and the image
 * from public servers, prepares the evidence, and asks the contract on the test network.
 *
 *   npm run look -- --latitude -10.6235 --longitude -64.8383 --day 20260822 [--side 9]
 *   npm run look -- --tile 20LKP --column 1644 --row 1245 --day 20260822
 *
 * `--day` can be a month (`yyyymm`): the command then lists the images of that month.
 *
 * With `--agreement <identifier>`, it looks at the parcel of an agreement. Add `--send` to bring the
 * picture to that agreement: if it proves a loss, the bounty goes to the account of this computer.
 */
import crypto from "node:crypto";
import { buildEvidence, fromHex, readBits } from "../sdk/evidence.js";
import { locate } from "../sdk/place.js";
import { FILES } from "../sdk/prover.js";
import { fetchFiles, fetchReceipt, findProducts, keyId, prover } from "./copernicus.mjs";
import { network, openAccount, openContracts, option, readJson } from "./stellar.mjs";

const sending = process.argv.includes("--send");
const account = sending ? await openAccount() : undefined;
const contracts = openContracts(readJson("deployments/testnet.json"), await network(), account);
const id = option("agreement") && fromHex(option("agreement"));
const parcel = id ? await parcelOfAgreement() : chosenParcel();
const { width, height } = parcel;
const day = option("day");
if (!day || Object.values(parcel).some(Number.isNaN)) {
  console.error("Usage: npm run look -- --latitude -10.6235 --longitude -64.8383 --day 20260822");
  process.exit(1);
}

const products = await findProducts(parcel.tile, day);
if (products.length === 0) {
  console.error(
    `No image of tile ${parcel.tile} for ${day}. Try a month, such as ${day.slice(0, 6)}.`,
  );
  process.exit(1);
}
if (day.length < 8) {
  products.forEach((product) => console.log(product.slice(11, 19), product));
  process.exit();
}

const product = products.at(-1);
console.log(
  `${product}\nParcel of ${width} x ${height} pixels at column ${parcel.column}, row ${parcel.row}`,
);
const receipt = await fetchReceipt(product);
const files = await fetchFiles(product, receipt);
const packs = Object.fromEntries(
  FILES.map((name) => [name, prover.cutFile(name, files[name], [parcel])]),
);
const key = keyId(new crypto.X509Certificate(receipt.certificate));

const evidence = buildEvidence(prover, { ...receipt, key, packs }, parcel);
const { result, call } = await contracts.reader.simulate("observe", { evidence, parcel });
const [clear, forest] = [result.clear, result.forest].map((bits) => readBits(bits, width * height));
const share = (bits) => Math.round((100 * bits.filter(Boolean).length) / bits.length);
console.log(`\n${share(clear)} % clear, ${share(forest)} % forest\n`);
for (let row = 0; row < height; row++) {
  const pixel = (_, column) => {
    const at = row * width + column;
    return clear[at] ? (forest[at] ? "##" : "..") : "~~";
  };
  console.log(`  ${Array.from({ length: width }, pixel).join("")}`);
}
const { instructions } = call.simulationData.transactionData.resources;
console.log(
  `\n## forest   .. no forest   ~~ cloud\n${Math.round(instructions / 1e6)} million instructions`,
);

if (id && sending) {
  const reporter = account.publicKey();
  const sent = await contracts.agreement.send("submit", { id, evidence, reporter });
  console.log(
    `Brought to the agreement: ${sent.result.is_standing ? "standing" : "lost"}\n${sent.hash}`,
  );
}

async function parcelOfAgreement() {
  const { result } = await contracts.agreement.simulate("agreement", { id });
  if (!result) throw new Error("There is no such agreement");
  return result.terms.parcel;
}

function chosenParcel() {
  const side = Number(option("side") ?? 9);
  const place = option("tile")
    ? { tile: option("tile"), column: Number(option("column")), row: Number(option("row")) }
    : centred(locate(Number(option("latitude")), Number(option("longitude"))), side);
  return { ...place, width: side, height: side };
}

/** A parcel whose middle is at the given pixel, inside the image. */
function centred({ tile, column, row }, side) {
  const start = (at) => Math.min(Math.max(at - Math.floor(side / 2), 0), 1830 - side);
  return { tile, column: start(column), row: start(row) };
}
