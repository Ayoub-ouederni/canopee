/**
 * Watches the land of an agreement: finds the pictures that nobody showed yet, asks the contract
 * what each one would change, and tells what to do. Run it every few days, by hand or with cron.
 *
 *   npm run watch -- --agreement <identifier> [--send] [--identity name]
 *
 * With `--send`, it brings the picture that changes something: one that shows a loss, which earns
 * the bounty for the account of this computer, or one that answers a false alarm. When the time to
 * answer is over, it moves the money.
 */
import { dayOf, daysAfter, isSameSeason } from "../sdk/copernicus.js";
import { fromHex } from "../sdk/evidence.js";
import { search } from "./copernicus.mjs";
import { openPicture, prepare } from "./pictures.mjs";
import {
  agreementOf,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  readJson,
  stop,
} from "./stellar.mjs";

/** Complete pictures to open in one run, the latest first. Each one weighs about 10 MB. */
const LIMIT = 6;
/** Above this share of clouds over the whole image, in percent, the land is rarely visible. */
const CLOUDS = 80;
const ANSWER_DAYS = 30;
const [WAITING, STANDING, ALERT] = [0, 1, 2];

if (!option("agreement")) stop("Usage: npm run watch -- --agreement <identifier> [--send]");
const id = fromHex(option("agreement"));
const send = process.argv.includes("--send");
const contracts = openContracts(
  readJson("deployments/testnet.json"),
  await network(),
  await openAccount(),
);
const { agreement } = contracts;
const { terms, status, verdicts } = await agreementOf(contracts, id);
await describe(contracts, id);
if (status > ALERT) process.exit();

const { result: end } = await agreement.simulate("takes_effect", { id });
if (Number(end) * 1000 < Date.now()) {
  console.log("\nThe time to answer is over: the money can move.");
  if (!send) stop(`Move it: npm run settle -- --agreement ${option("agreement")}`);
  const { hash } = await agreement.send("settle", { id });
  console.log(`Moved\n  ${hash}\n`);
  await describe(contracts, id);
  process.exit();
}

// During an alert, only a picture of the days after the loss can change something.
const last = String(verdicts.at(-1)?.acquired_on);
const [first, until] =
  status === ALERT
    ? [daysAfter(last, 1), daysAfter(last, ANSWER_DAYS)]
    : [String(terms.first_day), String(terms.last_day)];
const shown = new Set(verdicts.map((verdict) => String(verdict.acquired_on)));
const found = await search(terms.parcel, { date: `${first}-${until}`, clouds: CLOUDS });
// When a picture already shows the forest, only a loss changes something, and it has its season.
const seasons = terms.references.map(({ product }) => dayOf(product));
const counts = (day) => status !== STANDING || seasons.some((season) => isSameSeason(day, season));
const pictures = found.filter(({ day }) => !shown.has(day) && counts(day)).slice(0, LIMIT);
console.log(`\n${pictures.length || "No"} new pictures from ${first} to ${until}`);

let useful;
for (const { product, day } of pictures) {
  const seen = await ask(product);
  console.log(`${day}  ${seen.text}`);
  if (seen.changes && !useful) useful = { day, ...seen };
}
if (!useful) {
  console.log("\nNothing to bring today.");
} else if (send) {
  const sent = await agreement.send("submit", useful.call);
  console.log(`\nBrought the picture of ${useful.day}\n  ${sent.hash}\n`);
  await describe(contracts, id);
} else {
  console.log(`\nThe picture of ${useful.day} changes something. Bring it with --send.`);
}

/** What the contract would say about a picture. Nothing is sent. */
async function ask(product) {
  try {
    const picture = await openPicture(product, terms.parcel);
    const evidence = await prepare(picture, contracts, () => contracts);
    const call = { id, evidence, reporter: agreement.keypair.publicKey() };
    const { forest, expected, is_standing } = (await agreement.simulate("submit", call)).result;
    const text = `${forest} of ${expected} pixels are forest: ${is_standing ? "standing" : "lost"}`;
    const changes = status === WAITING || (status === STANDING) !== is_standing;
    return { text, changes, call };
  } catch (error) {
    const words = {
      NoDecision: "too many clouds",
      OutOfSeason: "trees may be bare in this season",
    };
    return { text: words[error.reason] ?? error.reason ?? error.message, changes: false };
  }
}
