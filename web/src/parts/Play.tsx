import { useState } from "react";
import type { Chosen } from "../App";
import type { Played } from "../lib/game";
import type { World } from "../lib/world";
import { Board, type Tips } from "./Board";

interface Story {
  id: string;
  title: string;
  text: string;
  /** What to try next. */
  tips: Tips;
}

const STORIES: Story[] = [
  {
    id: "cut",
    title: "Only the good photo",
    text: "The village shows a photo taken before the trees were cut. A neighbour shows the next one.",
    tips: {
      waiting: "Be the village and show the good photo, 4 Sept 2025.",
      standing: "Now be the neighbour and show the photo of 16 July 2026, before time runs out.",
      alert: "While you wait, be the village and try to answer with the photo of 31 July 2026.",
    },
  },
  {
    id: "rain",
    title: "Clouds for months",
    text: "Two parcels, and a period that ends in the rainy season. Photos are white: the radar helps.",
    tips: {
      waiting: "Be the village. Show the photo of 17 Jan 2026, then the radar of the same months.",
      standing:
        "The radar vouches for one parcel only. Be the neighbour and show the photo of 12 Aug 2025.",
      alert:
        "The village will be paid for the parcel that stands, and can be paid first. The other one must wait, in case someone answers.",
    },
  },
  {
    id: "haze",
    title: "A hazy last day",
    text: "Haze hides the forest and a neighbour objects. The village answers with the next photo.",
    tips: {
      waiting: "Be the neighbour and show the photo of 16 July.",
      alert:
        "Be the village and answer with the photo of 31 July. The period is over, but a photo of the next 30 days can still answer.",
      standing: "The answer counts: the loss is forgotten.",
    },
  },
  {
    id: "standing",
    title: "The forest stands",
    text: "The village brings a photo of the last weeks. The contract sees the forest and pays.",
    tips: {
      waiting: "Be the village and show the photo of 22 Aug.",
      standing: "While you wait, be the neighbour: clouds hide the land on 4 Oct. Try that photo.",
    },
  },
];

interface Props {
  world: World;
  chosen: Chosen;
  onFollow(played: Played, screen: "fund" | "village"): void;
}

export function Play({ world, chosen, onFollow }: Props) {
  const [story, setStory] = useState("cut");

  const own = !chosen.place && story === "own";
  const place =
    world.places.find((place) =>
      own ? place.area === chosen.area && place.id !== "lost" : place.id === story,
    ) ?? world.place("cut");
  const ground = () => {
    if (own) return world.ground(place, [chosen.parcel]);
    if (story !== "rain") return world.ground(place, [world.parcel(place)]);
    const land = world.radarPlaces.map((id) => world.parcel(world.place(id)));
    return world.ground(place, land, { names: ["west", "east"], hasRadar: true });
  };

  return (
    <section id="play">
      <div className="intro">
        <h2>Play an agreement</h2>
        <p className="lead">
          You are the fund, the village and the neighbour. Only the money is fake: the contract, the
          images and the transactions are real, and each one has a public link. Test accounts send
          them for you, since the contract does not care who brings an image.
        </p>
        <p>
          A story takes three minutes. In a hurry? <a href="#follow">See five that are over</a>.
        </p>
      </div>
      <div className="body">
        <div className="stories" role="radiogroup" aria-label="Stories">
          {STORIES.map(({ id, title, text }) => (
            <button key={id} role="radio" aria-checked={story === id} onClick={() => setStory(id)}>
              <b>{title}</b>
              {text}
            </button>
          ))}
          <button
            role="radio"
            aria-checked={story === "own"}
            disabled={!!chosen.place}
            onClick={() => setStory("own")}
          >
            <b>The square you placed</b>
            {chosen.place
              ? "Move the square on the map above, then come back."
              : "The contract first checks that your square really was a forest."}
          </button>
        </div>
        <Board
          key={own ? "own" : place.id}
          world={world}
          ground={ground()}
          tips={STORIES.find(({ id }) => id === story)?.tips}
          onFollow={onFollow}
        />
      </div>
    </section>
  );
}
