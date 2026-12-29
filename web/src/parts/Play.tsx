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
    id: "standing",
    title: "The forest stands",
    text: "The village brings a picture. The contract sees the forest and pays.",
    tips: {
      Waiting: "Be the village and show the picture of 22 Aug.",
      Standing:
        "While you wait, be the neighbour: clouds hide the land on 4 Oct. Try that picture.",
    },
  },
  {
    id: "lost",
    title: "The forest is gone",
    text: "Someone brings a picture. The contract freezes the money, then sends it back.",
    tips: {
      Waiting: "Be the neighbour and show the picture of 22 Aug.",
      Alert: "While you wait, be the village and try to answer with the picture of 4 Sept.",
    },
  },
  {
    id: "cut",
    title: "Only the good photo",
    text: "The village shows a picture taken before the trees were cut. A neighbour shows the next one.",
    tips: {
      Waiting: "Be the village and show the good photo, 4 Sept 2025.",
      Standing: "Now be the neighbour and show the picture of 22 Aug 2026.",
      Alert: "While you wait, be the village and try to answer with the picture of 4 Sept 2026.",
    },
  },
  {
    id: "haze",
    title: "A hazy last day",
    text: "Haze hides the forest and a neighbour objects. The village answers with the next picture.",
    tips: {
      Waiting: "Be the neighbour and show the picture of 16 July.",
      Alert:
        "Be the village and answer with the picture of 31 July. The period is over, but a picture of the next 30 days can still answer.",
      Standing: "The answer counts: the money is not frozen any more.",
    },
  },
];

interface Props {
  world: World;
  chosen: Chosen;
  onFollow(played: Played): void;
}

export function Play({ world, chosen, onFollow }: Props) {
  const [story, setStory] = useState("cut");

  const own = !chosen.place && story === "own";
  const place =
    world.places.find((place) =>
      own ? place.area === chosen.area && place.id !== "lost" : place.id === story,
    ) ?? world.place("cut");
  const parcel = own ? chosen.parcel : world.parcel(place);

  return (
    <section id="play">
      <div className="intro">
        <h2>Play an agreement</h2>
        <p className="lead">
          You are the fund, the village and the neighbour. Only the money is fake: the contract, the
          pictures and the transactions are real, and each one has a public link. One test account
          sends them all for you, since the contract does not care who brings a picture.
        </p>
        <p>
          A story takes two minutes. In a hurry? <a href="#follow">See four that are over</a>.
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
          ground={world.ground(place, parcel)}
          tips={STORIES.find(({ id }) => id === story)?.tips}
          onFollow={onFollow}
        />
      </div>
    </section>
  );
}
