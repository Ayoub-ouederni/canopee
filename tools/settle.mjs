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
/** Several parcels fit in one transaction, but how many depends on their losses. */
async function settle(some) {
  try {
    const { hash } = await contracts.agreement.send("settle", { id, plots: some });
    console.log(`Settled: parcels ${some.join(", ")}\n  ${hash}`);
  } catch (error) {
    if (some.length === 1) throw error;
    const half = Math.ceil(some.length / 2);
    await settle(some.slice(0, half));
    await settle(some.slice(half));
  }
}
const numbers = ready.map(({ index }) => index);
for (let at = 0; at < numbers.length; at += 10) await settle(numbers.slice(at, at + 10));
if (ready.length === 0) console.log("No parcel can be settled now.");
console.log();
await describe(contracts, id);
