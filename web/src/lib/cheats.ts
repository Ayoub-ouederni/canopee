/** Attempts to cheat, and what the contract answers. */
import { Keypair } from "@stellar/stellar-sdk";
import { fromHex } from "../../../sdk/evidence.js";
import { askFriendbot, retry } from "../../../sdk/network.js";
import type { World } from "./world";

type Evidence = Awaited<ReturnType<World["evidence"]>>;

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
    title: "Change one bit of the picture",
    how: "A single bit of the infrared file is flipped before it is sent.",
    recorded: "change one bit of the picture",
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
    how: "The picture is real and signed, but its pieces show a place 40 km away.",
    recorded: "show another place",
  },
  {
    id: "old",
    title: "Show an old picture",
    how: "A true picture of the standing forest, taken two years too early.",
    recorded: "show an old picture",
  },
  {
    id: "clouds",
    title: "Show a cloudy picture",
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
  const { agreement } = await world.contracts();
  const { method, args } = await prepare(world, id);
  await agreement.simulate(method, args);
}

/** Sends a cheat for real: the refusal becomes a public failed transaction. */
export async function send(world: World, id: string): Promise<Error & { hash?: string }> {
  const keypair = Keypair.random();
  await askFriendbot(keypair);
  const { agreement } = await world.contracts(keypair);
  const { method, args, similar } = await prepare(world, id, keypair.publicKey());
  return retry(async () => {
    const calls = await Promise.all(similar.map(([name, args]) => agreement.simulate(name, args)));
    return agreement.sendRefused(
      method,
      args,
      calls.map(({ call }) => call),
    );
  });
}

interface Attempt {
  method: string;
  args: object;
  /** Calls that work and that read the same storage: they tell which resources to plan. */
  similar: [string, object][];
}

/** A copy with one bit changed. The page keeps using the true data. */
function altered(data: Uint8Array, at: number): Uint8Array {
  const copy = data.slice();
  copy[at]! ^= 1;
  return copy;
}

async function prepare(world: World, id: string, sender?: string): Promise<Attempt> {
  const [forest, field] = [world.place("standing"), world.place("field")];
  if (id === "field") {
    const parcel = world.parcel(field);
    const references = world.names(field.references);
    const pictures = await Promise.all(
      field.references.map((day) => world.evidence(day, parcel, true)),
    );
    return {
      // The same check as when an agreement is created, without the need for an account.
      method: "forest",
      args: { parcel, references, first_day: field.period[0] },
      similar: [
        ["record", { parcel, evidence: pictures }],
        ["lost", { parcel }],
      ],
    };
  }

  const parcel = world.parcel(forest);
  const good = () => world.evidence("20260822", parcel);
  let evidence: Evidence;
  let similar: Evidence | undefined;
  switch (id) {
    case "pixel":
      evidence = await good();
      evidence.near.data = altered(evidence.near.data, 5_000);
      break;
    case "receipt":
      evidence = await good();
      evidence.origin.values![0]!.message = altered(evidence.origin.values![0]!.message, 500);
      break;
    case "elsewhere":
      evidence = await world.evidence("20260822", world.parcel(world.place("cut")));
      break;
    case "old":
      evidence = similar = await world.evidence("20240716", parcel);
      break;
    default:
      evidence = similar = await world.evidence("20261004", parcel);
  }
  const agreement = fromHex(world.deployment.undecided);
  const reporter = sender ?? world.deployment.agreement.address;
  return {
    method: "submit",
    args: { id: agreement, evidence, reporter },
    similar: [
      ["takes_effect", { id: agreement }],
      ["record", { parcel, evidence: [similar ?? (await good())] }],
    ],
  };
}
