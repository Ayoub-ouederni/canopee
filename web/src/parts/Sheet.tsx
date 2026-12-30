import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { fit } from "../../../sdk/place.js";
import { FOREST } from "../../../sdk/rule.js";
import type { Parcel, Pixel, Place, Rectangle } from "../lib/world";

const KILOMETRE = 1_000 / 60;

interface Props {
  area: Rectangle;
  /** Address of the image of the area. */
  image: string;
  parcel: Parcel;
  pixels?: Pixel[];
  /** Places of the demo in this area, and their names. */
  places?: Place[];
  labels?: Record<string, string>;
  /** The square moved, maybe on a place of the demo. */
  onMove(parcel: Parcel, place?: string): void;
}

/** The satellite image as a map. One unit of the drawing is one 60 m pixel. */
export function Sheet({ area, image, parcel, pixels, places = [], labels = {}, onMove }: Props) {
  const drawing = useRef<SVGSVGElement>(null);
  const grip = useRef<{ x: number; y: number }>(undefined);
  const [left, top] = [parcel.column - area.column, parcel.row - area.row];
  const isHere = (at: { column: number; row: number }) =>
    at.column === parcel.column && at.row === parcel.row;
  const here = places.find(isHere);

  /** The place where the contract can read, as near as possible to a point of the drawing. */
  const near = (x: number, y: number): Parcel => {
    const clamp = (value: number, size: number) => Math.min(Math.max(Math.round(value), 0), size);
    return fit({
      ...parcel,
      column: area.column + clamp(x, area.width - parcel.width),
      row: area.row + clamp(y, area.height - parcel.height),
    });
  };
  const move = (to: Parcel) => {
    if (isHere(to)) return;
    const place = places.find((place) => place.column === to.column && place.row === to.row);
    onMove(to, place?.id);
  };
  const position = (event: PointerEvent) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      drawing.current!.getScreenCTM()!.inverse(),
    );
    return { x, y };
  };
  const start = (event: PointerEvent<SVGGElement>) => {
    const { x, y } = position(event);
    grip.current = { x: x - left, y: y - top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (event: PointerEvent) => {
    if (!grip.current) return;
    const { x, y } = position(event);
    move(near(x - grip.current.x, y - grip.current.y));
  };
  const step = (event: KeyboardEvent) => {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const by = steps[event.key];
    if (!by) return;
    event.preventDefault();
    const jump = (size: number) => near(left + by[0] * size, top + by[1] * size);
    const next = jump(event.shiftKey ? parcel.width : 1);
    // The square jumps over the edges that the contract cannot read across.
    move(isHere(next) ? jump(parcel.width) : next);
  };

  return (
    <svg
      ref={drawing}
      className="sheet"
      viewBox={`-0.4 -0.4 ${area.width + 0.8} ${area.height + 0.8}`}
      role="group"
      aria-label="Satellite image of 7.7 by 7.7 kilometres"
    >
      <image href={image} width={area.width} height={area.height} preserveAspectRatio="none" />
      <rect className="neatline" width={area.width} height={area.height} />
      {places
        .filter((place) => place !== here)
        .map((place) => {
          const [x, y] = [place.column - area.column, place.row - area.row];
          const { column, row } = place;
          return (
            <g
              key={place.id}
              className="place"
              onClick={() => onMove({ ...parcel, column, row }, place.id)}
            >
              <rect className="shade" x={x} y={y} width={place.width} height={place.height} />
              <rect x={x} y={y} width={place.width} height={place.height} />
              <text x={x + place.width + 1.4} y={y + place.height / 2 + 1}>
                {labels[place.id]}
              </text>
            </g>
          );
        })}

      <g
        className="square"
        transform={`translate(${left} ${top})`}
        tabIndex={0}
        role="application"
        aria-roledescription="movable square"
        aria-label={`Parcel at column ${parcel.column}, row ${parcel.row}. Move it with the arrow keys.`}
        onPointerDown={start}
        onPointerMove={drag}
        onPointerUp={() => (grip.current = undefined)}
        onPointerCancel={() => (grip.current = undefined)}
        onKeyDown={step}
      >
        <rect className="grip" x={-3} y={-3} width={parcel.width + 6} height={parcel.height + 6} />
        {pixels?.map((pixel, i) => (
          <rect
            key={i}
            className={kind(pixel)}
            x={i % parcel.width}
            y={Math.floor(i / parcel.width)}
            width={1.02}
            height={1.02}
          />
        ))}
        <rect className="halo" width={parcel.width} height={parcel.height} />
        <rect className="edge" width={parcel.width} height={parcel.height} />
        {here && (
          <text x={parcel.width + 1.4} y={parcel.height / 2 + 1}>
            {labels[here.id]}
          </text>
        )}
      </g>

      <g
        className="scale"
        transform={`translate(${area.width - KILOMETRE - 4} ${area.height - 4})`}
      >
        <path className="shade" d={`M0 -1.4v1.4h${KILOMETRE}v-1.4`} />
        <path d={`M0 -1.4v1.4h${KILOMETRE}v-1.4`} />
        <text x={KILOMETRE / 2} y={-1.4} textAnchor="middle">
          1 km
        </text>
      </g>
    </svg>
  );
}

/** What a pixel looks like on one photo. An agreement then compares it with older ones. */
export function kind({ clear, index }: Pixel): "cloud" | "forest" | "lost" {
  return clear ? (index >= FOREST ? "forest" : "lost") : "cloud";
}
