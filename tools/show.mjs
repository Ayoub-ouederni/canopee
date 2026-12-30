/** Brings what the satellites saw to an agreement. */
import { daysAfter } from "../sdk/copernicus.js";
import { pictureOf } from "../sdk/evidence.js";
import { chooseRadar } from "../sdk/radar.js";
import { bring, bringRadar } from "./pictures.mjs";
import { cutRadar, openRadar, search } from "./radar.mjs";

/** Years of images that a comparison can need. */
const YEARS = 6;

/**
 * Has the contract read a photo, then brings it to a parcel of an agreement. Returns the transaction.
 *
 * @param reporter who gets the bounty if this photo proves a loss: usually whoever pays for it
 */
export async function showPhoto(
  contracts,
  id,
  plot,
  picture,
  reporter = contracts.agreement.keypair.publicKey(),
) {
  await bring(picture, contracts, () => contracts);
  const call = { id, plot, picture: pictureOf(picture), reporter };
  const { hash } = await contracts.agreement.send("submit", call);
  console.log(`\nBrought the photo of ${picture.day}\n  ${hash}\n`);
  return hash;
}

/** Has the contract read nine radar images, then brings them to a parcel of an agreement. */
export async function showRadar(contracts, id, plot, parcel, { passes, references }) {
  const open = async ({ product, day }) => {
    const image = await openRadar(product, progress(day));
    const cut = await cutRadar(image, parcel);
    await bringRadar(cut, contracts, () => contracts);
    return pictureOf(cut);
  };
  const pictures = [];
  for (const image of [...passes, ...references]) pictures.push(await open(image));
  const { hash } = await contracts.agreement.send("submit_radar", {
    id,
    plot,
    passes: pictures.slice(0, passes.length),
    references: pictures.slice(passes.length),
  });
  console.log(`\nBrought the radar from ${passes[0].day}\n  ${hash}\n`);
  return hash;
}

/**
 * The nine radar images to compare, with the first pass on a day or as soon as possible after it.
 *
 * @param before all the references must be older than this day, if there is one
 */
export async function findRadar(parcel, from, before) {
  const [choice] = await listRadar(parcel, from, daysAfter(from, 30), before);
  return choice;
}

/** All the choices whose first pass is between two days, the oldest first. */
export async function listRadar(parcel, from, to, before = from) {
  const oldest = `${Number(from.slice(0, 4)) - YEARS}${from.slice(4)}`;
  const images = await search(parcel, oldest, daysAfter(to, 100));
  const choices = Map.groupBy(images, ({ orbit }) => orbit)
    .values()
    .flatMap((images) =>
      images
        .filter(({ day }) => day >= from && day <= to)
        .map((first) => chooseRadar(images, first))
        .filter((choice) => choice?.references.at(-1).day < String(before)),
    );
  return [...choices].sort((a, b) => (a.passes[0].day < b.passes[0].day ? -1 : 1));
}

/** Tells how a long download goes, on a single line. */
function progress(day) {
  if (!process.stdout.isTTY) return undefined;
  return (band, share) => {
    process.stdout.write(`\rRadar of ${day}, ${band}: ${Math.round(100 * share)} %   `);
    if (share === 1) process.stdout.write("\n");
  };
}
