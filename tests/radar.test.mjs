/** The radar images: which ones to compare, and what proves them. No network needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRadarEvidence } from "../sdk/evidence.js";
import {
  BANDS,
  chooseRadar,
  packBand,
  RADAR_PRODUCT,
  radarDay,
  readRadarReceipt,
  searchRadar,
  splitLines,
  weighPieces,
} from "../sdk/radar.js";
import { demo, echo, echoes, parcel, read } from "./data.mjs";

/** Largest transaction of the network, in bytes. */
const TRANSACTION = 132_096;

const { passes, references } = demo.radar;

test("names of images", () => {
  for (const { product, day } of echoes) {
    assert.match(product, RADAR_PRODUCT);
    assert.equal(radarDay(product), day);
  }
  assert.doesNotMatch(`${echoes[0].product}_COG`, RADAR_PRODUCT);
  assert.doesNotMatch(`../${echoes[0].product}`, RADAR_PRODUCT);
});

test("a receipt tells where its four files are", () => {
  for (const { day, product, entries } of echoes) {
    const message = read(`data/radar/${day}/receipt.txt`);
    const found = readRadarReceipt(message, product);
    assert.deepEqual(found.entries, entries);
    const hashes = BANDS.flatMap((band) => Object.values(found.hashes[band]));
    assert.equal(new Set(hashes).size, 4);
    for (const hash of hashes) assert.match(hash, /^[0-9a-f]{64}$/);
    assert.throws(() =>
      readRadarReceipt(
        message,
        passes.find((name) => name !== product),
      ),
    );
  }
});

test("each band of a parcel fits in one transaction, receipt included", () => {
  for (const { day } of echoes) {
    for (const id of demo.radar.parcels) {
      const image = echo(day, id);
      for (const band of BANDS) {
        const { parts } = image.bands[band];
        assert.equal(parts.length, 1);
        const evidence = buildRadarEvidence(image, band, parts[0]);
        const receipt = evidence.origin.values[0].message.length;
        const size = weighPieces(evidence.image) + weighPieces(evidence.calibration) + receipt;
        assert.ok(size < TRANSACTION - 4_000, `${id} on ${day}: ${size} bytes`);
      }
    }
  }
});

test("a band keeps all its pieces in a small file", () => {
  const file = read("data/radar/20260116/rain-vh.pack");
  assert.deepEqual(packBand(echo("20260116", "rain").bands.vh), file);
});

test("lines are split when they do not fit in one transaction", () => {
  const window = { row: 1_000, height: 100 };
  const empty = new Uint8Array();
  const pieces = (first, end) => ({
    spans: empty,
    siblings: empty,
    data: new Uint8Array(3_000 * (end - first)),
  });
  const parts = splitLines(window, pieces, 20_000);
  assert.deepEqual(
    parts.map(({ first_line, lines }) => [first_line, lines]),
    [
      [1_000, 34],
      [1_034, 34],
      [1_068, 32],
    ],
  );
  const huge = () => ({ spans: empty, siblings: empty, data: new Uint8Array(200_000) });
  assert.throws(() => splitLines(window, huge, 0), /does not fit/);
});

test("the nine images of the demo are those that the rule chooses", () => {
  const known = echoes.map(({ product, day }) => ({ product, day }));
  const first = known.find(({ product }) => product === passes[0]);
  const chosen = chooseRadar(known, first);
  assert.deepEqual(
    chosen.passes.map(({ product }) => product),
    passes,
  );
  assert.deepEqual(
    chosen.references.map(({ product }) => product),
    references,
  );
  // The last pass has no other one after it.
  assert.equal(chooseRadar(known, known.at(-1)), undefined);
});

test("references come from the same season of three different years", () => {
  const every = (start, end, step) => {
    const images = [];
    for (let time = Date.parse(start); time <= Date.parse(end); time += step * 86_400_000) {
      images.push({ day: new Date(time).toISOString().slice(0, 10).replaceAll("-", "") });
    }
    return images;
  };
  const images = every("2020-01-01", "2026-12-31", 12);
  const first = images.find(({ day }) => day >= "20260601");
  const { passes, references } = chooseRadar(images, first);
  assert.equal(passes.length, 3);
  assert.deepEqual(
    references.map(({ day }) => day.slice(0, 4)),
    ["2023", "2023", "2024", "2024", "2025", "2025"],
  );
  for (const { day } of references) assert.ok(day.slice(4) > "0510" && day.slice(4) < "0815", day);
  // A satellite that stopped for a year is replaced by an older year, but not by another season.
  const gap = images.filter(({ day }) => !day.startsWith("2024"));
  assert.equal(chooseRadar(gap, first).references[0].day.slice(0, 4), "2022");
  const winter = images.filter(({ day }) => day >= "20260101" || day.slice(4) < "0301");
  assert.equal(chooseRadar(winter, first), undefined);
});

test("the search only gives images that have a public copy", async () => {
  const [one, two] = echoes.map(({ product }) => product);
  const asked = [];
  const answer = async (url) => {
    asked.push(url);
    if (url.includes("planetarycomputer")) return { features: [{ id: one.slice(0, 62) }] };
    const Attributes = [
      { Name: "relativeOrbitNumber", Value: 68 },
      { Name: "orbitDirection", Value: "DESCENDING" },
    ];
    return { value: [one, two].map((product) => ({ Name: `${product}.SAFE`, Attributes })) };
  };
  const found = await searchRadar(parcel("rain"), answer, "20230101", "20230301");
  assert.deepEqual(found, [{ product: one, day: "20230120", orbit: "68 DESCENDING" }]);
  const { searchParams } = new URL(asked.find((url) => url.includes("dataspace")));
  assert.match(searchParams.get("$filter"), /ContentDate\/Start ge 2023-01-01T00:00:00.000Z/);
});
