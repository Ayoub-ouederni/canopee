/** Everything that the page reads: demo data, signed pictures, and contracts of the test network. */
import { buildEvidence, fromHex, readBits } from "../../../sdk/evidence.js";
import { Contract, findServer, retry } from "../../../sdk/network.js";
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

/** A picture that is ready for the contract: its receipt, and the pieces that show an area. */
export interface OpenPicture {
  product: string;
  /** Identifier of the key that signed the receipt, in hexadecimal. */
  key: string;
  message: Uint8Array;
  signature: Uint8Array;
  /** Certificate of the key, if the contract may not know it yet. */
  certificate?: Uint8Array;
  packs: Record<string, Uint8Array>;
}

/** An image to look at, and the pixels of the satellite picture that it shows. */
export interface View {
  image: string;
  area: Rectangle;
  /** The colours are those of `paint`, not the dim ones that an eye would see. */
  isInfrared?: boolean;
}

/** A piece of land, with the pictures that an agreement about it needs. */
export interface Ground {
  parcel: Parcel;
  /** Days of the pictures that prove that it was a forest. */
  references: string[];
  period: [number, number];
  /** Days of the pictures that someone can show. */
  days: string[];
  open(day: string): Promise<OpenPicture>;
  /** What the land looks like on a day, if this page has something to show. */
  view(day: string): View | undefined;
}

export interface Reading {
  pixels: Pixel[];
  /** The map that comes with the picture: one class per 20 m pixel, nine for each other pixel. */
  classes: number[];
  /** Time that the contract took to answer. Without it, this browser read the picture alone. */
  milliseconds?: number;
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
    readonly deployment: Deployment,
    readonly prover: Prover,
    private readonly wasm: Record<keyof Contracts, Uint8Array>,
  ) {}

  private pictures = new Map<string, Promise<OpenPicture>>();
  private server?: Promise<string>;

  static async load(): Promise<World> {
    const [demo, images, deployment, prover, reader, agreement, dollar] = await Promise.all([
      json("data/demo.json"),
      json("data/images/index.json"),
      json("deployments/testnet.json"),
      fetch(proverUrl)
        .then((answer) => answer.arrayBuffer())
        .then(Prover.load),
      bytes("artifacts/canopee_reader.wasm"),
      bytes("artifacts/canopee_agreement.wasm"),
      bytes("artifacts/canopee_test_dollar.wasm"),
    ]);
    const wasm = { reader, agreement, dollar };
    return new World(demo.tile, demo.areas, demo.parcels, images, deployment, prover, wasm);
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

  /** Names of pictures of the demo, as the contract expects them. */
  names(days: string[]) {
    return days.map((day) => {
      const { product, key } = this.images.find((image) => image.day === day)!;
      return { product, key: fromHex(key) };
    });
  }

  /** What a parcel of the demo looks like on a day. */
  view({ column, row, width, height }: Rectangle, day: string): View | undefined {
    const area = this.areas.find(
      (area) =>
        column >= area.column &&
        row >= area.row &&
        column + width <= area.column + area.width &&
        row + height <= area.row + area.height,
    );
    if (!area || !this.images.some((image) => image.day === day)) return undefined;
    return { image: this.background(area.name, day), area };
  }

  /** A parcel of the demo area, with the pictures that suit a place next to it. */
  ground({ references, period }: Place, parcel: Parcel): Ground {
    return {
      parcel,
      references,
      period,
      days: this.images.map(({ day }) => day),
      open: (day) => this.open(day),
      view: (day) => this.view(parcel, day),
    };
  }

  /** The picture of the demo for a day. */
  open(day: string): Promise<OpenPicture> {
    if (!this.pictures.has(day)) this.pictures.set(day, this.load(day));
    return this.pictures.get(day)!;
  }

  /** The receipt and the pieces that the contract needs to look at a parcel. */
  async evidence(day: string, parcel: Parcel, recorded = false) {
    return buildEvidence(this.prover, await this.open(day), parcel, recorded);
  }

  /** Reads a picture in this browser, with the same code as the contract. */
  look({ packs }: OpenPicture, area: Rectangle): Reading {
    return {
      pixels: this.prover.look(packs, area) as Pixel[],
      classes: [...this.prover.classes(packs["classes"]!, area)],
    };
  }

  /** Asks the contract to read a picture. Nothing is sent: the network only simulates the call. */
  async ask(picture: OpenPicture, parcel: Parcel): Promise<Reading> {
    const start = performance.now();
    const { reader } = await this.contracts();
    const evidence = buildEvidence(this.prover, picture, parcel);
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
      milliseconds,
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

  private async load(day: string): Promise<OpenPicture> {
    const { key, product } = this.images.find((image) => image.day === day)!;
    const read = (name: string) => bytes(`data/images/${day}/${name}`);
    const [message, signature, ...packs] = await Promise.all([
      read("receipt.txt"),
      read("receipt.sig"),
      ...FILES.map((name) => read(`${name}.pack`)),
    ]);
    const named = Object.fromEntries(FILES.map((name, i) => [name, packs[i]!]));
    return { product, key, message: message!, signature: signature!, packs: named };
  }
}

/** Downloads a file of this site, or any address. */
async function get(path: string): Promise<Response> {
  const url = new URL(path, ROOT);
  const answer = await retry(async () => {
    const answer = await fetch(url);
    // A busy server may answer the next time. A file that does not exist never will.
    if (answer.status !== 429 && answer.status < 500) return answer;
    throw new Error(`${url.hostname} is busy. Try again in a minute`);
  });
  if (answer.ok) return answer;
  const name = url.origin === ROOT.origin ? path : url.hostname;
  throw new Error(`${name} answers with an error (${answer.status})`);
}

export async function json(path: string) {
  return (await get(path)).json();
}

export async function bytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await (await get(path)).arrayBuffer());
}
