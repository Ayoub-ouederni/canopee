/** Finds the pixels of Sentinel-2 images that show a place on Earth. */

const PIXEL = 60;
/** Pixels on each side of an image. */
const IMAGE = 1830;
const TILES = [192, 256];
const BANDS = "CDEFGHJKLMNPQRSTUVWX";
const COLUMNS = ["STUVWXYZ", "ABCDEFGH", "JKLMNPQR"];
const ROWS = "ABCDEFGHJKLMNPQRSTUV";

/** The image tile and the 60 m pixel at some coordinates, in degrees. */
export function locate(latitude, longitude) {
  if (Math.abs(latitude) > 80 || Math.abs(longitude) > 180) throw new RangeError("Out of the grid");
  const zone = Math.min(Math.floor((longitude + 180) / 6) + 1, 60);
  const { east, north } = project(latitude, longitude - (zone * 6 - 183));
  const band = BANDS[Math.min(Math.floor((latitude + 80) / 8), 19)];
  const [column, row] = [Math.floor(east / 100_000), Math.floor(north / 100_000)];
  const square = COLUMNS[zone % 3][column - 1] + ROWS[(row + (zone % 2 ? 0 : 5)) % 20];
  // Tiles start on a multiple of 60 m, outside the 100 km square that they are named after.
  const left = Math.floor((column * 100_000) / PIXEL) * PIXEL;
  const top = Math.ceil(((row + 1) * 100_000) / PIXEL) * PIXEL;
  return {
    tile: `${String(zone).padStart(2, "0")}${band}${square}`,
    column: Math.floor((east - left) / PIXEL),
    row: Math.floor((top - north) / PIXEL),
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

/** Transverse Mercator projection of the WGS 84 ellipsoid (UTM), exact to a few centimetres. */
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
    north: (latitude < 0 ? 10_000_000 : 0) + k * (meridian + n * Math.tan(phi) * north),
  };
}
