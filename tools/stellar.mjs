/** What the commands of this folder share: options, account, contracts and evidence. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { alarmOf, proofDays } from "../sdk/alarm.js";
import { readBits, toHex } from "../sdk/evidence.js";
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
  ["reader", "radar", "agreement", "test_dollar", "example"].map((name) => [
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

/**
 * With `--json`, the standard output only gets one JSON document, from `answer`, and people still read
 * the rest on the error output. So any program can run these commands.
 */
const isJson = process.argv.includes("--json");
if (isJson) console.log = console.error;

export function answer(value) {
  if (isJson) process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** Ends the command with a message, and the name of the refusal if a contract refused. */
export function stop(message, refusal) {
  console.error(message);
  answer({ error: message, refusal });
  process.exit(1);
}

// A refusal of the contract is an answer, not an accident: say its name, without a stack trace.
process.on("uncaughtException", (error) => {
  const { reason, message } = error;
  stop(reason ? `The contract refused: ${reason}` : message, reason);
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

/** Where an agreement is, as plain values: days are `yyyymmdd`, surfaces are counts of pixels. */
export async function stateOf(contracts, id) {
  const { terms, forest, seen_on } = await agreementOf(contracts, id);
  const dollars = (units) => Number(units) / Number(UNIT);
  const last = String(terms.last_day);
  const plots = await plotsOf(contracts, id, terms.land);
  const parcels = plots.map(({ parcel, index, plot, report }) => ({
    ...parcel,
    index,
    standing: report.outcome.kept,
    gone: report.outcome.lost,
    unseen: report.outcome.unseen,
    settled: plot.settled,
    settles_at: new Date(Number(report.settles_at) * 1000).toISOString(),
    photos: plot.sights.map(({ day, still, gone }) => {
      return { day: String(day), standing: ones(still), gone: ones(gone) };
    }),
    radar: plot.stood.map(String),
  }));
  // The loss that can still be answered, if there is one.
  const alarm = alarmOf(
    plots
      .filter(({ plot }) => !plot.settled)
      .map(({ plot, report }) => {
        const bits = (bytes) => readBits(bytes, plot.usual.length);
        const read = ({ day, still, gone }) => {
          return { day: String(day), still: bits(still), gone: bits(gone) };
        };
        return { lost: bits(report.lost), sights: plot.sights.map(read) };
      }),
  );
  const total = (what) => parcels.reduce((sum, parcel) => sum + parcel[what], 0);
  return {
    agreement: toHex(id),
    contract: contracts.agreement.address,
    tile: terms.land[0].tile,
    first_day: String(terms.first_day),
    last_day: last,
    // Only images of these days can prove that the forest stands.
    proof_days: proofDays(String(terms.first_day), last),
    references: seen_on.map(String).sort(),
    has_radar: terms.radar,
    money: {
      amount: dollars(terms.amount),
      advance: (dollars(terms.amount) * terms.advance_bps) / 10_000,
      bounty: dollars(terms.bounty),
    },
    hectares: hectaresOf(forest.reduce((sum, count) => sum + count, 0)),
    standing: total("standing"),
    gone: total("gone"),
    unseen: total("unseen"),
    alarm,
    parcels,
  };
}

/** Prints where an agreement is, and returns it. */
export async function describe(contracts, id) {
  const state = await stateOf(contracts, id);
  const { money, parcels, has_radar } = state;
  const text = (sum) => sum.toLocaleString("en");
  console.log(`Agreement ${state.agreement}
Land      ${text(state.hectares)} hectares of forest in tile ${state.tile}, ${parcels.length} parcels
Period    ${state.first_day} to ${state.last_day}, with ${has_radar ? "photos and radar" : "photos only"}
Money     ${text(money.amount)}, of which ${text(money.advance)} in advance, and ${text(money.bounty)} for a proof of loss`);
  for (const parcel of parcels) {
    const { index, standing, gone, unseen, settled, settles_at } = parcel;
    const share = (count) => `${Math.round((100 * count) / (standing + gone + unseen))} %`;
    console.log(`Parcel ${index}  column ${parcel.column}, row ${parcel.row}: ${share(standing)} standing, ${share(gone)} lost, ${share(unseen)} not seen
          ${settled ? "settled" : `settles from ${settles_at} if nothing new happens`}`);
    for (const { day, standing, gone } of parcel.photos) {
      console.log(`          photo ${day}: ${standing} pixels standing, ${gone} gone`);
    }
    for (const day of parcel.radar) console.log(`          radar ${day}: the whole parcel stands`);
  }
  return state;
}

/** Hectares of a number of pixels of 60 m. */
export function hectaresOf(pixels) {
  return Math.round(pixels * 0.36);
}

/**
 * Writes what happened to an agreement in `deployments/watched.json`, if it is there: the page and
 * the report for donors link to these transactions, because the network forgets them in a week.
 *
 * @param suspects days of the photos that show a loss that nothing confirmed or answered yet: the
 *   watcher looks at them again until something does
 */
export function record(id, steps, suspects) {
  const file = "deployments/watched.json";
  const watched = readJson(file);
  const one = watched.find(({ agreement }) => agreement === toHex(id));
  if (!one) return;
  if (steps.length > 0) one.steps = [...(one.steps ?? []), ...steps];
  if (suspects?.length > 0) one.suspects = suspects;
  else if (suspects) delete one.suspects;
  writeJson(file, watched);
}

/**
 * Moves the money of some parcels. Several of them fit in one transaction, but how many depends on
 * what the pictures showed: with too many, each half is tried alone. Returns the transactions.
 */
export async function settlePlots(contracts, id, plots) {
  const both = async (at) => [
    ...(await settlePlots(contracts, id, plots.slice(0, at))),
    ...(await settlePlots(contracts, id, plots.slice(at))),
  ];
  if (plots.length > 10) return both(10);
  try {
    const { hash } = await contracts.agreement.send("settle", { id, plots });
    console.log(`Settled: parcels ${plots.join(", ")}\n  ${hash}`);
    return [hash];
  } catch (error) {
    if (plots.length === 1) throw error;
    return both(Math.ceil(plots.length / 2));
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
  const agreement = open("agreement", [radar, test_dollar]);
  return { reader, radar, test_dollar, agreement, example: open("example") };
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
