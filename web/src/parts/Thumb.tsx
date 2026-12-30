import type { Rectangle, View } from "../lib/world";

/** Pixels to show around the land. */
const MARGIN = 6;

/** Some parcels and what surrounds them, on the image of a day. */
export function Thumb({ parcels, view }: { parcels: Rectangle[]; view?: View }) {
  if (!view) return <span className="thumb unopened">not opened yet</span>;
  const { image, area, isInfrared } = view;
  const places = parcels.map((parcel) => ({
    x: parcel.column - area.column,
    y: parcel.row - area.row,
    width: parcel.width,
    height: parcel.height,
  }));
  const [left, top] = [
    Math.min(...places.map(({ x }) => x)),
    Math.min(...places.map(({ y }) => y)),
  ];
  const right = Math.max(...places.map(({ x, width }) => x + width));
  const bottom = Math.max(...places.map(({ y, height }) => y + height));
  const side = Math.max(right - left, bottom - top) + 2 * MARGIN;
  const corner = [(left + right - side) / 2, (top + bottom - side) / 2];
  return (
    <svg
      className={isInfrared ? "thumb infrared" : "thumb"}
      viewBox={`${corner.join(" ")} ${side} ${side}`}
      style={{ "--line": side / 21 } as React.CSSProperties}
      aria-hidden="true"
    >
      <image href={image} width={area.width} height={area.height} />
      {places.map((place) => (
        <g key={`${place.x} ${place.y}`}>
          <rect className="halo" {...place} />
          <rect className="edge" {...place} />
        </g>
      ))}
    </svg>
  );
}
