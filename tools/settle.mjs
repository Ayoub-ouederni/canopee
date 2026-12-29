/**
 * Moves the money of an agreement once the time to answer is over. Anyone can do it.
 *
 *   npm run settle -- --agreement <identifier> [--identity name]
 */
import { fromHex } from "../sdk/evidence.js";
import {
  describe,
  network,
  openAccount,
  openContracts,
  option,
  readJson,
  stop,
} from "./stellar.mjs";

if (!option("agreement")) stop("Usage: npm run settle -- --agreement <identifier>");
const id = fromHex(option("agreement"));
const deployment = readJson("deployments/testnet.json");
const contracts = openContracts(deployment, await network(), await openAccount());
try {
  const { hash } = await contracts.agreement.send("settle", { id });
  console.log(`Settled\n  ${hash}\n`);
} catch (error) {
  if (!error.reason) throw error;
  console.log(`Not now: ${error.reason}\n`);
}
await describe(contracts, id);
