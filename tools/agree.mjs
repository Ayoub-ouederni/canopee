/**
 * Creates an agreement about any forest on Earth, on the test network.
 *
 *   npm run agree -- --latitude -10.612 --longitude -64.837 --village G… \
 *     --from 20270101 --to 20271231 --amount 1000 [--advance 20] [--bounty 50] [--side 9] \
 *     [--answer-days 30] [--token C…] [--identity name]
 *
 * It looks for three clear pictures of different years where the land is a forest, has the contract
 * read them, then locks the money. The advance is a percentage. Without `--token`, the money is the
 * play money of the demo. The account of this computer pays, or the `--identity` of stellar-cli.
 */
import { Address } from "@stellar/stellar-sdk";
import { dayOf } from "../sdk/copernicus.js";
import { fromHex, toHex } from "../sdk/evidence.js";
import { cloudCover, findProducts } from "./copernicus.mjs";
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
  UNIT,
} from "./stellar.mjs";

const REFERENCES = 3;
/** The first full year of images. */
const FIRST_YEAR = 2017;
/** Complete images to try in a year before giving up on it. Each one weighs about 10 MB. */
const TRIES = 4;
const DAY = 86_400n;

const parcel = chosenParcel();
const village = option("village");
const [from, to] = [option("from"), option("to")];
const number = (name, usual) => Number(option(name) ?? usual);
const [amount, advance, bounty] = [number("amount"), number("advance", 20), number("bounty", 0)];
const numbers = [amount, advance, bounty, number("answer-days", 30)];
if (!parcel || !village || !/^\d{8}$/.test(from) || !/^\d{8}$/.test(to) || numbers.some(isNaN)) {
  stop(
    "Usage: npm run agree -- --latitude -10.612 --longitude -64.837 --village G… \\\n" +
      "  --from 20270101 --to 20271231 --amount 1000",
  );
}
try {
  Address.fromString(village);
} catch {
  stop(`${village} is not a Stellar address`);
}

const account = await openAccount();
const deployment = readJson("deployments/testnet.json");
const contracts = openContracts(deployment, await network(), account);
const { agreement, test_dollar } = contracts;
const { width, height } = parcel;
console.log(
  `Parcel of ${width} x ${height} pixels (${Math.round(width * height * 0.36)} hectares) in tile ${parcel.tile}, column ${parcel.column}, row ${parcel.row}`,
);

console.log("\nLooking for clear pictures of the forest, one per year:");
const references = [];
for (let year = Number(from.slice(0, 4)); year >= FIRST_YEAR; year--) {
  if (references.length === REFERENCES) break;
  const picture = await bestPicture(year);
  if (picture) references.push(picture);
}
if (references.length < REFERENCES) {
  stop("\nThe contract needs three years with a clear picture of a forest. Try another place.");
}

console.log("\nThe contract reads them:");
for (const picture of references) {
  const evidence = await prepare(picture, contracts, () => contracts);
  const { hash } = await agreement.send("record", { parcel, evidence: [evidence] });
  console.log(`${picture.day}\n  ${hash}`);
}

const token = option("token") ?? deployment.test_dollar.address;
if (token === deployment.test_dollar.address) {
  await test_dollar.send("mint", { to: account.publicKey(), amount: units(amount + bounty) });
}
const terms = {
  payer: account.publicKey(),
  beneficiary: village,
  token,
  parcel,
  references: references.map(({ product, key }) => ({ product, key: fromHex(key) })),
  first_day: Number(from),
  last_day: Number(to),
  amount: units(amount),
  advance_bps: Math.round(advance * 100),
  bounty: units(bounty),
  answer_time: BigInt(numbers[3]) * DAY,
  search_time: 60n * DAY,
};
const created = await agreement.send("create", { terms, nonce: BigInt(Date.now()) });
const id = toHex(created.result);
console.log(`\nMoney locked\n  ${created.hash}\n`);
await describe(contracts, created.result);
console.log(`
Bring a picture:   npm run look -- --agreement ${id} --day <yyyymmdd> --send
Move the money:    npm run settle -- --agreement ${id}`);

/** The first clear picture of the year, among the least cloudy, on which the parcel is a forest. */
async function bestPicture(year) {
  const products = (await findProducts(parcel.tile, String(year))).filter(
    (product) => dayOf(product) < from && isGrowing(Number(product.slice(15, 17))),
  );
  const covers = new Map();
  for (let i = 0; i < products.length; i += 12) {
    const some = products.slice(i, i + 12);
    const found = await Promise.all(some.map((product) => cloudCover(product).catch(() => 100)));
    some.forEach((product, j) => covers.set(product, found[j]));
  }
  const best = products.toSorted((a, b) => covers.get(a) - covers.get(b)).slice(0, TRIES);
  for (const product of best) {
    const picture = await openPicture(product, parcel).catch((error) => {
      console.log(`${dayOf(product)}  ${error.message}`);
    });
    if (!picture) continue;
    const pixels = look(picture);
    const share = (test) => Math.round((100 * pixels.filter(test).length) / pixels.length);
    const [clear, forest] = [share((p) => p.clear), share((p) => p.clear && p.forest)];
    const good = pixels.filter((p) => p.clear && p.forest).length >= 0.97 * pixels.length;
    console.log(`${dayOf(product)}  ${clear} % clear, ${forest} % forest${good ? "  kept" : ""}`);
    if (good) return picture;
  }
}

/** Leaves fall in winter far from the equator: a true forest then looks like bare land. */
function isGrowing(month) {
  const latitude = tileLatitude();
  if (Math.abs(latitude) < 24) return true;
  return latitude > 0 ? month >= 5 && month <= 9 : month >= 11 || month <= 3;
}

/** Middle of the band of 8 degrees that gives a tile its letter. */
function tileLatitude() {
  return "CDEFGHJKLMNPQRSTUVWX".indexOf(parcel.tile[2]) * 8 - 76;
}

function units(sum) {
  return BigInt(Math.round(sum * 100)) * (UNIT / 100n);
}
