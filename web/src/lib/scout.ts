/** Looks for new photos of the land of an agreement, from a phone or any browser. */
import { daysAfter, NoReceipt, search } from "../../../sdk/copernicus.js";
import { ANSWER_DAYS, judge, PROOF_DAYS } from "../../../sdk/rule.js";
import { IMAGE } from "../../../sdk/place.js";
import { download, isClear, paint, type Candidate } from "./anywhere";
import { submit, type Agreement, type Plot } from "./game";
import { json, type OpenPicture, type Rectangle, type View, type World } from "./world";
import { today } from "./words";

/** Above this share of clouds over the whole photo, in percent, the land is rarely visible. */
const CLOUDS = 80;
/** Days to look back, and photos to try. Each clear one weighs about 10 MB. */
const SPAN = 45;
const TRIES = 6;
/** Pixels to show around the land. */
const MARGIN = 8;

/** Below this share of the forest, a loss on a single photo is more often haze than a cut. */
export const SMALL = 0.02;

/** A photo that shows the land: how many pixels of the forest stand, are gone, or are not visible. */
export interface Shot {
  day: string;
  still: number;
  gone: number;
  total: number;
  /** Whether the contract would learn something from it. */
  isUseful: boolean;
  picture: OpenPicture;
  /** The land on this photo, and what surrounds it. */
  view: View;
}

export type News =
  | { kind: "searching" }
  | { kind: "opening" | "cloudy"; day: string }
  | { kind: "nothing"; since: string }
  | { kind: "shot"; shot: Shot };

/** The photo that shows a loss that someone can still answer, if there is one. */
export function alarmOf({ plots }: Agreement): string | undefined {
  const alarms = plots
    .filter(({ settled, outcome }) => !settled && outcome.lost > 0)
    .flatMap(({ sights, lost }) => sights.filter(({ gone }) => gone.some((is, i) => is && lost[i])))
    .map(({ day }) => day);
  return alarms.sort().at(-1);
}

/** First and last day of the photos that can prove that the forest was kept. */
export function proofDays({ period }: Agreement): [string, string] {
  const last = String(period[1]);
  return [daysAfter(last, 1 - PROOF_DAYS), daysAfter(last, ANSWER_DAYS)];
}

/** Goes through the latest photos of the land, until one shows it. */
export async function* scout(world: World, agreement: Agreement): AsyncGenerator<News> {
  yield { kind: "searching" };
  const { plots } = agreement;
  const alarm = alarmOf(agreement);
  const [firstProof, end] = proofDays(agreement);
  const to = [today(), alarm ? daysAfter(alarm, ANSWER_DAYS) : end].sort()[0]!;
  const from = alarm ? daysAfter(alarm, 1) : daysAfter(to, -SPAN);
  const land = { ...frameOf(plots), tile: plots[0]!.parcel.tile };
  const area = widen(land);
  const found: Candidate[] =
    from > to ? [] : await search(land, json, { date: `${from}-${to}`, clouds: CLOUDS });
  for (const candidate of found.slice(0, TRIES)) {
    const { day, product } = candidate;
    yield { kind: "opening", day };
    if (!(await isClear(world, candidate, land, 0.2))) {
      yield { kind: "cloudy", day };
      continue;
    }
    const opened = await download(world, product, area).catch((error) => {
      if (!(error instanceof NoReceipt)) throw error;
    });
    if (!opened) continue;
    const { picture } = opened;
    const views = plots.flatMap(({ usual, parcel, lost }) =>
      world.look(picture, parcel).pixels.map((pixel, i) => ({
        view: judge(usual[i]!, pixel),
        isLost: lost[i]!,
      })),
    );
    const count = (kind: string) => views.filter(({ view }) => view === kind).length;
    const answers = views.some(({ view, isLost }) => view === "still" && isLost);
    const [still, gone] = [count("still"), count("gone")];
    if (still + gone === 0) {
      yield { kind: "cloudy", day };
      continue;
    }
    const total = views.filter(({ view }) => view !== "none").length;
    const isUseful = alarm ? answers : day >= firstProof && still > 0;
    const view = { image: paint(world, picture, area), area, isInfrared: true };
    yield { kind: "shot", shot: { day, still, gone, total, isUseful, picture, view } };
    return;
  }
  yield { kind: "nothing", since: from };
}

const views = new Map<string, Promise<View | undefined>>();

/** The land of an agreement on the photo of a day. It weighs about 10 MB, so it is only opened once. */
export function openView(world: World, { id, plots }: Agreement, day: string) {
  const key = `${id} ${day}`;
  const known = views.get(key);
  if (known) return known;
  const open = async (): Promise<View | undefined> => {
    const land = { ...frameOf(plots), tile: plots[0]!.parcel.tile };
    const area = widen(land);
    for (const { product } of await search(land, json, { date: `${day}-${day}` })) {
      const opened = await download(world, product, area).catch((error) => {
        if (!(error instanceof NoReceipt)) throw error;
      });
      if (opened) return { image: paint(world, opened.picture, area), area, isInfrared: true };
    }
    return undefined;
  };
  const view = open();
  views.set(key, view);
  view.catch(() => views.delete(key));
  return view;
}

/** Shows a photo to the contract, for every parcel that is still open. */
export async function send(world: World, agreement: Agreement, { picture }: Shot) {
  const open = agreement.plots.filter(({ settled }) => !settled);
  const sent = await Promise.allSettled(
    open.map((plot) => submit(world, agreement, plot, picture)),
  );
  const good = sent.find((one) => one.status === "fulfilled");
  if (good) return good.value.hash;
  throw (sent[0] as PromiseRejectedResult).reason;
}

/** The smallest rectangle that holds all the parcels. */
function frameOf(plots: Plot[]): Rectangle {
  const parcels = plots.map(({ parcel }) => parcel);
  const column = Math.min(...parcels.map((parcel) => parcel.column));
  const row = Math.min(...parcels.map((parcel) => parcel.row));
  const right = Math.max(...parcels.map((parcel) => parcel.column + parcel.width));
  const bottom = Math.max(...parcels.map((parcel) => parcel.row + parcel.height));
  return { column, row, width: right - column, height: bottom - row };
}

/** A larger square around some land, so that its map also shows the neighbours. */
function widen({ column, row, width, height }: Rectangle): Rectangle {
  const side = Math.max(width, height) + 2 * MARGIN;
  const start = (at: number, size: number) =>
    Math.max(0, Math.min(Math.floor(at + (size - side) / 2), IMAGE - side));
  return { column: start(column, width), row: start(row, height), width: side, height: side };
}
