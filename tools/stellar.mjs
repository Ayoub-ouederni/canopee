/** What the commands of this folder share: options, account, contracts and evidence. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { toHex } from "../sdk/evidence.js";
import { askFriendbot, Contract, findServer } from "../sdk/network.js";
import { fit } from "../sdk/place.js";
import { FILES } from "../sdk/prover.js";
import { BANDS, unpackBand } from "../sdk/radar.js";
import { locate, root } from "./copernicus.mjs";

export const RPC_URLS = [
  "https://soroban-testnet.stellar.org",
  "https://soroban-rpc.testnet.stellar.gateway.fm",
];
/** Tokens of Stellar count in ten-millionths. */
export const UNIT = 10_000_000n;
export const demo = readJson("data/demo.json");
export const images = readJson("data/images/index.json");
export const echoes = readJson("data/radar/index.json");

/** Contracts of the compiled files in `artifacts/`. */
export const wasm = Object.fromEntries(
  ["reader", "radar", "agreement", "test_dollar"].map((name) => [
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

/** The land given on the command line, by coordinates or by position in a tile. */
export async function chosenLand() {
  const number = (name) => Number(option(name));
  const side = option("side") ? number("side") : 9;
  const place = option("tile")
    ? { tile: option("tile"), column: number("column"), row: number("row") }
    : option("latitude") && (await locate(number("latitude"), number("longitude")));
  if (!place || [side, place.column, place.row].some(Number.isNaN)) return undefined;
  const { tile, column, row } = place;
  // Coordinates are the middle of the land, but a position in a tile is its first corner.
  const start = (at) => (option("tile") ? at : at - Math.floor(side / 2));
  return { tile, column: start(column), row: start(row), width: side, height: side };
}

/** Same for a single parcel, moved by a few pixels if the contract could not read it there. */
export async function chosenParcel() {
  const land = await chosenLand();
  return land && (option("tile") ? land : fit(land));
}

/** An agreement as the network knows it. */
export async function agreementOf({ agreement }, id) {
  const { result } = await agreement.simulate("agreement", { id });
  return result ?? stop("There is no such agreement");
}

/**
 * What is known of some parcels of an agreement: `[{ parcel, index, plot, report }]`.
 *
 * @param first number of the first of these parcels in the agreement
 */
export async function plotsOf({ agreement }, id, land, first = 0) {
  const read = async (parcel, at) => {
    const index = first + at;
    const args = { id, plot: index };
    const [plot, report] = await Promise.all([
      agreement.simulate("plot", args),
      agreement.simulate("report", args),
    ]);
    return { parcel, index, plot: plot.result, report: report.result };
  };
  return Promise.all(land.map(read));
}

/** Prints where an agreement is. */
export async function describe(contracts, id) {
  const { terms, forest } = await agreementOf(contracts, id);
  const money = (units) => (Number(units) / Number(UNIT)).toLocaleString("en");
  const { tile } = terms.land[0];
  const hectares = Math.round(forest.reduce((sum, count) => sum + count, 0) * 0.36);
  console.log(`Agreement ${toHex(id)}
Land      ${hectares.toLocaleString("en")} hectares of forest in tile ${tile}, ${terms.land.length} parcels
Period    ${terms.first_day} to ${terms.last_day}, with ${terms.radar ? "photos and radar" : "photos only"}
Money     ${money(terms.amount)}, of which ${terms.advance_bps / 100} % in advance, and ${money(terms.bounty)} for a proof of loss`);
  for (const { parcel, index, plot, report } of await plotsOf(contracts, id, terms.land)) {
    const { kept, lost, unseen } = report.outcome;
    const total = kept + lost + unseen;
    const share = (count) => `${Math.round((100 * count) / total)} %`;
    const place = `column ${parcel.column}, row ${parcel.row}`;
    const state = plot.settled
      ? "settled"
      : `settles from ${new Date(Number(report.settles_at) * 1000).toISOString()} if nothing new happens`;
    console.log(`Parcel ${index}  ${place}: ${share(kept)} standing, ${share(lost)} lost, ${share(unseen)} not seen
          ${state}`);
    for (const { day, still, gone } of plot.sights) {
      console.log(`          photo ${day}: ${ones(still)} pixels standing, ${ones(gone)} gone`);
    }
    for (const day of plot.stood) console.log(`          radar ${day}: the whole parcel stands`);
  }
}

/**
 * Moves the money of some parcels. Several of them fit in one transaction, but how many depends on
 * what the pictures showed: with too many, each half is tried alone.
 */
export async function settlePlots(contracts, id, plots) {
  if (plots.length > 10) {
    await settlePlots(contracts, id, plots.slice(0, 10));
    return settlePlots(contracts, id, plots.slice(10));
  }
  try {
    const { hash } = await contracts.agreement.send("settle", { id, plots });
    console.log(`Settled: parcels ${plots.join(", ")}\n  ${hash}`);
  } catch (error) {
    if (plots.length === 1) throw error;
    const half = Math.ceil(plots.length / 2);
    await settlePlots(contracts, id, plots.slice(0, half));
    await settlePlots(contracts, id, plots.slice(half));
  }
}

/** How many bits are set. */
function ones(bytes) {
  return bytes.reduce((sum, byte) => sum + byte.toString(2).replaceAll("0", "").length, 0);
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
  const [reader, test_dollar] = [open("reader"), open("test_dollar")];
  const radar = open("radar", [reader]);
  return { reader, radar, test_dollar, agreement: open("agreement", [radar, test_dollar]) };
}

/** A place of the demo, by its name. */
export function placeOf(id) {
  return demo.parcels.find((place) => place.id === id);
}

export function parcelOf({ area, column, row, width, height }) {
  const { tile } = demo.areas.find(({ name }) => name === area);
  return { tile, column, row, width, height };
}

/** A photo of the demo, from the committed files: what `bring` needs. */
export function photoOf(day, parcel) {
  const image = images.find((image) => image.day === String(day));
  const packs = FILES.map((name) => [name, readData("images", image, `${name}.pack`)]);
  return { ...signed("images", image), packs: Object.fromEntries(packs), parcel };
}

/** A radar image of the demo, from the committed files: what `bringRadar` needs. */
export function echoOf(product, place) {
  const image = echoes.find((image) => image.product === product);
  const band = (name) => unpackBand(readData("radar", image, `${place.id}-${name}.pack`));
  const bands = Object.fromEntries(BANDS.map((name) => [name, band(name)]));
  return { ...signed("radar", image), bands, parcel: parcelOf(place) };
}

function signed(kind, image) {
  const certificate = fs.readFileSync(path.join(root, "data/certificates", image.certificate));
  const message = readData(kind, image, "receipt.txt");
  return { ...image, certificate, message, signature: readData(kind, image, "receipt.sig") };
}

function readData(kind, { day }, name) {
  return new Uint8Array(fs.readFileSync(path.join(root, "data", kind, day, name)));
}
