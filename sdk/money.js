/**
 * Where the money of an agreement goes, to the last unit: the same divisions as the contract, in
 * `contracts/agreement/src/money.rs`. All the amounts are of type `bigint`.
 */

/**
 * @param terms `{ amount, advance_bps, bounty }`
 * @param forest pixels that count in each parcel
 * @param outcomes for each parcel, `{ kept, proofs }`: the pixels that were kept, and `{ by, lost }`
 *   for each photo: who brought it, and how many lost pixels it proved. Nothing for a parcel whose
 *   money is still locked
 * @returns {{ village: bigint, fund: bigint, reporters: bigint, locked: bigint }} the advance is in
 *   the part of the village
 */
export function billOf({ amount, advance_bps, bounty }, forest, outcomes) {
  const all = BigInt(forest.reduce((sum, count) => sum + count, 0));
  const inAdvance = (amount * BigInt(advance_bps)) / 10_000n;
  const bill = { village: inAdvance, fund: 0n, reporters: 0n, locked: 0n };
  let before = 0n;
  forest.forEach((count, i) => {
    const pixels = BigInt(count);
    // The parts of all the parcels add up to the whole, whatever the rounding.
    const part = (total) => (total * (before + pixels)) / all - (total * before) / all;
    const share = (total, some) => (total * BigInt(some)) / pixels;
    const [due, advance, reward] = [part(amount), part(inAdvance), part(bounty)];
    before += pixels;
    const outcome = outcomes[i];
    if (!outcome) return void (bill.locked += due - advance + reward);
    const earned = share(due, outcome.kept) - advance;
    const more = earned > 0n ? earned : 0n;
    const reporters = best(outcome.proofs).reduce((sum, lost) => sum + share(reward, lost), 0n);
    bill.village += more;
    bill.reporters += reporters;
    bill.fund += due - advance + reward - more - reporters;
  });
  return bill;
}

/** People who can share the bounty of one parcel. */
const MOST_REPORTERS = 10;

/** How many lost pixels each reporter proved, for those who proved the most. */
function best(proofs) {
  const totals = new Map();
  for (const { by, lost } of proofs) totals.set(by, (totals.get(by) ?? 0) + lost);
  return [...totals.values()].sort((a, b) => b - a).slice(0, MOST_REPORTERS);
}

/**
 * How many lost pixels each photo was the first to prove.
 *
 * @param lost one boolean per pixel
 * @param sights `[{ day, still, gone }]`, the oldest first, with one boolean per pixel
 * @param follows whether a photo of a day comes in time to answer a loss of another day
 */
export function proofsOf(lost, sights, follows) {
  const left = [...lost];
  return sights.map(({ day, still, gone }, at) => {
    const answered = (i) =>
      sights.slice(at + 1).some((later) => later.still[i] && follows(later.day, day));
    const proved = left.map((is, i) => is && gone[i] && !still[i] && !answered(i));
    proved.forEach((is, i) => is && (left[i] = false));
    return proved.filter(Boolean).length;
  });
}
