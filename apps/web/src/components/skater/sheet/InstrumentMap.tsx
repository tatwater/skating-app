import type { LatLng } from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { type ReactNode, Suspense } from 'react';
import { MapPane } from '@/components/kit/map-controls';
import { useTheme } from '@/components/theme-provider';
import { lazyAgain } from '@/lib/lazyAgain';
import { cn } from '@/lib/utils';
import { MAP_FLAVORS } from '@/lib/waterMap';
import { MAP_FOOT_ROOM, MapKey } from '../../kit/map-key';
import { MapBoundary, type WithoutMap } from '../map/MapBoundary';
import { mapMarkVars } from '../map/mapPalette';
import { type InstrumentInput, instrumentKeyKinds } from './instrumentFeatures';
import { MapAimProvider } from './mapAim';

const InstrumentMapCanvas = lazyAgain(() => import('./InstrumentMapCanvas'));

/**
 * The instrument's map pane: light, so the sheet renders on the server; the canvas (MapLibre, WebGL)
 * loads once the sheet is open in a browser and is removed with the sheet. `ph-no-capture` (D240):
 * it shows where someone skated. The key along its foot names the kinds the input draws; the pane
 * carries the marks' ground (`mapMarkVars`), as the region map's does. In a browser that can't draw a
 * map, the pane says so and the sheet around it goes on (`MapBoundary`).
 */
export function InstrumentMap({
  input,
  onPick,
  onMap,
  aim = false,
  suspended = false,
  headRoom,
  onWholeLake,
  label,
  without,
  className,
  children,
}: {
  input: InstrumentInput;
  onPick?: (coord: LatLng) => void;
  /** The live map, for what draws over it (the sub-modes' overlay). */
  onMap?: (map: maplibregl.Map | null) => void;
  /** The map wants a spot: the cursor is a crosshair, and Enter on it marks its middle, for no pointer. */
  aim?: boolean;
  /** A stacked sheet holds the GL slot (`instrumentLease`): no canvas until it gives it back. */
  suspended?: boolean;
  /** What lies over the map's top, px: the lake opens clear of it. */
  headRoom?: number;
  /** *Show the whole lake*, for a question that draws round the lake and so frames it wider: whether it could. */
  onWholeLake?: () => boolean;
  label: string;
  /** What can still be done here if the map can't start, or stops (`withoutMap`). */
  without: WithoutMap;
  className?: string;
  /**
   * Drawn over the canvas (the marks, the sub-modes' overlay, a mode bar, zoom buttons), inside the
   * map (`MapOverlay`), so a wheel or a drag that begins on any of it is the map's.
   */
  children?: ReactNode;
}) {
  const { resolvedTheme } = useTheme();
  const flavor = resolvedTheme === 'light' ? MAP_FLAVORS.light : MAP_FLAVORS.dark;
  return (
    <MapPane
      data-slot="instrument-map"
      role="region"
      aria-label={label}
      className={cn('ph-no-capture relative size-full', MAP_FOOT_ROOM, className)}
      style={mapMarkVars(flavor)}
    >
      {/* No canvas while the GL slot is lent out, so no marks and no key either: they go with the map. */}
      {suspended ? null : (
        // Clear of the question's bar over it, at its tallest, and of *Add your GPS track* along its foot,
        // which a phone's map doesn't have. A pane too short for the note scrolls it.
        <MapBoundary
          without={without}
          onRetry={InstrumentMapCanvas.refetch}
          className="absolute inset-0 overflow-y-auto pt-[6.5rem] pb-[2.5rem] max-md:pb-(--space-4)"
        >
          <Suspense fallback={null}>
            <InstrumentMapCanvas
              input={input}
              aim={aim}
              {...(onPick !== undefined ? { onPick } : {})}
              {...(onMap !== undefined ? { onMap } : {})}
              {...(headRoom !== undefined ? { headRoom } : {})}
              {...(onWholeLake !== undefined ? { onWholeLake } : {})}
            >
              {/* One finger slides it along itself where it's longer than the map (`leaveControls`). */}
              <MapKey kinds={instrumentKeyKinds(input)} className="touch-pan-x" />
              <MapAimProvider value={aim}>{children}</MapAimProvider>
            </InstrumentMapCanvas>
          </Suspense>
        </MapBoundary>
      )}
    </MapPane>
  );
}
