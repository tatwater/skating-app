import { STAGE } from '../publicWords';
import s from './stage.module.css';

/**
 * **The lake's label**: a scope lying on the ice at Mascoma's center of mass, and a line from its dot
 * to the name.
 *
 * The scope is drawn on the ground plane, then put through the picture's own camera, so its ticks run
 * with the map grid on the water and its arrow is at true north. The name faces us. Every number is
 * the board's (`marker` in `boards.cjs`); the two layouts draw it at two sizes, and CSS shows one.
 */

/** How far the picture's camera is tipped: a circle on the ice is this much as tall as it is wide. */
const PITCH = 0.71;
/** Which way true north runs in the picture, in radians off straight up. */
const NORTH = 1.29;

const SIZES = {
  wide: { center: 48, run: 88, radius: 23, dot: 5.5, line: 1.5 },
  tall: { center: 32, run: 42, radius: 15, dot: 4, line: 1.2 },
} as const;

/** The scope's drawing at one size: its box, the four ticks and the arrow on the north one. */
export function scope(layout: keyof typeof SIZES) {
  const { center: c, run, radius: r, ...rest } = SIZES[layout];
  const [sin, cos] = [Math.sin(NORTH), Math.cos(NORTH)];
  /** Where a point `east` and `north` of the mark, on the ice, lands on the screen. */
  const at = (east: number, north: number) =>
    `${(c + east * cos + north * sin).toFixed(2)} ${(c + PITCH * (east * sin - north * cos)).toFixed(2)}`;
  const ticks = [
    [1, 0],
    [-1, 0],
    [0, -1],
    [0, 1],
  ] as const;
  return {
    ...rest,
    center: c,
    radius: r,
    end: c + run,
    box: c + run + 2,
    ticks: ticks
      .map(([e, n]) => `M${at(e * r * 0.72, n * r * 0.72)}L${at(e * r * 1.36, n * r * 1.36)}`)
      .join(''),
    arrow: `M${at(0, r * 1.95)}L${at(r * 0.3, r * 1.3)}L${at(0, r * 1.44)}L${at(-r * 0.3, r * 1.3)}Z`,
  };
}

function Mark({ layout, className }: { layout: keyof typeof SIZES; className?: string }) {
  const { center: c, radius, dot, line, end, box, ticks, arrow } = scope(layout);
  return (
    <div className={`${s.lake} ${className ?? ''}`}>
      <svg aria-hidden="true" className={s.scope} viewBox={`0 0 ${box} ${box}`} fill="none">
        <ellipse
          cx={c}
          cy={c}
          rx={radius}
          ry={radius * PITCH}
          fill="#0B1C28"
          fillOpacity={0.22}
          stroke="#F2F8FA"
          strokeWidth={line}
        />
        <path d={ticks} stroke="#F2F8FA" strokeWidth={line} />
        <path d={arrow} fill="#FFFFFF" />
        <ellipse cx={c} cy={c} rx={dot} ry={dot * PITCH} fill="#FFFFFF" />
        <path d={`M${c} ${c}L${end} ${end}`} stroke="#F2F8FA" strokeWidth={1.2} />
      </svg>
      <div className={s.lakeName}>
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
