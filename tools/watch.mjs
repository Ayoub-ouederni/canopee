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
 * `deployments/watched.json`, and writes its transactions there. It looks at the photos of the last
 * `--days`, because each complete photo weighs about 10 MB.
 *
 * With `--json`, the standard output is one JSON document: see `AGENTS.md`. `tools/alert.mjs` reads it
 * to warn the fund.
 */
import { alarmOf, follows, proofDays } from "../sdk/alarm.js";
import { daysAfter } from "../sdk/copernicus.js";
import { fromHex, readBits, toHex } from "../sdk/evidence.js";
import { planPhotos, suspectOf } from "../sdk/plan.js";
import { ANSWER_DAYS, judge, STANDING } from "../sdk/rule.js";
import { search } from "./copernicus.mjs";
import { cutPhoto, look, openPhoto } from "./pictures.mjs";
import { isOutlined, sketchChange } from "./radar.mjs";
import { listRadar, showPhoto, showRadar } from "./show.mjs";
import {
  agreementOf,
  answer,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  plotsOf,
  readJson,
  record,
  settlePlots,
  stateOf,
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
const watched = readJson("deployments/watched.json");
const ids = option("agreement") ? [option("agreement")] : watched.map((one) => one.agreement);
const results = [];
for (const id of ids) {
  const place = watched.find(({ agreement }) => agreement === id)?.place;
  try {
    results.push({ place, ...(await watch(fromHex(id))) });
  } catch (error) {
    // The other agreements must still be watched.
    console.error(error);
    results.push({ place, agreement: id, error: error.message, refusal: error.reason });
    process.exitCode = 1;
  }
  console.log();
}
answer(results);

/** What is known of an agreement after today, and what this run saw and did. */
async function watch(id) {
  const { terms, seen_on } = await agreementOf(contracts, id);
  const before = await describe(contracts, id);
  const [first, last] = [String(terms.first_day), String(terms.last_day)];
  const until = daysAfter(last, ANSWER_DAYS);
  const { suspects = [] } = watched.find((one) => one.agreement === toHex(id)) ?? {};
  const agreement = { id, terms, seasons: seen_on.map(String), first, last, until, suspects };
  if (today < first) {
    console.log(`\nThe period starts on ${first}.`);
    return { ...before, looked: [], suspected: 0, suspects: [], unread: [], found: [], sent: [] };
  }

  const { plans, looked, unread } = await watchPhotos(agreement);
  if (terms.radar) await askRadar(agreement, plans);
  const pictures = plans.flatMap(({ pictures }) => pictures);
  for (const { index, what } of pictures) {
    console.log(`Parcel ${index}: ${what}${send ? "" : ". Bring it with --send"}`);
  }
  const sent = [];
  if (send) for (const picture of pictures) sent.push(...(await attempt(picture)));
  if (pictures.length === 0) console.log("\nNothing to bring today.");
  sent.push(...(await settle(agreement)));
  const suspected = plans.flatMap(({ suspected }) => (suspected.pixels > 0 ? [suspected] : []));
  const days = [...new Set([...unread, ...suspected.flatMap(({ days }) => days)])].sort();
  if (send) record(id, sent, days);
  if (send && pictures.length > 0) await describe(contracts, id);
  return {
    ...(sent.length > 0 ? await stateOf(contracts, id) : before),
    looked,
    suspected: suspected.reduce((sum, { pixels }) => sum + pixels, 0),
    suspects: days,
    unread,
    found: pictures.map(({ index, day, what }) => ({ parcel: index, day, what })),
    sent,
  };
}

/**
 * For each open parcel, the photos to bring, the pixels that need another proof after them, and those
 * that may be gone. Also what each photo shows.
 */
async function watchPhotos({ id, terms, seasons, first, last, until, suspects }) {
  const plots = await openPlots(id, terms);
  const oldest = daysAfter(today, -span);
  // After weeks of clouds, a photo that shows a loss is old, and still the last word.
  const isNeeded = (day) => day >= oldest || suspects.includes(day);
  const from = [first, [oldest, ...suspects].sort()[0]].sort()[1];
  const to = until < today ? until : today;
  const all =
    from > to ? [] : await search(terms.land[0], { date: `${from}-${to}`, clouds: CLOUDS });
  const found = all.filter(({ day }) => isNeeded(day));
  console.log(`\n${found.length || "No"} recent photos of the period without too many clouds`);

  const shots = plots.map(() => []);
  const looked = [];
  // Old photos that could not be opened today, to try again tomorrow.
  const unread = [];
  for (const { product, day } of found.reverse()) {
    const known = ({ plot }) => plot.sights.some((sight) => day === `${sight.day}`);
    if (plots.every(known)) continue;
    const photo = await openPhoto(product).catch((error) =>
      console.log(`${day}  ${error.message}`),
    );
    if (!photo) {
      if (suspects.includes(day)) unread.push(day);
      continue;
    }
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
    looked.push({ day, standing: counts.still, gone: counts.gone });
  }

  const plans = plots.map((opened, at) => {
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
      const who = reporter === terms.payer ? "fund" : "neighbour";
      return { kind: "photo", who, index, day, why, what: `the photo of ${day} ${why}`, bring };
    });
    const suspected = suspectOf(state, shots[at]);
    return { ...opened, state, pictures, unseen, suspected };
  });
  return { plans, looked, unread };
}

/**
 * Asks the radar what the photos could not tell, and corrects the plans: it proves that a forest
 * stands under clouds, and it warns when a photo shows a loss that is only haze.
 */
async function askRadar({ id, first, last }, plans) {
  for (const plan of plans) {
    const { index, parcel, plot, state } = plan;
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
      plan.pictures.push({ kind: "radar", index, day, what, bring });
    };

    for (const picture of plan.pictures.filter(({ why }) => why === "shows a loss")) {
      const { day } = picture;
      if (!(await find(daysAfter(day, 1), daysAfter(day, ANSWER_DAYS)))) continue;
      console.log(`Parcel ${index}: haze on ${day}, because the radar sees the forest after it`);
      plan.suspected = { pixels: 0, days: [] };
      plan.pictures = plan.pictures.filter((other) => other !== picture);
    }
    // Someone else may have shown such a photo.
    const answers = [];
    for (const loss of alarmOf([state])?.days ?? []) {
      if (answers.some(({ passes: [{ day }] }) => follows(day, loss))) continue;
      const choice = await find(daysAfter(loss, 1), daysAfter(loss, ANSWER_DAYS));
      if (choice) answers.push(choice);
    }
    answers.forEach(add);
    if (plan.unseen > 0) {
      const choice = await find(...proofDays(first, last));
      if (!choice) continue;
      // The radar proves the whole parcel at once.
      plan.pictures = plan.pictures.filter(({ why }) => !why?.startsWith("proves"));
      add(choice);
    }
  }
}

/** Moves the money of the parcels whose time to answer is over. Returns the transactions. */
async function settle({ id, terms }) {
  const ready = (await openPlots(id, terms)).filter(
    ({ report }) => Number(report.settles_at) * 1000 < Date.now(),
  );
  if (ready.length === 0) return [];
  console.log(`\nThe time to answer is over for ${ready.length} parcels: the money can move.`);
  const plots = ready.map(({ index }) => index);
  if (!send) return [];
  const hashes = await settlePlots(contracts, id, plots);
  return hashes.map((transaction) => ({ kind: "settle", transaction }));
}

async function openPlots(id, terms) {
  return (await plotsOf(contracts, id, terms.land)).filter(({ plot }) => !plot.settled);
}

/** One picture that the contract refuses must not stop the others. Returns the transaction, if any. */
async function attempt({ kind, who, index: plot, day, bring }) {
  try {
    return [{ kind, who, plot, day, transaction: await bring() }];
  } catch (error) {
    if (!error.reason) throw error;
    console.log(`The contract refused: ${error.reason}`);
    return [];
  }
}
