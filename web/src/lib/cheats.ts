/** Attempts to cheat, and what the contracts answer. */
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { buildEvidence, buildRadarEvidence, fromHex } from "../../../sdk/evidence.js";
import { askFriendbot, retry, type Contract } from "../../../sdk/network.js";
import type { World } from "./world";

export interface Cheat {
  id: string;
  title: string;
  /** What the cheater does. */
  how: string;
  /** Name of the same attempt in `deployments/testnet.json`. */
  recorded: string;
}

export const CHEATS: Cheat[] = [
  {
    id: "pixel",
    title: "Change one bit of the photo",
    how: "A single bit of the infrared file is flipped before it is sent.",
    recorded: "change one bit of the photo",
  },
  {
    id: "receipt",
    title: "Change one letter of the receipt",
    how: "The text that Copernicus signed is altered in one place.",
    recorded: "change one letter of the receipt",
  },
  {
    id: "elsewhere",
    title: "Show another forest",
    how: "The photo is real and signed, but its pieces show a place 40 km away.",
    recorded: "show another place",
  },
  {
    id: "wave",
    title: "Change one bit of the radar",
    how: "Radar images look like noise. One bit of 230,000 is flipped: who would notice?",
    recorded: "change one bit of the radar",
  },
  {
    id: "echo",
    title: "Show the radar of another place",
    how: "The land was cleared, so the cheater shows the same radar image of the forest next to it.",
    recorded: "show the radar of another place",
  },
  {
    id: "old",
    title: "Show an old photo",
    how: "A true photo of the standing forest, taken two years too early.",
    recorded: "show an old photo",
  },
  {
    id: "clouds",
    title: "Show a cloudy photo",
    how: "Clouds cover the parcel, and the cheater hopes that the contract will guess.",
    recorded: "show clouds",
  },
  {
    id: "field",
    title: "Call a field a forest",
    how: "On one day, this crop looks exactly like a forest. The cheater asks to be paid for it.",
    recorded: "call a field a forest",
  },
];

/** Tries a cheat without sending it. The promise is rejected with the refusal of the contract. */
export async function attempt(world: World, id: string): Promise<void> {
  const { contract, method, args } = await prepare(world, id);
  await contract.simulate(method, args);
}

/** Sends a cheat for real: the refusal becomes a public failed transaction. */
export async function send(world: World, id: string): Promise<Error & { hash?: string }> {
  const keypair = Keypair.random();
  await askFriendbot(keypair);
  const { contract, method, args, similar } = await prepare(world, id, keypair);
  return retry(async () => {
    const calls = await Promise.all(
      similar.map(([contract, name, args]) => contract.simulate(name, args)),
    );
    return contract.sendRefused(
      method,
      args,
      calls.map(({ call }) => call),
    );
  });
}

interface Attempt {
  contract: Contract;
  method: string;
  args: object;
  /** Calls that work and that read the same storage: they tell which resources to plan. */
  similar: [Contract, string, object][];
}

/** A copy with one bit changed. The page keeps using the true data. */
function altered(data: Uint8Array, at: number): Uint8Array {
  const copy = data.slice();
  copy[at]! ^= 1;
  return copy;
}

async function prepare(world: World, id: string, keypair?: Keypair): Promise<Attempt> {
  const { reader, dollar, agreement } = await world.contracts(keypair);
  const parcel = world.parcel(world.place("standing"));
  const photo = async (land = parcel) =>
    buildEvidence(world.prover, await world.open("20260822"), land);

  switch (id) {
    case "pixel":
    case "receipt":
    case "elsewhere": {
      const good = await photo();
      let evidence = good;
      if (id === "pixel") {
        const near = { ...good.near, data: altered(good.near.data, 5_000) };
        evidence = { ...good, near };
      } else if (id === "receipt") {
        const [receipt] = good.origin.values!;
        const message = altered(receipt!.message, 500);
        evidence = { ...good, origin: { tag: "Signed", values: [{ ...receipt!, message }] } };
      } else {
        evidence = await photo(world.parcel(world.place("cut")));
      }
      const args = { evidence, parcel };
      const similar = [reader, "read", { evidence: good, parcel }] as const;
      return { contract: reader, method: "read", args, similar: [[...similar]] };
    }

    case "wave":
    case "echo": {
      // The usual contract already read these images, and would not even look.
      const radar = await world.emptyRadar(keypair);
      const [pass] = world.radar.passes;
      const line = async (place: string) => {
        const image = await world.echo(pass!, place);
        return buildRadarEvidence(image, "vh", image.bands["vh"]!.parts[0]);
      };
      const cleared = id === "echo";
      const land = world.parcel(world.place(cleared ? "clearing" : "rain"));
      const good = await line(cleared ? "clearing" : "rain");
      const { image } = good;
      const other = cleared ? await line("rain") : undefined;
      const { window, first_line, lines } = good;
      const evidence = other
        ? { ...other, window, first_line, lines }
        : { ...good, image: { ...image, data: altered(image.data, 60_000) } };
      const args = { evidence, parcel: land };
      const similar: Attempt["similar"] = [[radar, "read", { evidence: good, parcel: land }]];
      return { contract: radar, method: "read", args, similar };
    }

    case "field": {
      const field = world.place("field");
      const farm = world.parcel(field);
      const references = world.names(field.references);
      const known = await agreement.simulate("agreement", {
        id: fromHex(world.deployment.undecided),
      });
      const terms = { ...known.result.terms };
      if (keypair) {
        terms.payer = keypair.publicKey();
        await dollar.send("mint", { to: terms.payer, amount: terms.amount + terms.bounty });
      }
      const args = { terms: { ...terms, land: [farm], references }, nonce: 1n };
      // The contract first looks whether this agreement exists: its identifier is a hash of its terms.
      const values = xdr.ScVal.scvVec(agreement.spec.funcArgsToScVals("create", args));
      const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(values.toXDR()));
      return {
        contract: agreement,
        method: "create",
        args,
        similar: [
          // The same agreement on a real forest.
          [agreement, "create", { terms, nonce: 1n }],
          [agreement, "agreement", { id: new Uint8Array(digest) }],
          [agreement, "lost", { parcel: farm }],
          [reader, "seen", { land: [farm], pictures: references }],
        ],
      };
    }

    default: {
      const undecided = fromHex(world.deployment.undecided);
      const [picture] = world.names([id === "old" ? "20240716" : "20261004"]);
      const reporter = keypair?.publicKey() ?? agreement.address;
      return {
        contract: agreement,
        method: "submit",
        args: { id: undecided, plot: 0, picture, reporter },
        similar: [
          [agreement, "report", { id: undecided, plot: 0 }],
          [reader, "seen", { land: [parcel], pictures: [picture] }],
        ],
      };
    }
  }
}
