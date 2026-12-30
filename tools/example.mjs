/**
 * Asks the example contract whether a forest stands, in two places of the demo, on the same day. It is
 * the whole path of a developer: bring a photo to the reader, then ask your own contract.
 *
 *   npm run example
 */
import { pictureOf } from "../sdk/evidence.js";
import { bring } from "./pictures.mjs";
import {
  network,
  openAccount,
  openContracts,
  parcelOf,
  photoOf,
  placeOf,
  readJson,
} from "./stellar.mjs";

const DAY = 20260822;
const deployment = readJson("deployments/testnet.json");
const options = await network();
const contracts = openContracts(deployment, options);
const sender = async () => openContracts(deployment, options, await openAccount());

for (const id of ["standing", "lost"]) {
  const parcel = parcelOf(placeOf(id));
  const photo = photoOf(DAY, parcel);
  // Only sent if nobody did it in the last 30 days.
  await bring(photo, contracts, sender);
  const { result } = await contracts.example.simulate("is_standing", {
    parcel,
    day: DAY,
    picture: pictureOf(photo),
  });
  const { tile, column, row } = parcel;
  console.log(`${tile}, column ${column}, row ${row}, ${DAY}: is_standing answers ${result}`);
}
