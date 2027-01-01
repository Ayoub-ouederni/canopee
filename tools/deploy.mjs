/**
 * Deploys everything on the Stellar test network: the contracts and the keys of Copernicus. Then the
 * contracts read the pictures of the demo. Writes `deployments/testnet.json`.
 *
 * With `--only agreement`, it only makes a new contract for agreements, that remembers no loss, and
 * keeps the readers. The stories can then be played again. With `--only example`, it only makes a new
 * example of a contract that asks the reader.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Keypair, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { toHex } from "../sdk/evidence.js";
import { askFriendbot, deploy } from "../sdk/network.js";
import { root } from "./copernicus.mjs";
import { bring, bringRadar } from "./pictures.mjs";
import {
  demo,
  echoes,
  echoOf,
  images,
  network,
  openAccount,
  openContracts,
  parcelOf,
  photoOf,
  placeOf,
  option,
  readJson,
  RPC_URLS,
  wasm,
  writeJson,
} from "./stellar.mjs";

/** Public delay before a key without certificate works: 14 days. */
const KEY_DELAY = 14 * 86_400;
/** The demo would be dull with real delays. A real deployment should use at least 30 days. */
const SHORTEST_ANSWER_TIME = 60;
const WEBSITE = ["lets-encrypt-2026-11-27.der", "lets-encrypt-yr1.der"];

const account = await openAccount();
const options = await network();
const server = new rpc.Server(options.rpcUrl);
console.log(`Account ${account.publicKey()}`);

const deployment = { network: "testnet", rpc: RPC_URLS, passphrase: options.networkPassphrase };
const agreement = async () =>
  install("agreement", {
    readers: { photos: deployment.reader.address, radar: deployment.radar.address },
    shortest_answer_time: SHORTEST_ANSWER_TIME,
  });
const example = async () => install("example", { reader: deployment.reader.address });
const parts = { agreement, example };
const only = option("only");
if (only) {
  if (!(only in parts)) throw new Error("--only takes agreement or example");
  Object.assign(deployment, readJson("deployments/testnet.json"));
  deployment[only] = await parts[only]();
  writeJson("deployments/testnet.json", deployment);
  process.exit();
}

deployment.reader = await install("reader", { admin: account.publicKey(), key_delay: KEY_DELAY });
deployment.radar = await install("radar", { keys: deployment.reader.address });
// The same contract, which nobody shows anything to: the web page tries to cheat it.
deployment.empty_radar = await install("radar", { keys: deployment.reader.address });
deployment.agreement = await agreement();
deployment.test_dollar = await install("test_dollar", null);
deployment.example = await example();

const { reader } = openContracts(deployment, options, account);

deployment.keys = [];
const signers = new Set([...images, ...echoes].map((image) => image.certificate));
// The key that Copernicus uses since December 2026 signed no image of the demo: newer images need it.
const LATEST = "copernicus-2026-12-23.der";
signers.add(LATEST);
// The website of the same Copernicus service already uses another authority. Its key may sign the
// receipts one day: the reader accepts it too, through the certificate of an intermediate.
for (const [file, issuer] of [...[...signers].map((file) => [file]), WEBSITE]) {
  const read = (name) => name && fs.readFileSync(path.join(root, "data/certificates", name));
  const { result, hash, fee } = await reader.send("add_certificate", {
    certificate: read(file),
    intermediate: read(issuer),
  });
  deployment.keys.push({ key: toHex(result), certificate: file, transaction: hash });
  report(file, hash, fee);
}

// Anyone can bring pictures to the readers, so several accounts do it at the same time.
const photos = demo.parcels.flatMap((place) => place.references.map((day) => ({ place, day })));
await inParallel(photos, ({ place, day }, contracts) =>
  bring(photoOf(day, parcelOf(place)), contracts, () => contracts),
);
const radar = echoes.flatMap(({ product }) => demo.radar.parcels.map((id) => ({ product, id })));
await inParallel(radar, ({ product, id }, contracts) =>
  bringRadar(echoOf(product, placeOf(id)), contracts, () => contracts),
);

deployment.deployed_at = new Date().toISOString();
writeJson("deployments/testnet.json", deployment);
console.log("Written to deployments/testnet.json");

/** Does a job for each item, four at a time, each time with a new account. */
async function inParallel(items, job) {
  const queue = [...items];
  const worker = async () => {
    const helper = Keypair.random();
    await askFriendbot(helper);
    const contracts = openContracts(deployment, options, helper);
    for (let next; (next = queue.shift());) await job(next, contracts);
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

async function install(name, args) {
  const { fee } = await submit(Operation.uploadContractWasm({ wasm: wasm[name] }));
  const wasm_hash = crypto.createHash("sha256").update(wasm[name]).digest("hex");
  const { address, hash } = await deploy(options, wasm_hash, args, account);
  report(`${name} ${address}`, hash, fee);
  return { address, wasm_hash, transaction: hash };
}

async function submit(operation) {
  const source = await server.getAccount(account.publicKey());
  const { networkPassphrase } = options;
  const built = new TransactionBuilder(source, { fee: "10000", networkPassphrase })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  const ready = await server.prepareTransaction(built);
  ready.sign(account);
  const { hash } = await server.sendTransaction(ready);
  const answer = await server.pollTransaction(hash, { attempts: 40 });
  if (answer.status !== "SUCCESS") throw new Error(`Transaction ${hash}: ${answer.status}`);
  return { hash, fee: Number(answer.resultXdr.feeCharged) };
}

function report(what, hash, fee) {
  console.log(`${what}\n  ${hash}  ${(fee / 1e7).toFixed(2)} XLM`);
}
