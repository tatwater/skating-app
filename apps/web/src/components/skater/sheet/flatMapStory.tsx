import type { SilhouetteData } from '@skating/core';
import { useEffect, useState } from 'react';
import type { OverlayMap } from './InstrumentOverlay';

/**
 * A lake fitted into the pane: a flat map with the instrument's projection. It moves the way the
 * where mode asks (`jumpTo`), so the lake is framed as it is over the real map.
 */
export function flatMap({ bbox }: SilhouetteData, W: number, H: number): OverlayMap {
  const k = Math.cos((((bbox.minLat + bbox.maxLat) / 2) * Math.PI) / 180);
  const pad = 24;
  const base = Math.min(
    (W - 2 * pad) / ((bbox.maxLng - bbox.minLng) * k),
    (H - 2 * pad) / (bbox.maxLat - bbox.minLat),
  );
  let center = { lng: (bbox.minLng + bbox.maxLng) / 2, lat: (bbox.minLat + bbox.maxLat) / 2 };
  let zoom = 0;
  const scale = () => base * 2 ** zoom;
  const container = { clientWidth: W, clientHeight: H } as HTMLElement;
  const listeners = new Set<() => void>();
  return {
    project: ([lng, lat]) => ({
      x: W / 2 + (lng - center.lng) * k * scale(),
      y: H / 2 - (lat - center.lat) * scale(),
    }),
    unproject: ([x, y]) => ({
      lng: center.lng + (x - W / 2) / (k * scale()),
      lat: center.lat - (y - H / 2) / scale(),
    }),
    getContainer: () => container,
    getCenter: () => center,
    getZoom: () => zoom,
    jumpTo: (camera) => {
      center = camera.center;
      zoom = camera.zoom;
      for (const l of listeners) l();
    },
    // Its size never changes, and a move isn't a change of size.
    on: (type, l) => type !== 'resize' && listeners.add(l),
    off: (_type, l) => listeners.delete(l),
  };
}

/** The lake under the overlay, standing in for the tiles; it follows the camera. */
export function LakeGround({ map, silhouette }: { map: OverlayMap; silhouette: SilhouetteData }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    map.on('move', bump);
    return () => {
      map.off('move', bump);
    };
  }, [map]);
  const d = silhouette.rings
    .map(
      (ring) =>
        `${ring
          .map(([lng, lat], i) => {
            const p = map.project([lng, lat]);
            return `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
          })
          .join(' ')} Z`,
    )
    .join(' ');
  return (
    <svg aria-hidden width="100%" height="100%" className="absolute inset-0">
      <path d={d} fill="var(--panel)" stroke="var(--fg2)" strokeWidth={1.2} fillRule="evenodd" />
    </svg>
  );
}
