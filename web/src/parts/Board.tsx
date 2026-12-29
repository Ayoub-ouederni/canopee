import { useEffect, useRef, useState } from "react";
import {
  Game,
  LOCKED,
  type Agreement,
  type Person,
  type Played,
  type Status,
  type Step,
} from "../lib/game";
import type { Ground, World } from "../lib/world";
import { date, daysBetween, explain } from "../lib/words";
import { Journal } from "./Journal";
import { Money } from "./Money";
import { Thumb } from "./Thumb";

/** What to try next, for each state of the agreement. */
export type Tips = Partial<Record<Status, string>>;

/** Days after a loss during which a picture can answer. */
const ANSWER_DAYS = 30;

interface Props {
  world: World;
  ground: Ground;
  tips?: Tips;
  onFollow(played: Played): void;
}

/** One agreement about a piece of land, from the locked money to the last payment. */
export function Board({ world, ground: offered, tips, onFollow }: Props) {
  const [game, setGame] = useState<Game>();
  const [agreement, setAgreement] = useState<Agreement>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const money = useRef<HTMLDListElement>(null);
  // The land of an agreement never changes, even if the visitor moves the square.
  const ground = game?.ground ?? offered;
  const { parcel, period, references } = ground;

  /** Runs a job and writes it in the journal. */
  const log = async <T,>(what: string, job: () => Promise<T>): Promise<T> => {
    const write = (step: Step) =>
      setSteps((steps) => [...steps.filter((other) => other.what !== what), step]);
    write({ what, state: "running" });
    try {
      const result = await job();
      const transaction = (result as { hash?: string } | undefined)?.hash;
      write({ what, state: "done", transaction });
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
    setSteps([]);
    return act(async () => {
      const game = await Game.start(world, offered, log);
      setGame(game);
      return game;
    });
  };
  const show = (day: string, who: Person) =>
    act(async () => {
      const name = who === "village" ? "The village" : "The neighbour";
      await log(`${name} shows the picture of ${date(day)}`, () => game!.show(day, who));
      return game!;
    });
  const settle = () =>
    act(async () => {
      await log("The money moves", () => game!.settle());
      return game!;
    });

  const again = () => {
    setGame(undefined);
    setAgreement(undefined);
    setSteps([]);
  };
  const finish = (agreement: Agreement) => {
    const proofs = steps.slice(steps.findIndex(({ what }) => what === LOCKED));
    onFollow({
      ...agreement,
      ground,
      transactions: proofs.flatMap(({ transaction }) => transaction ?? []),
    });
  };

  const isOver = !!agreement && ["Paid", "Lost", "Refunded"].includes(agreement.status);
  // After each picture, the answer is above the list: bring it back into view.
  const answers = (agreement?.verdicts.length ?? 0) + Number(isOver);
  useEffect(() => {
    if (answers) money.current?.scrollIntoView({ block: "nearest" });
  }, [answers]);
  return (
    <>
      <Money ref={money} {...agreement} />
      <div className="table">
        <div className="turn">
          {!agreement && !busy && (
            <>
              <p>
                The fund promises 1,000 dollars if this land is still a forest between{" "}
                {date(period[0])} and {date(period[1])}, plus 50 for whoever proves that it is not.
                These three pictures prove that it was one:
              </p>
              <ul className="proofs">
                {references.map((day) => (
                  <li key={day}>
                    <Thumb parcel={parcel} view={ground.view(day)} />
                    {date(day)}
                  </li>
                ))}
              </ul>
              <button className="main" onClick={start}>
                Lock the money
              </button>
            </>
          )}
          {!agreement && busy && (
            <p>
              Preparing your accounts and your own copy of the contract. This takes about half a
              minute, because every step is a real transaction.
            </p>
          )}
          {agreement && !isOver && (
            <Turn
              ground={ground}
              agreement={agreement}
              busy={busy}
              tip={tips?.[agreement.status]}
              onShow={show}
              onSettle={settle}
              onAgain={again}
            />
          )}
          {isOver && (
            <>
              <Ending agreement={agreement} />
              <button className="main" onClick={() => finish(agreement)}>
                See it as a donor
              </button>
              <button onClick={again}>Play again</button>
            </>
          )}
        </div>
        <Journal steps={steps} />
      </div>
    </>
  );
}

interface TurnProps {
  ground: Ground;
  agreement: Agreement;
  busy: boolean;
  tip?: string;
  onShow(day: string, who: Person): void;
  onSettle(): void;
  onAgain(): void;
}

function Turn({ ground, agreement, busy, tip, onShow, onSettle, onAgain }: TurnProps) {
  const [who, setWho] = useState<Person>("village");
  const left = useSecondsUntil(agreement.end);
  const { status, verdicts, period } = agreement;
  const isLong = status !== "Waiting" && left > 3_600;
  const last = verdicts.at(-1);
  const pictures = ground.days.filter((day) => {
    const answers = status === "Alert" && last ? daysBetween(last.acquired_on, day) : 0;
    const isInPeriod = Number(day) >= period[0] && Number(day) <= period[1];
    return isInPeriod || (answers > 0 && answers <= ANSWER_DAYS);
  });
  return (
    <>
      {status === "Waiting" && <p>The money is locked. Who brings which picture?</p>}
      {status === "Standing" && last && (
        <p>
          <b className="is-forest">The contract sees the forest</b> on {last.forest} of{" "}
          {last.expected} pixels. The village will be paid, unless someone brings a picture that
          shows a loss.
        </p>
      )}
      {status === "Alert" && last && (
        <p>
          <b className="is-lost">The contract sees a loss</b>: forest is left on {last.forest} of{" "}
          {last.expected} pixels. The money is frozen. The village can still answer with a clear
          picture of the next {ANSWER_DAYS} days.
        </p>
      )}
      {status !== "Waiting" && (
        <p className="clock" role="timer">
          {left === 0 && "The time to answer is over."}
          {left > 0 && !isLong && (
            <>
              {left} s left to answer
              <small>In a real agreement, at least 30 days.</small>
            </>
          )}
          {isLong && (
            <>
              The money waits until {date(dayOf(agreement.end))}
              <small>
                This loss is recent. A picture that answers it can still be published, so nobody is
                paid before.
              </small>
            </>
          )}
        </p>
      )}
      {isLong && status === "Alert" && (
        <button className="main" onClick={onAgain}>
          Start again with an older picture
        </button>
      )}
      {left > 0 ? (
        <>
          {tip && <p className="tip">{tip}</p>}
          <div className="who" role="radiogroup" aria-label="Who shows a picture">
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
            {pictures.map((day) => {
              const isShown = verdicts.some((verdict) => String(verdict.acquired_on) === day);
              return (
                <li key={day}>
                  <button disabled={busy || isShown} onClick={() => onShow(day, who)}>
                    <Thumb parcel={ground.parcel} view={ground.view(day)} />
                    {date(day)}
                    {isShown && <small>already shown</small>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <button className="main" disabled={busy} onClick={onSettle}>
          Move the money
        </button>
      )}
    </>
  );
}

function Ending({ agreement }: { agreement: Agreement }) {
  switch (agreement.status) {
    case "Paid":
      return (
        <p>
          <b className="is-forest">Paid.</b> The village has its 1,000 dollars. The fund gets back
          the 50 that nobody had to earn.
        </p>
      );
    case "Lost":
      return (
        <p>
          <b className="is-lost">Lost.</b> The fund gets 800 dollars back, and the{" "}
          {agreement.informer} earns 50 for the picture that proved the loss. The village keeps its
          advance. The contract now remembers these pixels: this land cannot be sold as a forest
          again until three later pictures, of different years, show one.
        </p>
      );
    default:
      return (
        <p>
          <b>Refunded.</b> Nobody brought a clear picture in time, so the money went back.
        </p>
      );
  }
}

/** The day of a Unix time, as `yyyymmdd`. */
function dayOf(time: number): string {
  return new Date(1_000 * time).toISOString().slice(0, 10).replaceAll("-", "");
}

function useSecondsUntil(end: number): number {
  // The network closes a ledger every five seconds, so its clock is a little late.
  const seconds = () => Math.max(0, Math.ceil(end + 6 - Date.now() / 1000));
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds());
    const timer = setInterval(() => setLeft(seconds()), 500);
    return () => clearInterval(timer);
  }, [end]);
  return left;
}
