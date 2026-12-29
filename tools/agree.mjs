/**
 * Creates an agreement about any forest on Earth, on the test network.
 *
 *   npm run agree -- --latitude -10.612 --longitude -64.837 --village G… \
 *     --from 20270101 --to 20271231 --amount 1000 [--advance 20] [--bounty 50] [--side 9] \
 *     [--answer-days 30] [--token C…] [--identity name]
 *
 * It looks for three clear pictures of different years where the land is a forest, has the contract
 * read them, then locks the money. The contract wants one of them within 30 days of the date of
 * `--to`, so that a loss can still be shown at the end. The advance is a percentage. Without `--token`, the money is the
 * play money of the demo. The account of this computer pays, or the `--identity` of stellar-cli.
 */
import { Address } from "@stellar/stellar-sdk";
import { isSameSeason } from "../sdk/copernicus.js";
import { fromHex, toHex } from "../sdk/evidence.js";
import { hasLeaves, isMidSeason, middle } from "../sdk/place.js";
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
  UNIT,
} from "./stellar.mjs";

const REFERENCES = 3;
/** The first full year of images. */
const FIRST_YEAR = 2017;
/** Complete images to try in a year before giving up on it. Each one weighs about 10 MB. */
const TRIES = 4;
/** Share of clouds over the whole image, in percent, under which the land is often visible. */
const CLEAR = 20;
const DAY = 86_400n;

const parcel = await chosenParcel();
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

const { latitude } = middle(parcel);
if (!hasLeaves(latitude, to)) {
  const leaves = latitude > 0 ? "May to September" : "November to March";
  stop(
    `Trees can be bare on ${to}, and the contract could not tell a loss from the winter.\n` +
      `End the period when they have leaves: ${leaves}.`,
  );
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
  stop(
    "\nThe contract needs clear pictures of a forest from three years, one of them at most 30 days\n" +
      `from the date of ${to}. Try another place, or another end.`,
  );
}

const dates = references.map(({ day }) =>
  new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }),
);
console.log(
  `\nTrees may be bare at other times of the year, so a loss only counts\nat most 30 days before or after ${dates.join(", ")}, in any year.`,
);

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

/**
 * The first clear picture of the year, among the least cloudy, on which the parcel is a forest. Each
 * reference opens a season during which a loss counts. The season of the last day comes first,
 * because the contract asks for it, then the seasons that are not open yet.
 */
async function bestPicture(year) {
  const isOpen = (day) => references.some((known) => isSameSeason(day, known.day));
  const isEnd = ({ day }) => isSameSeason(to, day);
  const isLast = references.length === REFERENCES - 1;
  const images = await search(parcel, { date: String(year), clearest: true });
  const good = images.filter(({ day }) => day < from && isMidSeason(latitude, day));
  const useful = isOpen(to) || !isLast ? good : good.filter(isEnd);
  const isFirst = (image) =>
    image.clouds < CLEAR && (isOpen(to) ? !isOpen(image.day) : isEnd(image));
  const order = [...useful.filter(isFirst), ...useful.filter((image) => !isFirst(image))];
  for (const { product, day } of order.slice(0, TRIES)) {
    const picture = await openPicture(product, parcel).catch((error) => {
      console.log(`${day}  ${error.message}`);
    });
    if (!picture) continue;
    const pixels = look(picture);
    const share = (test) => Math.round((100 * pixels.filter(test).length) / pixels.length);
    const [clear, forest] = [share((p) => p.clear), share((p) => p.clear && p.forest)];
    const kept = pixels.filter((p) => p.clear && p.forest).length >= 0.97 * pixels.length;
    console.log(`${day}  ${clear} % clear, ${forest} % forest${kept ? "  kept" : ""}`);
    if (kept) return picture;
  }
}

function units(sum) {
  return BigInt(Math.round(sum * 100)) * (UNIT / 100n);
}
