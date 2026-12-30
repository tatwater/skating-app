import { HAZARD_OFF_WATER_WORDS, haversineMeters, type LatLng } from '@skating/core';
import { useRef, useState } from 'react';

import type { HazardDraft } from '@/stores/hazardDraftStore';

import { forgetRefusedSpot, sayRefusedSpot } from '../refusedSpot';
import type { DrawingEdits } from './DrawingEditor';
import {
  canRedo,
  canUndo,
  closeArea,
  drewSomething,
  type Handle,
  moveHandle,
  NO_HISTORY,
  previewHandle,
  redo,
  remember,
  removePoint,
  resizeSpot,
  undo,
} from './drawingEdit';
import {
  applyMapClick,
  type BodyPolygon,
  FULL_WORDS,
  isFull,
  resize,
  settle,
} from './hazardFlowModel';

/** What a person is told of an end of a stretch of shore dropped out on the lake. */
export const SHORE_TOO_FAR_WORDS = 'That’s too far from the shore. Drop it closer in.';

/**
 * "Is it the same one?" was asked of the drawing as it was. Drawn differently it's a question for the
 * next Post, or this one would send the new drawing as the answer about the old.
 */
const askAgain = (draft: HazardDraft): HazardDraft =>
  draft.nearbyHazardId === null ? draft : settle({ ...draft, nearbyHazardId: null });

/**
 * A hazard's drawing, as it's being changed: each change one step to take back, what a handle still
 * held is making of it, and the words for what isn't taken. The drawing itself is whoever's `apply`
 * writes to (the draft store, for the flow), so nothing here outlives the flow but what was drawn.
 */
export function useDrawing({
  draft,
  apply,
  polygon,
  locked = false,
}: {
  draft: HazardDraft | null;
  /** Changes the draft there is now, whatever this render's was. */
  apply: (change: (current: HazardDraft) => HazardDraft) => void;
  polygon: BodyPolygon | null;
  /** It's on its way to the server as it stands: nothing changes it until there's an answer. */
  locked?: boolean;
}) {
  const [history, setHistory] = useState(NO_HISTORY);
  // The drawing with a handle still held: shown, and nobody's draft until it's let go.
  const [held, setHeld] = useState<HazardDraft | null>(null);

  /** A change to the drawing, which is a step to take back. */
  const draw = (change: (current: HazardDraft) => HazardDraft, how: { more?: boolean } = {}) =>
    apply((current) => {
      const next = change(current);
      if (!drewSomething(current, next)) return next;
      // Done still puts it down.
      if (locked) return { ...current, placing: current.placing && next.placing };
      // A held arrow key is one step, however many times it repeats.
      if (!how.more) setHistory((h) => remember(h, current));
      return askAgain(next);
    });
  const step = (way: typeof undo) =>
    apply((current) => {
      const stepped = way(history, current);
      setHistory(stepped.history);
      return askAgain(stepped.draft);
    });

  const place = (coord: LatLng) => {
    let refused: string | null = null;
    draw((d) => {
      const next = applyMapClick(d, coord, polygon);
      if (next === d && d.placing) refused = isFull(d) ? FULL_WORDS : HAZARD_OFF_WATER_WORDS;
      return next;
    });
    // What isn't taken says why, and the map goes on listening.
    if (refused === null) forgetRefusedSpot();
    else sayRefusedSpot(refused);
  };

  const answers = useRef<DrawingEdits | null>(null);
  answers.current = {
    hold: (handle, to, from) => {
      if (draft !== null && !locked) setHeld(preview(draft, handle, to, from));
    },
    drop: () => setHeld(null),
    move: (handle, to, from, how) => {
      setHeld(null);
      let refused: string | null = null;
      draw((d) => {
        const next =
          handle.role === 'size'
            ? resizeSpot(d, haversineMeters(from, to))
            : moveHandle(d, handle, to, polygon, from);
        if (next === null)
          refused = d.drawKind === 'shore' ? SHORE_TOO_FAR_WORDS : HAZARD_OFF_WATER_WORDS;
        return next ?? d;
      }, how);
      if (refused === null) forgetRefusedSpot();
      else sayRefusedSpot(refused);
    },
    resize: (direction, how) => draw((d) => resize(d, direction, polygon), how),
    remove: (index) => draw((d) => removePoint(d, index)),
    close: () => draw(closeArea),
    tap: place,
  };
  // One object for the map to hold on to, whose answers are always the latest.
  const [edits] = useState<DrawingEdits>(() => {
    const now = () => answers.current as DrawingEdits;
    return {
      hold: (...args) => now().hold(...args),
      drop: () => now().drop(),
      move: (...args) => now().move(...args),
      resize: (...args) => now().resize(...args),
      remove: (...args) => now().remove(...args),
      close: () => now().close(),
      tap: (...args) => now().tap(...args),
    };
  });

  // With no type picked there's a drawing kept, and none on the map to step through.
  const typed = draft !== null && draft.hazardType !== null;
  return {
    /** The drawing as it stands on the map: with what's held where it's held. */
    shown: held ?? draft,
    held: held !== null,
    edits,
    draw,
    place,
    undoable: typed && !locked && canUndo(history, draft),
    redoable: typed && !locked && canRedo(history),
    undo: () => step(undo),
    redo: () => step(redo),
    /** Nothing before now to step back to. */
    forget: () => setHistory(NO_HISTORY),
  };
}

function preview(draft: HazardDraft, handle: Handle, to: LatLng, from: LatLng): HazardDraft {
  return handle.role === 'size'
    ? resizeSpot(draft, haversineMeters(from, to))
    : previewHandle(draft, handle, to, from);
}
