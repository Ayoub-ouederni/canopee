import { useEffect, useState, type ReactNode } from "react";
import { follow, type Agreement, type Played } from "../lib/game";
import type { World } from "../lib/world";
import { date, explain, explorer, percent, short } from "../lib/words";
import { TransactionLink } from "./Journal";
import { Money } from "./Money";
import { Thumb } from "./Thumb";

const TITLES: Record<string, string> = {
  standing: "Forest that stands",
  lost: "Forest that is gone",
  cut: "Good photo, then the next one",
  haze: "Haze, then a clear day",
};

const STATES = {
  Waiting: "Waiting for a clear picture of the period.",
  Standing: "The forest was seen. The village will be paid if nobody shows a loss.",
  Alert: "A loss was seen. The money is frozen while the village can answer.",
  Paid: "Closed. The forest stood and the village was paid.",
  Lost: "Closed. The forest was lost and the rest of the money went back to the fund.",
  Refunded: "Closed. Nobody brought a clear picture and the money went back to the fund.",
};

interface Props {
  world: World;
  /** The agreement that the visitor just played. */
  own?: Played;
}

export function Follow({ world, own }: Props) {
  const { stories } = world.deployment;
  const [id, setId] = useState(stories[0]!.agreement);
  const [agreement, setAgreement] = useState<Agreement>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    if (own) setId(own.id);
  }, [own]);

  useEffect(() => {
    let current = true;
    setAgreement(undefined);
    setProblem(undefined);
    follow(world, id, own?.id === id ? own.contract : undefined).then(
      (agreement) => current && setAgreement(agreement),
      (error) => current && setProblem(explain(error).text),
    );
    return () => void (current = false);
  }, [world, id, own]);

  // In order: creation, one per picture, settlement.
  const transactions =
    own?.id === id
      ? own.transactions
      : stories
          .find((story) => story.agreement === id)!
          .steps.slice(1)
          .map(({ transaction }) => transaction);
  return (
    <section id="follow">
      <div className="intro">
        <h2>Follow the money</h2>
        <p className="lead">
          You gave to the fund. Where is your money, what did the contract see, and which
          transaction proves it? This page reads the answers on the network, not from the fund.
        </p>
      </div>
      <div className="body">
        <div className="places" role="group" aria-label="Agreements">
          {stories.map((story) => (
            <button
              key={story.agreement}
              aria-pressed={id === story.agreement}
              onClick={() => setId(story.agreement)}
            >
              {TITLES[story.parcel]}
            </button>
          ))}
          {own && (
            <button aria-pressed={id === own.id} onClick={() => setId(own.id)}>
              The one you played
            </button>
          )}
        </div>
        {problem && <p className="problem">{problem}</p>}
        {!agreement && !problem && <p>Reading the agreement on the network…</p>}
        {agreement && (
          <>
            <Money {...agreement} />
            <p className="verdict">{STATES[agreement.status]}</p>
            <ol className="timeline">
              <Entry
                title={`${(agreement.amount + agreement.bounty).toLocaleString("en")} dollars locked`}
                transaction={transactions[0]}
                picture={
                  <Thumb
                    world={world}
                    parcel={agreement.parcel}
                    day={agreement.references.at(-1)!}
                  />
                }
              >
                Forest on the pictures of {agreement.references.map(date).join(", ")}. The village
                got {agreement.advance} in advance, and keeps it.
              </Entry>
              {agreement.verdicts.map((verdict, i) => (
                <Entry
                  key={verdict.acquired_on}
                  title={`Picture of ${date(verdict.acquired_on)}`}
                  transaction={transactions[1 + i]}
                  picture={
                    <Thumb
                      world={world}
                      parcel={agreement.parcel}
                      day={String(verdict.acquired_on)}
                    />
                  }
                >
                  The contract sees{" "}
                  <b className={verdict.is_standing ? "is-forest" : "is-lost"}>
                    {percent(verdict.forest, verdict.expected)} %
                  </b>{" "}
                  of the forest: {verdict.forest} of {verdict.expected} pixels.
                </Entry>
              ))}
              {transactions.length > 1 + agreement.verdicts.length && (
                <Entry
                  title="Money sent"
                  transaction={transactions.at(-1)}
                  picture={<Sent agreement={agreement} />}
                >
                  {agreement.status === "Paid"
                    ? "The village received the rest."
                    : `The fund got the rest back. The ${agreement.informer ?? "neighbour"} brought the picture that proved the loss, and earned the bounty.`}
                </Entry>
              )}
            </ol>
            <p className="source">
              Agreement <code>{short(agreement.id)}</code> in contract{" "}
              <a href={explorer.contract(agreement.contract)}>{short(agreement.contract)}</a>, about
              the period from {date(agreement.period[0])} to {date(agreement.period[1])}.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/** The last transfer, drawn with the colours of the money bar. */
function Sent({ agreement }: { agreement: Agreement }) {
  const { amount, advance, bounty, status, informer = "neighbour" } = agreement;
  const rest = amount - advance;
  const [first, second] =
    status === "Paid"
      ? [
          { to: "village", sum: rest },
          { to: "fund", sum: bounty },
        ]
      : [
          { to: "fund", sum: rest },
          { to: informer, sum: bounty },
        ];
  return (
    <dl className="thumb sent">
      {[first!, second!].map(({ to, sum }) => (
        <div key={to} className={to}>
          <dt>{to}</dt>
          <dd>+{sum}</dd>
        </div>
      ))}
    </dl>
  );
}

interface EntryProps {
  title: string;
  transaction?: string;
  picture: ReactNode;
  children: ReactNode;
}

function Entry({ title, transaction, picture, children }: EntryProps) {
  return (
    <li>
      {picture}
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
        {transaction && <TransactionLink hash={transaction} />}
      </div>
    </li>
  );
}
