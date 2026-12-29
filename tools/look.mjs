/**
 * Shows what the contract sees in any place on Earth: it fetches the signed receipt and the image
 * from public servers, prepares the evidence, and asks the contract on the test network.
 *
 *   npm run look -- --latitude -10.6235 --longitude -64.8383 --day 20260822 [--side 9]
 *   npm run look -- --tile 20LKP --column 1644 --row 1245 --day 20260822
 *
 * `--day` can be a month (`yyyymm`): the command then lists the images of that month.
 *
 * With `--agreement <identifier>`, it looks at the parcel of an agreement, or tells where the
 * agreement is if there is no `--day`. Add `--send` to bring the picture to that agreement: if it
 * proves a loss, the bounty goes to the account of this computer.
 */
import { fromHex, readBits } from "../sdk/evidence.js";
import { search } from "./copernicus.mjs";
import { look, openPicture, prepare } from "./pictures.mjs";
import {
  chosenParcel,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  readJson,
  stop,
} from "./stellar.mjs";

const USAGE = "Usage: npm run look -- --latitude -10.6235 --longitude -64.8383 --day 20260822";

const deployment = readJson("deployments/testnet.json");
const options = await network();
const contracts = openContracts(deployment, options);
let account;
/** Contracts with an account that can pay, opened only if a transaction is needed. */
const sender = async () => {
  account ??= await openAccount();
  return openContracts(deployment, options, account);
};

const id = option("agreement") && fromHex(option("agreement"));
const day = option("day");
if (id && !day) {
  await describe(contracts, id);
  process.exit();
}
const parcel = id ? (await agreementOf(id)).terms.parcel : chosenParcel();
if (!day || !parcel) stop(USAGE);

const found = await search(parcel, { date: day });
if (found.length === 0) {
  stop(`No image of this place for ${day}. Try a month, such as ${day.slice(0, 6)}.`);
}
if (day.length < 8) {
  console.log("Day        Clouds over the whole image");
  found.forEach(({ day, clouds }) => console.log(`${day}   ${Math.round(clouds)} %`));
  process.exit();
}

const { width, height } = parcel;
const [{ product }] = found;
if (found.length > 1) console.log(`${found.length} images on that day. This is the latest.`);
console.log(
  `${product}\nParcel of ${width} x ${height} pixels at column ${parcel.column}, row ${parcel.row}`,
);
const picture = await openPicture(product, parcel);
const evidence = await prepare(picture, contracts, sender);
const { result, call } = await contracts.reader.simulate("observe", { evidence, parcel });
const [clear, forest] = [result.clear, result.forest].map((bits) => readBits(bits, width * height));

const count = (test) => clear.filter((_, i) => test(i)).length;
const share = (part) => Math.round((100 * part) / clear.length);
const [seen, standing] = [count((i) => clear[i]), count((i) => clear[i] && forest[i])];
console.log(`\n${share(seen)} % clear, ${share(standing)} % clear and forest\n`);
const symbols = clear.map((isClear, i) => (isClear ? (forest[i] ? "##" : "..") : "~~"));
for (let row = 0; row < height; row++) {
  console.log(`  ${symbols.slice(row * width, (row + 1) * width).join("")}`);
}
console.log("\n## forest   .. no forest   ~~ cloud or shadow");
if (!id) {
  const good = standing >= 0.9 * clear.length;
  console.log(
    seen < 0.9 * clear.length
      ? "Too many clouds: this picture cannot decide anything."
      : `This picture ${good ? "can" : "cannot"} be a reference for an agreement (90 % is needed).`,
  );
}
const mismatch = look(picture).some(
  (pixel, i) => pixel.clear !== clear[i] || pixel.forest !== forest[i],
);
if (mismatch) stop("The contract and this computer disagree. Please report it.");
const { instructions } = call.simulationData.transactionData.resources;
console.log(`Read by the contract with ${Math.round(instructions / 1e6)} million instructions.`);

if (id && process.argv.includes("--send")) {
  const { agreement } = await sender();
  const reporter = account.publicKey();
  const sent = await agreement.send("submit", { id, evidence, reporter });
  const verdict = sent.result.is_standing ? "The forest stands" : "The forest is lost";
  console.log(`\nBrought to the agreement. ${verdict}.\n  ${sent.hash}\n`);
  await describe(contracts, id);
}

async function agreementOf(id) {
  const { result } = await contracts.agreement.simulate("agreement", { id });
  return result ?? stop("There is no such agreement");
}
