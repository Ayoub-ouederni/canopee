import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Anywhere } from "./parts/Anywhere";
import { Cheats } from "./parts/Cheats";
import { Follow } from "./parts/Follow";
import { FundPage } from "./parts/Fund";
import { Look } from "./parts/Look";
import { Method } from "./parts/Method";
import { Play } from "./parts/Play";
import { Rain } from "./parts/Rain";
import { ReportPage } from "./parts/Report";
import { Village } from "./parts/Village";
import { subjectsOf, useAgreement, type Subject } from "./lib/following";
import type { Played } from "./lib/game";
import { preferred, TEXTS, type Language } from "./lib/languages";
import { World, type Parcel } from "./lib/world";

/** A parcel of the map, and the demo place that it comes from if nobody moved it. */
export interface Chosen {
  parcel: Parcel;
  area: string;
  place?: string;
}

const SCREENS = ["fund", "village", "report"] as const;
type Screen = (typeof SCREENS)[number];

/** Which screen the address asks for: `#fund/<agreement>/<contract>`, `#village/…`, or a section. */
interface Route {
  screen?: Screen;
  id?: string;
  copy?: string;
}

function readRoute(): Route {
  const [name, id, copy] = location.hash.slice(1).split("/");
  const screen = SCREENS.find((screen) => screen === name);
  return screen ? { screen, id, copy } : {};
}

export function App() {
  const [world, setWorld] = useState<World>();
  const [failure, setFailure] = useState<string>();
  const [chosen, setChosen] = useState<Chosen>();
  const [played, setPlayed] = useState<Played>();
  const [route, setRoute] = useState(readRoute);
  const [language, setLanguage] = useState<Language>(preferred);
  const { screen, id, copy } = route;

  useEffect(() => {
    World.load().then(
      (world) => {
        const lost = world.place("lost");
        setWorld(world);
        setChosen({ parcel: world.parcel(lost), area: lost.area, place: lost.id });
      },
      (error) => setFailure(String(error.message)),
    );
    const change = () => setRoute(readRoute());
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  // The page was hidden when the browser looked for the section of the address.
  useLayoutEffect(() => {
    if (screen) window.scrollTo(0, 0);
    else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [screen, id, !world]);

  const subjects = useMemo(() => (world ? subjectsOf(world, played) : []), [world, played]);
  const subject = useMemo((): Subject | undefined => {
    if (!world) return undefined;
    const known = subjects.find((subject) => (id ? subject.id === id : true));
    // Anyone can open the screen of any agreement, from its address.
    const view: Subject["view"] = (day, parcel) => world.view(day, parcel);
    return known ?? { id: id!, copy, title: "This agreement", view };
  }, [world, subjects, id, copy]);

  /** The village reads the whole page in its language. The others are in English. */
  const texts = TEXTS[screen === "village" ? language : "en"];
  const to = (screen: Screen) => `#${[screen, id, copy].filter(Boolean).join("/")}`;

  const follow = ({ id, contract, ...rest }: Played, screen: "fund" | "village") => {
    setPlayed({ id, contract, ...rest });
    location.hash = `${screen}/${id}/${contract}`;
  };

  const waiting = (
    <main className="opening">
      {failure ? `The page could not load its data: ${failure}` : "Opening the satellite files…"}
    </main>
  );
  return (
    <>
      <header className="top">
        <a className="name" href="#look">
          Canopée
        </a>
        {screen ? (
          <nav aria-label="Screens">
            <a href={`#${played?.id === id ? "play" : "follow"}`}>{texts.back}</a>
            <a href={to("fund")} aria-current={screen === "fund"}>
              {texts.fund}
            </a>
            <a href={to("village")} aria-current={screen === "village"}>
              {texts.village}
            </a>
            {screen !== "village" && (
              <a href={to("report")} aria-current={screen === "report"}>
                Donors
              </a>
            )}
          </nav>
        ) : (
          <nav aria-label="Sections">
            <a href="#look">Look</a>
            <a href="#rain">Clouds</a>
            <a href="#play">Play</a>
            <a href="#anywhere">Your forest</a>
            <a href="#cheat">Cheat</a>
            <a href="#follow">Fund and village</a>
            <a href="#method">How it knows</a>
          </nav>
        )}
        <span className="network">Stellar test network, play money</span>
      </header>
      {world && chosen ? (
        // An agreement that is being played goes on behind the other screens.
        <main hidden={!!screen}>
          <Look world={world} chosen={chosen} onChoose={setChosen} />
          <Rain world={world} />
          <Play world={world} chosen={chosen} onFollow={follow} />
          <Anywhere world={world} onFollow={follow} />
          <Cheats world={world} />
          <Follow world={world} subjects={subjects} language={language} onLanguage={setLanguage} />
          <Method world={world} />
        </main>
      ) : (
        waiting
      )}
      {world && subject && screen === "fund" && (
        <FundPage world={world} subjects={subjects} chosen={subject} />
      )}
      {world && subject && screen === "village" && (
        <VillagePage
          key={subject.id}
          world={world}
          subject={subject}
          language={language}
          onLanguage={setLanguage}
        />
      )}
      {world && subject && screen === "report" && <ReportPage world={world} subject={subject} />}
      <footer className="end" lang={screen === "village" ? language : "en"}>
        <p>{texts.credit}</p>
        {screen !== "village" && (
          <p>
            The agreements shown here are invented and replayed on real images, with play money. No
            fund and no village takes part in this demo.
          </p>
        )}
      </footer>
    </>
  );
}

interface VillagePageProps {
  world: World;
  subject: Subject;
  language: Language;
  onLanguage(language: Language): void;
}

function VillagePage({ world, subject, language, onLanguage }: VillagePageProps) {
  const { agreement, problem, refresh } = useAgreement(world, subject);
  return (
    <main className="village-page">
      {problem && <p className="problem">{TEXTS[language].problem ?? problem}</p>}
      {!agreement && !problem && <p role="status">{TEXTS[language].reading}</p>}
      {agreement && (
        <Village
          world={world}
          subject={subject}
          agreement={agreement}
          language={language}
          onLanguage={onLanguage}
          onSent={refresh}
        />
      )}
    </main>
  );
}
