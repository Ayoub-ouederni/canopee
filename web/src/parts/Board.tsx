import { useEffect, useRef, useState } from "react";
import { daysAfter } from "../../../sdk/copernicus.js";
import { ANSWER_DAYS } from "../../../sdk/rule.js";
import {
  Game,
  LOCKED,
  type Agreement,
  type Entry,
  type Played,
  type Shares,
  type Status,
} from "../lib/game";
import type { Ground, Person, Step, World } from "../lib/world";
import { date, dayOf, dollars, explain } from "../lib/words";
import { Journal } from "./Journal";
import { withReward } from "../lib/facts";
import { Money } from "./Money";
import { PlotGrid } from "./Plots";
import { Thumb } from "./Thumb";

/** What to try next, for each state of the agreement. */
export type Tips = Partial<Record<Status, string>>;

interface Props {
  world: World;
  ground: Ground;
  tips?: Tips;
  onFollow(played: Played, screen: "fund" | "village"): void;
}

/** One agreement about a piece of land, from the locked money to the last payment. */
export function Board({ world, ground: offered, tips, onFollow }: Props) {
  const [game, setGame] = useState<Game>();
  const [agreement, setAgreement] = useState<Agreement>();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const money = useRef<HTMLDListElement>(null);
  // The land of an agreement never changes, even if the visitor moves the square.
  const ground = game?.ground ?? offered;
  const { land, names, period, references } = ground;

  /** Runs a job and writes it in the journal. */
  const log = async <T,>(what: string, job: () => Promise<T>): Promise<T> => {
    const write = (entry: Entry) =>
      setEntries((entries) => [...entries.filter((other) => other.what !== what), entry]);
    write({ what, state: "running" });
    try {
      const result = await job();
      const transaction = (result as { hash?: string } | undefined)?.hash;
      write({ what, state: "done", transaction });
      if (what === LOCKED) setSteps([{ kind: "create", transaction: transaction! }]);
      return result;
    } catch (error) {
      write({ what, state: "refused", refusal: explain(error) });
      throw error;
    }
  };

  /** One action at a time. Errors are already in the journal. */
  const act = async (job: () => Promise<Game>) => {
    setBusy(true);
    try {
      const playing = await job();
      setAgreement(await playing.follow());
    } catch (error) {
      console.info(error);
    }
    setBusy(false);
  };

  const start = () => {
    setEntries([]);
    return act(async () => {
      const game = await Game.start(world, offered, log);
      setGame(game);
      return game;
    });
  };

  /** Shows an image of all the parcels. The contract may refuse some, and take the others. */
  const show = (day: string | undefined, who: Person) =>
    act(async () => {
      const image = day ? `the photo of ${date(day)}` : "nine radar images";
      for (const plot of land.keys()) {
        const about = names ? `, ${names[plot]}` : "";
        const job = () => (day ? game!.show(day, plot, who) : game!.showRadar(plot));
        const sent = await log(`The ${who} shows ${image}${about}`, job).catch(() => undefined);
        if (!sent) continue;
        const kind = day ? "photo" : "radar";
        setSteps((steps) => [...steps, { kind, who, plot, day, transaction: sent.hash }]);
      }
      return game!;
    });
  const settle = (plots: number[]) =>
    act(async () => {
      const about = names && plots.length < land.length ? `, ${names[plots[0]!]}` : "";
      const { hash } = await log(`The money moves${about}`, () => game!.settle(plots));
      setSteps((steps) => [...steps, { kind: "settle", transaction: hash }]);
      return game!;
    });

  const again = () => {
    setGame(undefined);
    setAgreement(undefined);
    setEntries([]);
    setSteps([]);
  };
  const follow = (screen: "fund" | "village") =>
    onFollow({ id: game!.id, contract: game!.copy, ground, steps }, screen);

  const isOver = agreement?.status === "over";
  // After each image, the answer is above the list: bring it back into view.
  const answers = steps.length;
  useEffect(() => {
    if (answers) money.current?.scrollIntoView({ block: "nearest" });
  }, [answers]);
  return (
    <>
      <Money ref={money} agreement={agreement} />
      <div className="table">
        <div className="turn">
          {!agreement && (
            <>
              <p>
                The fund promises 1,000 dollars for the part of this land that is still a forest at
                the end of the period, from {date(period[0])} to {date(period[1])}. It adds 50 for
                whoever proves a loss. These three photos prove that it was a forest:
              </p>
              <ul className="proofs">
                {references.map((day) => (
                  <li key={day}>
                    <Thumb parcels={land} view={ground.view(day, land[0]!)} />
                    {date(day)}
                  </li>
                ))}
              </ul>
              {busy ? (
                <>
                  <p>
                    Preparing your accounts and your own copy of the contract. This takes about half
                    a minute, because every step is a real transaction.
                  </p>
                  {tips?.waiting && <p className="tip">Then: {tips.waiting}</p>}
                </>
              ) : (
                <button className="main" onClick={start}>
                  Lock the money
                </button>
              )}
            </>
          )}
          {agreement && (
            <div className="plots">
              {agreement.plots.map((plot) => (
                <PlotGrid key={plot.index} plot={plot} name={names?.[plot.index]} />
              ))}
            </div>
          )}
          {agreement && !isOver && (
            <Turn
              world={world}
              ground={ground}
              agreement={agreement}
              busy={busy}
              tip={tips?.[agreement.status]}
              onShow={show}
              onSettle={settle}
            />
          )}
          {isOver && <Ending agreement={agreement} />}
          {agreement && (
            <div className="screens">
              <button className={isOver ? "main" : ""} onClick={() => follow("fund")}>
                See it as the fund
              </button>
              <button onClick={() => follow("village")}>See it as the village</button>
              {isOver && <button onClick={again}>Play again</button>}
            </div>
          )}
        </div>
        <Journal entries={entries} />
      </div>
    </>
  );
}

interface TurnProps {
  world: World;
  ground: Ground;
  agreement: Agreement;
  busy: boolean;
  tip?: string;
  /** Without a day, it is about the radar. */
  onShow(day: string | undefined, who: Person): void;
  onSettle(plots: number[]): void;
}

function Turn({ world, ground, agreement, busy, tip, onShow, onSettle }: TurnProps) {
  const [who, setWho] = useState<Person>("village");
  const now = useNow();
  const { plots, period, status } = agreement;
  const open = plots.filter(({ settled }) => !settled);
  const lossesUntil = Math.max(...open.map((plot) => plot.lossesUntil));
  const settlesAt = Math.max(...open.map((plot) => plot.settlesAt));
  const left = Math.max(0, settlesAt - now);
  // A parcel that was entirely kept does not have to wait for the others.
  const ready = open.filter((plot) => plot.settlesAt <= now).map(({ index }) => index);
  const [first, last] = [String(period[0]), daysAfter(String(period[1]), ANSWER_DAYS)];
  const photos = ground.days.filter((day) => day >= first && day <= last);
  const isShown = (day: string) =>
    plots.every(({ sights }) => sights.some((sight) => sight.day === day));
  return (
    <>
      <p>{told(agreement)}</p>
      <p className="clock" role="timer">
        {left > 3_600 && (
          <>
            The money waits until {date(dayOf(settlesAt))}
            <small>
              A photo that changes the result can still be published, so nobody is paid before.
            </small>
          </>
        )}
        {left > 0 && left <= 3_600 && (
          <>
            {now < lossesUntil
              ? `${Math.ceil(lossesUntil - now)} s left to show a loss`
              : `${Math.ceil(left)} s left to answer`}
            <small>In a real agreement, at least 30 days.</small>
          </>
        )}
        {left === 0 && "The time to answer is over."}
      </p>
      {left > 0 ? (
        <>
          {tip && <p className="tip">{tip}</p>}
          {ready.map((plot) => (
            <button key={plot} className="main" disabled={busy} onClick={() => onSettle([plot])}>
              Move the money of the {ground.names?.[plot]} parcel now
            </button>
          ))}
          <div className="who" role="radiogroup" aria-label="Who shows an image">
            {(["village", "neighbour"] as const).map((person) => (
              <button
                key={person}
                role="radio"
                aria-checked={who === person}
                onClick={() => setWho(person)}
              >
                The {person} shows…
              </button>
            ))}
          </div>
          <ul className="pictures">
            {photos.map((day) => (
              <li key={day}>
                <button disabled={busy || isShown(day)} onClick={() => onShow(day, who)}>
                  <Thumb parcels={ground.land} view={ground.view(day, ground.land[0]!)} />
                  {date(day)}
                  {isShown(day) && <small>already shown</small>}
                </button>
              </li>
            ))}
            {ground.hasRadar && (
              <li>
                <button disabled={busy} onClick={() => onShow(undefined, who)}>
                  <Thumb
                    parcels={ground.land}
                    view={{
                      image: world.background("east", "radar-now"),
                      area: world.area("east"),
                      isInfrared: true,
                    }}
                  />
                  Radar, Jan to Mar 2026
                </button>
              </li>
            )}
          </ul>
        </>
      ) : (
        <button className="main" disabled={busy} onClick={() => onSettle(ready)}>
          Move the money
        </button>
      )}
      {status !== "waiting" && <Forecast shares={agreement} />}
    </>
  );
}

/** What the contract concluded so far. */
function told({ status, outcome, plots }: Agreement) {
  const { kept, lost, unseen } = outcome;
  const total = kept + lost + unseen;
  if (status === "waiting") return "The money is locked. Who brings which photo?";
  if (lost > 0) {
    return (
      <>
        <b className="is-lost">The contract sees a loss</b> on {lost} of {total} pixels. The village
        can still answer with an image of the next {ANSWER_DAYS} days.
      </>
    );
  }
  if (kept > 0) {
    return (
      <>
        <b className="is-forest">The contract sees the forest</b> on {kept} of {total} pixels at the
        end of the period. The village will be paid for them, unless someone shows a loss.
      </>
    );
  }
  const isStill = plots.some(({ sights }) => sights.some(({ still }) => still.some(Boolean)));
  return isStill
    ? "The contract saw the forest, but long before the end of the period. Only the last three months can prove that it was kept."
    : "The contract saw nothing that counts yet.";
}

/** Where the money would go if nobody showed anything more. */
function Forecast({ shares: { then, informer } }: { shares: { then: Shares; informer?: Person } }) {
  const { village, fund, reporters } = withReward(then, informer);
  return (
    <p className="source">
      If nothing more is shown: {dollars(village)} for the village, {dollars(fund)} back to the fund
      {reporters > 0 && <>, {dollars(reporters)} for the neighbour</>}.
    </p>
  );
}

function Ending({ agreement }: { agreement: Agreement }) {
  const { now, outcome, informer, advance } = agreement;
  const { village, fund, reporters } = withReward(now, informer);
  const { kept, lost } = outcome;
  const total = kept + lost + outcome.unseen;
  return (
    <p>
      {kept === total ? (
        <b className="is-forest">The whole forest stands. </b>
      ) : (
        <b className={lost > 0 ? "is-lost" : ""}>
          {kept} of {total} pixels were kept.{" "}
        </b>
      )}
      The village has {dollars(village)} dollars
      {village === advance && kept < total && ", the advance, which is never taken back"}. The fund
      gets {dollars(fund)} back
      {reporters > 0 && `, and the neighbour earns ${dollars(reporters)} for the proof`}.
      {lost > 0 &&
        " The contract remembers the lost pixels: before photos of three later years show a forest there, they do not count in a new agreement, unless its fund accepts that."}
    </p>
  );
}

/** The time of the network, in Unix time. It closes a ledger every five seconds, so it is late. */
function useNow(): number {
  const seconds = () => Date.now() / 1_000 - 6;
  const [now, setNow] = useState(seconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(seconds()), 500);
    return () => clearInterval(timer);
  }, []);
  return now;
}
