import { useState } from "react";
import type { Chosen } from "../App";
import { middle } from "../../../sdk/place.js";
import type { World } from "../lib/world";
import { coordinates, date } from "../lib/words";
import { Result, useReading } from "./Reading";
import { Sheet } from "./Sheet";

/** The places of the demo, and the day that shows each one best. */
const PLACES: { id: string; label: string; title: string; day: string }[] = [
  { id: "lost", label: "Cleared", title: "Cleared forest", day: "20260822" },
  { id: "standing", label: "Standing", title: "Standing forest", day: "20260822" },
  { id: "cut", label: "Cut this year", title: "Cut this year", day: "20260822" },
  { id: "field", label: "Farm field", title: "Farm field", day: "20240716" },
  { id: "haze", label: "Hazy", title: "Hazy day", day: "20260716" },
  { id: "rain", label: "Standing", title: "Rainy season", day: "20260117" },
];
const LABELS: Record<string, string> = {
  ...Object.fromEntries(PLACES.map(({ id, label }) => [id, label])),
  clearing: "Cleared in 2025",
};
const REGIONS: Record<string, string> = { "20LKP": "Rondônia", "22MDB": "Pará" };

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
        <div className="days" role="group" aria-label="Day of the photo">
          {world.days(chosen.parcel.tile).map((other) => (
            <button key={other} aria-pressed={other === day} onClick={() => setDay(other)}>
              {date(other).slice(0, -5)}
              <b>{other.slice(0, 4)}</b>
            </button>
          ))}
        </div>
        <p className="source">
          {REGIONS[chosen.parcel.tile]}, Brazil, {coordinates(middle(chosen.parcel))}. The square is
          540 m wide. Drag it: the contract reads the place that you choose.
        </p>
      </div>

      <div className="reading">
        <h1>This contract looks at the forest before it pays.</h1>
        <p className="lead">
          A fund locks money for a community. No oracle and no judge: a Stellar contract checks the
          signature of the satellite file, decodes its pixels, and pays for the part of the forest
          that still stands at the end.
        </p>
        <Result world={world} answer={answer} parcel={chosen.parcel}>
          {(clear, forest) => <Sentence chosen={chosen} day={day} clear={clear} forest={forest} />}
        </Result>
      </div>
    </section>
  );
}

interface SentenceProps {
  chosen: Chosen;
  day: string;
  /** Shares of the land that the contract sees, and that look like a dense forest. */
  clear: number;
  forest: number;
}

function Sentence({ chosen: { place, area }, day, clear, forest }: SentenceProps) {
  if (place === "haze" && day === "20260716") {
    return "Haze hides a real forest, and the contract is fooled for one day. That is why one photo never takes the money away at once: a photo of the next 30 days can answer. The one of 31 July shows the whole forest.";
  }
  if (clear < 0.1 && area === "east") {
    return (
      <>
        The rainy season: clouds for months. The contract does not guess what is under them, but it
        can also read a satellite that <a href="#rain">sees through clouds</a>.
      </>
    );
  }
  if (clear < 0.9)
    return "Clouds or shadows hide a part of this land. The contract does not guess: hidden pixels do not count.";
  if (place === "field") {
    return day === "20240716"
      ? "This is a crop. On this one day it passes for a forest, so one photo proves nothing: an agreement needs three, from three different years."
      : "The same field on another day. With photos from three different years, the contract sees that it never was a forest.";
  }
  if (forest >= 0.9)
    return "A dense forest. An agreement remembers how each pixel looks on three older photos, and pays for the pixels that did not change.";
  if (place === "lost" && day >= "20260101") {
    return "Trees stood here in 2021. Today it is pasture. That is green too, so the map delivered with the photo calls it vegetation. The infrared bands tell the difference.";
  }
  if (place === "cut" && day >= "20260101") {
    return "Trees still stood here in September 2025. They were cut in 2026.";
  }
  if (forest >= 0.1)
    return "Forest on one side, bare land on the other. The contract pays pixel by pixel, so only for the side that stands.";
  return "This is not a dense forest, so the contract would not pay for it.";
}
