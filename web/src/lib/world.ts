/** Everything that the page reads: demo data, signed images, and contracts of the test network. */
import { tileOf } from "../../../sdk/copernicus.js";
import { buildEvidence, fromHex, readBits } from "../../../sdk/evidence.js";
import { Contract, findServer, retry } from "../../../sdk/network.js";
import { FILES, Prover } from "../../../sdk/prover.js";
import proverUrl from "../../../sdk/prover.wasm?url";
import { BANDS, unpackBand } from "../../../sdk/radar.js";
import type { Keypair } from "@stellar/stellar-sdk";

export interface Parcel {
  tile: string;
  column: number;
  row: number;
  width: number;
  height: number;
}

export type Rectangle = Omit<Parcel, "tile">;
export type Area = Parcel & { name: string };

/** A parcel of the demo, with the photos and the period that suit it. */
export interface Place extends Rectangle {
  id: string;
  area: string;
  references: string[];
  period: [number, number];
}

/** A signed image of the demo. */
export interface Image {
  day: string;
  product: string;
  key: string;
  certificate: string;
}

/** A radar image, and where its receipt lists the files that the contract reads. */
export type Echo = Image & { entries: number[] };

/** The person who does something in a story. */
export type Person = "fund" | "village" | "neighbour";

/** Something that happened to an agreement, with its public transaction. */
export interface Step {
  kind: "mint" | "create" | "photo" | "radar" | "settle" | "restore";
  transaction: string;
  who?: Person;
  plot?: number;
  day?: string;
}

export interface Story {
  parcels: string[];
  agreement: string;
  steps: Step[];
}

interface Deployed {
  address: string;
  wasm_hash: string;
}

export interface Deployment {
  rpc: string[];
  passphrase: string;
  reader: Deployed;
  radar: Deployed;
  /** The same code as `radar`, but it never read anything. */
  empty_radar: Deployed;
  agreement: Deployed;
  test_dollar: Deployed;
  stories: Story[];
  cheats: { what: string; refusal: string; transaction: string }[];
  /** An agreement that stays open, because the only photo that could decide it is cloudy. */
  undecided: string;
}

/** What one 60 m pixel shows. */
export interface Pixel {
  clear: boolean;
  /** How much it looks like living forest, from 0 for bare ground to 200 for dense leaves. */
  index: number;
  near: number;
  short: number;
}

/** A photo that is ready for the contract: its receipt, and the pieces that show an area. */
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

/** An image to look at, and the pixels of the satellite photo that it shows. */
export interface View {
  image: string;
  area: Rectangle;
  /** The colours are those of `paint`, not the dim ones that an eye would see. */
  isInfrared?: boolean;
}

/** A piece of land, with the images that an agreement about it needs. */
export interface Ground {
  land: Parcel[];
  /** A name for each parcel, if there are several. */
  names?: string[];
  /** Days of the photos that prove that it was a forest. */
  references: string[];
  period: [number, number];
  /** Whether the trees keep their leaves all year long. */
  evergreen: boolean;
  /** Days of the photos that someone can show. */
  days: string[];
  /** Whether the radar images of the demo can be shown too. */
  hasRadar?: boolean;
  open(day: string): Promise<OpenPicture>;
  /** What a parcel looks like on a day, if this page has something to show. */
  view(day: string, parcel: Parcel): View | undefined;
}

export interface Reading {
  pixels: Pixel[];
  /** The map that comes with the photo: one class per 20 m pixel, nine for each other pixel. */
  classes: number[];
  /** Time that the contract took to answer. Without it, this browser read the photo alone. */
  milliseconds?: number;
}

export interface Contracts {
  reader: Contract;
  radar: Contract;
  agreement: Contract;
  dollar: Contract;
}

const ROOT = new URL(".", document.baseURI);

export class World {
  private constructor(
    readonly areas: Area[],
    readonly places: Place[],
    readonly images: Image[],
    /** Names of photos that this page can only draw. */
    private readonly pictures: string[],
    /** The three passes to compare with six older images, and the places that they show. */
    readonly radar: { parcels: string[]; passes: string[]; references: string[] },
    private readonly echoes: Echo[],
    readonly deployment: Deployment,
    /** Agreements that run now, which the robot looks at every day. */
    readonly watched: { agreement: string; place: string; steps?: Step[] }[],
    readonly prover: Prover,
    private readonly wasm: Record<keyof Contracts, Uint8Array>,
  ) {}

  private photos = new Map<string, Promise<OpenPicture>>();
  private server?: Promise<string>;

  static async load(): Promise<World> {
    const [demo, images, echoes, deployment, watched, prover, reader, radar, agreement, dollar] =
      await Promise.all([
        json("data/demo.json"),
        json("data/images/index.json"),
        json("data/radar/index.json"),
        json("deployments/testnet.json"),
        json("deployments/watched.json"),
        fetch(proverUrl)
          .then((answer) => answer.arrayBuffer())
          .then(Prover.load),
        bytes("artifacts/canopee_reader.wasm"),
        bytes("artifacts/canopee_radar.wasm"),
        bytes("artifacts/canopee_agreement.wasm"),
        bytes("artifacts/canopee_test_dollar.wasm"),
      ]);
    const wasm = { reader, radar, agreement, dollar };
    const { areas, parcels, pictures, radar: passes } = demo;
    return new World(
      areas,
      parcels,
      images,
      pictures,
      passes,
      echoes,
      deployment,
      watched,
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

  parcel({ area, column, row, width, height }: Place): Parcel {
    return { tile: this.area(area).tile, column, row, width, height };
  }

  /** Days of the photos of the demo that show a tile. */
  days(tile: string): string[] {
    return this.images.filter(({ product }) => product.includes(`_T${tile}_`)).map((i) => i.day);
  }

  background(area: string, name: string): string {
    return new URL(`data/backgrounds/${area}-${name}.jpg`, ROOT).href;
  }

  /** Names of the places that the radar images of the demo show. */
  get radarPlaces(): string[] {
    return this.radar.parcels;
  }

  /** The area of the demo that shows a whole parcel. */
  around({ tile, column, row, width, height }: Parcel): Area | undefined {
    return this.areas.find(
      (area) =>
        tile === area.tile &&
        column >= area.column &&
        row >= area.row &&
        column + width <= area.column + area.width &&
        row + height <= area.row + area.height,
    );
  }

  /** What a parcel of the demo looks like on a day. */
  view(day: string, parcel: Parcel): View | undefined {
    const area = this.around(parcel);
    const isDrawn = this.pictures.some(
      (name) => name.includes(day) && tileOf(name) === parcel.tile,
    );
    if (!area || !(isDrawn || this.days(parcel.tile).includes(day))) return undefined;
    return { image: this.background(area.name, day), area };
  }

  /** Some land of a demo area, with the images that suit a place next to it. */
  ground({ references, period }: Place, land: Parcel[], more: Partial<Ground> = {}): Ground {
    return {
      land,
      references,
      period,
      // The forests of the demo keep their leaves all year long.
      evergreen: true,
      days: this.days(land[0]!.tile),
      open: (day) => this.open(day),
      view: (day, parcel) => this.view(day, parcel),
      ...more,
    };
  }

  /** The photo of the demo for a day. */
  open(day: string): Promise<OpenPicture> {
    if (!this.photos.has(day)) this.photos.set(day, this.load(day));
    return this.photos.get(day)!;
  }

  private async load(day: string): Promise<OpenPicture> {
    const image = this.images.find((image) => image.day === day)!;
    const packs = FILES.map((name) => bytes(`data/images/${day}/${name}.pack`));
    const [signed, ...parts] = await Promise.all([receiptOf("images", image), ...packs]);
    return { ...signed, packs: Object.fromEntries(FILES.map((name, i) => [name, parts[i]!])) };
  }

  /** A radar image of the demo, cut for a place: what `bringRadar` needs. */
  async echo(product: string, place: string) {
    const image = this.echoes.find((image) => image.product === product)!;
    const packs = BANDS.map((band) => bytes(`data/radar/${image.day}/${place}-${band}.pack`));
    const [signed, ...parts] = await Promise.all([receiptOf("radar", image), ...packs]);
    const bands = BANDS.map((band, i) => [band, unpackBand(parts[i]!)] as const);
    return { ...signed, entries: image.entries, bands: Object.fromEntries(bands) };
  }

  /** Radar images of the demo, as the contract calls them. */
  echoNames(products: string[]) {
    return products.map((product) => {
      const { key } = this.echoes.find((image) => image.product === product)!;
      return { product, key: fromHex(key) };
    });
  }

  /** Photos of the demo, as the contract calls them. */
  names(days: string[]) {
    return days.map((day) => {
      const { product, key } = this.images.find((image) => image.day === day)!;
      return { product, key: fromHex(key) };
    });
  }

  /** Reads a photo in this browser, with the same code as the contract. */
  look({ packs }: OpenPicture, area: Rectangle): Reading {
    return {
      pixels: this.prover.look(packs, area) as Pixel[],
      classes: [...this.prover.classes(packs["classes"]!, area)],
    };
  }

  /** Asks the contract to read a photo. Nothing is sent: the network only simulates the call. */
  async ask(picture: OpenPicture, parcel: Parcel): Promise<Reading> {
    const start = performance.now();
    const { reader } = await this.contracts();
    const evidence = buildEvidence(this.prover, picture, parcel);
    const [seen, raw] = await Promise.all([
      reader.simulate("read", { evidence, parcel }),
      reader.simulate("pixels", { evidence, parcel }),
    ]);
    const milliseconds = performance.now() - start;
    const { near, short, classes } = raw.result;
    const number = (values: Uint8Array, at: number) => {
      return new DataView(values.buffer, values.byteOffset).getUint16(2 * at);
    };
    const pixels = Array.from(seen.result.index as Uint8Array, (index, i) => ({
      clear: index !== HIDDEN,
      index,
      near: number(near, i),
      short: number(short, i),
    }));
    return { pixels, classes: [...classes], milliseconds };
  }

  /**
   * Asks the contract how much a forest of the demo changed on the radar: the three passes of this
   * season, compared with six older images. In hundredths of square decibels.
   */
  async change(parcel: Parcel): Promise<number> {
    const { radar } = await this.contracts();
    const passes = this.echoNames(this.radar.passes);
    const references = this.echoNames(this.radar.references);
    const forest = new Uint8Array(Math.ceil((parcel.width * parcel.height) / 8)).fill(255);
    const comparison = { parcel, forest, passes, references };
    return (await radar.simulate("change", { comparison })).result.amount;
  }

  /** Clients for the public contracts, or for a private copy of the agreement contract. */
  async contracts(keypair?: Keypair, copy?: string): Promise<Contracts> {
    const open = await this.opener(keypair);
    const { deployment } = this;
    const reader = open("reader", deployment.reader.address);
    const radar = open("radar", deployment.radar.address);
    const dollar = open("dollar", deployment.test_dollar.address);
    const address = copy ?? deployment.agreement.address;
    return { reader, radar, dollar, agreement: open("agreement", address, [reader, dollar]) };
  }

  /** The radar contract that never read anything. */
  async emptyRadar(keypair?: Keypair): Promise<Contract> {
    return (await this.opener(keypair))("radar", this.deployment.empty_radar.address);
  }

  private async opener(keypair?: Keypair) {
    this.server ??= findServer(this.deployment.rpc);
    // Forget a failure, so that the next call tries again.
    this.server.catch(() => (this.server = undefined));
    const options = { rpcUrl: await this.server, networkPassphrase: this.deployment.passphrase };
    return (name: keyof Contracts, contractId: string, others: Contract[] = []) =>
      new Contract(this.wasm[name], { ...options, contractId }, keypair, others);
  }
}

/** The index of a pixel that the contract cannot see. */
const HIDDEN = 255;

/** One boolean per pixel, from the bits of a contract. */
export function bitsOf(bytes: Uint8Array, { width, height }: Parcel): boolean[] {
  return readBits(bytes, width * height);
}

async function receiptOf(kind: string, { day, product, key, certificate }: Image) {
  const read = (name: string) => bytes(`data/${kind}/${day}/${name}`);
  const [message, signature, der] = await Promise.all([
    read("receipt.txt"),
    read("receipt.sig"),
    bytes(`data/certificates/${certificate}`),
  ]);
  return { product, key, message, signature, certificate: der };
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
