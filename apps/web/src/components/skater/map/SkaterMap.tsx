import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/kit/button';
import { MapPane } from '@/components/kit/map-controls';
import { ReadBoundary } from '@/components/kit/read-boundary';
import { useTheme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';
import { MAP_FLAVORS } from '@/lib/waterMap';
import { effectiveMapSpec, useSkaterMapStore } from '@/stores/skaterMapStore';
import { mapMarkVars } from './mapPalette';

/**
 * The skater layout's one region map (B03 §1.8). Mount it once, in the layout, where it can stay
 * mounted across `/`, `/water/$id`, the panels and Latest's `?view=map`; never portal it. Views
 * don't render it — they declare what they want of it with `useMapSpec`.
 *
 * This shell is light on purpose: it has no map library in it, so the layout can import it
 * statically and render it on the server. The canvas (MapLibre, WebGL) loads the first time a view
 * shows the map, and is never unmounted after; a page with no map hides the pane and holds no reads.
 *
 * The pane carries `ph-no-capture` (D240): its DOM labels name lakes.
 */

const SkaterMapCanvas = lazy(() => import('./SkaterMapCanvas'));

export function SkaterMap({ className }: { className?: string }) {
  const spec = useSkaterMapStore((s) => effectiveMapSpec(s.specs));
  const { resolvedTheme } = useTheme();
  const flavor = resolvedTheme === 'light' ? MAP_FLAVORS.light : MAP_FLAVORS.dark;

  // The canvas mounts the first time a view shows the map — after hydration, since WebGL needs the
  // DOM — and stays mounted from then on, hidden or not.
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (spec.visible) setStarted(true);
  }, [spec.visible]);

  return (
    <MapPane
      data-slot="skater-map"
      data-map-spec={spec.id}
      data-visible={spec.visible ? '' : undefined}
      role="region"
      aria-label="Map"
      aria-hidden={spec.visible ? undefined : true}
      inert={!spec.visible}
      className={cn('ph-no-capture size-full', !spec.visible && 'invisible', className)}
      style={mapMarkVars(flavor)}
    >
      {started && (
        // A browser without WebGL2 can't draw one: that costs the page its map, never the lake.
        <ReadBoundary resetKey="map" fallback={(retry) => <NoMap onRetry={retry} />}>
          <Suspense fallback={null}>
            <SkaterMapCanvas />
          </Suspense>
        </ReadBoundary>
      )}
    </MapPane>
  );
}

/** In the map's place where it couldn't start: at the top, clear of a phone's sheet. */
function NoMap({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="status"
      data-slot="no-map"
      className="flex flex-col items-center gap-(--space-3) px-(--space-5) pt-(--space-7) text-center"
    >
      <p className="m-0 max-w-[26rem] text-row leading-snug text-fg2 [text-wrap:pretty]">
        The map couldn’t start in this browser. Everything else still works, and search finds any
        lake.
      </p>
      <Button size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export default SkaterMap;
