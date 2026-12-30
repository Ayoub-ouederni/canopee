import { useState, type ReactNode } from "react";
import { factsOf, withReward } from "../lib/facts";
import {
  describe,
  forestOf,
  stepsOf,
  useAgreement,
  useLatest,
  type Subject,
} from "../lib/following";
import type { Agreement } from "../lib/game";
import { TEXTS, writer } from "../lib/languages";
import type { Shot } from "../lib/scout";
import type { World } from "../lib/world";
import { date, dayOf, dollars, explorer, hectares, short, shares, today } from "../lib/words";
import { TransactionLink } from "./Journal";
import { Money } from "./Money";
import { LandMap } from "./Plots";
import { Scout } from "./Scout";
import { Thumb } from "./Thumb";

interface Props {
  world: World;
  subject: Subject;
  agreement: Agreement;
  onSent(): void;
}

/** One agreement for whoever gave the money: where it is, what it waits for, and until when. */
export function Fund({ world, subject, agreement, onSent }: Props) {
  const isWatched = world.watched.some(({ agreement: id }) => id === agreement.id);
  return (
    <div className="fund-view">
      <h3>{describe(agreement)}</h3>
      <div className="glance">
        <div className="answers">
          <dl className="facts">
            {factsOf(agreement, isWatched).map(({ question, answer, more }) => (
              <div key={question}>
                <dt>{question}</dt>
                <dd>
                  <b>{answer}</b>
                  {more}
                </dd>
              </div>
            ))}
          </dl>
          <Money agreement={agreement} />
          <Land agreement={agreement} />
        </div>
        <Latest world={world} subject={subject} agreement={agreement} onSent={onSent} />
      </div>
      <h4>What happened so far</h4>
      <History subject={subject} agreement={agreement} />
      <p>
        <a href={`#report/${addressOf(subject)}`}>One page to print for your donors</a>
      </p>
      <p className="source">
        This page just read these numbers on the public network, and nobody can change them by hand.
        Agreement <code>{short(agreement.id)}</code> in contract{" "}
        <a href={explorer.contract(agreement.contract)}>{short(agreement.contract)}</a>, from{" "}
        {date(agreement.period[0])} to {date(agreement.period[1])}
        {agreement.hasRadar ? ", with photos and radar" : ", with photos"}.
      </p>
    </div>
  );
}

/** What follows the name of a screen in the address of the page. */
export function addressOf({ id, copy }: Subject): string {
  return [id, copy].filter(Boolean).join("/");
}

/** The land on the latest photo that the contract read, or on a newer one if someone asks. */
function Latest({ world, subject, agreement, onSent }: Props) {
  const [shot, setShot] = useState<Shot>();
  const latest = useLatest(world, subject, agreement);
  const { outcome, status, plots } = agreement;
  const radar = plots
    .flatMap(({ stood }) => stood)
    .sort()
    .at(-1);
  const isRadarNewer = radar && radar > latest.day;
  const land = plots.map(({ parcel }) => parcel);
  return (
    <figure className="latest">
      <LandMap plots={agreement.plots} view={shot?.view ?? latest.view} isPlain={!!shot} />
      <figcaption>
        {shot ? (
          <>
            <b>Photo of {date(shot.day)}.</b> {TEXTS.en.colours}.
          </>
        ) : (
          <>
            <b>Latest photo: {date(latest.day)}.</b>{" "}
            {latest.still === undefined
              ? "The forest stood inside the white lines, before the agreement."
              : shownOn(forestOf(agreement), latest.still, latest.gone)}{" "}
            {drawn(latest)}
          </>
        )}
        {isRadarNewer &&
          ` Later, the radar of ${date(radar)} saw ${land.length > 1 ? "a parcel" : "it"} standing through the clouds.`}
        {!shot && outcome.kept + outcome.lost > 0 && ` ${legend(agreement)}`}
      </figcaption>
      {status !== "over" && (
        <Scout
          key={`${agreement.id} ${status}`}
          world={world}
          agreement={agreement}
          texts={TEXTS.en}
          write={writer("en")}
          label="Look for a newer photo"
          onShot={setShot}
          onSent={onSent}
        />
      )}
    </figure>
  );
}

/** What the squares drawn on the land mean. */
export function legend({ outcome }: Agreement): string {
  const { kept, lost } = outcome;
  if (lost === 0) return "Green squares were seen standing at the end.";
  if (kept === 0) return "Pink squares are gone.";
  return "Green squares were seen standing at the end, pink ones are gone.";
}

/** What to know about the picture itself, if it is not the usual one. */
function drawn({ view, isOpening }: ReturnType<typeof useLatest>): string | undefined {
  if (isOpening) return "Opening the picture…";
  if (!view) return "The picture itself could not be opened.";
  return view.isInfrared ? `Infrared colours. ${TEXTS.en.colours}.` : undefined;
}

function shownOn(total: number, still: number, gone = 0): string {
  if (gone === 0) return "The forest stands.";
  const [stands, isGone] = shares([still, gone, total - still - gone]);
  return `It shows ${stands} % of the forest standing, and ${isGone} % gone.`;
}

/** Shares of the forest: seen standing, gone, or not seen at the end of the period. */
export function Land({ agreement }: { agreement: Agreement }) {
  const { kept, lost, unseen } = agreement.outcome;
  const [first, second, third] = shares([kept, lost, unseen]);
  const percents = { kept: first, lost: second, unseen: third };
  const names = { kept: "standing", lost: "gone", unseen: "still to be seen at the\u00a0end" };
  if (agreement.status === "over") names.unseen = "not\u00a0seen";
  return (
    <ul className="shares">
      {Object.entries(names).map(([what, name]) => {
        const pixels = agreement.outcome[what as keyof typeof names];
        if (pixels === 0) return null;
        return (
          <li key={what} className={what} style={{ flexGrow: pixels }}>
            <b>{`${percents[what as keyof typeof names]}\u00a0%`}</b>{" "}
            {`${name}, ${hectares(pixels)}\u00a0ha`}
          </li>
        );
      })}
    </ul>
  );
}

/** Everything that people showed to the contract, the oldest first. */
export function History({ subject, agreement }: Pick<Props, "subject" | "agreement">) {
  const { plots, references, now, informer } = agreement;
  const land = plots.map(({ parcel }) => parcel);
  const steps = stepsOf(agreement, subject);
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

/** One agreement in detail, then all those of the fund. */
export function FundPage({
  world,
  subjects,
  chosen,
}: {
  world: World;
  subjects: Subject[];
  chosen: Subject;
}) {
  const { agreement, problem, refresh } = useAgreement(world, chosen);
  return (
    <main className="fund-page">
      {problem && <p className="problem">{problem}</p>}
      {!agreement && !problem && <p role="status">Reading the agreement on the network…</p>}
      {agreement && (
        <Fund
          key={chosen.id}
          world={world}
          subject={chosen}
          agreement={agreement}
          onSent={refresh}
        />
      )}
      <h2>All your forests</h2>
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
    </main>
  );
}

function Row(props: { world: World; subject: Subject; isChosen: boolean }) {
  const { world, subject, isChosen } = props;
  const { agreement, problem } = useAgreement(world, subject);
  const link = `#fund/${addressOf(subject)}`;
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
  const settlesAt = Math.max(
    ...plots.filter(({ settled }) => !settled).map((plot) => plot.settlesAt),
  );
  if (settlesAt * 1_000 < Date.now()) return "The money can move now";
  const end = date(dayOf(settlesAt));
  if (status === "alert") return `Trees look gone: the village can answer until ${end}`;
  if (today() < String(period[0])) return `Starts on ${date(period[0])}`;
  return `The money moves by ${end}`;
}
