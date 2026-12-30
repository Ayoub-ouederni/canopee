/**
 * Any place on Earth. Pictures come straight from the public archives; receipts go through the
 * small relay of `serve.mjs`, because the servers of Copernicus do not answer to web pages.
 */
import { Keypair } from "@stellar/stellar-sdk";
import {
  daysAfter,
  fileUrls,
  isSameSeason,
  locate,
  NoReceipt,
  readTraces,
  search,
} from "../../../sdk/copernicus.js";
import { addCertificate, keyId } from "../../../sdk/evidence.js";
import { askFriendbot } from "../../../sdk/network.js";
import { fit, hasLeaves, IMAGE, isMidSeason, middle } from "../../../sdk/place.js";
import { FILES, readReceipt } from "../../../sdk/prover.js";
import { ANSWER_DAYS, FOREST, judge, PROOF_DAYS, usualOf } from "../../../sdk/rule.js";
import { date, today } from "./words";
import {
  bytes,
  json,
  type Ground,
  type OpenPicture,
  type Parcel,
  type Pixel,
  type Rectangle,
  type View,
  type World,
} from "./world";

const SIDE = 9;
/** Pixels on each side of the map around the parcel. */
const MAP = 128;
/** Pictures to offer, and how many of them to try before giving up on finding a clear one. */
const CHOICE = 10;
const TRIES = 6;
/** Above this share of clouds over the whole picture, in percent, the land is rarely visible. */
const CLOUDS = 70;
/** Classes of land and water that no cloud hides, in the map that comes with a picture. */
const CLEAR = [4, 5, 6];

export interface Candidate {
  product: string;
  day: string;
  /** Share of the whole picture under clouds, in percent. */
  clouds: number;
}

export type Certified = OpenPicture & { certificate: Uint8Array };

/** Years of photos, before the one of the visitor, that must show a forest. */
const REFERENCES = 3;
/** One year without forest can be bad luck, or a recent loss. Several cannot. */
const BARE = 3;
/** The contract waits for the photos of the 30 days that follow a period, and for their publication. */
const WAIT = 36;
/** Pixels of the land that must be a dense forest on each reference. The contract asks for 90 %. */
const DENSE = 0.95;

/** An agreement to offer, and the photo that brings the visitor to its end without a long wait. */
export interface Offer {
  ground: Ground;
  first: string;
}

/** The first year with three earlier years of photos. */
const FIRST_YEAR = "2021";

/** What the page shows of a place while it looks for a picture, then with it. */
export interface Visit {
  parcel: Parcel;
  /** The land around the parcel. */
  area: Rectangle;
  /** All the pictures of this place that may be clear, the latest first, and those to choose from. */
  archive: Candidate[];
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
  const visit: Visit = {
    ...around(await locate(latitude, longitude, json)),
    archive: [],
    days: [],
  };
  yield { ...visit, status: "Asking Copernicus for pictures of this place…" };
  visit.archive = await inLeaf(visit.parcel);
  visit.days = choose(visit.archive, year);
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
  { parcel, area, archive, days }: Visit,
  chosen: Candidate,
): AsyncGenerator<Visit> {
  const visit = { parcel, area, archive, days, chosen };
  const status = `Downloading the picture of ${date(chosen.day)} and its signed receipt…`;
  yield { ...visit, status };
  const { picture, size } = await download(world, chosen.product, area);
  yield { ...visit, picture, size, image: paint(world, picture, area) };
}

/**
 * Everything that an agreement about this land needs. Its period ends a few weeks after the photo that
 * the visitor has seen, or as late as possible if the money must move now, and it starts from photos
 * of three earlier years on which the land is a forest.
 */
export async function findGround(
  world: World,
  { parcel, area, archive, days, chosen, picture, image }: Visit,
  tell: (status: string) => void,
): Promise<Offer> {
  const { latitude } = middle(parcel);
  // Outside of the tropics, most trees lose their leaves: a loss then only counts in some seasons.
  const evergreen = Math.abs(latitude) < 24;
  const seen = chosen!.day;
  // The period is already over, so that the money can move without waiting for a year.
  const latest = daysAfter(today(), -WAIT);
  const end = [daysAfter(seen, ANSWER_DAYS), latest].sort()[0]!;
  const year = Number([seen, end].sort()[0]!.slice(0, 4));
  // A period lasts a year at most.
  const start = [`${year}0101`, daysAfter(end, -365)].sort()[1]!;

  const products = new Map(days.map(({ day, product }) => [day, product]));
  const pictures = new Map<string, Promise<OpenPicture>>();
  const views = new Map<string, View>();
  const keep = (day: string, picture: OpenPicture, image = paint(world, picture, area)) => {
    pictures.set(day, Promise.resolve(picture));
    views.set(day, { image, area, isInfrared: true });
  };
  products.set(seen, chosen!.product);
  keep(seen, picture!, image);

  const look = (picture: OpenPicture) => world.look(picture, parcel).pixels;
  const share = (picture: OpenPicture) => {
    const pixels = look(picture);
    return pixels.filter(({ clear, index }) => clear && index >= FOREST).length / pixels.length;
  };
  const fetch = async (candidate: Candidate, question: string) => {
    tell(`${question} ${date(candidate.day)}?`);
    if (!(await isClear(world, candidate, parcel))) return;
    return download(world, candidate.product, area).catch((error) => {
      if (!(error instanceof NoReceipt)) throw error;
    });
  };

  const references: string[] = [];
  const opened: Pixel[][] = [];
  const isInSeason = (day: string) =>
    evergreen || references.some((other) => isSameSeason(day, other));
  let bare = 0;
  for (let before = year - 1; references.length < REFERENCES; before--) {
    const older = archive.filter(({ day }) => day < `${before + 1}`);
    if (!older.length) break;
    // The last reference must be of the season of the visitor, if none is yet.
    const isLast = references.length === REFERENCES - 1 && !isInSeason(seen);
    const cost = (candidate: Candidate) =>
      rank(candidate) +
      (evergreen || isSameSeason(seen, candidate.day) ? 0 : 40) +
      (isMidSeason(latitude, candidate.day) ? 0 : 10);
    const best = older
      .filter(({ day }) => day.startsWith(String(before)) && (!isLast || isSameSeason(seen, day)))
      .toSorted((a, b) => cost(a) - cost(b));
    for (const candidate of best.slice(0, TRIES)) {
      const found = await fetch(candidate, "Was it a forest on");
      if (!found) continue;
      const forest = share(found.picture);
      if (forest >= DENSE) {
        keep(candidate.day, found.picture);
        references.unshift(candidate.day);
        opened.unshift(look(found.picture));
        break;
      }
      if (forest >= 0.9) continue;
      if (++bare === BARE) {
        throw new Error("This land was not a dense forest before: nobody could lock money for it.");
      }
      break;
    }
    if (references.length === 0) {
      throw new Error(
        `The contract wants to see a dense forest in ${before}, the year before the agreement, and no clear photo shows it. Choose a photo of another year.`,
      );
    }
  }
  if (references.length < REFERENCES) {
    throw new Error(
      `An agreement needs clear photos of a dense forest in three years before ${year}, one of them at this time of the year. Choose another photo.`,
    );
  }
  let lastDay = end;
  while (!isInSeason(lastDay)) lastDay = daysAfter(lastDay, -1);

  const usual = usualOf(opened);
  const isGone = (picture: OpenPicture) => {
    const views = look(picture).map((pixel, i) => judge(usual[i]!, pixel));
    return views.filter((view) => view === "gone").length > 0.2 * views.length;
  };
  // A loss only counts during the period. After it, a photo can still show that the forest stands.
  const counts = (day: string, isLoss: boolean) =>
    isLoss
      ? day <= lastDay && isInSeason(day)
      : day > daysAfter(lastDay, -PROOF_DAYS) && day <= daysAfter(lastDay, ANSWER_DAYS);
  const wasGone = isGone(picture!);
  let first = seen;
  if (!counts(seen, wasGone)) {
    const others = archive.filter(({ day }) => day >= start && counts(day, wasGone));
    const question = wasGone ? "Was it already lost on" : "Was it still there on";
    for (const candidate of others.toSorted((a, b) => rank(a) - rank(b)).slice(0, TRIES)) {
      const found = await fetch(candidate, question);
      if (!found) continue;
      products.set(candidate.day, candidate.product);
      keep(candidate.day, found.picture);
      if (isGone(found.picture) === wasGone) first = candidate.day;
      break;
    }
  }

  const ground: Ground = {
    land: [parcel],
    references,
    period: [Number(start), Number(lastDay)],
    evergreen,
    days: [...products.keys()].sort(),
    async open(day) {
      const known = pictures.get(day);
      if (known) return known;
      const { picture } = await download(world, products.get(day)!, area);
      keep(day, picture);
      return picture;
    },
    view: (day) => views.get(day),
  };
  return { ground, first };
}

/** The parcel around a pixel, and the area that the map shows. */
function around({ tile, column, row }: Omit<Parcel, "width" | "height">) {
  const half = (SIDE - 1) / 2;
  const parcel = fit({ tile, column: column - half, row: row - half, width: SIDE, height: SIDE });
  const start = (at: number) => Math.min(Math.max(at + half - MAP / 2, 0), IMAGE - MAP);
  const area = { column: start(parcel.column), row: start(parcel.row), width: MAP, height: MAP };
  return { parcel, area };
}

/** Pictures of a place taken while trees have their leaves. */
async function inLeaf(parcel: Parcel): Promise<Candidate[]> {
  const { latitude } = middle(parcel);
  const found: Candidate[] = await search(parcel, json, { clouds: CLOUDS, limit: 1_000 });
  return found.filter(({ day }) => hasLeaves(latitude, day) && day <= yesterday());
}

/** Some pictures of a year, the clearest ones. Without a year, the latest ones and the clearest. */
function choose(archive: Candidate[], year?: string): Candidate[] {
  // Without a year, pictures that can open an agreement come first.
  const recent = archive.filter(({ day }) => day >= FIRST_YEAR);
  if (!year && recent.length >= CHOICE) archive = recent;
  const latest = year ? [] : archive.slice(0, CHOICE / 2);
  const others = archive
    .slice(latest.length)
    .filter(({ day }) => !year || day.startsWith(year))
    .sort((a, b) => a.clouds - b.clouds);
  const chosen = [...latest, ...others.slice(0, CHOICE - latest.length)];
  return chosen.sort((a, b) => b.day.localeCompare(a.day));
}

function yesterday(): string {
  return daysAfter(today(), -1);
}

/** Clouds that matter: below 10 %, the latest picture is better than the clearest. */
function rank({ clouds }: Candidate): number {
  return Math.max(clouds, 10);
}

/**
 * Whether no cloud hides the parcel, or most of it. Only the smallest file of the photo is needed for
 * that.
 */
export async function isClear(
  world: World,
  { product }: Candidate,
  parcel: Parcel,
  share = 0.95,
): Promise<boolean> {
  const { classes } = await fileUrls(product, json);
  const pack = world.prover.cutFile("classes", await bytes(classes), [parcel]);
  const seen = [...world.prover.classes(pack, parcel)];
  return seen.filter((value) => CLEAR.includes(value)).length >= share * seen.length;
}

/** Downloads a picture, checks it against its signed receipt, and keeps the pieces of an area. */
export async function download(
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
export function paint(world: World, picture: OpenPicture, area: Rectangle): string {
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
