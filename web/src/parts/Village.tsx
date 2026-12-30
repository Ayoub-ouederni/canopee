import { useEffect, useRef, useState } from "react";
import { daysAfter } from "../../../sdk/copernicus.js";
import { ANSWER_DAYS } from "../../../sdk/rule.js";
import type { Agreement } from "../lib/game";
import { forestOf, mapOf, type Subject } from "../lib/following";
import { LANGUAGES, preferred, TEXTS, writer, type Texts } from "../lib/languages";
import { alarmOf, proofDays, scout, send, type News, type Shot } from "../lib/scout";
import type { World } from "../lib/world";
import { dayOf, explain, explorer, hectares, short, today } from "../lib/words";
import { withReward } from "./Money";
import { LandMap } from "./Plots";

interface Props {
  world: World;
  subject: Subject;
  agreement: Agreement;
  /** Something was sent: the agreement may have changed. */
  onSent(): void;
}

/** The same agreement for the village, on a phone: is everything fine, and is there something to do? */
export function Village({ world, subject, agreement, onSent }: Props) {
  const [language, setLanguage] = useState(preferred);
  const texts = TEXTS[language];
  const write = writer(language);
  const { status, outcome, informer } = agreement;
  const total = forestOf(agreement);
  const [title, sentence] = headline(agreement, texts, write);
  const now = withReward(agreement.now, informer);
  const map = mapOf(agreement, subject);
  const isWatched = world.watched.some(({ agreement: id }) => id === agreement.id);
  const tone = status === "over" ? (outcome.kept === total ? "good" : "closed") : status;
  return (
    <div className="village-view" lang={language}>
      <div className="languages" role="group" aria-label="Language">
        {LANGUAGES.map(({ id, name }) => (
          <button key={id} aria-pressed={id === language} onClick={() => setLanguage(id)}>
            {name}
          </button>
        ))}
      </div>
      <h3>
        {texts.yourForest}, {write.number(hectares(total))} {texts.hectares}
      </h3>
      <div className={`state ${tone}`} role="status">
        <h4>{title}</h4>
        <p>{sentence}</p>
      </div>
      <dl className="sums">
        <div>
          <dt>{texts.received}</dt>
          <dd>
            {write.number(now.village)} <small>{texts.dollars}</small>
          </dd>
        </div>
        {status !== "over" && (
          <div>
            <dt>{texts.expected}</dt>
            <dd>
              {write.number(agreement.amount - agreement.advance)} <small>{texts.dollars}</small>
            </dd>
          </div>
        )}
      </dl>
      <LandMap plots={agreement.plots} view={map?.view} />
      {status !== "over" && (
        <>
          <Scout
            key={`${agreement.id} ${status}`}
            world={world}
            agreement={agreement}
            texts={texts}
            write={write}
            onSent={onSent}
          />
          {isWatched && status !== "alert" && <p>{texts.robot}</p>}
        </>
      )}
      <p className="source">
        {texts.proof}{" "}
        <a href={explorer.contract(agreement.contract)}>{short(agreement.contract)}</a>.{" "}
        {texts.invented}
      </p>
    </div>
  );
}

type Writer = ReturnType<typeof writer>;

function headline(agreement: Agreement, texts: Texts, write: Writer): [string, string] {
  const { status, outcome, period, plots } = agreement;
  const total = forestOf(agreement);
  const kept = write.share(outcome.kept, total);
  if (status === "over") return texts.over(kept);
  const open = plots.filter(({ settled }) => !settled);
  const settlesAt = Math.max(...open.map((plot) => plot.settlesAt));
  const alarm = alarmOf(agreement);
  if (alarm) {
    const lost = write.share(outcome.lost, total);
    const [first, last] = [daysAfter(alarm, 1), daysAfter(alarm, ANSWER_DAYS)].map(write.day);
    const minutes = Math.max(1, Math.round((settlesAt - Date.now() / 1_000) / 60));
    const left =
      minutes < 90
        ? texts.minutes(minutes)
        : minutes < 48 * 60
          ? texts.hours(Math.round(minutes / 60))
          : texts.days(Math.round(minutes / 1_440));
    return texts.alert(write.day(alarm), lost, first!, last!, left);
  }
  if (outcome.kept > 0) return texts.proved(kept, write.day(dayOf(settlesAt)));
  const [start, end] = period.map(String) as [string, string];
  if (today() < start) return texts.soon(write.day(start), write.day(end));
  const [first, last] = proofDays(agreement);
  return texts.running(write.day(first), write.day(last));
}

interface ScoutProps {
  world: World;
  agreement: Agreement;
  texts: Texts;
  write: Writer;
  onSent(): void;
}

/** A button that looks at the forest from space, and sends the photo if it helps. */
function Scout({ world, agreement, texts, write, onSent }: ScoutProps) {
  const [news, setNews] = useState<News[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [transaction, setTransaction] = useState<string>();
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => void (isHere.current = false);
  }, []);

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    await job().catch((error) => setProblem(explain(error).text));
    setBusy(false);
  };
  const look = () =>
    run(async () => {
      setNews([]);
      setTransaction(undefined);
      for await (const one of scout(world, agreement)) {
        if (!isHere.current) return;
        // Each photo replaces what was said while it was opened.
        setNews((news) => [...news.filter(({ kind }) => kind === "cloudy"), one]);
      }
    });
  const share = (shot: Shot) =>
    run(async () => {
      setTransaction(await send(world, agreement, shot));
      onSent();
    });

  const shot = news.flatMap((one) => (one.kind === "shot" ? one.shot : []))[0];
  return (
    <div className="scout" aria-live="polite">
      {news.map((one) => (
        <p key={"day" in one ? one.day : one.kind}>{tell(one, texts, write)}</p>
      ))}
      {shot && !shot.isUseful && (
        <p>
          {shot.gone > shot.still ? texts.loss : texts.tooEarly(write.day(proofDays(agreement)[0]))}
        </p>
      )}
      {shot?.isUseful && !transaction && (
        <button className="main" disabled={busy} onClick={() => share(shot)}>
          {busy ? texts.sending : texts.send}
        </button>
      )}
      {transaction && (
        <p>
          <b className="is-forest">{texts.sent}</b>{" "}
          <a href={explorer.transaction(transaction)}>{texts.proof}</a>
        </p>
      )}
      {problem && <p className="problem">{problem}</p>}
      {!shot && (
        <>
          <button className="main" disabled={busy} onClick={look}>
            {agreement.status === "alert" ? texts.answer : texts.look}
          </button>
          <small>{texts.weight}</small>
        </>
      )}
    </div>
  );
}

function tell(news: News, texts: Texts, write: Writer): string {
  switch (news.kind) {
    case "searching":
      return texts.searching;
    case "opening":
      return texts.opening(write.day(news.day));
    case "cloudy":
      return texts.cloudy(write.day(news.day));
    case "nothing":
      return texts.nothing(write.day(news.since));
    case "shot": {
      const { day, still, gone, total } = news.shot;
      const [stands, isGone, isHidden] = [still, gone, total - still - gone].map((count) =>
        write.share(count, total),
      );
      const hidden = still + gone < total ? isHidden : undefined;
      return texts.shown(write.day(day), stands!, isGone!, hidden);
    }
  }
}
