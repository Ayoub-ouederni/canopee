/**
 * Which photos accuse the forest of an agreement, and which ones could still answer them: the rule of
 * `contracts/agreement/src/judge.rs`, for those who must explain it to a fund or to a village.
 */
import { daysAfter } from "./copernicus.js";
import { ANSWER_DAYS, PROOF_DAYS } from "./rule.js";

/** Whether a photo of a day comes in time to answer a loss of another day. */
export function follows(day, loss) {
  return day > loss && day <= daysAfter(loss, ANSWER_DAYS);
}

/** First and last day of the images that can prove that the forest stands at the end of a period. */
export function proofDays(first, last) {
  const start = daysAfter(last, 1 - PROOF_DAYS);
  return [start > first ? start : first, daysAfter(last, ANSWER_DAYS)];
}

/** Days of the photos that show that a pixel is gone, and that no photo answered. */
function accusersOf(sights, i) {
  const isAnswered = (loss) => sights.some(({ day, still }) => still[i] && follows(day, loss));
  return sights
    .filter(({ day, still, gone }) => gone[i] && !still[i] && !isAnswered(day))
    .map(({ day }) => day)
    .sort();
}

/**
 * The loss that keeps the money of some parcels locked, if there is one.
 *
 * Each photo that accuses has its own 30 days. So one photo can only cancel the loss if it was taken
 * after the last one that shows it, and at most 30 days after the first one. When they are too far
 * apart, `answer` is missing: a single photo is not enough any more.
 *
 * @param parcels `[{ lost, sights: [{ day, still, gone }] }]`, with one boolean per pixel. Without
 *   the parcels whose money has moved
 * @returns {{ day: string, days: string[], answer?: [string, string] } | undefined} `day` is the photo
 *   that shows most of the loss, `days` are all those that show it, and `answer` the first and last
 *   day of the photos that could cancel it, or most of it
 */
export function alarmOf(parcels) {
  const shown = new Map();
  const windows = new Map();
  const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const { lost, sights } of parcels) {
    lost.forEach((isLost, i) => {
      const accusers = isLost ? accusersOf(sights, i) : [];
      if (accusers.length === 0) return;
      for (const day of accusers) add(shown, day);
      const [from, to] = [daysAfter(accusers.at(-1), 1), daysAfter(accusers[0], ANSWER_DAYS)];
      if (from <= to) add(windows, `${from}-${to}`);
    });
  }
  if (shown.size === 0) return undefined;
  // The largest count, and the latest days if two are equal.
  const best = (map) =>
    [...map].sort(([a, m], [b, n]) => n - m || (a < b ? 1 : -1)).map(([key]) => key)[0];
  const answer = best(windows)?.split("-");
  return { day: best(shown), days: [...shown.keys()].sort(), ...(answer && { answer }) };
}

/** Whether a photo of a day shows, in one parcel, trees that another photo called gone in vain. */
export function answersLoss({ lost, sights }, day, still) {
  return lost.some(
    (isLost, i) => isLost && still[i] && accusersOf(sights, i).some((loss) => follows(day, loss)),
  );
}
