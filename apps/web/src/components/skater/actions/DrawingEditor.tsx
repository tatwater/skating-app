import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { isPassageMarker, type LatLng, type Projection } from '@skating/core';
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/kit/button';
import { MapHandle, type MapHandleKind, type MapHandleProps } from '@/components/kit/map-handle';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import { cameWithWindow, watchTouch } from '../map/lastTouch';
import { panToShow } from '../map/showOnMap';
import { type OverlayMap, useMapProjection } from '../sheet/InstrumentOverlay';
import {
  type Box,
  besidePointOver,
  CROSSING_SNAP_PX,
  canClose,
  clearOfHandles,
  type Handle,
  pulledEdge,
  SPOT_RADIUS_RANGE_M,
  sidesOf,
} from './drawingEdit';
import { drawnPoints, drawnSize, isClosedArea, isDense, sizeCopy } from './hazardFlowModel';

/**
 * The handles over a hazard being drawn: every point of it, the middle of each side, the whole of it,
 * and a spot's edge. One set of them for the four ways to draw, and the same with a mouse, a finger or
 * the arrow keys.
 *
 * **A tap puts a point down and a drag moves one**, even where they land on each other. While the map is
 * listening, a tap on a handle is still a tap on the map under it, so a corner can go right beside
 * another; the one exception is an area's first corner, which stands out once there are corners enough,
 * and closes the area when it's pressed squarely. Nothing else closes one but *Done*.
 *
 * They are DOM, in the map's own overlay (`MapOverlay`): a second finger still pinches the map, and one
 * finger on a handle is the handle's.
 */

/** What the handles do. `HazardFlow` holds the drawing; this only says what a hand did to it. */
export interface DrawingEdits {
  /** A handle is held here, moved from there. */
  hold: (handle: Handle, to: LatLng, from: LatLng) => void;
  /** It's been put back where it was. */
  drop: () => void;
  /**
   * It was let go here, as sure as `reachMeters` when a hand did it. `more` when it's the same press going
   * on: a held arrow key.
   */
  move: (
    handle: Handle,
    to: LatLng,
    from: LatLng,
    how?: { more?: boolean; reachMeters?: number },
  ) => void;
  /** A spot, a size up or down. `more` as for a move. */
  resize: (direction: 1 | -1, how?: { more?: boolean }) => void;
  remove: (index: number) => void;
  /** An area's last side. */
  close: () => void;
  /** A tap that landed on a handle and was meant for the map under it, as sure as `reachMeters`. */
  tap: (coord: LatLng, reachMeters: number) => void;
}

/** How far a press travels before it's a drag, px: a finger is never quite still. */
const DRAG_PX = { fine: 4, coarse: 8 } as const;

/** How near an area's first corner a press closes it, px: on the mark, not beside it. */
export const CLOSE_PX = { fine: 10, coarse: 16 } as const;

/** What of a handle is pressed, px across (`MapHandle`). */
const HANDLE_PX = { fine: 24, coarse: 44 } as const;

/** A side shorter than this on screen has no room for a handle between its ends, px. */
const SIDE_ROOM_PX = { fine: 44, coarse: 84 } as const;

/** How far an arrow key moves a point, px on screen: zoom in to move it less. */
const NUDGE_PX = 8;
const NUDGE_FAR_PX = 40;

const NUDGES: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

interface Held {
  handle: Handle;
  pointerId: number;
  /** Where the press began, on the page. */
  startX: number;
  startY: number;
  /** Where what's held stood then, and how far off its middle it was taken hold of. */
  from: LatLng;
  grabX: number;
  grabY: number;
  dragging: boolean;
  /** For a spot's edge: what its size is worked out from. */
  edge: SpotPull | null;
}

/** A spot's middle, on the ground and on the map, and how far out its edge and the handle for it are, px. */
interface SpotPull {
  about: LatLng;
  middle: readonly [number, number];
  edge: number;
  stood: number;
}

/** A handle, where what it's of is on the ground, and where it stands on the map. */
interface Stand {
  handle: Handle;
  at: LatLng;
  xy: readonly [number, number];
  edge: SpotPull | null;
}

const keyOf = (handle: Handle) =>
  'index' in handle ? `${handle.role}:${handle.index}` : handle.role;

export function DrawingEditor({
  map,
  draft,
  edits,
}: {
  map: OverlayMap | null;
  draft: HazardDraft;
  edits: DrawingEdits;
}) {
  const projection = useMapProjection(map);
  if (map === null || projection === null) return null;
  return <Handles map={map} projection={projection} draft={draft} edits={edits} />;
}

function Handles({
  map,
  projection,
  draft,
  edits,
}: {
  map: OverlayMap;
  projection: Projection;
  draft: HazardDraft;
  edits: DrawingEdits;
}) {
  const reach = useCoarsePointer() ? 'coarse' : 'fine';
  const units = useUnits();
  const box = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const held = useRef<Held | null>(null);
  // A drag ends with a click on what was dragged, which isn't a press on it.
  const dragged = useRef(false);
  const [holding, setHolding] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [focusNext, setFocusNext] = useState<number | null>(null);

  const points = drawnPoints(draft);
  const px = points.map((p) => projection.toXY([p.lng, p.lat]) as [number, number]);
  const tone: NonNullable<MapHandleProps['tone']> =
    draft.hazardType !== null && isPassageMarker(draft.hazardType) ? 'passage' : 'danger';
  const kind = draft.drawKind;
  const shaped = kind === 'line' || kind === 'area';
  const closed = isClosedArea(draft);
  const closable = canClose(draft);
  const noun = kind === 'area' ? 'Corner' : 'Point';
  // Gone with the point it was on (an undo, a removal).
  const chosen = selected !== null && selected < points.length ? selected : null;

  // A point put in or taken out by the keyboard leaves the focus on the one there now.
  useEffect(() => {
    if (focusNext === null) return;
    box.current?.querySelector<HTMLElement>(`[data-handle="point:${focusNext}"]`)?.focus();
    setFocusNext(null);
  }, [focusNext]);

  useInSight(map, projection, points, holding !== null);
  const controls = useMapsOwn(map, projection, JSON.stringify([chosen, points]));

  // A press anywhere else lets go of the chosen point.
  useEffect(() => {
    if (chosen === null) return;
    const away = (e: globalThis.PointerEvent) => {
      if (!(e.target instanceof Node) || !box.current?.contains(e.target)) setSelected(null);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [chosen]);

  /** How far on the ground a crossing put here may be off the ridge it's meant for. */
  const snapMeters = CROSSING_SNAP_PX / projection.pxPerMeter;
  const toCoord = (clientX: number, clientY: number): LatLng => {
    const frame = map.getContainer().getBoundingClientRect();
    const [lng, lat] = projection.fromXY([clientX - frame.left, clientY - frame.top]);
    return { lat, lng };
  };

  const letGo = () => {
    held.current = null;
    setHolding(null);
  };

  const answer = (h: Held, e: globalThis.PointerEvent) => {
    if (h.edge === null)
      return [h.handle, toCoord(e.clientX - h.grabX, e.clientY - h.grabY), h.from] as const;
    const { about, middle, edge, stood } = h.edge;
    const frame = map.getContainer().getBoundingClientRect();
    const pulled = Math.hypot(
      e.clientX - h.grabX - frame.left - middle[0],
      e.clientY - h.grabY - frame.top - middle[1],
    );
    const to = coordAt(projection, [middle[0] + pulledEdge(edge, stood, pulled), middle[1]]);
    return [h.handle, to, about] as const;
  };
  const onMove = (e: globalThis.PointerEvent) => {
    const h = held.current;
    if (h === null || h.pointerId !== e.pointerId) return;
    if (!h.dragging) {
      const far = Math.hypot(e.clientX - h.startX, e.clientY - h.startY);
      if (far < DRAG_PX[e.pointerType === 'mouse' ? 'fine' : 'coarse']) return;
      h.dragging = true;
      setHolding(keyOf(h.handle));
      setSelected(null);
    }
    edits.hold(...answer(h, e));
  };
  const onUp = (e: globalThis.PointerEvent) => {
    const h = held.current;
    if (h === null || h.pointerId !== e.pointerId) return;
    if (h.dragging) {
      dragged.current = true;
      edits.move(...answer(h, e), { reachMeters: snapMeters });
      if (shaped && h.handle.role === 'point') setSelected(h.handle.index);
      if (h.handle.role === 'between') setSelected(h.handle.index + 1);
    }
    letGo();
  };
  const onCancel = () => {
    // The button or the finger is still down: a click it ends in is this press's too, and nothing's.
    dragged.current = true;
    if (held.current?.dragging) edits.drop();
    letGo();
  };

  // Heard on the page, not on the handle: what's held moves with the drawing, and one off the edge of
  // the map, or on a side now too short for it, is gone while the finger that has it isn't.
  const latest = useRef({ onMove, onUp, onCancel });
  latest.current = { onMove, onUp, onCancel };
  useEffect(() => {
    const move = (e: globalThis.PointerEvent) => latest.current.onMove(e);
    const up = (e: globalThis.PointerEvent) => latest.current.onUp(e);
    const cancel = (e: globalThis.PointerEvent) => {
      if (e.pointerId === held.current?.pointerId) latest.current.onCancel();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      // Taken off the map with something held: it was never let go anywhere.
      if (held.current?.dragging) latest.current.onCancel();
    };
  }, []);

  // A second finger is a pinch, whether the first had begun to drag or was only down on a handle:
  // the point goes back, and the hand that moves next is the map's.
  useEffect(() => {
    const onSecond = (e: globalThis.PointerEvent) => {
      if (held.current !== null && e.pointerId !== held.current.pointerId)
        latest.current.onCancel();
    };
    window.addEventListener('pointerdown', onSecond, true);
    return () => window.removeEventListener('pointerdown', onSecond, true);
  }, []);

  // Esc puts a drag back: that was no place to leave the point.
  useEffect(() => {
    if (holding === null) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latest.current.onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [holding]);

  const onFirstCorner = (clientX: number, clientY: number) => {
    const frame = map.getContainer().getBoundingClientRect();
    const [x, y] = px[0] ?? [Number.NaN, Number.NaN];
    return Math.hypot(clientX - frame.left - x, clientY - frame.top - y) <= CLOSE_PX[reach];
  };

  useEffect(watchTouch, []);

  /** Every handle there is, as they're drawn. */
  const stands: Stand[] = [];
  /**
   * The handle a press is for: the one whose middle is nearest it, of those it's within reach of. Two close
   * together have one on top of the other, and the finger that covers both was put on one of them.
   */
  const pressed = (
    own: Stand,
    { clientX, clientY }: { clientX: number; clientY: number },
  ): Stand => {
    const frame = map.getContainer().getBoundingClientRect();
    const [x, y] = [clientX - frame.left, clientY - frame.top];
    const off = ({ xy }: Stand) => Math.hypot(xy[0] - x, xy[1] - y);
    const within = ({ xy }: Stand) =>
      Math.max(Math.abs(xy[0] - x), Math.abs(xy[1] - y)) <= HANDLE_PX[reach] / 2;
    return stands.reduce((best, s) => (within(s) && off(s) < off(best) ? s : best), own);
  };

  /** Everything one handle hears. `at` is where what it's of is on the ground, `xy` where it stands. */
  const handleProps = (
    handle: Handle,
    at: LatLng,
    xy: readonly [number, number],
    edge: SpotPull | null = null,
  ) => {
    const [x, y] = xy;
    const own: Stand = { handle, at, xy, edge };
    stands.push(own);
    return {
      x,
      y,
      tone,
      'data-handle': keyOf(handle),
      // Gone to by a key, and off the map or under something: the map goes to it.
      onFocus: (e: FocusEvent<HTMLButtonElement>) => {
        if (!e.currentTarget.matches(':focus-visible') || cameWithWindow()) return;
        const { width, height } = projection;
        const by = panToShow(
          { x, y },
          { width, height },
          controls.map(({ left, top, ...box }) => ({
            left,
            top,
            right: left + box.width,
            bottom: top + box.height,
          })),
        );
        if (by !== null)
          map.easeTo?.({ center: coordAt(projection, [width / 2 + by[0], height / 2 + by[1]]) });
      },
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        if (e.button !== 0 || !e.isPrimary) return;
        dragged.current = false;
        const frame = map.getContainer().getBoundingClientRect();
        const taken = pressed(own, e);
        // From where the point truly is, not from where its handle was drawn or taken hold of. A spot's edge
        // is worked out from its handle (`pulledEdge`).
        const [trueX, trueY] =
          taken.edge !== null ? taken.xy : projection.toXY([taken.at.lng, taken.at.lat]);
        held.current = {
          handle: taken.handle,
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          from: taken.at,
          grabX: e.clientX - frame.left - trueX,
          grabY: e.clientY - frame.top - trueY,
          dragging: false,
          edge: taken.edge,
        };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      onClick: (e: MouseEvent<HTMLButtonElement>) => {
        // Pressed by a key, or by a screen reader: there's no place on the map it could have meant.
        const byHand = e.detail > 0;
        const letGoOf = dragged.current;
        dragged.current = false;
        if (letGoOf && byHand) return;
        // A corner close by has a handle that reaches over the first one's, so a hand is judged by
        // where it pressed, not by whose handle happened to be on top.
        if (
          closable &&
          handle.role === 'point' &&
          (byHand ? onFirstCorner(e.clientX, e.clientY) : handle.index === 0)
        ) {
          edits.close();
          return;
        }
        if (byHand && draft.placing) {
          if (e.detail === 1) {
            edits.tap(toCoord(e.clientX, e.clientY), snapMeters);
          }
          return;
        }
        const meant = byHand ? pressed(own, e) : own;
        if (meant.handle.role === 'between') {
          edits.move(meant.handle, meant.at, meant.at);
          setSelected(meant.handle.index + 1);
          if (!byHand) setFocusNext(meant.handle.index + 1);
        } else if (meant.handle.role === 'point' && shaped) setSelected(meant.handle.index);
      },
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        const toward = NUDGES[e.key];
        if (toward !== undefined && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          if (handle.role === 'size') {
            edits.resize(toward[0] - toward[1] > 0 ? 1 : -1, { more: e.repeat });
            return;
          }
          const by = e.shiftKey ? NUDGE_FAR_PX : NUDGE_PX;
          const [atX, atY] = projection.toXY([at.lng, at.lat]);
          const [lng, lat] = projection.fromXY([atX + toward[0] * by, atY + toward[1] * by]);
          edits.move(handle, { lat, lng }, at, { more: e.repeat });
          if (handle.role === 'between') setFocusNext(handle.index + 1);
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && handle.role === 'point') {
          if (!shaped) return;
          e.preventDefault();
          edits.remove(handle.index);
          if (points.length > 1) setFocusNext(Math.min(handle.index, points.length - 2));
        }
      },
    };
  };

  const pointName = (i: number) => {
    if (kind === 'spot') return 'The spot';
    if (kind === 'shore')
      return i === 0 ? 'One end of the stretch' : 'The other end of the stretch';
    return closable && i === 0
      ? 'Close the area at its first corner'
      : `${noun} ${i + 1} of ${points.length}`;
  };
  const pointKind = (i: number): MapHandleKind => (closable && i === 0 ? 'target' : 'point');

  // Between two points only where there's room for a finger or a pointer to tell it from them. One
  // that's held has already made its point, and is wherever that is.
  const making = holding?.startsWith('between:') ? Number(holding.slice(8)) : null;
  const made = making === null ? undefined : points[making + 1];
  const sides =
    making !== null && made !== undefined
      ? [{ index: making, at: made }]
      : draft.placing
        ? []
        : sidesOf(draft).filter(({ index }) => {
            const [a, b] = [px[index], px[(index + 1) % px.length]];
            return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) >= SIDE_ROOM_PX[reach];
          });

  const spot = kind === 'spot' && draft.shape?.geometryKind === 'point_radius' ? draft.shape : null;
  const spotAt = px[0];
  const middle = points[0];
  const edgePx = spot === null ? 0 : spot.radiusMeters * projection.pxPerMeter;
  // Far enough out to be told from the middle, however small the spot is on screen.
  const stoodPx = Math.max(edgePx, SIDE_ROOM_PX[reach] / 2);
  const whole =
    kind !== 'spot' && points.length >= 2
      ? wholeAt(
          px,
          projection,
          reach,
          [
            ...(isDense(draft) ? [] : px),
            ...sides.map(({ at }) => projection.toXY([at.lng, at.lat])),
          ],
          controls,
        )
      : null;
  /** *Remove point* has the place its handle was in: the handle's back once the point's let go of. */
  const [wholeUnder, setWholeUnder] = useState(false);
  const chosenAt = chosen === null || !shaped || draft.placing ? undefined : px[chosen];

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; these are places on a map
    <div
      ref={box}
      role="group"
      aria-label="What you’ve drawn"
      data-slot="drawing-editor"
      data-holding={holding ?? undefined}
      className="pointer-events-none absolute inset-0 z-(--z-map-control) *:pointer-events-auto"
    >
      <p id={hintId} hidden>
        Arrow keys move it, with Shift for further.
        {shaped ? ' Delete takes a point out.' : ''}
      </p>
      <Outline
        map={map}
        projection={projection}
        draft={draft}
        px={px}
        closed={closed}
        tone={tone}
      />
      {whole !== null && !draft.placing && !(wholeUnder && chosenAt !== undefined) ? (
        <MapHandle
          kind="move"
          aria-label={kind === 'shore' ? 'Move the whole stretch' : `Move the whole ${kind}`}
          aria-describedby={hintId}
          {...handleProps({ role: 'whole' }, coordAt(projection, whole.from), whole.at)}
        />
      ) : null}
      {sides.map(({ index, at }) => (
        <MapHandle
          key={`between:${index}`}
          kind="add"
          aria-label={`Add a ${noun.toLowerCase()} after ${noun.toLowerCase()} ${index + 1}`}
          {...handleProps({ role: 'between', index }, at, projection.toXY([at.lng, at.lat]))}
        />
      ))}
      {spot !== null && spotAt !== undefined && middle !== undefined ? (
        <SpotEdge
          radiusMeters={spot.radiusMeters}
          words={sizeCopy(draft, units)?.value ?? ''}
          props={handleProps(
            { role: 'size' },
            coordAt(projection, [spotAt[0] + edgePx, spotAt[1]]),
            [spotAt[0] + stoodPx, spotAt[1]],
            { about: middle, middle: spotAt, edge: edgePx, stood: stoodPx },
          )}
        />
      ) : null}
      {(isDense(draft) ? [] : points).map((point, i) => (
        <MapHandle
          // biome-ignore lint/suspicious/noArrayIndexKey: a drawing's points have no ids; their order is the drawing's.
          key={`point:${i}`}
          kind={pointKind(i)}
          selected={chosen === i}
          aria-label={pointName(i)}
          aria-describedby={hintId}
          {...handleProps({ role: 'point', index: i }, point, px[i] as [number, number])}
        />
      ))}
      {chosenAt !== undefined && chosen !== null ? (
        <RemovePoint
          projection={projection}
          at={chosenAt}
          reach={reach}
          // Every other handle there is: any of them may be what's wanted next.
          handles={stands.filter(
            ({ handle }) => handle.role !== 'whole' && keyOf(handle) !== `point:${chosen}`,
          )}
          // But the one that moves it all, which can wait till this is done with.
          whole={whole?.at ?? null}
          controls={controls}
          onOver={setWholeUnder}
          onRemove={() => {
            edits.remove(chosen);
            setSelected(null);
          }}
        >
          {`Remove ${noun.toLowerCase()}`}
        </RemovePoint>
      ) : null}
      {holding !== null ? <HeldSize draft={draft} holding={holding} px={px} /> : null}
    </div>
  );
}

/** *Remove point* before it's been measured, px. */
const REMOVE_PX = { width: 160, height: 44 } as const;
const REMOVE_GAP_PX = { fine: 18, coarse: 30 } as const;

/** The map's own things over it, which a button beside a point keeps clear of as well. */
const MAPS_OWN = 'button, a, [data-slot="map-key"]';

/**
 * Where those are, measured again for every move of the map and every `change` of the drawing: they come, go and
 * grow with both.
 */
function useMapsOwn(map: OverlayMap, projection: Projection, change: string): readonly Box[] {
  const [controls, setControls] = useState<readonly Box[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what's read is the page, as it stands after each
  useLayoutEffect(() => {
    const frame = map.getContainer().getBoundingClientRect();
    const now = Array.from(map.getContainer().querySelectorAll(MAPS_OWN))
      .filter((el) => el.closest('[data-slot="drawing-editor"]') === null)
      .map((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return { left: left - frame.left, top: top - frame.top, width, height };
      });
    setControls((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now));
  }, [map, projection, change]);
  return controls;
}

/**
 * Takes the chosen point out. Beside it, over the drawing and never over another handle, one of the map's
 * controls, or its edge (`besidePoint`).
 */
function RemovePoint({
  projection,
  at,
  reach,
  handles,
  whole,
  controls,
  onOver,
  onRemove,
  children,
}: {
  projection: Projection;
  at: readonly [number, number];
  reach: 'fine' | 'coarse';
  handles: readonly Pick<Stand, 'xy'>[];
  whole: readonly [number, number] | null;
  /** The map's own things over it. */
  controls: readonly Box[];
  /** It has the place of the handle for the whole drawing, or hasn't. */
  onOver: (over: boolean) => void;
  onRemove: () => void;
  children: string;
}) {
  const [size, setSize] = useState<Pick<Box, 'width' | 'height'>>(REMOVE_PX);
  const own = useRef<HTMLButtonElement>(null);
  const [x, y] = at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what's read is the page, as it stands after each
  useLayoutEffect(() => {
    const { offsetWidth: width, offsetHeight: height } = own.current as HTMLButtonElement;
    if (width > 0)
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
  }, [projection, x, y]);
  const span = HANDLE_PX[reach];
  const boxOf = ([x, y]: readonly [number, number]): Box => ({
    left: x - span / 2,
    top: y - span / 2,
    width: span,
    height: span,
  });
  const { left, top, over } = besidePointOver(
    at,
    size,
    REMOVE_GAP_PX[reach],
    [...handles.map(({ xy }) => boxOf(xy)), ...controls],
    whole === null ? null : boxOf(whole),
    projection,
  );
  useLayoutEffect(() => onOver(over), [over, onOver]);
  return (
    <Button
      ref={own}
      size="sm"
      data-attr="hazard-remove-point"
      // Solid: the drawing runs under it.
      className="absolute top-0 left-0 bg-panel"
      style={{ transform: `translate(${left}px, ${top}px)` }}
      onClick={onRemove}
    >
      <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
      {children}
    </Button>
  );
}

/**
 * What's just been put down or changed stays on the map in front of them: a line made a spot is its first
 * point, which may be off the edge. Only ever after a change with none of the drawing in sight, so a map moved
 * away on purpose is left where it is.
 */
function useInSight(
  map: OverlayMap,
  projection: Projection,
  points: readonly LatLng[],
  held: boolean,
): void {
  const drawn = JSON.stringify(points);
  const last = useRef(drawn);
  const latest = useRef({ projection, points });
  latest.current = { projection, points };
  useEffect(() => {
    if (held || last.current === drawn) return;
    last.current = drawn;
    const { projection: now, points: there } = latest.current;
    const [to] = there;
    const seen = there.some((p) => {
      const [x, y] = now.toXY([p.lng, p.lat]);
      return x >= 0 && y >= 0 && x <= now.width && y <= now.height;
    });
    if (to !== undefined && !seen) map.easeTo?.({ center: to });
  }, [map, drawn, held]);
}

const coordAt = (projection: Projection, xy: readonly [number, number]): LatLng => {
  const [lng, lat] = projection.fromXY([xy[0], xy[1]]);
  return { lat, lng };
};

/**
 * Where the handle for the whole drawing stands: under it, clear of the other handles and the map's buttons, and kept
 * inside the map while any of the drawing is. `from` is the point it moves about, which is the same place.
 */
function wholeAt(
  px: readonly (readonly [number, number])[],
  projection: Projection,
  reach: 'fine' | 'coarse',
  handles: readonly (readonly [number, number])[],
  controls: readonly Box[],
): { at: [number, number]; from: [number, number] } | null {
  const xs = px.map(([x]) => x);
  const ys = px.map(([, y]) => y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  if (right < 0 || left > projection.width || bottom < 0 || top > projection.height) return null;
  const gap = reach === 'coarse' ? 44 : 28;
  // Clear of the map's own key along its foot.
  const [pad, foot] = [gap, gap + 30];
  const room = {
    left: pad,
    right: projection.width - pad,
    top: pad,
    bottom: projection.height - foot,
  };
  const under = [
    Math.min(room.right, Math.max(room.left, (left + right) / 2)),
    Math.min(room.bottom, Math.max(room.top, bottom + gap)),
  ] as const;
  const at = clearOfHandles(under, HANDLE_PX[reach], handles, room, controls);
  return { at, from: at };
}

function SpotEdge({
  radiusMeters,
  words,
  props,
}: {
  radiusMeters: number;
  words: string;
  props: Omit<MapHandleProps, 'kind'>;
}) {
  return (
    <MapHandle
      kind="size"
      role="slider"
      aria-label="How big it is"
      aria-valuemin={SPOT_RADIUS_RANGE_M.min}
      aria-valuemax={SPOT_RADIUS_RANGE_M.max}
      aria-valuenow={Math.round(radiusMeters)}
      aria-valuetext={words}
      className="cursor-ew-resize active:cursor-ew-resize"
      {...props}
    />
  );
}

/** What a held handle is making of the drawing, beside it while it's held: the size it would have. */
function HeldSize({
  draft,
  holding,
  px,
}: {
  draft: HazardDraft;
  holding: string;
  px: readonly (readonly [number, number])[];
}) {
  // By the middle of a spot, and by the point held of anything else; moved whole, nothing's resized.
  const units = useUnits();
  const [role, index] = holding.split(':');
  const at = role === 'size' ? px[0] : px[Number(index) + (role === 'between' ? 1 : 0)];
  const words = role === 'size' ? sizeCopy(draft, units)?.value : drawnSize(draft, units);
  if (at === undefined || words == null) return null;
  return (
    <span
      data-slot="drawing-held-size"
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 rounded-control bg-map-plate px-(--space-2) py-(--space-1) text-assist whitespace-nowrap text-fg inset-ring inset-ring-line2"
      style={{ transform: `translate(${at[0]}px, ${at[1] - 22}px) translate(-50%, -100%)` }}
    >
      {role === 'size' ? words : `about ${words}`}
    </span>
  );
}

/**
 * The lines between the points, which the shape's own shading can't show until there's a shape: a line's
 * run, an area's sides, the side still to come (dashed), and on a laptop the way to where the pointer is.
 */
function Outline({
  map,
  projection,
  draft,
  px,
  closed,
  tone,
}: {
  map: OverlayMap;
  projection: Projection;
  draft: HazardDraft;
  px: readonly (readonly [number, number])[];
  closed: boolean;
  tone: 'danger' | 'passage';
}) {
  const pointer = usePointerOver(map, draft.placing);
  if (draft.drawKind !== 'line' && draft.drawKind !== 'area') return null;
  const [first, last] = [px[0], px.at(-1)];
  if (first === undefined || last === undefined) return null;
  const path = (run: readonly (readonly [number, number])[]) =>
    run.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const coming =
    draft.drawKind === 'area' && !closed
      ? pointer
        ? [last, pointer, ...(px.length >= 2 ? [first] : [])]
        : px.length >= 3
          ? [last, first]
          : []
      : pointer
        ? [last, pointer]
        : [];
  return (
    <svg
      data-slot="drawing-outline"
      aria-hidden="true"
      width={projection.width}
      height={projection.height}
      className={cn(
        'pointer-events-none! absolute inset-0 size-full overflow-visible fill-none',
        tone === 'passage' ? 'stroke-acc' : 'stroke-bad',
      )}
    >
      <path d={path(px) + (closed ? ' Z' : '')} strokeWidth={2} strokeLinejoin="round" />
      {coming.length > 0 ? (
        <path
          data-slot="drawing-next"
          d={path(coming)}
          strokeWidth={1.5}
          strokeDasharray="5 5"
          opacity={0.8}
        />
      ) : null}
    </svg>
  );
}

/** Where a mouse is over the map while it's listening; `null` for a finger, which is nowhere until it lands. */
function usePointerOver(map: OverlayMap, on: boolean): [number, number] | null {
  const [at, setAt] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!on) return;
    const frame = map.getContainer();
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const box = frame.getBoundingClientRect();
      setAt([e.clientX - box.left, e.clientY - box.top]);
    };
    const leave = () => setAt(null);
    frame.addEventListener('pointermove', move);
    frame.addEventListener('pointerleave', leave);
    return () => {
      frame.removeEventListener('pointermove', move);
      frame.removeEventListener('pointerleave', leave);
      setAt(null);
    };
  }, [map, on]);
  return at;
}
