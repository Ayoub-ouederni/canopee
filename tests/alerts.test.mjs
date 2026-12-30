/** What the fund is told, and when. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { alertsOf, endingOf } from "../sdk/alerts.js";
import { suspectOf } from "../sdk/plan.js";

/** An agreement on 100 pixels, whose last useful image is of 30 September 2027. */
const watched = ({ standing = 0, gone = 0, suspected = 0, settled = false, ...more }) => {
  const unseen = 100 - standing - gone;
  const settles_at = "2027-12-05T00:00:00.000Z";
  return {
    agreement: "a".repeat(64),
    place: "Pará",
    hectares: 36,
    proof_days: ["20270603", "20270930"],
    has_radar: true,
    looked: [],
    parcels: [{ index: 0, standing, gone, unseen, settled, settles_at }],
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
  const alarm = { day: "20270301", days: ["20270301"], answer: ["20270302", "20270331"] };
  const [{ kind, title, body }] = alertsOf(watched({ gone: 40, alarm }), "20270402");
  assert.equal(kind, "loss");
  assert.equal(title, "Trees look gone: 36 hectares in Pará");
  assert.match(body, /1 March 2027[^]*40 %[^]*14 hectares/);
  assert.match(body, /between 2 March 2027 and 31 March 2027, cancels/);
  assert.match(body, /5 December 2027/);
  const late = { day: "20270301", days: ["20270301", "20270501"] };
  const [{ body: other }] = alertsOf(watched({ gone: 40, alarm: late }), "20270502");
  assert.match(other, /2 satellite photos[^]*not enough to cancel/);
});

test("a suspicion is told softly, unless it is tiny, and again when it doubles", () => {
  assert.deepEqual(told({ suspected: 7 }, "20270115"), []);
  assert.deepEqual(told({ suspected: 8 }, "20270115"), ["loss suspected 0"]);
  assert.deepEqual(told({ suspected: 15 }, "20270115"), ["loss suspected 0"]);
  assert.deepEqual(told({ suspected: 90 }, "20270115"), ["loss suspected 3"]);
});

test("the end of an alert is only good news if an image shows it", () => {
  const ending = (agreement, kind) => endingOf(watched(agreement), kind);
  assert.match(ending({ standing: 30 }, "loss"), /^Good news/);
  assert.match(ending({ standing: 30, gone: 20 }, "loss"), /was not paid/);
  assert.match(ending({ suspected: 3 }, "loss"), /most of these trees/);
  assert.match(ending({ standing: 60, gone: 40 }, "missing"), /60 % was seen[^]*40 % looks gone/);
  assert.match(ending({ settled: true }, "missing"), /closed/);
});

test("only the latest view of each pixel makes a suspicion", () => {
  const VIEWS = { S: "still", G: "gone", D: "doubt", H: "hidden" };
  const photo = (day, letters) => ({ day, views: [...letters].map((letter) => VIEWS[letter]) });
  const lost = [false, false, false, true];
  const suspects = (...photos) => suspectOf({ lost, sights: [] }, photos);
  assert.deepEqual(suspects(photo("20270101", "SGHG")), { pixels: 1, days: ["20270101"] });
  const both = suspects(photo("20270101", "GGGG"), photo("20270111", "SDHS"));
  assert.deepEqual(both, { pixels: 2, days: ["20270101"] });
  const sight = (day, still) => ({ day, still: Array(4).fill(still), gone: Array(4).fill(!still) });
  const known = (day, still, ...photos) => suspectOf({ lost, sights: [sight(day, still)] }, photos);
  assert.equal(known("20270201", true, photo("20270101", "GGGG")).pixels, 0);
  // The contract already saw this photo, and the radar answered it.
  assert.equal(known("20270201", false).pixels, 0);
  assert.equal(known("20270201", false, photo("20270210", "GHHH")).pixels, 1);
});

/** Runs the command against a GitHub that only exists here. Returns what it changed. */
async function alert(issues, ...results) {
  const calls = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const piece of request) body += piece;
    if (request.method !== "GET") calls.push([request.method, request.url, JSON.parse(body)]);
    response.end(JSON.stringify(request.method === "GET" ? issues : {}));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const folder = mkdtempSync(path.join(tmpdir(), "canopee-"));
  writeFileSync(path.join(folder, "watch.json"), JSON.stringify(results));
  const env = {
    ...process.env,
    GITHUB_TOKEN: "none",
    GITHUB_REPOSITORY: "a/b",
    GITHUB_API_URL: `http://localhost:${server.address().port}`,
  };
  const command = ["tools/alert.mjs", path.join(folder, "watch.json"), "--send"];
  await promisify(execFile)(process.execPath, command, { env });
  server.close();
  rmSync(folder, { recursive: true });
  return calls.map(([method, url, { state, body }]) => {
    const stage = /<!-- canopee \w+ (.+) -->/.exec(body ?? "")?.[1];
    return [method, url.replace("/repos/a/b/", ""), state, stage].filter(Boolean).join(" ");
  });
}
const issue = (state, stage, type = "Bot") => ({
  ...{ number: 5, state, user: { type } },
  body: `Text\n<!-- canopee ${"a".repeat(64)} ${stage} -->`,
});

test("the same alert is not sent twice, even if someone closed it by hand", async () => {
  const doubt = watched({ suspected: 20 });
  assert.deepEqual(await alert([], doubt), ["POST issues loss suspected 1"]);
  for (const state of ["open", "closed"]) {
    assert.deepEqual(await alert([issue(state, "loss suspected 1")], doubt), []);
    assert.deepEqual(await alert([issue(state, "loss suspected 3")], doubt), []);
    assert.deepEqual(await alert([issue(state, "loss suspected 0")], doubt), [
      "POST issues/5/comments",
      "PATCH issues/5 open loss suspected 1",
    ]);
  }
  // An old trouble that was over, or the issue of a stranger, does not hide a new one.
  const news = ["POST issues loss suspected 1"];
  assert.deepEqual(await alert([issue("closed", "loss over and closed")], doubt), news);
  assert.deepEqual(await alert([issue("open", "loss suspected 1", "User")], doubt), news);
});

test("an alert closes once, when the trouble is over", async () => {
  const end = "PATCH issues/5 closed loss over and closed";
  const quiet = watched({});
  assert.deepEqual(await alert([issue("open", "loss suspected 1")], quiet), [
    "POST issues/5/comments",
    end,
  ]);
  assert.deepEqual(await alert([issue("closed", "loss suspected 1")], quiet), [end]);
  assert.deepEqual(await alert([issue("closed", "loss over and closed")], quiet), []);
  // A suspect photo that did not open today is no good news.
  const unread = { ...quiet, unread: ["20270101"] };
  assert.deepEqual(await alert([issue("open", "loss suspected 1")], unread), []);
  // Nothing is known of an agreement that could not be read.
  const failed = { agreement: "a".repeat(64), error: "The network does not answer" };
  assert.deepEqual(await alert([issue("open", "loss suspected 1")], failed), []);
});
