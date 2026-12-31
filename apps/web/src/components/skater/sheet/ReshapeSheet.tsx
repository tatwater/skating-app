import type { HazardType } from '@skating/core';
import { useMemo, useState } from 'react';
import { couldLoad } from '../actions/hazardFlowModel';
import { type OpenOffer, ReshapeFlow } from '../actions/ReshapeFlow';
import { RESHAPE_LABEL } from '../actions/reshapeModel';
import type { HazardFlowMapState } from '../actions/useHazardMap';
import { HazardMapSheet } from './HazardSheetFrame';
import { useSheetBody } from './useSheetBody';
import { MOVE_WITHOUT_MAP } from './withoutMap';

/**
 * *Move or redraw it*: a hazard its author posted, opened in the sheet it was drawn in, on a map with its
 * neighbors around it. Its own mark is gone from that map while its drawing is there to take hold of; one
 * that has to be drawn again keeps its mark to go by.
 */
export function ReshapeSheet({
  hazardId,
  waterBodyId,
  type,
  offer,
  onClose,
}: {
  hazardId: string;
  waterBodyId: string;
  type: HazardType;
  offer: OpenOffer;
  onClose: () => void;
}) {
  const body = useSheetBody(waterBodyId, couldLoad(type, offer.drawing) ? hazardId : undefined);
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [mapState, setMapState] = useState<HazardFlowMapState | null>(null);
  const instrument = useMemo(() => ({ onMapState: setMapState }), []);
  return (
    <HazardMapSheet
      ref={setFrame}
      body={body}
      title={RESHAPE_LABEL}
      without={MOVE_WITHOUT_MAP}
      // The flow answers Back, at every width: it asks first when there's something to lose.
      ownsAddress
      placing={mapState?.capturing === true}
      mapState={mapState}
      // The whole time it's open: two quick presses on a drawing are never a zoom.
      capturing
      onExit={() => (mapState?.onLeave ?? onClose)()}
    >
      <ReshapeFlow
        hazardId={hazardId}
        waterBodyId={waterBodyId}
        type={type}
        offer={offer}
        instrument={instrument}
        container={frame}
        onClose={onClose}
      />
    </HazardMapSheet>
  );
}
