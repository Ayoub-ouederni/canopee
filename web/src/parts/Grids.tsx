import { useState } from "react";
import type { Pixel } from "../lib/world";
import { CLASSES } from "../lib/words";
import { FOREST } from "../../../sdk/rule.js";
import { kind } from "./Sheet";

/** The map that comes with the photo: nine 20 m pixels for each pixel of the parcel. */
export function DeliveredMap({ classes, width }: { classes: number[]; width: number }) {
  const side = width * 3;
  const names = [...new Set(classes)].map((value) => CLASSES[value]);
  return (
    <svg
      viewBox={`0 0 ${side} ${side}`}
      role="img"
      aria-label={`Map delivered with the photo: ${names.join(", ")}`}
    >
      {classes.map((value, i) => (
        <rect
          key={i}
          className={`class-${value}`}
          x={i % side}
          y={Math.floor(i / side)}
          width={1.03}
          height={1.03}
        />
      ))}
    </svg>
  );
}

interface Props {
  pixels: Pixel[];
  width: number;
  column: number;
  row: number;
}

/** What the contract sees. Pointing at a pixel shows its raw values. */
export function Contract({ pixels, width, column, row }: Props) {
  const [at, setAt] = useState<number>();
  const pixel = at === undefined ? undefined : pixels[at];
  return (
    <div className="pixels">
      <svg
        viewBox={`0 0 ${width} ${pixels.length / width}`}
        role="img"
        aria-label={`${pixels.filter((pixel) => kind(pixel) === "forest").length} forest pixels out of ${pixels.length}`}
        onPointerLeave={() => setAt(undefined)}
      >
        {pixels.map((pixel, i) => (
          <rect
            key={i}
            className={kind(pixel)}
            x={(i % width) + 0.03}
            y={Math.floor(i / width) + 0.03}
            width={0.94}
            height={0.94}
            onPointerEnter={() => setAt(i)}
          />
        ))}
      </svg>
      {pixel && at !== undefined && (
        <Values pixel={pixel} column={column + (at % width)} row={row + Math.floor(at / width)} />
      )}
    </div>
  );
}

function Values({ pixel, column, row }: { pixel: Pixel; column: number; row: number }) {
  // Sentinel-2 adds 1000 to every value.
  const [near, short] = [pixel.near - 1000, pixel.short - 1000];
  return (
    <p className="values">
      Pixel {column}, {row}: near infrared {near}, short-wave infrared {short}.{" "}
      {pixel.clear
        ? `Index ${pixel.index} of 200, dense forest from ${FOREST}.`
        : "Hidden, so it does not count."}
    </p>
  );
}
