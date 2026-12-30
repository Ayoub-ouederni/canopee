/**
 * Creates an agreement about any forest on Earth, on the test network.
 *
 *   npm run agree -- --latitude -10.612 --longitude -64.837 --village G… \
 *     --from 20270101 --to 20271231 --amount 1000 [--advance 20] [--bounty 50] [--side 9] \
 *     [--answer-days 30] [--evergreen] [--radar] [--token C…] [--identity name] [--watch <place>]
 *
 * `--side` is the width of the land, in pixels of 60 m: a large one is cut into several parcels, and
 * those that are not a forest are left out. One agreement covers up to 10,000 hectares.
 *
 * The command looks for three clear photos of different years where the land is a forest, has the
 * contract read them, then locks the money. If the trees lose their leaves in some months, the
 * contract wants one of these photos within 30 days of the date of `--to`, so that a loss can still
 * be shown at the end. `--evergreen` says that they never do, and then a loss counts all year long.
 * `--radar` lets the radar prove that the forest stands when clouds hide it.
 *
 * The advance is a percentage. Without `--token`, the money is the play money of the demo. The
 * account of this computer pays, or the `--identity` of stellar-cli. `--watch` adds the agreement to
 * `deployments/watched.json`, with the name of its place: the daily robot and the page follow it.
 */
import { Address } from "@stellar/stellar-sdk";
import { daysAfter, daysBetween, isSameSeason } from "../sdk/copernicus.js";
import { pictureOf, toHex } from "../sdk/evidence.js";
import { hasLeaves, isMidSeason, middle, radarShift, split } from "../sdk/place.js";
import { countProofs } from "../sdk/plan.js";
import { FOREST, usualOf } from "../sdk/rule.js";
import { json, prover, search } from "./copernicus.mjs";
import { bring, cutPhoto, openPhoto } from "./pictures.mjs";
import {
  chosenLand,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  readJson,
  stop,
  UNIT,
  writeJson,
} from "./stellar.mjs";

const REFERENCES = 3;
/** The first full year of images. */
const FIRST_YEAR = 2017;
/** The latest reference is at most this number of days older than the period. */
const FRESH = 400;
/** Complete photos to try in a year before giving up on it. Each one weighs about 10 MB. */
const TRIES = 4;
/** Share of clouds over the whole photo, in percent, under which the land is often visible. */
const CLEAR = 20;
/** Photos with few clouds that should be enough to see the whole land at the end of the period. */
const PROOFS = 4;
/** Largest number of parcels of an agreement. */
const PARCELS = 50;
/** Above this distance, in metres, the radar looks at another piece of forest than the photos. */
const ASIDE = 180;
const DAY = 86_400n;

const evergreen = process.argv.includes("--evergreen");
const radar = process.argv.includes("--radar");
const land = await chosenLand();
const village = option("village");
const [from, to] = [option("from"), option("to")];
const number = (name, usual) => Number(option(name) ?? usual);
const [amount, advance, bounty] = [number("amount"), number("advance", 20), number("bounty", 0)];
const numbers = [amount, advance, bounty, number("answer-days", 30)];
if (!land || !village || !/^\d{8}$/.test(from) || !/^\d{8}$/.test(to) || numbers.some(isNaN)) {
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

const { latitude } = middle(land);
if (!evergreen && !hasLeaves(latitude, to)) {
  const leaves = latitude > 0 ? "May to September" : "November to March";
  stop(
    `Trees can be bare on ${to}, and the contract could not tell a loss from the winter.\n` +
      `End the period when they have leaves: ${leaves}.`,
  );
}
const parcels = split(land);
if (parcels.length > PARCELS)
  stop(`This land needs ${parcels.length} parcels, more than ${PARCELS}`);
if (radar) {
  const shift = await radarShift(land, json);
  console.log(`On the radar, the hills around may move this land by ${shift} m at most.`);
  if (shift > ASIDE) stop("That is too much: leave out --radar, or choose flatter land.");
}

const account = await openAccount();
const deployment = readJson("deployments/testnet.json");
const contracts = openContracts(deployment, await network(), account);
const { agreement, test_dollar } = contracts;
console.log(
  `Land of ${land.width} x ${land.height} pixels (${hectares([land])} hectares) in tile ${land.tile}, column ${land.column}, row ${land.row}`,
);

await warnOfClouds();

console.log("\nLooking for clear photos of the forest, one per year:");
const references = [];
for (let year = Number(from.slice(0, 4)); year >= FIRST_YEAR; year--) {
  if (references.length === REFERENCES) break;
  const photo = await bestPhoto(year);
  if (photo) references.push(photo);
}
if (references.length < REFERENCES) {
  stop(
    "\nThe contract needs clear photos of a forest from three years, the latest at most\n" +
      `${FRESH} days before ${from}` +
      (evergreen ? "" : `, and one at most 30 days from the date of ${to}`) +
      ". Try another place, or other dates.",
  );
}

// Each parcel must be a forest on all three photos.
const forests = parcels.filter((parcel) => {
  const usual = usualOf(references.map((photo) => look(photo, parcel)));
  return usual.filter(Boolean).length >= 0.9 * usual.length;
});
if (forests.length === 0) stop("\nNo part of this land is a forest on all these photos.");
console.log(
  `\n${forests.length} of ${parcels.length} parcels are a forest: ${hectares(forests)} hectares`,
);
if (!evergreen) {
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
}

console.log("\nThe contract reads them:");
for (const photo of references) {
  for (const parcel of forests) await bring(cutPhoto(photo, parcel), contracts, () => contracts);
}

const token = option("token") ?? deployment.test_dollar.address;
if (token === deployment.test_dollar.address) {
  await test_dollar.send("mint", { to: account.publicKey(), amount: units(amount + bounty) });
}
const terms = {
  payer: account.publicKey(),
  beneficiary: village,
  token,
  land: forests,
  references: references.map(pictureOf),
  first_day: Number(from),
  last_day: Number(to),
  evergreen,
  amount: units(amount),
  advance_bps: Math.round(advance * 100),
  bounty: units(bounty),
  answer_time: BigInt(numbers[3]) * DAY,
  radar,
  despite_losses: false,
};
const created = await agreement.send("create", { terms, nonce: BigInt(Date.now()) });
const id = toHex(created.result);
console.log(`\nMoney locked\n  ${created.hash}\n`);
if (option("watch")) {
  const file = "deployments/watched.json";
  const steps = [{ kind: "create", transaction: created.hash }];
  writeJson(file, [...readJson(file), { agreement: id, place: option("watch"), steps }]);
}
await describe(contracts, created.result);
console.log(`
Watch it:          npm run watch -- --agreement ${id} --send
Bring a photo:     npm run look -- --agreement ${id} --plot 0 --day <yyyymmdd> --send
Move the money:    npm run settle -- --agreement ${id}`);

/** Says if clouds usually hide this land at the end of the period, and when it should end instead. */
async function warnOfClouds() {
  const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const date = `${daysAfter(today, -365)}-${today}`;
  const days = (await search(land, { date, clouds: CLEAR, limit: 300 })).map(({ day }) => day);
  const ends = Array.from(
    { length: 12 },
    (_, month) => `2027${String(month + 1).padStart(2, 0)}28`,
  );
  const possible = ends.filter((end) => evergreen || hasLeaves(latitude, end));
  const [count, ...counts] = countProofs(days, [to, ...possible]);
  const best = Math.max(...counts);
  if (count >= PROOFS || best <= count) return;
  const month = new Date(2027, possible[counts.indexOf(best)].slice(4, 6) - 1).toLocaleString(
    "en",
    {
      month: "long",
    },
  );
  console.log(
    `\nClouds may hide this forest at the end of the period: last year, ${count} photos of that season\n` +
      `had few clouds. With a period that ends in ${month}, there would be ${best}.`,
  );
}

/**
 * The first clear photo of the year, among the least cloudy, that shows a forest. If trees lose their
 * leaves, each reference opens a season during which a loss counts: the season of the last day comes
 * first, because the contract asks for it, then the seasons that are not open yet.
 */
async function bestPhoto(year) {
  const isOpen = (day) => references.some((known) => isSameSeason(day, known.day));
  const isEnd = ({ day }) => isSameSeason(to, day);
  const isLast = references.length === REFERENCES - 1;
  const images = await search(land, { date: String(year), clearest: true });
  const good = images.filter(
    ({ day }) =>
      day < from &&
      (references.length > 0 || daysBetween(day, from) <= FRESH) &&
      (evergreen || isMidSeason(latitude, day)),
  );
  const useful = evergreen || isOpen(to) || !isLast ? good : good.filter(isEnd);
  const isFirst = (image) =>
    !evergreen && image.clouds < CLEAR && (isOpen(to) ? !isOpen(image.day) : isEnd(image));
  const order = [...useful.filter(isFirst), ...useful.filter((image) => !isFirst(image))];
  for (const { product, day } of order.slice(0, TRIES)) {
    const photo = await openPhoto(product).catch((error) => {
      console.log(`${day}  ${error.message}`);
    });
    if (!photo) continue;
    const pixels = parcels.flatMap((parcel) => look(photo, parcel));
    const share = (test) => Math.round((100 * pixels.filter(test).length) / pixels.length);
    const [clear, forest] = [share((p) => p.clear), share((p) => p.clear && p.index >= FOREST)];
    // A large land has clearings and rivers. A small one must be a forest from side to side.
    const kept = clear >= 97 && (parcels.length > 1 ? forest > 0 : forest >= 95);
    console.log(`${day}  ${clear} % clear, ${forest} % forest${kept ? "  kept" : ""}`);
    if (kept) return photo;
  }
}

/** What this computer reads in a photo. */
function look(photo, parcel) {
  return prover.look(cutPhoto(photo, parcel).packs, parcel);
}

function hectares(parcels) {
  const pixels = parcels.reduce((sum, { width, height }) => sum + width * height, 0);
  return Math.round(pixels * 0.36).toLocaleString("en");
}

function units(sum) {
  return BigInt(Math.round(sum * 100)) * (UNIT / 100n);
}
