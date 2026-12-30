import { useEffect, useState, type ReactNode } from "react";
import type { OpenPicture, Parcel, Reading, World } from "../lib/world";
import { explain, explorer, percent, short, vegetation } from "../lib/words";
import { Contract, DeliveredMap } from "./Grids";
import { kind } from "./Sheet";

/** What two readers see on the same land: the map that comes with the photo, and the contract. */
export function Result({
  world,
  answer,
  parcel,
  children,
}: {
  world: World;
  answer: Answer;
  parcel: Parcel;
  /** What the numbers mean here, from the shares of the land that are clear and forest. */
  children: (clear: number, forest: number) => ReactNode;
}) {
  if (!answer.reading) {
    return (
      <>
        <div className="grids" aria-busy="true" />
        <Source world={world} {...answer} />
      </>
    );
  }
  const { pixels, classes, milliseconds } = answer.reading;
  const { width, column, row } = parcel;
  const total = pixels.length;
  const clear = pixels.filter((pixel) => pixel.clear).length;
  const forest = pixels.filter((pixel) => kind(pixel) === "forest").length;
  const reader = milliseconds === undefined ? "your browser" : "the contract";
  return (
    <>
      <div className="grids">
        <figure>
          <DeliveredMap classes={classes} width={width} />
          <figcaption>
            <b>{vegetation(classes)} %</b> vegetation, says the map delivered with the photo
          </figcaption>
        </figure>
        <figure>
          <Contract pixels={pixels} width={width} column={column} row={row} />
          <figcaption>
            {clear * 2 >= total ? (
              <>
                <b className={forest * 10 >= clear * 7 ? "is-forest" : "is-lost"}>
                  {percent(forest, clear)} %
                </b>{" "}
                dense forest{clear < total && `, in the ${percent(clear, total)} % that it sees`},
                reads {reader}
              </>
            ) : (
              <>
                <b>{percent(clear, total)} %</b> visible, reads {reader}
              </>
            )}
            <span className="legend">
              <span className="forest">forest</span> <span className="lost">no forest</span>{" "}
              <span className="cloud">hidden</span>
            </span>
          </figcaption>
        </figure>
      </div>
      <Source world={world} {...answer} />
      <p className="verdict">{children(clear / total, forest / total)}</p>
    </>
  );
}

/** Who read the numbers. */
function Source({ world, reading, refusal }: { world: World } & Answer) {
  const { address } = world.deployment.reader;
  const link = <a href={explorer.contract(address)}>{short(address)}</a>;
  if (refusal) {
    return (
      <p className="source problem" role="status">
        {refusal.text} This is what your browser reads in the same signed file, with the same code
        as the contract.
      </p>
    );
  }
  return (
    <p className="source" role="status">
      {reading?.milliseconds === undefined ? (
        <>Asking contract {link} on the Stellar test network…</>
      ) : (
        <>
          Read just now by contract {link} on the Stellar test network, in{" "}
          {(reading.milliseconds / 1000).toFixed(1)} s. A free read: no transaction, no account.
        </>
      )}
    </p>
  );
}

export interface Answer {
  reading?: Reading;
  /** Why the contract did not answer. */
  refusal?: { name: string; text: string };
}

/** Reads a parcel in the browser at once, then asks the contract when the square stops moving. */
export function useReading(
  world: World,
  picture: OpenPicture | Promise<OpenPicture> | undefined,
  parcel: Parcel,
): Answer {
  const [reading, setReading] = useState<Reading>();
  const [refusal, setRefusal] = useState<Answer["refusal"]>();
  const { tile, column, row } = parcel;

  useEffect(() => {
    let current = true;
    setRefusal(undefined);
    if (!picture) return setReading(undefined);
    const local = Promise.resolve(picture).then((open) => {
      if (current) setReading(world.look(open, parcel));
      return open;
    });
    const refuse = (error: unknown) => {
      if (current) setRefusal(explain(error));
    };
    local.catch(refuse);
    const timer = setTimeout(() => {
      local
        .then((open) => world.ask(open, parcel))
        .then((answer) => {
          if (current) setReading(answer);
        })
        .catch(refuse);
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // The parcel is a new object at each render of the parent; its position is what matters.
  }, [world, picture, tile, column, row]);

  return { reading, refusal };
}
