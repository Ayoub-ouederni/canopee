/** What the commands of this folder share: options, account, contracts and evidence. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { buildEvidence, toHex } from "../sdk/evidence.js";
import { askFriendbot, Contract, findServer } from "../sdk/network.js";
import { fit } from "../sdk/place.js";
import { FILES } from "../sdk/prover.js";
import { locate, prover, root } from "./copernicus.mjs";

export const RPC_URLS = [
  "https://soroban-testnet.stellar.org",
  "https://soroban-rpc.testnet.stellar.gateway.fm",
];
/** Tokens of Stellar count in ten-millionths. */
export const UNIT = 10_000_000n;
const STATUSES = {
  0: "Waiting for a clear picture of the period",
  1: "Standing: the village will be paid unless someone shows a loss",
  2: "Alert: the money is frozen, a picture of the next 30 days can answer",
  3: "Paid: the forest stood",
  4: "Lost: the rest of the money went back",
  5: "Refunded: nobody brought a clear picture",
};

export const demo = readJson("data/demo.json");
export const images = readJson("data/images/index.json");

/** Contracts of the compiled files in `artifacts/`. */
export const wasm = Object.fromEntries(
  ["reader", "agreement", "test_dollar"].map((name) => [
    name,
    fs.readFileSync(path.join(root, `artifacts/canopee_${name}.wasm`)),
  ]),
);

export function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file)));
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), `${JSON.stringify(value, null, 2)}\n`);
}

/** The value after `--name` on the command line. */
export function option(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

/** Ends the command with a message. */
export function stop(message) {
  console.error(message);
  process.exit(1);
}

// A refusal of the contract is an answer, not an accident: say its name, without a stack trace.
process.on("uncaughtException", (error) => {
  stop(error.reason ? `The contract refused: ${error.reason}` : error.message);
});

/** The parcel given on the command line, by coordinates or by position in a tile. */
export async function chosenParcel() {
  const number = (name) => Number(option(name));
  const side = option("side") ? number("side") : 9;
  const middle = option("tile")
    ? { tile: option("tile"), column: number("column"), row: number("row") }
    : option("latitude") && (await locate(number("latitude"), number("longitude")));
  if (!middle || [side, middle.column, middle.row].some(Number.isNaN)) return undefined;
  if (option("tile")) return { ...middle, width: side, height: side };
  const start = (at) => at - Math.floor(side / 2);
  const around = { tile: middle.tile, column: start(middle.column), row: start(middle.row) };
  return fit({ ...around, width: side, height: side });
}

/** An agreement as the network knows it. */
export async function agreementOf({ agreement }, id) {
  const { result } = await agreement.simulate("agreement", { id });
  return result ?? stop("There is no such agreement");
}

/** Prints where an agreement is. */
export async function describe(contracts, id) {
  const { agreement } = contracts;
  const { terms, status, verdicts } = await agreementOf(contracts, id);
  const money = (units) => (Number(units) / Number(UNIT)).toLocaleString("en");
  const { tile, column, row, width, height } = terms.parcel;
  console.log(`Agreement ${toHex(id)}
Land      tile ${tile}, column ${column}, row ${row}, ${width} x ${height} pixels
Period    ${terms.first_day} to ${terms.last_day}
Money     ${money(terms.amount)}, of which ${terms.advance_bps / 100} % in advance, and ${money(terms.bounty)} for a proof of loss
Status    ${STATUSES[status]}`);
  for (const { acquired_on, forest, expected, is_standing } of verdicts) {
    console.log(
      `Picture   ${acquired_on}: ${forest}/${expected}, ${is_standing ? "standing" : "lost"}`,
    );
  }
  if (status > 2) return;
  const { result: end } = await agreement.simulate("takes_effect", { id });
  console.log(
    `Settles   from ${new Date(Number(end) * 1000).toISOString()} if nothing new happens`,
  );
}

/**
 * The test account that pays. `--identity name` takes one from the Stellar command line. Otherwise
 * a new one is created and kept in `cache/`, which is never committed.
 */
export async function openAccount() {
  const identity = option("identity");
  if (identity) {
    const hidden = { stdio: ["ignore", "pipe", "ignore"] };
    const secret = execFileSync("stellar", ["keys", "secret", identity], hidden);
    return Keypair.fromSecret(secret.toString().trim());
  }
  const file = path.join(root, "cache/account");
  if (!fs.existsSync(file)) {
    const keypair = Keypair.random();
    await askFriendbot(keypair);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, keypair.secret(), { mode: 0o600 });
  }
  return Keypair.fromSecret(fs.readFileSync(file, "utf8"));
}

export async function network() {
  return { rpcUrl: await findServer(RPC_URLS), networkPassphrase: Networks.TESTNET };
}

/** Clients for the contracts of a deployment. */
export function openContracts(deployment, options, keypair) {
  const open = (name, others) =>
    new Contract(wasm[name], { ...options, contractId: deployment[name].address }, keypair, others);
  const reader = open("reader");
  const test_dollar = open("test_dollar");
  return { reader, test_dollar, agreement: open("agreement", [reader, test_dollar]) };
}

export function parcelOf({ column, row, width, height }) {
  return { tile: demo.tile, column, row, width, height };
}

/** Evidence for a parcel on a day, from the committed images. */
export function evidenceOf(day, parcel, recorded = false) {
  const image = images.find((image) => image.day === String(day));
  const read = (name) => fs.readFileSync(path.join(root, "data/images", image.day, name));
  const packs = Object.fromEntries(FILES.map((name) => [name, read(`${name}.pack`)]));
  const signed = { message: read("receipt.txt"), signature: read("receipt.sig") };
  return buildEvidence(prover, { ...image, ...signed, packs }, parcel, recorded);
}
