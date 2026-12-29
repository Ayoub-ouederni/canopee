/**
 * Any place on Earth. Pictures come straight from the public archives; receipts go through the
 * small relay of `serve.mjs`, because the servers of Copernicus do not answer to web pages.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { fileUrls, NoReceipt, readTraces, search } from "../../../sdk/copernicus.js";
import { addCertificate, keyId } from "../../../sdk/evidence.js";
import { askFriendbot } from "../../../sdk/network.js";
import { fit, hasLeaves, locate, middle } from "../../../sdk/place.js";
import { FILES, readReceipt } from "../../../sdk/prover.js";
import { date } from "./words";
import { bytes, json, type OpenPicture, type Parcel, type Rectangle, type World } from "./world";

const SIDE = 9;
/** Pixels on each side of an image, and of the map around the parcel. */
const IMAGE = 1_830;
const MAP = 128;
/** Pictures to offer, and how many of them to try before giving up on finding a clear one. */
const CHOICE = 10;
const TRIES = 6;
/** Classes of land and water that no cloud hides, in the map that comes with a picture. */
const CLEAR = [4, 5, 6];

export interface Candidate {
  product: string;
  day: string;
  /** Share of the whole picture under clouds, in percent. */
  clouds: number;
}

export type Certified = OpenPicture & { certificate: Uint8Array };

/** What the page shows of a place while it looks for a picture, then with it. */
export interface Visit {
  parcel: Parcel;
  /** The land around the parcel. */
  area: Rectangle;
  days: Candidate[];
  chosen?: Candidate;
  /** What is going on, until the picture is there. */
  status?: string;
  picture?: Certified;
  /** The picture of the area, as an address, and the weight of its files in bytes. */
  image?: string;
  size?: number;
}

/** Goes to a place and opens a clear picture: the latest one, or one of a year (`yyyy`). */
export async function* explore(
  world: World,
  latitude: number,
  longitude: number,
  year?: string,
): AsyncGenerator<Visit> {
  const visit: Visit = { ...around(latitude, longitude), days: [] };
  yield { ...visit, status: "Asking Copernicus for pictures of this place…" };
  visit.days = await candidates(visit.parcel, year);
  const best = visit.days.toSorted((a, b) => rank(a) - rank(b));
  for (const chosen of best.slice(0, TRIES)) {
    const status = `Looking for clouds on the picture of ${date(chosen.day)}…`;
    yield { ...visit, chosen, status };
    if (!(await isClear(world, chosen, visit.parcel))) continue;
    try {
      return yield* open(world, visit, chosen);
    } catch (error) {
      if (!(error instanceof NoReceipt)) throw error;
      visit.days = visit.days.filter((day) => day !== chosen);
    }
  }
  const last = best.find((day) => visit.days.includes(day));
  if (!last) {
    const when = year ? ` in ${year}` : "";
    throw new Error(`No signed picture shows this place in leaf${when}. Try another year.`);
  }
  yield* open(world, visit, last);
}

/** Opens another picture of the same place. */
export async function* open(
  world: World,
  { parcel, area, days }: Visit,
  chosen: Candidate,
): AsyncGenerator<Visit> {
  const visit = { parcel, area, days, chosen };
  const status = `Downloading the picture of ${date(chosen.day)} and its signed receipt…`;
  yield { ...visit, status };
  const { picture, size } = await download(world, chosen.product, area);
  yield { ...visit, picture, size, image: paint(world, picture, area) };
}

/** The parcel around some coordinates, and the area that the map shows. */
function around(latitude: number, longitude: number): { parcel: Parcel; area: Rectangle } {
  const { tile, column, row } = locate(latitude, longitude);
  const half = (SIDE - 1) / 2;
  const parcel = fit({ tile, column: column - half, row: row - half, width: SIDE, height: SIDE });
  const start = (at: number) => Math.min(Math.max(at + half - MAP / 2, 0), IMAGE - MAP);
  const area = { column: start(parcel.column), row: start(parcel.row), width: MAP, height: MAP };
  return { parcel, area };
}

/** Pictures of a place taken while trees have their leaves: the latest ones and the clearest. */
async function candidates(parcel: Parcel, year?: string): Promise<Candidate[]> {
  const { latitude } = middle(parcel);
  const found: Candidate[] = await search(parcel, json, year ? { date: year } : { clouds: 60 });
  const good = found.filter(({ day }) => hasLeaves(latitude, day));
  const latest = year ? [] : good.slice(0, CHOICE / 2);
  const others = good.slice(latest.length).sort((a, b) => a.clouds - b.clouds);
  const chosen = [...latest, ...others.slice(0, CHOICE - latest.length)];
  return chosen.sort((a, b) => b.day.localeCompare(a.day));
}

/** Clouds that matter: below 10 %, the latest picture is better than the clearest. */
function rank({ clouds }: Candidate): number {
  return Math.max(clouds, 10);
}

/** Whether clouds hide the parcel. Only the smallest file of the picture is needed for that. */
async function isClear(world: World, { product }: Candidate, parcel: Parcel): Promise<boolean> {
  const { classes } = await fileUrls(product, json);
  const pack = world.prover.cutFile("classes", await bytes(classes), [parcel]);
  const seen = [...world.prover.classes(pack, parcel)];
  return seen.filter((value) => CLEAR.includes(value)).length >= 0.95 * seen.length;
}

/** Downloads a picture, checks it against its signed receipt, and keeps the pieces of an area. */
async function download(
  world: World,
  product: string,
  area: Rectangle,
): Promise<{ picture: Certified; size: number }> {
  const { prover } = world;
  const relayed = bytes(`receipt/${product}`).then((data) =>
    readTraces(JSON.parse(new TextDecoder().decode(data)), product),
  );
  const [receipt, urls] = await Promise.all([relayed, fileUrls(product, json)]);
  const addresses: Record<string, string> = urls;
  const hashes: Record<string, string> = readReceipt(receipt.message).hashes;
  let size = 0;
  const cut = FILES.map(async (name) => {
    const file = await bytes(addresses[name]!);
    size += file.length;
    if (prover.fileHash(name, file) !== hashes[name]) {
      throw new Error("The public copy of this picture is not the file that Copernicus signed");
    }
    return [name, prover.cutFile(name, file, [area])];
  });
  const packs = Object.fromEntries(await Promise.all(cut));
  const key = await keyId(prover, receipt.certificate);
  return { picture: { product, key, ...receipt, packs }, size };
}

/** Shows the certificate of a new key to the contract, with a new test account. */
export async function teachKey(world: World, { certificate, product }: Certified): Promise<string> {
  const keypair = Keypair.random();
  await askFriendbot(keypair);
  const { reader } = await world.contracts(keypair);
  const { hash } = await addCertificate(reader, certificate, () => bytes(`issuer/${product}`));
  return hash;
}

/** The infrared bands as colours: dense forest is dark green, bare land is orange, water is black. */
function paint(world: World, picture: OpenPicture, area: Rectangle): string {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [area.width, area.height];
  const context = canvas.getContext("2d")!;
  const drawing = context.createImageData(area.width, area.height);
  world.look(picture, area).pixels.forEach(({ near, short }, i) => {
    // Sentinel-2 adds 1000 to every value.
    const [leaves, dry] = [(near - 1000) / 5_000, (short - 1000) / 3_000];
    drawing.data.set([255 * dry, 200 * leaves + 40 * dry, 110 * dry, 255], 4 * i);
  });
  context.putImageData(drawing, 0, 0);
  return canvas.toDataURL();
}
