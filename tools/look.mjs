/**
 * Shows what the contract sees in any place on Earth: it fetches the signed receipt and the image
 * from public servers, prepares the evidence, and asks the contract on the test network.
 *
 *   npm run look -- --latitude -10.6235 --longitude -64.8383 --day 20260822 [--side 9]
 *   npm run look -- --tile 20LKP --column 1644 --row 1245 --day 20260822
 *
 * `--day` can be a month (`yyyymm`): the command then lists the photos of that month.
 *
 * With `--radar`, it compares three passes of the radar, the first one on this day or just after,
 * with those of the three years before. This works under clouds.
 *
 * With `--agreement <identifier>`, it looks at a parcel of an agreement, the first one or `--plot`,
 * or tells where the agreement is if there is no `--day`. Add `--send` to bring what it saw to that
 * agreement: if it proves a loss, the bounty goes to the account of this computer.
 *
 * With `--json`, the standard output is one JSON document: see `AGENTS.md`.
 */
import { fromHex } from "../sdk/evidence.js";
import { FOREST, judge, STANDING } from "../sdk/rule.js";
import { search } from "./copernicus.mjs";
import { look, openPicture, prepare } from "./pictures.mjs";
import { sketchChange } from "./radar.mjs";
import { findRadar, showPhoto, showRadar } from "./show.mjs";
import {
  agreementOf,
  answer,
  chosenParcel,
  describe,
  network,
  openAccount,
  openContracts,
  option,
  plotsOf,
  readJson,
  record,
  stop,
} from "./stellar.mjs";

const USAGE = "Usage: npm run look -- --latitude -10.6235 --longitude -64.8383 --day 20260822";

const deployment = readJson("deployments/testnet.json");
const options = await network();
const contracts = openContracts(deployment, options);
let account;
/** Contracts with an account that can pay, opened only if a transaction is needed. */
const sender = async () => {
  account ??= await openAccount();
  return openContracts(deployment, options, account);
};

const id = option("agreement") && fromHex(option("agreement"));
const day = option("day");
const send = process.argv.includes("--send");
if (id && !day) {
  answer(await describe(contracts, id));
  process.exit();
}
const agreement = id && { id, ...(await agreementOf(contracts, id)) };
const plot = Number(option("plot") ?? 0);
const parcel = agreement ? agreement.terms.land[plot] : await chosenParcel();
if (!day || !parcel) stop(USAGE);
const { width, height } = parcel;
/** Usual index of the pixels that count, for a parcel of an agreement. */
const usual = agreement && [...(await plotsOf(contracts, id, [parcel], plot))[0].plot.usual];
console.log(`Parcel of ${width} x ${height} pixels at column ${parcel.column}, row ${parcel.row}`);

const seen = process.argv.includes("--radar") ? await lookOnRadar() : await lookAtPhoto();
answer({ parcel, ...seen, agreement: id && (await describe(contracts, id)) });

/** What the contract reads in a photo of the parcel, pixel by pixel. */
async function lookAtPhoto() {
  const found = await search(parcel, { date: day });
  if (found.length === 0) {
    stop(`No photo of this place for ${day}. Try a month, such as ${day.slice(0, 6)}.`);
  }
  if (day.length < 8) {
    console.log("Day        Clouds over the whole photo");
    found.forEach(({ day, clouds }) => console.log(`${day}   ${Math.round(clouds)} %`));
    answer({ parcel, photos: found });
    process.exit();
  }
  const [{ product }] = found;
  if (found.length > 1) console.log(`${found.length} photos on that day. This is the latest.`);
  console.log(product);
  const picture = await openPicture(product, parcel);
  const evidence = await prepare(picture, contracts, sender);
  const { result, call } = await contracts.reader.simulate("read", { evidence, parcel });
  // The contract hides with 255 the pixels that clouds or their shadows cover.
  const pixels = [...result.index].map((index) => ({ clear: index < 255, index }));
  if (look(picture).some(({ clear, index }, i) => (clear ? index : 255) !== pixels[i].index)) {
    stop("The contract and this computer disagree. Please report it.");
  }

  const share = (test) => Math.round((100 * pixels.filter(test).length) / pixels.length);
  const views = usual
    ? pixels.map((pixel, i) => judge(usual[i], pixel))
    : pixels.map(({ clear, index }) => (!clear ? "hidden" : index >= FOREST ? "still" : "none"));
  const count = (kind) => [kind, views.filter((view) => view === kind).length];
  const signs = { hidden: "~~", still: "##", gone: "..", doubt: "??", none: usual ? "  " : ".." };
  console.log(`\n${share(({ clear }) => clear)} % clear\n`);
  const lines = Array.from({ length: height }, (_, row) =>
    views.slice(row * width, (row + 1) * width).map((view) => signs[view]),
  );
  for (const line of lines) console.log(`  ${line.join("")}`);
  console.log(
    usual
      ? "\n## still there   .. gone   ?? in doubt   ~~ cloud or shadow"
      : "\n## forest   .. no forest   ~~ cloud or shadow",
  );
  if (!usual) {
    const forest = share(({ clear, index }) => clear && index >= FOREST);
    const good = forest >= 90;
    console.log(`${forest} % forest: this photo ${good ? "can" : "cannot"} be a reference.`);
  }
  const { instructions } = call.simulationData.transactionData.resources;
  console.log(`Read by the contract with ${Math.round(instructions / 1e6)} million instructions.`);
  const transaction = id && send ? await showPhoto(await sender(), id, plot, picture) : undefined;
  if (transaction) {
    record(id, [{ kind: "photo", who: "neighbour", plot, day: picture.day, transaction }]);
  }
  return {
    product,
    day: picture.day,
    contract: contracts.reader.address,
    clear_percent: share(({ clear }) => clear),
    // Without an agreement, there is no past to compare with: only a dense forest, or not.
    ...(usual
      ? { pixels: Object.fromEntries(["still", "gone", "doubt", "hidden"].map(count)) }
      : { forest_percent: share(({ clear, index }) => clear && index >= FOREST) }),
    // North is up, two signs for each pixel of 60 m.
    map: lines.map((line) => line.join("")),
    transaction,
  };
}

/** How much the parcel changed on the radar. */
async function lookOnRadar() {
  const chosen = await findRadar(parcel, day, usual && agreement.terms.first_day);
  if (!chosen) stop("The radar did not pass often enough: it needs 3 passes and 3 older years.");
  const list = (images) => images.map(({ day }) => day).join(", ");
  console.log(`Passes      ${list(chosen.passes)}\nReferences  ${list(chosen.references)}`);
  const forest = usual ? usual.map(Boolean) : Array(width * height).fill(true);
  const change = await sketchChange(chosen, parcel, forest);
  if (change === undefined) stop("The radar does not show the whole parcel.");
  const stands = change <= STANDING;
  console.log(
    `\nChange      ${(change / 100).toFixed(2)} dB², and a forest that stands stays under ${STANDING / 100}\n` +
      (stands
        ? "The radar sees that this forest stands."
        : "Something changed. The radar cannot say what: only a photo can prove a loss."),
  );
  const transaction =
    id && send && stands ? await showRadar(await sender(), id, plot, parcel, chosen) : undefined;
  if (transaction) {
    record(id, [{ kind: "radar", plot, day: chosen.passes[0].day, transaction }]);
  }
  return {
    passes: chosen.passes.map(({ product }) => product),
    references: chosen.references.map(({ product }) => product),
    // In square decibels.
    change: change / 100,
    limit: STANDING / 100,
    stands,
    transaction,
  };
}
