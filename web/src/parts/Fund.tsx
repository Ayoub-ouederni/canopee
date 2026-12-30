import type { ReactNode } from "react";
import { ANSWER_DAYS } from "../../../sdk/rule.js";
import type { Agreement } from "../lib/game";
import { describe, forestOf, mapOf, useAgreement, type Subject } from "../lib/following";
import { proofDays } from "../lib/scout";
import type { Step, World } from "../lib/world";
import { date, dayOf, dollars, explorer, hectares, percent, short, today } from "../lib/words";
import { TransactionLink } from "./Journal";
import { Money, withReward } from "./Money";
import { LandMap } from "./Plots";
import { Thumb } from "./Thumb";

interface Props {
  subject: Subject;
  agreement: Agreement;
}

/** One agreement for whoever gave the money: where it is, what the contract saw, and what is next. */
export function Fund({ subject, agreement }: Props) {
  const map = mapOf(agreement, subject);
  return (
    <div className="fund-view">
      <h3>{describe(agreement)}</h3>
      <Money agreement={agreement} />
      <Land agreement={agreement} />
      <p className="verdict">{next(agreement)}</p>
      <div className="account">
        <figure>
          <LandMap plots={agreement.plots} view={map?.view} />
          <figcaption className="source">
            {map ? `Photo of ${date(map.day)}. ` : ""}Green pixels were seen standing at the end of
            the period, pink ones are gone.
          </figcaption>
        </figure>
        <History subject={subject} agreement={agreement} />
      </div>
      <p className="source">
        Agreement <code>{short(agreement.id)}</code> in contract{" "}
        <a href={explorer.contract(agreement.contract)}>{short(agreement.contract)}</a>, from{" "}
        {date(agreement.period[0])} to {date(agreement.period[1])}
        {agreement.hasRadar ? ", with photos and radar" : ", with photos"}. This page asks the
        network, not the fund.
      </p>
    </div>
  );
}

/** Shares of the forest: seen standing, gone, or not seen at the end of the period. */
export function Land({ agreement }: { agreement: Agreement }) {
  const total = forestOf(agreement);
  const names = { kept: "standing", lost: "gone", unseen: "not\u00a0seen yet" };
  if (agreement.status === "over") names.unseen = "not\u00a0seen";
  return (
    <ul className="shares">
      {Object.entries(names).map(([what, name]) => {
        const pixels = agreement.outcome[what as keyof typeof names];
        if (pixels === 0) return null;
        return (
          <li key={what} className={what} style={{ flexGrow: pixels }}>
            <b>{`${percent(pixels, total)}\u00a0%`}</b> {`${name}, ${hectares(pixels)}\u00a0ha`}
          </li>
        );
      })}
    </ul>
  );
}

/** What happened to the money, or what is going to happen. */
function next(agreement: Agreement): string {
  const { status, outcome, informer, plots } = agreement;
  const total = forestOf(agreement);
  const [first, last] = proofDays(agreement);
  const start = String(agreement.period[0]);
  const settlesAt = Math.max(...plots.map((plot) => plot.settlesAt));
  const when = settlesAt * 1_000 < Date.now() ? "now" : `after ${date(dayOf(settlesAt))}`;
  if (status === "over") {
    const { village, fund } = withReward(agreement.now, informer);
    const kept = percent(outcome.kept, total);
    return `Closed. ${kept} % of the forest was seen standing at the end. The village received ${dollars(village)} dollars in all, and ${dollars(fund)} came back to the fund.`;
  }
  if (status === "alert") {
    return `A photo shows a loss on ${percent(outcome.lost, total)} % of the forest. The village can answer with an image of the next ${ANSWER_DAYS} days. The money can move ${when}.`;
  }
  if (outcome.kept > 0) {
    return `${percent(outcome.kept, total)} % of the forest was seen standing at the end of the period, and no loss is known. The money can move ${when}.`;
  }
  if (today() < start) return `The period starts on ${date(start)}.`;
  return `No loss is known. The forest must be seen standing between ${date(first)} and ${date(last)}. Until then, a robot looks at the new photos every day.`;
}

/** Everything that people showed to the contract, the oldest first. */
function History({ subject, agreement }: Props) {
  const { plots, references, now, informer } = agreement;
  const land = plots.map(({ parcel }) => parcel);
  const steps: Told[] = subject.steps ?? stepsOf(agreement);
  const last = references.at(-1)!;
  const { village, fund, reporters } = withReward(now, informer);
  return (
    <ol className="timeline">
      {steps.map((step, i) => {
        const { kind, who, plot, day, transaction } = step;
        if (kind === "create") {
          return (
            <Entry
              key={i}
              title={`${dollars(agreement.amount + agreement.bounty)} dollars locked`}
              transaction={transaction}
              picture={<Thumb parcels={land} view={subject.view(last, land[0]!)} />}
            >
              A forest on the photos of {references.map(date).join(", ")}. The village got{" "}
              {dollars(agreement.advance)} in advance, and keeps it.
            </Entry>
          );
        }
        if (kind === "settle") {
          return (
            <Entry
              key={i}
              title="Money sent"
              transaction={transaction}
              picture={<Sent village={village - agreement.advance} fund={fund} proof={reporters} />}
            >
              Anyone can ask for it. The contract decides who gets what.
            </Entry>
          );
        }
        const parcel = plots[plot ?? 0]!;
        const about = plots.length > 1 ? `Parcel ${(plot ?? 0) + 1}. ` : "";
        const name = who ? `The ${who}` : "Someone";
        if (kind === "radar") {
          return (
            <Entry
              key={i}
              title={day ? `Radar from ${date(day)}` : "Radar, through the clouds"}
              transaction={transaction}
              picture={<span className="thumb echo" aria-hidden="true" />}
            >
              {about}
              {name} shows nine radar images: <b className="is-forest">the whole parcel stands</b>.
            </Entry>
          );
        }
        const sight = parcel.sights.find((sight) => sight.day === day);
        const count = (pixels?: boolean[]) => pixels?.filter(Boolean).length ?? 0;
        return (
          <Entry
            key={i}
            title={`Photo of ${date(day!)}`}
            transaction={transaction}
            picture={<Thumb parcels={[parcel.parcel]} view={subject.view(day!, parcel.parcel)} />}
          >
            {about}
            {name} shows it: <b className="is-forest">{count(sight?.still)} pixels stand</b>,{" "}
            <b className={count(sight?.gone) ? "is-lost" : ""}>{count(sight?.gone)} are gone</b>.
          </Entry>
        );
      })}
    </ol>
  );
}

/** What the network alone tells: everything but the links to the transactions. */
function stepsOf({ plots }: Agreement): Told[] {
  const photos = plots.flatMap(({ index: plot, sights }) =>
    sights.map(({ day, by: who }) => ({ kind: "photo" as const, plot, day, who })),
  );
  const radar = plots.flatMap(({ index: plot, stood }) =>
    stood.map((day) => ({ kind: "radar" as const, plot, day })),
  );
  const shown = [...photos, ...radar].sort((a, b) => a.day.localeCompare(b.day));
  return [{ kind: "create" }, ...shown];
}

type Told = Omit<Step, "transaction"> & { transaction?: string };

/** The last transfer, drawn with the colours of the money bar. */
function Sent(sums: { village: number; fund: number; proof: number }) {
  const names = { village: "Village", fund: "Fund", proof: "Neighbour" };
  return (
    <dl className="thumb sent">
      {Object.entries(names).map(([who, name]) => {
        const sum = sums[who as keyof typeof names];
        return (
          sum > 0 && (
            <div key={who} className={who} style={{ flexGrow: sum }}>
              <dt>{name}</dt>
              <dd>+{dollars(sum)}</dd>
            </div>
          )
        );
      })}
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
        <h4>{title}</h4>
        <p>{children}</p>
        {transaction && <TransactionLink hash={transaction} />}
      </div>
    </li>
  );
}

/** All the agreements of the fund on one page, and one of them in detail. */
export function FundPage({
  world,
  subjects,
  chosen,
}: {
  world: World;
  subjects: Subject[];
  chosen: Subject;
}) {
  const { agreement, problem } = useAgreement(world, chosen);
  return (
    <main className="fund-page">
      <h1>Your forests</h1>
      <p className="lead">
        Every number comes from the contracts, just now. Nobody can write a better one by hand.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Agreement</th>
            <th scope="col">Forest</th>
            <th scope="col">Paid to the village</th>
            <th scope="col">Locked</th>
            <th scope="col">What is next</th>
          </tr>
        </thead>
        <tbody>
          {subjects.map((subject) => (
            <Row key={subject.id} world={world} subject={subject} isChosen={subject === chosen} />
          ))}
        </tbody>
      </table>
      {problem && <p className="problem">{problem}</p>}
      {!agreement && !problem && <p role="status">Reading the agreement on the network…</p>}
      {agreement && <Fund subject={chosen} agreement={agreement} />}
    </main>
  );
}

function Row(props: { world: World; subject: Subject; isChosen: boolean }) {
  const { world, subject, isChosen } = props;
  const { agreement, problem } = useAgreement(world, subject);
  const link = `#fund/${[subject.id, subject.copy].filter(Boolean).join("/")}`;
  return (
    <tr aria-current={isChosen}>
      <th scope="row">
        <a href={link}>{agreement ? describe(agreement) : subject.title}</a>
        <small>{subject.title}</small>
      </th>
      {agreement ? (
        <>
          <td>
            <Land agreement={agreement} />
          </td>
          <td>{dollars(agreement.now.village)}</td>
          <td>{dollars(agreement.now.locked)}</td>
          <td>{brief(agreement)}</td>
        </>
      ) : (
        <td colSpan={4}>{problem ?? "Reading…"}</td>
      )}
    </tr>
  );
}

function brief(agreement: Agreement): string {
  const { status, period, plots } = agreement;
  if (status === "over") return "Closed";
  if (status === "alert") return "A loss was shown: the village can answer";
  if (today() < String(period[0])) return `Starts on ${date(period[0])}`;
  const settlesAt = Math.max(...plots.map((plot) => plot.settlesAt));
  if (settlesAt * 1_000 < Date.now()) return "The money can move now";
  return `Money moves after ${date(dayOf(Math.min(...plots.map((plot) => plot.lossesUntil))))}`;
}
