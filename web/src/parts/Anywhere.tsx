import { useEffect, useRef, useState, type FormEvent } from "react";
import { middle } from "../../../sdk/place.js";
import { FOREST } from "../../../sdk/rule.js";
import { explore, findGround, open, teachKey, type Offer, type Visit } from "../lib/anywhere";
import type { Played } from "../lib/game";
import type { Pixel, World } from "../lib/world";
import { coordinates, date, explain } from "../lib/words";
import { Board } from "./Board";
import { Result, useReading } from "./Reading";
import { Sheet } from "./Sheet";

const PLACES: { name: string; at: string; year?: string }[] = [
  { name: "Ituri, DR Congo", at: "1.42, 28.58" },
  { name: "Manu, Peru", at: "-11.86, -71.72" },
  { name: "Danum, Borneo", at: "4.97, 117.8" },
  { name: "Białowieża, Poland", at: "52.74, 23.87" },
  { name: "Black Forest, Germany", at: "48.6, 8.24" },
  { name: "Open woodland, Zambia", at: "-12.6, 28" },
  { name: "Cleared in 2026, Papua", at: "-7.8973, 140.5951", year: "2026" },
];

/** Years of the photos that the contract can read. Without a year, the latest ones. */
const YEARS = Array.from({ length: new Date().getFullYear() - 2017 }, (_, i) => String(2018 + i));

interface Props {
  world: World;
  onFollow(played: Played, screen: "fund" | "village"): void;
}

export function Anywhere({ world, onFollow }: Props) {
  const [typed, setTyped] = useState("");
  const [year, setYear] = useState("");
  const [visit, setVisit] = useState<Visit>();
  const [problem, setProblem] = useState<string>();
  const [isLeaving, setLeaving] = useState(false);
  const round = useRef(0);

  /** Shows the steps of a visit one after the other, until the visitor asks for something else. */
  const follow = async (visits: AsyncGenerator<Visit>) => {
    const turn = ++round.current;
    setProblem(undefined);
    try {
      for await (const visit of visits) {
        if (turn !== round.current) return;
        setLeaving(false);
        setVisit(visit);
      }
    } catch (error) {
      if (turn !== round.current) return;
      setLeaving(false);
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
    setLeaving(true);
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
          Nothing is prepared here. Choose a place on Earth: your browser finds a clear photo in the
          public archives, cuts out the land, and asks the same contract. Then lock play money for
          it.
        </p>
      </div>
      <div className="body">
        <div className="places" role="group" aria-label="Forests of the world">
          {PLACES.map(({ name, at, year: when = year }) => (
            <button key={name} aria-pressed={typed === at} onClick={() => go(at, when)}>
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
            Photos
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
        {isLeaving && <p role="status">Looking for this place in the grid of the satellites…</p>}
        {visit && (
          <Land
            world={world}
            visit={visit}
            onChange={setVisit}
            onOpen={(chosen) => void follow(open(world, visit, chosen))}
            onFollow={onFollow}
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
  onFollow(played: Played, screen: "fund" | "village"): void;
}

function Land({ world, visit, onChange, onOpen, onFollow }: LandProps) {
  const { parcel, area, days, chosen, picture, image, size, status } = visit;
  const answer = useReading(world, picture, parcel);
  const [teaching, setTeaching] = useState(false);
  /** The land of the last agreement that the visitor asked for, and the photo they had seen. */
  const [offer, setOffer] = useState<Offer & { seen: string }>();
  const pixels = answer.reading?.pixels;
  const share = (test: (pixel: Pixel) => boolean) =>
    pixels ? pixels.filter(test).length / pixels.length : 0;
  const isClear = share(({ clear }) => clear) >= 0.9;
  const isForest = share(({ clear, index }) => clear && index >= FOREST) >= 0.7;
  const place = `${chosen?.product} ${parcel.column} ${parcel.row}`;
  const board = useRef<HTMLDivElement>(null);
  useEffect(() => board.current?.scrollIntoView({ block: "nearest" }), [offer]);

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
        <div className="days" role="group" aria-label="Recent photos">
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
              pixels={pixels}
              onMove={(parcel) => onChange({ ...visit, parcel })}
            />
            <p className="source">
              {coordinates(middle(parcel))}, in infrared. Dense forest is dark green, bare land is
              orange, water and shadows are black. Drag the square.
            </p>
          </div>
          <div className="reading">
            <Result world={world} answer={answer} parcel={parcel}>
              {sentence}
            </Result>
            {isClear && !answer.refusal && (
              <Lock
                key={place}
                world={world}
                visit={visit}
                isForest={isForest}
                onOffer={(offer) => setOffer({ ...offer, seen: chosen!.day })}
              />
            )}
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
      {offer && (
        <div ref={board} className="board">
          <Board
            key={`${offer.seen} ${offer.ground.land[0]!.column} ${offer.ground.land[0]!.row}`}
            world={world}
            ground={offer.ground}
            tips={{
              waiting: advise(offer),
              standing: "While you wait, be the neighbour and try another photo.",
            }}
            onFollow={onFollow}
          />
        </div>
      )}
    </>
  );
}

interface LockProps {
  world: World;
  visit: Visit;
  isForest: boolean;
  onOffer(offer: Offer): void;
}

/** From a photo to an agreement: finds the older photos that the contract asks for. */
function Lock({ world, visit, isForest, onOffer }: LockProps) {
  const [status, setStatus] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => void (isHere.current = false);
  }, []);

  const prepare = async () => {
    setProblem(undefined);
    setStatus("Looking for older photos…");
    try {
      const offer = await findGround(world, visit, setStatus);
      if (isHere.current) onOffer(offer);
    } catch (error) {
      setProblem(explain(error).text);
    }
    setStatus(undefined);
  };
  return (
    <div>
      <button className="main" disabled={!!status} onClick={prepare}>
        {isForest ? "Lock play money for this land" : "Was it a forest before?"}
      </button>
      {status && <p role="status">{status}</p>}
      {problem && <p className="problem">{problem}</p>}
    </div>
  );
}

function advise({ first, seen }: Offer & { seen: string }): string {
  if (first === seen) return `Show the photo that you looked at: ${date(seen)}.`;
  return `Show the photo of ${date(first)}. The one that you looked at, of ${date(seen)}, is too recent: the money could not move yet.`;
}

function sentence(clear: number, forest: number): string {
  if (clear < 0.9) {
    return "Clouds, shadows or something unknown hide a part of this land. The contract does not guess: try another day.";
  }
  if (forest >= 0.9) {
    return "A dense forest. If it was one in three earlier years too, a fund can lock money for it.";
  }
  if (forest >= 0.7) return "Mostly dense forest, but an agreement can only start from 90 %.";
  return "The contract does not call this a dense forest. It misses open woodland, dry forests, and trees without leaves.";
}
