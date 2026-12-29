import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Pixel, World } from "../lib/world";
import type { Chosen } from "../App";

const GRID = 16;
const KILOMETRE = 1_000 / 60;

interface Props {
  world: World;
  chosen: Chosen;
  day: string;
  pixels?: Pixel[];
  labels: Record<string, string>;
  onChoose(chosen: Chosen): void;
}

/** The satellite picture as a map sheet. One unit of the drawing is one 60 m pixel. */
export function Sheet({ world, chosen, day, pixels, labels, onChoose }: Props) {
  const drawing = useRef<SVGSVGElement>(null);
  const grip = useRef<{ x: number; y: number }>(undefined);
  const area = world.area(chosen.area);
  const { parcel } = chosen;
  const [left, top] = [parcel.column - area.column, parcel.row - area.row];
  const places = world.places.filter((place) => place.area === area.name);

  const move = (x: number, y: number) => {
    const clamp = (value: number, size: number) => Math.min(Math.max(Math.round(value), 0), size);
    const column = area.column + clamp(x, area.width - parcel.width);
    const row = area.row + clamp(y, area.height - parcel.height);
    if (column === parcel.column && row === parcel.row) return;
    const same = places.find((place) => place.column === column && place.row === row);
    onChoose({ area: area.name, parcel: { ...parcel, column, row }, place: same?.id });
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
    move(x - grip.current.x, y - grip.current.y);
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
    const size = event.shiftKey ? parcel.width : 1;
    move(left + by[0] * size, top + by[1] * size);
  };

  const ticks = Array.from({ length: area.width / GRID + 1 }, (_, i) => i * GRID);
  return (
    <svg
      ref={drawing}
      className="sheet"
      viewBox={`-11.5 -3.5 ${area.width + 15} ${area.height + 11}`}
      role="group"
      aria-label="Satellite picture of 7.7 by 7.7 kilometres"
    >
      <image
        href={world.background(area.name, day)}
        width={area.width}
        height={area.height}
        preserveAspectRatio="none"
      />
      <rect className="neatline" width={area.width} height={area.height} />
      <rect
        className="frame"
        x={-1.2}
        y={-1.2}
        width={area.width + 2.4}
        height={area.height + 2.4}
      />
      {ticks.map((at) => (
        <g key={at} className="ticks">
          <path
            d={`M${at} -1.2v-1.6M${at} ${area.height + 1.2}v1.6M-1.2 ${at}h-1.6M${area.width + 1.2} ${at}h1.6`}
          />
          {at % 32 === 0 && (
            <>
              <text x={at} y={area.height + 5.6} textAnchor="middle">
                {area.column + at}
              </text>
              <text x={-3.4} y={at + 0.9} textAnchor="end">
                {area.row + at}
              </text>
            </>
          )}
        </g>
      ))}

      {places
        .filter((place) => place.id !== chosen.place)
        .map((place) => {
          const [x, y] = [place.column - area.column, place.row - area.row];
          const choose = () =>
            onChoose({ area: area.name, parcel: world.parcel(place), place: place.id });
          return (
            <g key={place.id} className="place" onClick={choose}>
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
        {chosen.place && (
          <text x={parcel.width + 1.4} y={parcel.height / 2 + 1}>
            {labels[chosen.place]}
          </text>
        )}
      </g>

      <g
        className="scale"
        transform={`translate(${area.width - KILOMETRE - 4} ${area.height - 4})`}
      >
        <path d={`M0 -1.4v1.4h${KILOMETRE}v-1.4`} />
        <text x={KILOMETRE / 2} y={-1.4} textAnchor="middle">
          1 km
        </text>
      </g>
    </svg>
  );
}

export function kind({ clear, forest }: Pixel): "cloud" | "forest" | "lost" {
  return clear ? (forest ? "forest" : "lost") : "cloud";
}
