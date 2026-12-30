import { useEffect, useState } from "react";
import { STANDING } from "../../../sdk/rule.js";
import type { World } from "../lib/world";
import { explorer, short } from "../lib/words";

/** The two parcels, and what the contract answered when the demo was made, in hundredths of dB². */
const LAND = [
  { id: "rain", name: "Forest that stands", recorded: 71 },
  { id: "clearing", name: "Cleared in 2025", recorded: 1_313 },
] as const;

const RADAR = [
  {
    id: "now",
    title: "Three passes",
    date: "January to March 2026",
    text: "The mean of three passes. The standing forest is bright, the cleared land is dark.",
  },
  {
    id: "before",
    title: "Same season, before",
    date: "early 2023, 2024 and 2025",
    text: "The mean of six passes. The land on the right was still a forest.",
  },
  {
    id: "single",
    title: "One pass alone",
    date: "16 January 2026",
    text: "One day before the photo. A single pass is grainy like sand, so the contract never decides on one.",
  },
];

/** Hundredths of square decibels to the unit that people read. */
const units = (amount: number) => (amount / 100).toFixed(2);
/** Right end of the scale. */
const MOST = 1_400;

type Changes = Partial<Record<string, number>>;

/** Photo and radar of the same week, side by side, in the rainy season. */
export function Rain({ world }: { world: World }) {
  const [image, setImage] = useState(RADAR[0]!);
  const [changes, setChanges] = useState<Changes>();
  const [isLive, setLive] = useState<boolean>();

  useEffect(() => {
    let current = true;
    const ask = LAND.map(async ({ id }) => [id, await world.change(world.parcel(world.place(id)))]);
    Promise.all(ask).then(
      (answers) => {
        if (!current) return;
        setChanges(Object.fromEntries(answers));
        setLive(true);
      },
      (error) => {
        console.info(error);
        if (current) setLive(false);
      },
    );
    return () => void (current = false);
  }, [world]);

  const { address } = world.deployment.radar;
  return (
    <section id="rain">
      <div className="intro">
        <h2>Under the clouds, the radar</h2>
        <p className="lead">
          In the rainy season, a photo can show nothing for months. So a second contract reads
          another satellite: Sentinel-1 sends radio waves through the clouds, day and night, and
          Copernicus signs its files too.
        </p>
        <p>
          The radar only defends the forest. It can prove that it stands. It never takes money away:
          for that, the contract wants a photo.
        </p>
      </div>
      <div className="body">
        <div className="pair">
          <figure>
            <Scene world={world} image="20260117" isPhoto isWhite />
            <figcaption>
              <b>Photo, 17 January 2026</b>
              Clouds everywhere. The contract sees 0 of the 162 pixels.
            </figcaption>
          </figure>
          <figure>
            <Scene world={world} image={`radar-${image.id}`} />
            <figcaption>
              <b>Radar, {image.date}</b>
              {image.text}
              <span className="places" role="group" aria-label="Radar images">
                {RADAR.map((other) => (
                  <button
                    key={other.id}
                    aria-pressed={other === image}
                    onClick={() => setImage(other)}
                  >
                    {other.title}
                  </button>
                ))}
              </span>
            </figcaption>
          </figure>
        </div>

        <h3>How much did each forest change on the radar?</h3>
        <ul className="changes">
          {LAND.map(({ id, name, recorded }) => {
            const amount = changes?.[id] ?? (isLive === false ? recorded : undefined);
            const stands = amount !== undefined && amount <= STANDING;
            return (
              <li key={id} aria-busy={amount === undefined}>
                <h4>{name}</h4>
                <div className="scale-bar">
                  {amount !== undefined && (
                    <span
                      className={stands ? "kept" : "unknown"}
                      style={{ width: `${(100 * amount) / MOST}%` }}
                    />
                  )}
                  <i style={{ left: `${(100 * STANDING) / MOST}%` }} />
                </div>
                <p>
                  {amount === undefined ? (
                    "Asking the contract…"
                  ) : (
                    <>
                      <b>{units(amount)}</b> dB².{" "}
                      {stands
                        ? "Under the limit: the contract says that this forest stands."
                        : "Far over the limit: the radar does not vouch for this land."}
                    </>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
        <p className="source" role="status">
          The limit is {units(STANDING)} dB², the line on each scale. We fixed it on some regions of
          the Amazon, then checked it on others.{" "}
          {isLive === undefined && "Asking the radar contract on the Stellar test network…"}
          {isLive && (
            <>
              Both numbers were computed just now by contract{" "}
              <a href={explorer.contract(address)}>{short(address)}</a>, from nine signed radar
              images that it read before.
            </>
          )}
          {isLive === false &&
            "The network does not answer now: these are the numbers that the contract gave when we made this demo."}
        </p>

        <div className="after">
          <figure>
            <Scene world={world} image="20260427" isPhoto />
          </figure>
          <div>
            <h3>Three months later, the sky clears, and the photo is fooled</h3>
            <p>
              On 27 April 2026 the cleared land is green again: on 56 of its 81 pixels, young plants
              look like the old forest. A photo of August 2025 had already proved the loss, and the
              radar never vouched for this land. Two satellites are harder to fool than one.
            </p>
            <p>
              The radar has its own limits. It looks from the side, so hills move the image: the
              page and the tools refuse it there. And on flat land it is careful: in our test
              regions, it could vouch for two standing forests out of three.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The part of the area around the two parcels. */
const FRAME = { x: 22, y: 36, width: 84, height: 58 };

interface SceneProps {
  world: World;
  image: string;
  isPhoto?: boolean;
  /** Dark lines are easier to read on clouds. */
  isWhite?: boolean;
}

function Scene({ world, image, isPhoto, isWhite }: SceneProps) {
  const area = world.area("east");
  return (
    <svg
      className={`scene ${isPhoto ? "photo" : ""} ${isWhite ? "white" : ""}`}
      viewBox={`${FRAME.x} ${FRAME.y} ${FRAME.width} ${FRAME.height}`}
      role="img"
      aria-label={`${isPhoto ? "Photo" : "Radar image"} of the two parcels`}
    >
      <image
        href={world.background("east", image)}
        width={area.width}
        height={area.height}
        preserveAspectRatio="none"
      />
      {LAND.map(({ id, name }, index) => {
        const { column, row, width, height } = world.place(id);
        const [x, y] = [column - area.column, row - area.row];
        return (
          <g key={id}>
            <rect className="halo" x={x} y={y} width={width} height={height} />
            <rect className="edge" x={x} y={y} width={width} height={height} />
            {/* Each name starts from the outer side of its square, so that it stays in the frame. */}
            <text
              x={index === 0 ? x : x + width}
              y={y + height + 4.6}
              textAnchor={index === 0 ? "start" : "end"}
            >
              {name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
