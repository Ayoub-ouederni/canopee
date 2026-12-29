/**
 * Measures how often the rule of the contract is wrong, on every parcel of a satellite tile.
 * It downloads fifteen complete images (about 150 MB) into `cache/` and checks each one against
 * its signed receipt. Needs uv, which fetches the Python packages by itself.
 *
 *   npm run study [-- --parts 5]
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fetchFiles, fetchReceipt, root, search } from "./copernicus.mjs";

const TILE = { tile: "20LKP", column: 0, row: 0, width: 1_830, height: 1_830 };
const REFERENCES = ["20190807", "20210707", "20230722"];
const PERIOD = [
  ...["20260716", "20260731", "20260805", "20260815", "20260822", "20260825"],
  ...["20260904", "20260919", "20260929", "20261004", "20261014", "20261024"],
];

const folders = [];
for (const day of [...REFERENCES, ...PERIOD]) {
  const [{ product }] = await search(TILE, { date: day });
  await fetchFiles(product, await fetchReceipt(product));
  folders.push(path.join(root, "cache", product));
  console.error(`checked ${product}`);
}
const packages = ["--with", "numpy", "--with", "imagecodecs"];
const script = path.join(root, "tools/python/false_alarms.py");
const options = [...process.argv.slice(2), ...folders];
const { status } = spawnSync("uv", ["run", "--no-project", ...packages, script, ...options], {
  stdio: "inherit",
});
process.exit(status ?? 1);
