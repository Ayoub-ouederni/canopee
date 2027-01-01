/**
 * Pays for the storage of a deployment, so that it stays readable for up to 180 days. Without this
 * the test network archives a contract after a week, and forgets what the contracts read in an image
 * after a month. Anyone can run it.
 */
import {
  Contract,
  Operation,
  rpc,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { pictureOf } from "../sdk/evidence.js";
import {
  demo,
  echoes,
  images,
  network,
  openAccount,
  openContracts,
  parcelOf,
  placeOf,
  readJson,
} from "./stellar.mjs";

/** Ledgers of 5 seconds in 179 days: the network allows 180. */
const LIFE = 179 * 17_280;
/** Entries of the storage in one transaction. */
const TOGETHER = 40;

const deployment = readJson("deployments/testnet.json");
const account = await openAccount();
const options = await network();
const server = new rpc.Server(options.rpcUrl);

const names = ["reader", "radar", "agreement", "test_dollar", "example"];
const everything = [...names, "empty_radar"];
const instances = everything.map((name) => new Contract(deployment[name].address).getFootprint());
await extend("contracts", instances);
for (const name of names) {
  const hash = Buffer.from(deployment[name].wasm_hash, "hex");
  const code = new xdr.LedgerKeyContractCode({ hash });
  // The fee of a transaction holds at most 429 XLM: the largest codes take two steps.
  await extend(`code of ${name}`, [xdr.LedgerKey.contractCode(code)], LIFE / 2);
  await extend(`code of ${name}`, [xdr.LedgerKey.contractCode(code)]);
}
const readings = await readingsOfTheDemo();
for (let at = 0; at < readings.length; at += TOGETHER) {
  const some = readings.slice(at, at + TOGETHER);
  await extend(`readings ${at + 1} to ${at + some.length} of ${readings.length}`, some);
}

/** What the contracts already read in the images of the demo: the page asks for it again. */
async function readingsOfTheDemo() {
  const { reader, radar } = openContracts(deployment, options);
  const photos = demo.parcels.map((place) => {
    const { tile } = demo.areas.find(({ name }) => name === place.area);
    const pictures = images.filter(({ product }) => product.includes(`_T${tile}_`)).map(pictureOf);
    return reader.simulate("seen", { land: [parcelOf(place)], pictures });
  });
  const echo = (product) => pictureOf(echoes.find((image) => image.product === product));
  const [passes, references] = [demo.radar.passes, demo.radar.references].map((products) =>
    products.map(echo),
  );
  const changes = demo.radar.parcels.map((id) => {
    const parcel = parcelOf(placeOf(id));
    const forest = new Uint8Array(Math.ceil((parcel.width * parcel.height) / 8)).fill(255);
    return radar.simulate("change", { comparison: { parcel, forest, passes, references } });
  });
  const calls = await Promise.all([...photos, ...changes]);
  const keys = calls
    .flatMap(({ call }) => call.simulationData.transactionData.resources.footprint.readOnly)
    .filter(({ type }) => type === "contractData");
  const own = instances.map((key) => key.toXDR("base64"));
  const different = new Map(keys.map((key) => [key.toXDR("base64"), key]));
  own.forEach((key) => different.delete(key));
  const known = [];
  const all = [...different.values()];
  for (let at = 0; at < all.length; at += 100) {
    // The images that nobody showed for a place are not there.
    const { entries } = await server.getLedgerEntries(...all.slice(at, at + 100));
    known.push(...entries.map(({ key }) => key));
  }
  return known;
}

async function extend(what, keys, life = LIFE) {
  const { entries, latestLedger } = await server.getLedgerEntries(...keys);
  const shortest = Math.min(...entries.map((entry) => entry.liveUntilLedgerSeq)) - latestLedger;
  if (entries.length < keys.length) throw new Error(`${what}: archived, deploy again`);
  if (shortest > life * 0.9) return console.log(`${what}: ${days(shortest)} days left`);

  const source = await server.getAccount(account.publicKey());
  const { networkPassphrase } = options;
  const built = new TransactionBuilder(source, { fee: "10000", networkPassphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo: life }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .setTimeout(120)
    .build();
  const ready = await server.prepareTransaction(built);
  ready.sign(account);
  const { hash } = await server.sendTransaction(ready);
  const answer = await server.pollTransaction(hash, { attempts: 40 });
  if (answer.status !== "SUCCESS") throw new Error(`${what}: transaction ${hash} ${answer.status}`);
  const fee = (Number(answer.resultXdr.feeCharged) / 1e7).toFixed(1);
  console.log(`${what}: from ${days(shortest)} to ${days(life)} days, ${fee} XLM\n  ${hash}`);
}

function days(ledgers) {
  return Math.floor(ledgers / 17_280);
}
