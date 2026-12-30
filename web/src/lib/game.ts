/**
 * Agreements on the test network: how to read any of them, and how a visitor plays one.
 *
 * The contract remembers a loss, so each visitor gets a private copy of it: the same code, already on
 * the network, at another address. Satellites are read by the public contracts, for everyone.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { daysAfter } from "../../../sdk/copernicus.js";
import { bring, bringRadar, fromHex, pictureOf, toHex } from "../../../sdk/evidence.js";
import { billOf, proofsOf } from "../../../sdk/money.js";
import { askFriendbot, deploy } from "../../../sdk/network.js";
import { ANSWER_DAYS } from "../../../sdk/rule.js";
import {
  bitsOf,
  bytes,
  type Contracts,
  type Ground,
  type OpenPicture,
  type Parcel,
  type Person,
  type Step,
  type World,
} from "./world";
import { toDollars, toUnits } from "./words";

/** Seconds to show a loss, then to answer it. A real agreement gives at least 30 days each time. */
export const ANSWER_TIME = 75;

/** The step that creates the agreement. */
export const LOCKED = "1,050 dollars locked, 200 paid in advance";

/** A line in the journal of a visitor. */
export interface Entry {
  what: string;
  state: "running" | "done" | "refused";
  transaction?: string;
  refusal?: { name: string; text: string };
}

/** Pixels of the forest, by what became of them. */
export interface Outcome {
  kept: number;
  lost: number;
  unseen: number;
}

/** What the photos of one day show of a parcel. */
export interface Sight {
  day: string;
  still: boolean[];
  gone: boolean[];
  /** Who brought the first of them, and its address. */
  by: Person;
  reporter: string;
}

export interface Plot {
  index: number;
  parcel: Parcel;
  /** Mean index of each pixel on the references, or 0 if it does not count. */
  usual: number[];
  forest: boolean[];
  kept: boolean[];
  lost: boolean[];
  outcome: Outcome;
  sights: Sight[];
  /** Days from which the radar saw the whole parcel standing. */
  stood: string[];
  settled: boolean;
  /** Unix time until which a loss can be shown, then an answer, and from which the money can move. */
  lossesUntil: number;
  answersUntil: number;
  settlesAt: number;
}

/** `waiting` for a first image, `standing` as far as anyone knows, `alert` after a loss, or `over`. */
export type Status = "waiting" | "standing" | "alert" | "over";

/** Dollars, wherever they are. The advance is in the part of the village. */
export interface Shares {
  fund: number;
  locked: number;
  village: number;
  reporters: number;
}

export interface Agreement {
  id: string;
  contract: string;
  status: Status;
  plots: Plot[];
  /** All the parcels together. */
  outcome: Outcome;
  references: string[];
  period: [number, number];
  evergreen: boolean;
  /** Whether the radar can prove that the forest stands. */
  hasRadar: boolean;
  createdAt: number;
  amount: number;
  advance: number;
  bounty: number;
  /** Where the money is now, and where it would go if nobody showed anything more. */
  now: Shares;
  then: Shares;
  /** Where it would go if every parcel that is still open is seen standing at the end. */
  best: Shares;
  /** Who proved a loss: the bounty is for them. */
  informer?: Person;
}

/** An agreement that the visitor played: its land, and what happened. */
export interface Played {
  id: string;
  contract: string;
  ground: Ground;
  steps: Step[];
}

/** Reads an agreement from the network. */
export async function follow(world: World, id: string, copy?: string): Promise<Agreement> {
  if (!/^[0-9a-f]{64}$/.test(id) || (copy && !/^C[A-Z2-7]{55}$/.test(copy)))
    throw new Error("The address of this page does not name an agreement");
  const { agreement } = await world.contracts(undefined, copy);
  const key = fromHex(id);
  const { result } = await agreement.simulate("agreement", { id: key });
  if (!result) throw new Error("There is no such agreement on the test network");
  const { terms, seen_on, forest, created_at } = result;
  const role = (address: string): Person => {
    if (address === terms.beneficiary) return "village";
    return address === terms.payer ? "fund" : "neighbour";
  };
  const read = async (parcel: Parcel, index: number): Promise<Plot> => {
    const args = { id: key, plot: index };
    const [{ result: plot }, { result: report }] = await Promise.all([
      agreement.simulate("plot", args),
      agreement.simulate("report", args),
    ]);
    const bits = (bytes: Uint8Array) => bitsOf(bytes, parcel);
    return {
      index,
      parcel,
      usual: [...plot.usual],
      forest: bits(report.forest),
      kept: bits(report.kept),
      lost: bits(report.lost),
      outcome: report.outcome,
      sights: plot.sights.map((sight: Record<"still" | "gone", Uint8Array> & RawSight) => ({
        day: String(sight.day),
        still: bits(sight.still),
        gone: bits(sight.gone),
        by: role(sight.by),
        reporter: sight.by,
      })),
      stood: [...plot.stood].map(String),
      settled: plot.settled,
      lossesUntil: Number(report.losses_until),
      answersUntil: Number(report.answers_until),
      settlesAt: Number(report.settles_at),
    };
  };
  const plots = await Promise.all((terms.land as Parcel[]).map(read));

  const follows = (day: string, loss: string) => day > loss && day <= daysAfter(loss, ANSWER_DAYS);
  const proofs = plots.map(({ lost, sights }) => proofsOf(lost, sights, follows));
  const outcomes = plots.map(({ outcome, sights }, i) => ({
    ...outcome,
    proofs: sights.map(({ reporter }, at) => ({ by: reporter, lost: proofs[i]![at]! })),
  }));
  type Bill = (typeof outcomes)[number] | undefined;
  const bill = (outcomeOf: (plot: Plot, outcome: Bill, i: number) => Bill): Shares => {
    const settled = plots.map((plot, i) => outcomeOf(plot, outcomes[i], i));
    const { fund, locked, village, reporters } = billOf(terms, [...forest], settled);
    return {
      fund: toDollars(fund),
      locked: toDollars(locked),
      village: toDollars(village),
      reporters: toDollars(reporters),
    };
  };
  const sum = (what: keyof Outcome) => plots.reduce((sum, { outcome }) => sum + outcome[what], 0);
  const first = plots.flatMap(({ sights }, i) => sights.filter((_, at) => proofs[i]![at]! > 0))[0];
  const amount = toDollars(terms.amount);
  return {
    id,
    contract: agreement.address,
    status: statusOf(plots),
    plots,
    outcome: { kept: sum("kept"), lost: sum("lost"), unseen: sum("unseen") },
    references: [...seen_on].map(String).sort(),
    period: [terms.first_day, terms.last_day],
    evergreen: terms.evergreen,
    hasRadar: terms.radar,
    createdAt: Number(created_at),
    amount,
    advance: (amount * terms.advance_bps) / 10_000,
    bounty: toDollars(terms.bounty),
    now: bill(({ settled }, outcome) => (settled ? outcome : undefined)),
    then: bill((_, outcome) => outcome),
    best: bill(({ settled }, outcome, i) =>
      settled ? outcome : { kept: forest[i], lost: 0, unseen: 0, proofs: [] },
    ),
    informer: first?.by,
  };
}

interface RawSight {
  day: number;
  by: string;
}

function statusOf(plots: Plot[]): Status {
  if (plots.every(({ settled }) => settled)) return "over";
  if (plots.some(({ settled, outcome }) => !settled && outcome.lost > 0)) return "alert";
  const isSeen = ({ sights, stood }: Plot) => sights.length + stood.length > 0;
  return plots.some(isSeen) ? "standing" : "waiting";
}

export type Log = <T>(what: string, job: () => Promise<T>) => Promise<T>;

export class Game {
  private constructor(
    private readonly world: World,
    private readonly contracts: Contracts,
    readonly ground: Ground,
    readonly copy: string,
    readonly id: string,
    readonly people: Record<Person, string>,
  ) {}

  /** Creates the test accounts, the copy of the contract, the references and the agreement. */
  static async start(world: World, ground: Ground, log: Log): Promise<Game> {
    const { land, period, evergreen, hasRadar } = ground;
    const [fund, helper] = [Keypair.random(), Keypair.random()];
    await log("Two test accounts", () => Promise.all([fund, helper].map(askFriendbot)));

    const payer = await world.contracts(fund);
    const money = log("1,050 dollars of play money", () =>
      payer.dollar.send("mint", { to: fund.publicKey(), amount: toUnits(1_050) }),
    );
    const copying = log("Your own copy of the contract", async () => {
      const { reader, radar, agreement } = world.deployment;
      const readers = { photos: reader.address, radar: radar.address };
      const args = { readers, shortest_answer_time: ANSWER_TIME };
      return deploy(payer.agreement.options, agreement.wasm_hash, args, helper);
    });
    const reading = log("The contract reads three older photos", async () => {
      const references = await Promise.all(ground.references.map(ground.open));
      const bringing = references.flatMap((picture) =>
        land.map((parcel) => bringPhoto(world, picture, parcel, newSender(world))),
      );
      await Promise.all(bringing);
      return references;
    });
    const [, copy, references] = await Promise.all([money, copying, reading]);

    const contracts = await world.contracts(fund, copy.address);
    const [village, neighbour] = [Keypair.random(), Keypair.random()];
    const terms = {
      payer: fund.publicKey(),
      beneficiary: village.publicKey(),
      token: world.deployment.test_dollar.address,
      land,
      references: references.map(pictureOf),
      first_day: period[0],
      last_day: period[1],
      evergreen,
      amount: toUnits(1_000),
      advance_bps: 2_000,
      bounty: toUnits(50),
      answer_time: BigInt(ANSWER_TIME),
      radar: !!hasRadar,
      despite_losses: false,
    };
    const { result } = await log(LOCKED, () =>
      contracts.agreement.send("create", { terms, nonce: 0n }),
    );
    const people = {
      fund: fund.publicKey(),
      village: village.publicKey(),
      neighbour: neighbour.publicKey(),
    };
    return new Game(world, contracts, ground, copy.address, toHex(result), people);
  }

  /** Someone brings a photo of a parcel. */
  async show(day: string, plot: number, who: Person) {
    const { land, open } = this.ground;
    const picture = await open(day);
    await bringPhoto(this.world, picture, land[plot]!, async () => this.contracts);
    const reporter = this.people[who];
    const call = { id: fromHex(this.id), plot, picture: pictureOf(picture), reporter };
    return this.contracts.agreement.send("submit", call);
  }

  /** Someone brings the nine radar images of a parcel. */
  async showRadar(plot: number) {
    const { world, contracts } = this;
    const { passes, references } = world.radar;
    const parcel = this.ground.land[plot]!;
    const isHere = ({ column, row }: Parcel) => column === parcel.column && row === parcel.row;
    const place = world.places.find((place) => isHere(world.parcel(place)))!;
    const bringing = [...passes, ...references].map(async (product) => {
      const image = await world.echo(product, place.id);
      const issuer = () => bytes(`issuer/${product}`);
      await bringRadar(image, parcel, contracts, newSender(world), issuer, tell);
    });
    await Promise.all(bringing);
    return contracts.agreement.send("submit_radar", {
      id: fromHex(this.id),
      plot,
      passes: world.echoNames(passes),
      references: world.echoNames(references),
    });
  }

  settle(plots: number[]) {
    return this.contracts.agreement.send("settle", { id: fromHex(this.id), plots });
  }

  follow(): Promise<Agreement> {
    return follow(this.world, this.id, this.copy);
  }
}

/** Shows a photo to any agreement, with a new test account. */
export async function submit(
  world: World,
  { id, contract }: Pick<Agreement, "id" | "contract">,
  { index, parcel }: Plot,
  picture: OpenPicture,
) {
  const sender = newSender(world, contract);
  await bringPhoto(world, picture, parcel, sender);
  const { agreement } = await sender();
  const reporter = agreement.keypair!.publicKey();
  const call = { id: fromHex(id), plot: index, picture: pictureOf(picture), reporter };
  return agreement.send("submit", call);
}

/** Has the contract read a photo, unless someone did in the last weeks. */
async function bringPhoto(
  world: World,
  picture: OpenPicture,
  parcel: Parcel,
  sender: () => Promise<Contracts>,
) {
  const { reader } = await world.contracts();
  const issuer = () => bytes(`issuer/${picture.product}`);
  await bring(world.prover, picture, parcel, reader, sender, issuer, tell);
}

function tell(what: string, { hash }: { hash: string }) {
  console.info(what, hash);
}

/** Opens the contracts with a new test account, the first time that someone needs it. */
function newSender(world: World, copy?: string): () => Promise<Contracts> {
  let contracts: Promise<Contracts> | undefined;
  const open = async () => {
    const keypair = Keypair.random();
    await askFriendbot(keypair);
    return world.contracts(keypair, copy);
  };
  return () => (contracts ??= open());
}
