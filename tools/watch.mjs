/**
 * Watches the land of agreements: finds the photos that nobody showed yet, tells what each one would
 * change, and asks the radar when clouds hide the forest. Run it every day, by hand or by itself:
 * see `.github/workflows/watch.yml`.
 *
 *   npm run watch -- [--agreement <identifier>] [--send] [--days 40] [--reporter G…|payer] \
 *     [--identity name]
 *
 * With `--send`, it brings what changes something: a loss that lasts, which earns the bounty for the
 * account of this computer or `--reporter`, an answer to a false alarm, or a proof that the forest
 * stands. When the time to answer is over, it moves the money. Without `--agreement`, it watches those of
 * `deployments/watched.json`. It looks at the photos of the last `--days`, because each complete
 * photo weighs about 10 MB.
 */
import { daysAfter } from "../sdk/copernicus.js";
import { fromHex, readBits } from "../sdk/evidence.js";
import { planPhotos } from "../sdk/plan.js";
import { ANSWER_DAYS, judge, PROOF_DAYS, STANDING } from "../sdk/rule.js";
import { search } from "./copernicus.mjs";
import { cutPhoto, look, openPhoto } from "./pictures.mjs";
import { isOutlined, sketchChange } from "./radar.mjs";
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
/** Days before the end of the time to show a loss, when it is too late to wait for another photo. */
const CLOSING = 7;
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
const watched = readJson("deployments/watched.json").map(({ agreement }) => agreement);
const ids = option("agreement") ? [option("agreement")] : watched;
for (const id of ids) {
  try {
    await watch(fromHex(id));
  } catch (error) {
    // The other agreements must still be watched.
    console.error(error);
    process.exitCode = 1;
  }
  console.log();
}

async function watch(id) {
  const { terms, seen_on } = await agreementOf(contracts, id);
  await describe(contracts, id);
  const [first, last] = [String(terms.first_day), String(terms.last_day)];
  const until = daysAfter(last, ANSWER_DAYS);
  const agreement = { id, terms, seasons: seen_on.map(String), first, last, until };
  if (today < first) return console.log(`\nThe period starts on ${first}.`);

  const plans = await watchPhotos(agreement);
  if (terms.radar) await askRadar(agreement, plans);
  const pictures = plans.flatMap(({ pictures }) => pictures);
  for (const { index, what } of pictures) {
    console.log(`Parcel ${index}: ${what}${send ? "" : ". Bring it with --send"}`);
  }
  if (send) for (const { bring } of pictures) await attempt(bring);
  if (pictures.length === 0) console.log("\nNothing to bring today.");
  await settle(agreement);
  if (send && pictures.length > 0) await describe(contracts, id);
}

/** For each open parcel, the photos to bring, and the pixels that need another proof after them. */
async function watchPhotos({ id, terms, seasons, first, last, until }) {
  const plots = await openPlots(id, terms);
  const oldest = daysAfter(today, -span);
  const from = first > oldest ? first : oldest;
  const to = until < today ? until : today;
  const found =
    from > to ? [] : await search(terms.land[0], { date: `${from}-${to}`, clouds: CLOUDS });
  console.log(`\n${found.length || "No"} recent photos of the period without too many clouds`);

  const shots = plots.map(() => []);
  for (const { product, day } of found.reverse()) {
    const known = ({ plot }) => plot.sights.some((sight) => day === `${sight.day}`);
    if (plots.every(known)) continue;
    const photo = await openPhoto(product).catch((error) =>
      console.log(`${day}  ${error.message}`),
    );
    if (!photo) continue;
    const counts = { still: 0, gone: 0 };
    plots.forEach((opened, at) => {
      if (known(opened)) return;
      const picture = cutPhoto(photo, opened.parcel);
      const views = look(picture).map((pixel, i) => judge(opened.plot.usual[i], pixel));
      for (const view of views) if (view in counts) counts[view]++;
      // The pieces of a parcel are small, but the complete photo is not.
      if (views.some((view) => view === "still" || view === "gone")) {
        shots[at].push({ day, views, picture });
      }
    });
    console.log(`${day}  ${counts.still} pixels still there, ${counts.gone} gone`);
  }

  return plots.map((opened, at) => {
    const { index, plot, report } = opened;
    const bits = (bytes) => readBits(bytes, plot.usual.length);
    const sights = plot.sights.map(({ day, still, gone }) => {
      return { day: String(day), still: bits(still), gone: bits(gone) };
    });
    const forest = bits(report.forest);
    const state = {
      // Pixels that do not count need no proof.
      kept: bits(report.kept).map((kept, i) => kept || !forest[i]),
      lost: bits(report.lost),
      sights,
    };
    const left = Number(report.losses_until) - Date.now() / 1000;
    const [canLose, closing] = [left > 0, left < CLOSING * 86400];
    const conditions = { last, evergreen: terms.evergreen, seasons, canLose, closing };
    const { chosen, unseen } = planPhotos(state, shots[at], conditions, today);
    const pictures = chosen.map(({ day, why }) => {
      const { picture } = shots[at].find((shot) => shot.day === day);
      const reporter = option("reporter") === "payer" ? terms.payer : option("reporter");
      const bring = () => showPhoto(contracts, id, index, picture, reporter);
      return { index, day, why, what: `the photo of ${day} ${why}`, bring };
    });
    return { ...opened, sights, pictures, unseen };
  });
}

/**
 * Asks the radar what the photos could not tell, and corrects the plans: it proves that a forest
 * stands under clouds, and it warns when a photo shows a loss that is only haze.
 */
async function askRadar({ id, first, last, until }, plans) {
  for (const plan of plans) {
    const { index, parcel, plot, report, sights } = plan;
    /** Nine images whose first pass is between two days, and that show the whole parcel standing. */
    const find = async (from, to) => {
      const isIn = (day) => day >= from && day <= to;
      if (from > today || plot.stood.some((day) => isIn(String(day)))) return undefined;
      const all = (await listRadar(parcel, from, to, first)).reverse();
      // An image that nobody opened yet weighs 1.2 GB.
      const missing = ({ passes, references }) =>
        [...passes, ...references].filter(({ product }) => !isOutlined(product)).length;
      const choices = all.sort((a, b) => missing(a) - missing(b)).slice(0, TRIES);
      for (const choice of choices) {
        const change = await sketchChange(choice, parcel, [...plot.usual].map(Boolean));
        const [{ day }] = choice.passes;
        console.log(`Radar from ${day}, parcel ${index}: change ${(change / 100).toFixed(2)} dB²`);
        if (change <= STANDING) return choice;
      }
      return undefined;
    };
    const add = (choice) => {
      const [{ day }] = choice.passes;
      const bring = () => showRadar(contracts, id, index, parcel, choice);
      const what = `the radar from ${day} shows that the forest stands`;
      plan.pictures.push({ index, day, what, bring });
    };

    for (const picture of plan.pictures.filter(({ why }) => why === "shows a loss")) {
      const { day } = picture;
      if (!(await find(daysAfter(day, 1), daysAfter(day, ANSWER_DAYS)))) continue;
      console.log(`Parcel ${index}: haze on ${day}, because the radar sees the forest after it`);
      plan.pictures = plan.pictures.filter((other) => other !== picture);
    }
    // Someone else may have shown such a photo.
    const alarm = sights.findLast(({ gone }) => gone.some(Boolean));
    if (report.outcome.lost > 0 && alarm) {
      const choice = await find(daysAfter(alarm.day, 1), daysAfter(alarm.day, ANSWER_DAYS));
      if (choice) add(choice);
    }
    if (plan.unseen > 0) {
      const start = daysAfter(last, 1 - PROOF_DAYS);
      const choice = await find(start > first ? start : first, until);
      if (!choice) continue;
      // The radar proves the whole parcel at once.
      plan.pictures = plan.pictures.filter(({ why }) => !why?.startsWith("proves"));
      add(choice);
    }
  }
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
