import type * as maplibregl from 'maplibre-gl';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Everything drawn over the map as HTML (the marks, the key, the dock, a mode's bar), kept **inside
 * MapLibre's own canvas container**, where its `Marker` puts its element and for the same reason:
 * MapLibre hears the wheel, drags and fingers on that one element, and counts only the fingers whose
 * target it holds. Beside it, a wheel or a drag that began on a mark went nowhere, a pinch with one
 * finger on a mark only slid the map, and one with both magnified the whole page. Inside it, all of
 * them bubble to the map and take its `touch-action`.
 *
 * What it costs is that presses and keys bubble too, so the canvas asks this file whose a press was:
 * {@link onOpenMap} before a click on the map does anything, and {@link leaveControls} to leave a
 * control its keys, its double click and the one finger on it, and a mark its second tap.
 *
 * MapLibre's own controls, the credits' ⓘ, come along: it keeps them beside the canvas container.
 *
 * One host element, moved, rather than a portal into each map: the dock is up before the map has
 * loaded and through a theme switch, which builds another map, so it waits in the pane meanwhile
 * without being mounted again. MapLibre's container isn't positioned, so what is `absolute` in here
 * still measures from the map's own box.
 */

const makeHost = () => {
  const host = document.createElement('div');
  host.dataset.slot = 'map-overlay';
  // The type is the app's again: MapLibre's sheet sets its own on everything in its container. So is
  // the cursor, which would be the open map's hand.
  host.className = 'contents cursor-default [font:1rem/1.5_var(--family-sans)]';
  return host;
};

export function MapOverlay({
  map,
  children,
}: {
  /** The live map, or `null` while there's none to be in. */
  map: Pick<maplibregl.Map, 'getCanvasContainer' | 'getContainer'> | null;
  children: ReactNode;
}) {
  const [host] = useState(makeHost);
  const waiting = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    // A moved element loses the focus, which a keyboard may already have in the dock.
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    const credits = map?.getContainer().querySelector('.maplibregl-control-container');
    if (credits) map?.getCanvasContainer().append(credits);
    (map?.getCanvasContainer() ?? waiting.current)?.append(host);
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }, [map, host]);
  useLayoutEffect(() => () => host.remove(), [host]);
  return (
    <>
      <div ref={waiting} className="contents" />
      {createPortal(children, host)}
    </>
  );
}

/**
 * Whether a press MapLibre reports was on the map itself, not on a mark, a control or the key over it.
 * Read off the event's target, which stays what it was even if the press took the mark away.
 */
export function onOpenMap(map: Pick<maplibregl.Map, 'getCanvas'>, press: MouseEvent): boolean {
  // A held finger's `contextmenu` is MapLibre's own event, never dispatched: all it has is a point.
  const at = press.target ?? document.elementFromPoint(press.clientX, press.clientY);
  return at === null || at === map.getCanvas();
}

/** The marks of either map, and the ring around a lake in the report form, which is pressed as one. */
const MARKS =
  '[data-slot="map-marks"], [data-slot="instrument-marks"], [data-slot="instrument-ring"]';

const isOnMark = (target: EventTarget | null) =>
  target instanceof Element && target.closest(MARKS) !== null;

/** The handles over a hazard being drawn (`DrawingEditor`): one finger on one is the handle's, not the map's. */
const isOnHandle = (target: EventTarget | null) =>
  target instanceof Element && target.closest('[data-slot="drawing-editor"]') !== null;

/**
 * How far outside a handle's own box two quick presses are still about the handle, px. A press just off
 * a small square was meant for it, and zooming the map in answer takes the drawing out from under the hand.
 */
const NEAR_HANDLE_PX = 14;

const isNearHandle = (
  map: Pick<maplibregl.Map, 'getCanvasContainer'>,
  { clientX, clientY }: { clientX: number; clientY: number },
) =>
  Array.from(
    map
      .getCanvasContainer()
      .querySelectorAll('[data-slot="drawing-editor"] [data-slot="map-handle"]'),
  ).some((handle) => {
    const { left, right, top, bottom } = handle.getBoundingClientRect();
    return (
      clientX >= left - NEAR_HANDLE_PX &&
      clientX <= right + NEAR_HANDLE_PX &&
      clientY >= top - NEAR_HANDLE_PX &&
      clientY <= bottom + NEAR_HANDLE_PX
    );
  });

/** The key along the map's foot: something to read, so two quick presses on it ask the map for nothing. */
const keyAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest('[data-slot="map-key"]') : null;

/** Whether two quick presses here never zoom: a mark's, a handle's or the key's own, or right beside a handle. */
const keepsItsTaps = (
  map: Pick<maplibregl.Map, 'getCanvasContainer'>,
  target: EventTarget | null,
  at: { clientX: number; clientY: number } | undefined,
) =>
  isOnMark(target) ||
  isOnHandle(target) ||
  keyAt(target) !== null ||
  (at !== undefined && isNearHandle(map, at));

/**
 * Whether a press was on one of the forms' marks (`InstrumentOverlay`). They take the pointer to be a
 * mark's to the map (dragged from, tapped twice), but a press on one still answers *where*, there.
 */
export const onFormsMark = (press: MouseEvent): boolean =>
  press.target instanceof Element &&
  press.target.closest('[data-slot="instrument-marks"]') !== null;

/** Whether this is on a key that's longer than the map, which slides along itself. */
const longKeyAt = (target: EventTarget | null) => {
  const key = keyAt(target);
  return key !== null && key.scrollWidth > key.clientWidth;
};

/**
 * Whether a press is a control's alone, for the map to leave be: a button's (two quick presses of
 * *Zoom in* are two, not a double click on the map), or one finger along a key too long for the map,
 * which scrolls it. A wheel up or down and a second finger are still the map's, wherever they land, and so is a
 * drag from a mark.
 */
function isControlsOwn(press: MouseEvent | TouchEvent): boolean {
  if (!(press.target instanceof Element) || isOnMark(press.target)) return false;
  const finger = 'touches' in press;
  if (finger && press.touches.length > 1) return false;
  if (press.target.closest('button, summary, a') !== null) return true;
  return finger && longKeyAt(press.target);
}

type OverlaidMap = Pick<
  maplibregl.Map,
  | 'on'
  | 'getCanvas'
  | 'getCanvasContainer'
  | 'doubleClickZoom'
  | 'touchZoomRotate'
  | 'keyboard'
  | keyof StepMap
>;

/**
 * Has the map leave be what isn't its own of what it hears from over it: bound once, on each map it
 * builds.
 *
 * - **A control's press** ({@link isControlsOwn}).
 * - **A mark's second press, or a handle's.** Two quick ones on a mark are the mark's (a put-in's
 *   second opens it), where on open water they zoom; so are two on a handle, or right beside one,
 *   and two on the key along the foot, which is there to be read. A drag from any of them is still the map's.
 *   Refusing the press itself would take the drag and the pinch that begin with it, so only the zooms go.
 * - **A control's keys.** The map's arrows, + and − are for the map or a mark in focus, where the view
 *   gives the map any (`keysOn`).
 */
export function leaveControls(map: OverlaidMap, keysOn: () => boolean): void {
  const leave = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
    if (!isControlsOwn(e.originalEvent)) return;
    e.preventDefault();
    keepStepping(map);
  };

  // A mouse: the pair is the mark's if either click was, since the first may have moved the map.
  let firstKept = false;
  map.on('mousedown', (e) => {
    leave(e);
    if (e.originalEvent.detail <= 1) {
      firstKept = keepsItsTaps(map, e.originalEvent.target, e.originalEvent);
    }
  });
  map.on('dblclick', (e) => {
    leave(e);
    if (firstKept || keepsItsTaps(map, e.originalEvent.target, e.originalEvent)) e.preventDefault();
  });

  // A wheel or a trackpad sideways along a key too long for the map scrolls it, as a finger does.
  map.on('wheel', (e) => {
    const { target, deltaX, deltaY } = e.originalEvent;
    if (Math.abs(deltaX) > Math.abs(deltaY) && longKeyAt(target)) e.preventDefault();
  });

  // A finger: MapLibre counts taps itself, for its double tap and for the drag after a tap that zooms.
  // Turned off and on again, both forget them. It tells us of each touch before it counts it, so a
  // tap forgotten as it lands and as it lifts is never one of two. Only a lone finger's: a pinch,
  // which the second of these also does, is under way once there's another.
  let loneKept = false;
  const forgetTaps = () => {
    for (const zoom of [map.doubleClickZoom, map.touchZoomRotate]) {
      if (!zoom.isEnabled()) continue;
      zoom.disable();
      zoom.enable();
    }
  };
  map.on('touchstart', (e) => {
    leave(e);
    const { touches, target } = e.originalEvent;
    loneKept = touches.length === 1 && keepsItsTaps(map, target, touches[0]);
    if (loneKept) forgetTaps();
  });
  map.on('touchend', () => {
    if (loneKept) forgetTaps();
    loneKept = false;
  });

  // MapLibre has no event for a key and doesn't ask whether it was taken, so its keys are on or off by
  // where each lands, before it hears it. The key itself goes on, to the control and to the page.
  map.getCanvasContainer().addEventListener(
    'keydown',
    ({ target }) => {
      const ours = target === map.getCanvas() || isOnMark(target);
      if (ours && keysOn()) map.keyboard.enable();
      else map.keyboard.disable();
    },
    { capture: true },
  );
}

type StepMap = Pick<
  maplibregl.Map,
  'getZoom' | 'getMinZoom' | 'getMaxZoom' | 'zoomTo' | 'isMoving' | 'once'
>;

/** Where from the map's middle a step keeps the map still, px: the middle of what a sheet leaves of it. */
type StepAbout = [x: number, y: number];

/** Where each map's zoom button is taking it, while it's on its way. */
const headedFor = new WeakMap<object, { to: number; about: StepAbout | undefined }>();

/** The maps a control is being pressed over just now, in whose name MapLibre is about to stop them. */
const pressedOver = new WeakSet<object>();

/**
 * One press of a zoom button: a whole step from where the last press was going. MapLibre's own
 * `zoomIn` steps from where the map has got to, so a second press right after the first took back
 * most of it.
 *
 * It goes about the map's middle, or `about` that where a sheet lies over part of it: a lake framed in
 * what shows was drawn toward the middle of the whole, under the sheet.
 */
export function stepZoom(map: StepMap, by: 1 | -1, about?: StepAbout): void {
  const from = headedFor.get(map)?.to ?? map.getZoom();
  headFor(map, Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), from + by)), about);
}

function headFor(map: StepMap, to: number, about: StepAbout | undefined): void {
  // Ends the last step's own move, and its `moveend` with it, before this one is under way.
  if (about === undefined) map.zoomTo(to);
  else map.zoomTo(to, { offset: about });
  // With reduced motion it's there already.
  if (!map.isMoving()) return;
  headedFor.set(map, { to, about });
  // However it ends: there, or taken over by a wheel or a finger.
  map.once('moveend', () => {
    if (!pressedOver.has(map)) headedFor.delete(map);
  });
}

/**
 * Carries a step on through a press of a control. MapLibre stops the map at any press it's asked to
 * leave be, and again at the double click two of them make, which left each step a fraction done and
 * the next one starting from there. Asked while MapLibre is telling us of the press, before it stops.
 */
function keepStepping(map: StepMap): void {
  const step = headedFor.get(map);
  if (step === undefined) return;
  pressedOver.add(map);
  queueMicrotask(() => {
    pressedOver.delete(map);
    // The press may have been a step of its own by now, and be on its way.
    if (headedFor.get(map) === step && !map.isMoving()) headFor(map, step.to, step.about);
  });
}
