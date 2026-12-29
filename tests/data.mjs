/** The demo data, read from the disk of this repository. */
import fs from "node:fs";
import { FILES, Prover } from "../sdk/prover.js";
import { BANDS, unpackBand } from "../sdk/radar.js";
import { judge, usualOf } from "../sdk/rule.js";

const root = new URL("../", import.meta.url);
export const read = (path) => new Uint8Array(fs.readFileSync(new URL(path, root)));
export const json = (path) => JSON.parse(fs.readFileSync(new URL(path, root), "utf8"));

export const demo = json("data/demo.json");
export const images = json("data/images/index.json");
export const echoes = json("data/radar/index.json");
export const prover = await Prover.load(read("sdk/prover.wasm"));

const story = (id) => demo.parcels.find((parcel) => parcel.id === id);
const tileOf = (id) => demo.areas.find(({ name }) => name === story(id).area).tile;

export function parcel(id) {
  const { column, row, width, height } = story(id);
  return { tile: tileOf(id), column, row, width, height };
}

/** The images of the repository that show a parcel. */
export function imagesOf(id) {
  return images.filter(({ product }) => product.includes(`_T${tileOf(id)}_`));
}

export function image(day) {
  const { key } = images.find((image) => image.day === day);
  const file = (name) => read(`data/images/${day}/${name}`);
  const packs = Object.fromEntries(FILES.map((name) => [name, file(`${name}.pack`)]));
  return { key, message: file("receipt.txt"), signature: file("receipt.sig"), packs };
}

/** What `buildRadarEvidence` needs to show a parcel on a radar image. */
export function echo(day, id) {
  const { certificate, ...found } = echoes.find((echo) => echo.day === day);
  const file = (name) => read(`data/radar/${day}/${name}`);
  const bands = BANDS.map((band) => [band, unpackBand(file(`${id}-${band}.pack`))]);
  const receipt = { message: file("receipt.txt"), signature: file("receipt.sig") };
  return { ...found, ...receipt, bands: Object.fromEntries(bands) };
}

/** What the rule says of each pixel of a parcel on a day: see `judge`. */
export function views(day, id) {
  const look = (day) => prover.look(image(day).packs, parcel(id));
  const usual = usualOf(story(id).references.map(look));
  return look(day).map((pixel, i) => judge(usual[i], pixel));
}
