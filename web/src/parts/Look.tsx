import { useState } from "react";
import type { Chosen } from "../App";
import { middle } from "../../../sdk/place.js";
import type { World } from "../lib/world";
import { coordinates, date } from "../lib/words";
import { Result, Source, useReading } from "./Reading";
import { Sheet } from "./Sheet";

/** The places of the demo, and the day that shows each one best. */
const PLACES: { id: string; label: string; title: string; day: string }[] = [
  { id: "lost", label: "Cleared", title: "Cleared forest", day: "20260822" },
  { id: "standing", label: "Standing", title: "Standing forest", day: "20260822" },
  { id: "cut", label: "Cut this year", title: "Cut this year", day: "20260822" },
  { id: "field", label: "Farm field", title: "Farm field", day: "20240716" },
  { id: "haze", label: "Hazy", title: "Hazy day", day: "20260716" },
];
const LABELS = Object.fromEntries(PLACES.map(({ id, label }) => [id, label]));

interface Props {
  world: World;
  chosen: Chosen;
  onChoose(chosen: Chosen): void;
}

export function Look({ world, chosen, onChoose }: Props) {
  const [day, setDay] = useState("20260822");
  const answer = useReading(world, world.open(day), chosen.parcel);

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
          area={world.area(chosen.area)}
          image={world.background(chosen.area, day)}
          parcel={chosen.parcel}
          pixels={answer.reading?.pixels}
          places={world.places.filter((place) => place.area === chosen.area)}
          labels={LABELS}
          onMove={(parcel, place) => onChoose({ parcel, area: chosen.area, place })}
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
        <p className="source">
          Rondônia, Brazil, {coordinates(middle(chosen.parcel))}. The square is 540 m wide. Drag it:
          the contract reads the place that you choose.
        </p>
      </div>

      <div className="reading">
        <h1>This contract looks at the forest before it pays.</h1>
        <p className="lead">
          A fund locks money for a community. A Stellar contract opens the signed satellite file
          itself, reads the parcel, and pays while the forest stands. Neither side can change the
          answer.
        </p>
        <Result reading={answer.reading} parcel={chosen.parcel}>
          {(clear, forest) => sentence(chosen, day, clear, forest)}
        </Result>
        <Source world={world} {...answer} />
      </div>
    </section>
  );
}

function sentence(chosen: Chosen, day: string, clear: number, forest: number): string {
  if (chosen.place === "haze" && day === "20260716") {
    return "Haze hides a real forest, and the contract is fooled for one day. That is why one picture never takes the money away: it only freezes it. The picture of 31 July shows the whole forest.";
  }
  if (clear < 0.9)
    return "Clouds cover this land. The contract does not guess: it gives no answer.";
  if (chosen.place === "field") {
    return day === "20240716"
      ? "This is a crop. On this one day it passes for a forest, so one picture proves nothing: an agreement needs three, from three different years."
      : "The same field on another day. With three pictures from different years, the contract sees that it never was a forest.";
  }
  if (forest >= 0.7) return "The contract counts a standing forest from 70 % of the pixels.";
  if (chosen.place === "lost" && day >= "20260101") {
    return "Trees stood here in 2021. Today it is pasture. That is green too, so the map delivered with the picture calls it vegetation. The infrared bands tell the difference.";
  }
  if (chosen.place === "cut" && day >= "20260101") {
    return "Trees still stood here in September 2025. They were cut in 2026.";
  }
  return "Less than 70 % of this land is forest, so the contract would not pay for it.";
}
