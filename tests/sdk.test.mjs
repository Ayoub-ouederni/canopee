/** The tools that prepare the evidence. No network needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayOf, PRODUCT } from "../sdk/copernicus.js";
import { buildEvidence, fromHex, keyId, readBits, toHex } from "../sdk/evidence.js";
import { fit, locate } from "../sdk/place.js";
import { FILES, readReceipt } from "../sdk/prover.js";
import { demo, image, images, json, parcel, prover, read } from "./data.mjs";

const forest = (day, id) => {
  const pixels = prover.look(image(day).packs, parcel(id));
  return pixels.filter((pixel) => pixel.clear && pixel.forest).length;
};

test("the pixels tell the stories of the demo", () => {
  assert.equal(forest("20210717", "lost"), 81);
  assert.equal(forest("20260822", "lost"), 1);
  assert.equal(forest("20260822", "standing"), 81);
  assert.equal(forest("20250904", "cut") > 70, true);
  assert.equal(forest("20260822", "cut") < 10, true);
  // Haze hides the forest on 16 July 2026. The next picture shows all of it.
  assert.equal(forest("20260716", "haze") < 0.7 * 81, true);
  assert.equal(forest("20260731", "haze"), 81);
});

test("one picture is not enough to tell a crop from a forest", () => {
  const seen = images.map(({ day }) => forest(day, "field"));
  assert.equal(Math.max(...seen), 81);
  assert.equal(seen.filter((count) => count >= 0.9 * 81).length, 1);
});

test("every pack belongs to a file of the receipt that Copernicus signed", () => {
  for (const { day } of images) {
    const { message, packs } = image(day);
    const { hashes } = readReceipt(message);
    for (const name of FILES)
      assert.equal(prover.root(packs[name]), hashes[name], `${day} ${name}`);
  }
});

test("a pack cut from the original file is the pack of the repository", () => {
  const names = { classes: "SCL_20m", near: "B8A_60m", short: "B12_60m" };
  const { packs, message } = image("20260822");
  for (const name of FILES) {
    const original = read(`data/originals/20260822/${names[name]}.jp2`);
    assert.equal(prover.fileHash(name, original), readReceipt(message).hashes[name]);
    assert.deepEqual(prover.cutFile(name, original, demo.areas), packs[name]);
  }
});

test("evidence is small enough for one transaction", () => {
  for (const { id } of demo.parcels) {
    for (const { day } of images) {
      const evidence = buildEvidence(prover, image(day), parcel(id));
      const { message } = evidence.origin.values[0];
      const parts = FILES.map(
        (name) => evidence[name].data.length + evidence[name].siblings.length,
      );
      const size = parts.reduce((sum, part) => sum + part, message.length);
      assert.ok(size < 125_000, `${id} on ${day}: ${size} bytes`);
    }
  }
});

test("a parcel outside the pack is refused", () => {
  const far = { ...parcel("standing"), column: 10, row: 10 };
  assert.throws(() => prover.look(image("20260822").packs, far));
});

test("a parcel moves to the nearest place that the contract can read", () => {
  const free = parcel("standing");
  assert.deepEqual(fit(free), free);
  for (const side of [9, 24]) {
    for (let at = -5; at < 1_840; at += 1) {
      const moved = fit({ ...free, column: at, row: 1_840 - at, width: side, height: side });
      prover.check(moved);
      const wanted = Math.min(Math.max(at, 0), 1_830 - side);
      assert.ok(Math.abs(moved.column - wanted) <= side / 2, `${side} pixels at ${at}`);
    }
  }
  const across = { ...free, column: 1_276 };
  assert.throws(() => prover.check(across), /ParcelOnEdge/);
  assert.throws(() => buildEvidence(prover, image("20260822"), across), /ParcelOnEdge/);
});

test("a certificate leads to the name of its key", async () => {
  for (const { key, certificate } of json("deployments/testnet.json").keys) {
    assert.equal(await keyId(prover, read(`data/certificates/${certificate}`)), key);
  }
});

test("names of images", () => {
  for (const { product, day } of images) {
    assert.match(product, PRODUCT);
    assert.equal(dayOf(product), day);
  }
  assert.doesNotMatch(`${images[0].product}/../x`, PRODUCT);
});

test("coordinates lead to the right tile", () => {
  const places = [
    [48.8584, 2.2945, "31UDQ"],
    [40.6892, -74.0445, "18TWL"],
    [-33.8568, 151.2153, "56HLH"],
    [-1.2921, 36.8219, "37MBU"],
  ];
  for (const [latitude, longitude, tile] of places) {
    assert.equal(locate(latitude, longitude).tile, tile);
  }
  const { latitude, longitude } = json("data/backgrounds/places.json").standing;
  const { tile, column, row } = locate(latitude, longitude);
  const { column: left, row: top } = parcel("standing");
  assert.equal(tile, demo.tile);
  assert.ok(column >= left && column < left + 9 && row >= top && row < top + 9);
});

test("bits and hexadecimal", () => {
  assert.deepEqual(readBits(Uint8Array.of(0b10100000), 4), [true, false, true, false]);
  assert.equal(toHex(fromHex("00ff10")), "00ff10");
});
