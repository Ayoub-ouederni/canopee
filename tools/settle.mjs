/**
 * Moves the money of the parcels of an agreement whose time to answer is over. Anyone can do it.
 *
 *   npm run settle -- --agreement <identifier> [--identity name]
 */
import { fromHex } from "../sdk/evidence.js";
import {
  agreementOf,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  plotsOf,
  readJson,
  record,
  settlePlots,
  stop,
} from "./stellar.mjs";

if (!option("agreement")) stop("Usage: npm run settle -- --agreement <identifier>");
const id = fromHex(option("agreement"));
const deployment = readJson("deployments/testnet.json");
const contracts = openContracts(deployment, await network(), await openAccount());
const { terms } = await agreementOf(contracts, id);
const plots = await plotsOf(contracts, id, terms.land);
const ready = plots.filter(
  ({ plot, report }) => !plot.settled && Number(report.settles_at) * 1000 < Date.now(),
);
const numbers = ready.map(({ index }) => index);
if (numbers.length > 0) {
  const hashes = await settlePlots(contracts, id, numbers);
  record(
    id,
    hashes.map((transaction) => ({ kind: "settle", transaction })),
  );
} else console.log("No parcel can be settled now.");
console.log();
await describe(contracts, id);
