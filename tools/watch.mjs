/**
 * Watches the land of agreements: finds the photos that nobody showed yet, tells what each one would
 * change, and asks the radar when clouds hide the forest. Run it every day, by hand or by itself:
 * see `.github/workflows/watch.yml`.
 *
 *   npm run watch -- --agreement <identifier> [--send] [--days 40] [--identity name]
 *
 * With `--send`, it brings what changes something: a loss, which earns the bounty for the account of
 * this computer, an answer to a false alarm, or a proof that the forest stands. When the time to
 * answer is over, it moves the money. Without `--agreement`, it watches those of
 * `deployments/watched.json`. It looks at the photos of the last `--days`, because each complete
 * photo weighs about 10 MB.
 */
import { daysAfter, isSameSeason } from "../sdk/copernicus.js";
import { fromHex, readBits } from "../sdk/evidence.js";
import { ANSWER_DAYS, judge, PROOF_DAYS, STANDING } from "../sdk/rule.js";
import { search } from "./copernicus.mjs";
import { cutPhoto, look, openPhoto } from "./pictures.mjs";
import { sketchChange } from "./radar.mjs";
import { listRadar, showPhoto, showRadar } from "./show.mjs";
import {
  agreementOf,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  plotsOf,
  readJson,
} from "./stellar.mjs";

/** Above this share of clouds over the whole photo, in percent, the land is rarely visible. */
const CLOUDS = 80;
/** Comparisons to try on the radar for a parcel in one run, the latest first. */
const TRIES = 3;

const send = process.argv.includes("--send");
const span = Number(option("days") ?? 40);
const contracts = openContracts(
  readJson("deployments/testnet.json"),
  await network(),
  await openAccount(),
);
const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
const ids = option("agreement") ? [option("agreement")] : readJson("deployments/watched.json");
for (const id of ids) await watch(fromHex(id));

async function watch(id) {
  const { terms, seen_on } = await agreementOf(contracts, id);
  await describe(contracts, id);
  const [first, last] = [String(terms.first_day), String(terms.last_day)];
  const until = daysAfter(last, ANSWER_DAYS);
  const agreement = { id, terms, seasons: seen_on.map(String), first, last, until };
  if (today < first) return console.log(`\nThe period starts on ${first}.`);

  const useful = [...(await watchPhotos(agreement)), ...(await watchRadar(agreement))];
  for (const { index, what } of useful) {
    console.log(`Parcel ${index}: ${what}${send ? "" : ". Bring it with --send"}`);
  }
  if (send) for (const { bring } of useful) await attempt(bring);
  if (useful.length === 0) console.log("\nNothing to bring today.");
  await settle(agreement);
  if (send && useful.length > 0) await describe(contracts, id);
}

/** The photos of the last days that change something, the oldest first. */
async function watchPhotos({ id, terms, seasons, first, last, until }) {
  const oldest = daysAfter(today, -span);
  const from = first > oldest ? first : oldest;
  const to = until < today ? until : today;
  if (from > to) return [];
  const found = await search(terms.land[0], { date: `${from}-${to}`, clouds: CLOUDS });
  console.log(`\n${found.length || "No"} photos without too many clouds from ${from} to ${to}`);

  const useful = [];
  const plots = await openPlots(id, terms);
  for (const { product, day } of found.reverse()) {
    const waiting = plots.filter(
      ({ plot }) => !plot.sights.some((sight) => day === `${sight.day}`),
    );
    if (waiting.length === 0) continue;
    const photo = await openPhoto(product).catch((error) =>
      console.log(`${day}  ${error.message}`),
    );
    if (!photo) continue;
    const counts = { still: 0, gone: 0 };
    for (const { index, parcel, plot, report } of waiting) {
      const picture = cutPhoto(photo, parcel);
      const views = look(picture).map((pixel, i) => judge(plot.usual[i], pixel));
      for (const view of views) if (view in counts) counts[view]++;
      const inSeason = terms.evergreen || seasons.some((season) => isSameSeason(day, season));
      const canLose = inSeason && day <= last && Date.now() / 1000 < Number(report.losses_until);
      const what = changes({ plot, report, last }, day, views, canLose);
      if (!what) continue;
      const bring = () => showPhoto(contracts, id, index, picture);
      useful.push({ index, what: `the photo of ${day} ${what}`, bring });
    }
    console.log(`${day}  ${counts.still} pixels still there, ${counts.gone} gone`);
  }
  return useful;
}

/** What a photo would change for a parcel, or nothing. */
function changes({ plot, report, last }, day, views, canLose) {
  const [kept, lost] = [report.kept, report.lost].map((bits) => readBits(bits, views.length));
  const some = (view, test) => views.some((seen, i) => seen === view && test(i));
  if (canLose && some("gone", (i) => !lost[i])) return "shows a loss";
  const isAnswer = plot.sights.some(
    ({ day: loss }) => day > `${loss}` && day <= daysAfter(`${loss}`, ANSWER_DAYS),
  );
  if (isAnswer && some("still", (i) => lost[i])) return "answers a false alarm";
  const isProof = day >= daysAfter(last, 1 - PROOF_DAYS) && day <= daysAfter(last, ANSWER_DAYS);
  if (isProof && some("still", (i) => !kept[i] && !lost[i])) return "proves that forest stands";
  return undefined;
}

/** Passes of the radar that prove what no photo could. */
async function watchRadar({ id, terms, first, last, until }) {
  if (!terms.radar) return [];
  const useful = [];
  for (const { index, parcel, plot, report } of await openPlots(id, terms)) {
    const { lost, unseen } = report.outcome;
    const start = daysAfter(last, 1 - PROOF_DAYS);
    const spans = unseen > 0 ? [[start > first ? start : first, until]] : [];
    // A loss that a photo showed can be a false alarm too.
    if (lost > 0) {
      const loss = plot.sights.map(({ day }) => String(day)).at(-1);
      spans.push([daysAfter(loss, 1), daysAfter(loss, ANSWER_DAYS)]);
    }
    for (const [from, to] of spans.filter(([from]) => from <= today)) {
      const all = await listRadar(parcel, from, to, first);
      const choices = all.filter(({ passes }) => !plot.stood.includes(Number(passes[0].day)));
      const forest = [...plot.usual].map(Boolean);
      for (const choice of choices.reverse().slice(0, TRIES)) {
        const [{ day }] = choice.passes;
        const change = await sketchChange(choice, parcel, forest);
        console.log(`Radar from ${day}, parcel ${index}: change ${(change / 100).toFixed(2)} dB²`);
        if (!(change <= STANDING)) continue;
        const bring = () => showRadar(contracts, id, index, parcel, choice);
        useful.push({ index, what: `the radar from ${day} shows that the forest stands`, bring });
        break;
      }
    }
  }
  return useful;
}

/** Moves the money of the parcels whose time to answer is over. */
async function settle({ id, terms }) {
  const ready = (await openPlots(id, terms)).filter(
    ({ report }) => Number(report.settles_at) * 1000 < Date.now(),
  );
  if (ready.length === 0) return;
  console.log(`\nThe time to answer is over for ${ready.length} parcels: the money can move.`);
  for (let at = 0; send && at < ready.length; at += 10) {
    const plots = ready.slice(at, at + 10).map(({ index }) => index);
    const { hash } = await contracts.agreement.send("settle", { id, plots });
    console.log(`Moved\n  ${hash}`);
  }
}

async function openPlots(id, terms) {
  return (await plotsOf(contracts, id, terms.land)).filter(({ plot }) => !plot.settled);
}

/** One picture that the contract refuses must not stop the others. */
async function attempt(bring) {
  try {
    await bring();
  } catch (error) {
    if (!error.reason) throw error;
    console.log(`The contract refused: ${error.reason}`);
  }
}
