import 'maplibre-gl/dist/maplibre-gl.css';
import type * as maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import { FoldedAttributionControl } from '@/lib/mapAttribution';

/**
 * The smallest map MapLibre's attribution control will run against: events, a style whose sources
 * carry credits, the UI-string lookup, a container to measure. The control itself is the real one.
 */
function creditsMap(credits: readonly string[]) {
  const handlers = new Map<string, Set<(e: unknown) => void>>();
  const tileManagers: Record<string, unknown> = {};
  const stub = {
    style: { stylesheet: {}, tileManagers },
    on: (event: string, fn: (e: unknown) => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(fn));
      return stub;
    },
    off: (event: string, fn: (e: unknown) => void) => {
      handlers.get(event)?.delete(fn);
      return stub;
    },
    getCanvasContainer: () => document.createElement('div'),
    _getUIString: () => 'Toggle attribution',
    /** The sources load after the control mounts, as they do on the real map. */
    load: () => {
      credits.forEach((attribution, i) => {
        tileManagers[`s${i}`] = { used: true, getSource: () => ({ attribution }) };
      });
      for (const fn of handlers.get('sourcedata') ?? []) {
        fn({ type: 'sourcedata', dataType: 'source', sourceDataType: 'metadata' });
      }
    },
  };
  return stub;
}

/** The real folded control, docked bottom right over a still, as `useMapCanvas` mounts it. */
export function MapCredits({
  credits,
  extra,
  open,
}: {
  credits: readonly string[];
  /** The map's own credits, as `useMapCanvas` hands them: the contours' and the Tracks layer's. */
  extra?: readonly string[];
  open: boolean;
}) {
  const corner = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = corner.current;
    if (!el) return;
    const map = creditsMap(credits);
    const control = new FoldedAttributionControl();
    if (extra) control.setExtraAttribution(extra);
    el.append(control.onAdd(map as unknown as maplibregl.Map));
    map.load();
    if (open) el.querySelector('summary')?.click();
    return () => control.onRemove();
  }, [credits, extra, open]);
  return (
    // MapLibre's stylesheet pins `.maplibregl-map` to `position: relative`, so it fills a
    // positioned wrapper rather than being positioned itself.
    <div className="pointer-events-none absolute inset-0">
      <div className="maplibregl-map h-full w-full">
        <div ref={corner} className="maplibregl-ctrl-bottom-right" />
      </div>
    </div>
  );
}
