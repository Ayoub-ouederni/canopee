/**
 * Compares the rule of the contract with the official maps of clearings of Brazil, on one satellite
 * tile: maps, then one photo and one radar image per month, then the tables. What is already in
 * `cache/radar/` is not made again. Needs uv, which fetches the Python packages by itself.
 *
 *   npm run study -- 22MDB       one of the tiles of `tools/python/labels.py`
 *   npm run study -- 23MLN       the savanna: could the radar follow it?
 *   npm run study -- 20LKQ --fine 20190623 20210801 20230712 20240716 20250716 20260815
 *                                the same rule with pixels of 20 m: three references, then the tests
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileUrls } from "../sdk/copernicus.js";
import { bytes, json, root, search } from "./copernicus.mjs";
import { stop } from "./stellar.mjs";

const [tile, ...rest] = process.argv.slice(2);
if (!/^\d{2}[A-Z]{3}$/.test(tile ?? "")) stop("Which tile? For example: npm run study -- 22MDB");
const folder = path.join(root, "cache/radar");
fs.mkdirSync(folder, { recursive: true });

function run(command, options) {
  const { status } = spawnSync(command, options, { stdio: "inherit" });
  if (status !== 0) stop(`${options.find((one) => /\.(py|mjs)$/.test(one))} did not finish`);
}
function python(script, packages, ...options) {
  const needed = ["numpy", "rasterio", ...packages].flatMap((name) => ["--with", name]);
  const file = path.join(root, "tools/python", script);
  run("uv", ["run", "-q", "--no-project", ...needed, "python", file, ...options]);
}
/** The savanna has a map of its own, and photos do not see its clearings well: only the radar here. */
const isSavanna = tile === "23MLN";

/** Does a step unless its result is there. */
function once(result, step) {
  if (!fs.existsSync(path.join(folder, result))) step();
}

once(`labels-${tile}.npz`, () => python("labels.py", [], tile, folder));

if (rest[0] === "--fine") {
  const fine = path.join(root, "cache/fine");
  fs.mkdirSync(fine, { recursive: true });
  const whole = { tile, column: 0, row: 0, width: 1_830, height: 1_830 };
  await Promise.all(
    rest.slice(1).map(async (day) => {
      const [{ product }] = await search(whole, { date: day });
      const { near, short } = await fileUrls(product, json);
      for (const [name, url] of Object.entries({ near, short })) {
        const file = path.join(fine, `${day}-T${tile}-${name}.jp2`);
        const address = url.replace("%2FR60m%2F", "%2FR20m%2F").replace("_60m.jp2", "_20m.jp2");
        if (!fs.existsSync(file)) fs.writeFileSync(file, await bytes(address));
      }
    }),
  );
  python("fine_study.py", ["imagecodecs", "scipy"], tile, folder, fine);
} else {
  // This file also says which places of the tile the radar looks at.
  once(`photo-${tile}.npz`, () => {
    for (const years of ["2019-2021", "2023-2023", "2024-2024", "2025-2025", "2026-2026"]) {
      const photos = path.join(root, "tools/study-photos.mjs");
      once(`photos-${tile}-${years}.json`, () => run("node", [photos, tile, ...years.split("-")]));
    }
    python("photo_windows.py", ["imagecodecs"], tile, folder);
  });
  for (const band of ["vh", "vv"]) {
    const all = ["2019-2020", "2021-2022", "2023-2024", "2025-2026"];
    for (const years of all.slice(isSavanna ? 1 : 0)) {
      const result = `radar-${tile}-${band}-${years}.npz`;
      once(result, () => python("radar_windows.py", [], tile, folder, band, years));
    }
  }
  if (isSavanna) python("savanna.py", [], folder, tile);
  else {
    console.log("\nOne look at a parcel");
    python("radar_study.py", [], folder, `${tile}:all`);
    console.log("\nWhole agreements");
    python("agreements.py", [], folder, `${tile}:all`);
    console.log("\nWhat a watcher brings");
    python("watcher.py", [], folder, tile);
  }
}
