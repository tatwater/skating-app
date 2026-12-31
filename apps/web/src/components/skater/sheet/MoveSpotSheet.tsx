import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_QUESTIONS,
  HAZARD_DEFAULT_RADIUS_M,
  HAZARD_OFF_WATER_WORDS,
  type HazardShape,
  type HazardType,
  haversineMeters,
  type LatLng,
  reshapeEnded,
  SAME_PLACE_M,
  spotOnWater,
} from '@skating/core';
import { useMutation } from 'convex/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { toast } from '@/components/kit/toast';
import { forgetRefusedSpot, sayRefusedSpot } from '@/components/skater/refusedSpot';
import { INK_PRIMARY } from '@/components/skater/styles';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { toastServerRefusal } from '@/lib/limitToast';
import { useBackToClose } from '@/lib/useBackToClose';

import type { OpenOffer } from '../actions/ReshapeFlow';
import { draftOverlay, type HazardFlowMapState } from '../actions/useHazardMap';
import { HazardMapSheet } from './HazardSheetFrame';
import { holdInstrument } from './instrumentLease';
import { openSheetLayer } from './sheetLayers';
import { useSheetBody } from './useSheetBody';

/** What moving the spot starts from: the server's yes, with the one point it's drawn at. */
export type SpotOffer = OpenOffer & {
  drawing: HazardShape & { geometry: { type: 'Point'; coordinates: number[] } };
};
export const isSpotOffer = (offer: OpenOffer): offer is SpotOffer =>
  offer.spot === true && offer.drawing.geometry.type === 'Point';

/**
 * *Where was it?*, for a spot that's on the map already (D563): the lake, where someone went through, and
 * one thing to do. A tap moves it there and Save keeps it. No kind, no size and nothing else to answer, as
 * when it was first picked (`AccidentSpotFrame`): the rest is the report's. Leaving without saving leaves it
 * where it was, and isn't asked about: it was one tap.
 */
export function MoveSpotSheet({
  hazardId,
  waterBodyId,
  type,
  offer,
  stacked = false,
  container,
  onMoved,
  onClose,
}: {
  hazardId: string;
  waterBodyId: string;
  type: HazardType;
  offer: SpotOffer;
  /** Opened from the report's own form: over it, inside its element. */
  stacked?: boolean;
  container?: HTMLElement | null;
  /** It's there now, for a sheet that keeps where it was. */
  onMoved?: (coord: LatLng) => void;
  onClose: () => void;
}) {
  // Its own mark is off this map: what's drawn is it.
  const body = useSheetBody(waterBodyId, hazardId);
  const outline = body?.polygon ?? null;
  const save = useMutation(api.hazardReshape.reshape);
  const [first] = useState<LatLng>(() => {
    const [lng, lat] = offer.drawing.geometry.coordinates as [number, number];
    return { lat, lng };
  });
  const [coord, setCoord] = useState(first);
  const [stood] = useState(() => [first]);
  const [saving, setSaving] = useState(false);
  const radius = offer.drawing.radiusMeters ?? HAZARD_DEFAULT_RADIUS_M[type];
  const moved = haversineMeters(first, coord) >= SAME_PLACE_M;

  const latest = useRef(onClose);
  latest.current = onClose;
  // Over the report, Back is the report's to hear; on the spot's page it's this one's.
  useBackToClose({ open: true, onClose, enabled: !stacked });
  useEffect(() => {
    if (!stacked) return;
    const letGo = holdInstrument();
    const off = openSheetLayer(() => latest.current());
    return () => {
      off();
      letGo();
    };
  }, [stacked]);

  const send = async () => {
    setSaving(true);
    try {
      const { drawing } = offer;
      await save({
        hazardId: hazardId as Id<'hazards'>,
        geometryKind: drawing.geometryKind,
        geometry: { type: 'Point', coordinates: [coord.lng, coord.lat] },
        ...(drawing.radiusMeters !== undefined ? { radiusMeters: drawing.radiusMeters } : {}),
        ...(drawing.bufferMeters !== undefined ? { bufferMeters: drawing.bufferMeters } : {}),
        basedOn: offer.basedOn,
      });
      toast({ title: ACCIDENT_WEB_WORDS.moved });
      onMoved?.(coord);
      onClose();
    } catch (error) {
      setSaving(false);
      if (!toastServerRefusal(error)) toast({ title: ACCIDENT_WEB_WORDS.moveFailed, tone: 'bad' });
      // Nowhere else would be taken either.
      if (reshapeEnded(error)) onClose();
    }
  };

  const mapState = useMemo<HazardFlowMapState>(
    () => ({
      mode: null,
      draft: draftOverlay(
        { geometryKind: 'point_radius', coord, radiusMeters: radius },
        type,
        outline,
      ),
      drawing: null,
      capturing: !saving,
      onCapture: (at) => {
        const spot = outline === null ? at : spotOnWater(at, radius, outline);
        if (spot === null) return sayRefusedSpot(HAZARD_OFF_WATER_WORDS);
        forgetRefusedSpot();
        setCoord(spot);
      },
      onExitMode: () => {},
      onLeave: () => latest.current(),
    }),
    [coord, radius, type, outline, saving],
  );

  return (
    <HazardMapSheet
      body={body}
      title={ACCIDENT_QUESTIONS.where}
      asideLabel="The spot"
      mapLabel="where someone went through"
      stacked={stacked}
      {...(container !== undefined ? { container } : {})}
      placing
      mapState={mapState}
      stood={stood}
      capturing={!saving}
      onExit={onClose}
    >
      <MoveSpotAside moved={moved} saving={saving} onSave={() => void send()} onCancel={onClose} />
    </HazardMapSheet>
  );
}

/** The pane beside the map, Convex-free: what to do, what a move does and doesn't do, and Save. */
export function MoveSpotAside({
  moved,
  saving = false,
  onSave,
  onCancel,
}: {
  moved: boolean;
  saving?: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-(--space-4) pb-(--space-4)">
      <div className="flex flex-col gap-(--space-1_5)">
        <h3 className="m-0 text-row font-semibold text-fg">{ACCIDENT_QUESTIONS.where}</h3>
        <p className="m-0 text-row leading-body text-fg1">{ACCIDENT_QUESTIONS.whereHint}</p>
        <p className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">
          {ACCIDENT_WEB_WORDS.moveQuiet}
        </p>
        <p role="status" className="m-0 min-h-[1lh] text-assist leading-body text-fg2">
          {moved ? ACCIDENT_WEB_WORDS.movePicked : ''}
        </p>
      </div>
      <div className="flex flex-wrap gap-(--space-2_5)">
        <Button
          variant="primary"
          data-attr="accident-spot-move-save"
          className={INK_PRIMARY}
          disabled={!moved}
          loading={saving}
          onClick={onSave}
        >
          Save
        </Button>
        <Button data-attr="accident-spot-move-cancel" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
