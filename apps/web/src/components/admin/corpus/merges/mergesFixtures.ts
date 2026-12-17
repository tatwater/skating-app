import type { HazardType } from '@skating/core';
import { polygonUnion, zonedInstant } from '@skating/core';

import { MASCOMA_POLYGON } from '../../body/frame/mascomaFixtures';
import type { MergePersonView, MergePinView, MergeShapes, MergeView } from './mergesModel';

/**
 * **Hazard merges as the board draws them** (Co2) — every person, lake and time invented, as the
 * board's are; Mascoma Lake's outline is its real one, the pins drawn off its east shore.
 */

export const ZONE = 'America/New_York';
/** The board's clock: Wed 14 Oct 2026, noon. */
export const NOW = zonedInstant(2026, 10, 14, 12 * 60, ZONE);
export const CURRENT = 2026;
const at = (y: number, mo: number, d: number, h: number, m: number) =>
  zonedInstant(y, mo, d, h * 60 + m, ZONE);

const person = (name: string, handle: string | null = null): MergePersonView => ({
  name,
  handle,
  deleted: false,
});
export const ROB = person('Rob Tremblay', 'rtremblay');
export const PAT = person('Pat Lacasse', 'mascoma_pat');
export const KATE = person('Kate Donovan', 'kdonovan');
export const LUC = person('Luc Pelletier');
export const JAMIE = person('Jamie Moreau', 'jm_ice');
export const GONE = { ...person('Deleted Skater'), deleted: true } as MergePersonView;
export const SARAH = person('Sarah Berman');
export const MATT = person('Matt Steinberg');
export const TEAGAN = person('Teagan');

const pin = (
  id: string,
  type: HazardType,
  by: MergePersonView | null,
  reportedAt: number,
  extra: Partial<MergePinView> = {},
): MergePinView =>
  ({
    hazardId: id,
    type,
    by,
    reportedAt,
    confirms: 0,
    status: 'active',
    leftLakeAt: null,
    hidden: false,
    withdrawn: false,
    subArea: null,
    ...extra,
  }) as MergePinView;

const lake = (id: string, name: string) => ({ id, name }) as NonNullable<MergeView['lake']>;
export const MASCOMA_LAKE = lake('wb_mascoma', 'Mascoma Lake');
const CRYSTAL = lake('wb_crystal', 'Crystal Lake');
const SUNAPEE = lake('wb_sunapee', 'Lake Sunapee');

const merge = (
  view: Omit<MergeView, 'actionId' | 'keptId' | 'triggeredBy'> & {
    actionId: string;
    keptId?: string | null;
    triggeredBy?: MergeView['triggeredBy'];
  },
): MergeView =>
  ({
    triggeredBy: 'folded',
    ...view,
    keptId: view.keptId === undefined ? (view.kept?.hazardId ?? null) : view.keptId,
  }) as MergeView;

/** The board's open merge: thin ice on Mascoma's north basin, Pat's pin folded into Rob's. */
export const MASCOMA_THIN = merge({
  actionId: 'ma_mascoma_thin',
  mergedAt: at(2026, 10, 13, 8, 52),
  season: 2026,
  lake: MASCOMA_LAKE,
  overlap: 0.74,
  kept: pin('hz_rob', 'thin_ice', ROB, at(2026, 10, 11, 7, 40), {
    confirms: 3,
    subArea: 'North basin',
  }),
  folded: pin('hz_pat', 'thin_ice', PAT, at(2026, 10, 13, 8, 52), { subArea: 'North basin' }),
  state: { kind: 'merged' },
  town: { name: 'Enfield', state: 'NH' },
});

export const CRYSTAL_LEAD = merge({
  actionId: 'ma_crystal',
  mergedAt: at(2026, 10, 12, 16, 20),
  season: 2026,
  lake: CRYSTAL,
  overlap: 0.58,
  kept: pin('hz_kate', 'open_water', KATE, at(2026, 10, 10, 9, 5), { confirms: 2 }),
  folded: pin('hz_luc', 'open_water', LUC, at(2026, 10, 12, 16, 20)),
  state: { kind: 'merged' },
});

export const REASON = 'Two soft spots side by side, not one';

/** After the press: the board's *done*. */
export const MASCOMA_DONE = merge({
  ...MASCOMA_THIN,
  state: { kind: 'unmerged', by: TEAGAN, at: at(2026, 10, 14, 14, 12), reason: REASON },
});

/** A colleague unmerged it first (no reason given). */
export const MASCOMA_BY_SARAH = merge({
  ...MASCOMA_THIN,
  state: { kind: 'unmerged', by: SARAH, at: at(2026, 10, 14, 14, 11), reason: null },
});

/** Last winter's open merge: a pressure ridge across Mascoma's north basin. */
export const MASCOMA_RIDGE = merge({
  actionId: 'ma_ridge',
  mergedAt: at(2026, 2, 13, 10, 41),
  season: 2025,
  lake: MASCOMA_LAKE,
  overlap: 0.72,
  kept: pin('hz_rob_ridge', 'pressure_ridge', ROB, at(2026, 2, 9, 8, 15), {
    confirms: 5,
    subArea: 'North basin',
  }),
  folded: pin('hz_pat_ridge', 'pressure_ridge', PAT, at(2026, 2, 13, 10, 41), {
    subArea: 'North basin',
  }),
  state: { kind: 'merged' },
  town: { name: 'Enfield', state: 'NH' },
});

/** Last winter on Sunapee: the folded pin's skater has deleted their account. */
export const SUNAPEE_CRACK = merge({
  actionId: 'ma_sunapee',
  mergedAt: at(2026, 1, 25, 9, 18),
  season: 2025,
  lake: SUNAPEE,
  overlap: 0.64,
  kept: pin('hz_jamie', 'wet_crack', JAMIE, at(2026, 1, 24, 15, 10), { confirms: 1 }),
  folded: pin('hz_gone', 'wet_crack', GONE, at(2026, 1, 25, 9, 18)),
  state: { kind: 'merged' },
  town: { name: 'Sunapee', state: 'NH' },
});

/** The same, its folded pin erased since (its author withdrew it). */
export const SUNAPEE_ERASED = merge({ ...SUNAPEE_CRACK, folded: null, state: { kind: 'erased' } });

/** This winter's list, newest first. */
export const NOW_ROWS: readonly MergeView[] = [MASCOMA_THIN, CRYSTAL_LEAD];
export const DONE_ROWS: readonly MergeView[] = [MASCOMA_DONE, CRYSTAL_LEAD];

const LAKES = [
  ['Mascoma Lake', 'North basin'],
  ['Crystal Lake', null],
  ['Lake Sunapee', null],
  ['Goose Pond', null],
  ['Squam Lake', 'Rattlesnake Cove'],
  ['Lake Fairlee', null],
  ['Lake Morey', null],
  ['Post Pond', null],
  ['Newfound Lake', null],
] as const;
const TYPES: readonly HazardType[] = [
  'pressure_ridge',
  'open_water',
  'wet_crack',
  'thin_ice',
  'spring_current',
];
const SKATERS = [ROB, PAT, KATE, LUC, JAMIE];

/** Last winter's list: three written out and thirty-one composed, 34 in all, 3 unmerged. */
export const LAST_ROWS: readonly MergeView[] = (() => {
  const out: MergeView[] = [MASCOMA_RIDGE, SUNAPEE_CRACK];
  out.splice(
    1,
    0,
    merge({
      ...CRYSTAL_LEAD,
      actionId: 'ma_crystal_last',
      mergedAt: at(2026, 2, 5, 16, 2),
      season: 2025,
      state: { kind: 'unmerged', by: SARAH, at: at(2026, 2, 6, 9, 30), reason: null },
    }),
  );
  for (let i = 0; i < 31; i++) {
    const when = at(2026, 1, 22, 9, 0) - i * 2.9 * 86_400_000 - (i % 5) * 3_600_000;
    const [name, sub] = LAKES[i % LAKES.length] as (typeof LAKES)[number];
    const a = SKATERS[i % 5] as MergePersonView;
    const b = SKATERS[(i + 2) % 5] as MergePersonView;
    const type = TYPES[i % TYPES.length] as HazardType;
    out.push(
      merge({
        actionId: `ma_last_${i}`,
        mergedAt: when,
        season: 2025,
        lake: lake(`wb_${i % LAKES.length}`, name),
        overlap: i < 6 ? null : 0.51 + ((i * 7) % 38) / 100,
        kept: pin(`hz_k${i}`, type, a, when - (1 + (i % 4)) * 86_400_000, {
          confirms: 1 + (i % 6),
          subArea: i % 2 === 0 ? sub : null,
        }),
        folded: pin(`hz_f${i}`, type, b, when),
        state:
          i === 9
            ? { kind: 'unmerged', by: MATT, at: when + 86_400_000, reason: null }
            : { kind: 'merged' },
      }),
    );
  }
  return out;
})();

// ── The map ──────────────────────────────────────────────────────────────────────────────────────

type Ring = [number, number][];
const M_PER_DEG_LAT = 111_320;
const offset = ([lng, lat]: [number, number], east: number, north: number): [number, number] => [
  lng + east / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)),
  lat + north / M_PER_DEG_LAT,
];
/** An irregular ellipse of rx × ry meters about `c`, turned by `rot` degrees. */
function blob(c: [number, number], rx: number, ry: number, rot: number, seed: number): Ring {
  const k = (rot * Math.PI) / 180;
  const n = 34;
  const ring: Ring = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI;
    const j = 1 + 0.06 * Math.sin(3 * t + seed) + 0.04 * Math.sin(5 * t + seed * 2);
    const x = rx * Math.cos(t) * j;
    const y = ry * Math.sin(t) * j;
    ring.push(offset(c, x * Math.cos(k) - y * Math.sin(k), x * Math.sin(k) + y * Math.cos(k)));
  }
  ring.push(ring[0] as [number, number]);
  return ring;
}
/** A line buffered `w` meters each side: points in meters east and north of `p`. */
function band(p: [number, number], pts: readonly [number, number][], w: number): Ring {
  const left: Ring = [];
  const right: Ring = [];
  pts.forEach(([x, y], i) => {
    const a = pts[Math.max(0, i - 1)] as [number, number];
    const c = pts[Math.min(pts.length - 1, i + 1)] as [number, number];
    const dx = c[0] - a[0];
    const dy = c[1] - a[1];
    const d = Math.hypot(dx, dy) || 1;
    left.push(offset(p, x - (dy / d) * w, y + (dx / d) * w));
    right.push(offset(p, x + (dy / d) * w, y - (dx / d) * w));
  });
  const ring = [...right, ...left.reverse()];
  ring.push(ring[0] as [number, number]);
  return ring;
}
const poly = (ring: Ring): GeoJSON.Polygon => ({ type: 'Polygon', coordinates: [ring] });

const THIN: [number, number] = [-72.1655, 43.6438];
const KEPT_THIN = poly(blob(THIN, 56, 36, 18, 11));
const FOLDED_THIN = poly(blob(offset(THIN, 17, -7), 54, 33, 8, 29));
/** The kept pin's outline while merged: both drawings as one (a stand-in for their union). */
/** The kept pin's stored footprint while merged: the true union of the two drawings, as the server folds it. */
const UNION_THIN = polygonUnion([KEPT_THIN, FOLDED_THIN]) as GeoJSON.Polygon | GeoJSON.MultiPolygon;

export const MASCOMA_OUTLINE = MASCOMA_POLYGON as GeoJSON.Polygon | GeoJSON.MultiPolygon;

export const THIN_SHAPES = {
  lakeId: MASCOMA_LAKE.id,
  kept: { drawn: KEPT_THIN, shown: UNION_THIN },
  folded: { drawn: FOLDED_THIN, shown: FOLDED_THIN },
} as MergeShapes;
/** The folded pin erased since: the kept pin alone, its own outline (a story draws Mascoma's). */
export const ERASED_SHAPES = {
  lakeId: MASCOMA_LAKE.id,
  kept: { drawn: KEPT_THIN, shown: KEPT_THIN },
  folded: null,
} as MergeShapes;
/** Apart: each pin's own outline again. */
export const THIN_SHAPES_APART = {
  ...THIN_SHAPES,
  kept: { drawn: KEPT_THIN, shown: KEPT_THIN },
} as MergeShapes;

const RP: [number, number] = [-72.1676, 43.644];
const RIDGE: [number, number][] = [
  [-300, -46],
  [-150, -14],
  [0, 4],
  [150, 12],
  [290, 34],
];
const KEPT_RIDGE = poly(band(RP, RIDGE, 12));
const FOLDED_RIDGE = poly(
  band(
    RP,
    RIDGE.slice(0, 4).map(([x, y]) => [x + 40, y + 8] as [number, number]),
    11,
  ),
);
export const RIDGE_SHAPES = {
  lakeId: MASCOMA_LAKE.id,
  kept: {
    drawn: KEPT_RIDGE,
    shown: polygonUnion([KEPT_RIDGE, FOLDED_RIDGE]) as GeoJSON.Polygon | GeoJSON.MultiPolygon,
  },
  folded: { drawn: FOLDED_RIDGE, shown: FOLDED_RIDGE },
} as MergeShapes;
