import { useEffect, useState } from "react";
import { Anywhere } from "./parts/Anywhere";
import { Cheats } from "./parts/Cheats";
import { Follow } from "./parts/Follow";
import { Look } from "./parts/Look";
import { Method } from "./parts/Method";
import { Play } from "./parts/Play";
import type { Played } from "./lib/game";
import { World, type Parcel } from "./lib/world";

/** A parcel of the map, and the demo place that it comes from if nobody moved it. */
export interface Chosen {
  parcel: Parcel;
  area: string;
  place?: string;
}

export function App() {
  const [world, setWorld] = useState<World>();
  const [failure, setFailure] = useState<string>();
  const [chosen, setChosen] = useState<Chosen>();
  const [played, setPlayed] = useState<Played>();

  useEffect(() => {
    World.load().then(
      (world) => {
        const lost = world.place("lost");
        setWorld(world);
        setChosen({ parcel: world.parcel(lost), area: lost.area, place: lost.id });
      },
      (error) => setFailure(String(error.message)),
    );
  }, []);

  return (
    <>
      <header className="top">
        <a className="name" href="#look">
          Canopée
        </a>
        <nav aria-label="Sections">
          <a href="#look">Look</a>
          <a href="#play">Play</a>
          <a href="#cheat">Cheat</a>
          <a href="#follow">Follow the money</a>
          <a href="#anywhere">Your forest</a>
          <a href="#method">How it knows</a>
        </nav>
        <span className="network">Stellar test network</span>
      </header>
      {world && chosen ? (
        <main>
          <Look world={world} chosen={chosen} onChoose={setChosen} />
          <Play
            world={world}
            chosen={chosen}
            onFollow={(played) => {
              setPlayed(played);
              location.hash = "follow";
            }}
          />
          <Cheats world={world} />
          <Follow world={world} own={played} />
          <Anywhere world={world} />
          <Method world={world} />
        </main>
      ) : (
        <main className="opening">
          {failure
            ? `The page could not load its data: ${failure}`
            : "Opening the satellite files…"}
        </main>
      )}
      <footer>
        <p>Contains modified Copernicus Sentinel data 2019–2026.</p>
        <p>
          The agreements shown here are invented and replayed on real pictures, with play money. No
          fund and no village takes part in this demo.
        </p>
      </footer>
    </>
  );
}
