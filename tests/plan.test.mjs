/** Which photos are worth bringing: the watcher must be fair to both sides. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { countProofs, planPhotos } from "../sdk/plan.js";
import { FOREST, judge, usualOf } from "../sdk/rule.js";

const TERMS = {
  last: "20260731",
  evergreen: true,
  seasons: ["20250801"],
  canLose: true,
  closing: false,
};
const LATER = "20261201";
const VIEWS = { S: "still", G: "gone", D: "doubt", H: "hidden" };

const photo = (day, letters) => ({ day, views: [...letters].map((letter) => VIEWS[letter]) });
const none = (length) => Array(length).fill(false);
const nothing = (length) => ({ kept: none(length), lost: none(length), sights: [] });
const plan = (photos, { parcel, terms, today = LATER } = {}) => {
  const length = photos[0].views.length;
  return planPhotos(parcel ?? nothing(length), photos, { ...TERMS, ...terms }, today);
};
const days = ({ chosen }) => chosen.map(({ day, why }) => `${day} ${why}`);

test("one hazy photo accuses nobody", () => {
  assert.deepEqual(days(plan([photo("20260105", "GG"), photo("20260110", "SS")])), []);
  // Even if the next clear photo comes too late for the contract.
  assert.deepEqual(days(plan([photo("20260105", "GG"), photo("20260310", "SS")])), []);
  // Smoke can last for several photos.
  const smoke = [photo("20250911", "GG"), photo("20250919", "GG"), photo("20251021", "SS")];
  assert.deepEqual(days(plan(smoke)), []);
  // Not yet: another photo may come.
  assert.deepEqual(days(plan([photo("20260105", "GG")])), []);
});

test("two photos that agree show a loss, but only when nobody can answer any more", () => {
  const photos = [photo("20260105", "GS"), photo("20260115", "GD")];
  assert.deepEqual(days(plan(photos)), ["20260105 shows a loss"]);
  assert.deepEqual(days(plan(photos, { today: "20260204" })), []);
  assert.deepEqual(days(plan(photos, { terms: { canLose: false } })), []);
});

test("a photo that accuses more pixels wrongly than rightly stays at home", () => {
  // The first pixel is really gone. Smoke hid the others on the first day.
  const smoky = photo("20250911", "GGGG");
  const [clear, again] = [photo("20251021", "GSSS"), photo("20260110", "GSSS")];
  assert.deepEqual(days(plan([smoky, clear, again])), ["20251021 shows a loss"]);
  assert.deepEqual(
    days(plan([smoky, photo("20251021", "DSSS")], { terms: { closing: true } })),
    [],
  );
});

test("a forest seen between two hazy photos still stands", () => {
  const photos = [photo("20260105", "G"), photo("20260115", "S"), photo("20260125", "G")];
  assert.deepEqual(days(plan(photos)), []);
});

test("a photo taken after the period can confirm a loss, not show it", () => {
  const photos = [photo("20260720", "G"), photo("20260822", "G")];
  assert.deepEqual(days(plan(photos)), ["20260720 shows a loss"]);
});

test("at the last moment, one photo is enough if no later one shows the trees", () => {
  const closing = { terms: { closing: true } };
  assert.deepEqual(days(plan([photo("20260301", "G")], closing)), ["20260301 shows a loss"]);
  assert.deepEqual(days(plan([photo("20260301", "G"), photo("20260410", "S")], closing)), []);
});

test("in a forest that loses its leaves, a loss only counts in the season of a reference", () => {
  const terms = { evergreen: false };
  const winter = [photo("20260105", "G"), photo("20260115", "G")];
  const summer = [photo("20260705", "G"), photo("20260715", "G")];
  assert.deepEqual(days(plan(winter, { terms })), []);
  assert.deepEqual(days(plan(summer, { terms })), ["20260705 shows a loss"]);
});

test("a photo that shows the trees answers a false alarm", () => {
  const sights = [{ day: "20260105", still: [false, true], gone: [true, false] }];
  const parcel = { kept: none(2), lost: [true, false], sights };
  const answer = plan([photo("20260120", "SH")], { parcel });
  assert.deepEqual(days(answer), ["20260120 answers a false alarm"]);
  // The contract only takes an answer of the next 30 days.
  assert.deepEqual(days(plan([photo("20260301", "SH")], { parcel })), []);
});

test("as few photos as possible prove that the forest stands", () => {
  const photos = [
    photo("20260401", "SSSS"),
    photo("20260510", "SHHH"),
    photo("20260601", "SSSH"),
    photo("20260701", "HHSS"),
    photo("20260715", "HHHS"),
  ];
  const { chosen, unseen } = plan(photos);
  assert.deepEqual(
    chosen.map(({ day }) => day),
    ["20260601", "20260701"],
  );
  assert.equal(unseen, 0);
  // Before the last 90 days of the period, a photo proves nothing.
  assert.deepEqual(plan([photo("20260401", "SSSS")]), { chosen: [], unseen: 4 });
});

test("a pixel is compared with its own past", () => {
  const pixel = (index, clear = true) => ({ clear, index });
  const usual = 160;
  assert.equal(judge(usual, pixel(150)), "still");
  assert.equal(judge(usual, pixel(149)), "doubt");
  assert.equal(judge(usual, pixel(131)), "doubt");
  assert.equal(judge(usual, pixel(130)), "gone");
  assert.equal(judge(usual, pixel(20, false)), "hidden");
  assert.equal(judge(0, pixel(160)), "none");
  const references = [
    [pixel(150), pixel(150), pixel(150)],
    [pixel(160), pixel(FOREST - 1), pixel(160)],
    [pixel(170), pixel(170), pixel(170, false)],
  ];
  assert.deepEqual(usualOf(references), [160, 0, 0]);
});

test("a period that ends in the rainy season is hard to prove", () => {
  const dry = ["20260605", "20260620", "20260705", "20260810", "20260901"];
  const counts = countProofs(dry, ["20270320", "20270831", "20271130", "20280510"]);
  assert.deepEqual(counts, [0, 5, 0, 1]);
  // Around New Year's Day.
  assert.deepEqual(countProofs(["20260110", "20261215"], ["20271231", "20270115"]), [2, 2]);
});
