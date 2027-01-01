import { destinationPoint, type LatLng, VIEW_WEDGE_METERS, viewWedgeRing } from '@skating/core';
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useRef } from 'react';

import { MapHandle } from '@/components/kit/map-handle';
import { CameraMark } from '@/components/kit/map-marks';
import type { MapSurface, Point } from '@/lib/mapSurface';
import { mapInkStyle } from '../../body/map/mapInks';
import {
  bearingOnScreen,
  facingOf,
  type Placement,
  turnedTo,
  widenedTo,
  widthToEdge,
} from './placing';

/**
 * The camera on the map, to take hold of: its mark moves it, the handle on the wedge's far edge turns it,
 * and the one on its side makes it wider. The arrow keys do each too, and Shift takes bigger steps.
 */

/** How near and far from the mark the turning handle may stand, however far the map is zoomed. */
const TURN_PX = { least: 84, most: 220 };
/** How near the map's edge it may come, where there's room to hold it in. */
const EDGE_PX = 24;
/** The widening handle stands this much of the way out, so the two never meet on a thin wedge. */
const WIDEN_AT = 0.58;

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const along = (from: Point, deg: number, px: number): Point => ({
  x: from.x + px * Math.sin((deg * Math.PI) / 180),
  y: from.y - px * Math.cos((deg * Math.PI) / 180),
});

/** How far a line from `from` runs before it's {@link EDGE_PX} from the map's edge. */
function roomAlong(from: Point, deg: number, { width, height }: MapSurface): number {
  const { x, y } = along({ x: 0, y: 0 }, deg, 1);
  const across = x > 0 ? (width - EDGE_PX - from.x) / x : (EDGE_PX - from.x) / x;
  const down = y > 0 ? (height - EDGE_PX - from.y) / y : (EDGE_PX - from.y) / y;
  return Math.min(x === 0 ? Infinity : across, y === 0 ? Infinity : down);
}

const WHITE = { '--handle': 'var(--fg)' } as CSSProperties;

/** One handle's pointer and arrow keys. `grab` is how far off its middle it was taken hold of. */
function useHold(
  onDrag: (to: Point) => void,
  onNudge: (dx: number, dy: number, far: boolean) => void,
) {
  const grab = useRef<{ id: number; dx: number; dy: number } | null>(null);
  return (at: Point) => ({
    x: at.x,
    y: at.y,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 || !e.isPrimary) return;
      grab.current = { id: e.pointerId, dx: e.clientX - at.x, dy: e.clientY - at.y };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const held = grab.current;
      if (held?.id !== e.pointerId) return;
      onDrag({ x: e.clientX - held.dx, y: e.clientY - held.dy });
    },
    onPointerUp: () => {
      grab.current = null;
    },
    onPointerCancel: () => {
      grab.current = null;
    },
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      const way = ARROWS[e.key];
      if (way === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      onNudge(way[0], way[1], e.shiftKey);
    },
  });
}

export function PlaceOverlay({
  surface,
  shown,
  onChange,
  overAerial,
}: {
  surface: MapSurface;
  shown: Placement;
  /** Absent: it's only looked at. */
  onChange?: ((next: Placement) => void) | undefined;
  overAerial: boolean;
}) {
  const { point } = shown;
  const facing = facingOf(shown);
  const put = (at: Point) => onChange?.({ ...shown, point: surface.unproject(at) as LatLng });
  const pin = point === null ? null : surface.project([point.lng, point.lat]);
  const move = useHold(put, (dx, dy, far) => {
    const step = far ? 20 : 2;
    if (pin !== null) put({ x: pin.x + dx * step, y: pin.y + dy * step });
  });
  const turn = useHold(
    (to) => pin !== null && onChange?.(turnedTo(shown, bearingOnScreen(pin, to))),
    (dx, dy, far) =>
      facing !== null &&
      onChange?.(turnedTo(shown, facing.bearingDeg + (dx - dy) * (far ? 15 : 1))),
  );
  const widen = useHold(
    (to) =>
      pin !== null &&
      facing !== null &&
      onChange?.(widenedTo(shown, widthToEdge(facing.bearingDeg, bearingOnScreen(pin, to)))),
    (dx, dy, far) =>
      facing !== null && onChange?.(widenedTo(shown, facing.widthDeg + (dx - dy) * (far ? 20 : 2))),
  );
  if (point === null || pin === null) return null;

  const ring = facing === null ? [] : viewWedgeRing(point, facing).map((c) => surface.project(c));
  const edge = destinationPoint(point, 0, VIEW_WEDGE_METERS);
  const far = surface.project([edge.lng, edge.lat]);
  const room = facing === null ? 0 : roomAlong(pin, facing.bearingDeg, surface);
  const out = Math.max(
    TURN_PX.least,
    Math.min(TURN_PX.most, room, Math.hypot(far.x - pin.x, far.y - pin.y)),
  );
  const turnAt = facing === null ? null : along(pin, facing.bearingDeg, out);
  return (
    <div
      data-slot="cam-place-overlay"
      className="pointer-events-none absolute inset-0 overflow-hidden *:pointer-events-auto"
      style={{ '--map-ground': 'var(--map-earth)', ...mapInkStyle(overAerial) } as CSSProperties}
    >
      <svg
        aria-hidden="true"
        width={surface.width}
        height={surface.height}
        className="pointer-events-none! absolute top-0 left-0"
      >
        {facing !== null && (
          <polygon
            data-slot="cam-wedge"
            points={ring.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
            strokeWidth={1.5}
            className="fill-fg/25 stroke-fg"
          />
        )}
        {turnAt !== null && onChange !== undefined && (
          <line
            x1={pin.x}
            y1={pin.y}
            x2={turnAt.x}
            y2={turnAt.y}
            strokeWidth={1}
            strokeDasharray="3 3"
            className="stroke-fg"
          />
        )}
      </svg>
      {onChange === undefined ? (
        <span
          className="absolute top-0 left-0"
          style={{ transform: `translate(${pin.x}px, ${pin.y}px) translate(-50%, -50%)` }}
        >
          <CameraMark big />
        </span>
      ) : (
        <>
          {facing !== null && turnAt !== null && (
            <>
              <MapHandle
                kind="size"
                aria-label={`How wide it sees, ${facing.widthDeg}°`}
                style={WHITE}
                {...widen(along(pin, facing.bearingDeg + facing.widthDeg / 2, out * WIDEN_AT))}
              />
              <MapHandle
                kind="target"
                aria-label={`Which way it looks, ${facing.bearingDeg}°`}
                style={WHITE}
                {...turn(turnAt)}
              />
            </>
          )}
          <MapHandle
            kind="point"
            face={<CameraMark big />}
            aria-label="Where it stands"
            {...move(pin)}
          />
        </>
      )}
    </div>
  );
}
