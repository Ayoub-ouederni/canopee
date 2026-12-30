/** The money that the page shows must be the money that the contract sends, to the last unit. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { billOf, proofsOf } from "../sdk/money.js";

const deployment = JSON.parse(
  await readFile(new URL("../deployments/testnet.json", import.meta.url)),
);
/** One dollar, in the smallest units. */
const DOLLAR = 10_000_000n;
const terms = { amount: 1_000n * DOLLAR, advance_bps: 2_000, bounty: 50n * DOLLAR };
const units = (dollars) => BigInt(Math.round(dollars * Number(DOLLAR)));

test("the stories were paid on the network as the page computes it", () => {
  for (const { parcels, outcomes, balances } of deployment.stories) {
    const forest = outcomes.map(({ kept, lost, unseen }) => kept + lost + unseen);
    // In each story, one photo proves all the losses.
    const results = outcomes.map(({ kept, lost }) => ({
      kept,
      proofs: [{ by: "neighbour", lost }],
    }));
    const bill = billOf(terms, forest, results);
    const what = parcels.join(" and ");
    assert.equal(bill.village, units(balances.village), what);
    assert.equal(bill.reporters, units(balances.neighbour), what);
    // The fund had twice the money of the agreement.
    const left = terms.amount + terms.bounty;
    assert.equal(bill.fund, units(balances.fund) - left, what);
    assert.equal(bill.locked, 0n, what);
  }
});

test("no unit is created or lost, whatever the land and the results", () => {
  const upTo = (most) => Math.floor(Math.random() * (most + 1));
  for (let round = 0; round < 5_000; round++) {
    const random = {
      amount: BigInt(1 + upTo(1e12)),
      advance_bps: upTo(10_000),
      bounty: BigInt(upTo(1e10)),
    };
    const forest = Array.from({ length: 1 + upTo(49) }, () => 1 + upTo(575));
    const outcomes = forest.map((count) => {
      if (upTo(3) === 0) return undefined;
      const kept = upTo(count);
      let left = count - kept;
      const proofs = Array.from({ length: upTo(20) }, () => {
        const lost = upTo(left);
        left -= lost;
        return { by: upTo(15), lost };
      });
      return { kept, proofs };
    });
    const { village, fund, reporters, locked } = billOf(random, forest, outcomes);
    const context = JSON.stringify({ ...random, forest, outcomes }, (_, value) =>
      typeof value === "bigint" ? String(value) : value,
    );
    assert.equal(village + fund + reporters + locked, random.amount + random.bounty, context);
    for (const part of [village, fund, reporters, locked]) assert.ok(part >= 0n, context);
  }
});

test("the ten who prove the most share the bounty of a parcel", () => {
  const only = { amount: 1_000n, advance_bps: 0, bounty: 100n };
  const paid = (proofs) => billOf(only, [100], [{ kept: 0, proofs }]).reporters;
  const names = Array.from({ length: 12 }, (_, by) => ({ by, lost: by < 2 ? 1 : 9 }));
  assert.equal(paid(names), 90n);
  assert.equal(paid([...names, { by: 0, lost: 8 }]), 90n);
  assert.equal(paid(names.map(({ lost }) => ({ by: "the same", lost }))), 92n);
});

test("a loss is credited to the first photo that proves it, unless it was answered", () => {
  const follows = (later, day) => later > day && later <= day + 30;
  const sight = (day, view) => ({
    day,
    still: [...view].map((letter) => letter === "S"),
    gone: [...view].map((letter) => letter === "G"),
  });
  // Pixel 1: lost on day 10. Pixel 2: answered on day 20, then lost on day 50. Pixel 3: never lost.
  const sights = [sight(10, "GG-"), sight(20, "-SS"), sight(50, "GG-")];
  assert.deepEqual(proofsOf([true, true, false], sights, follows), [1, 0, 1]);
});
