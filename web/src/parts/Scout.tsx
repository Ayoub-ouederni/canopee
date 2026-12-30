import { useEffect, useRef, useState } from "react";
import type { Agreement } from "../lib/game";
import type { Texts, Writer } from "../lib/languages";
import { proofDays, scout, send, SMALL, type News, type Shot } from "../lib/scout";
import { explain, explorer, shares } from "../lib/words";
import type { World } from "../lib/world";

interface Props {
  world: World;
  agreement: Agreement;
  texts: Texts;
  write: Writer;
  /** Words of the button, if they are not those of the village. */
  label?: string;
  /** The village has to bring a photo: the button is the thing to do. */
  isAsked?: boolean;
  /** The land was found on a photo: the map can show it. */
  onShot(shot?: Shot): void;
  /** Something was sent: the agreement may have changed. */
  onSent(): void;
}

/** A button that looks at the forest from space, and sends the photo if it helps. */
export function Scout(props: Props) {
  const { world, agreement, texts, write, label, isAsked, onShot, onSent } = props;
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
    await job().catch((error) => setProblem(texts.problem ?? explain(error).text));
    setBusy(false);
  };
  const look = () =>
    run(async () => {
      setNews([]);
      onShot();
      setTransaction(undefined);
      for await (const one of scout(world, agreement)) {
        if (!isHere.current) return;
        // Each photo replaces what was said while it was opened.
        setNews((news) => [...news.filter(({ kind }) => kind === "cloudy"), one]);
        if (one.kind === "shot") onShot(one.shot);
      }
    });
  const share = (shot: Shot) =>
    run(async () => {
      setTransaction(await send(world, agreement, shot));
      onSent();
    });

  const shot = news.flatMap((one) => (one.kind === "shot" ? one.shot : []))[0];
  const isAlert = agreement.status === "alert";
  const advice = shot && !shot.use && adviceOn(shot);
  function adviceOn({ gone, total }: Shot): string | undefined {
    if (isAlert) return texts.noAnswer;
    // The page says more about a large loss above this button.
    if (gone > SMALL * total) return label ? texts.loss : undefined;
    return gone > 0 ? texts.smallLoss : texts.tooEarly(write.day(proofDays(agreement)[0]));
  }
  return (
    <div className="scout" aria-live="polite">
      {news.map((one) => (
        <p key={"day" in one ? one.day : one.kind}>{tell(one, texts, write)}</p>
      ))}
      {advice && <p>{advice}</p>}
      {shot?.use && !transaction && (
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
          <button className={isAlert || isAsked ? "main" : ""} disabled={busy} onClick={look}>
            {label ?? (isAlert ? texts.answer : texts.look)}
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
      const [stands, isGone, isHidden] = shares([still, gone, total - still - gone]).map(
        (percent) => write.share(percent, 100),
      );
      const hidden = still + gone < total ? isHidden : undefined;
      return texts.shown(write.day(day), stands!, isGone!, hidden);
    }
  }
}
