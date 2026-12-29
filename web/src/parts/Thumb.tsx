import type { Parcel, World } from "../lib/world";

const MARGIN = 6;

/** The parcel and what surrounds it, on the picture of a day. */
export function Thumb({ world, parcel, day }: { world: World; parcel: Parcel; day: string }) {
  const { column, row, width, height } = parcel;
  const area = world.areas.find(
    (area) =>
      column >= area.column &&
      row >= area.row &&
      column + width <= area.column + area.width &&
      row + height <= area.row + area.height,
  );
  if (!area || !world.images.some((image) => image.day === day)) return null;
  const [x, y] = [column - area.column, row - area.row];
  return (
    <svg
      className="thumb"
      viewBox={`${x - MARGIN} ${y - MARGIN} ${width + 2 * MARGIN} ${height + 2 * MARGIN}`}
      aria-hidden="true"
    >
      <image href={world.background(area.name, day)} width={area.width} height={area.height} />
      <rect className="halo" x={x} y={y} width={width} height={height} />
      <rect className="edge" x={x} y={y} width={width} height={height} />
    </svg>
  );
}
