import { useState } from "react";
import { withReward } from "../lib/facts";
import { forestOf, latestOf, pendingOf, type Subject } from "../lib/following";
import type { Agreement } from "../lib/game";
import { LANGUAGES, TEXTS, writer, type Language, type Texts, type Writer } from "../lib/languages";
import { alarmOf, proofDays, SMALL, type Shot } from "../lib/scout";
import type { World } from "../lib/world";
import { dayOf, explorer, hectares, short, today } from "../lib/words";
import { LandMap } from "./Plots";
import { Scout } from "./Scout";

interface Props {
  world: World;
  subject: Subject;
  agreement: Agreement;
  language: Language;
  onLanguage(language: Language): void;
  /** Something was sent: the agreement may have changed. */
  onSent(): void;
}

/** The same agreement for the village, on a phone: does the forest stand, what to do, and when. */
export function Village(props: Props) {
  const { world, subject, agreement, language, onLanguage, onSent } = props;
  const [shot, setShot] = useState<Shot>();
  const texts = TEXTS[language];
  const write = writer(language);
  const { status, informer } = agreement;
  const total = forestOf(agreement);
  const isWatched = world.watched.some(({ agreement: id }) => id === agreement.id);
  const latest = latestOf(agreement, subject, true);
  const day = shot?.day ?? latest?.day;
  const { tone, title, sentence, rows, isAsked } = situation(
    agreement,
    isWatched,
    texts,
    write,
    shot,
  );
  const now = withReward(agreement.now, informer);
  const { isDue } = pendingOf(agreement);
  // Once the time is over, no image changes the money any more.
  const later = isDue ? agreement.then : agreement.best;
  return (
    <div className="village-view" lang={language}>
      <div className="languages" role="group" aria-label="Language">
        {LANGUAGES.map(({ id, name }) => (
          <button key={id} aria-pressed={id === language} onClick={() => onLanguage(id)}>
            {name}
          </button>
        ))}
      </div>
      <div className={`state ${tone}`} role="status">
        <h3>{title}</h3>
        <p>{sentence}</p>
      </div>
      {rows.length > 0 && (
        <dl className="todo">
          {rows.map(([what, text]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      )}
      {status !== "over" && !isDue && (
        <Scout
          key={`${agreement.id} ${status}`}
          world={world}
          agreement={agreement}
          texts={texts}
          write={write}
          isAsked={isAsked}
          onShot={setShot}
          onSent={onSent}
        />
      )}
      <figure>
        <LandMap plots={agreement.plots} view={shot?.view ?? latest?.view} isPlain={!!shot} />
        <figcaption className="source">
          {texts.yourForest}, {write.number(hectares(total))} {texts.hectares}
          {day && `. ${texts.photo(write.day(day))}`}
          {shot && `. ${texts.colours}`}
        </figcaption>
      </figure>
      <dl className="sums">
        <div>
          <dt>{texts.received}</dt>
          <dd>
            {write.number(now.village)} <small>{texts.dollars}</small>
          </dd>
        </div>
        {status !== "over" && (
          <div>
            <dt>{isDue ? texts.coming : texts.expected}</dt>
            <dd>
              {write.number(later.village - agreement.now.village)} <small>{texts.dollars}</small>
            </dd>
          </div>
        )}
      </dl>
      <p className="source">
        {texts.invented}{" "}
        <a href={explorer.contract(agreement.contract)}>
          {texts.proof} {short(agreement.contract)}
        </a>
      </p>
    </div>
  );
}

/** Share of the forest that a photo must show standing before the big block gives its date. */
const CLEAR = 0.9;

interface Situation {
  tone: string;
  title: string;
  sentence: string;
  /** The village has to show a photo. */
  isAsked?: boolean;
  /** What to do, and until when. */
  rows: [string, string][];
}

export function situation(
  agreement: Agreement,
  isWatched: boolean,
  texts: Texts,
  write: Writer,
  shot?: Shot,
): Situation {
  const { status, outcome, period, plots, references } = agreement;
  const total = forestOf(agreement);
  const kept = write.share(outcome.kept, total);
  if (status === "over") {
    const tone = outcome.kept === total ? "good" : "closed";
    return { tone, title: texts.over, sentence: texts.kept(kept), rows: [] };
  }
  const { lost, unseen, settlesAt, isDue } = pendingOf(agreement);
  const [first, last] = proofDays(agreement);
  const decide = texts.running(write.day(first), write.day(last));
  const alarm = alarmOf(agreement);
  if (alarm) {
    const [from, to] = (alarm.answer ?? []).map(write.day);
    const answer = from && to ? texts.prove(from, to) : texts.tooLate;
    const found = shot?.use === "answer" ? texts.found : shot?.use && texts.useful;
    const before = texts.left(write.day(dayOf(settlesAt)), timeLeft(settlesAt, texts));
    const rows: [string, string][] = [
      [texts.what, found || answer],
      [texts.before, before],
    ];
    if (unseen > 0) rows.push([texts.rest, decide]);
    return {
      tone: "alert",
      title: texts.alert,
      sentence: texts.alarm(write.day(alarm.day), write.share(lost, total)),
      rows: isDue ? [[texts.when, texts.due]] : rows,
    };
  }
  if (shot && shot.gone > SMALL * shot.total) {
    const sentence = texts.alarm(write.day(shot.day), write.share(shot.gone, shot.total));
    return { tone: "maybe", title: texts.maybe, sentence, rows: [[texts.what, texts.loss]] };
  }
  // The photos that opened the agreement showed a forest. The latest view of the trees counts.
  const count = (pixels: boolean[]) => pixels.filter(Boolean).length;
  const days = plots.flatMap(({ sights, stood }) => [
    ...sights.filter(({ still, gone }) => count(still) > count(gone)).map(({ day }) => day),
    ...stood,
  ]);
  // A photo that clouds half hide does not say that the forest stands.
  if (shot && shot.still >= CLEAR * shot.total) days.push(shot.day);
  const seen = [...references, ...days].sort().at(-1)!;
  const isSeen = outcome.kept > 0;
  const start = String(period[0]);
  const isAsked = !isWatched && !isDue && unseen > 0 && today() >= first;
  const what = shot?.use
    ? texts.useful
    : isAsked
      ? texts.show
      : isWatched && !isDue
        ? texts.nothingRobot
        : texts.nothingToDo;
  const when = isDue
    ? texts.due
    : unseen === 0
      ? texts.paid(write.day(dayOf(settlesAt)))
      : today() < start
        ? texts.soon(write.day(start), write.day(first), write.day(last))
        : decide;
  return {
    tone: status,
    isAsked,
    title: texts.standing,
    sentence: isSeen ? texts.proved(kept) : texts.image(write.day(seen)),
    rows: [
      [texts.what, what],
      [texts.when, when],
    ],
  };
}

function timeLeft(time: number, texts: Texts): string {
  const minutes = Math.max(1, Math.round((time - Date.now() / 1_000) / 60));
  if (minutes < 90) return texts.minutes(minutes);
  if (minutes < 48 * 60) return texts.hours(Math.round(minutes / 60));
  return texts.days(Math.round(minutes / 1_440));
}
