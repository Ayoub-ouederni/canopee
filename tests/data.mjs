/** The demo data, read from the disk of this repository. */
import fs from "node:fs";
import { FILES, Prover } from "../sdk/prover.js";

const root = new URL("../", import.meta.url);
export const read = (path) => new Uint8Array(fs.readFileSync(new URL(path, root)));
export const json = (path) => JSON.parse(fs.readFileSync(new URL(path, root), "utf8"));

export const demo = json("data/demo.json");
export const images = json("data/images/index.json");
export const prover = await Prover.load(read("sdk/prover.wasm"));

export function parcel(id) {
  const { column, row, width, height } = demo.parcels.find((parcel) => parcel.id === id);
  return { tile: demo.tile, column, row, width, height };
}

export function image(day) {
  const { key } = images.find((image) => image.day === day);
  const file = (name) => read(`data/images/${day}/${name}`);
  const packs = Object.fromEntries(FILES.map((name) => [name, file(`${name}.pack`)]));
  return { key, message: file("receipt.txt"), signature: file("receipt.sig"), packs };
}
