/** Finds the pixels of Sentinel-2 images that show a place on Earth. */

const PIXEL = 60;
/** Metres on each side of the squares that give their names to the tiles. */
const SQUARE = 100_000;
/** Pixels on each side of an image. */
export const IMAGE = 1830;
const TILES = [192, 256];
/** Heights of the ground, from the public model of Copernicus. No account needed. */
const ELEVATION = "https://api.open-meteo.com/v1/elevation";
/** Angle between the radar and the vertical where it is the smallest: that is the worst for hills. */
const LOOK = (29 * Math.PI) / 180;
const BANDS = "CDEFGHJKLMNPQRSTUVWX";
const COLUMNS = ["STUVWXYZ", "ABCDEFGH", "JKLMNPQR"];
const ROWS = "ABCDEFGHJKLMNPQRSTUV";

/** The 60 m pixel of a tile at some coordinates, in degrees. It can be outside of the image. */
export function pixelAt(tile, latitude, longitude) {
  const { meridian, left, top } = grid(tile);
  // From 180° to -180°, the Earth goes on.
  const { east, north } = project(latitude, ((longitude - meridian + 540) % 360) - 180);
  return {
    tile,
    column: Math.floor((east - left) / PIXEL),
    row: Math.floor((top - north) / PIXEL),
  };
}

/** Leaves fall in winter far from the equator: a true forest then looks like bare land. */
export function hasLeaves(latitude, day) {
  const month = Number(day.slice(4, 6));
  if (Math.abs(latitude) < 24) return true;
  return latitude > 0 ? month >= 5 && month <= 9 : month >= 11 || month <= 3;
}

/**
 * Whether a day is good for a reference picture. A loss counts during the 30 days before and after
 * its date, so the trees must still have their leaves then.
 */
export function isMidSeason(latitude, day) {
  const month = Number(day.slice(4, 6));
  if (Math.abs(latitude) < 24) return true;
  return latitude > 0 ? month >= 6 && month <= 8 : month === 12 || month <= 2;
}

/** Coordinates of the middle of a parcel, in degrees. */
export function middle({ tile, column, row, width, height }) {
  const { meridian, left, top } = grid(tile);
  const [east, north] = [left + (column + width / 2) * PIXEL, top - (row + height / 2) * PIXEL];
  // Walks to the place whose projection is the good one: each step divides the distance by 100.
  let [latitude, fromMeridian] = [north / 111_000, 0];
  for (let i = 0; i < 10; i++) {
    const here = project(latitude, fromMeridian);
    latitude += (north - here.north) / 111_000;
    fromMeridian += (east - here.east) / (111_000 * Math.cos((latitude * Math.PI) / 180));
  }
  return { latitude, longitude: ((meridian + fromMeridian + 540) % 360) - 180 };
}

/**
 * Where a tile is: the meridian in the middle of its zone, and its top left corner in metres from
 * the edge of the zone and from the equator. Corners are multiples of 60 m, outside the square that
 * the tile is named after.
 */
function grid(tile) {
  const zone = Number(tile.slice(0, 2));
  const column = COLUMNS[zone % 3].indexOf(tile[3]) + 1;
  // Letters of rows repeat every 2,000 km: the band of latitude tells which one it is.
  const about = project(BANDS.indexOf(tile[2]) * 8 - 76, 0).north / SQUARE;
  const letter = (ROWS.indexOf(tile[4]) + 20 - (zone % 2 ? 0 : 5)) % 20;
  const row = letter + 20 * Math.round((about - letter) / 20);
  return {
    meridian: zone * 6 - 183,
    left: Math.floor((column * SQUARE) / PIXEL) * PIXEL,
    top: Math.ceil(((row + 1) * SQUARE) / PIXEL) * PIXEL,
  };
}

/**
 * The nearest place where the contract can read a parcel: inside the image, and inside one tile of
 * the infrared files, which are made of tiles of 192 pixels, or 256 since September 2026.
 */
export function fit(parcel) {
  const move = (wanted, length) => {
    let start = Math.min(Math.max(wanted, 0), IMAGE - length);
    for (const tile of TILES) {
      const edge = Math.floor((start + length - 1) / tile) * tile;
      if (edge <= start) continue;
      start = 2 * (edge - start) > length ? edge - length : edge;
    }
    return start;
  };
  const { width, height } = parcel;
  return { ...parcel, column: move(parcel.column, width), row: move(parcel.row, height) };
}

/** The contract reads at most this number of pixels on each side of a parcel. */
export const LARGEST = 24;

/** Cuts a piece of land into parcels that the contract can read. */
export function split(land) {
  const cut = (start, length) => {
    const end = start + length;
    const edges = new Set([start, end]);
    for (const tile of TILES) {
      for (let at = Math.ceil(start / tile) * tile; at < end; at += tile) edges.add(at);
    }
    const sorted = [...edges].sort((a, b) => a - b);
    return sorted.slice(1).flatMap((stop, i) => {
      const from = sorted[i];
      const count = Math.ceil((stop - from) / LARGEST);
      const place = (part) => from + Math.round((part * (stop - from)) / count);
      return Array.from({ length: count }, (_, part) => [place(part), place(part + 1)]);
    });
  };
  const columns = cut(land.column, land.width);
  return cut(land.row, land.height).flatMap(([row, bottom]) =>
    columns.map(([column, right]) => ({
      tile: land.tile,
      column,
      row,
      width: right - column,
      height: bottom - row,
    })),
  );
}

/**
 * How far aside the radar may place some land, in metres, at the most. It looks from the side, so it takes the top
 * of a hill for a place closer to the satellite. Photos do not have this problem.
 *
 * @param json downloads an address and reads it as JSON
 */
export async function radarShift(land, json) {
  const { latitude, longitude } = middle(land);
  const steps = [-0.08, -0.04, 0, 0.04, 0.08];
  const places = steps.flatMap((north) =>
    steps.map((east) => [latitude + north, longitude + east]),
  );
  const query = { latitude: places.map(([at]) => at.toFixed(4)) };
  query.longitude = places.map(([, at]) => at.toFixed(4));
  const { elevation } = await json(`${ELEVATION}?${new URLSearchParams(query)}`);
  return Math.round((Math.max(...elevation) - Math.min(...elevation)) / Math.tan(LOOK));
}

/**
 * Transverse Mercator projection of the WGS 84 ellipsoid (UTM), exact to a few centimetres. The
 * north is counted from the equator, and is negative in the south.
 */
function project(latitude, fromMeridian) {
  const [a, e2, k] = [6_378_137, 0.00669437999014, 0.9996];
  const [phi, lambda] = [latitude, fromMeridian].map((degrees) => (degrees * Math.PI) / 180);
  const second = e2 / (1 - e2);
  const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const t = Math.tan(phi) ** 2;
  const c = second * Math.cos(phi) ** 2;
  const x = Math.cos(phi) * lambda;
  const meridian =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const east =
    x + ((1 - t + c) * x ** 3) / 6 + ((5 - 18 * t + t ** 2 + 72 * c - 58 * second) * x ** 5) / 120;
  const north =
    x ** 2 / 2 +
    ((5 - t + 9 * c + 4 * c ** 2) * x ** 4) / 24 +
    ((61 - 58 * t + t ** 2 + 600 * c - 330 * second) * x ** 6) / 720;
  return {
    east: 500_000 + k * n * east,
    north: k * (meridian + n * Math.tan(phi) * north),
  };
}
