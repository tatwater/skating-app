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
 * What it costs is that presses bubble too, so the canvas asks this file whose a press was:
 * {@link onOpenMap} before a click on the map does anything, and {@link leaveControls} to leave a
 * button its double click and the one finger on it.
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

/**
 * Whether a press is a control's alone, for the map to leave be: a button's (two quick presses of
 * *Zoom in* are two, not a double click on the map), or one finger along a key too long for the map,
 * which scrolls it. A wheel and a second finger are still the map's, wherever they land, and so is all
 * of a mark's.
 */
function isControlsOwn(press: MouseEvent | TouchEvent): boolean {
  if (!(press.target instanceof Element)) return false;
  const finger = 'touches' in press;
  if (finger && press.touches.length > 1) return false;
  const button = press.target.closest('button, summary, a');
  if (button !== null) return button.closest('[data-slot="map-marks"]') === null;
  const key = finger ? press.target.closest('[data-slot="map-key"]') : null;
  return key !== null && key.scrollWidth > key.clientWidth;
}

/** Has the map leave a control's own presses be: bound once, on each map it builds. */
export function leaveControls(map: Pick<maplibregl.Map, 'on'>): void {
  const leave = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
    if (isControlsOwn(e.originalEvent)) e.preventDefault();
  };
  map.on('mousedown', leave);
  map.on('touchstart', leave);
  map.on('dblclick', leave);
}
