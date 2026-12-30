import type { CSSProperties } from 'react';

import { STAGE } from '../publicWords';
import s from './stage.module.css';

/**
 * **The lake's label**: a dot on the ice at Mascoma's center of mass with rings spreading from it, and
 * a line from the dot to the name.
 *
 * **Where it goes is measured in the picture's own units, and how large it is isn't.** The name's top
 * left corner is pinned to a place on the land (`name`) with no lake to its right or below, however
 * far you go, so it's clear of the water in every window, whatever size its words are. The story
 * *Label clears the lake* holds that against the picture itself. The line passes under the islands.
 *
 * The two layouts show two pictures, so each has its own places; CSS shows one.
 */

/** How far the picture's camera is tipped: a circle on the ice is this much as tall as it is wide. */
const PITCH = 0.71;

/** In board pixels of each layout's picture: 2200 × 900 wide, 490 × 1000 tall. */
export const LAKE_PLACES = {
  wide: { dot: { x: 1038.8, y: 483.1 }, name: { x: 1094, y: 568 } },
  tall: { dot: { x: 296, y: 607.1 }, name: { x: 328, y: 656 } },
} as const;

/** Half as wide as the drawing, the outermost ring and its line inside it. */
const HALF = 24;
const DOT = 2.75;
/**
 * From the dot out: each ring's radius, and how much of the light is left in it. Even the last is
 * brighter than the depth lines it crosses, or it reads as one of them.
 */
const RINGS = [
  { radius: 7, light: 1 },
  { radius: 14, light: 0.88 },
  { radius: 22, light: 0.74 },
] as const;

function Mark({ layout, className }: { layout: keyof typeof LAKE_PLACES; className?: string }) {
  const { dot, name } = LAKE_PLACES[layout];
  const [dx, dy] = [name.x - dot.x, name.y - dot.y];
  const places = {
    '--x': dot.x,
    '--y': dot.y,
    '--dx': dx,
    '--dy': dy,
    '--run': Math.hypot(dx, dy).toFixed(2),
    '--turn': `${Math.atan2(dy, dx).toFixed(4)}rad`,
  } as CSSProperties;
  return (
    <div
      data-slot="lake-mark"
      data-layout={layout}
      className={`${s.lake} ${className ?? ''}`}
      style={places}
    >
      <div className={s.pointer}>
        <div className={s.line} />
      </div>
      <svg
        aria-hidden="true"
        className={s.ripple}
        viewBox={`${-HALF} ${-HALF} ${2 * HALF} ${2 * HALF}`}
        fill="none"
      >
        {RINGS.map(({ radius, light }) => (
          <g key={radius} opacity={light}>
            <ellipse
              rx={radius}
              ry={radius * PITCH}
              stroke="#FFFFFF"
              strokeWidth={1.25}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
        <ellipse rx={DOT} ry={DOT * PITCH} fill="#FFFFFF" />
      </svg>
      <div data-slot="lake-name" className={s.lakeName}>
        <span className={s.badge}>{STAGE.lake}</span>
        <span className={s.town}>{STAGE.town}</span>
      </div>
    </div>
  );
}

export function LakeMark() {
  return (
    <>
      <Mark layout="wide" className={s.lakeWide} />
      <Mark layout="tall" className={s.lakeTall} />
    </>
  );
}
