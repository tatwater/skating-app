/** Story and test support: a lake drawn still, standing in for the page's map. Nothing in the app imports it. */
import { useLayoutEffect, useRef } from 'react';

import { MASCOMA_BBOX, MASCOMA_POLYGON } from '@/components/admin/body/frame/mascomaFixtures';
import { fitCamera, type MapSurface, stillSurface } from '@/lib/mapSurface';
import { publishMapInstance } from '../../map/useMapSpec';

export const MASCOMA = {
  _id: 'mascoma',
  name: 'Mascoma Lake',
  centroid: { lat: 43.6241, lng: -72.1358 },
  interiorPoint: { lat: 43.6325, lng: -72.1525 },
} as const;

/** What the pin asks of a map, over a still. It never moves. */
export function stillMap(container: HTMLElement, surface: MapSurface) {
  return {
    project: (at: [number, number]) => surface.project(at),
    unproject: ([x, y]: [number, number]) => surface.unproject({ x, y }),
    getContainer: () => container,
    getCanvasContainer: () => container,
    getCenter: () => surface.center,
    on: () => {},
    off: () => {},
  };
}

const PAD = { top: 60, right: 60, bottom: 60, left: 60 };

export function SuggestMapStill({ coveredBelow = 0 }: { coveredBelow?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const shore = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const el = box.current as HTMLDivElement;
    const [w, h] = [el.clientWidth, el.clientHeight];
    const camera = fitCamera(MASCOMA_BBOX, w, h, { ...PAD, bottom: PAD.bottom + coveredBelow });
    const surface = stillSurface(w, h, camera);
    const d = MASCOMA_POLYGON.coordinates
      .flat()
      .map((ring) => {
        const at = ring.map((c) => surface.project(c as [number, number]));
        return `M${at.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z`;
      })
      .join('');
    shore.current?.setAttribute('d', d);
    publishMapInstance(stillMap(el, surface) as never, true);
    return () => publishMapInstance(null, false);
  }, [coveredBelow]);
  return (
    <div ref={box} data-slot="still-map" className="absolute inset-0 overflow-hidden bg-raise">
      <svg aria-hidden="true" className="absolute inset-0 size-full">
        <path ref={shore} fillRule="evenodd" strokeWidth={1.5} className="fill-acc/25 stroke-fg" />
      </svg>
    </div>
  );
}
