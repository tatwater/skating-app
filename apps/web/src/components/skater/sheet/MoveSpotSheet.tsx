import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_QUESTIONS,
  carriedTo,
  HAZARD_OFF_WATER_WORDS,
  type HazardType,
  haversineMeters,
  hazardOnWater,
  hazardShapeToFeatureCollection,
  type LatLng,
  middleOfDrawing,
  reshapeEnded,
  SAME_PLACE_M,
} from '@skating/core';
import { useMutation } from 'convex/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { toast } from '@/components/kit/toast';
import { forgetRefusedSpot, sayRefusedSpot } from '@/components/skater/refusedSpot';
import { INK_PRIMARY } from '@/components/skater/styles';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { toastServerRefusal } from '@/lib/limitToast';
import { moveOfHazard, sending } from '@/lib/sends';
import { useBackToClose } from '@/lib/useBackToClose';

import type { OpenOffer } from '../actions/ReshapeFlow';
import type { HazardFlowMapState } from '../actions/useHazardMap';
import { StillWaiting } from '../StillWaiting';
import { HazardMapSheet } from './HazardSheetFrame';
import { holdInstrument } from './instrumentLease';
import { openSheetLayer } from './sheetLayers';
import { useSheetBody } from './useSheetBody';
import { MOVE_WITHOUT_MAP } from './withoutMap';

/**
 * *Where was it?*, for a spot that's on the map already (D563): the lake, where someone went through, and
 * one thing to do. A tap moves it there and Save keeps it. No kind, no size and nothing else to answer, as
 * when it was first picked (`AccidentSpotFrame`): the rest is the report's. One drawn as a line or an area, as
 * the phone can, goes there whole. Leaving without saving leaves it where it was, and isn't asked about: it
 * was one tap.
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
  offer: OpenOffer;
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
  const [first] = useState<LatLng>(() => middleOfDrawing(offer.drawing));
  const [coord, setCoord] = useState(first);
  const [stood] = useState(() => [first]);
  const [saving, setSaving] = useState(false);
  const moved = haversineMeters(first, coord) >= SAME_PLACE_M;
  const { drawing } = offer;
  const there = useMemo(() => carriedTo(drawing, coord), [drawing, coord]);

  // Once: closed while it waited, it has nothing to close when the answer comes.
  const left = useRef(false);
  const leave = () => {
    if (left.current) return;
    left.current = true;
    onClose();
  };
  const latest = useRef(leave);
  latest.current = leave;
  // Over the report, Back is the report's to hear; on the spot's page it's this one's.
  useBackToClose({ open: true, onClose: leave, enabled: !stacked });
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
      const saved = save({
        hazardId: hazardId as Id<'hazards'>,
        ...there,
        basedOn: offer.basedOn,
      });
      await sending(moveOfHazard(hazardId), saved);
      toast({ title: ACCIDENT_WEB_WORDS.moved });
      onMoved?.(coord);
      leave();
    } catch (error) {
      setSaving(false);
      if (!toastServerRefusal(error)) toast({ title: ACCIDENT_WEB_WORDS.moveFailed, tone: 'bad' });
      // Nowhere else would be taken either.
      if (reshapeEnded(error)) leave();
    }
  };

  const draft = useMemo(() => {
    const data = hazardShapeToFeatureCollection(there, type, outline);
    return { key: JSON.stringify(data), data };
  }, [there, type, outline]);
  const mapState = useMemo<HazardFlowMapState>(
    () => ({
      mode: null,
      draft,
      drawing: null,
      postable: true,
      capturing: !saving,
      onCapture: (at) => {
        const here = carriedTo(drawing, at);
        const held = outline === null ? here : hazardOnWater(here, outline);
        if (held === null) return sayRefusedSpot(HAZARD_OFF_WATER_WORDS);
        forgetRefusedSpot();
        // A spot tapped on the bank has been brought to the shore. Anything else is where it was put.
        setCoord(held.geometry.type === 'Point' ? middleOfDrawing(held) : at);
      },
      onExitMode: () => {},
      onLeave: () => latest.current(),
    }),
    [draft, drawing, outline, saving],
  );

  return (
    <HazardMapSheet
      body={body}
      title={ACCIDENT_QUESTIONS.where}
      asideLabel="The spot"
      mapLabel="where someone went through"
      without={MOVE_WITHOUT_MAP}
      stacked={stacked}
      {...(container !== undefined ? { container } : {})}
      placing
      mapState={mapState}
      stood={stood}
      capturing={!saving}
      onExit={leave}
    >
      <MoveSpotAside moved={moved} saving={saving} onSave={() => void send()} onCancel={leave} />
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
        <Button data-attr="accident-spot-move-cancel" onClick={onCancel}>
          {/* Nothing calls it back once it's sent. */}
          {saving ? 'Close' : 'Cancel'}
        </Button>
      </div>
      <StillWaiting waiting={saving} />
    </div>
  );
}
