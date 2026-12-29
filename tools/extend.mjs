/**
 * Pays for the storage of a deployment, so that it stays readable for up to 180 days. Without this
 * the test network archives a contract after a week. Anyone can run it.
 */
import {
  Contract,
  Operation,
  rpc,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { network, openAccount, readJson } from "./stellar.mjs";

/** Ledgers of 5 seconds in 179 days: the network allows 180. */
const LIFE = 179 * 17_280;

const deployment = readJson("deployments/testnet.json");
const account = await openAccount();
const { rpcUrl, networkPassphrase } = await network();
const server = new rpc.Server(rpcUrl);

const names = ["reader", "radar", "agreement", "test_dollar"];
const code = names.map((name) =>
  xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.from(deployment[name].wasm_hash, "hex") }),
  ),
);
const instances = names.map((name) => new Contract(deployment[name].address).getFootprint());

for (const [what, keys] of [
  ["contracts", instances],
  ...code.map((key, i) => [`code of ${names[i]}`, [key]]),
]) {
  await extend(what, keys);
}

async function extend(what, keys) {
  const { entries, latestLedger } = await server.getLedgerEntries(...keys);
  const shortest = Math.min(...entries.map((entry) => entry.liveUntilLedgerSeq)) - latestLedger;
  if (entries.length < keys.length) throw new Error(`${what}: archived, deploy again`);
  if (shortest > LIFE * 0.9) return console.log(`${what}: ${days(shortest)} days left`);

  const source = await server.getAccount(account.publicKey());
  const built = new TransactionBuilder(source, { fee: "10000", networkPassphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo: LIFE }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .setTimeout(120)
    .build();
  const ready = await server.prepareTransaction(built);
  ready.sign(account);
  const { hash } = await server.sendTransaction(ready);
  const answer = await server.pollTransaction(hash, { attempts: 40 });
  if (answer.status !== "SUCCESS") throw new Error(`${what}: transaction ${hash} ${answer.status}`);
  const fee = (Number(answer.resultXdr.feeCharged) / 1e7).toFixed(1);
  console.log(`${what}: from ${days(shortest)} to ${days(LIFE)} days, ${fee} XLM\n  ${hash}`);
}

function days(ledgers) {
  return Math.floor(ledgers / 17_280);
}
