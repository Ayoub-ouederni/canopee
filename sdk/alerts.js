/**
 * What a fund must know between two visits, in the words of someone who never heard of a contract: a
 * loss, or the missing image that keeps the money locked. `tools/alert.mjs` sends it.
 */
import { daysBetween } from "./copernicus.js";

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
  const { day, days, answer } = watched.alarm;
  const shown =
    days.length > 1
      ? `${days.length} satellite photos, one of them of **${words(day)}**, show`
      : `The satellite photo of **${words(day)}** shows`;
  const [from, to] = (answer ?? []).map(words);
  const chance = answer
    ? `another image, taken between ${from} and ${to}, cancels this alert${days.length > 1 ? ", or most of it" : ""}. The robot looks for one every day, and the village can look from its own screen.`
    : "but these photos were taken weeks apart, so a single other image is not enough to cancel this alert.";
  return {
    kind: "loss",
    stage: `shown ${days.at(-1)} ${lost}`,
    title: `Trees look gone: ${nameOf(watched)}`,
    body: `${shown} fewer trees on **${share(lost, forest)}** of the forest, about ${hectares(lost)} hectares.

**Where is the money?** Still locked. Nothing has moved, and nobody can take it.

**What can you do?** Call the village. Smoke or haze can fool a photo: ${chance} You have nothing to send.

**Until when?** ${words(endOf(open))}. If nobody answers by then, the village is not paid for this part, and the money kept for it comes back to you.`,
  };
}

function suspicionOf({ suspected, suspects, ...watched }, forest) {
  const day = suspects?.at(-1);
  // A message each time that the surface doubles, and not for each new photo.
  const size = Math.floor(Math.log2(suspected / SUSPECTED.pixels));
  return {
    kind: "loss",
    stage: `suspected ${size}`,
    title: `Trees may be gone: ${nameOf(watched)}`,
    body: `A recent satellite photo${day ? `, of **${words(day)}**,` : ""} shows fewer trees on **${share(suspected, forest)}** of the forest, about ${hectares(suspected)} hectares. It can be a cut, and it can be smoke or haze.

**Where is the money?** Still locked. The robot did not use this photo against the village.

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

/**
 * What to say when a trouble is over. Never good news without an image that shows it.
 *
 * @param kind of the message that is not needed any more
 */
export function endingOf({ parcels, standing, gone, unseen, suspected }, kind) {
  if (parcels.every(({ settled }) => settled)) {
    return "The money has moved: this agreement is closed.";
  }
  const forest = standing + gone + unseen;
  if (kind === "missing") {
    const lost = gone > 0 ? `, and ${share(gone, forest)} looks gone` : "";
    return `Images now show almost all of the forest, or the money of the rest has moved: ${share(standing, forest)} was seen standing at the end${lost}.`;
  }
  if (gone > 0) {
    return "The money of the part where trees are gone has moved: the village was not paid for these trees.";
  }
  return suspected > 0
    ? "Later images show most of these trees standing. What is left is too small to worry about: it is often haze."
    : "Good news: later images show these trees standing.";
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
  if (part === 0) return "0 %";
  return `${Math.max(1, Math.round((100 * part) / total))} %`;
}

function hectares(pixels) {
  return Math.max(1, Math.round(pixels * 0.36)).toLocaleString("en");
}
