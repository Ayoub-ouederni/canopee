import { useEffect, useRef, useState } from "react";
import type { Chosen } from "../App";
import { Game, LOCKED, type Agreement, type Person, type Played, type Step } from "../lib/game";
import type { Parcel, World } from "../lib/world";
import { date, explain } from "../lib/words";
import { Journal } from "./Journal";
import { Money } from "./Money";
import { Thumb } from "./Thumb";

const STORIES = [
  {
    id: "standing",
    title: "The forest stands",
    text: "The village brings a picture. The contract sees the forest and pays.",
  },
  {
    id: "lost",
    title: "The forest is gone",
    text: "Someone brings a picture. The contract freezes the money, then sends it back.",
  },
  {
    id: "cut",
    title: "Only the good photo",
    text: "The village shows a picture taken before the trees were cut. A neighbour shows the next one.",
  },
];

interface Props {
  world: World;
  chosen: Chosen;
  onFollow(played: Played): void;
}

export function Play({ world, chosen, onFollow }: Props) {
  const [story, setStory] = useState("cut");
  const [game, setGame] = useState<Game>();
  const [agreement, setAgreement] = useState<Agreement>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const round = useRef(0);

  const own = !chosen.place && story === "own";
  const source =
    world.places.find((place) =>
      own ? place.area === chosen.area && place.id !== "lost" : place.id === story,
    ) ?? world.place("cut");
  const parcel = own ? chosen.parcel : world.parcel(source);

  const reset = (next: string) => {
    round.current++;
    setStory(next);
    setGame(undefined);
    setAgreement(undefined);
    setSteps([]);
    setBusy(false);
  };

  /** Runs a job and writes it in the journal. */
  const log = async <T,>(what: string, job: () => Promise<T>): Promise<T> => {
    const turn = round.current;
    const write = (step: Step) => {
      if (turn !== round.current) return;
      setSteps((steps) => [...steps.filter((other) => other.what !== what), step]);
    };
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
  const act = async (job: () => Promise<Game | undefined>) => {
    const turn = round.current;
    setBusy(true);
    try {
      const playing = await job();
      const now = await playing?.follow();
      if (turn === round.current) setAgreement(now);
    } catch (error) {
      console.info(error);
    }
    if (turn === round.current) setBusy(false);
  };

  const start = () => {
    setSteps([]);
    return act(async () => {
      const turn = round.current;
      const game = await Game.start(world, parcel, source.references, source.period, log);
      if (turn === round.current) setGame(game);
      return game;
    });
  };
  const show = (day: string, who: Person) =>
    act(async () => {
      const name = who === "village" ? "The village" : "The neighbour";
      await log(`${name} shows the picture of ${date(day)}`, () => game!.show(day, parcel, who));
      return game;
    });
  const settle = () =>
    act(async () => {
      await log("The money moves", () => game!.settle());
      return game;
    });

  const finish = (agreement: Agreement) => {
    const proofs = steps.slice(steps.findIndex(({ what }) => what === LOCKED));
    onFollow({
      ...agreement,
      transactions: proofs.flatMap(({ transaction }) => transaction ?? []),
    });
  };

  const isOver = agreement && ["Paid", "Lost", "Refunded"].includes(agreement.status);
  return (
    <section id="play">
      <div className="intro">
        <h2>Play an agreement</h2>
        <p className="lead">
          You are the fund, the village and the neighbour. Only the money is fake: the contract, the
          pictures and the transactions are real, and each one has a public link.
        </p>
      </div>
      <div className="body">
        <div className="stories" role="radiogroup" aria-label="Stories">
          {STORIES.map(({ id, title, text }) => (
            <button key={id} role="radio" aria-checked={story === id} onClick={() => reset(id)}>
              <b>{title}</b>
              {text}
            </button>
          ))}
          <button
            role="radio"
            aria-checked={story === "own"}
            disabled={!!chosen.place}
            onClick={() => reset("own")}
          >
            <b>The square you placed</b>
            {chosen.place
              ? "Move the square on the map above, then come back."
              : "The contract first checks that your square really was a forest."}
          </button>
        </div>

        <Money {...agreement} />

        <div className="table">
          <div className="turn">
            {!agreement && !busy && (
              <>
                <p>
                  The fund promises 1,000 dollars if this land is still a forest between{" "}
                  {date(source.period[0])} and {date(source.period[1])}, plus 50 for whoever proves
                  that it is not.
                </p>
                <Thumb world={world} parcel={parcel} day={source.references.at(-1)!} />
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
                world={world}
                agreement={agreement}
                parcel={parcel}
                busy={busy}
                onShow={show}
                onSettle={settle}
              />
            )}
            {isOver && (
              <>
                <Ending agreement={agreement} />
                <button className="main" onClick={() => finish(agreement)}>
                  See it as a donor
                </button>
                <button onClick={() => reset(story)}>Play again</button>
              </>
            )}
          </div>
          <Journal steps={steps} />
        </div>
      </div>
    </section>
  );
}

interface TurnProps {
  world: World;
  agreement: Agreement;
  parcel: Parcel;
  busy: boolean;
  onShow(day: string, who: Person): void;
  onSettle(): void;
}

function Turn({ world, agreement, parcel, busy, onShow, onSettle }: TurnProps) {
  const left = useSecondsUntil(agreement.end);
  const { status, verdicts, period } = agreement;
  const pictures = world.images.filter(({ day }) => {
    return Number(day) >= period[0] && Number(day) <= period[1];
  });
  const last = verdicts.at(-1);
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
          picture taken in the next 30 days.
        </p>
      )}
      {status !== "Waiting" && (
        <p className="clock" role="timer">
          {left > 0 ? `${left} s left to answer` : "The time to answer is over."}
        </p>
      )}
      {left > 0 && (
        <ul className="pictures">
          {pictures.map(({ day }) => (
            <li key={day}>
              <Thumb world={world} parcel={parcel} day={day} />
              <div>
                <b>{date(day)}</b>
                {verdicts.some((verdict) => String(verdict.acquired_on) === day) ? (
                  <span>already shown</span>
                ) : (
                  <>
                    <button disabled={busy} onClick={() => onShow(day, "village")}>
                      Village shows it
                    </button>
                    <button disabled={busy} onClick={() => onShow(day, "neighbour")}>
                      Neighbour shows it
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {left <= 0 && (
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
          <b className="is-lost">Lost.</b> The fund gets 800 dollars back and the person who brought
          the picture earns 50. The village keeps its advance. The contract now remembers these
          pixels: this land can never be sold as a forest again.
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
