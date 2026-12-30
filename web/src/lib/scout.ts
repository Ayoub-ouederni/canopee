/** Looks for new photos of the land of an agreement, from a phone or any browser. */
import {
  alarmOf as findAlarm,
  answersLoss,
  proofDays as findProofDays,
} from "../../../sdk/alarm.js";
import { daysAfter, NoReceipt, search } from "../../../sdk/copernicus.js";
import { ANSWER_DAYS, judge } from "../../../sdk/rule.js";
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
  /** What the contract would learn from it: trees that seemed gone, or a part that it did not see. */
  use?: "answer" | "proof";
  picture: OpenPicture;
  /** The land on this photo, and what surrounds it. */
  view: View;
}

export type News =
  | { kind: "searching" }
  | { kind: "opening" | "cloudy"; day: string }
  | { kind: "nothing"; since: string }
  | { kind: "shot"; shot: Shot };

/** What accuses the parcels whose money is still locked, and which photos can answer. */
export function alarmOf({ plots }: Agreement) {
  return findAlarm(plots.filter(({ settled }) => !settled));
}

/** First and last day of the photos that can prove that the forest was kept. */
export function proofDays({ period }: Agreement): [string, string] {
  return findProofDays(String(period[0]), String(period[1])) as [string, string];
}

/**
 * Goes through the latest photos of the land, until one shows it. After a loss, the photos that could
 * answer it come first, then those that could prove the rest of the forest.
 */
export async function* scout(world: World, agreement: Agreement): AsyncGenerator<News> {
  yield { kind: "searching" };
  const { plots } = agreement;
  const open = plots.filter(({ settled }) => !settled);
  const alarm = alarmOf(agreement);
  const [firstProof, end] = proofDays(agreement);
  const latest = [today(), end].sort()[0]!;
  const recent: [string, string] = [daysAfter(latest, -SPAN), latest];
  const spans: [string, string][] = [];
  if (alarm) {
    const { days } = alarm;
    const last = daysAfter(days.at(-1)!, ANSWER_DAYS);
    spans.push(alarm.answer ?? [daysAfter(days[0]!, 1), last]);
    const isLeft = open.some(({ outcome }) => outcome.unseen > 0);
    if (isLeft && today() >= firstProof) {
      spans.push([recent[0] > firstProof ? recent[0] : firstProof, latest]);
    }
  } else spans.push(recent);
  const land = { ...frameOf(plots), tile: plots[0]!.parcel.tile };
  const area = widen(land);
  const tried = new Set<string>();
  let best: Shot | undefined;

  for (const [from, last] of spans) {
    const to = [today(), last].sort()[0]!;
    const found: Candidate[] =
      from > to ? [] : await search(land, json, { date: `${from}-${to}`, clouds: CLOUDS });
    for (const candidate of found.filter(({ product }) => !tried.has(product)).slice(0, TRIES)) {
      const { day, product } = candidate;
      tried.add(product);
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
      const seen = plots.map((plot) => {
        const { pixels } = world.look(picture, plot.parcel);
        return { plot, views: pixels.map((pixel, i) => judge(plot.usual[i]!, pixel)) };
      });
      const views = seen.flatMap(({ views }) => views);
      const count = (kind: string) => views.filter((view) => view === kind).length;
      const [still, gone] = [count("still"), count("gone")];
      if (still + gone === 0) {
        yield { kind: "cloudy", day };
        continue;
      }
      const isProof = day >= firstProof && day <= end;
      const shows = seen.filter(({ plot }) => !plot.settled);
      const use = shows.some(({ plot, views }) =>
        answersLoss(
          plot,
          day,
          views.map((view) => view === "still"),
        ),
      )
        ? "answer"
        : isProof &&
            shows.some(({ plot: { kept, lost, forest }, views }) =>
              views.some((view, i) => view === "still" && forest[i] && !kept[i] && !lost[i]),
            )
          ? "proof"
          : undefined;
      const total = views.filter((view) => view !== "none").length;
      const view = { image: paint(world, picture, area), area, isInfrared: true };
      const shot: Shot = { day, still, gone, total, use, picture, view };
      if (use) return yield { kind: "shot", shot };
      best ??= shot;
      break;
    }
  }
  if (best) yield { kind: "shot", shot: best };
  else yield { kind: "nothing", since: spans.at(-1)![0] };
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
