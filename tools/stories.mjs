/**
 * Plays the stories of the demo on the test network with real money movements, and tries to cheat.
 * Adds the transactions to `deployments/testnet.json`.
 */
import crypto from "node:crypto";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { buildEvidence, buildRadarEvidence, pictureOf, toHex } from "../sdk/evidence.js";
import { askFriendbot } from "../sdk/network.js";
import { prover } from "./copernicus.mjs";
import { bring, bringRadar } from "./pictures.mjs";
import {
  demo,
  echoOf,
  network,
  openContracts,
  parcelOf,
  photoOf,
  placeOf,
  readJson,
  writeJson,
} from "./stellar.mjs";

const DOLLAR = 10_000_000n;
const deployment = readJson("deployments/testnet.json");
const options = await network();

const standing = play(["standing"], async (story) => {
  await story.shows("village", 0, "20260822", [81, 0, 0]);
  await story.settle([0]);
});
/** A part of the parcel was being cleared: the village is paid for the rest. */
const lost = play(["lost"], async (story) => {
  await story.shows("neighbour", 0, "20230722", [7, 61, 13]);
  await story.settle([0]);
});
const cut = play(["cut"], async (story) => {
  await story.shows("village", 0, "20250904");
  await story.shows("neighbour", 0, "20260716", [2, 70, 6]);
  await story.settle([0]);
});
const haze = play(["haze"], async (story) => {
  // On the last day of the period, a haze makes the forest look lost.
  await story.shows("neighbour", 0, "20260716");
  await story.shows("village", 0, "20260731", [81, 0, 0]);
  await story.settle([0]);
});
/**
 * One agreement for two parcels, and its last months are the rainy season: no photo shows them. The
 * radar sees through the clouds that one still stands, and refuses to say it for the other one.
 */
const rain = play(
  ["rain", "clearing"],
  async (story) => {
    await story.refused("village", 0, "20260117", "NothingToSee");
    await story.showsOnRadar("village", 0, [81, 0, 0]);
    await story.refusedOnRadar("village", 1, "ChangedOnRadar");
    await story.shows("neighbour", 1, "20250812");
    await story.settle([0, 1]);
  },
  { radar: true },
);
/**
 * The same haze, but nobody answers in time: the land is marked as lost, and even the fund cannot
 * lock money for it again. Then anyone shows the next picture, and the mark goes away.
 */
const corrected = haze.then(() =>
  play(["haze"], async (story) => {
    await story.shows("neighbour", 0, "20260716");
    await story.settle([0]);
    await story.refusedAgain("NotAForest");
    await story.restore("village", "20260731");
    await story.createdAgain();
  }),
);

/** Attempts to cheat, really sent: each one is a failed transaction that anyone can open. */
const cheats = [];
const cheating = play(["standing"], async (story) => {
  const [parcel] = story.terms.land;
  const { agreement, reader, address } = story.village;
  const flip = (bytes, at) => (bytes[at] ^= 1);
  const attempt = async (what, reason, contract, method, args, others) => {
    const refusal = await contract.sendRefused(method, args, others);
    if (refusal.reason !== reason) throw new Error(`${what}: ${refusal.message}, not ${reason}`);
    cheats.push({ what, refusal: refusal.reason, transaction: refusal.hash });
  };
  const simulated = async (contract, method, args) => (await contract.simulate(method, args)).call;

  const photo = photoOf("20260822", parcel);
  const good = () => buildEvidence(prover, photo, parcel);
  // Each transaction takes the next number of the account from a new simulation.
  const cheat = async (what, reason, evidence) => {
    const readable = await simulated(reader, "read", { evidence: good(), parcel });
    await attempt(what, reason, reader, "read", { evidence, parcel }, [readable]);
  };
  const pixel = good();
  flip(pixel.near.data, 5_000);
  await cheat("change one bit of the photo", "ImageModified", pixel);
  const receipt = good();
  receipt.origin.values[0].message = receipt.origin.values[0].message.slice();
  flip(receipt.origin.values[0].message, 500);
  await cheat("change one letter of the receipt", "ReceiptModified", receipt);
  const south = parcelOf(placeOf("cut"));
  const elsewhere = buildEvidence(prover, photoOf("20260822", south), south, true);
  await cheat("show another place", "WrongImageTile", elsewhere);

  const [pass] = demo.radar.passes;
  const [here, there] = demo.radar.parcels.map((id) => echoOf(pass, placeOf(id)));
  const line = (image) => {
    const evidence = buildRadarEvidence(image, "vh", image.bands.vh.parts[0]);
    return { evidence, parcel: here.parcel };
  };
  // The usual contract already read these images, and would not even look: this one knows nothing.
  const { radar } = openContracts(
    { ...deployment, radar: deployment.empty_radar },
    options,
    story.village.keypair,
  );
  const cheatOnRadar = async (what, reason, args) => {
    const readable = await simulated(radar, "read", line(here));
    await attempt(what, reason, radar, "read", args, [readable]);
  };
  const wave = line(here);
  const { image } = wave.evidence;
  wave.evidence.image = { ...image, data: image.data.slice() };
  flip(wave.evidence.image.data, 60_000);
  await cheatOnRadar("change one bit of the radar", "ImageModified", wave);
  const other = line(there);
  const { window, first_line, lines } = wave.evidence;
  Object.assign(other.evidence, { window, first_line, lines });
  await cheatOnRadar("show the radar of another place", "MissingPiece", other);

  // True pictures, but not good ones.
  const submit = async (what, reason, day) => {
    const old = photoOf(day, parcel);
    await bring(old, story.village, () => story.village);
    const call = (picture) => ({ id: story.id, plot: 0, picture, reporter: address });
    await bring(photo, story.village, () => story.village);
    const others = [
      await simulated(agreement, "submit", call(pictureOf(photo))),
      await simulated(reader, "seen", { land: [parcel], pictures: [pictureOf(old)] }),
    ];
    await attempt(what, reason, agreement, "submit", call(pictureOf(old)), others);
  };
  await submit("show an old photo", "OutsidePeriod", "20240716");
  await submit("show clouds", "NothingToSee", "20261004");

  const field = placeOf("field");
  const farm = parcelOf(field);
  const terms = { ...story.terms, land: [farm], references: await story.read(farm, field) };
  const { agreement: fund } = story.fund;
  const calling = { terms, nonce: 1n };
  // The contract first looks whether this agreement exists: its identifier is a hash of its terms.
  const values = xdr.ScVal.scvVec(fund.spec.funcArgsToScVals("create", calling));
  const id = crypto.createHash("sha256").update(values.toXDR()).digest();
  const others = [
    await simulated(fund, "create", { terms: story.terms, nonce: 1n }),
    await simulated(agreement, "agreement", { id }),
    await simulated(agreement, "lost", { parcel: farm }),
    await simulated(reader, "seen", { land: [farm], pictures: terms.references }),
  ];
  await attempt("call a field a forest", "NotAForest", fund, "create", calling, others);
});

/**
 * An agreement about one day only, and that day is cloudy. Nobody can decide it, so it stays open
 * for a year: the web page uses it to show refusals to visitors without an account.
 */
const open = play(["standing"], async () => {}, {
  first_day: 20261004,
  last_day: 20261004,
  answer_time: 366n * 86_400n,
});

const stories = await Promise.all([standing, lost, cut, haze, rain]);
const correction = await corrected;
await cheating;
const { agreement: undecided } = await open;
writeJson("deployments/testnet.json", { ...deployment, stories, correction, cheats, undecided });
for (const { what, refusal, transaction } of cheats) {
  console.log(`${what.padEnd(36)} ${refusal.padEnd(16)} ${transaction}`);
}
for (const { parcels, agreement, outcomes, balances, steps } of [...stories, correction]) {
  console.log(`\n${parcels}: agreement ${agreement}`, outcomes, balances);
  for (const step of steps)
    console.log(`  ${step.what.padEnd(40)} ${step.transaction}  ${step.fee ?? ""}`);
}

/** Plays an agreement about some places that share their pictures and their period. */
async function play(names, script, changes = {}) {
  const places = names.map(placeOf);
  const land = places.map(parcelOf);
  const [{ references, period }] = places;
  const people = {};
  await Promise.all(
    ["fund", "village", "neighbour"].map(async (who) => {
      const keypair = Keypair.random();
      await askFriendbot(keypair);
      const contracts = openContracts(deployment, options, keypair);
      people[who] = { keypair, address: keypair.publicKey(), ...contracts };
    }),
  );
  const steps = [];
  /** @param step `{ kind, who, plot, day }`: what the web page needs to tell the story */
  const note = (what, { hash, fee }, step) =>
    steps.push({ ...step, what, transaction: hash, fee: fee && `${(fee / 1e7).toFixed(2)} XLM` });
  /** Has the contract read the pictures that a place needs, if it did not already. */
  const read = async (parcel, { references }) => {
    const photos = references.map((day) => photoOf(day, parcel));
    for (const photo of photos) await bring(photo, people.fund, () => people.fund);
    return photos.map(pictureOf);
  };

  const { fund: payer, village } = people;
  const amount = 2_100n * DOLLAR;
  const minted = await payer.test_dollar.send("mint", { to: payer.address, amount });
  note("mint play money", minted, { kind: "mint" });
  for (const parcel of land) await read(parcel, { references });
  const terms = {
    payer: payer.address,
    beneficiary: village.address,
    token: deployment.test_dollar.address,
    land,
    references: references.map((day) => pictureOf(photoOf(day, land[0]))),
    first_day: period[0],
    last_day: period[1],
    // These forests keep their leaves all year long.
    evergreen: true,
    amount: 1_000n * DOLLAR,
    advance_bps: 2_000,
    bounty: 50n * DOLLAR,
    answer_time: 60n,
    radar: false,
    despite_losses: false,
    ...changes,
  };
  const created = await payer.agreement.send("create", { terms, nonce: BigInt(Date.now()) });
  note("lock the money, pay the advance", created, { kind: "create" });
  const id = created.result;

  const photo = async (who, plot, day) => {
    const picture = photoOf(day, land[plot]);
    await bring(picture, people[who], () => people[who]);
    return { id, plot, picture: pictureOf(picture), reporter: people[who].address };
  };
  const radar = async (who, plot) => {
    const bringAll = async (products) => {
      const images = products.map((product) => echoOf(product, places[plot]));
      for (const image of images) await bringRadar(image, people[who], () => people[who]);
      return images.map(pictureOf);
    };
    const passes = await bringAll(demo.radar.passes);
    return { id, plot, passes, references: await bringAll(demo.radar.references) };
  };
  const refused = async (call, reason) => {
    const refusal = await call.then(
      () => undefined,
      (error) => error,
    );
    if (refusal?.reason !== reason) throw refusal ?? new Error(`${reason} was expected`);
  };
  const check = ({ result }, expected) => {
    const outcome = [result.kept, result.lost, result.unseen];
    if (expected && String(outcome) !== String(expected)) throw new Error(`Got ${outcome}`);
    return `${outcome[0]} kept, ${outcome[1]} lost, ${outcome[2]} not seen`;
  };

  await script({
    id,
    terms,
    read,
    ...people,
    async shows(who, plot, day, expected) {
      const sent = await people[who].agreement.send("submit", await photo(who, plot, day));
      const step = { kind: "photo", who, plot, day };
      note(`${who} shows ${day}: ${check(sent, expected)}`, sent, step);
    },
    async refused(who, plot, day, reason) {
      const call = await photo(who, plot, day);
      await refused(people[who].agreement.simulate("submit", call), reason);
    },
    async showsOnRadar(who, plot, expected) {
      const sent = await people[who].agreement.send("submit_radar", await radar(who, plot));
      const step = { kind: "radar", who, plot };
      note(`${who} shows the radar: ${check(sent, expected)}`, sent, step);
    },
    async refusedOnRadar(who, plot, reason) {
      const call = await radar(who, plot);
      await refused(people[who].agreement.simulate("submit_radar", call), reason);
    },
    /** Asks for the same agreement again, without sending it. */
    async refusedAgain(reason) {
      await refused(payer.agreement.simulate("create", { terms, nonce: 0n }), reason);
    },
    async createdAgain() {
      await payer.agreement.simulate("create", { terms, nonce: 0n });
    },
    async restore(who, day) {
      const { picture } = await photo(who, 0, day);
      const args = { parcel: land[0], references: terms.references, picture };
      const sent = await people[who].agreement.send("restore", args);
      note(`${who} corrects the loss with ${day}`, sent, { kind: "restore", who, day });
    },
    async settle(plots) {
      const { agreement } = people.neighbour;
      const ends = plots.map(async (plot) => {
        const { result } = await agreement.simulate("report", { id, plot });
        return Number(result.settles_at);
      });
      const end = Math.max(...(await Promise.all(ends)));
      while (Date.now() / 1000 < end + 6) await new Promise((done) => setTimeout(done, 1000));
      note("settle", await agreement.send("settle", { id, plots }), { kind: "settle" });
    },
  });

  const balances = {};
  for (const [who, { address, test_dollar }] of Object.entries(people)) {
    const { result } = await test_dollar.simulate("balance", { id: address });
    balances[who] = Number(result) / Number(DOLLAR);
  }
  const reports = land.map((_, plot) => village.agreement.simulate("report", { id, plot }));
  const outcomes = (await Promise.all(reports)).map(({ result }) => result.outcome);
  return { parcels: names, agreement: toHex(id), outcomes, balances, steps };
}
