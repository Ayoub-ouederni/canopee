import { Fragment } from "react";
import type { Plot } from "../lib/game";
import type { Rectangle, View } from "../lib/world";

/** What became of a pixel: `undefined` if it was not a forest at the start. */
function fate({ forest, kept, lost }: Plot, i: number) {
  if (!forest[i]) return undefined;
  return kept[i] ? "kept" : lost[i] ? "lost" : "unseen";
}

function Pixels({ plot }: { plot: Plot }) {
  const { width } = plot.parcel;
  return plot.forest.map((_, i) => {
    const kind = fate(plot, i);
    return (
      kind && (
        <rect
          key={i}
          className={kind}
          x={(i % width) + 0.04}
          y={Math.floor(i / width) + 0.04}
          width={0.92}
          height={0.92}
        />
      )
    );
  });
}

/** One parcel, pixel by pixel: what is kept, lost, or not seen at the end of the period. */
export function PlotGrid({ plot, name }: { plot: Plot; name?: string }) {
  const { width, height } = plot.parcel;
  const { kept, lost, unseen } = plot.outcome;
  return (
    <figure className="plot">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${kept} pixels standing, ${lost} gone, ${unseen} not seen`}
      >
        <Pixels plot={plot} />
      </svg>
      <figcaption>
        {name && <b>{name}</b>}
        <Counts kept={kept} lost={lost} unseen={unseen} />
      </figcaption>
    </figure>
  );
}

function Counts(counts: Record<"kept" | "lost" | "unseen", number>) {
  const names = { kept: "standing", lost: "gone", unseen: "not seen" };
  return (
    <span className="counts">
      {Object.entries(names).map(([what, name]) => (
        <span key={what} className={what}>
          {counts[what as keyof typeof names]} {name}
        </span>
      ))}
    </span>
  );
}

interface LandMapProps {
  plots: Plot[];
  view?: View;
  /** Only the limits of the parcels, without what became of the pixels. */
  isPlain?: boolean;
}

/** All the parcels of an agreement, on a photo of the land if this page has one. */
export function LandMap({ plots, view, isPlain }: LandMapProps) {
  const frame = frameOf(plots.map(({ parcel }) => parcel));
  const { column, row, width, height } = frame;
  return (
    <svg
      className={view?.isInfrared ? "landmap infrared" : "landmap"}
      viewBox={`${column} ${row} ${width} ${height}`}
      role="img"
      aria-label="Map of the land of this agreement"
    >
      {view && (
        <image
          href={view.image}
          x={view.area.column}
          y={view.area.row}
          width={view.area.width}
          height={view.area.height}
        />
      )}
      {plots.map((plot) => {
        const { parcel } = plot;
        const place = { x: parcel.column, y: parcel.row };
        const size = { width: parcel.width, height: parcel.height };
        return (
          <Fragment key={plot.index}>
            {!isPlain && (
              <g transform={`translate(${place.x} ${place.y})`}>
                <Pixels plot={plot} />
              </g>
            )}
            <rect className="halo" {...place} {...size} />
            <rect className="edge" {...place} {...size} />
          </Fragment>
        );
      })}
    </svg>
  );
}

/** A square around some parcels, with a margin. */
function frameOf(parcels: Rectangle[]): Rectangle {
  const left = Math.min(...parcels.map(({ column }) => column));
  const top = Math.min(...parcels.map(({ row }) => row));
  const right = Math.max(...parcels.map(({ column, width }) => column + width));
  const bottom = Math.max(...parcels.map(({ row, height }) => row + height));
  const side = Math.max(right - left, bottom - top) + 12;
  return {
    column: (left + right - side) / 2,
    row: (top + bottom - side) / 2,
    width: side,
    height: side,
  };
}
