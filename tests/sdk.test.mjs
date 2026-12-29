/** The tools that prepare the evidence. No network needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dayOf,
  isSameSeason,
  issuerUrl,
  locate,
  NoReceipt,
  PRODUCT,
  readTraces,
  search,
} from "../sdk/copernicus.js";
import {
  buildEvidence,
  buildRadarEvidence,
  fromHex,
  keyId,
  readBits,
  toHex,
  weigh,
} from "../sdk/evidence.js";
import { Refusal, retry } from "../sdk/network.js";
import { fit, IMAGE, LARGEST, middle, pixelAt, radarShift, split } from "../sdk/place.js";
import { FILES, readReceipt } from "../sdk/prover.js";
import { FOREST } from "../sdk/rule.js";
import { demo, image, images, imagesOf, json, parcel, prover, read, views } from "./data.mjs";

/** Largest transaction of the network, in bytes. */
const TRANSACTION = 132_096;

const count = (day, id, view) => views(day, id).filter((found) => found === view).length;

test("the photos tell the stories of the demo", () => {
  assert.equal(count("20260822", "standing", "still"), 81);
  assert.equal(count("20210717", "lost", "still"), 81);
  assert.equal(count("20230722", "lost", "gone") > 55, true);
  assert.equal(count("20250904", "cut", "still"), 78);
  assert.equal(count("20260716", "cut", "gone"), 70);
  // Haze hides the forest on 16 July 2026. The next photo shows all of it.
  assert.equal(count("20260716", "haze", "gone"), 19);
  assert.equal(count("20260731", "haze", "still"), 81);
  // In the rainy season, clouds hide both parcels: only the radar can tell them apart.
  assert.equal(count("20250812", "clearing", "gone"), 54);
  assert.equal(count("20260117", "clearing", "hidden"), 81);
  assert.equal(count("20260117", "rain", "hidden"), 81);
  assert.equal(count("20260427", "rain", "still"), 81);
});

test("three photos of different years tell a crop from a forest", () => {
  const green = ({ day }) => {
    const pixels = prover.look(image(day).packs, parcel("field"));
    return pixels.filter(({ clear, index }) => clear && index >= FOREST).length;
  };
  const seen = imagesOf("field").map(green);
  // On one day, the whole field is as green as a forest. On the others, it is not.
  assert.equal(Math.max(...seen), 81);
  assert.equal(seen.filter((pixels) => pixels >= 0.9 * 81).length, 1);
  assert.equal(count("20260822", "field", "none"), 79);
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
  const areas = demo.areas.filter(({ tile }) => tile === "20LKP");
  for (const name of FILES) {
    const original = read(`data/originals/20260822/${names[name]}.jp2`);
    assert.equal(prover.fileHash(name, original), readReceipt(message).hashes[name]);
    assert.deepEqual(prover.cutFile(name, original, areas), packs[name]);
  }
});

test("a photo of a parcel is small enough for one transaction", () => {
  for (const { id } of demo.parcels) {
    for (const { day } of imagesOf(id)) {
      const evidence = buildEvidence(prover, image(day), parcel(id));
      const size = weigh(evidence) + evidence.origin.values[0].message.length;
      assert.ok(size < TRANSACTION - 7_000, `${id} on ${day}: ${size} bytes`);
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

test("a large piece of land becomes parcels that the contract can read", () => {
  const land = { tile: "22MDB", column: 170, row: 500, width: 100, height: 30 };
  const parcels = split(land);
  const covered = new Set();
  for (const { tile, column, row, width, height } of parcels) {
    prover.check({ tile, column, row, width, height });
    assert.equal(tile, land.tile);
    assert.ok(width <= LARGEST && height <= LARGEST);
    for (let y = row; y < row + height; y++) {
      for (let x = column; x < column + width; x++) {
        assert.ok(!covered.has(`${x} ${y}`), "two parcels share a pixel");
        covered.add(`${x} ${y}`);
      }
    }
  }
  assert.equal(covered.size, 100 * 30);
  assert.deepEqual(split(parcel("standing")), [parcel("standing")]);
});

test("hills move what the radar sees", async () => {
  const flat = async () => ({ elevation: [200, 200, 200] });
  const hills = async () => ({ elevation: [100, 250, 400] });
  assert.equal(await radarShift(parcel("rain"), flat), 0);
  assert.equal(await radarShift(parcel("rain"), hills), 541);
});

test("a certificate leads to the name of its key", async () => {
  for (const { key, certificate } of json("deployments/testnet.json").keys) {
    assert.equal(await keyId(prover, read(`data/certificates/${certificate}`)), key);
  }
});

test("a certificate tells where its issuer is", () => {
  const address = (name) => issuerUrl(read(`data/certificates/${name}.der`));
  assert.equal(
    address("copernicus-2025-12-19"),
    "http://cacerts.geotrust.com/GeoTrustTLSRSACAG1.crt",
  );
  assert.equal(address("lets-encrypt-2026-11-27"), "http://yr1.i.lencr.org/");
});

test("names of images", () => {
  for (const { product, day } of images) {
    assert.match(product, PRODUCT);
    assert.equal(dayOf(product), day);
  }
  assert.doesNotMatch(`${images[0].product}/../x`, PRODUCT);
});

test("coordinates lead to a pixel of a tile", () => {
  // Real tiles, also at the edges of the zones and bands of the grid, where names are irregular.
  const places = [
    [48.8584, 2.2945, "31UDQ"],
    [48.69, 6.18, "31UGP"],
    [47.9, 8.2, "32UMU"],
    [60.39, 5.32, "32VKN"],
    [40.6892, -74.0445, "18TWL"],
    [-33.8568, 151.2153, "56HLH"],
    [-1.2921, 36.8219, "37MBU"],
    [-3.1, -59.8, "20MRB"],
    [0.5, 24.3, "34NHF"],
    [-16.85, 179.99, "01KAB"],
  ];
  for (const [latitude, longitude, tile] of places) {
    const pixel = pixelAt(tile, latitude, longitude);
    const isInside = (at) => at >= 0 && at < IMAGE;
    assert.ok(isInside(pixel.column) && isInside(pixel.row), `${tile} ${JSON.stringify(pixel)}`);
    const back = middle({ ...pixel, width: 1, height: 1 });
    assert.ok(Math.abs(back.latitude - latitude) < 5e-4, tile);
    const apart = Math.abs(back.longitude - longitude) * Math.cos((latitude * Math.PI) / 180);
    assert.ok(apart < 5e-4, tile);
  }
  const { latitude, longitude } = json("data/backgrounds/places.json").standing;
  const back = middle(parcel("standing"));
  assert.ok(Math.abs(back.latitude - latitude) < 1e-4);
  assert.ok(Math.abs(back.longitude - longitude) < 1e-4);
});

test("the catalogue tells which tile shows a place", async () => {
  const answer = (...tiles) => ({
    features: tiles.map((tile) => ({ id: images[0].product.replace("20LKP", tile) })),
  });
  // Two tiles show Nancy. In the first one it is closer to the edge.
  const found = await locate(48.69, 6.18, async () => answer("31UGP", "31UGQ", "31UGP"));
  assert.deepEqual(found, pixelAt("31UGQ", 48.69, 6.18));
  await assert.rejects(
    locate(-55, 0, async () => answer()),
    /do not look at this place/,
  );
  await assert.rejects(locate(999, 0), RangeError);
});

test("a loss only counts in the season of a reference", () => {
  assert.equal(isSameSeason("20270831", "20250801"), true);
  assert.equal(isSameSeason("20270901", "20250801"), false);
  assert.equal(isSameSeason("20270114", "20201215"), true);
  assert.equal(isSameSeason("20270115", "20201215"), false);
  assert.equal(isSameSeason("20270330", "20240229"), true);
  assert.equal(isSameSeason("20270331", "20240229"), false);
  assert.equal(isSameSeason("20280330", "20240229"), true);
  assert.equal(isSameSeason("20280129", "20240229"), false);
});

test("bits and hexadecimal", () => {
  assert.deepEqual(readBits(Uint8Array.of(0b10100000), 4), [true, false, true, false]);
  assert.equal(toHex(fromHex("00ff10")), "00ff10");
});

test("the search gives the first version of an image, and only what can be downloaded", async () => {
  const first = "S2B_MSIL2A_20230722T143729_N0509_R096_T20LKP_20230722T185154";
  const again = "S2B_MSIL2A_20230722T143729_N0510_R096_T20LKP_20240929T075046";
  const missing = "S2A_MSIL2A_20230717T143731_N0510_R096_T20LKP_20240913T001236";
  const latest = "S2B_MSIL2A_20260904T143739_N0512_R096_T20LKP_20260904T181301";
  const old = "S2B_MSIL2A_20190807T143751_N0213_R096_T20LKP_20190807T185154";
  const asked = [];
  const answer = async (url) => {
    asked.push(url);
    if (url.includes("/search?")) {
      const feature = (id, i) => ({ id, properties: { "eo:cloud_cover": i } });
      return { features: [latest, again, missing, old].map(feature) };
    }
    const folders = (names) => names.map((name) => `L2/tiles/20/L/KP/${name}.SAFE/`);
    return url.endsWith("pageToken=")
      ? { prefixes: folders([again, first]), nextPageToken: "next" }
      : { prefixes: folders([latest, old]) };
  };
  const found = await search(parcel("lost"), answer, { date: "2023", clouds: 30 });
  assert.deepEqual(found, [
    { product: latest, day: "20260904", clouds: 0 },
    { product: first, day: "20230722", clouds: 1 },
  ]);
  const query = new URL(asked.find((url) => url.includes("/search?"))).searchParams;
  assert.equal(query.get("datetime"), "2023-01-01T00:00:00.000Z/2023-12-31T23:59:59.000Z");
  assert.equal(query.get("filter"), "grid:code='MGRS-20LKP' AND eo:cloud_cover<=30");
});

test("an image without a list of its files is refused by name", () => {
  const traces = [{ event: "CREATE", signature: { message: "S2B.SAFE.zip" } }];
  assert.throws(() => readTraces(traces, "S2B"), NoReceipt);
});

test("a server that stumbles is asked again, a contract that refuses is not", async (t) => {
  t.mock.method(globalThis, "setTimeout", (resume) => resume());
  const failing = (times, error) => {
    const job = async () => {
      job.calls++;
      if (job.calls <= times) throw error;
      return "done";
    };
    return Object.assign(job, { calls: 0 });
  };
  const busy = failing(2, new Error("503"));
  assert.equal(await retry(busy), "done");
  const down = failing(9, new Error("503"));
  await assert.rejects(retry(down), /503/);
  assert.equal(down.calls, 3);
  const refused = failing(9, new Refusal("ImageModified"));
  await assert.rejects(retry(refused), Refusal);
  assert.equal(refused.calls, 1);
});
