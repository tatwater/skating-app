import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  CROSSING_REACH_M,
  type CrossableHazard,
  crossedName,
  type LatLng,
  onCrossable,
} from '@skating/core';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import type { Geometry } from 'geojson';
import { useEffect, useMemo, useRef } from 'react';

import { useBackToClose } from '@/lib/useBackToClose';
import { useChromeStore } from '@/stores/chromeStore';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import type { DrawingEdits } from './DrawingEditor';
import { type BodyPolygon, bayOf, drawnPoints, isOffLake, stopPlacing } from './hazardFlowModel';
import { useDrawing } from './useDrawing';
import { type HazardInstrument, useHazardMap } from './useHazardMap';

/** The body's polygon, narrowed to the two shapes a lake is stored as. */
function polygonOf(geometry: unknown): BodyPolygon | null {
  const type = (geometry as { type?: string } | null)?.type;
  return type === 'Polygon' || type === 'MultiPolygon' ? (geometry as BodyPolygon) : null;
}

/** A crossing this near a ridge's line is on it: the rounding of one put there, and no more. */
const ON_IT_M = 2;

/**
 * The ridges and cracks that are up on this lake, as what a crossing can be on: each one's own drawing, and
 * those folded into it, which the map draws as one with it.
 */
function crossables(
  rows: FunctionReturnType<typeof api.hazards.listForBody> | undefined,
): CrossableHazard[] {
  return (rows ?? [])
    .filter((h) => h.status === 'active')
    .flatMap((h) =>
      [h, ...(h.foldedDrawings ?? [])].map((drawing) => ({
        id: h._id,
        type: h.type,
        shape: {
          geometryKind: drawing.geometryKind,
          geometry: drawing.geometry as Geometry,
          ...(drawing.radiusMeters !== undefined ? { radiusMeters: drawing.radiusMeters } : {}),
          ...(drawing.bufferMeters !== undefined ? { bufferMeters: drawing.bufferMeters } : {}),
        },
      })),
    );
}

/**
 * A crossing is on the ridge or crack it crosses: put down beside one, or dragged there and let go, it goes
 * on it. The drawing's own ways to be changed, with that done to them; a nudge from the keyboard is as it's
 * asked for, or one could never be moved off.
 */
export function useOnRidge(
  draft: HazardDraft | null,
  drawing: Pick<ReturnType<typeof useDrawing>, 'place' | 'edits'>,
  hazards: () => readonly CrossableHazard[],
) {
  const crossing = draft?.drawKind === 'spot' && draft.hazardType === 'ridge_crossing';
  const crossedAt = (at: LatLng, reachMeters: number) =>
    crossing ? onCrossable(at, hazards(), reachMeters) : null;
  const place = (coord: LatLng, reachMeters = 0) =>
    drawing.place(crossedAt(coord, reachMeters)?.at ?? coord);
  const latest = useRef({ place, crossedAt });
  latest.current = { place, crossedAt };
  const own = drawing.edits;
  const edits = useMemo<DrawingEdits>(
    () => ({
      ...own,
      // A tap on a handle is a tap on the map under it.
      tap: (...args) => latest.current.place(...args),
      move: (handle, to, from, how) => {
        const reach = handle.role === 'point' ? how?.reachMeters : undefined;
        const on = reach === undefined ? null : latest.current.crossedAt(to, reach);
        own.move(handle, on?.at ?? to, from, how);
      },
    }),
    [own],
  );
  return { place, edits, crossedAt };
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
 * **Where a hazard is, being drawn on its lake**: the drawing and its steps back, the map it's drawn on,
 * the keys that put it down or take a step, the bay it's in, and the ridge a crossing goes on. The same
 * for a hazard being posted (`HazardFlow`) and for one being changed after (`ReshapeFlow`), so there's
 * one way to draw one. Whose draft it is, and what's done with it, is theirs.
 */
export function usePlacing({
  waterBodyId,
  subAreaId,
  draft,
  apply,
  locked,
  asking,
  instrument,
  onLeave,
}: {
  waterBodyId: string;
  subAreaId?: string;
  /** The drawing, or `null` until there's one for this lake. */
  draft: HazardDraft | null;
  apply: (change: (current: HazardDraft) => HazardDraft) => void;
  /** It's on its way to the server. */
  locked: boolean;
  /** A question is open over it, whose keys they are. */
  asking: boolean;
  instrument?: HazardInstrument;
  onLeave: () => void;
}) {
  const bodyId = waterBodyId as Id<'waterBodies'>;
  const body = useQuery(api.waterBodies.get, { waterBodyId: bodyId });
  const polygon = body?.available ? polygonOf(body.body.polygon) : null;
  const liveHazards = useQuery(api.hazards.listForBody, { waterBodyId: bodyId });
  const subAreas = useQuery(api.subAreas.listForBody, { waterBodyId: bodyId });

  const drawing = useDrawing({ draft, apply, polygon, locked });
  const { draw } = drawing;
  // Neither is worked out again for every step of a drag: a big lake's outline is thousands of points.
  const offLake = useMemo(() => draft !== null && isOffLake(draft, polygon), [draft, polygon]);
  const named = useMemo(() => namedBays(subAreas), [subAreas]);
  const bay = useMemo(
    () => (draft === null ? null : bayOf(draft, named, polygon)),
    [draft, named, polygon],
  );
  const { place, edits, crossedAt } = useOnRidge(draft, drawing, () => crossables(liveHazards));

  const map = useHazardMap({
    bodyId: waterBodyId,
    ...(subAreaId !== undefined ? { subAreaId } : {}),
    draft: draft === null ? null : drawing.shown,
    ...(instrument !== undefined ? { instrument } : {}),
    // A handle still held is drawn untrimmed: cutting it to a large lake's shore takes longer than a
    // pointer takes to move again.
    outline: drawing.held ? null : polygon,
    edits,
    onCapture: place,
    onExit: () => draw(stopPlacing),
    onLeave,
  });

  const placing = draft?.placing === true;
  // Back puts the drawing down first, as Done does, at every width: a map that's listening is the thing
  // on top, and the hazard under it isn't what the press was about. What's drawn stays.
  useBackToClose({ open: placing, onClose: () => draw(stopPlacing), enabled: true });
  // A point still held is what Esc puts back first (`DrawingEditor`).
  usePutDownOnEscape(placing && !asking && !drawing.held, () => draw(stopPlacing));
  useUndoKeys(draft !== null && !asking, {
    undo: () => drawing.undoable && drawing.undo(),
    redo: () => drawing.redoable && drawing.redo(),
  });

  const marked = drawing.shown === null ? undefined : drawnPoints(drawing.shown)[0];
  const on = marked === undefined ? null : crossedAt(marked, ON_IT_M);
  // Dragged a little off its line, it's still that ridge's, and still leaves the map with it.
  const near = marked === undefined ? null : crossedAt(marked, CROSSING_REACH_M);
  return {
    polygon,
    liveHazards,
    drawing,
    offLake,
    bay,
    /** What a crossing stands on, as it's called in a sentence. */
    crossed: on === null ? null : crossedName(on.type),
    /** The one it's a crossing of: on it, or as near as a ridge drawn by eye is out by. */
    crossesHazardId: near?.id ?? null,
    map,
  };
}
