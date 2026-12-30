import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Anywhere } from "./parts/Anywhere";
import { Cheats } from "./parts/Cheats";
import { Follow } from "./parts/Follow";
import { FundPage } from "./parts/Fund";
import { Look } from "./parts/Look";
import { Method } from "./parts/Method";
import { Play } from "./parts/Play";
import { Rain } from "./parts/Rain";
import { Village } from "./parts/Village";
import { subjectsOf, useAgreement, type Subject } from "./lib/following";
import type { Played } from "./lib/game";
import { World, type Parcel } from "./lib/world";

/** A parcel of the map, and the demo place that it comes from if nobody moved it. */
export interface Chosen {
  parcel: Parcel;
  area: string;
  place?: string;
}

/** Which screen the address asks for: `#fund/<agreement>/<contract>`, `#village/…`, or a section. */
interface Route {
  screen?: "fund" | "village";
  id?: string;
  copy?: string;
}

function readRoute(): Route {
  const [screen, id, copy] = location.hash.slice(1).split("/");
  return screen === "fund" || screen === "village" ? { screen, id, copy } : {};
}

export function App() {
  const [world, setWorld] = useState<World>();
  const [failure, setFailure] = useState<string>();
  const [chosen, setChosen] = useState<Chosen>();
  const [played, setPlayed] = useState<Played>();
  const [route, setRoute] = useState(readRoute);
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
  }, [screen, !world]);

  const subjects = useMemo(() => (world ? subjectsOf(world, played) : []), [world, played]);
  const subject = useMemo((): Subject | undefined => {
    if (!world) return undefined;
    const known = subjects.find((subject) => (id ? subject.id === id : true));
    // Anyone can open the screen of any agreement, from its address.
    const view: Subject["view"] = (day, parcel) => world.view(day, parcel);
    return known ?? { id: id!, copy, title: "This agreement", view };
  }, [world, subjects, id, copy]);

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
            <a href={`#${played?.id === id ? "play" : "follow"}`}>Back</a>
            <a href={location.hash.replace("village", "fund")} aria-current={screen === "fund"}>
              The fund
            </a>
            <a href={location.hash.replace("fund", "village")} aria-current={screen === "village"}>
              The village
            </a>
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
        <span className="network">Stellar test network</span>
      </header>
      {world && chosen ? (
        // An agreement that is being played goes on behind the other screens.
        <main hidden={!!screen}>
          <Look world={world} chosen={chosen} onChoose={setChosen} />
          <Rain world={world} />
          <Play world={world} chosen={chosen} onFollow={follow} />
          <Anywhere world={world} onFollow={follow} />
          <Cheats world={world} />
          <Follow world={world} subjects={subjects} />
          <Method world={world} />
        </main>
      ) : (
        waiting
      )}
      {world && subject && screen === "fund" && (
        <FundPage world={world} subjects={subjects} chosen={subject} />
      )}
      {world && subject && screen === "village" && (
        <VillagePage key={subject.id} world={world} subject={subject} />
      )}
      <footer>
        <p>Contains modified Copernicus Sentinel data 2019–2026.</p>
        <p>
          The agreements shown here are invented and replayed on real images, with play money. No
          fund and no village takes part in this demo.
        </p>
      </footer>
    </>
  );
}

function VillagePage({ world, subject }: { world: World; subject: Subject }) {
  const { agreement, problem, refresh } = useAgreement(world, subject);
  return (
    <main className="village-page">
      {problem && <p className="problem">{problem}</p>}
      {!agreement && !problem && <p role="status">Reading the agreement on the network…</p>}
      {agreement && (
        <Village world={world} subject={subject} agreement={agreement} onSent={refresh} />
      )}
    </main>
  );
}
