/**
 * Deploys everything on the Stellar test network: the contracts, the keys of Copernicus, and the
 * reference pictures of the demo. Writes `deployments/testnet.json`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { contract, Keypair, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { toHex } from "../sdk/evidence.js";
import { root } from "./copernicus.mjs";
import {
  demo, evidenceOf, fund, images, network, openAccount, openContracts, parcelOf, RPC_URLS, wasm, writeJson,
} from "./stellar.mjs";

/** Public delay before a key without certificate works: 14 days. */
const KEY_DELAY = 14 * 86_400;
/** The demo would be dull with real delays. A real deployment should use at least 30 days. */
const SHORTEST_ANSWER_TIME = 60;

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
for (const file of new Set(images.map((image) => image.certificate))) {
  const certificate = fs.readFileSync(path.join(root, "data/certificates", file));
  const { result, hash, fee } = await reader.send("add_certificate", { certificate });
  deployment.keys.push({ key: toHex(result), certificate: file, transaction: hash });
  report(file, hash, fee);
}

// Anyone can record a reference picture: one account per parcel does it faster.
const records = demo.parcels.map(async (place) => {
  const helper = Keypair.random();
  await fund(helper);
  const { agreement } = openContracts(deployment, options, helper);
  const done = [];
  for (const day of place.references) {
    const parcel = parcelOf(place);
    const { hash, fee } = await agreement.send("record", { parcel, evidence: evidenceOf(day, parcel) });
    done.push({ parcel: place.id, day, transaction: hash });
    report(`reference ${place.id} ${day}`, hash, fee);
  }
  return done;
});
deployment.references = (await Promise.all(records)).flat();

deployment.deployed_at = new Date().toISOString();
writeJson("deployments/testnet.json", deployment);
console.log("Written to deployments/testnet.json");

async function deploy(name, args) {
  const upload = Operation.uploadContractWasm({ wasm: wasm[name] });
  const uploaded = await submit(upload);
  const wasmHash = crypto.createHash("sha256").update(wasm[name]).digest("hex");
  const call = await contract.Client.deploy(args, {
    ...options, ...signer, publicKey: account.publicKey(), wasmHash, format: "hex",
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
