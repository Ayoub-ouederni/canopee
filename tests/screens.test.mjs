/** What the fund and the village read, in the situations that the demo does not show. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";
import { daysAfter } from "../sdk/copernicus.js";

// The page finds its files from its own address: any will do, as nothing is read here.
globalThis.document = { baseURI: "http://localhost/" };
const vite = await createServer({
  root: "web",
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { factsOf } = await vite.ssrLoadModule("/src/lib/facts.ts");
const { situation } = await vite.ssrLoadModule("/src/parts/Village.tsx");
const { TEXTS, writer } = await vite.ssrLoadModule("/src/lib/languages.ts");

const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
const inDays = (count) => daysAfter(today, count);
const time = (day) => Date.UTC(day.slice(0, 4), day.slice(4, 6) - 1, day.slice(6)) / 1_000;
const PIXELS = 100;
const some = (count, from = 0) =>
  Array.from({ length: PIXELS }, (_, i) => i >= from && i < from + count);

/** A parcel of 100 pixels: first those that are kept, then those that are lost. */
function plot({ kept = 0, lost = 0, settled = false, sights = [], end = inDays(60) }) {
  return {
    ...{ kept: some(kept), lost: some(lost, kept), forest: some(PIXELS), settled, sights },
    outcome: { kept, lost, unseen: PIXELS - kept - lost },
    stood: [],
    ...{ settlesAt: time(end), lossesUntil: time(end) - 30 * 86_400 },
  };
}
const gone = (day, count, from = 0) => ({ day, still: some(0), gone: some(count, from) });
const money = (village, fund, locked) => ({ village, fund, locked, reporters: 0 });
function agreement(plots, more = {}) {
  const sum = (what) => plots.reduce((sum, { outcome }) => sum + outcome[what], 0);
  return {
    ...{ status: "standing", plots, references: ["20240825"], hasRadar: false },
    outcome: { kept: sum("kept"), lost: sum("lost"), unseen: sum("unseen") },
    period: [Number(inDays(-200)), Number(inDays(20))],
    ...{ amount: 5000, advance: 1000, bounty: 100 },
    ...{ now: money(1000, 0, 4100), then: money(1000, 4100, 0), best: money(5000, 100, 0) },
    ...more,
  };
}
const plain = (text) => text.replaceAll("\u00a0", " ");
const fund = (agreement) => plain(JSON.stringify(factsOf(agreement, true)));
const village = (agreement, shot, isWatched = false) =>
  plain(JSON.stringify(situation(agreement, isWatched, TEXTS.en, writer("en"), shot)));

test("after a loss, the rest of the forest is still awaited", () => {
  const alert = agreement([plot({ lost: 5, sights: [gone(inDays(-3), 5)] })], { status: "alert" });
  assert.match(fund(alert), /trees look gone on 5 % [^]*The rest of the forest must be seen/);
  assert.doesNotMatch(fund(alert), /will have/);
  assert.match(village(alert), /For the rest of your forest/);
  assert.match(village(alert, { use: "proof" }), /still had to be seen. Send it/);
});

test("when all the rest was seen, the loss has a price", () => {
  const seen = plot({ kept: 95, lost: 5, sights: [gone(inDays(-3), 5, 95)] });
  const alert = agreement([seen], { status: "alert", then: money(4750, 350, 0) });
  assert.match(fund(alert), /the village will have 4,750 dollars in all, and 350 come back/);
  assert.doesNotMatch(village(alert), /rest of your forest/);
});

test("a tiny loss is never 0 %", () => {
  const alarm = plot({ lost: 1, sights: [gone(inDays(-3), 1)] });
  const others = Array.from({ length: 9 }, () => plot({}));
  assert.match(fund(agreement([alarm, ...others], { status: "alert" })), /gone on 1 %/);
});

test("photos taken weeks apart cannot be cancelled by one more", () => {
  const sights = [gone(inDays(-50), 5), gone(inDays(-5), 5)];
  const alert = agreement([plot({ lost: 5, sights })], { status: "alert" });
  assert.match(fund(alert), /2 photos, one of them of [^]*not enough to prove the contrary/);
  assert.match(village(alert), /weeks apart/);
});

test("a parcel whose money has moved is not awaited any more", () => {
  const paid = plot({ kept: 70, lost: 10, settled: true, sights: [gone(inDays(-90), 10, 70)] });
  const half = agreement([paid, plot({ kept: PIXELS })]);
  assert.match(fund(half), /Only for the date[^]*The rest of the forest was seen standing/);
  assert.match(village(half), /money can come from/);
});

test("when the time is over, nobody is asked for a photo", () => {
  const over = agreement([plot({ end: inDays(-1) })]);
  assert.match(village(over), /Nothing. Just keep your forest[^]*The money can come now/);
  assert.match(village(agreement([plot({})])), /Press the button to show a photo/);
  assert.match(fund(over), /the money can move now/);
});
