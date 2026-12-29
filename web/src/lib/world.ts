/** Everything that the page reads: demo data, original images, and contracts of the test network. */
import { buildEvidence, fromHex, readBits } from "../../../sdk/evidence.js";
import { Contract, findServer } from "../../../sdk/network.js";
import { FILES, Prover } from "../../../sdk/prover.js";
import proverUrl from "../../../sdk/prover.wasm?url";
import type { Keypair } from "@stellar/stellar-sdk";

export interface Parcel {
  tile: string;
  column: number;
  row: number;
  width: number;
  height: number;
}

export type Rectangle = Omit<Parcel, "tile">;
export type Area = Rectangle & { name: string };

/** A parcel of the demo, with the pictures and the period that suit it. */
export interface Place extends Rectangle {
  id: string;
  area: string;
  references: string[];
  period: [number, number];
}

export interface Image {
  day: string;
  product: string;
  key: string;
  certificate: string;
}

export interface Story {
  parcel: string;
  agreement: string;
  status: string;
  steps: { what: string; transaction: string; fee?: string }[];
}

export interface Deployment {
  rpc: string[];
  passphrase: string;
  reader: { address: string; wasm_hash: string };
  agreement: { address: string; wasm_hash: string };
  test_dollar: { address: string; wasm_hash: string };
  stories: Story[];
  cheats: { what: string; refusal: string; transaction: string }[];
  /** An agreement that stays open, because the only picture that could decide it is cloudy. */
  undecided: string;
}

/** What one 60 m pixel shows. */
export interface Pixel {
  clear: boolean;
  forest: boolean;
  near: number;
  short: number;
}

export interface Reading {
  pixels: Pixel[];
  /** The official land map: one class per 20 m pixel, nine for each pixel of the parcel. */
  classes?: number[];
  /** Set once the contract answered. */
  contract?: { milliseconds: number; instructions: number };
}

export interface Contracts {
  reader: Contract;
  agreement: Contract;
  dollar: Contract;
}

const ROOT = new URL(".", document.baseURI);

export class World {
  private constructor(
    readonly tile: string,
    readonly areas: Area[],
    readonly places: Place[],
    readonly images: Image[],
    readonly coordinates: Record<string, { latitude: number; longitude: number }>,
    readonly deployment: Deployment,
    private readonly prover: Prover,
    private readonly wasm: Record<keyof Contracts, Uint8Array>,
  ) {}

  private packs = new Map<string, ReturnType<World["loadImage"]>>();
  private server?: Promise<string>;

  static async load(): Promise<World> {
    const [demo, images, coordinates, deployment, prover, reader, agreement, dollar] =
      await Promise.all([
        json("data/demo.json"),
        json("data/images/index.json"),
        json("data/backgrounds/places.json"),
        json("deployments/testnet.json"),
        fetch(proverUrl)
          .then((answer) => answer.arrayBuffer())
          .then(Prover.load),
        bytes("artifacts/canopee_reader.wasm"),
        bytes("artifacts/canopee_agreement.wasm"),
        bytes("artifacts/canopee_test_dollar.wasm"),
      ]);
    const wasm = { reader, agreement, dollar };
    return new World(
      demo.tile,
      demo.areas,
      demo.parcels,
      images,
      coordinates,
      deployment,
      prover,
      wasm,
    );
  }

  area(name: string): Area {
    return this.areas.find((area) => area.name === name)!;
  }

  place(id: string): Place {
    return this.places.find((place) => place.id === id)!;
  }

  parcel({ column, row, width, height }: Rectangle): Parcel {
    return { tile: this.tile, column, row, width, height };
  }

  background(area: string, day: string): string {
    return new URL(`data/backgrounds/${area}-${day}.jpg`, ROOT).href;
  }

  /** Names of pictures, as the contract expects them. */
  pictures(days: string[]) {
    return days.map((day) => {
      const { product, key } = this.images.find((image) => image.day === day)!;
      return { product, key: fromHex(key) };
    });
  }

  /** The receipt and the pieces that the contract needs to look at a parcel. */
  async evidence(day: string, parcel: Parcel, recorded = false) {
    return buildEvidence(this.prover, await this.image(day), parcel, recorded);
  }

  /** Reads the pixels in this browser, with the same code as the contract. */
  async look(day: string, parcel: Parcel): Promise<Reading> {
    return { pixels: this.prover.look((await this.image(day)).packs, parcel) as Pixel[] };
  }

  /** Asks the contract to read the pixels. Nothing is sent: the network only simulates the call. */
  async ask(day: string, parcel: Parcel): Promise<Required<Reading>> {
    const start = performance.now();
    const { reader } = await this.contracts();
    const evidence = await this.evidence(day, parcel);
    const [seen, raw] = await Promise.all([
      reader.simulate("observe", { evidence, parcel }),
      reader.simulate("pixels", { evidence, parcel }),
    ]);
    const milliseconds = performance.now() - start;
    const count = parcel.width * parcel.height;
    const [clear, forest] = [seen.result.clear, seen.result.forest].map((bits) =>
      readBits(bits, count),
    ) as [boolean[], boolean[]];
    const { near, short, classes } = raw.result;
    const number = (values: Uint8Array, at: number) => {
      return new DataView(values.buffer, values.byteOffset).getUint16(2 * at);
    };
    return {
      pixels: clear.map((isClear, i) => ({
        clear: isClear,
        forest: forest[i]!,
        near: number(near, i),
        short: number(short, i),
      })),
      classes: [...classes],
      contract: {
        milliseconds,
        instructions: Number(seen.call.simulationData.transactionData.resources.instructions),
      },
    };
  }

  /** Clients for the public contracts, or for a private copy of the agreement contract. */
  async contracts(keypair?: Keypair, copy?: string): Promise<Contracts> {
    this.server ??= findServer(this.deployment.rpc);
    // Forget a failure, so that the next call tries again.
    this.server.catch(() => (this.server = undefined));
    const options = { rpcUrl: await this.server, networkPassphrase: this.deployment.passphrase };
    const open = (name: keyof Contracts, contractId: string, others: Contract[] = []) =>
      new Contract(this.wasm[name], { ...options, contractId }, keypair, others);
    const reader = open("reader", this.deployment.reader.address);
    const dollar = open("dollar", this.deployment.test_dollar.address);
    const address = copy ?? this.deployment.agreement.address;
    return { reader, dollar, agreement: open("agreement", address, [reader, dollar]) };
  }

  async options() {
    const { reader } = await this.contracts();
    return reader.options;
  }

  private image(day: string) {
    if (!this.packs.has(day)) this.packs.set(day, this.loadImage(day));
    return this.packs.get(day)!;
  }

  private async loadImage(day: string) {
    const { key } = this.images.find((image) => image.day === day)!;
    const read = (name: string) => bytes(`data/images/${day}/${name}`);
    const [message, signature, ...packs] = await Promise.all([
      read("receipt.txt"),
      read("receipt.sig"),
      ...FILES.map((name) => read(`${name}.pack`)),
    ]);
    const named = Object.fromEntries(FILES.map((name, i) => [name, packs[i]!]));
    return { key, message, signature, packs: named };
  }
}

async function get(path: string): Promise<Response> {
  const answer = await fetch(new URL(path, ROOT));
  if (!answer.ok) throw new Error(`${path} is missing (${answer.status})`);
  return answer;
}

async function json(path: string) {
  return (await get(path)).json();
}

async function bytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await (await get(path)).arrayBuffer());
}
