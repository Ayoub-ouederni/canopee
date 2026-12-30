/**
 * What a fund must know between two visits, in the words of someone who never heard of a contract: a
 * loss, or the missing image that keeps the money locked. `tools/alert.mjs` sends it.
 */
import { daysAfter, daysBetween } from "./copernicus.js";
import { ANSWER_DAYS } from "./rule.js";

/** Smallest suspicion worth a message, as a share of the forest and in pixels: 2 %, and 3 hectares. */
const SUSPECTED = { share: 0.02, pixels: 8 };
/** Below this share of the forest, a missing image does not matter much. */
const MISSING = 0.05;
/** Days before the last useful image, when a message helps. */
const REMINDERS = [30, 7];

/**
 * The messages about an agreement today. The same trouble keeps the same `kind`, and a new `stage`
 * when there is something new to say.
 *
 * @param watched one result of `npm run watch -- --json`
 * @param today as `yyyymmdd`
 * @returns `[{ kind, stage, title, body }]`
 */
export function alertsOf(watched, today) {
  const { standing, gone, unseen, suspected, proof_days, parcels } = watched;
  const open = parcels.filter(({ settled }) => !settled);
  if (open.length === 0) return [];
  const forest = standing + gone + unseen;
  const alerts = [];
  const lost = open.reduce((sum, parcel) => sum + parcel.gone, 0);
  if (lost > 0) alerts.push(lossOf(watched, open, lost, forest));
  else if (suspected >= Math.max(SUSPECTED.pixels, SUSPECTED.share * forest)) {
    alerts.push(suspicionOf(watched, forest));
  }

  const missing = open.reduce((sum, parcel) => sum + parcel.unseen, 0);
  const [first, last] = proof_days;
  if (missing > MISSING * forest && today >= first) {
    const left = today > last ? -1 : daysBetween(today, last);
    const reminder = REMINDERS.findLast((days) => left <= days);
    if (reminder) alerts.push(missingOf(watched, open, missing, forest, left < 0 ? 0 : reminder));
  }
  return alerts;
}

function lossOf(watched, open, lost, forest) {
  // The latest photo that accuses: an answer must come within the 30 days that follow it.
  const day = open
    .flatMap(({ photos }) => photos.filter(({ gone }) => gone > 0).map(({ day }) => day))
    .sort()
    .at(-1);
  const [from, to] = [daysAfter(day, 1), daysAfter(day, ANSWER_DAYS)];
  return {
    kind: "loss",
    stage: `shown ${day} ${lost}`,
    title: `Trees are gone: ${nameOf(watched)}`,
    body: `The satellite photo of **${words(day)}** shows that trees are gone on **${share(lost, forest)}** of the forest, about ${hectares(lost)} hectares.

**Where is the money?** Still locked. Nothing has moved, and nobody can take it.

**What can you do?** Call the village. If the trees still stand, smoke or haze may have fooled the photo: another image, taken between ${words(from)} and ${words(to)}, cancels this alert. The robot looks for one every day, and the village can look from its own screen. You have nothing to send.

**Until when?** ${words(endOf(open))}. If nobody answers by then, the village is not paid for this part, and the money kept for it comes back to you.`,
  };
}

function suspicionOf({ suspected, looked, ...watched }, forest) {
  const day = looked.findLast(({ gone }) => gone > 0)?.day;
  return {
    kind: "loss",
    stage: "suspected",
    title: `Trees may be gone: ${nameOf(watched)}`,
    body: `A recent satellite photo${day ? `, of **${words(day)}**,` : ""} shows fewer trees on **${share(suspected, forest)}** of the forest, about ${hectares(suspected)} hectares. It can be a cut, and it can be smoke or haze.

**Where is the money?** Still locked. This photo was not used against the village.

**What can you do?** You can already call the village and ask what happened there. The robot waits for other photos before it accuses anyone.

**Until when?** You will get another message here if the next photos show the same thing. If they show the trees, this one closes by itself.`,
  };
}

function missingOf(watched, open, missing, forest, reminder) {
  const { proof_days, has_radar } = watched;
  const [first, last] = proof_days.map(words);
  const isOver = reminder === 0;
  return {
    kind: "missing",
    stage: isOver ? "over" : `${reminder} days`,
    title: `${isOver ? "No image came in time" : "An image is missing"}: ${nameOf(watched)}`,
    body: `No clear image shows **${share(missing, forest)}** of the forest since ${first}. Clouds are the usual reason: it says nothing against the village.

**Where is the money?** Still locked. The part of the village is only paid for the trees that an image shows standing at the end.

**What is missing?** A clear photo${has_radar ? ", or radar images that see through the clouds," : ""} taken by **${last}**. ${isOver ? "That day is over, but an image taken before it can still be shown." : "The robot looks for one every day."} You have nothing to send.

**Until when?** ${words(endOf(open))}. Then the money kept for the part that nobody saw comes back to you. You can still decide with the village what is fair.`,
  };
}

/** The day when the money of the last open parcel moves. */
function endOf(open) {
  const [last] = open
    .map(({ settles_at }) => settles_at)
    .sort()
    .reverse();
  return last.slice(0, 10).replaceAll("-", "");
}

function nameOf({ hectares, place, tile }) {
  return `${hectares.toLocaleString("en")} hectares in ${place ?? `satellite tile ${tile}`}`;
}

/** `20270903` becomes `3 September 2027`. */
function words(day) {
  const date = Date.UTC(day.slice(0, 4), day.slice(4, 6) - 1, day.slice(6));
  const options = { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" };
  return new Date(date).toLocaleDateString("en-GB", options);
}

/** A share that is not nothing is never written as 0 %. */
function share(part, total) {
  return `${Math.max(1, Math.round((100 * part) / total))} %`;
}

function hectares(pixels) {
  return Math.max(1, Math.round(pixels * 0.36)).toLocaleString("en");
}
