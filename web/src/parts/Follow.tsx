import { useEffect, useState } from "react";
import { useAgreement, type Subject } from "../lib/following";
import type { Language } from "../lib/languages";
import type { World } from "../lib/world";
import { Fund } from "./Fund";
import { Village } from "./Village";

interface Props {
  world: World;
  subjects: Subject[];
  language: Language;
  onLanguage(language: Language): void;
}

/** One agreement on two screens: the one of the fund, and the phone of the village. */
export function Follow({ world, subjects, language, onLanguage }: Props) {
  const own = subjects.find(({ copy }) => copy);
  const [id, setId] = useState(subjects.at(-1)!.id);
  useEffect(() => {
    if (own) setId(own.id);
  }, [own?.id]);
  const subject = subjects.find((subject) => subject.id === id) ?? subjects[0]!;
  const { agreement, problem, refresh } = useAgreement(world, subject);
  const link = [subject.id, subject.copy].filter(Boolean).join("/");
  return (
    <section id="follow">
      <div className="intro">
        <h2>Two people watch the same forest</h2>
        <p className="lead">
          The fund asks: where is my money, and what proves it? The village asks: is everything
          fine, and do I have to do something? The same contract answers both.
        </p>
        <p>
          Every day, a robot looks at the new photos of the agreements that run now, for free, and
          sends those that count. Anyone can run the same robot.
        </p>
      </div>
      <div className="body">
        <div className="places" role="group" aria-label="Agreements">
          {subjects.map((other) => (
            <button key={other.id} aria-pressed={other === subject} onClick={() => setId(other.id)}>
              {other.title}
            </button>
          ))}
        </div>
        {problem && <p className="problem">{problem}</p>}
        {!agreement && !problem && <p role="status">Reading the agreement on the network…</p>}
        {agreement && (
          <div className="two">
            <div>
              <p className="screen-name">
                The fund <a href={`#fund/${link}`}>Open this screen</a>
              </p>
              <Fund
                key={subject.id}
                world={world}
                subject={subject}
                agreement={agreement}
                onSent={refresh}
              />
            </div>
            <div>
              <p className="screen-name">
                The village <a href={`#village/${link}`}>Open this screen</a>
              </p>
              <div className="phone">
                <Village
                  key={subject.id}
                  world={world}
                  subject={subject}
                  agreement={agreement}
                  language={language}
                  onLanguage={onLanguage}
                  onSent={refresh}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
