import { useState } from "react";
import { attempt, CHEATS, send, type Cheat } from "../lib/cheats";
import type { World } from "../lib/world";
import { explain, NO_ANSWER } from "../lib/words";
import { TransactionLink } from "./Journal";

interface Answer {
  state: "asking" | "refused" | "sending";
  name?: string;
  text?: string;
  /** The failed transaction of this visitor. */
  hash?: string;
}

export function Cheats({ world }: { world: World }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const note = (id: string, answer: Answer) => setAnswers((all) => ({ ...all, [id]: answer }));

  const ask = async (id: string) => {
    note(id, { state: "asking" });
    const error = await attempt(world, id).then(
      () => new Error("The contract accepted it. That should never happen."),
      (error) => error,
    );
    note(id, { state: "refused", ...explain(error) });
  };
  const insist = async (id: string) => {
    note(id, { ...answers[id], state: "sending" });
    const refusal = await send(world, id).catch((error) => error);
    note(id, { state: "refused", ...explain(refusal), hash: refusal.hash });
  };
  const recorded = ({ recorded }: Cheat) =>
    world.deployment.cheats.find((cheat) => cheat.what === recorded)?.transaction;

  return (
    <section id="cheat">
      <div className="intro">
        <h2>Try to cheat</h2>
        <p className="lead">
          Eight ways to get paid for a forest that is not there. The contracts answer each one with
          the name of the problem.
        </p>
        <button className="main" onClick={() => CHEATS.forEach(({ id }) => void ask(id))}>
          Try all eight
        </button>
      </div>
      <div className="body">
        <ul className="cheats">
          {CHEATS.map((cheat) => {
            const answer = answers[cheat.id];
            const hash = answer?.hash ?? recorded(cheat);
            return (
              <li key={cheat.id}>
                <div>
                  <h3>{cheat.title}</h3>
                  <p>{cheat.how}</p>
                </div>
                <div className="answer" aria-live="polite">
                  {!answer && <button onClick={() => ask(cheat.id)}>Try it</button>}
                  {answer?.state === "asking" && <p>Asking the contract…</p>}
                  {answer?.name === NO_ANSWER && (
                    <>
                      <p className="problem">{answer.text}</p>
                      <button onClick={() => ask(cheat.id)}>Try again</button>
                    </>
                  )}
                  {answer?.name && answer.name !== NO_ANSWER && (
                    <>
                      <p>
                        <code>{answer.name}</code> {answer.text}
                      </p>
                      <p className="proof">
                        {hash && (
                          <>
                            {answer.hash ? "Your refused transaction" : "Refused on the network"}{" "}
                            <TransactionLink hash={hash} />
                          </>
                        )}
                        {!answer.hash && (
                          <button
                            disabled={answer.state === "sending"}
                            onClick={() => insist(cheat.id)}
                          >
                            {answer.state === "sending" ? "Sending…" : "Send mine anyway"}
                          </button>
                        )}
                      </p>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="source">
          On stellar.expert, these transactions are marked as failed. That is the point: the network
          keeps the proof that the contract said no.
        </p>
      </div>
    </section>
  );
}
