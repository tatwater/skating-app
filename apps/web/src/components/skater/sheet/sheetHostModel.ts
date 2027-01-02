/**
 * The report sheet's host, as pure rules (B03 §5, D242): which door a `?post=` link opens, what the
 * URL becomes when the sheet closes, which `report_sheet_opened` entry an open counts as, when
 * leaving asks first, and the abandonment marker a closed tab leaves for the next open.
 *
 * Nothing here touches React, the router or storage directly, so every rule is a unit test.
 */

import type { PostDraft, PostSheet, SheetReport } from '@skating/core';
import { postCreateSent, postHasPinsOut, SKATE_DOOR_PARAM } from '@skating/core';
import { spotOf } from '@/lib/accidentSpot';
import type { ReportSheetEntry } from '@/lib/analytics';
import type { WebDoorParams } from '@/lib/sheetDoors';
import { POST_NEW, type SkaterRootSearch } from '@/lib/skaterSearch';

/**
 * What the root params ask for: nothing, a new report (perhaps on a lake), an edit, or a new report
 * from one of the owner's skates from their watch (`?postSkate=`, alone, from any skater page).
 */
export type SheetDoor =
  | { kind: 'none' }
  | { kind: 'new'; waterBodyId?: string }
  | { kind: 'edit'; reportId: string }
  | { kind: 'skate'; activityId: string };

export function sheetDoorOf(search: SkaterRootSearch): SheetDoor {
  // A `?post=` beside it wins: the sheet already open says what it is about.
  if (search.post === undefined) {
    const skate = search[SKATE_DOOR_PARAM];
    return skate !== undefined ? { kind: 'skate', activityId: skate } : { kind: 'none' };
  }
  if (search.post === POST_NEW) {
    return {
      kind: 'new',
      ...(search.postBody !== undefined ? { waterBodyId: search.postBody } : {}),
    };
  }
  return { kind: 'edit', reportId: search.post };
}

/** The door's identity, so an open answers it once (and a second door is a second open). */
export function doorKey(door: SheetDoor): string {
  if (door.kind === 'none') return '';
  if (door.kind === 'edit') return `edit:${door.reportId}`;
  if (door.kind === 'skate') return `skate:${door.activityId}`;
  return `new:${door.waterBodyId ?? ''}`;
}

/** `sheetDoors`' params for the door — the console's old `?body=` / `?edit=` shape, and a skate. */
export function webDoorParams(door: SheetDoor): WebDoorParams {
  if (door.kind === 'edit') return { edit: door.reportId };
  if (door.kind === 'skate') return { skate: door.activityId };
  if (door.kind === 'none') return {};
  return door.waterBodyId !== undefined ? { body: door.waterBodyId } : {};
}

/**
 * Is this door a lake that a draft already begun says nothing about? Then it's asked about before it's
 * opened (`DraftQuestion`): opened without a word, one lake's conditions went on another. Not a Post
 * that's gone out or is going: that one opens to be finished with, and takes no lake (`sent`).
 */
export function draftIsElsewhere(door: SheetDoor, sheet: PostSheet, sent: boolean): boolean {
  if (door.kind !== 'new' || door.waterBodyId === undefined) return false;
  if (sheet.mode.kind === 'edit' || !sheet.dirty || sent) return false;
  return !sheet.reports.some((r) => r.sheet.waterBodyId === door.waterBodyId);
}

/** The old console's `/post?body=&edit=` as the root params it redirects to (D242). */
export function postRedirectSearch(old: { body?: string; edit?: string }): SkaterRootSearch {
  if (old.edit !== undefined) return { post: old.edit };
  return old.body !== undefined ? { post: POST_NEW, postBody: old.body } : { post: POST_NEW };
}

/** The search for a new report that has stopped being about the lake it was opened on. */
export function lakelessSearch<T extends Record<string, unknown>>(search: T): Omit<T, 'postBody'> {
  const { postBody: _body, ...rest } = search;
  return rest;
}

/** The URL's search with the sheet's params removed — closing the sheet, whatever the page. */
export function closedSearch<T extends Record<string, unknown>>(
  search: T,
): Omit<T, 'post' | 'postBody' | typeof SKATE_DOOR_PARAM> {
  const { post: _post, postBody: _body, [SKATE_DOOR_PARAM]: _skate, ...rest } = search;
  return rest;
}

/**
 * The navigation-state flag a door sets when it has already recorded `report_sheet_opened` itself
 * (the top bar, a lake's "Add a report"): the host then records nothing for that open. Spread
 * `reportSheetLinkState()` into a link's or a push's `state`.
 */
export const SHEET_ENTRY_RECORDED = 'reportSheetEntryRecorded';

export function reportSheetLinkState(): Record<typeof SHEET_ENTRY_RECORDED, true> {
  return { [SHEET_ENTRY_RECORDED]: true };
}

export function entryRecorded(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as Record<string, unknown>)[SHEET_ENTRY_RECORDED] === true
  );
}

/**
 * The navigation-state flag of a sheet opened **over the page one step behind it**: the same page, as it was
 * (*Edit report*). Closing or saving is that step back, so a report open over Latest is still open over it,
 * and both are where they were read to. An entry of its own in that page's place would have neither.
 */
const SHEET_OVER_PAGE = 'reportSheetOverPage';

/** What such a door passes: the page's own state besides, since the page under the sheet still reads it. */
export function overPageState<T>(page: T): T {
  return { ...page, [SHEET_OVER_PAGE]: true };
}

export function isOverPage(state: unknown): boolean {
  return (state as Record<string, unknown> | null | undefined)?.[SHEET_OVER_PAGE] === true;
}

/**
 * Which `report_sheet_opened` entry the host records for an open, or `null` for none.
 *
 * - A door that recorded itself (navigation state) records nothing more — no double count.
 * - In-app, a new sheet is always a door's (the top bar and the lake page each record their own and
 *   say so in the state), so the host records only an edit.
 * - Landed (a page load, a reload, the `/post` redirect): an edit is `edit`, a lake-seeded sheet is
 *   `water_body` (the old `/post?body=` links all came from a lake), and a bare one `deep_link`.
 */
export function sheetOpenEntry(input: {
  door: SheetDoor;
  landed: boolean;
  recorded: boolean;
}): ReportSheetEntry | null {
  const { door, landed, recorded } = input;
  if (door.kind === 'none' || recorded) return null;
  if (door.kind === 'edit') return 'edit';
  // A skate door is always a link from outside the sheet: the email, the bell, a bookmark.
  if (door.kind === 'skate') return 'recorded_skate';
  if (!landed) return null;
  return door.waterBodyId !== undefined ? 'water_body' : 'deep_link';
}

/**
 * Has this Report put anything on the map already? A hazard drawn in it goes up as it's drawn, as does a
 * spot put up by itself (D503), and a failed send can leave its open water or thin ice there (B07). They
 * stay on their lake, whatever becomes of the Report.
 */
export function reportPinsOut(report: SheetReport, attempt: PostDraft | null): boolean {
  const sent = attempt?.reports.find((r) => r.id === report.id);
  return (
    report.sheet.scalars.hazardIds.length > 0 ||
    spotOf(report)?.hazardId !== undefined ||
    (sent !== undefined && postHasPinsOut({ reports: [sent] }))
  );
}

/** Something of this post is on the map already, and stays there if the draft goes (B07). */
export function sheetPinsOut(sheet: PostSheet, attempt: PostDraft | null): boolean {
  return (
    (attempt !== null && postHasPinsOut(attempt)) ||
    (sheet.mode.kind !== 'edit' && sheet.reports.some((r) => reportPinsOut(r, attempt)))
  );
}

/**
 * Has the author put anything in it, a GPX file still on its way included (`fileComing`)? What Cancel
 * and closing both ask about.
 */
export function sheetHasWork(
  sheet: PostSheet,
  attempt: PostDraft | null,
  fileComing: boolean,
): boolean {
  return sheet.dirty || fileComing || postCreateSent(attempt) || sheetPinsOut(sheet, attempt);
}

/** What closing asks: nothing, whether to lose the work (`LeaveDialog`), or to keep it (`KeepDraftDialog`). */
export type LeaveAsk = 'nothing' | 'lose' | 'keep';

/**
 * What ×, Esc, Back, Forward and a link away ask of the sheet they'd close (5.31).
 *
 * - **`keep`**: a new report with anything in it, a file still being read for it included. The
 *   browser has it, and only its author knows whether they want it back.
 * - **`lose`**: there's nothing to keep it in. A touched edit (never stored: the published Report is
 *   the durable copy), or a touched new report the browser refused to store.
 * - **`nothing`**: untouched, or a Post on its way out, which is no draft to decide about.
 */
export function leaveAsks(input: {
  sheet: PostSheet | null;
  attempt: PostDraft | null;
  persistedAt: number | null;
  /** A GPX file is on its way to it. */
  fileComing: boolean;
  /** It's being sent right now. */
  sending: boolean;
}): LeaveAsk {
  const { sheet, attempt, persistedAt, fileComing, sending } = input;
  if (sheet === null) return 'nothing';
  if (sheet.mode.kind === 'edit') return sheet.dirty ? 'lose' : 'nothing';
  if (sending) return 'nothing';
  if (persistedAt === null) return sheet.dirty || fileComing ? 'lose' : 'nothing';
  return sheetHasWork(sheet, attempt, fileComing) ? 'keep' : 'nothing';
}

// ── Abandonment (`report_sheet_abandoned`, D240) ────────────────────────────────────────────────

/** What a page hidden over an unsent, touched draft leaves behind for the next open to settle. */
export interface AbandonMarker {
  draftId: string;
  sectionsAnswered: number;
}

export const ABANDON_KEY = 'skating.reportSheet.abandon.v1';

/** The marker as stored, or `null` when there is none (or it is not one). */
export function parseAbandonMarker(raw: string | null): AbandonMarker | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<AbandonMarker> | null;
    if (typeof value?.draftId !== 'string' || typeof value.sectionsAnswered !== 'number') {
      return null;
    }
    return { draftId: value.draftId, sectionsAnswered: value.sectionsAnswered };
  } catch {
    return null;
  }
}

/**
 * Settle a marker against what the next open found: the draft came back (a reload, a return) — it
 * was never abandoned; anything else — it was, and the count it left is the event's.
 */
export function settleAbandonMarker(
  marker: AbandonMarker | null,
  reopenedDraftId: string | null,
): { sectionsAnswered: number } | null {
  if (marker === null || marker.draftId === reopenedDraftId) return null;
  return { sectionsAnswered: marker.sectionsAnswered };
}
