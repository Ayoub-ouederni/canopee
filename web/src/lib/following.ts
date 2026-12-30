/** Which agreement a screen is about, and what is known of it. */
import { useCallback, useEffect, useState } from "react";
import { follow, type Agreement, type Played } from "./game";
import type { Parcel, Step, View, World } from "./world";
import { explain, hectares } from "./words";

/** An agreement that this page can show. */
export interface Subject {
  id: string;
  /** Address of the contract, if it is a copy made by a visitor. */
  copy?: string;
  title: string;
  /** What happened, if this page knows the transactions. */
  steps?: Step[];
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
    ...world.watched.map(({ agreement, place }) => ({
      id: agreement,
      title: `Running now, ${place}`,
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

/** `449 hectares in Pará, Brazil` */
export function describe(agreement: Agreement): string {
  const { tile } = agreement.plots[0]!.parcel;
  const area = hectares(forestOf(agreement)).toLocaleString("en");
  return `${area} hectares in ${REGIONS[tile] ?? `satellite tile ${tile}`}`;
}

/** The last photo that the contract saw and that this page can show. */
export function mapOf({ plots, references }: Agreement, subject: Subject) {
  const { parcel } = plots[0]!;
  const sights = plots.flatMap(({ sights }) => sights.map(({ day }) => day));
  const days = [...sights.sort().reverse(), ...references.toReversed()];
  for (const day of days) {
    const view = subject.view(day, parcel);
    if (view) return { day, view };
  }
  return undefined;
}
