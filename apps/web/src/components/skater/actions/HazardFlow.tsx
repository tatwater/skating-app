import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type CrossableHazard,
  crossedName,
  duplicateNudge,
  findDuplicateCandidate,
  HAZARD_SERVER_TROUBLE_WORDS,
  type HazardShape,
  type HazardType,
  hazardTypeLabel,
  type LatLng,
  onCrossable,
  photosLeftOutWords,
  runtimeTimeZone,
  SERVER_TROUBLE_WORDS,
  type SeenAnswer,
  seenAtToSend,
  seenRefusal,
  serverFailureIn,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { ConvexError } from 'convex/values';
import type { Geometry } from 'geojson';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useAnalytics } from '@/lib/analytics';
import { useBackToClose } from '@/lib/useBackToClose';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { useChromeStore } from '@/stores/chromeStore';
import { type HazardDraft, useHazardDraftStore } from '@/stores/hazardDraftStore';
import { toastServerRefusal } from '../../../lib/limitToast';
import { toast } from '../../kit/toast';
import { dayInSentence } from '../panels/panelTime';
import { LeaveQuestion } from '../sheet/LeaveQuestion';
import type { DrawingEdits } from './DrawingEditor';
import { drewSomething } from './drawingEdit';
import { HazardFlowView, type NudgeView } from './HazardFlowView';
import {
  type BodyPolygon,
  bayOf,
  chooseDrawKind,
  chooseType,
  clearType,
  drawnPoints,
  dropNudge,
  flipShore,
  hasWork,
  isCrossingTooOld,
  isOffLake,
  resize,
  shapeOnLake,
  startDraft,
  stepOf,
  stopPlacing,
} from './hazardFlowModel';
import { photoIdOf, uploadHazardPhotos, usePhotoPreviews } from './hazardPhotos';
import { useDrawing } from './useDrawing';
import { type HazardInstrument, RegionFlowSpec, useHazardMap } from './useHazardMap';
import { WhenSeen } from './WhenSeen';

/** How a flow ended, for a host that carries on from it (the report sheet, 5.10.1). */
export interface HazardFlowResult {
  outcome: 'filed' | 'confirmed';
  hazardId: string;
  /** What was filed. */
  type?: HazardType;
  /** When it went up as seen; absent, that was as it was posted. */
  seenAt?: number;
  /** Their own answer to when, for one that wasn't in a report. */
  seen?: SeenAnswer;
}

export interface HazardFlowProps {
  waterBodyId: string;
  /** The bay the lake is framed on (`?sub=`), so the flow's map keeps the same framing. */
  subAreaId?: string;
  /**
   * Stacked inside the report sheet (board 5.10.1): the flow renders where the host puts it, marks
   * the draft `stackedInReport`, leaves `hazard_flow_started` to the opener (which recorded it with
   * `entry: 'report_sheet'`), and never navigates — every way out is a callback.
   */
  stacked?: boolean;
  /**
   * The host's own map (the report sheet's instrument). Without it the flow draws on the region map
   * through the `flow` slot.
   */
  instrument?: HazardInstrument;
  /**
   * Leave the flow, keeping the draft (Back, Esc, the mode bar's Esc). Cancel discards first, then
   * calls this.
   */
  onClose: () => void;
  /**
   * Filed or confirmed. Defaults to `onClose`. `open` is false when the skater had already left
   * before the Post landed: the host still carries the result on, but has nothing to close — and
   * must not close whatever it has opened since.
   */
  onDone?: (result: HazardFlowResult, how: { open: boolean }) => void;
  /**
   * When the hazard was seen, for one drawn while writing a report: the report's own end time. The
   * hazard is dated and fades from then. One of its own is asked about instead (`WhenSeen`).
   */
  seenAt?: number;
  /**
   * *Confirm that one*, in a report: the report's to say, since only it knows what day that was. It goes
   * with the report's other answers, dated by it. Absent, it's sent as it's given.
   */
  onStillThere?: (hazardId: string) => void;
  /** The report it's drawn in, as `hazards.create` names it: that report dates it from then on. */
  drawnInReport?: string;
  /** A portal container for the tooltips (the host sheet's, or a story's themed quad). */
  container?: HTMLElement | null;
}

function messageOf(error: unknown, fallback: string, serverTrouble = SERVER_TROUBLE_WORDS): string {
  // A failure inside the server isn't the connection (B07): never "check your connection" for it.
  if (serverFailureIn(error)) return serverTrouble;
  if (error instanceof ConvexError) {
    const data = error.data as { message?: string } | string;
    return typeof data === 'string' ? data : (data.message ?? fallback);
  }
  return fallback;
}

/**
 * Whatever the server said no to is a toast in its own words (D268). A failure inside it keeps the
 * hazard's fuller words on the form, and one that never reached it says to check the connection.
 */
function refusedInToast(error: unknown): boolean {
  return !serverFailureIn(error) && toastServerRefusal(error);
}

/** The body's polygon, narrowed to the two shapes a lake is stored as. */
function polygonOf(geometry: unknown): BodyPolygon | null {
  const type = (geometry as { type?: string } | null)?.type;
  return type === 'Polygon' || type === 'MultiPolygon' ? (geometry as BodyPolygon) : null;
}

/** A crossing this near a ridge's line is on it: the rounding of one put there, and no more. */
const ON_IT_M = 2;

/** The ridges and cracks that are up on this lake, as what a crossing can be on. */
function crossables(
  rows: FunctionReturnType<typeof api.hazards.listForBody> | undefined,
): CrossableHazard[] {
  return (rows ?? [])
    .filter((h) => h.status === 'active')
    .map((h) => ({
      id: h._id,
      type: h.type,
      shape: {
        geometryKind: h.geometryKind,
        geometry: h.geometry as Geometry,
        ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
      },
    }));
}

/** The bays there are to name, largest first, as they're listed. */
function namedBays(rows: FunctionReturnType<typeof api.subAreas.listForBody> | undefined) {
  return (rows ?? []).flatMap((row) => {
    const polygon = row.removed ? null : polygonOf(row.polygon);
    return polygon === null ? [] : [{ name: row.name, polygon }];
  });
}

/**
 * Esc is Back's answer from the keyboard: the drawing goes down first and is kept, and the next Esc
 * is the form's. In the capture phase, or the page's Esc or the sheet's would take the hazard with
 * it. The top bar's own overlay still closes first, being over all of it.
 */
function usePutDownOnEscape(drawing: boolean, putDown: () => void): void {
  const latest = useRef(putDown);
  latest.current = putDown;
  useEffect(() => {
    if (!drawing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (useChromeStore.getState().overlay !== null) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drawing]);
}

/** Is the person typing? Then Ctrl+Z is about their words, and the field's own. */
const isTyping = (target: EventTarget | null) =>
  target instanceof Element && target.closest('input, textarea, [contenteditable]') !== null;

/** Ctrl+Z and Ctrl+Shift+Z (⌘ on a Mac, and Ctrl+Y): a step back and forward in the drawing. */
function useUndoKeys(on: boolean, steps: { undo: () => void; redo: () => void }): void {
  const latest = useRef(steps);
  latest.current = steps;
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      if ((key !== 'z' && key !== 'y') || isTyping(event.target)) return;
      if (useChromeStore.getState().overlay !== null) return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) latest.current.redo();
      else latest.current.undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
}

/**
 * Report a hazard (boards 3.1–3.8), connected: the draft store, the lake's outline for the shore
 * pick, the live hazards for the nearby nudge, `hazards.create`, and the map.
 */
export function HazardFlow({
  waterBodyId,
  subAreaId,
  stacked = false,
  instrument,
  onClose,
  onDone,
  seenAt: reportSeenAt,
  drawnInReport,
  onStillThere,
  container,
}: HazardFlowProps) {
  const { capture } = useAnalytics();
  const store = useHazardDraftStore();
  const { draft, bound, restored, photoFiles } = store;
  const bodyId = waterBodyId as Id<'waterBodies'>;
  const body = useQuery(api.waterBodies.get, { waterBodyId: bodyId });
  const polygon = body?.available ? polygonOf(body.body.polygon) : null;
  const liveHazards = useQuery(api.hazards.listForBody, { waterBodyId: bodyId });
  const subAreas = useQuery(api.subAreas.listForBody, { waterBodyId: bodyId });
  const createHazard = useMutation(api.hazards.create);
  const confirmHazard = useMutation(api.hazardConfirmations.confirm);
  const generateUploadUrl = useMutation(api.photos.generateUploadUrl);
  const createPhoto = useMutation(api.photos.create);
  const deletePhoto = useMutation(api.photos.remove);
  const removeBlob = useMutation(api.photos.removeBlob);
  const [error, setError] = useState<string | null>(null);
  // Draws a form left open again each minute, so what it says of the time stays true.
  useMinuteNow();
  const [submitting, setSubmitting] = useState(false);
  const [nudge, setNudge] = useState<NudgeView | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const photos = usePhotoPreviews(photoFiles);

  // The draft belongs to the signed-in Clerk user (a shared browser never restores someone else's).
  // The skater layout binds it app-wide (`useHazardDraftOwnerBinding`); the flow only waits for it.
  // Open the flow once it's bound: this lake's draft comes back, and another lake's is set
  // aside for when the flow opens there again.
  const opened = useRef(false);
  useEffect(() => {
    if (!bound || opened.current) return;
    opened.current = true;
    const { openDraft, updateDraft } = useHazardDraftStore.getState();
    openDraft(startDraft(waterBodyId, stacked));
    if (useHazardDraftStore.getState().draft?.stackedInReport !== stacked) {
      updateDraft({ stackedInReport: stacked });
    }
    // Stacked, the report sheet's opener has already recorded the start (it knows the entry).
    if (!stacked) capture('hazard_flow_started', { entry: 'water_body' });
  }, [bound, waterBodyId, stacked, capture]);

  const apply = (change: (current: HazardDraft) => HazardDraft) => {
    const current = useHazardDraftStore.getState().draft;
    // A send that fails once the skater is on another lake has nothing to change there.
    if (current?.waterBodyId !== waterBodyId) return;
    const next = change(current);
    // The nudge was asked about the drawing as it stood: moved, drawn over or stepped back, it's asked
    // again at Post, or its answers would post the new drawing as the word on the old. So is one answered
    // *a different one* whose send failed: that was said of the old place.
    const asked = current.nearbyHazardId !== null || current.dismissedDuplicateOf !== null;
    useHazardDraftStore
      .getState()
      .setDraft(
        asked && drewSomething(current, next)
          ? dropNudge({ ...next, dismissedDuplicateOf: null })
          : next,
      );
  };

  const drawing = useDrawing({ draft, apply, polygon, locked: submitting });
  const { draw } = drawing;
  // Neither is worked out again for every step of a drag: a big lake's outline is thousands of points.
  const offLake = useMemo(() => draft !== null && isOffLake(draft, polygon), [draft, polygon]);
  const named = useMemo(() => namedBays(subAreas), [subAreas]);
  const bay = useMemo(
    () => (draft === null ? null : bayOf(draft, named, polygon)),
    [draft, named, polygon],
  );
  // A crossing is on the ridge or crack it crosses: pressed beside one, it goes on it.
  const crossing = draft?.drawKind === 'spot' && draft.hazardType === 'ridge_crossing';
  const crossedAt = (at: LatLng, reachMeters: number) =>
    crossing ? onCrossable(at, crossables(liveHazards), reachMeters) : null;
  const place = (coord: LatLng, reachMeters = 0) =>
    drawing.place(crossedAt(coord, reachMeters)?.at ?? coord);
  // A tap on a handle is a tap on the map under it, and goes on the ridge as one does.
  const latestPlace = useRef(place);
  latestPlace.current = place;
  const edits = useMemo<DrawingEdits>(
    () => ({ ...drawing.edits, tap: (...args) => latestPlace.current(...args) }),
    [drawing.edits],
  );

  // Every way out runs once, whichever got there first.
  const left = useRef(false);
  const leave = () => {
    if (left.current) return;
    left.current = true;
    apply(stopPlacing);
    onClose();
  };
  const finish = (result: HazardFlowResult, filedDraftId: string | undefined) => {
    // The draft goes however the skater left: a Post still in flight when they pressed Close lands
    // here after `leave`, and a draft that restored after its hazard was filed would file it twice.
    // Only *that* draft, though: by the time a slow Post lands the skater may have thrown it away
    // and started another hazard on this lake, and that one (and its photos) is theirs to keep. Or gone
    // on to another lake, and the filed one is set aside, not open.
    const { draft: open, clearDraft, endDraft } = useHazardDraftStore.getState();
    if (filedDraftId !== undefined) endDraft(filedDraftId);
    // One stored before drafts had ids can only be told by its lake.
    else if (open?.waterBodyId === waterBodyId && open.draftId === undefined) clearDraft();
    if (left.current) {
      // Already gone, so nothing navigates — but a host that carries the result on (the report
      // sheet's `hazardIds`) still hears of it.
      onDone?.(result, { open: false });
      return;
    }
    left.current = true;
    (onDone ?? (() => onClose()))(result, { open: true });
  };

  // Leaving by any road (a route change included) takes the map out of listening mode.
  // biome-ignore lint/correctness/useExhaustiveDependencies: unmount only; `apply` reads the store.
  useEffect(() => () => apply(stopPlacing), []);

  const ready = draft !== null && draft.waterBodyId === waterBodyId;
  const map = useHazardMap({
    bodyId: waterBodyId,
    ...(subAreaId !== undefined ? { subAreaId } : {}),
    draft: ready ? drawing.shown : null,
    ...(instrument !== undefined ? { instrument } : {}),
    // A handle still held is drawn untrimmed: cutting it to a large lake's shore takes longer than a
    // pointer takes to move again.
    outline: drawing.held ? null : polygon,
    edits,
    onCapture: place,
    onExit: () => draw(stopPlacing),
    onLeave: leave,
  });

  // Back puts the drawing down first, as Done does, at every width: a map that's listening is the thing
  // on top, and the hazard under it isn't what the press was about. What's drawn stays.
  useBackToClose({
    open: ready && draft.placing,
    onClose: () => draw(stopPlacing),
    enabled: true,
  });
  // A point still held is what Esc puts back first (`DrawingEditor`).
  usePutDownOnEscape(ready && draft.placing && !discarding && !drawing.held, () =>
    draw(stopPlacing),
  );
  useUndoKeys(ready && !discarding, {
    undo: () => drawing.undoable && drawing.undo(),
    redo: () => drawing.redoable && drawing.redo(),
  });

  if (!ready) {
    return instrument === undefined ? (
      <RegionFlowSpec spec={map.spec} handlers={map.handlers} />
    ) : null;
  }

  const now = Date.now();
  // One in a report goes by the report's day, asked there.
  const asksWhen = !stacked && reportSeenAt === undefined;
  const unanswered = seenAtToSend(undefined, draft.startedAt, now);
  /** Asked again as it's sent: a form can be left open for hours with nothing drawing it again. */
  const seenAsOf = (at: number) =>
    asksWhen ? seenAtToSend(draft.seen, draft.startedAt, at) : reportSeenAt;
  const seenAt = seenAsOf(now);
  const seenRefused = asksWhen ? seenRefusal(seenAt, now) : null;

  const file = async (current: HazardDraft, shape: HazardShape, dismissed: string | null) => {
    const type = current.hazardType as HazardType;
    const seenAt = seenAsOf(Date.now());
    setSubmitting(true);
    setError(null);
    try {
      const { ids: photoIds, leftOff } = await uploadHazardPhotos(photoFiles, {
        // A hazard's photos count under their own limit (B07-2), never behind other photos.
        generateUploadUrl: () => generateUploadUrl({ purpose: 'hazard' }),
        createPhoto,
        deletePhoto,
        removeBlob,
      });
      const hazardId = await createHazard({
        waterBodyId: bodyId,
        type,
        geometryKind: shape.geometryKind,
        geometry: shape.geometry,
        ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
        ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
        ...(current.note.trim() ? { description: current.note.trim() } : {}),
        ...(photoIds.length > 0 ? { photoIds } : {}),
        ...(seenAt !== undefined ? { seenAt } : {}),
        ...(drawnInReport !== undefined ? { drawnInReport } : {}),
        ...(dismissed ? { dismissedDuplicateOf: dismissed as Id<'hazards'> } : {}),
      });
      // The type, the primitive and how many photos — never the note, never the geometry (D240).
      capture('hazard_reported', {
        hazard_type: type,
        geometry_kind: shape.geometryKind,
        photo_count: photoIds.length,
      });
      toast({ title: `On the map: ${hazardTypeLabel(type).toLowerCase()}.` });
      // Photos a limit left off: the hazard went without them, and the person hears so (D3, D268).
      if (leftOff > 0) toast({ title: photosLeftOutWords('hazard', leftOff) });
      finish(
        {
          outcome: 'filed',
          hazardId: String(hazardId),
          type,
          ...(seenAt !== undefined ? { seenAt } : {}),
          ...(asksWhen && current.seen !== undefined ? { seen: current.seen } : {}),
        },
        current.draftId,
      );
    } catch (e) {
      // The draft stays as it is.
      if (refusedInToast(e)) return;
      setError(
        messageOf(
          e,
          'Couldn’t save that hazard. Check your connection and try again.',
          HAZARD_SERVER_TROUBLE_WORDS,
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const post = () => {
    const shape = shapeOnLake(draft, polygon);
    const type = draft.hazardType;
    if (shape === null || type === null) return;
    // The nudge (D80): an open hazard of the same family already sits here. Asked once, at Post,
    // and only if this skater hasn't already said theirs is a different one.
    const candidate =
      draft.dismissedDuplicateOf === null && liveHazards
        ? findDuplicateCandidate(
            {
              type,
              geometryKind: shape.geometryKind,
              geometry: shape.geometry,
              ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
              ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
            },
            liveHazards.map((h) => ({
              id: h._id as string,
              type: h.type,
              geometryKind: h.geometryKind,
              geometry: h.geometry as HazardShape['geometry'],
              ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
              ...(h.bufferMeters !== undefined ? { bufferMeters: h.bufferMeters } : {}),
              ...(h.clippedFootprint !== undefined
                ? { clippedFootprint: h.clippedFootprint as HazardShape['geometry'] }
                : {}),
              bbox: h.bbox,
              firstReportedAt: h.firstReportedAt,
              lastConfirmedAt: h.lastConfirmedAt,
            })),
          )
        : null;
    if (candidate) {
      apply((d) => ({ ...d, nearbyHazardId: candidate.hazard.id, step: 'confirm' }));
      setNudge({
        text: duplicateNudge(candidate.hazard.type, {
          reportedAgo: dayInSentence(candidate.hazard.firstReportedAt, Date.now()),
        }),
        onBack: () => {
          setNudge(null);
          apply(dropNudge);
        },
      });
      return;
    }
    void file(draft, shape, draft.dismissedDuplicateOf);
  };

  const confirmNearby = async () => {
    const hazardId = draft.nearbyHazardId;
    const confirmingDraftId = draft.draftId;
    if (hazardId === null) return;
    const seenAt = seenAsOf(Date.now());
    if (onStillThere !== undefined) {
      onStillThere(hazardId);
      capture('existing_hazard_confirmed', { confirmation_source: 'duplicate_nudge' });
      toast({ title: 'Thanks. Your report will say it’s still there.' });
      finish({ outcome: 'confirmed', hazardId }, confirmingDraftId);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await confirmHazard({
        hazardId: hazardId as Id<'hazards'>,
        verdict: 'still_there',
        via: 'duplicate_nudge',
        ...(seenAt !== undefined ? { observedAt: seenAt } : {}),
      });
      capture('existing_hazard_confirmed', { confirmation_source: 'duplicate_nudge' });
      toast({ title: 'Thanks. That’s noted on the one already there.' });
      finish({ outcome: 'confirmed', hazardId }, confirmingDraftId);
    } catch (e) {
      setNudge(null);
      apply(dropNudge);
      if (refusedInToast(e)) return;
      setError(messageOf(e, 'Couldn’t confirm that one. File yours instead if you prefer.'));
    } finally {
      setSubmitting(false);
    }
  };

  // One tap: dismiss and file. The id goes straight to `file`, so the pin lands on this tap.
  const fileDistinct = () => {
    const dismissed = draft.nearbyHazardId;
    const shape = shapeOnLake(draft, polygon);
    setNudge(null);
    const next = {
      ...draft,
      nearbyHazardId: null,
      dismissedDuplicateOf: dismissed,
    };
    useHazardDraftStore.getState().setDraft({ ...next, step: stepOf(next) });
    if (shape !== null) void file(next, shape, dismissed);
  };

  const discard = () => {
    useHazardDraftStore.getState().clearDraft();
    leave();
  };

  const marked = drawing.shown === null ? undefined : drawnPoints(drawing.shown)[0];
  const on = marked === undefined ? null : crossedAt(marked, ON_IT_M);
  const crossed = on === null ? null : crossedName(on.type);
  const lostPhotos = restored && photoFiles.length === 0 ? draft.photoCount : 0;

  return (
    <>
      {instrument === undefined && <RegionFlowSpec spec={map.spec} handlers={map.handlers} />}
      <HazardFlowView
        draft={draft}
        offLake={offLake}
        bay={bay}
        crossed={crossed}
        crossingTooOld={isCrossingTooOld(draft, seenAt, now)}
        seenRefused={seenRefused}
        {...(!asksWhen
          ? {}
          : {
              when: (
                <WhenSeen
                  answer={draft.seen}
                  unanswered={unanswered}
                  now={now}
                  timeZone={runtimeTimeZone()}
                  dim={draft.placing}
                  {...(container !== undefined ? { container } : {})}
                  onAnswer={(seen) =>
                    apply(({ seen: _was, ...d }) => (seen === undefined ? d : { ...d, seen }))
                  }
                />
              ),
            })}
        photos={photos}
        lostPhotos={lostPhotos}
        // The nudge was asked about the draft's `nearbyHazardId`; whatever clears that (a new type,
        // no type) takes the prompt down with it, so a stale one never holds Post.
        nudge={draft.nearbyHazardId !== null ? nudge : null}
        error={error}
        submitting={submitting}
        {...(container !== undefined ? { container } : {})}
        undoable={drawing.undoable}
        redoable={drawing.redoable}
        onChooseType={(type) => {
          // The steps back are the drawing's as this type: a ridge never steps back into the shape of a
          // shoreline.
          drawing.forget();
          apply((d) => chooseType(d, type));
        }}
        onClearType={() => apply(clearType)}
        onChooseDrawKind={(kind) => draw((d) => chooseDrawKind(d, kind))}
        onStopPlacing={() => draw(stopPlacing)}
        onUndo={drawing.undo}
        onRedo={drawing.redo}
        onFlipShore={() => draw((d) => flipShore(d, polygon))}
        onResize={(direction) => draw((d) => resize(d, direction, polygon))}
        onNoteChange={(note) => apply((d) => ({ ...d, note }))}
        onAddPhotos={(files) => store.setPhotoFiles([...photoFiles, ...files])}
        onRemovePhoto={(id) => store.setPhotoFiles(photoFiles.filter((f) => photoIdOf(f) !== id))}
        onConfirmNearby={() => void confirmNearby()}
        onFileDistinct={fileDistinct}
        onPost={post}
        onCancel={() => (hasWork(draft) ? setDiscarding(true) : discard())}
      />
      <LeaveQuestion
        open={discarding}
        title="Discard this hazard?"
        leave="Discard hazard"
        keep="Keep going"
        container={container}
        onKeep={() => setDiscarding(false)}
        onLeave={discard}
      >
        <p className="m-0 text-row text-fg1">
          What you marked and added here will be gone.
          {stacked ? ' Your report stays.' : ''}
        </p>
      </LeaveQuestion>
    </>
  );
}
