/**
 * One visitor plays an agreement on the test network.
 *
 * The contract remembers a loss, so each visitor gets a private copy of it: the same
 * code, already on the network, at another address.
 */
import { contract, Keypair } from "@stellar/stellar-sdk";
import { fromHex, prepare, toHex, weigh } from "../../../sdk/evidence.js";
import { askFriendbot, retry } from "../../../sdk/network.js";
import {
  bytes,
  type Contracts,
  type Ground,
  type OpenPicture,
  type Parcel,
  type World,
} from "./world";
import { toDollars, toUnits } from "./words";

/** Seconds that everyone has to answer a picture. A real agreement gives at least 30 days. */
export const ANSWER_TIME = 45;

/** The step that creates the agreement. */
export const LOCKED = "1,050 dollars locked, 200 paid in advance";

export type Person = "fund" | "village" | "neighbour";

/** A line in the journal of the game. */
export interface Step {
  what: string;
  state: "running" | "done" | "refused";
  transaction?: string;
  refusal?: { name: string; text: string };
}

export interface Verdict {
  acquired_on: number;
  expected: number;
  clear: number;
  forest: number;
  is_standing: boolean;
  reporter: string;
}

export const STATUSES = ["Waiting", "Standing", "Alert", "Paid", "Lost", "Refunded"] as const;
export type Status = (typeof STATUSES)[number];

export interface Agreement {
  id: string;
  contract: string;
  parcel: Parcel;
  references: string[];
  period: [number, number];
  status: Status;
  /** Unix time from which the agreement can be settled. */
  end: number;
  amount: number;
  advance: number;
  bounty: number;
  verdicts: Verdict[];
  /** Who brought the picture that proves the loss: the bounty is for them. */
  informer?: Person;
}

/** An agreement that the visitor played, with its transactions: creation, pictures, settlement. */
export interface Played extends Agreement {
  transactions: string[];
  ground: Ground;
}

/** Reads an agreement from the network. */
export async function follow(world: World, id: string, copy?: string): Promise<Agreement> {
  const { agreement } = await world.contracts(undefined, copy);
  const args = { id: fromHex(id) };
  const [{ result }, { result: end }] = await Promise.all([
    agreement.simulate("agreement", args),
    agreement.simulate("takes_effect", args),
  ]);
  const { terms, status, verdicts } = result;
  const amount = toDollars(terms.amount);
  const last: Verdict | undefined = verdicts.at(-1);
  const role = (address: string): Person => {
    if (address === terms.beneficiary) return "village";
    return address === terms.payer ? "fund" : "neighbour";
  };
  return {
    id,
    contract: agreement.address,
    parcel: terms.parcel,
    references: terms.references.map((picture: { product: string }) =>
      picture.product.slice(11, 19),
    ),
    period: [terms.first_day, terms.last_day],
    status: STATUSES[status]!,
    end: Number(end),
    amount,
    advance: (amount * terms.advance_bps) / 10_000,
    bounty: toDollars(terms.bounty),
    verdicts,
    informer: last && !last.is_standing ? role(last.reporter) : undefined,
  };
}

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
  static async start(
    world: World,
    ground: Ground,
    log: <T>(what: string, job: () => Promise<T>) => Promise<T>,
  ): Promise<Game> {
    const { parcel, period } = ground;
    const [fund, helper] = [Keypair.random(), Keypair.random()];
    await log("Two test accounts", () => Promise.all([fund, helper].map(askFriendbot)));

    const payer = await world.contracts(fund);
    const money = log("1,050 dollars of play money", () =>
      payer.dollar.send("mint", { to: fund.publicKey(), amount: toUnits(1_050) }),
    );
    // Its failure is dealt with below, where the money is needed.
    money.catch(() => {});
    const copy = await log("Your own copy of the contract", () => deployCopy(world, helper));
    const helping = await world.contracts(helper, copy.address);
    const references = await Promise.all(ground.references.map(ground.open));
    await log("The contract reads three old pictures", async () => {
      const evidence = [];
      for (const picture of references) {
        evidence.push(await bring(world, helping, picture, parcel));
      }
      const read = (evidence: unknown[]) => helping.agreement.send("record", { parcel, evidence });
      // One transaction carries 132 KB. Some parcels need one transaction per picture.
      const size = evidence.reduce((sum, one) => sum + weigh(one), 0);
      const isChecked = evidence.every(({ origin }) => origin.tag === "Recorded");
      if (isChecked && size < 125_000) return read(evidence);
      for (const one of evidence.slice(1)) await read([one]);
      return read(evidence.slice(0, 1));
    });
    await money;

    const contracts = await world.contracts(fund, copy.address);
    const [village, neighbour] = [Keypair.random(), Keypair.random()];
    const terms = {
      payer: fund.publicKey(),
      beneficiary: village.publicKey(),
      token: world.deployment.test_dollar.address,
      parcel,
      references: references.map(({ product, key }) => ({ product, key: fromHex(key) })),
      first_day: period[0],
      last_day: period[1],
      amount: toUnits(1_000),
      advance_bps: 2_000,
      bounty: toUnits(50),
      answer_time: BigInt(ANSWER_TIME),
      search_time: 86_400n,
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

  /** Someone brings a picture. */
  async show(day: string, who: Person) {
    const { parcel, open } = this.ground;
    const evidence = await bring(this.world, this.contracts, await open(day), parcel);
    const args = { id: fromHex(this.id), evidence, reporter: this.people[who] };
    return this.contracts.agreement.send("submit", args);
  }

  settle() {
    return this.contracts.agreement.send("settle", { id: fromHex(this.id) });
  }

  follow(): Promise<Agreement> {
    return follow(this.world, this.id, this.copy);
  }
}

/** Evidence that the contracts accept, even if they do not know the picture or its key yet. */
function bring(world: World, { reader }: Contracts, picture: OpenPicture, parcel: Parcel) {
  const issuer = () => bytes(`issuer/${picture.product}`);
  const report = (what: string, hash: string) => console.info(what, hash);
  return prepare(world.prover, picture, parcel, reader, async () => reader, issuer, report);
}

async function deployCopy(world: World, keypair: Keypair) {
  const options = await world.options();
  const { reader, agreement } = world.deployment;
  const call = await retry(() =>
    contract.Client.deploy(
      { reader: reader.address, shortest_answer_time: ANSWER_TIME },
      {
        ...options,
        ...contract.basicNodeSigner(keypair, options.networkPassphrase),
        publicKey: keypair.publicKey(),
        wasmHash: agreement.wasm_hash,
        format: "hex",
      },
    ),
  );
  const sent = await call.signAndSend();
  const hash = sent.sendTransactionResponse!.hash;
  return { address: (sent.result as contract.Client).options.contractId, hash };
}
