import type { Step } from "../lib/game";
import { explorer, short } from "../lib/words";

/** What happened, with the public transaction of each step. */
export function Journal({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return null;
  return (
    <ol className="journal" aria-live="polite">
      {steps.map(({ what, state, transaction, refusal }) => (
        <li key={what} className={state}>
          <span>{what}</span>
          {transaction && <TransactionLink hash={transaction} />}
          {state === "running" && <i>sending…</i>}
          {refusal && (
            <p>
              <code>{refusal.name}</code> {refusal.text}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

export function TransactionLink({ hash }: { hash: string }) {
  return (
    <a
      href={explorer.transaction(hash)}
      target="_blank"
      rel="noreferrer"
      title="Open on stellar.expert"
    >
      {short(hash)}
    </a>
  );
}
