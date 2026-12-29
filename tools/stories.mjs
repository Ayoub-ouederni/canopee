/**
 * Plays the stories of the demo on the test network with real money movements, and tries to cheat.
 * Adds the transactions to `deployments/testnet.json`.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { toHex } from "../sdk/evidence.js";
import { askFriendbot } from "../sdk/network.js";
import {
  demo,
  evidenceOf,
  images,
  network,
  openContracts,
  parcelOf,
  readJson,
  writeJson,
} from "./stellar.mjs";

const DOLLAR = 10_000_000n;
const deployment = readJson("deployments/testnet.json");
const options = await network();

const standing = play("standing", async (story) => {
  await story.submit("village", "20260822");
  await story.settle();
});
const lost = play("lost", async (story) => {
  await story.submit("neighbour", "20260822");
  // The village answers with the next picture, which does not show the forest either.
  await story.refused("village", "20260904", "AlreadyReported");
  await story.settle();
});
const cut = play("cut", async (story) => {
  await story.submit("village", "20250904");
  await story.submit("neighbour", "20260822");
  await story.settle();
});

const haze = play("haze", async (story) => {
  // On the last day of the period, a haze makes the forest look lost.
  await story.submit("neighbour", "20260716");
  await story.submit("village", "20260731");
  await story.settle();
});
/**
 * The same haze, but nobody answers in time: the land is marked as lost, and even the fund cannot
 * lock money for it again. Then anyone shows the next picture, and the mark goes away.
 */
const corrected = haze.then(() =>
  play("haze", async (story) => {
    await story.submit("neighbour", "20260716");
    await story.settle();
    await story.refusedAgain("NotAForest");
    await story.restore("village", "20260731");
    await story.createdAgain();
  }),
);

/** Attempts to cheat, really sent: each one is a failed transaction that anyone can open. */
const cheats = [];
const cheating = play("standing", async (story) => {
  const { parcel } = story;
  const { agreement, address } = story.village;
  const good = () => evidenceOf("20260822", parcel);
  const flip = (bytes, at) => (bytes[at] ^= 1);
  const simulated = async (method, args) => (await agreement.simulate(method, args)).call;
  const cheat = async (what, reason, evidence, similar = good()) => {
    const refusal = await agreement.sendRefused(
      "submit",
      { id: story.id, evidence, reporter: address },
      [
        await simulated("takes_effect", { id: story.id }),
        await simulated("record", { parcel, evidence: [similar] }),
      ],
    );
    if (refusal.reason !== reason) throw new Error(`${what}: ${refusal.message}, not ${reason}`);
    cheats.push({ what, refusal: refusal.reason, transaction: refusal.hash });
  };

  const pixel = good();
  flip(pixel.near.data, 5_000);
  await cheat("change one bit of the picture", "ImageModified", pixel);
  const receipt = good();
  flip(receipt.origin.values[0].message, 500);
  await cheat("change one letter of the receipt", "ReceiptModified", receipt);
  const south = parcelOf(demo.parcels.find((place) => place.id === "cut"));
  await cheat("show another place", "WrongImageTile", evidenceOf("20260822", south, true));
  // True pictures, but not good ones.
  const old = evidenceOf("20240716", parcel, true);
  await cheat("show an old picture", "OutsidePeriod", old, old);
  const cloudy = evidenceOf("20261004", parcel, true);
  await cheat("show clouds", "NoDecision", cloudy, cloudy);

  const field = demo.parcels.find((place) => place.id === "field");
  const farm = parcelOf(field);
  const terms = { ...story.terms, parcel: farm, references: picturesOf(field) };
  const evidence = field.references.map((day) => evidenceOf(day, farm, true));
  const refusal = await story.fund.agreement.sendRefused("create", { terms, nonce: 1n }, [
    (await story.fund.agreement.simulate("create", { terms: story.terms, nonce: 1n })).call,
    await simulated("record", { parcel: farm, evidence }),
    await simulated("lost", { parcel: farm }),
  ]);
  if (refusal.reason !== "NotAForest") throw refusal;
  cheats.push({
    what: "call a field a forest",
    refusal: refusal.reason,
    transaction: refusal.hash,
  });
});

/**
 * An agreement about one day only, and that day is cloudy. Nobody can decide it, so it stays open
 * for a year: the web page uses it to show refusals to visitors without an account.
 */
const open = play("standing", async () => {}, {
  first_day: 20261004,
  last_day: 20261004,
  search_time: 366n * 86_400n,
});

const stories = await Promise.all([standing, lost, cut, haze]);
const correction = await corrected;
await cheating;
const { agreement: undecided } = await open;
writeJson("deployments/testnet.json", { ...deployment, stories, correction, cheats, undecided });
for (const { what, refusal, transaction } of cheats) {
  console.log(`${what.padEnd(36)} ${refusal.padEnd(16)} ${transaction}`);
}
for (const { parcel, agreement, status, steps } of [...stories, correction]) {
  console.log(`\n${parcel}: agreement ${agreement}, ${status}`);
  for (const step of steps)
    console.log(`  ${step.what.padEnd(34)} ${step.transaction}  ${step.fee ?? ""}`);
}

function picturesOf(place) {
  return place.references.map((day) => {
    const { product, key } = images.find((image) => image.day === day);
    return { product, key: Buffer.from(key, "hex") };
  });
}

async function play(name, script, changes = {}) {
  const place = demo.parcels.find((parcel) => parcel.id === name);
  const parcel = parcelOf(place);
  const people = {};
  await Promise.all(
    ["fund", "village", "neighbour"].map(async (who) => {
      const keypair = Keypair.random();
      await askFriendbot(keypair);
      people[who] = {
        address: keypair.publicKey(),
        ...openContracts(deployment, options, keypair),
      };
    }),
  );
  const steps = [];
  const note = (what, { hash, fee }) =>
    steps.push({ what, transaction: hash, fee: fee && `${(fee / 1e7).toFixed(2)} XLM` });

  const { fund: payer, village } = people;
  note(
    "mint play money",
    await payer.test_dollar.send("mint", {
      to: payer.address,
      amount: 2_100n * DOLLAR,
    }),
  );
  const terms = {
    payer: payer.address,
    beneficiary: village.address,
    token: deployment.test_dollar.address,
    parcel,
    references: picturesOf(place),
    first_day: place.period[0],
    last_day: place.period[1],
    amount: 1_000n * DOLLAR,
    advance_bps: 2_000,
    bounty: 50n * DOLLAR,
    answer_time: 60n,
    search_time: 3_600n,
    ...changes,
  };
  const created = await payer.agreement.send("create", { terms, nonce: BigInt(Date.now()) });
  note("lock the money, pay the advance", created);
  const id = created.result;

  await script({
    id,
    parcel,
    terms,
    ...people,
    async submit(who, day) {
      const { agreement, address } = people[who];
      const evidence = evidenceOf(day, parcel);
      const sent = await agreement.send("submit", { id, evidence, reporter: address });
      const { is_standing, forest, expected } = sent.result;
      note(`${who} shows ${day}: ${forest}/${expected}`, sent);
      if (is_standing !== forest * 10 >= expected * 7) throw new Error("wrong verdict");
    },
    async refused(who, day, reason) {
      const { agreement, address } = people[who];
      try {
        await agreement.simulate("submit", {
          id,
          evidence: evidenceOf(day, parcel),
          reporter: address,
        });
      } catch (error) {
        if (error.reason === reason) return;
        throw error;
      }
      throw new Error(`${reason} was expected`);
    },
    /** Asks for the same agreement again, without sending it. */
    async refusedAgain(reason) {
      const refusal = await payer.agreement
        .simulate("create", { terms, nonce: 0n })
        .catch((error) => error);
      if (refusal.reason !== reason) throw new Error(`${reason} was expected`);
    },
    async createdAgain() {
      await payer.agreement.simulate("create", { terms, nonce: 0n });
    },
    async restore(who, day) {
      const evidence = evidenceOf(day, parcel);
      const sent = await people[who].agreement.send("restore", { parcel, evidence });
      note(`${who} corrects the loss with ${day}`, sent);
    },
    async settle() {
      const { agreement } = people.neighbour;
      const { result: end } = await agreement.simulate("takes_effect", { id });
      while (Date.now() / 1000 < Number(end) + 6)
        await new Promise((done) => setTimeout(done, 1000));
      note("settle", await agreement.send("settle", { id }));
    },
  });

  const balances = {};
  for (const [who, { address, test_dollar }] of Object.entries(people)) {
    const { result } = await test_dollar.simulate("balance", { id: address });
    balances[who] = Number(result / DOLLAR);
  }
  const { result: agreement } = await village.agreement.simulate("agreement", { id });
  const status = ["Waiting", "Standing", "Alert", "Paid", "Lost", "Refunded"][agreement.status];
  return { parcel: name, agreement: toHex(id), status, balances, steps };
}
