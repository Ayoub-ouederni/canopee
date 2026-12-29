import { useEffect, useState } from "react";
import type { Chosen } from "../App";
import type { Reading, World } from "../lib/world";
import { date, explain, explorer, percent, short, vegetation } from "../lib/words";
import { Contract, OfficialMap } from "./Grids";
import { Sheet } from "./Sheet";

/** The places of the demo, and the day that shows each one best. */
const PLACES: { id: string; label: string; title: string; day: string }[] = [
  { id: "lost", label: "Cleared", title: "Cleared forest", day: "20260822" },
  { id: "standing", label: "Standing", title: "Standing forest", day: "20260822" },
  { id: "cut", label: "Cut this year", title: "Cut this year", day: "20260822" },
  { id: "field", label: "Farm field", title: "Farm field", day: "20240716" },
];
const LABELS = Object.fromEntries(PLACES.map(({ id, label }) => [id, label]));

interface Props {
  world: World;
  chosen: Chosen;
  onChoose(chosen: Chosen): void;
}

export function Look({ world, chosen, onChoose }: Props) {
  const [day, setDay] = useState("20260822");
  const { reading, problem } = useReading(world, day, chosen);

  const visit = (id: string, day: string) => {
    const place = world.place(id);
    setDay(day);
    onChoose({ parcel: world.parcel(place), area: place.area, place: id });
  };

  return (
    <section id="look" className="look">
      <div className="map">
        <div className="places" role="group" aria-label="Places">
          {PLACES.map(({ id, title, day }) => (
            <button key={id} aria-pressed={chosen.place === id} onClick={() => visit(id, day)}>
              {title}
            </button>
          ))}
        </div>
        <Sheet
          world={world}
          chosen={chosen}
          day={day}
          pixels={reading?.pixels}
          labels={LABELS}
          onChoose={onChoose}
        />
        <div className="days" role="group" aria-label="Day of the picture">
          {world.images.map((image) => (
            <button
              key={image.day}
              aria-pressed={image.day === day}
              onClick={() => setDay(image.day)}
            >
              {date(image.day).slice(0, -5)}
              <b>{image.day.slice(0, 4)}</b>
            </button>
          ))}
        </div>
        <p className="source">Drag the square: the contract reads the place that you choose.</p>
      </div>

      <div className="reading">
        <h1>This contract looks at the forest before it pays.</h1>
        <p className="lead">
          A fund locks money for a community. A Stellar contract opens the signed satellite file
          itself, reads the parcel, and pays while the forest stands. Neither side can change the
          answer.
        </p>
        <Result reading={reading} chosen={chosen} day={day} />
        <Source world={world} reading={reading} problem={problem} />
      </div>
    </section>
  );
}

function Result({ reading, chosen, day }: { reading?: Reading; chosen: Chosen; day: string }) {
  if (!reading) return <div className="grids" aria-busy="true" />;
  const { pixels, classes } = reading;
  const { width } = chosen.parcel;
  const total = pixels.length;
  const clear = pixels.filter((pixel) => pixel.clear).length;
  const forest = pixels.filter((pixel) => pixel.clear && pixel.forest).length;
  return (
    <>
      <div className="grids">
        <figure>
          <OfficialMap classes={classes} width={width} />
          <figcaption>
            <b>{classes ? `${vegetation(classes)} %` : "…"}</b> vegetation, says the official land
            map
          </figcaption>
        </figure>
        <figure>
          <Contract
            pixels={pixels}
            width={width}
            column={chosen.parcel.column}
            row={chosen.parcel.row}
          />
          <figcaption>
            {clear * 10 >= total * 9 ? (
              <>
                <b className={forest * 10 >= total * 7 ? "is-forest" : "is-lost"}>
                  {percent(forest, total)} %
                </b>{" "}
                forest, reads the contract
              </>
            ) : (
              <>
                <b>{percent(clear, total)} %</b> visible, reads the contract
              </>
            )}
          </figcaption>
        </figure>
      </div>
      <p className="verdict">{sentence(chosen, day, clear / total, forest / total)}</p>
    </>
  );
}

function sentence(chosen: Chosen, day: string, clear: number, forest: number): string {
  if (clear < 0.9) return "Clouds hide the parcel. The contract refuses to decide.";
  if (chosen.place === "field") {
    return day === "20240716"
      ? "This is a crop. On this one day it passes for a forest, so one picture proves nothing: an agreement needs three, from three different years."
      : "The same field on another day. With three pictures from different years, the contract sees that it never was a forest.";
  }
  if (forest >= 0.7) return "The contract counts a standing forest from 70 % of the pixels.";
  if (chosen.place === "lost" && day >= "20260101") {
    return "Trees stood here in 2021. Today it is pasture, and it is green, so the official map still calls it vegetation. The infrared bands tell the difference.";
  }
  if (chosen.place === "cut" && day >= "20260101") {
    return "Trees still stood here in September 2025. They were cut in 2026.";
  }
  return "With less than 70 % of its pixels in forest, this land would not be paid.";
}

/** Where the numbers come from. */
function Source({
  world,
  reading,
  problem,
}: {
  world: World;
  reading?: Reading;
  problem?: string;
}) {
  const { address } = world.deployment.reader;
  const link = <a href={explorer.contract(address)}>{short(address)}</a>;
  if (reading?.contract) {
    const { milliseconds, instructions } = reading.contract;
    return (
      <p className="source" role="status">
        Read just now by contract {link} on the Stellar test network, in{" "}
        {(milliseconds / 1000).toFixed(1)} s. It used {Math.round(instructions / 1e6)} million
        instructions of the 400 million that one transaction may use.
      </p>
    );
  }
  if (problem) {
    return (
      <p className="source problem" role="status">
        {problem} This is what your browser reads in the same signed file, with the same code as the
        contract.
      </p>
    );
  }
  return (
    <p className="source" role="status">
      Asking contract {link} on the Stellar test network…
    </p>
  );
}

/** Reads a parcel in the browser at once, then asks the contract when the square stops moving. */
function useReading(world: World, day: string, { parcel }: Chosen) {
  const [reading, setReading] = useState<Reading>();
  const [problem, setProblem] = useState<string>();
  const { column, row } = parcel;

  useEffect(() => {
    let current = true;
    const keep =
      <T,>(set: (value: T) => void) =>
      (value: T) =>
        void (current && set(value));
    setProblem(undefined);
    const local = world.look(day, parcel).then(keep(setReading));
    const timer = setTimeout(async () => {
      await local;
      world
        .ask(day, parcel)
        .then(keep(setReading), (error) => keep(setProblem)(explain(error).text));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // The parcel is a new object at each render of the parent; its position is what matters.
  }, [world, day, column, row]);

  return { reading, problem };
}
