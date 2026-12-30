/** Which agreement a screen is about, and what is known of it. */
import { useCallback, useEffect, useState } from "react";
import { follow, type Agreement, type Played } from "./game";
import { openView } from "./scout";
import type { Parcel, Step, View, World } from "./world";
import { explain, hectares } from "./words";

/** An agreement that this page can show. */
export interface Subject {
  id: string;
  /** Address of the contract, if it is a copy made by a visitor. */
  copy?: string;
  title: string;
  /** Everything that happened, if this page knows it all. */
  steps?: Step[];
  /** What the robot did. Other people may have done more. */
  sent?: Step[];
  view(day: string, parcel: Parcel): View | undefined;
}

const TITLES: Record<string, string> = {
  standing: "Forest that stands",
  lost: "Forest that is gone",
  cut: "Good photo, then the next one",
  haze: "Haze, then a clear day",
  "rain clearing": "Clouds, then the radar",
};

/** Agreements that run now, then finished ones, then the one that the visitor played. */
export function subjectsOf(world: World, own?: Played): Subject[] {
  const view = (day: string, parcel: Parcel) => world.view(day, parcel);
  return [
    ...world.watched.map(({ agreement, place, steps }) => ({
      id: agreement,
      title: `Running now, ${place}`,
      sent: steps,
      view,
    })),
    ...world.deployment.stories.map(({ agreement, parcels, steps }) => ({
      id: agreement,
      title: TITLES[parcels.join(" ")] ?? parcels.join(" "),
      steps: steps.filter(({ kind }) => kind !== "mint"),
      view,
    })),
    ...(own
      ? [
          {
            id: own.id,
            copy: own.contract,
            title: "The one you played",
            steps: own.steps,
            view: own.ground.view,
          },
        ]
      : []),
  ];
}

/** Reads an agreement, again when someone asks for it, and often while its money is about to move. */
export function useAgreement(world: World, { id, copy }: Pick<Subject, "id" | "copy">) {
  const [agreement, setAgreement] = useState<Agreement>();
  const [problem, setProblem] = useState<string>();
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((round) => round + 1), []);

  useEffect(() => setAgreement(undefined), [world, id, copy]);
  useEffect(() => {
    let current = true;
    setProblem(undefined);
    follow(world, id, copy).then(
      (agreement) => current && setAgreement(agreement),
      (error) => current && setProblem(explain(error).text),
    );
    return () => void (current = false);
  }, [world, id, copy, round]);

  const isClose =
    agreement?.status !== "over" &&
    !!agreement?.plots.some(({ settlesAt }) => settlesAt - Date.now() / 1_000 < 3_600);
  useEffect(() => {
    if (!isClose) return;
    const timer = setInterval(refresh, 10_000);
    return () => clearInterval(timer);
  }, [isClose, refresh]);

  // During the first render about another agreement, the old one is still there.
  return { agreement: agreement?.id === id ? agreement : undefined, problem, refresh };
}

const REGIONS: Record<string, string> = {
  "20LKP": "Rondônia, Brazil",
  "22MDB": "Pará, Brazil",
};

/** Pixels that count, in all the parcels. */
export function forestOf({ outcome }: Agreement): number {
  return outcome.kept + outcome.lost + outcome.unseen;
}

/** What is known of the parcels whose money is still locked, and when the last of it can move. */
export function pendingOf({ plots }: Agreement) {
  const open = plots.filter(({ settled }) => !settled);
  const sum = (what: "kept" | "lost" | "unseen") =>
    open.reduce((sum, { outcome }) => sum + outcome[what], 0);
  const settlesAt = Math.max(...open.map((plot) => plot.settlesAt));
  return {
    kept: sum("kept"),
    lost: sum("lost"),
    unseen: sum("unseen"),
    settlesAt,
    /** The contract refuses any new image, and anyone can ask it to send the money. */
    isDue: open.length > 0 && settlesAt * 1_000 < Date.now(),
  };
}

/** `449 hectares in Pará, Brazil` */
export function describe(agreement: Agreement): string {
  const { tile } = agreement.plots[0]!.parcel;
  const area = hectares(forestOf(agreement)).toLocaleString("en");
  return `${area} hectares in ${REGIONS[tile] ?? `satellite tile ${tile}`}`;
}

/** Something that happened. The network alone does not tell the transactions. */
export type Told = Omit<Step, "transaction"> & { transaction?: string };

/** What happened to an agreement, the oldest first. */
export function stepsOf({ plots, status }: Agreement, { steps, sent = [] }: Subject): Told[] {
  if (steps) return steps;
  const photos = plots.flatMap(({ index: plot, sights }) =>
    sights.map(({ day, by, gone }) => {
      // An unknown account that shows no loss may be anyone, the village too.
      const who = by === "neighbour" && !gone.includes(true) ? undefined : by;
      return { kind: "photo" as const, plot, day, who };
    }),
  );
  const radar = plots.flatMap(({ index: plot, stood }) =>
    stood.map((day) => ({ kind: "radar" as const, plot, day })),
  );
  const shown = [...photos, ...radar].sort((a, b) => a.day.localeCompare(b.day));
  const transactionOf = ({ kind, plot, day }: Told) =>
    sent.find((step) => step.kind === kind && step.plot === plot && step.day === day)?.transaction;
  const settled = sent.filter(({ kind }) => kind === "settle");
  return [
    ...[{ kind: "create" as const }, ...shown].map((step) => ({
      ...step,
      transaction: transactionOf(step),
    })),
    ...(settled.length === 0 && status === "over" ? [{ kind: "settle" as const }] : settled),
  ];
}

/** The latest photo that the contract read, and what it shows. */
export interface Latest {
  day: string;
  view?: View;
  /** Pixels of the parcels that someone showed that day. Without them, a photo from before. */
  still?: number;
  gone?: number;
}

/** @param isDrawn whether to go back to the latest photo that this page can draw at once */
export function latestOf(
  { plots, references }: Agreement,
  subject: Subject,
  isDrawn = false,
): Latest | undefined {
  const { parcel } = plots[0]!;
  const sights = plots.flatMap(({ sights }) => sights);
  const days = [
    ...sights
      .map(({ day }) => day)
      .sort()
      .reverse(),
    ...references.toReversed(),
  ];
  for (const day of days) {
    const view = subject.view(day, parcel);
    if (!view && isDrawn) continue;
    const shown = sights.filter((sight) => sight.day === day);
    if (shown.length === 0) return { day, view };
    const count = (what: "still" | "gone") =>
      shown.reduce((sum, sight) => sum + sight[what].filter(Boolean).length, 0);
    return { day, view, still: count("still"), gone: count("gone") };
  }
  return undefined;
}

/** The latest photo. If this page has no picture of it, it opens the one of the public archive. */
export function useLatest(world: World, subject: Subject, agreement: Agreement) {
  const latest = latestOf(agreement, subject)!;
  const { day } = latest;
  const isMissing = !latest.view;
  const [opened, setOpened] = useState<{ day: string; view?: View }>();
  useEffect(() => {
    if (!isMissing) return;
    let current = true;
    const tell = (view?: View) => current && setOpened({ day, view });
    openView(world, agreement, day).then(tell, () => tell());
    return () => void (current = false);
    // The agreement is read again and again, but its land never changes.
  }, [world, agreement.id, day, isMissing]);
  const found = opened?.day === day ? opened : undefined;
  return { ...latest, view: latest.view ?? found?.view, isOpening: isMissing && !found };
}
