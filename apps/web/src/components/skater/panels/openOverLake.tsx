import { render } from '@testing-library/react';
import type { ReactNode } from 'react';

import { effectiveMapSpec, useSkaterMapStore } from '@/stores/skaterMapStore';

import { lakeMapSpec, type MapSpec } from '../map/mapSpec';
import { useMapSpec } from '../map/useMapSpec';
import { PanelColumn } from './InsetCard';

/**
 * Test support: opens a card as the app does, by swapping a lake's page for the card's route (its
 * `PanelColumn`, which draws the card only once it's on the page itself) beside a map that stays.
 * Returns every spec that map was drawn with from the swap on, in order.
 */
export function openOverLake(
  card: ReactNode,
  bodyId = 'w1',
  subAreaId?: string,
  /** What the page under it has the map at, when it isn't the lake's own. */
  under: MapSpec = lakeMapSpec(bodyId, subAreaId),
): MapSpec[] {
  const drawn: MapSpec[] = [];
  function MapPane() {
    drawn.push(useSkaterMapStore((s) => effectiveMapSpec(s.specs)));
    return null;
  }
  function Lake() {
    useMapSpec(under);
    return null;
  }
  const page = (view: ReactNode) => (
    <>
      <MapPane />
      {view}
    </>
  );
  const { rerender } = render(page(<Lake />));
  drawn.length = 0;
  rerender(page(<PanelColumn>{card}</PanelColumn>));
  return drawn;
}
