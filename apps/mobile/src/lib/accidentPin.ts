/**
 * **The spot where someone went in** (D501), from the sheet to the map. It is an ordinary pin with
 * `wentThroughAt` on it: drawn with the map's hazard draw, saved on the phone and sent by the hazard
 * queue, and carried by the report as any bundled hazard is (D55).
 *
 * **One pin, however it gets there.** The spot's queue id and its idempotency key are minted once,
 * when it is drawn, and stay with the sheet through a draft. *Put it on the map now* and *Post* both
 * write that one row, so the second finds it there, and a send whose answer was lost gets the same
 * pin back from the server. `placed` says the row was written once: if it is gone since, its author
 * deleted it on *Waiting to send*, and *Post* doesn't bring it back.
 *
 * Pure. `accidentPinActions.ts` reads the phone's queue and carries this out.
 */

import {
  accidentPinType,
  createQueuedHazard,
  type HazardQueueItem,
  type HazardRef,
  type HazardShape,
  hazardCenterPoint,
  isHazardItemFlushable,
  localHazardCandidateId,
  type PostDraft,
  type PostSheet,
  type QueuedHazard,
  type ReportSheetState,
  type SheetReport,
  selectedValues,
  updateReport,
} from '@skating/core';

const DAY = 24 * 60 * 60 * 1000;

/** The spot as the sheet holds it: drawn on this phone, or already a pin on the map. */
export type AccidentSpot = DrawnSpot | { hazardId: string; waterBodyId?: string };
export interface DrawnSpot {
  /** Its row in the hazard queue, once there is one. */
  pinId: string;
  idempotencyKey: string;
  shape: HazardShape;
  /** The lake it was drawn on. Absent when the sheet had none: the flush finds it from the spot. */
  waterBodyId?: string;
  placed?: true;
}

/**
 * A pin in the queue that says someone went in there. Core's `QueuedHazard` has no field for it, so
 * it rides the row as an extra one; the flush spreads the row, so it survives every checkpoint.
 */
export type AccidentPin = QueuedHazard & { wentThroughAt?: number };

/** The sheet's state with the spot beside it. A draft stores the state whole, so the spot goes with it. */
type SheetWithSpot = ReportSheetState & { accidentSpot?: AccidentSpot };

const isDrawn = (spot: AccidentSpot | undefined): spot is DrawnSpot =>
  spot !== undefined && 'pinId' in spot;

/** The section's spot. One on another lake went with that lake. */
export function accidentSpotOf(sheet: ReportSheetState): AccidentSpot | undefined {
  const spot = (sheet as SheetWithSpot).accidentSpot;
  if (sheet.scalars.accident === undefined) return undefined;
  if (spot?.waterBodyId !== undefined && spot.waterBodyId !== sheet.waterBodyId) return undefined;
  return spot;
}

export function withAccidentSpot(
  sheet: ReportSheetState,
  spot: AccidentSpot | undefined,
): ReportSheetState {
  const { accidentSpot: _was, ...rest } = sheet as SheetWithSpot;
  return spot === undefined ? rest : ({ ...rest, accidentSpot: spot } as SheetWithSpot);
}

/** The spot as drawn, keeping the ids it already has, so moving it before it goes makes no second pin. */
export function drawAccidentSpot(
  sheet: ReportSheetState,
  shape: HazardShape,
  mint: () => string,
): ReportSheetState {
  const was = accidentSpotOf(sheet);
  return withAccidentSpot(sheet, {
    pinId: isDrawn(was) ? was.pinId : mint(),
    idempotencyKey: isDrawn(was) ? was.idempotencyKey : mint(),
    shape,
    ...(sheet.waterBodyId !== undefined ? { waterBodyId: sheet.waterBodyId } : {}),
  });
}

/**
 * Where the spot stands, which is what the section may say about it. Only `onMap` may say it is on the
 * map (D3): `waiting` is on this phone alone.
 */
export type AccidentPinState = 'none' | 'drawn' | 'waiting' | 'onMap' | 'refused';

export function accidentPinState(
  spot: AccidentSpot | undefined,
  row: HazardQueueItem | null,
): AccidentPinState {
  if (spot === undefined) return 'none';
  if (!isDrawn(spot)) return 'onMap';
  if (row?.kind !== 'hazard') return 'drawn';
  if (row.hazardId !== undefined) return 'onMap';
  return row.status === 'error' ? 'refused' : 'waiting';
}

/** When they went in, as well as the sheet knows it, and never later than now. */
export function accidentMoment(sheet: ReportSheetState, now: number): number {
  const [end] = selectedValues(sheet, 'endTime');
  return Math.min(sheet.scalars.accident?.at ?? end?.ms ?? now, now);
}

/** What the answers so far say the pin is. */
function pinFacts(sheet: ReportSheetState, now: number) {
  const at = accidentMoment(sheet, now);
  return { type: accidentPinType(sheet.scalars.accident), capturedAt: at, wentThroughAt: at };
}

/** The spot's row for the hazard queue. */
export function accidentPinFor(sheet: ReportSheetState, spot: DrawnSpot, now: number): AccidentPin {
  const { type, capturedAt, wentThroughAt } = pinFacts(sheet, now);
  const coord = hazardCenterPoint(spot.shape.geometry);
  return {
    ...createQueuedHazard({
      id: spot.pinId,
      idempotencyKey: spot.idempotencyKey,
      now,
      type,
      shape: spot.shape,
      ...(spot.waterBodyId !== undefined ? { waterBodyId: spot.waterBodyId } : {}),
      ...(coord !== null ? { coord } : {}),
      capturedAt,
    }),
    wentThroughAt,
  };
}

/**
 * The rows *Post* has to write: a spot never placed, and one still waiting whose answers have changed
 * since (when it was, and *warm or rotten ice*). A row going out right now or already sent is left alone.
 * One sent with no answer counts as waiting: if it did land, the server keeps the first and drops this.
 */
export function accidentPinsToSave(
  post: PostSheet,
  rowOf: (pinId: string) => HazardQueueItem | null,
  isSending: (pinId: string) => boolean,
  now: number,
): AccidentPin[] {
  return post.reports.flatMap((r) => {
    const spot = accidentSpotOf(r.sheet);
    if (!isDrawn(spot)) return [];
    const row = rowOf(spot.pinId);
    if (row === null) return spot.placed ? [] : [accidentPinFor(r.sheet, spot, now)];
    if (row.kind !== 'hazard' || row.hazardId !== undefined) return [];
    if (!isHazardItemFlushable(row) || isSending(row.id)) return [];
    return [{ ...row, ...pinFacts(r.sheet, now), updatedAt: now }];
  });
}

/** The sheet with one Report's spot (or, with none named, every spot) marked as written. */
export function markSpotsPlaced(post: PostSheet, reportId?: string): PostSheet {
  return post.reports.reduce((next, r) => {
    const spot = accidentSpotOf(r.sheet);
    if (!isDrawn(spot) || spot.placed || (reportId !== undefined && r.id !== reportId)) return next;
    return updateReport(
      next,
      r.id,
      (was) => ({ ...was, sheet: withAccidentSpot(was.sheet, { ...spot, placed: true }) }),
      { quiet: true },
    );
  }, post);
}

/**
 * The draft with each spot's pin bundled into its Report, beside whatever else is (D55). The ref is
 * the queue's local id, which the flush resolves, sending the pin first if it hasn't gone; so the
 * report never makes one of its own.
 */
export function withAccidentPins(
  draft: PostDraft,
  post: PostSheet,
  rowOf: (pinId: string) => HazardQueueItem | null,
): PostDraft {
  let changed = false;
  const reports = draft.reports.map((r) => {
    const from = post.reports.find((p) => p.id === r.id);
    const ref = from && accidentRef(accidentSpotOf(from.sheet), rowOf);
    if (!ref || (r.hazardRefs ?? []).some((had) => sameRef(had, ref))) return r;
    changed = true;
    return { ...r, hazardRefs: [...(r.hazardRefs ?? []), ref] };
  });
  return changed ? { ...draft, reports } : draft;
}

function accidentRef(
  spot: AccidentSpot | undefined,
  rowOf: (pinId: string) => HazardQueueItem | null,
): HazardRef | null {
  if (spot === undefined) return null;
  if (!isDrawn(spot)) return { hazardId: spot.hazardId };
  const row = rowOf(spot.pinId);
  if (row?.kind !== 'hazard') return null;
  return {
    localId: spot.pinId,
    ...(row.hazardId !== undefined ? { hazardId: row.hazardId } : {}),
  };
}

const sameRef = (a: HazardRef, b: HazardRef) =>
  (a.localId !== undefined && a.localId === b.localId) ||
  (a.hazardId !== undefined && a.hazardId === b.hazardId);

/**
 * A reopened draft without its spots among the saved bundle choices: the section owns those, and the
 * *Hazards* prompt reads any saved choice as the author having unchecked everything else.
 */
export function withoutAccidentRefs(post: PostSheet): PostSheet {
  return {
    ...post,
    reports: post.reports.map((r) => {
      const { savedHazardRefs, ...rest } = r;
      if (savedHazardRefs === undefined) return r;
      const kept = savedHazardRefs.filter((ref) => !isSpotRef(r, ref));
      return kept.length > 0 ? { ...rest, savedHazardRefs: kept } : rest;
    }),
  };
}

function isSpotRef(r: SheetReport, ref: HazardRef): boolean {
  const spot = accidentSpotOf(r.sheet);
  if (spot === undefined) return false;
  return isDrawn(spot) ? ref.localId === spot.pinId : ref.hazardId === spot.hazardId;
}

/** The section's pin as the *Hazards* prompt would name it, so it isn't offered there too. */
export function accidentCandidateIds(
  spot: AccidentSpot | undefined,
  row: HazardQueueItem | null,
): string[] {
  if (spot === undefined) return [];
  if (!isDrawn(spot)) return [spot.hazardId];
  return [
    localHazardCandidateId(spot.pinId),
    ...(row?.kind === 'hazard' && row.hazardId !== undefined ? [row.hazardId] : []),
  ];
}

/** The queue ids of the spots on these Reports. Their rows are kept while the sheet is open. */
export function spotPinIds(post: PostSheet | null): string[] {
  return (post?.reports ?? []).flatMap((r) => {
    const spot = accidentSpotOf(r.sheet);
    return isDrawn(spot) ? [spot.pinId] : [];
  });
}

/** One of the author's own pins as the server lists it (`hazards.listBundleCandidates`). */
export interface OwnPin {
  _id: string;
  firstReportedAt: number;
  wentThroughAt?: number;
}

/**
 * **A spot already placed, found again.** *Put it on the map now*, then the phone dies: the pin is
 * there or in the queue, and the sheet that knew about it is gone. A new section on that lake takes the
 * latest of the author's own such pins that no report holds, so nobody is asked twice for one spot and
 * the map doesn't get two.
 */
export function placedSpotFor(args: {
  waterBodyId: string;
  items: readonly HazardQueueItem[];
  own: readonly OwnPin[];
  /** The day it is about: when they came off, or now. */
  around: number;
  /** Pins another Report or draft already holds, by queue id or server id. */
  taken: ReadonlySet<string>;
}): AccidentSpot | undefined {
  const recent = (at: number | undefined): at is number =>
    at !== undefined && Math.abs(args.around - at) <= DAY;
  const found: { at: number; spot: AccidentSpot }[] = [];
  for (const item of args.items as readonly (AccidentPin | HazardQueueItem)[]) {
    if (item.kind !== 'hazard' || item.waterBodyId !== args.waterBodyId) continue;
    // One that has gone is the server's to list, and only while no report holds it.
    if (item.status === 'error' || item.hazardId !== undefined || args.taken.has(item.id)) continue;
    const at = (item as AccidentPin).wentThroughAt;
    if (!recent(at)) continue;
    const { id: pinId, idempotencyKey, shape, waterBodyId } = item;
    found.push({ at, spot: { pinId, idempotencyKey, shape, waterBodyId, placed: true } });
  }
  for (const pin of args.own) {
    if (!recent(pin.wentThroughAt) || args.taken.has(pin._id)) continue;
    found.push({
      at: pin.wentThroughAt,
      spot: { hazardId: pin._id, waterBodyId: args.waterBodyId },
    });
  }
  return found.sort((a, b) => b.at - a.at)[0]?.spot;
}

/** The pins other Reports and drafts hold, for `placedSpotFor`. */
export function pinsHeldElsewhere(
  drafts: readonly PostDraft[],
  open: PostSheet | null,
  reportId: string,
): Set<string> {
  const held = new Set<string>();
  const hold = (id: string | undefined) => id !== undefined && held.add(id);
  for (const draft of drafts) {
    for (const r of draft.reports) {
      if (r.id === reportId) continue;
      for (const ref of r.hazardRefs ?? []) {
        hold(ref.localId);
        hold(ref.hazardId);
      }
    }
  }
  for (const r of open?.reports ?? []) {
    const spot = r.id === reportId ? undefined : accidentSpotOf(r.sheet);
    if (spot !== undefined) hold(isDrawn(spot) ? spot.pinId : spot.hazardId);
  }
  return held;
}
