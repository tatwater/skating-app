import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { HazardType } from '@skating/core';
import { reshapeEnded } from '@skating/core';
import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useBackToClose } from '@/lib/useBackToClose';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import { toastServerRefusal } from '../../../lib/limitToast';
import { moveOfHazard, sending } from '../../../lib/sends';
import { toast } from '../../kit/toast';
import { LeaveQuestion } from '../sheet/LeaveQuestion';
import {
  asStretch,
  chooseDrawKind,
  couldLoad,
  draftOfHazard,
  flipShore,
  postBlocker,
  resize,
  shapeOnLake,
  stopPlacing,
} from './hazardFlowModel';
import { ReshapeFlowView } from './ReshapeFlowView';
import {
  crossingsAfter,
  isUnchanged,
  NO_CROSSINGS,
  NOTHING_CHANGED,
  savedWords,
} from './reshapeModel';
import type { HazardInstrument } from './useHazardMap';
import { usePlacing } from './usePlacing';

/** The server's yes to changing a hazard's drawing, as it stood when the editor opened. */
export type OpenOffer = Extract<
  NonNullable<FunctionReturnType<typeof api.hazardReshape.offer>>,
  { open: true }
>;

/** A drawing nobody has posted yet, kept here and never in the draft store: that one's for a new hazard. */
function useOwnDraft(first: () => HazardDraft) {
  const [draft, setDraft] = useState(first);
  const now = useRef(draft);
  // Worked out as it's asked for, not when React gets to it: what isn't taken is said in the same press.
  const apply = (change: (current: HazardDraft) => HazardDraft) => {
    now.current = change(now.current);
    setDraft(now.current);
  };
  return [draft, apply] as const;
}

/**
 * Moving or redrawing a hazard its author has already posted: *Report a hazard*'s drawing
 * (`usePlacing`), opened on the one that's up, and saved over it. Whether it still can be is the server's
 * to say, again, when it's saved.
 */
export function ReshapeFlow({
  hazardId,
  waterBodyId,
  type,
  offer,
  instrument,
  container,
  onClose,
}: {
  hazardId: string;
  waterBodyId: string;
  type: HazardType;
  offer: OpenOffer;
  instrument: HazardInstrument;
  container?: HTMLElement | null;
  /** Out of it: saved, given up, or closed by the server. */
  onClose: () => void;
}) {
  const save = useMutation(api.hazardReshape.reshape);
  const [draft, apply] = useOwnDraft(() => draftOfHazard(waterBodyId, type, offer.drawing));
  const [first] = useState(draft);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const loaded = couldLoad(type, offer.drawing);

  // Once, whichever got there first.
  const left = useRef(false);
  const leave = () => {
    if (left.current) return;
    left.current = true;
    onClose();
  };
  // Back leaves as Close does. Under the drawing's own (`usePlacing`), which goes down first.
  const giveUpRef = useRef<() => void>(leave);
  useBackToClose({ open: true, onClose: () => giveUpRef.current(), enabled: true });
  const placing = usePlacing({
    waterBodyId,
    draft,
    apply,
    locked: saving,
    asking,
    instrument,
    onLeave: () => giveUpRef.current(),
  });
  const { polygon, drawing } = placing;
  const { draw } = drawing;
  // A stretch of shore is stored as its outline. Which stretch is told by the lake's, once that's here, and
  // never of a drawing somebody has started on.
  const told = useRef(false);
  const started = drawing.undoable || drawing.redoable || drawing.held || draft.placing;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the outline gets here.
  useEffect(() => {
    if (polygon === null || told.current) return;
    told.current = true;
    if (!started) apply((d) => asStretch(d, polygon));
  }, [polygon]);
  const shape = useMemo(() => shapeOnLake(draft, polygon), [draft, polygon]);
  const opened = useMemo(() => shapeOnLake(first, polygon), [first, polygon]);
  // Put on a ridge right where it stood, a crossing has something to save: which ridge it's on.
  const onAnother =
    drawing.undoable &&
    placing.crossesHazardId !== null &&
    placing.crossesHazardId !== (offer.crossesHazardId ?? null);
  const unchanged = isUnchanged(opened, shape) && !onAnother;
  const touched = loaded ? !unchanged : drawing.undoable;
  const giveUp = () => {
    // On its way: it's said in a toast whether it got there, and a slow connection mustn't hold them here.
    if (saving || !touched) leave();
    // Back, with the question already up, is staying.
    else setAsking(!asking);
  };
  giveUpRef.current = giveUp;

  const send = async () => {
    if (shape === null || saving) return;
    setSaving(true);
    apply(stopPlacing);
    try {
      const saved = save({
        hazardId: hazardId as Id<'hazards'>,
        geometryKind: shape.geometryKind,
        geometry: shape.geometry,
        ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
        ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
        basedOn: offer.basedOn,
        crossings: offer.crossings.map(({ lat, lng }) => ({ lat, lng })),
        ...(placing.crossesHazardId !== null
          ? { crossesHazardId: placing.crossesHazardId as Id<'hazards'> }
          : {}),
      });
      const { crossings } = await sending(moveOfHazard(hazardId), saved);
      toast({ title: savedWords(crossings) });
      leave();
    } catch (error) {
      setSaving(false);
      if (!toastServerRefusal(error))
        toast({ title: 'Not saved. Check your connection and try again.', tone: 'bad' });
      // No other drawing would be taken either.
      if (reshapeEnded(error)) leave();
    }
  };

  return (
    <>
      <ReshapeFlowView
        draft={draft}
        offLake={placing.offLake}
        bay={placing.bay}
        crossed={placing.crossed}
        redrawOnly={!loaded}
        crossings={touched ? crossingsAfter(type, offer.crossings, shape, polygon) : NO_CROSSINGS}
        blocker={postBlocker(draft, placing.offLake) ?? (unchanged ? NOTHING_CHANGED : null)}
        saving={saving}
        {...(container !== undefined ? { container } : {})}
        undoable={drawing.undoable}
        cleared={drawing.cleared}
        redoable={drawing.redoable}
        onUndo={drawing.undo}
        onRedo={drawing.redo}
        onStopPlacing={() => draw(stopPlacing)}
        onChooseDrawKind={(kind) => draw((d) => chooseDrawKind(d, kind))}
        onFlipShore={() => draw((d) => flipShore(d, polygon))}
        onResize={(direction) => draw((d) => resize(d, direction, polygon))}
        onSave={() => void send()}
        onCancel={giveUp}
      />
      <LeaveQuestion
        open={asking}
        title="Leave it as it was?"
        leave="Leave it as it was"
        keep="Keep going"
        container={container}
        onKeep={() => setAsking(false)}
        onLeave={leave}
      >
        <p className="m-0 text-row text-fg1">
          What you’ve changed here hasn’t been saved. The hazard stays on the map either way.
        </p>
      </LeaveQuestion>
    </>
  );
}
