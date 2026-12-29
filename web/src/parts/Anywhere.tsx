import { useRef, useState, type FormEvent } from "react";
import { middle } from "../../../sdk/place.js";
import { explore, open, teachKey, type Visit } from "../lib/anywhere";
import type { World } from "../lib/world";
import { coordinates, date, explain } from "../lib/words";
import { Result, Source, useReading } from "./Reading";
import { Sheet } from "./Sheet";

const PLACES = [
  { name: "Ituri, DR Congo", at: "1.42, 28.58" },
  { name: "Manu, Peru", at: "-11.86, -71.72" },
  { name: "Danum, Borneo", at: "4.97, 117.8" },
  { name: "Białowieża, Poland", at: "52.74, 23.87" },
  { name: "Black Forest, Germany", at: "48.6, 8.24" },
  { name: "Open woodland, Zambia", at: "-12.6, 28" },
];

/** Years of the pictures that the contract can read. Without a year, the latest ones. */
const YEARS = Array.from({ length: new Date().getFullYear() - 2017 }, (_, i) => String(2018 + i));

export function Anywhere({ world }: { world: World }) {
  const [typed, setTyped] = useState("");
  const [year, setYear] = useState("");
  const [visit, setVisit] = useState<Visit>();
  const [problem, setProblem] = useState<string>();
  const round = useRef(0);

  /** Shows the steps of a visit one after the other, until the visitor asks for something else. */
  const follow = async (visits: AsyncGenerator<Visit>) => {
    const turn = ++round.current;
    setProblem(undefined);
    try {
      for await (const visit of visits) {
        if (turn !== round.current) return;
        setVisit(visit);
      }
    } catch (error) {
      if (turn !== round.current) return;
      setProblem(explain(error).text);
      setVisit((visit) => visit && { ...visit, status: undefined });
    }
  };
  const go = (place: string, year: string) => {
    setTyped(place);
    setYear(year);
    const [, latitude, longitude] = /^\s*(-?[\d.]+)[\s,;]+(-?[\d.]+)\s*$/.exec(place) ?? [];
    if (!latitude) return setProblem("Write a latitude and a longitude, such as 1.42, 28.58.");
    setVisit(undefined);
    void follow(explore(world, Number(latitude), Number(longitude), year));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    go(typed, year);
  };

  return (
    <section id="anywhere">
      <div className="intro">
        <h2>Try your own forest</h2>
        <p className="lead">
          Nothing is prepared here. Choose a place on Earth: your browser finds a clear picture in
          the public archives, cuts out the land, and asks the same contract.
        </p>
      </div>
      <div className="body">
        <div className="places" role="group" aria-label="Forests of the world">
          {PLACES.map(({ name, at }) => (
            <button key={name} aria-pressed={typed === at} onClick={() => go(at, year)}>
              {name}
            </button>
          ))}
        </div>
        <form className="coordinates" onSubmit={submit}>
          <label>
            Latitude, longitude
            <input
              required
              placeholder="1.42, 28.58"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
          <label>
            Pictures
            <select
              value={year}
              onChange={({ target }) => (visit ? go(typed, target.value) : setYear(target.value))}
            >
              <option value="">latest</option>
              {YEARS.toReversed().map((year) => (
                <option key={year}>{year}</option>
              ))}
            </select>
          </label>
          <button>Look there</button>
        </form>
        {problem && <p className="problem">{problem}</p>}
        {visit && (
          <Land
            world={world}
            visit={visit}
            onChange={setVisit}
            onOpen={(chosen) => void follow(open(world, visit, chosen))}
          />
        )}
      </div>
    </section>
  );
}

interface LandProps {
  world: World;
  visit: Visit;
  onChange(visit: Visit): void;
  onOpen(chosen: Visit["days"][number]): void;
}

function Land({ world, visit, onChange, onOpen }: LandProps) {
  const { parcel, area, days, chosen, picture, image, size, status } = visit;
  const answer = useReading(world, picture, parcel);
  const [teaching, setTeaching] = useState(false);

  const teach = async () => {
    setTeaching(true);
    await teachKey(world, picture!).catch((error) => console.info(error));
    // A new object: the contract is asked again.
    onChange({ ...visit, picture: { ...picture! } });
    setTeaching(false);
  };

  return (
    <>
      {days.length > 0 && (
        <div className="days" role="group" aria-label="Recent pictures">
          {days.map((candidate) => (
            <button
              key={candidate.product}
              aria-pressed={candidate.product === chosen?.product}
              onClick={() => onOpen(candidate)}
            >
              {date(candidate.day)}
              <b>{Math.round(candidate.clouds)} % clouds</b>
            </button>
          ))}
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {picture && image && (
        <div className="land">
          <div className="map">
            <Sheet
              area={area}
              image={image}
              parcel={parcel}
              pixels={answer.reading?.pixels}
              onMove={(parcel) => onChange({ ...visit, parcel })}
            />
            <p className="source">
              {coordinates(middle(parcel))}, in infrared. Dense forest is dark green, bare land is
              orange, water and shadows are black. Drag the square.
            </p>
          </div>
          <div className="reading">
            <Result reading={answer.reading} parcel={parcel}>
              {(clear, forest) => sentence(clear, forest)}
            </Result>
            <Source world={world} {...answer} />
            {answer.refusal?.name === "UnknownKey" && (
              <p>
                <button className="main" disabled={teaching} onClick={teach}>
                  {teaching ? "Sending the certificate…" : "Show the certificate to the contract"}
                </button>
              </p>
            )}
            <p className="source">
              Your browser downloaded {(size! / 1e6).toFixed(1)} MB. The fingerprints of the three
              files are in the receipt that Copernicus signed for <code>{picture.product}</code>.
            </p>
          </div>
        </div>
      )}
    </>
  );
}

function sentence(clear: number, forest: number) {
  if (clear < 0.9) return "Clouds cover this land. The contract gives no answer: try another day.";
  if (forest >= 0.9) {
    return (
      <>
        A dense forest. With two more pictures like this one, from other years, a fund can lock
        money for it: that is what the command <code>npm run agree</code> does.
      </>
    );
  }
  if (forest >= 0.7) return "Mostly forest, but an agreement can only start from 90 %.";
  return "The contract does not call this a forest. Its rule knows dense forests in leaf. It misses open woodland and dry forests.";
}
