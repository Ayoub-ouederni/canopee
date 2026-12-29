/**
 * Downloads the photos of the radar study into `cache/`, each one checked against its receipt: the
 * three clearest references from 2019 to 2021, then one photo per month from 2023 to 2026, the
 * nearest to the middle of the month whatever the clouds. Writes their names in
 * `cache/radar/photos-<tile>.json`.
 *
 *   node tools/study-photos.mjs <tile> <first year> <last year>     years below 2022: references
 */
import fs from "node:fs";
import path from "node:path";
import { NoReceipt, PRODUCT, dayOf } from "../sdk/copernicus.js";
import { fetchFiles, fetchReceipt, root, search } from "./copernicus.mjs";

const [tile, first, last] = process.argv.slice(2);
const parcel = { tile, column: 0, row: 0, width: 1_830, height: 1_830 };
const BUCKET = "https://storage.googleapis.com/storage/v1/b/gcp-public-data-sentinel-2/o";

/** Every photo of a tile in the public copy, oldest version of each shot first. */
async function list() {
  const names = [];
  const folder = `L2/tiles/${tile.slice(0, 2)}/${tile[2]}/${tile.slice(3)}/S2`;
  for (let page = ""; page !== undefined;) {
    const query = new URLSearchParams({
      prefix: folder,
      delimiter: "/",
      maxResults: "5000",
      pageToken: page,
    });
    const answer = await (await fetch(`${BUCKET}?${query}`)).json();
    names.push(
      ...(answer.prefixes ?? []).map((prefix) => prefix.split("/").at(-2).replace(".SAFE", "")),
    );
    page = answer.nextPageToken;
  }
  return names
    .filter((name) => PRODUCT.test(name))
    .sort((a, b) => (a.slice(45) < b.slice(45) ? -1 : 1));
}

/** Downloads the first photo of a list that has a detailed receipt. */
async function take(products) {
  for (const product of products) {
    try {
      await fetchFiles(product, await fetchReceipt(product));
      return product;
    } catch (error) {
      if (!(error instanceof NoReceipt)) console.error(`${product}: ${error.message}`);
    }
  }
}

const choices = [];
if (Number(last) < 2022) {
  for (let year = Number(first); year <= Number(last); year++) {
    const found = await search(parcel, { date: `${year}06-${year}10`, clearest: true, limit: 12 });
    choices.push(found.map(({ product }) => product));
  }
} else {
  const names = await list();
  for (let year = Number(first); year <= Number(last); year++) {
    for (let month = 1; month <= 12; month++) {
      const start = `${year}${String(month).padStart(2, "0")}`;
      const distance = (name) => Math.abs(Number(dayOf(name).slice(6)) - 15);
      const found = names.filter((name) => dayOf(name).startsWith(start));
      choices.push(found.sort((a, b) => distance(a) - distance(b)).slice(0, 6));
    }
  }
}
const taken = [];
const queue = choices.entries();
const worker = async () => {
  for (const [at, products] of queue) taken[at] = await take(products);
};
await Promise.all(Array.from({ length: 6 }, worker));
const file = path.join(root, `cache/radar/photos-${tile}-${first}-${last}.json`);
fs.writeFileSync(file, JSON.stringify(taken.filter(Boolean), null, 1));
console.log(tile, first, last, `${taken.filter(Boolean).length} photos of ${choices.length}`);
