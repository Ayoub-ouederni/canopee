/**
 * The radar images of Sentinel-1: where to find them, and how to get the pieces that prove what they
 * show, in a browser or in Node.
 *
 * Copernicus signs plain files of 870 MB and only gives them to people with an account. Microsoft
 * gives the same values to everyone, in another order and compressed. So this module puts them back
 * where they were, byte for byte. Nobody has to trust it, nor Microsoft: one wrong value would change
 * the hash that Copernicus signed.
 */
import { middle } from "./place.js";

const CATALOGUE = "https://catalogue.dataspace.copernicus.eu/odata/v1/Products";
const COPIES = "https://planetarycomputer.microsoft.com/api";
/** Bytes of a block: see `Outline` in `crates/prover/src/radar.rs`. */
export const BLOCK = 1 << 20;
const CHUNK = 1024;
export const BANDS = ["vh", "vv"];

/** Names of images, such as `S1D_IW_GRDH_1SDV_20260816T094836_20260816T094901_004149_007973_29A6`. */
export const RADAR_PRODUCT =
  /^S1[A-Z]_IW_GRDH_1SDV_\d{8}T\d{6}_\d{8}T\d{6}_\d{6}_[0-9A-F]{6}_[0-9A-F]{4}$/;

/** `20260816` */
export function radarDay(product) {
  return product.slice(17, 25);
}

/**
 * Radar images that show the middle of a parcel and have a public copy, the oldest first:
 * `[{ product, day, orbit }]`. Two images can only be compared if they come from the same orbit.
 *
 * @param json downloads an address and reads it as JSON
 * @param from first day, as `yyyymmdd`
 * @param to last day
 */
export async function searchRadar(parcel, json, from, to) {
  const { latitude, longitude } = middle(parcel);
  const time = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T`;
  const filter = [
    "Collection/Name eq 'SENTINEL-1'",
    "contains(Name,'_IW_GRDH_1SDV_')",
    "not contains(Name,'_COG')",
    `OData.CSC.Intersects(area=geography'SRID=4326;POINT(${longitude} ${latitude})')`,
    `ContentDate/Start ge ${time(from)}00:00:00.000Z`,
    `ContentDate/Start le ${time(to)}23:59:59.999Z`,
  ].join(" and ");
  const query = { $filter: filter, $top: 1000, $orderby: "ContentDate/Start asc" };
  const copies = {
    collections: "sentinel-1-grd",
    bbox: [longitude, latitude, longitude, latitude].join(),
    datetime: `${time(from)}00:00:00Z/${time(to)}23:59:59Z`,
    limit: 1000,
    fields: "id,-links,-assets,-geometry,-properties,-bbox",
  };
  // Only the catalogue of Copernicus has complete names.
  const [{ value }, { features }] = await Promise.all([
    json(`${CATALOGUE}?${new URLSearchParams({ ...query, $expand: "Attributes" })}`),
    json(`${COPIES}/stac/v1/search?${new URLSearchParams(copies)}`),
  ]);
  const copied = new Set(features.map(({ id }) => id));
  return value.flatMap(({ Name, Attributes }) => {
    const product = Name.replace(".SAFE", "");
    const attribute = (name) => Attributes.find((found) => found.Name === name)?.Value;
    const orbit = `${attribute("relativeOrbitNumber")} ${attribute("orbitDirection")}`;
    return RADAR_PRODUCT.test(product) && copied.has(copyName(product))
      ? [{ product, day: radarDay(product), orbit }]
      : [];
  });
}

const DAY = 86_400_000;
const YEAR = 365.25;
/** What the contract asks for: see `are_comparable` in `crates/core/src/radar/change.rs`. */
const [APART, SPAN, SEASON, YEARS, OLDEST] = [20, 100, 45, 3, 5];

/**
 * The nine images to compare when the first of the three passes is given: the next ones at least 20
 * days later, then for each of three older years, the two closest to the same date. Nothing if some
 * are missing.
 *
 * @param images from a single orbit, the oldest first
 * @param first one of them
 * @returns {{ passes: object[], references: object[] } | undefined}
 */
export function chooseRadar(images, first) {
  const passes = [first];
  while (passes.length < 3) {
    const next = images.find(({ day }) => days(passes.at(-1).day, day) >= APART);
    if (!next) return undefined;
    passes.push(next);
  }
  if (days(first.day, passes[2].day) > SPAN) return undefined;
  const references = [];
  for (let year = 1; year <= OLDEST && references.length < 2 * YEARS; year++) {
    const distance = ({ day }) => Math.abs(days(day, passes[1].day) - year * YEAR);
    const near = images.filter((image) => distance(image) <= SEASON);
    const pairs = near.flatMap((one) =>
      near.filter((other) => days(one.day, other.day) >= APART).map((other) => [one, other]),
    );
    const total = ([one, other]) => distance(one) + distance(other);
    const [best] = pairs.sort((a, b) => total(a) - total(b));
    if (best) references.unshift(...best);
  }
  return references.length === 2 * YEARS ? { passes, references } : undefined;
}

/** Days from a date to a later one. */
function days(from, to) {
  const time = (day) => Date.UTC(day.slice(0, 4), day.slice(4, 6) - 1, day.slice(6));
  return (time(to) - time(from)) / DAY;
}

/** The last four characters of a name are the only thing that Microsoft does not keep. */
function copyName(product) {
  return product.slice(0, 62);
}

/** Addresses of the public copies of the files of an image, with the free pass that anyone gets. */
export async function radarUrls(product, json) {
  const [{ assets }, { token }] = await Promise.all([
    json(`${COPIES}/stac/v1/collections/sentinel-1-grd/items/${copyName(product)}`),
    json(`${COPIES}/sas/v1/token/sentinel-1-grd`),
  ]);
  const address = (name) => `${assets[name].href}?${token}`;
  return Object.fromEntries(
    BANDS.map((band) => [
      band,
      { image: address(band), calibration: address(`schema-calibration-${band}`) },
    ]),
  );
}

/** Where a signed receipt lists the four files that the contract reads, and their hashes. */
export function readRadarReceipt(message, product) {
  const text = new TextDecoder().decode(message);
  const start = '{"hash":"';
  const satellite = product.slice(0, 3).toLowerCase();
  const files = BANDS.flatMap((band) => [
    [band, "image", `/measurement/${satellite}-iw-grd-${band}-`],
    [band, "calibration", `/calibration/calibration-${satellite}-iw-grd-${band}-`],
  ]);
  const hashes = { vh: {}, vv: {} };
  const entries = files.map(([band, what, path]) => {
    const at = text.lastIndexOf(start, text.indexOf(`${product}.SAFE${prefix(path)}`));
    if (at < 0) throw new Error("WrongFile");
    hashes[band][what] = text.slice(at + start.length, at + start.length + 64);
    return at;
  });
  return { entries, hashes };
}

function prefix(path) {
  return path.startsWith("/calibration") ? `/annotation${path}` : path;
}

/** Bytes of proofs that fit in a transaction: the network takes 132 KB, receipt and names included. */
const ROOM = 126_000;

/**
 * Splits the lines that show a parcel, so that each part fits in a transaction.
 *
 * @param window lines and columns of the image: see `Prover.radarWindow`
 * @param pieces gives what proves some lines: `(first, end) => Pieces`
 * @param used bytes that every transaction needs for something else
 * @returns `[{ first_line, lines, image }]`, for `buildRadarEvidence`
 */
export function splitLines({ row, height }, pieces, used) {
  for (let count = 1; count <= height; count++) {
    const size = Math.ceil(height / count);
    const parts = [];
    for (let first = row; first < row + height; first += size) {
      const lines = Math.min(size, row + height - first);
      parts.push({ first_line: first, lines, image: pieces(first, first + lines) });
    }
    if (parts.every(({ image }) => weighPieces(image) + used <= ROOM)) return parts;
  }
  throw new Error("A line of this image does not fit in a transaction");
}

/**
 * One band of an image cut for a parcel, as a small file: enough for `buildRadarEvidence`, without
 * the whole image. It is a list of buffers, each of them after its length.
 */
export function packBand({ window, gains, calibration, parts }) {
  const { row, column, height, width, point } = window;
  const long = numbers("Uint32", 4);
  const buffers = ({ chunks, spans, data, siblings }) => [long([chunks]), spans, data, siblings];
  const all = [
    long([row, column, height, width, point, gains]),
    ...buffers(calibration),
    ...parts.flatMap(({ first_line, lines, image }) => [
      long([first_line, lines]),
      ...buffers(image),
    ]),
  ];
  return join(all.flatMap((buffer) => [long([buffer.length]), buffer]));
}

export function unpackBand(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const next = () => {
    const start = at + 4;
    at = start + view.getUint32(at, true);
    return bytes.slice(start, at);
  };
  const longs = () => [...new Uint32Array(next().buffer)];
  const pieces = () => {
    const [chunks] = longs();
    return { chunks, spans: next(), data: next(), siblings: next() };
  };
  const [row, column, height, width, point, gains] = longs();
  const calibration = pieces();
  const parts = [];
  while (at < bytes.length) {
    const [first_line, lines] = longs();
    parts.push({ first_line, lines, image: pieces() });
  }
  return { window: { row, column, height, width, point }, gains, calibration, parts };
}

export function weighPieces({ spans, data, siblings }) {
  return spans.length + data.length + siblings.length;
}

/** The signed file of one band, made again from its public copy, one part at a time. */
export class RadarFile {
  #range;
  #unzip;
  #copy;
  #before;
  #after;
  #rows = new Map();

  /**
   * @param range downloads some bytes of the public copy: `(start, end) => Uint8Array`
   * @param unzip opens a compressed part: `(Uint8Array, "deflate" | "zstd") => Uint8Array`
   */
  static async open(range, unzip) {
    const file = new RadarFile();
    [file.#range, file.#unzip] = [range, unzip];
    file.#copy = readCopy(await range(0, 65_536));
    [file.#before, file.#after] = frame(file.#copy);
    const { width, height } = file.#copy;
    file.size = file.#before.length + 2 * width * height + file.#after.length;
    file.chunks = Math.ceil(file.size / CHUNK);
    return file;
  }

  /** Some blocks of the signed file, by position: `[[index, bytes]]`. */
  blocks(indexes) {
    return this.#blocks(indexes, (row) => this.#row(row));
  }

  async #blocks(indexes, row) {
    const blocks = [];
    for (const index of indexes) {
      const start = index * BLOCK;
      blocks.push([index, await this.#bytes(start, Math.min(start + BLOCK, this.size), row)]);
    }
    return blocks;
  }

  /**
   * What the contract would find for a parcel, without any proof: this only downloads the tiles that
   * show it, about 2 MB. Good to choose images before the work of proving them.
   */
  async sketch(prover, parcel, calibration) {
    const { side, width } = this.#copy;
    const across = Math.ceil(width / side);
    const outline = {
      chunks: this.chunks,
      hashes: new Uint8Array(32 * Math.ceil(this.size / BLOCK)),
    };
    const nothing = async () => [];
    const [[, first]] = await this.#blocks([0], nothing);
    const ends = await this.#blocks(prover.endBlocks(outline, first), nothing);
    const { window, blocks } = prover.radarWindow(outline, ends, parcel);
    const [from, to] = [window.column, window.column + window.width - 1];
    const columns = { from: Math.floor(from / side), to: Math.floor(to / side) };
    const rows = new Map();
    const some = async (row) => {
      if (!rows.has(row)) {
        const [start, end] = [row * across + columns.from, row * across + columns.to];
        rows.set(row, this.#tiles(start, end));
      }
      const tiles = await rows.get(row);
      return Array.from({ length: across }, (_, i) => tiles[i - columns.from]);
    };
    const all = new Map([...ends, ...(await this.#blocks(blocks, some))]);
    return prover.radarLevels(outline, [...all], parcel, calibration);
  }

  /**
   * The hashes of all the blocks, after a download of the whole copy: about 600 MB. They weigh 27 KB
   * and are enough to prove any parcel later.
   *
   * @param {(share: number) => void} report is told how much is done, from 0 to 1
   */
  async outline(prover, report = () => {}) {
    const count = Math.ceil(this.size / BLOCK);
    const hashes = new Uint8Array(32 * count);
    const { width, height, side } = this.#copy;
    const rows = Math.ceil(height / side);
    for (let index = 0; index < count; index++) {
      // Two more rows of tiles come while this one is read.
      const row = Math.floor((index * BLOCK) / (2 * width * side));
      for (const next of [row + 1, row + 2]) if (next < rows) this.#row(next).catch(() => {});
      const [[, block]] = await this.blocks([index]);
      hashes.set(prover.hashBlock(index, block), 32 * index);
      report((index + 1) / count);
    }
    this.#rows.clear();
    return { chunks: this.chunks, hashes };
  }

  /** @param rows gives the tiles of a row. A missing tile stands for zeros. */
  async #bytes(start, end, rows) {
    const { width, height, side } = this.#copy;
    const [before, after] = [this.#before, this.#after];
    const [lines, tail] = [before.length, before.length + 2 * width * height];
    const out = new Uint8Array(end - start);
    if (start < lines) out.set(before.subarray(start, end));
    if (end > tail) {
      const first = Math.max(start, tail);
      out.set(after.subarray(first - tail, end - tail), first - start);
    }
    const last = Math.min(end, tail);
    for (let at = Math.max(start, lines); at < last;) {
      // The part of a line that is in a single tile.
      const place = at - lines;
      const [row, byte] = [Math.floor(place / (2 * width)), place % (2 * width)];
      const inside = byte % (2 * side);
      const length = Math.min(2 * side - inside, 2 * width - byte, last - at);
      const tile = (await rows(Math.floor(row / side)))[Math.floor(byte / (2 * side))];
      const from = 2 * side * (row % side) + inside;
      if (tile) out.set(tile.subarray(from, from + length), at - start);
      at += length;
    }
    return out;
  }

  /** The tiles of a row, from left to right. */
  #row(index) {
    let row = this.#rows.get(index);
    if (!row) {
      for (const old of this.#rows.keys()) if (old < index - 1) this.#rows.delete(old);
      const across = Math.ceil(this.#copy.width / this.#copy.side);
      row = this.#tiles(index * across, index * across + across - 1);
      this.#rows.set(index, row);
    }
    return row;
  }

  /** Tiles follow each other in the copy, so a single download brings several of them. */
  async #tiles(first, last) {
    const { offsets, sizes, packing } = this.#copy;
    const tiles = Array.from({ length: last - first + 1 }, (_, i) => first + i);
    const start = offsets[first];
    const data = await this.#range(start, offsets[last] + sizes[last]);
    return Promise.all(
      tiles.map((tile) => {
        const at = offsets[tile] - start;
        return this.#unzip(data.subarray(at, at + sizes[tile]), packing);
      }),
    );
  }
}

const [TEXT, SHORT, LONG, DOUBLE] = [2, 3, 4, 12];
const SIZES = { [TEXT]: 1, [SHORT]: 2, [LONG]: 4, [DOUBLE]: 8 };
/** Copies made before the middle of 2023 use the first one. */
const PACKINGS = { 8: "deflate", 50_000: "zstd" };

/** What the start of a public copy says: a cloud optimized TIFF file made by GDAL. */
function readCopy(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const table = view.getUint32(4, true);
  const fields = new Map();
  for (let i = 0; i < view.getUint16(table, true); i++) {
    const at = table + 2 + 12 * i;
    const [tag, kind] = [view.getUint16(at, true), view.getUint16(at + 2, true)];
    const count = view.getUint32(at + 4, true);
    const length = count * (SIZES[kind] ?? 1);
    const start = length > 4 ? view.getUint32(at + 8, true) : at + 8;
    if (start + length > bytes.length) throw new Error("The start of the image is too long");
    fields.set(tag, { kind, count, start, bytes: bytes.slice(start, start + length) });
  }
  const list = (tag) => {
    const { kind, count, start } = fields.get(tag);
    const read = kind === SHORT ? "getUint16" : "getUint32";
    return Array.from({ length: count }, (_, i) => view[read](start + SIZES[kind] * i, true));
  };
  const [[width], [height], [bits], [packing]] = [256, 257, 258, 259].map(list);
  const [[prediction], [side], [down]] = [fields.has(317) ? list(317) : [1], list(322), list(323)];
  if (bits !== 16 || !PACKINGS[packing] || prediction !== 1 || side !== down) {
    throw new Error("The public copy has another format");
  }
  const texts = [270, 305, 306].map((tag) => [tag, TEXT, fields.get(tag).bytes]);
  const points = [33_922, DOUBLE, fields.get(33_922).bytes];
  return {
    width,
    height,
    side,
    packing: PACKINGS[packing],
    offsets: list(324),
    sizes: list(325),
    texts,
    points,
  };
}

const PLACE = new TextEncoder().encode("Geo-referenced SAR image|WGS 84|\0");
const ELLIPSOID = [298.2572235604902, 6_378_137, 6_356_752.314245];
/** GeoTIFF keys for longitudes and latitudes of WGS 84: number, place, count and value. */
const FEW_KEYS = [
  [1025, 0, 1, 1],
  [1026, 34_737, 25, 0],
  [2048, 0, 1, 4326],
  [2049, 34_737, 7, 25],
  [2054, 0, 1, 9102],
  [2057, 34_736, 1, 1],
  [2059, 34_736, 1, 0],
  [3076, 0, 1, 9001],
];
const MORE_KEYS = [
  [1024, 0, 1, 2],
  [2052, 0, 1, 9001],
  [2056, 0, 1, 4326],
  [2058, 34_736, 1, 2],
];

/**
 * The bytes before the lines of the signed file, and those after them. Its software first writes a
 * table without any position, then all the lines, then the real table.
 */
function frame({ width, height, texts, points }) {
  const [short, long] = [numbers("Uint16", 2), numbers("Uint32", 4)];
  const double = numbers("Float64", 8);
  const place = (keys, ellipsoid) => [
    [34_735, SHORT, short([1, 1, 0, keys.length, ...keys.flat()])],
    [34_736, DOUBLE, double(ellipsoid)],
    [34_737, TEXT, PLACE],
  ];
  const nothing = new Uint8Array(4 * height);
  const first = table(8, width, height, [
    [279, LONG, nothing],
    [273, LONG, nothing],
    ...place(FEW_KEYS, ELLIPSOID.slice(0, 2)),
  ]);
  const lines = 8 + first.length;
  const end = lines + 2 * width * height;
  const start = end + (end % 2);
  const keys = [...FEW_KEYS, ...MORE_KEYS].sort(([a], [b]) => a - b);
  const every = (value) => long(Array.from({ length: height }, (_, row) => value(row)));
  const last = table(start, width, height, [
    [279, LONG, every(() => 2 * width)],
    [273, LONG, every((row) => lines + 2 * width * row)],
    ...place(keys, ELLIPSOID),
    ...texts,
    points,
  ]);
  const before = join([Uint8Array.of(0x49, 0x49, 0x2a, 0), long([start]), first]);
  return [before, join([new Uint8Array(start - end), last])];
}

/** A TIFF table for some place in the file, followed by its lists. */
function table(start, width, height, lists) {
  const single = { 256: width, 257: height, 258: 16, 259: 1, 262: 1, 274: 1, 277: 1, 278: 1 };
  const fields = Object.entries({ ...single, 284: 1, 339: 1 }).map(([tag, value]) => [
    Number(tag),
    SHORT,
    1,
    value,
  ]);
  const parts = [];
  let at = start + 2 + 12 * (fields.length + lists.length) + 4;
  for (const [tag, kind, bytes] of lists) {
    // Lists start at even places.
    if (at % 2) parts.push(new Uint8Array(1));
    at += at % 2;
    fields.push([tag, kind, bytes.length / SIZES[kind], at]);
    parts.push(bytes);
    at += bytes.length;
  }
  const [short, long] = [numbers("Uint16", 2), numbers("Uint32", 4)];
  const packed = fields
    .sort(([a], [b]) => a - b)
    .flatMap(([tag, kind, count, value]) => [short([tag, kind]), long([count, value])]);
  return join([short([fields.length]), ...packed, new Uint8Array(4), ...parts]);
}

/** Writes numbers one after the other, with their smallest byte first. */
function numbers(kind, size) {
  return (values) => {
    const view = new DataView(new ArrayBuffer(size * values.length));
    values.forEach((value, i) => view[`set${kind}`](size * i, value, true));
    return new Uint8Array(view.buffer);
  };
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
