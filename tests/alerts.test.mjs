/** What the fund is told, and when. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { alertsOf } from "../sdk/alerts.js";
import { suspectOf } from "../sdk/plan.js";

/** An agreement on 100 pixels, whose last useful image is of 30 September 2027. */
const watched = ({
  standing = 0,
  gone = 0,
  suspected = 0,
  settled = false,
  photos = [],
  ...more
}) => {
  const unseen = 100 - standing - gone;
  const settles_at = "2027-12-05T00:00:00.000Z";
  return {
    agreement: "a".repeat(64),
    place: "Pará",
    hectares: 36,
    proof_days: ["20270603", "20270930"],
    has_radar: true,
    looked: [],
    parcels: [{ index: 0, standing, gone, unseen, settled, settles_at, photos }],
    ...{ standing, gone, unseen, suspected },
    ...more,
  };
};
const told = (agreement, today) =>
  alertsOf(watched(agreement), today).map(({ kind, stage }) => `${kind} ${stage}`);

test("a quiet forest sends no message", () => {
  assert.deepEqual(told({}, "20270115"), []);
  // The last months have started, but there is plenty of time.
  assert.deepEqual(told({}, "20270701"), []);
  assert.deepEqual(told({ standing: 100 }, "20270929"), []);
  // Some pixels are always under a cloud.
  assert.deepEqual(told({ standing: 96 }, "20270929"), []);
});

test("a missing image is told 30 days before the end, 7 days before, and after it", () => {
  assert.deepEqual(told({}, "20270830"), []);
  assert.deepEqual(told({}, "20270831"), ["missing 30 days"]);
  assert.deepEqual(told({}, "20270922"), ["missing 30 days"]);
  assert.deepEqual(told({ standing: 40 }, "20270923"), ["missing 7 days"]);
  assert.deepEqual(told({}, "20270930"), ["missing 7 days"]);
  assert.deepEqual(told({}, "20271001"), ["missing over"]);
  assert.deepEqual(told({ settled: true }, "20271206"), []);
});

test("a loss is told at once, with the dates that can still change it", () => {
  const photos = [{ day: "20270301", standing: 60, gone: 40 }];
  const [{ kind, title, body }] = alertsOf(watched({ gone: 40, photos }), "20270402");
  assert.equal(kind, "loss");
  assert.equal(title, "Trees are gone: 36 hectares in Pará");
  assert.match(body, /1 March 2027[^]*40 %[^]*14 hectares/);
  assert.match(body, /between 2 March 2027 and 31 March 2027/);
  assert.match(body, /5 December 2027/);
});

test("a suspicion is told softly, unless it is tiny", () => {
  assert.deepEqual(told({ suspected: 7 }, "20270115"), []);
  assert.deepEqual(told({ suspected: 8 }, "20270115"), ["loss suspected"]);
});

test("only the latest view of each pixel makes a suspicion", () => {
  const VIEWS = { S: "still", G: "gone", D: "doubt", H: "hidden" };
  const photo = (day, letters) => ({ day, views: [...letters].map((letter) => VIEWS[letter]) });
  const lost = [false, false, false, true];
  const count = (...photos) => suspectOf({ lost, sights: [] }, photos);
  assert.equal(count(photo("20270101", "SGHG")), 1);
  assert.equal(count(photo("20270101", "GGGG"), photo("20270111", "SDHS")), 2);
  const sights = [{ day: "20270201", still: [true, true, true, true], gone: Array(4).fill(false) }];
  assert.equal(suspectOf({ lost, sights }, [photo("20270101", "GGGG")]), 0);
});
