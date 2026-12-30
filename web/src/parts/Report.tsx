import type { ReactNode } from "react";
import { withReward } from "../lib/facts";
import {
  describe,
  forestOf,
  pendingOf,
  stepsOf,
  useAgreement,
  useLatest,
  type Subject,
  type Told,
} from "../lib/following";
import type { Agreement } from "../lib/game";
import { alarmOf, proofDays } from "../lib/scout";
import type { View, World } from "../lib/world";
import { date, dayOf, dollars, explorer, hectares, shares, today } from "../lib/words";
import { Land, legend } from "./Fund";
import { LandMap } from "./Plots";

/** One printed page for those who gave the money to the fund. */
export function ReportPage({ world, subject }: { world: World; subject: Subject }) {
  const { agreement, problem } = useAgreement(world, subject);
  return (
    <main className="report-page">
      {problem && <p className="problem">{problem}</p>}
      {!agreement && !problem && <p role="status">Reading the agreement on the network…</p>}
      {agreement && (
        <>
          <div className="print">
            <button className="main" onClick={() => print()}>
              Print, or save as a PDF
            </button>
            <p>One page of paper, for the people who gave the money.</p>
          </div>
          <Report world={world} subject={subject} agreement={agreement} />
        </>
      )}
    </main>
  );
}

interface ReportProps {
  world: World;
  subject: Subject;
  agreement: Agreement;
}

function Report({ world, subject, agreement }: ReportProps) {
  const { plots, references, period, now, informer, advance, status, amount, bounty, hasRadar } =
    agreement;
  const { parcel } = plots[0]!;
  // The last photo that opened the agreement, among those that this page can draw.
  const before = references
    .map((day) => ({ day, view: subject.view(day, parcel) }))
    .findLast(({ view }) => view);
  const latest = useLatest(world, subject, agreement);
  // Without anything shown at the end, the latest photo is the one from before.
  const after = latest.still === undefined ? undefined : latest;
  const { village, fund, reporters, locked } = withReward(now, informer);
  const [first, last] = proofDays(agreement).map(date);
  const steps = stepsOf(agreement, subject);
  return (
    <article className={steps.length > 5 ? "report long" : "report"}>
      <header>
        <p>Report for donors, {date(today())}</p>
        <h1>{describe(agreement)}</h1>
        <p className="verdict">{summary(agreement)}</p>
      </header>
      <div className="before-after">
        <Picture agreement={agreement} title="Before" day={before?.day} view={before?.view} isPlain>
          The forest before the agreement.
        </Picture>
        <Picture
          agreement={agreement}
          title="After"
          day={after?.day}
          view={after?.view}
          missing={after && (after.isOpening ? "opening the photo…" : "picture not available")}
        >
          {after
            ? `${after.view?.isInfrared ? "In infrared. " : ""}${legend(agreement)}`
            : status === "over"
              ? plots.some(({ stood }) => stood.length > 0)
                ? "No photo was needed: the radar saw the forest through the clouds."
                : "No image showed the forest at the end."
              : `No image was needed so far. Those that decide are taken between ${first} and ${last}.`}
        </Picture>
      </div>
      <Land agreement={agreement} />
      <dl className="sums">
        <Sum title="Given by the fund" sum={amount + bounty} />
        <Sum title="Received by the village" sum={village} />
        {locked > 0 && <Sum title="Still locked" sum={locked} />}
        {fund > 0 && <Sum title="Back to the fund" sum={fund} />}
        {reporters > 0 && <Sum title="Reward for the proof of loss" sum={reporters} />}
      </dl>
      <section>
        <h2>What happened, and the public proof</h2>
        <ol>
          {steps.map((step, i) => (
            <li key={i}>
              <span>{tell(step, agreement)}</span>
              <Proof {...step} agreement={agreement} />
            </li>
          ))}
        </ol>
      </section>
      <footer>
        <p>
          The agreement runs from {date(period[0])} to {date(period[1])}. The village got{" "}
          {dollars(advance)} of its dollars in advance, and keeps them. The photos come from the
          European satellite Sentinel-2{hasRadar && ", and the radar from Sentinel-1"}. A public
          contract checks their signature, reads them by itself and sends the money: neither the
          fund nor the village can change its answer. It sees cuts of a few hectares, not a few
          missing trees, and nobody checked it on the ground.
        </p>
        <p>
          <b>
            This is a demonstration: the agreement is invented and replayed on real images of a real
            place, with play dollars on a test network.
          </b>{" "}
          Contains modified Copernicus Sentinel data 2019–2026.
        </p>
      </footer>
    </article>
  );
}

function summary(agreement: Agreement): string {
  const { status, outcome, now, informer } = agreement;
  const total = forestOf(agreement);
  const [kept, lost] = shares([outcome.kept, outcome.lost, outcome.unseen]);
  if (status === "over") {
    const { village, fund } = withReward(now, informer);
    const back = fund > 0 ? `, and ${dollars(fund)} came back to the fund` : "";
    return `${kept} % of the forest was seen standing at the end, ${hectares(outcome.kept)} hectares of ${hectares(total)}. The village received ${dollars(village)} dollars${back}.`;
  }
  const { settlesAt, isDue } = pendingOf(agreement);
  const end = date(dayOf(settlesAt));
  const when = isDue ? "can move now" : `moves by ${end}`;
  const alarm = alarmOf(agreement);
  if (alarm) {
    const { days, day, answer } = alarm;
    const photos = days.length > 1 ? `${days.length} photos, one of them of` : "the photo of";
    const chance = answer && !isDue ? " The village can still answer with another image." : "";
    return `On ${photos} ${date(day)}, trees look gone on ${lost} % of the forest.${chance} The rest of the money ${when}.`;
  }
  if (outcome.kept > 0) {
    return `${kept} % of the forest was already seen standing at the end${lost ? `, and ${lost} % is gone` : ", and no loss is known"}. The rest of the money ${when}.`;
  }
  if (isDue) return "No image showed the forest at the end. The money can move now.";
  return `No loss is known. ${dollars(now.locked)} dollars are locked, and nobody can take them. They move by ${end}, after an image shows whether the forest still stands.`;
}

interface PictureProps {
  agreement: Agreement;
  title: string;
  day?: string;
  view?: View;
  isPlain?: boolean;
  /** What to write instead of the picture. */
  missing?: string;
  children: ReactNode;
}

function Picture(props: PictureProps) {
  const { agreement, title, day, view, isPlain, missing = "no photo yet", children } = props;
  return (
    <figure>
      {view ? (
        <LandMap plots={agreement.plots} view={view} isPlain={isPlain} />
      ) : (
        <div className="landmap no-photo">{missing}</div>
      )}
      <figcaption>
        <b>{day ? `${title}: ${date(day)}` : title}.</b> {children}
      </figcaption>
    </figure>
  );
}

function Sum({ title, sum }: { title: string; sum: number }) {
  return (
    <div>
      <dt>{title}</dt>
      <dd>
        {dollars(sum)} <small>dollars</small>
      </dd>
    </div>
  );
}

function tell({ kind, who, plot, day }: Told, agreement: Agreement) {
  const { createdAt, plots, amount, bounty } = agreement;
  const where = plots.length > 1 && plot !== undefined ? ` of parcel ${plot + 1}` : "";
  const by = who ? `, shown by the ${who}` : "";
  switch (kind) {
    case "create":
      return `${date(dayOf(createdAt))}: ${dollars(amount + bounty)} dollars are locked`;
    case "photo": {
      const sight = plots[plot ?? 0]!.sights.find((sight) => sight.day === day);
      const count = (pixels: boolean[] = []) => pixels.filter(Boolean).length;
      const [still, gone] = [count(sight?.still), count(sight?.gone)];
      const [stands, isGone] = shares([still, gone, forestOf(agreement) - still - gone]);
      const shown = isGone ? `${stands} % of the forest stands, ${isGone} % is gone` : "it stands";
      return `Photo of ${date(day!)}${where}${by}: ${shown}`;
    }
    case "radar":
      return `Radar images${where}${day ? ` from ${date(day)}` : ""}, through the clouds: it stands`;
    default:
      return "The contract sends the money";
  }
}

/** The whole address, because nobody can click on paper. */
function Proof({ transaction, agreement }: Told & { agreement: Agreement }) {
  const address = transaction
    ? explorer.transaction(transaction)
    : explorer.contract(agreement.contract);
  return <a href={address}>{address.replace("https://", "")}</a>;
}
