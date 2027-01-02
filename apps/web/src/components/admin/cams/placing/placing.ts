import {
  type CameraFacing,
  type CameraPlacement,
  DEFAULT_VIEW_WIDTH_DEG,
  type LatLng,
  MAX_VIEW_WIDTH_DEG,
  MIN_VIEW_WIDTH_DEG,
  type Placed,
} from '@skating/core';

/**
 * Placing a camera: what's on the map, what somebody has moved, and what each button sends. The page
 * around it only draws this.
 *
 * Moving the pin or turning the wedge changes a **draft**, not the camera, so skaters never see one half
 * placed. {@link whatToSave} turns the two into one write.
 */

/** A placement as the page holds it. `null` is a part it doesn't have. */
export interface Placement {
  point: LatLng | null;
  bearingDeg: number | null;
  widthDeg: number | null;
}

export const placementOf = (camera: CameraPlacement): Placement => ({
  point: camera.pin?.point ?? null,
  bearingDeg: camera.direction?.bearingDeg ?? null,
  widthDeg: camera.width?.widthDeg ?? null,
});

/** What the page opens on: the camera's own, with the usual width where it has a direction and no width. */
export function openingPlacement(camera: CameraPlacement): Placement {
  const held = placementOf(camera);
  return held.bearingDeg !== null && held.widthDeg === null
    ? { ...held, widthDeg: DEFAULT_VIEW_WIDTH_DEG }
    : held;
}

export const samePoint = (a: LatLng | null, b: LatLng | null): boolean =>
  a === b || (a !== null && b !== null && a.lat === b.lat && a.lng === b.lng);

export const samePlacement = (a: Placement, b: Placement): boolean =>
  samePoint(a.point, b.point) && a.bearingDeg === b.bearingDeg && a.widthDeg === b.widthDeg;

/** The wedge to draw, if there's a direction. */
export const facingOf = ({ bearingDeg, widthDeg }: Placement): CameraFacing | null =>
  bearingDeg === null ? null : { bearingDeg, widthDeg: widthDeg ?? DEFAULT_VIEW_WIDTH_DEG };

/** What a button writes, or `null` with nothing to say. */
export type PlacementWrite =
  | { do: 'confirm'; saw: { point?: LatLng; bearingDeg?: number; widthDeg?: number } }
  | {
      do: 'place';
      to: { point?: LatLng | null; bearingDeg?: number | null; widthDeg?: number | null };
    };

const isGuess = (part: { placed: Placed } | undefined) => part?.placed.from === 'guess';

/**
 * The write for what's on screen.
 *
 * - **As the camera has it:** *That's right*, with every part seen, so the server can refuse if one moved.
 * - **Otherwise:** each part that differs, and each guess left alone, which this person saw and is vouching
 *   for. A published part left alone isn't sent: it would stop being its source's.
 */
export function whatToSave(camera: CameraPlacement, shown: Placement): PlacementWrite | null {
  const held = placementOf(camera);
  const { pin, direction, width } = camera;
  if (samePlacement(held, shown)) {
    if (![pin, direction, width].some(isGuess)) return null;
    return {
      do: 'confirm',
      saw: {
        ...(held.point !== null && { point: held.point }),
        ...(held.bearingDeg !== null && { bearingDeg: held.bearingDeg }),
        ...(held.widthDeg !== null && { widthDeg: held.widthDeg }),
      },
    };
  }
  return {
    do: 'place',
    to: {
      ...((isGuess(pin) || !samePoint(held.point, shown.point)) && { point: shown.point }),
      ...((isGuess(direction) || held.bearingDeg !== shown.bearingDeg) && {
        bearingDeg: shown.bearingDeg,
      }),
      ...((isGuess(width) || held.widthDeg !== shown.widthDeg) && { widthDeg: shown.widthDeg }),
    },
  };
}

// ── Moving it ───────────────────────────────────────────────────────────────────────────────────

/** A direction in whole degrees, 0 to 359. */
export const wholeBearing = (deg: number): number => ((Math.round(deg) % 360) + 360) % 360;

const wholeWidth = (deg: number): number =>
  Math.min(MAX_VIEW_WIDTH_DEG, Math.max(MIN_VIEW_WIDTH_DEG, Math.round(deg)));

export const turnedTo = (p: Placement, deg: number): Placement => ({
  ...p,
  bearingDeg: wholeBearing(deg),
  widthDeg: p.widthDeg ?? DEFAULT_VIEW_WIDTH_DEG,
});

export const widenedTo = (p: Placement, deg: number): Placement => ({
  ...p,
  widthDeg: wholeWidth(deg),
});

/** Without a direction there's no width to speak of. */
export const withoutDirection = (p: Placement): Placement => ({
  ...p,
  bearingDeg: null,
  widthDeg: null,
});

/** Which way a point on screen lies from another, in degrees from north. The map is always north up. */
export const bearingOnScreen = (
  from: { x: number; y: number },
  to: { x: number; y: number },
): number => (Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI;

/** The width that puts the wedge's edge at `edgeDeg`, turning about its middle. */
export function widthToEdge(bearingDeg: number, edgeDeg: number): number {
  const off = Math.abs(((((edgeDeg - bearingDeg) % 360) + 540) % 360) - 180);
  return wholeWidth(off * 2);
}

// ── Drafts, kept for when somebody leaves halfway ───────────────────────────────────────────────

const DRAFTS_KEY = 'gli.admin.cams.placing';

interface Draft {
  /** What the camera said when it was moved: a draft over anything else is out of date. */
  over: Placement;
  to: Placement;
}

function readDrafts(): Record<string, Draft> {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(DRAFTS_KEY) ?? '{}');
    return typeof kept === 'object' && kept !== null ? (kept as Record<string, Draft>) : {};
  } catch {
    return {};
  }
}

function isPlacement(p: unknown): p is Placement {
  if (typeof p !== 'object' || p === null) return false;
  const { point, bearingDeg, widthDeg } = p as Record<keyof Placement, unknown>;
  const at = point as LatLng | null | undefined;
  return (
    (at === null || (Number.isFinite(at?.lat) && Number.isFinite(at?.lng))) &&
    [bearingDeg, widthDeg].every((d) => d === null || Number.isFinite(d))
  );
}

/** What somebody had moved this camera to on this computer, if the camera hasn't changed since. */
export function keptDraft(cameraId: string, held: Placement): Placement | null {
  const draft = readDrafts()[cameraId];
  if (!isPlacement(draft?.to) || !isPlacement(draft.over)) return null;
  return samePlacement(draft.over, held) ? draft.to : null;
}

/** Keep a draft, or forget it with `null`. Where storage is blocked, it lasts as long as the page. */
export function keepDraft(cameraId: string, held: Placement, to: Placement | null): void {
  const { [cameraId]: _old, ...others } = readDrafts();
  const next = to === null ? others : { ...others, [cameraId]: { over: held, to } };
  try {
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(next));
  } catch {
    // Full or blocked: the page still holds it.
  }
}

// ── The queue's order ───────────────────────────────────────────────────────────────────────────

/**
 * The order cameras come up in, **fixed once they're first read** so confirming one never shuffles the
 * rest: a new one joins the end, and a confirmed one keeps its place for *Back*.
 */
export function withNew(order: readonly string[], waiting: readonly string[]): readonly string[] {
  const fresh = waiting.filter((id) => !order.includes(id));
  return fresh.length === 0 ? order : [...order, ...fresh];
}

/** The next few still waiting after this one, starting over from the top. */
export function comingAfter(
  order: readonly string[],
  at: string | null,
  waiting: readonly string[],
  most: number,
): string[] {
  const from = at === null ? 0 : order.indexOf(at) + 1;
  const left = new Set(waiting);
  return [...order.slice(from), ...order.slice(0, from)]
    .filter((id) => id !== at && left.has(id))
    .slice(0, most);
}

/** The next camera still waiting after this one; `null` once none is left. */
export const nextWaiting = (
  order: readonly string[],
  at: string,
  waiting: readonly string[],
): string | null => comingAfter(order, at, waiting, 1)[0] ?? null;

/** The camera before this one, checked or not; `null` at the top. */
export const previousOf = (order: readonly string[], at: string): string | null =>
  order[order.indexOf(at) - 1] ?? null;
