import type { Rectangle, View } from "../lib/world";

/** Pixels to show around the parcel. */
const MARGIN = 6;

/** The parcel and what surrounds it, on the picture of a day. */
export function Thumb({ parcel, view }: { parcel: Rectangle; view?: View }) {
  if (!view) return <span className="thumb unopened">not opened yet</span>;
  const { image, area, isInfrared } = view;
  const { width, height } = parcel;
  const [x, y] = [parcel.column - area.column, parcel.row - area.row];
  return (
    <svg
      className={isInfrared ? "thumb infrared" : "thumb"}
      viewBox={`${x - MARGIN} ${y - MARGIN} ${width + 2 * MARGIN} ${height + 2 * MARGIN}`}
      aria-hidden="true"
    >
      <image href={image} width={area.width} height={area.height} />
      <rect className="halo" x={x} y={y} width={width} height={height} />
      <rect className="edge" x={x} y={y} width={width} height={height} />
    </svg>
  );
}
