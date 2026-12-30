/** Decides which photos are worth bringing to an agreement, and when an agreement should end. */
import { daysAfter, daysBetween, isSameSeason } from "./copernicus.js";
import { follows } from "./alarm.js";
import { ANSWER_DAYS, PROOF_DAYS } from "./rule.js";

/**
 * The photos to bring for a parcel, the oldest first, among some that nobody brought yet.
 *
 * It is fair to both sides, because haze and smoke can hide a forest for days. The contract forgets a
 * loss if a photo of the next 30 days shows these trees. Whoever watches knows more: a loss is only
 * worth showing if no later photo shows them, once a second photo agrees, or at the last moment, and
 * a photo is only worth bringing if it accuses more pixels rightly than wrongly. On
 * the five regions of the study, this wrongly accuses at most 0.4 % of the trees that stand,
 * instead of 1 %: see `docs/measurements.md`.
 *
 * @param parcel `{ kept, lost, sights }`: for each pixel, whether the contract already knows that it
 *   was kept or lost, and what it was shown, `[{ day, still, gone }]`, with one boolean per pixel
 * @param photos `[{ day, views }]`: what `judge` of `rule.js` says of each pixel, the oldest first
 * @param terms `{ last, evergreen, seasons, canLose, closing }`: last day of the period, days of the
 *   references, whether a loss can still be shown, and whether this time is almost over
 * @param today as `yyyymmdd`
 * @returns {{ chosen: { day: string, why: string }[], unseen: number }} `unseen` pixels still need a
 *   proof after these photos
 */
export function planPhotos({ kept, lost, sights }, photos, terms, today) {
  const { last, evergreen, seasons, canLose, closing } = terms;
  const why = new Map();
  const seen = [
    ...sights,
    ...photos.map(({ day, views }) => ({
      day,
      still: views.map((view) => view === "still"),
      gone: views.map((view) => view === "gone"),
    })),
  ].sort((a, b) => a.day.localeCompare(b.day));

  const gone = [...lost];
  const losses = photos.filter(({ day }) => {
    const counts = evergreen || seasons.some((season) => isSameSeason(day, season));
    return canLose && counts && day <= last && daysAfter(day, ANSWER_DAYS) < today;
  });
  // For each pixel: 1 if its loss is worth showing, -1 if this photo would wrongly accuse it.
  const verdicts = losses.map(({ day, views }) => {
    const later = seen.filter((other) => other.day > day);
    const earlier = seen.filter((other) => other.day < day).reverse();
    return views.map((view, i) => {
      if (view !== "gone") return 0;
      if (later.some((other) => other.still[i])) {
        return later.some((other) => follows(other.day, day) && other.still[i]) ? 0 : -1;
      }
      const before = earlier.find(({ still, gone }) => still[i] || gone[i]);
      return closing || before?.gone[i] || later.some((other) => other.gone[i]) ? 1 : 0;
    });
  });
  // The contract believes all of a photo: it must accuse more pixels rightly than wrongly.
  const worth = (verdict) => verdict.reduce((sum, value, i) => (gone[i] ? sum : sum + value), 0);
  for (;;) {
    const worths = verdicts.map(worth);
    const best = worths.indexOf(Math.max(...worths));
    if (best < 0 || worths[best] <= 0) break;
    why.set(losses[best].day, "shows a loss");
    verdicts[best].forEach((value, i) => (gone[i] ||= value !== 0));
  }

  const alarms = sights.filter(({ gone }) => gone?.some((is, i) => is && lost[i]));
  for (const { day, views } of photos) {
    const answered = (view, i) =>
      view === "still" && alarms.some((alarm) => alarm.gone[i] && follows(day, alarm.day));
    if (views.some((view, i) => lost[i] && answered(view, i)))
      why.set(day, "answers a false alarm");
    views.forEach((view, i) => (gone[i] &&= !(lost[i] && answered(view, i))));
  }

  // At the end of the period, as few photos as possible: the one that proves the most comes first.
  const [from, to] = [daysAfter(last, 1 - PROOF_DAYS), daysAfter(last, ANSWER_DAYS)];
  const proofs = photos.filter(({ day }) => day >= from && day <= to);
  const needed = kept.map((is, i) => !is && !gone[i]);
  const proved = ({ views }) => views.filter((view, i) => view === "still" && needed[i]).length;
  for (;;) {
    const [best] = proofs.toSorted((a, b) => proved(b) - proved(a));
    if (!best || proved(best) === 0) break;
    if (!why.has(best.day)) why.set(best.day, "proves that the forest stands");
    best.views.forEach((view, i) => (needed[i] &&= view !== "still"));
  }
  const chosen = photos.filter(({ day }) => why.has(day));
  return {
    chosen: chosen.map(({ day }) => ({ day, why: why.get(day) })),
    unseen: needed.filter(Boolean).length,
  };
}

/**
 * How many clear photos of a year could prove that a forest stands, if a period ended on each day of
 * a list: a period that ends in the rainy season is hard to prove.
 *
 * @param days of the photos of one year with few clouds, as `yyyymmdd`
 * @param ends last days of a period, in any year
 */
export function countProofs(days, ends) {
  const inYear = (day) => daysBetween(`${day.slice(0, 4)}0101`, day);
  return ends.map((end) => {
    const isProof = (day) => {
      const after = ((inYear(day) - inYear(end) + 3 * 365 + 182) % 365) - 182;
      return after > -PROOF_DAYS && after <= ANSWER_DAYS;
    };
    return days.filter(isProof).length;
  });
}

/**
 * The photos that say that a part of a parcel may be gone, although the contract does not know it: the
 * latest image of these pixels says so, and it can still be haze. The watcher waits for other photos
 * before it accuses anyone, but the fund can already call the village. What someone already showed to
 * the contract is not a suspicion any more: it was believed, or answered.
 *
 * @param parcel `{ lost, sights }`, as for `planPhotos`
 * @param photos `[{ day, views }]`, as for `planPhotos`
 * @returns {{ pixels: number, days: string[] }}
 */
export function suspectOf({ lost, sights }, photos) {
  const latest = [
    ...sights.map(({ day, still, gone }) => ({
      day,
      isKnown: true,
      views: still.map((is, i) => (is ? "still" : gone[i] ? "gone" : "hidden")),
    })),
    ...photos,
  ].sort((a, b) => b.day.localeCompare(a.day));
  const suspects = lost.flatMap((isLost, i) => {
    if (isLost) return [];
    const shown = latest.find(({ views }) => views[i] === "still" || views[i] === "gone");
    return shown?.views[i] === "gone" && !shown.isKnown ? [shown.day] : [];
  });
  return { pixels: suspects.length, days: [...new Set(suspects)].sort() };
}
