/**
 * What the contract concludes from the pixels, for those who want to know before they send anything.
 * The contract has the last word: see `crates/core/src/rule.rs` and `contracts/agreement/src`.
 */

/** Index of a pixel, from 0 for bare ground to 200 for dense leaves. From here it is a forest. */
export const FOREST = 145;
/** A pixel still stands if its index is at most this much below its mean on the references... */
const SAME = 10;
/** ... and it is gone if its index fell by this much. In between, nobody can say. */
const GONE = 30;
/** Largest change on the radar of a forest that stands, in hundredths of square decibels. */
export const STANDING = 80;

/** Days of the end of the period when the forest must be seen, and days that can answer a loss. */
export const PROOF_DAYS = 90;
export const ANSWER_DAYS = 30;

/** What a pixel shows: `still`, `gone`, `doubt`, `hidden` by clouds, or `none` if it does not count. */
export function judge(usual, { clear, index }) {
  if (!usual) return "none";
  if (!clear) return "hidden";
  if (index + SAME >= usual) return "still";
  return index + GONE <= usual ? "gone" : "doubt";
}

/** What the references show together: the mean index of the pixels that are forest on all of them. */
export function usualOf(references) {
  return references[0].map((_, i) => {
    const indexes = references.map((pixels) => (pixels[i].clear ? pixels[i].index : 0));
    if (indexes.some((index) => index < FOREST)) return 0;
    return Math.round(indexes.reduce((sum, index) => sum + index, 0) / indexes.length);
  });
}
