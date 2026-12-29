/**
 * Deploys everything on the Stellar test network: the contracts, the keys of Copernicus, and the
 * reference pictures of the demo. Writes `deployments/testnet.json`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { contract, Keypair, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { toHex } from "../sdk/evidence.js";
import { askFriendbot } from "../sdk/network.js";
import { root } from "./copernicus.mjs";
import {
  demo,
  evidenceOf,
  images,
  network,
  openAccount,
  openContracts,
  parcelOf,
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
const signer = contract.basicNodeSigner(account, options.networkPassphrase);
console.log(`Account ${account.publicKey()}`);

const deployment = { network: "testnet", rpc: RPC_URLS, passphrase: options.networkPassphrase };
deployment.reader = await deploy("reader", { admin: account.publicKey(), key_delay: KEY_DELAY });
deployment.agreement = await deploy("agreement", {
  reader: deployment.reader.address,
  shortest_answer_time: SHORTEST_ANSWER_TIME,
});
deployment.test_dollar = await deploy("test_dollar", null);

const { reader } = openContracts(deployment, options, account);

deployment.keys = [];
const signers = new Set(images.map((image) => image.certificate));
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

// The reader checks each receipt once. Then three pictures fit in one transaction. Anyone can send
// these transactions, so several accounts do it at the same time.
deployment.images = await inParallel(images, async ({ day, product }, { reader }) => {
  const parcel = parcelOf(demo.parcels[0]);
  const sent = await reader.send("observe", { parcel, evidence: evidenceOf(day, parcel) });
  report(`receipt of ${day}`, sent.hash, sent.fee);
  return { day, product, transaction: sent.hash };
});
deployment.references = await inParallel(demo.parcels, async (place, { agreement }) => {
  const parcel = parcelOf(place);
  const evidence = place.references.map((day) => evidenceOf(day, parcel, true));
  const { hash, fee } = await agreement.send("record", { parcel, evidence });
  report(`references of ${place.id}`, hash, fee);
  return { parcel: place.id, days: place.references, transaction: hash };
});

deployment.deployed_at = new Date().toISOString();
writeJson("deployments/testnet.json", deployment);
console.log("Written to deployments/testnet.json");

/** Does a job for each item, three at a time, each time with a new account. */
async function inParallel(items, job) {
  const results = [];
  const queue = [...items.entries()];
  const worker = async () => {
    const helper = Keypair.random();
    await askFriendbot(helper);
    const contracts = openContracts(deployment, options, helper);
    for (let next; (next = queue.shift());) results[next[0]] = await job(next[1], contracts);
  };
  await Promise.all([worker(), worker(), worker()]);
  return results;
}

async function deploy(name, args) {
  const upload = Operation.uploadContractWasm({ wasm: wasm[name] });
  const uploaded = await submit(upload);
  const wasmHash = crypto.createHash("sha256").update(wasm[name]).digest("hex");
  const call = await contract.Client.deploy(args, {
    ...options,
    ...signer,
    publicKey: account.publicKey(),
    wasmHash,
    format: "hex",
  });
  const sent = await call.signAndSend();
  const address = sent.result.options.contractId;
  const transaction = sent.sendTransactionResponse.hash;
  report(`${name} ${address}`, transaction, uploaded.fee);
  return { address, wasm_hash: wasmHash, transaction };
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
