/** Which photos accuse, and which ones can still answer: the same cases as `judge.rs`. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { alarmOf, answersLoss, proofDays } from "../sdk/alarm.js";

const bits = (letters, letter) => [...letters].map((one) => one === letter);
/** `S` stands, `G` is gone, `.` is hidden. */
const sight = (day, letters) => ({ day, still: bits(letters, "S"), gone: bits(letters, "G") });
const parcel = (lost, ...sights) => ({ lost: bits(lost, "L"), sights });

test("one photo accuses: the next 30 days can answer", () => {
  assert.equal(alarmOf([parcel("...", sight("20270301", "SS."))]), undefined);
  assert.deepEqual(alarmOf([parcel("LL.", sight("20270301", "GGS"))]), {
    day: "20270301",
    days: ["20270301"],
    answer: ["20270302", "20270331"],
  });
});

test("each photo that accuses has its own 30 days", () => {
  const both = (second) => alarmOf([parcel("L", sight("20261210", "G"), sight(second, "G"))]);
  assert.deepEqual(both("20261215").answer, ["20261216", "20270109"]);
  // Too far apart: one photo cannot answer both.
  assert.equal(both("20270120").answer, undefined);
  assert.deepEqual(both("20270120").days, ["20261210", "20270120"]);
});

test("a photo that was answered does not accuse any more", () => {
  const sights = [sight("20270301", "G."), sight("20270410", ".G"), sight("20270415", ".S")];
  assert.deepEqual(alarmOf([parcel("L.", ...sights)]).days, ["20270301"]);
  // The answer of April came too late for March.
  const late = [sight("20270301", "G"), sight("20270410", "S")];
  assert.deepEqual(alarmOf([parcel("L", ...late)]).days, ["20270301"]);
});

test("a photo is only an answer if it shows the lost trees in time", () => {
  const lost = parcel("L.", sight("20270301", "G."));
  assert.equal(answersLoss(lost, "20270320", [true, false]), true);
  assert.equal(answersLoss(lost, "20270320", [false, true]), false);
  assert.equal(answersLoss(lost, "20270401", [true, true]), false);
  assert.equal(answersLoss(lost, "20270301", [true, true]), false);
});

test("the proof of a short period starts with it", () => {
  assert.deepEqual(proofDays("20261201", "20270831"), ["20270603", "20270930"]);
  assert.deepEqual(proofDays("20260601", "20260716"), ["20260601", "20260815"]);
});
