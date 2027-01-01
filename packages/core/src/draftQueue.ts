/**
 * Offline draft-queue logic (Phase 02a §6.2/D30; reshaped around Posts in A10 §9.1) — the pure,
 * testable heart of the mobile offline queue.
 *
 * The mobile app persists a **list** of captured-but-unsent **Post drafts** (a day of offline
 * lake-hopping) in `expo-sqlite`, with photo files in `expo-file-system`, and flushes them on
 * reconnect. A Post draft is the unit — the author's title and prose plus one or more Report drafts,
 * each with its own body, form, photos, track and hazards — and it flushes as **one `posts.create`**
 * (D186), so a two-lake day can never land as one lake. All the *I/O* is native + impure (sqlite,
 * file reads, `fetch` uploads, Convex mutations); everything *decision-shaped* lives here so it's
 * unit-testable in isolation and shares one contract with the hazard and track queues:
 *   - the draft record shape + status machine (`pending → uploading → creating → done | error`),
 *   - **idempotent, checkpointed** flush orchestration (`flushPost`) — each photo's `storageId` /
 *     `photoId` is persisted the instant it lands, so a lost-ack retry *resumes* (reusing uploaded
 *     objects, sending the same `photoIds`) instead of re-uploading and orphaning blobs; the Post
 *     itself dedupes on its `idempotencyKey` server-side, each Report on its own,
 *   - transient-vs-permanent failure classification, so a dropped connection auto-retries while a
 *     server rejection (validation, a removed lake, a coord that matches no lake) parks the draft in
 *     `error` for the user instead of looping forever.
 *
 * All external effects are injected (`PostFlushEffects`), so tests drive the whole orchestration
 * with fakes. Ids are opaque strings here (framework-free); the mobile layer casts to Convex `Id`s.
 *
 * **D55 rides the draft** (§9.1): each Report draft carries `hazardRefs` — the author's own hazards
 * to bundle, by server id when they were picked online, by the *queue's* local id when they were
 * captured on the ice with no signal. The flush resolves a local ref through the hazard queue
 * (`resolveHazardId`), which keeps a flushed hazard's row, with its server id, until no draft points
 * at it. A ref that cannot be resolved is dropped, never blocks the Post: a hazard already posted on
 * its own is still on the map; the report simply doesn't claim it.
 */

import {
  type AccessAlertTarget,
  type AccessConditionReason,
  accessConditionTarget,
  isAccessConditionChoice,
} from './accessAlert';
import type { LatLng } from './geometry';
import type { StartedWith } from './nextReport';
import { postPhotosRefusal } from './post';
import { type LimitRefusal, limitRefusalIn, photosLeftOutWords } from './rateLimits';
import {
  normalizeSightings,
  type ReportInput,
  reportErrorWords,
  reportPhotosRefusal,
  validateReportInput,
} from './report';
import { buildReportInput, formCreateRefusal, type ReportFormState } from './reportForm';
import {
  type ReportSheetState,
  reviveSheetState,
  selectedValues,
  toReportInput,
} from './reportSheet';
import {
  type SentPin,
  sightingKey,
  sightingPinKey,
  sightingPinKeys,
  sightingsMakePins,
} from './sightingHazards';
import {
  type PlacementKnown,
  type RowPlacement,
  rowPlacementOf,
  rowStillSays,
  sendablePlacement,
  sendNeedsPlacementKnown,
  withoutRow,
} from './trackPlacement';

/**
 * A captured photo inside a draft. `fullUri`/`thumbUri` are **persistent** file-system paths (the
 * already-optimized + EXIF-stripped output copied out of the picker cache at capture, so it survives
 * OS eviction over the days a draft may sit). The `*StorageId` / `photoId` fields are **flush
 * checkpoints** — written back as each upload / row-create lands so a retry never repeats them.
 */
export interface DraftPhoto {
  id: string;
  fullUri: string;
  thumbUri: string;
  /** EXIF GPS if the original carried it — only ever *sent* on the `placeOnMap` opt-in (D42). */
  coord?: LatLng;
  placeOnMap: boolean;
  /**
   * Its `coord` was looked up, and no lake we list is there: a car park, or water we don't have. So it
   * isn't another lake's photo, and the time may say whose it is as for one with no place. Never sent.
   */
  coordUnlisted?: true;
  /** Its `coord` was looked up, and this is the lake there: only a Report on it claims the photo. Never sent. */
  coordLakeId?: string;
  /** EXIF capture time, epoch ms, when the original carried it — what assigns a photo to a Report (A10-7). Never sent. */
  takenAtMs?: number;
  /**
   * `takenAtMs` is an instant — an EXIF time with its offset, or, for a file with no time of its
   * own, Google's or the phone library's capture time — not a wall clock read in this device's zone
   * (D478). It places the photo along a track as it is.
   */
  takenAtExact?: true;
  /**
   * The capture time as the camera's wall clock (`2026-01-10T14:05:00`), when the file gave one with
   * no zone (D478, founder 2026-12-19): read in the Report's lake's zone to place the photo along a
   * track, once that zone is known (`placementInstant`). `takenAtMs` stays this device's reading of
   * the same clock, for which Report and which day. Never sent.
   */
  takenAtWall?: string;
  /**
   * The file's own exact capture instant, when a different time assigns the photo (D478): a Google
   * Photos pick whose file carries an EXIF time with its offset goes to its Report and day by
   * Google's time (`takenAtMs`, as before A10-10) and is placed along the track by this one. Read
   * first by `placementInstant`. Never sent.
   */
  takenAtInstantMs?: number;
  /**
   * The file gave a capture time that was refused (D478, `fileTimeFields`): no time places the photo
   * along a track, neither the file's nor Google's or the library's in its place. Never sent.
   */
  takenAtRefused?: true;
  /**
   * How the photo got where it is, when it wasn't by its own location (D478). `track`: the app,
   * along the Report's track — its `coord` is the track's, not the file's. `hand`: the author's click
   * on the lake. `off`: the author took it off the map. Nothing automatic places a `hand` or an `off`
   * photo again; a `hand` one still holds only on the water of the lake it is on. Absent: the app by
   * the photo's own location, or nothing yet.
   */
  placement?: 'track' | 'hand' | 'off';
  /**
   * The app, not the author, left this photo off the map (D478): its rule found no place for it on
   * the lake it landed on, a lake change took its pin away, or the hidden put-in's rule took back a
   * track placement. Only a photo carrying it is placed again by anything automatic (a track or an
   * outline arriving, the lake picked again). Absent on an unplaced photo, the call is the author's
   * — a draft saved before the marker existed included, whose take-off left no other mark — and it
   * stays off. Dropped whenever the photo is placed or taken off. Never sent.
   */
  unplacedByApp?: true;
  /** What its author wrote under it, as typed: cleaned as it goes (`cleanCaption`). */
  caption?: string;
  /**
   * The hazard it was also filed on, from this sheet (the photo's *This is a hazard…*): `photoId` is then
   * that hazard's row, and the one row goes on the report too (`reuseHazardPhoto`). So a row that no longer
   * says what the sheet does is set right, never deleted: a hazard on the map has it.
   */
  hazardId?: string;
  /** A Post-pool photo the author sent to the put-in or the lot instead of a Report (A10-7): filed as an access photo after the Post lands. */
  attachTo?: AccessPhotoTarget;
  /**
   * Flush checkpoint for an `attachTo` photo: `true`, the access row is filed (or refused and
   * skipped); `false`, a limit left it out after the Post landed (B07-2), and the person was told.
   * Either way it is settled and never sent again.
   */
  attachedAccess?: boolean;
  fullStorageId?: string;
  thumbStorageId?: string;
  photoId?: string;
  /**
   * Flush checkpoint beside `photoId` (D478): the placement and coordinate its row was created
   * with. A row made by an attempt that didn't post is reused only while this still matches what
   * an upload built now would send (`rowStillSays`); otherwise the photo is uploaded again.
   */
  rowPlacement?: RowPlacement;
}

/**
 * Persisted status. `draft` is **held** (A10 §Post-and-draft, founder call 2026-09-21): a Post the
 * author saved to come back to, or quit the app in the middle of, and it is never sent until they
 * tap *Post* — before A10-3 a saved draft and a queued Post shared `pending` and both flushed on
 * reconnect, which made *Save draft* a slower *Post*. `pending` is queued. `uploading`/`creating`
 * are in-flight markers; a draft found in one at launch (app killed mid-flush) is treated as
 * resumable (`isFlushable`) — its checkpoints make the resume cheap. `error` is a *permanent*
 * failure needing the user; a transient failure resets to `pending`, except one that lost the
 * create's ack, which stays `creating` (see the catch in `flushPost`).
 */
export type DraftStatus = 'draft' | 'pending' | 'uploading' | 'creating' | 'done' | 'error';

/**
 * One hazard a Report draft bundles (D55). `hazardId` when it was picked from the server's list
 * (online, or an already-flushed capture); `localId` when it is still — or was — a row in the
 * device's hazard queue. Exactly one is set at capture; the flush fills `hazardId` in from the
 * local one.
 */
export interface HazardRef {
  hazardId?: string;
  localId?: string;
}

/**
 * What the hazard queue says about a bundled local ref at flush (D55 offline): `sent` with its
 * server id; `waiting` — still queued, so the Post waits for it; `refused` — parked in `error`, so
 * the Post parks with a sentence saying so; `gone` — the author deleted it from the queue, so there
 * is nothing left to attach.
 */
export type HazardRefResolution =
  | { kind: 'sent'; hazardId: string }
  | { kind: 'waiting' }
  | { kind: 'refused'; message: string }
  | { kind: 'gone' };

/**
 * One Report inside a Post draft (A10 / D186). Fully serialized + reopenable, so the sheet can
 * hydrate it for offline editing and the flush can rebuild the report input — one source of truth
 * for both. Carries no status of its own: the Post is the unit that is pending, sent or parked.
 */
export interface ReportDraft {
  id: string;
  /** Client-generated at capture, carried across every flush retry (per-Report server dedup). */
  idempotencyKey: string;
  /** Resolved locally at capture (Layer-2 body cache); absent ⇒ coord-only, resolved at flush. */
  waterBodyId?: string;
  /** For the drafts-list label when the lake is known. */
  bodyName?: string;
  /** Device GPS at capture — resolves the lake at flush when `waterBodyId` is absent. */
  coord?: LatLng;
  /** Optional put-in pin (offline this defaults to the capture location, D42/S1). Pre-sheet drafts only. */
  putInPin?: LatLng;
  /**
   * The content, in one of two shapes: the sheet's state (A10-3, every draft the sheet saves) or
   * the pre-sheet form's (rows queued before it, and the web form's mirror). Exactly one is set;
   * `reportDraftInput` reads whichever it is, so the flush has one rule.
   */
  sheet?: ReportSheetState;
  form?: ReportFormState;
  /**
   * What its sheet was begun with, from the Report before it (`SheetReport.startedWith`), so a reopened draft
   * still knows that from what its author said. Never sent.
   */
  startedWith?: StartedWith;
  photos: DraftPhoto[];
  /**
   * The **local** id of a recorded track this report describes (Phase 08). Both may be captured offline
   * on the same lake, so neither has a server id at capture time; the flush resolves this to an
   * `activityId` once the track has been ingested (`TrackFlushEffects` → `resolveActivityId`).
   */
  trackDraftId?: string;
  /** Flush checkpoint: the server `gpsActivities` id, once resolved. */
  activityId?: string;
  /** The author's own hazards to bundle into this report (D55) — see `HazardRef`. */
  hazardRefs?: HazardRef[];
  /** The ones they were offered and unticked: the report never lists them as theirs that day (D655). */
  leftOutHazardRefs?: HazardRef[];
  /**
   * Flush checkpoint: the condition alerts (D197) already filed for this Report, by reason — filed
   * after the Post exists (they carry its id as provenance), each on its own idempotency key, so a
   * retry files the rest and never a second plank.
   */
  filedAccessReasons?: string[];
  /**
   * Flush checkpoint: this Report's sighting pins, sent to the map on their own when its Post failed
   * inside the server (B07, D3), each with the key of the sighting it was filed for. The send
   * attaches only those whose sighting the Report still has (`reportPinKeys`); one whose sighting
   * was changed or removed since stays on the map as the author's own, and the sheet, the queue and
   * a delete all say so (`strandedPinWords`). Never pruned: it is how the app knows.
   */
  sentPins?: SentPin[];
  /**
   * The same checkpoint as an earlier build wrote it: bare ids, no keys. Still attached at the send
   * as they are; the server leaves off any whose sighting is gone, by the pin's own key.
   */
  sentPinIds?: string[];
}

/** A queued offline Post draft: the words, and the Reports, flushed as one `posts.create`. */
/** Where a pool photo goes when it documents infrastructure rather than ice (A06d's access photos). */
export interface AccessPhotoTarget {
  kind: 'put_in' | 'parking_area';
  id: string;
}

export interface PostDraft {
  kind: 'post';
  id: string;
  /** The Post's dedup key across every flush retry (D30, lifted to the Post in A10-2). */
  idempotencyKey: string;
  status: DraftStatus;
  /** Set when `status === 'error'` — the permanent reason, surfaced in the drafts list. */
  errorMessage?: string;
  /**
   * A limit's own words while it holds this Post in the queue (B07-2): set by the flush that met the
   * refusal, cleared by the next one. What the queue says in place of "sending now".
   */
  limitMessage?: string;
  title?: string;
  body?: string;
  /** Never empty — a Post requires a Report (D186); the sheet cannot save one without. */
  reports: ReportDraft[];
  /**
   * The Post's own photos (A10-7): the pool the day could not put on a Report. A held draft keeps
   * them so the author can still say; a flush refuses one without an `attachTo` and files the rest
   * as access photos after the Post lands (step 8). Absent on drafts from before A10-7.
   */
  photos?: DraftPhoto[];
  /** Flush checkpoint: the server Post id, once created, and its Reports' ids in the author's order. */
  postId?: string;
  reportIds?: string[];
  /** How many times in a row the server failed on this Post (`serverRetryAt`, B07). */
  serverFailures?: number;
  /** Not to be sent again before this instant (`isDue`): the wait after a server failure (B07). */
  retryAt?: number;
  /**
   * The web sheet's "Also share to N groups" choice (B08-3b), kept with a failed attempt so a retry,
   * a reconnect's resend or a reload shares the post as the author asked. Absent means no share.
   */
  shareToGroups?: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * A report draft as devices queued them before A10-2b — one row, one report, its own status and
 * clock. Read only by the on-device migration (`postDraftFromLegacy`); never written again.
 */
export interface LegacyReportDraft extends ReportDraft {
  status: DraftStatus;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * Lift a pre-A10-2b row into the one-Report Post it is. The Post takes the report's key as its own
 * and the report keeps it too, so the server sees the same key either way: a lost-ack retry of a
 * flush that went through the A10-2 `reports.create` (which keyed the Post it made with the row's
 * key) short-circuits on the Post's key. A retry of one that landed *before* A10-2 — a Report with
 * the key on its row and a backfilled Post with none — is refused by `posts.create` as a key
 * conflict and parks; only `reports.create` kept that older row-key rule, and this flush no longer
 * goes through it. Dev-only exposure (prod was never initialized), noted rather than built around.
 */
export function postDraftFromLegacy(legacy: LegacyReportDraft): PostDraft {
  const { status, errorMessage, createdAt, updatedAt, ...report } = legacy;
  return {
    kind: 'post',
    id: legacy.id,
    idempotencyKey: legacy.idempotencyKey,
    status,
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    reports: [report],
    createdAt,
    updatedAt,
  };
}

/**
 * A stored Post draft with every sheet-shaped Report brought to this build's sheet fields
 * (`reviveSheetState`) — what a device read back from storage must pass through before the sheet
 * reopens it or the flush serializes it. The same object back when no Report needed it.
 */
export function revivePostDraft(draft: PostDraft): PostDraft {
  let changed = false;
  const reports = draft.reports.map((r) => {
    if (r.sheet === undefined) return r;
    const sheet = reviveSheetState(r.sheet);
    if (sheet === r.sheet) return r;
    changed = true;
    return { ...r, sheet };
  });
  return changed ? { ...draft, reports } : draft;
}

/** Build one Report draft. `id` + `idempotencyKey` are injected (the mobile layer mints UUIDs). */
export function createReportDraft(args: {
  id: string;
  idempotencyKey: string;
  form?: ReportFormState;
  sheet?: ReportSheetState;
  waterBodyId?: string;
  bodyName?: string;
  coord?: LatLng;
  putInPin?: LatLng;
  photos?: DraftPhoto[];
  trackDraftId?: string;
  /** A flush checkpoint an edit carries forward, so a re-save does not re-resolve the track. */
  activityId?: string;
  hazardRefs?: HazardRef[];
  leftOutHazardRefs?: HazardRef[];
}): ReportDraft {
  if ((args.form === undefined) === (args.sheet === undefined)) {
    throw new Error('A report draft carries a sheet or a form, and exactly one');
  }
  return {
    id: args.id,
    idempotencyKey: args.idempotencyKey,
    ...(args.waterBodyId !== undefined ? { waterBodyId: args.waterBodyId } : {}),
    ...(args.bodyName !== undefined ? { bodyName: args.bodyName } : {}),
    ...(args.coord !== undefined ? { coord: args.coord } : {}),
    ...(args.putInPin !== undefined ? { putInPin: args.putInPin } : {}),
    ...(args.sheet !== undefined ? { sheet: args.sheet } : {}),
    ...(args.form !== undefined ? { form: args.form } : {}),
    photos: args.photos ?? [],
    ...(args.trackDraftId !== undefined ? { trackDraftId: args.trackDraftId } : {}),
    ...(args.activityId !== undefined ? { activityId: args.activityId } : {}),
    ...(args.hazardRefs !== undefined && args.hazardRefs.length > 0
      ? { hazardRefs: args.hazardRefs }
      : {}),
    // Kept when it's empty: that they left none out is known, and a draft without it doesn't know.
    ...(args.leftOutHazardRefs !== undefined ? { leftOutHazardRefs: args.leftOutHazardRefs } : {}),
  };
}

/**
 * The validator's input for one Report draft, whichever shape it carries: the sheet serializes
 * itself; a pre-sheet form goes through `buildReportInput` with its pin. `null` for a row with
 * neither, which no writer produces — the flush refuses it as permanent rather than guessing.
 */
/** The ids a queued Report's placement is looked up by (`placementKnownFor`). */
export function reportDraftPlacementIds(
  r: Pick<ReportDraft, 'sheet' | 'waterBodyId' | 'activityId' | 'trackDraftId'>,
): { waterBodyId?: string; activityId?: string; trackDraftId?: string } {
  const waterBodyId = r.sheet?.waterBodyId ?? r.waterBodyId;
  return {
    ...(waterBodyId !== undefined ? { waterBodyId } : {}),
    ...(r.activityId !== undefined ? { activityId: r.activityId } : {}),
    ...(r.trackDraftId !== undefined ? { trackDraftId: r.trackDraftId } : {}),
  };
}

/** Whether a Report draft hides its put-in (D58): an explicit `false`, as the input reads it. */
export function reportDraftHidesPutIn(r: Pick<ReportDraft, 'sheet' | 'form'>): boolean {
  return r.sheet !== undefined ? r.sheet.scalars.showPutIn === false : r.form?.showPutIn === false;
}

export function reportDraftInput(r: ReportDraft, waterBodyId: string): ReportInput | null {
  if (r.sheet !== undefined) return { ...toReportInput(r.sheet), waterBodyId };
  if (r.form !== undefined) return buildReportInput(r.form, waterBodyId, r.putInPin);
  return null;
}

/** What a Report's sighting pins are read from: its sightings, its key, and what it sent (B07). */
export type ReportPins = Pick<ReportDraft, 'idempotencyKey' | 'sheet' | 'form' | 'putInPin'> &
  Partial<Pick<ReportDraft, 'sentPins' | 'sentPinIds' | 'waterBodyId'>>;

/**
 * The keys this Report's sightings could have a pin under now, as the server keys them (B07) —
 * with `pinning`, only those that make one (`sightingPinKeys`).
 */
export function reportPinKeys(r: ReportPins, pinning = false): string[] {
  const input = reportDraftInput(r as ReportDraft, '');
  // The lake the sheet names now (what a save writes to `waterBodyId`), else the one the flush
  // found from the phone's position: a pin sent on another lake is not this Report's any more.
  const lake = r.sheet?.waterBodyId ?? r.waterBodyId;
  return sightingPinKeys(
    r.idempotencyKey,
    lake,
    normalizeSightings(input?.sightings ?? []),
    pinning,
  );
}

/**
 * Where a Report's sighting pins stand (B07), read from the draft, never from one attempt:
 * `onMap`, sent and still the Report's; `owed`, a sighting that makes a pin and hasn't one on the
 * map yet; `stranded`, sent for a sighting since changed or removed — on the map as the author's
 * own, and never attached to the Report.
 */
export interface PinState {
  onMap: number;
  owed: number;
  stranded: number;
}

export function reportPinState(r: ReportPins): PinState {
  const keys = reportPinKeys(r);
  const pinning = reportPinKeys(r, true);
  if (r.sentPins === undefined) {
    // An earlier build's bare ids say the pins went, not for which sighting.
    const legacy = r.sentPinIds?.length ?? 0;
    return { onMap: legacy, owed: legacy > 0 ? 0 : pinning.length, stranded: 0 };
  }
  const byKey = new Map(r.sentPins.map((p) => [p.key, p]));
  const said = saidSameByPinKey(r);
  // One that needed no pin because they said it was a hazard already up needs one once they don't.
  const settled = (k: string) => {
    const sent = byKey.get(k);
    return sent !== undefined && (sent.saidSame === undefined || sent.saidSame === said.get(k));
  };
  return {
    onMap: keys.filter((k) => byKey.get(k)?.id !== undefined).length,
    owed: pinning.filter((k) => !settled(k)).length,
    stranded: r.sentPins.filter((p) => p.id !== undefined && !keys.includes(p.key)).length,
  };
}

/** The hazard each sighting was said to be (`ReportInput.sameAs`), by the key its own pin would go under. */
function saidSameByPinKey(r: ReportPins): Map<string, string> {
  const input = reportDraftInput(r as ReportDraft, '');
  const hazardOf = new Map(input?.sameAs?.map((s) => [s.sighting, s.hazardId]));
  const lake = r.sheet?.waterBodyId ?? r.waterBodyId;
  return new Map(
    normalizeSightings(input?.sightings ?? []).flatMap((sighting) => {
      const hazardId = hazardOf.get(sightingKey(sighting));
      return hazardId === undefined
        ? []
        : [[sightingPinKey(r.idempotencyKey, lake, sighting), hazardId] as const];
    }),
  );
}

/** A Post's pins, every Report's together (`reportPinState`). */
export function postPinState(draft: Pick<PostDraft, 'reports'>): PinState {
  const out: PinState = { onMap: 0, owed: 0, stranded: 0 };
  for (const r of draft.reports) {
    const one = reportPinState(r);
    out.onMap += one.onMap;
    out.owed += one.owed;
    out.stranded += one.stranded;
  }
  return out;
}

/** The ids of the pins a Report sent on its own that go with it at the send: its sightings' own. */
function pinsToAttach(r: ReportDraft): string[] {
  if (r.sentPins === undefined) return r.sentPinIds ?? [];
  const keys = reportPinKeys(r);
  return r.sentPins.flatMap((p) => (p.id !== undefined && keys.includes(p.key) ? [p.id] : []));
}

/** Whether a Post has open water or thin ice on the map already: a delete should say so first. */
export function postHasPinsOut(draft: Pick<PostDraft, 'reports'>): boolean {
  const state = postPinState(draft);
  return state.onMap + state.stranded > 0;
}

/** How a hazard comes off the map: its author's own button, which only the web has (D516), or us. */
const HOW_A_PIN_COMES_OFF =
  "If it shouldn't be there, you can take it back from its own page on skate.report, or write to us from Support and we'll take it off.";

/**
 * What the sheet and *Waiting to send* say where a sighting whose pin already went was changed or
 * removed (B07, D3): the pin stays up, under the person's name, and how it comes off.
 */
export const STRANDED_PIN_WORDS = `You'd already put open water or thin ice from this report on the map, and changing it here won't move or remove that pin — it stays up under your name. ${HOW_A_PIN_COMES_OFF}`;

/** What deleting a Post whose pins are on the map says before it deletes (B07). */
export const DELETE_WITH_PINS_WORDS = `Open water, thin ice or a hazard you marked for this post is already on the map under your name, and deleting the post won't take it down. ${HOW_A_PIN_COMES_OFF}`;

/** Whether the open water or thin ice a Post marked is on the map, from its state (B07, D3). */
export function pinStateWords(state: PinState): string | null {
  if (state.owed > 0 && state.onMap > 0)
    return 'Some of the open water or thin ice you marked is on the map now, but not all of it yet.';
  if (state.owed > 0) return "The open water or thin ice you marked isn't on the map yet.";
  if (state.onMap > 0) return 'The open water or thin ice you marked is on the map now.';
  return null;
}

/** When the Report draft says the skater got off — for the queue's rows and the Post's label. */
export function reportDraftEndTime(r: ReportDraft): number {
  if (r.sheet !== undefined) {
    const [endTime] = selectedValues(r.sheet, 'endTime');
    return endTime?.ms ?? Number.NaN;
  }
  return r.form?.skateEndTime ?? Number.NaN;
}

/**
 * The condition alerts a sheet-shaped Report draft files once its Report exists (D197 / §7.2):
 * every selected condition chip, each against the put-in or the lot the sheet chose. Lot-shaped
 * reasons — an icy lot, a lot snowed in, a plowed trail from it — go to the lot when one was
 * chosen; everything else goes to the put-in; with only one target chosen, everything goes there.
 * With neither, nothing files: a condition needs a thing to be a condition of.
 *
 * The line goes with every chip. Written with no chip picked it files alone, as `other_condition` (D620).
 */
export interface AccessConditionFiling {
  targetType: AccessAlertTarget;
  putInId?: string;
  parkingAreaId?: string;
  reason: string;
  note?: string;
  /** When the skater saw it — the Report's end time, so a flush days later does not read as fresh. */
  observedAt?: number;
}

export function accessConditionFilings(sheet: ReportSheetState): AccessConditionFiling[] {
  const { putInId, parkingAreaId } = sheet.scalars;
  const note = sheet.scalars.accessNote?.trim() || undefined;
  const [end] = selectedValues(sheet, 'endTime');
  const picked = selectedValues(sheet, 'accessConditions').filter(isAccessConditionChoice);
  const reasons: readonly AccessConditionReason[] =
    picked.length === 0 && note !== undefined ? ['other_condition'] : picked;
  return reasons.flatMap((reason) => {
    const target = accessConditionTarget(reason, {
      ...(putInId !== undefined ? { putInId } : {}),
      ...(parkingAreaId !== undefined ? { parkingAreaId } : {}),
    });
    if (target === null) return [];
    return [
      {
        ...target,
        reason,
        ...(note !== undefined ? { note } : {}),
        ...(end !== undefined ? { observedAt: end.ms } : {}),
      },
    ];
  });
}

/** The idempotency key one condition alert flushes under — the Report's key, the reason. */
export function accessConditionKey(reportKey: string, reason: string): string {
  return `${reportKey}:access:${reason}`;
}

/** Build a fresh Post draft over its Reports. Throws on zero Reports — the rule is the schema's. */
export function createPostDraft(args: {
  id: string;
  idempotencyKey: string;
  now: number;
  title?: string;
  body?: string;
  reports: ReportDraft[];
  /** The Post's pool photos (A10-7). */
  photos?: DraftPhoto[];
  /** `draft` holds it (never sent until *Post*); `pending` (the default) queues it. */
  status?: 'draft' | 'pending';
}): PostDraft {
  if (args.reports.length === 0) throw new Error('A post draft needs at least one report');
  return {
    kind: 'post',
    id: args.id,
    idempotencyKey: args.idempotencyKey,
    status: args.status ?? 'pending',
    ...(args.title !== undefined ? { title: args.title } : {}),
    ...(args.body !== undefined ? { body: args.body } : {}),
    reports: args.reports,
    ...(args.photos !== undefined && args.photos.length > 0 ? { photos: args.photos } : {}),
    createdAt: args.now,
    updatedAt: args.now,
  };
}

/** A queued Post still needs sending unless it's held as a draft, already `done`, or parked in a permanent `error`. */
export function isFlushable(draft: PostDraft): boolean {
  return draft.status !== 'draft' && draft.status !== 'done' && draft.status !== 'error';
}

/** Held by the author — never flushed, listed under *Drafts*, not *Waiting to send*. */
export function isHeldDraft(draft: PostDraft): boolean {
  return draft.status === 'draft';
}

/**
 * The create was sent once already: it went out and no answer came back (`creating`), or it
 * landed and a later step failed (a `postId`). Either way the Post may be live, and the server's
 * idempotent create answers a retry with **the Post it already has** — so a change made after this
 * point would be dropped without a word. A sent Post is resent exactly as it went, never edited in
 * place; once it is up, its page's edit door is the way to change it (PR #77 review).
 */
export function postCreateSent(draft: PostDraft | null | undefined): boolean {
  return draft != null && (draft.status === 'creating' || draft.postId !== undefined);
}

/**
 * Whether to say that a Post went out and nothing came back. Every Post is sent and unanswered for the
 * moment it takes, so while this one is on its way that's no news, and reads as a failure. Unless the
 * connection is gone, when the answer isn't coming until it's back.
 */
export function sentWithNoAnswer(
  draft: PostDraft | null | undefined,
  { sending, offline }: { sending: boolean; offline: boolean },
): boolean {
  return postCreateSent(draft) && (!sending || offline);
}

/** What a sent Post says in place of taking a change (`postCreateSent`), on both surfaces. */
export const POST_SENT_COPY =
  "This post was sent, but the answer didn't come back, so it may already be up. It can't take changes until it has landed — then edit it from its page.";

/**
 * The flushable subset of a queue, oldest first (capture order) — the reconnect-flush work list.
 * Given `now`, only those due (`isDue`): one waiting out a server failure stays until its time.
 */
export function flushablePosts(drafts: readonly PostDraft[], now?: number): PostDraft[] {
  return drafts
    .filter((d) => isFlushable(d) && (now === undefined || isDue(d, now)))
    .sort((a, b) => a.createdAt - b.createdAt);
}

// ── A failure inside the server: tried again, spaced out, then parked (B07) ────────────────────────

/**
 * The waits before the second and third tries of something the server failed on (B07): one
 * internal error must not cost a person their send, and the same failure three times running is
 * the work, not the moment — so the third parks it for the person, with its words.
 */
export const SERVER_RETRY_WAITS_MS = [5_000, 20_000] as const;

/** How many times in all a server failure is tried before the item parks. */
export const SERVER_FAILURE_TRIES = SERVER_RETRY_WAITS_MS.length + 1;

/** When to try again after the `failures`-th server failure in a row, or `null`: park it. */
export function serverRetryAt(failures: number, now: number): number | null {
  const wait = SERVER_RETRY_WAITS_MS[failures - 1];
  return wait === undefined ? null : now + wait;
}

/**
 * The waits for a hazard the server keeps failing on (B07, D3): the same three quick tries, then a
 * growing gap that settles at fifteen minutes and holds for as long as it's queued. A hazard never
 * stops trying on its own — a person can delete it, or send it again at once.
 */
export const HAZARD_RETRY_WAITS_MS = [
  ...SERVER_RETRY_WAITS_MS,
  60_000,
  2 * 60_000,
  4 * 60_000,
  8 * 60_000,
  15 * 60_000,
] as const;

/** When to try a hazard again after its `failures`-th server failure in a row: always a time. */
export function hazardRetryAt(failures: number, now: number): number {
  const waits = HAZARD_RETRY_WAITS_MS;
  return now + (waits[Math.min(Math.max(failures, 1), waits.length) - 1] as number);
}

/** A Post still trying after server failures, sent again by the person's hand (B07): due at once. */
export function resendPostDraft(draft: PostDraft, now: number): PostDraft {
  const { retryAt: _r, ...rest } = draft;
  return { ...rest, updatedAt: now };
}

/** A queued item waiting out a server failure is due once its time comes; any other, always. */
export function isDue(item: { retryAt?: number }, now: number): boolean {
  return item.retryAt === undefined || item.retryAt <= now;
}

/**
 * The soonest instant a queued item waiting out a server failure is due, or `null` when none is:
 * when the app should drain again without waiting for a reconnect or a foreground.
 */
export function nextRetryAt(
  items: readonly { status: DraftStatus; retryAt?: number }[],
): number | null {
  let next: number | null = null;
  for (const item of items) {
    if (item.status === 'draft' || item.status === 'done' || item.status === 'error') continue;
    if (item.retryAt !== undefined && (next === null || item.retryAt < next)) next = item.retryAt;
  }
  return next;
}

/** Every persistent photo file a Post draft owns (full + thumb per photo, every Report). */
export function postDraftPhotoUris(draft: PostDraft): string[] {
  const photos = [...draft.reports.flatMap((r) => r.photos), ...(draft.photos ?? [])];
  return photos.flatMap((p) => [p.fullUri, p.thumbUri]);
}

/** The local track ids a queue of Post drafts still points at — the retention guard's input. */
export function referencedTrackIds(drafts: readonly PostDraft[]): Set<string> {
  const ids = new Set<string>();
  for (const d of drafts)
    for (const r of d.reports) if (r.trackDraftId !== undefined) ids.add(r.trackDraftId);
  return ids;
}

/** The local hazard ids a queue of Post drafts still points at — same guard, for the hazard queue. */
export function referencedHazardLocalIds(drafts: readonly PostDraft[]): Set<string> {
  const ids = new Set<string>();
  for (const d of drafts)
    for (const r of d.reports)
      for (const ref of [...(r.hazardRefs ?? []), ...(r.leftOutHazardRefs ?? [])])
        if (ref.localId !== undefined) ids.add(ref.localId);
  return ids;
}

/**
 * How a flush failure is treated. `server` is a failure inside the server (B07, `serverFailureIn`):
 * only the two sends that count their tries — a Post's create and the hazard queue's — treat it on
 * its own; everywhere else it is retried as `transient`, as it always was. A flush result carries
 * `transient` or `permanent` only.
 */
export type FlushErrorKind = 'transient' | 'permanent' | 'server';

/**
 * Marker for a failure the queue must NOT auto-retry (it won't self-resolve).
 *
 * Exported so the hazard queue raises the *same* marker rather than a parallel one — a second class
 * would be classified `transient` by `classifyFlushError` and retried forever.
 */
export class PermanentFlushError extends Error {
  readonly permanent = true;
  constructor(message: string) {
    super(message);
    this.name = 'PermanentFlushError';
  }
}

/**
 * Classify a flush failure. A **permanent** failure won't fix itself on retry — our own
 * `PermanentFlushError` (invalid draft / unresolvable lake), or any `ConvexError` (server-side
 * validation, a removed lake, an idempotency-key conflict), duck-typed by name to avoid a
 * `convex/values` dependency in framework-free core — except a limit's refusal (B07-2), which is
 * **transient** like everything else (network, `fetch`, timeout): the next flush tries again.
 */
export function classifyFlushError(error: unknown): FlushErrorKind {
  if (error instanceof PermanentFlushError) return 'permanent';
  // A limit's refusal (B07-2) clears by itself when its window does: the draft waits and sends then,
  // as it would after a dropped connection, rather than parking for a person to resend by hand.
  if (limitRefusalIn(error) !== null) return 'transient';
  if (error instanceof Error && error.name === 'ConvexError') return 'permanent';
  // A failure inside the server (B07): its own kind, for the sends that count their tries.
  if (serverFailureIn(error)) return 'server';
  return 'transient';
}

/** `classifyFlushError` for a send that doesn't count tries: a server failure is retried (B07). */
export function retryKindOf(error: unknown): 'transient' | 'permanent' {
  return classifyFlushError(error) === 'permanent' ? 'permanent' : 'transient';
}

/**
 * What a write with no queue behind it says when the server failed on it (B07): it didn't go, the
 * trouble wasn't the person's connection, and trying again is worth it.
 */
export const SERVER_TROUBLE_WORDS =
  "That didn't go through — something went wrong on our end, not with your connection. Try again in a moment.";

/** The same, for a hazard: it isn't on the map (D3). */
export const HAZARD_SERVER_TROUBLE_WORDS =
  "That hazard didn't go through — something went wrong on our end, so it isn't on the map yet. Try again in a moment.";

/** How a deployment reports a function it ran and that failed: behind its request id, always. */
const SERVER_FAILURE = /\[Request ID: [^\]]+\] Server Error/;

/**
 * Whether `error` is a failure inside the server (B07) — a function that ran and was stopped by one
 * of Convex's own limits (1 s, 16 MiB or 4,096 reads, a write past its size) or threw anything that
 * is not a `ConvexError`. A deployment answers each with "Server Error" behind the request's id (a
 * production one names nothing more), which a dropped connection never carries: it reached no
 * function. Sent again unchanged, the same work fails the same way, so the queue parks it. A
 * `ConvexError` carries the same words and is the server's own answer, so it is never one of these.
 */
export function serverFailureIn(error: unknown): boolean {
  return (
    error instanceof Error && error.name !== 'ConvexError' && SERVER_FAILURE.test(error.message)
  );
}

/** What a parked item says when the server failed on it (B07): kept, and why, in a person's words. */
export const SERVER_FAILURE_MESSAGE =
  "This couldn't be sent as it is — it may be too much for one go. It's kept here, so you can try again or send less of it.";

/**
 * The words a parked draft shows. A `ConvexError` carries its payload in `data` — a plain string,
 * or an object whose `message` is the sentence the server wrote for the skater (`stale_report`,
 * `minimum_set`) — and its `message` is the wire form with a request id and the JSON, which is not
 * for anyone to read. Everything else falls back to the error's message.
 */
export function flushErrorMessage(error: unknown): string {
  if (serverFailureIn(error)) return SERVER_FAILURE_MESSAGE;
  if (error instanceof Error && error.name === 'ConvexError' && 'data' in error) {
    const data = (error as { data?: unknown }).data;
    if (typeof data === 'string') return data;
    if (
      data &&
      typeof data === 'object' &&
      typeof (data as { message?: unknown }).message === 'string'
    )
      return (data as { message: string }).message;
  }
  return error instanceof Error ? error.message : String(error);
}

/** The one sentence for a pool photo nobody has placed (A10-7): the sheet and the flush both say it. */
export function unassignedPhotosMessage(count: number): string {
  return count === 1
    ? "One photo isn't on a lake yet — say which, or leave it out."
    : `${count} photos aren't on a lake yet — say which, or leave them out.`;
}

/** External effects the flush needs, all injected so the orchestration is testable with fakes. */
export interface PostFlushEffects {
  /**
   * The time now, asked when the create fails inside the server (B07): a retry's wait counts from
   * the failure, not from when the drain began. Absent, the flush's `now`.
   */
  clock?(): number;
  /** Resolve a coord-only draft to a lake (`waterBodies.resolveBodyForCoord`); null ⇒ no match. */
  resolveBody(coord: LatLng): Promise<string | null>;
  /** Upload one local file to storage (`photos.generateUploadUrl` → POST); returns its storageId. */
  uploadPhoto(localUri: string): Promise<string>;
  /**
   * Free a file uploaded for a photo that is going without its other half (`photos.removeBlob`):
   * a photo a limit left out of a post that files a hazard (B07-2). Best-effort; without it the file
   * waits for nothing to collect it.
   */
  removeBlob?(storageId: string): Promise<void>;
  /**
   * Whether the author may post hazards (`profiles.canPostHazards`, absent ⇒ yes), asked only of a
   * Post whose content would file one: the server never counts a restricted author's Post as filing
   * a hazard (`lib/reportWrite.postFilesHazard`), so neither does the flush. Absent, or an answer
   * that fails, reads as yes — the reading that never holds a hazard back (D3).
   */
  canPostHazards?(): Promise<boolean>;
  /**
   * What this device holds of a Report's lake and track right now (D478): its outline, its track's
   * timed points, its lake's zone. Each photo's coordinate is decided at upload through
   * `sendablePlacement`, so a track placement on a Report that hides its put-in is sent only when
   * judged again now against the trimmed track. Absent, or a piece missing: such a photo goes
   * without a coordinate (fail closed), and the send still goes.
   */
  placementKnown?(report: ReportDraft): PlacementKnown | undefined;
  /**
   * Delete a photo row of the person's an attempt made and that won't be used (`photos.remove`):
   * one whose placement the person changed before the Post was sent, so it is uploaded again with
   * the placement it has now (D478). Best-effort, after the draft has forgotten it: a row nothing
   * attaches is never served, and the orphan sweep collects what this misses.
   */
  removePhotoRow?(photoId: string): Promise<void>;
  /** Create the photo row (`photos.create`); returns its photoId. */
  createPhotoRow(input: {
    storageId: string;
    thumbStorageId: string;
    placeOnMap: boolean;
    coord?: LatLng;
    caption?: string;
  }): Promise<string>;
  /**
   * Put a photo a hazard already has on the report too (`photos.putOnReport`): its one row, saying what
   * the sheet says of it. `false` when the row is gone (the hazard was taken back), so the photo is sent
   * again as its own. Absent, where no photo ever carries a hazard's row.
   */
  reuseHazardPhoto?(input: { photoId: string } & RowPlacement): Promise<boolean>;
  /**
   * Resolve a local track-draft id to its server `gpsActivities` id (Phase 08), flushing the track
   * first if it hasn't landed yet. Returns `null` when the track can't be sent — the report then goes
   * out **without** a path rather than waiting, because a report never requires one (D24) and the
   * observation about the ice is the part that matters.
   */
  resolveActivityId?(trackDraftId: string): Promise<string | null>;
  /**
   * Resolve a local hazard-queue id (D55 offline), flushing the hazard first if it hasn't landed.
   * A checked hazard is never quietly left out: one still `waiting` holds the Post in the queue,
   * one `refused` parks it — only one the author deleted (`gone`) is dropped.
   */
  resolveHazardId?(localId: string): Promise<HazardRefResolution>;
  /**
   * File one Report's sighting pins on their own (`posts.fileSightingPins`, B07, D3), idempotent on
   * the Report's own `idempotencyKey`; returns the pins' ids. Asked only when the create failed inside the server.
   * Absent, a Post that fails so keeps its pins with the draft until it sends.
   */
  fileSightingPins?(input: {
    waterBodyId: string;
    idempotencyKey: string;
    /** When they were seen: the pins are dated by it. */
    skateEndTime?: number;
    observedFrom?: ReportInput['observedFrom'];
    sightings: NonNullable<ReportInput['sightings']>;
    sameAs?: ReportInput['sameAs'];
    coveredBy: string[];
  }): Promise<SentPin[]>;
  /** Create the Post with its Reports inline (`posts.create`, idempotent on the Post's key). */
  createPost(input: {
    idempotencyKey: string;
    title?: string;
    body?: string;
    reports: (ReportInput & {
      waterBodyId: string;
      idempotencyKey: string;
      photoIds: string[];
      activityId?: string;
      attachHazardIds?: string[];
      leaveOutHazardIds?: string[];
    })[];
  }): Promise<{ postId: string; reportIds: string[] }>;
  /**
   * File one condition alert (`accessAlerts.create`, D197) with the created Report as provenance,
   * idempotent on its key. Optional: a client without it files nothing and the sheet's conditions
   * stay in the draft.
   */
  createAccessAlert?(
    input: AccessConditionFiling & { reportId: string; idempotencyKey: string },
  ): Promise<void>;
  /**
   * Attach an uploaded photo to a put-in or a lot (`accessPoints.attachPhoto`, A06d), for a pool
   * photo the author sent there (A10-7). Optional: a client without it leaves such photos in the
   * draft. A refusal (the cap, a hidden launch) is skipped like a condition alert's.
   */
  attachAccessPhoto?(input: { photoId: string; target: AccessPhotoTarget }): Promise<void>;
  /** Persist the (checkpointed) draft back to sqlite — called after every state advance. */
  persist(draft: PostDraft): Promise<void>;
}

export type PostFlushResult =
  | {
      ok: true;
      draft: PostDraft;
      postId: string;
      reportIds: string[];
      /** Something the person should hear though the Post is up: photos a limit left out (B07-2). */
      notice?: string;
    }
  | {
      ok: false;
      draft: PostDraft;
      kind: FlushErrorKind;
      message: string;
      /** A limit's refusal (B07-2): the draft waits, and the person hears this in a toast. */
      refusal?: LimitRefusal;
      /** A server failure to be tried again (B07): not before this instant (`serverRetryAt`). */
      retryAt?: number;
      /** Words to say now, wherever the person is: the third server failure in a row (B07). */
      announce?: string;
    };

/**
 * Whether a Post files a hazard (B07-2, D3): a Report bundles one, or holds a located sighting that
 * pins one (the server's `postFilesHazard`, which also counts one drawn inline; the clients bundle
 * theirs). The server never refuses such a Post at the report limit, and its flush never waits on a
 * photo limit: the photos a limit holds back are left out and the person told.
 */
export function postFilesHazard(
  reports: readonly { input: Pick<ReportInput, 'sightings'>; attachHazardIds: readonly string[] }[],
  /** The author's `canPostHazards`: a restricted author files none, as on the server. */
  canPostHazards = true,
): boolean {
  if (!canPostHazards) return false;
  return reports.some(
    ({ input, attachHazardIds }) =>
      attachHazardIds.length > 0 ||
      sightingsMakePins((input.sightings ?? []).filter((s) => typeof s !== 'string')),
  );
}

/** What a launch photo's row says: never placed, no coordinate (A10-7), and the author's words for it. */
const launchRowOf = (p: DraftPhoto): RowPlacement =>
  rowPlacementOf({ placeOnMap: false }, p.caption);

/** No row of it is ready for the report: not uploaded, or still only the hazard's it was filed on. */
const notOnReportYet = (p: DraftPhoto): boolean =>
  p.photoId === undefined || (p.hazardId !== undefined && p.rowPlacement === undefined);

function replacePhoto(photos: readonly DraftPhoto[], updated: DraftPhoto): DraftPhoto[] {
  return photos.map((p) => (p.id === updated.id ? updated : p));
}

/**
 * Flush one Post draft in two passes over its Reports — first every Report is resolved to its lake,
 * validated, its hazards claimed and the create-only rules asked; only then does any Report upload
 * its photos (checkpointing each id) and resolve its track; then the Post is created with every
 * Report inline (idempotent). Persists after every advance, so an interruption anywhere leaves a
 * resumable draft — a re-flush skips already-uploaded photos and the server dedupes the Post on its
 * key. Never throws: a failure is classified and the draft parked (`error` = permanent / `pending` =
 * transient-retry) via `persist`, and returned in the result.
 *
 * **All-or-nothing, like the server.** Every Report is checked before any Report spends an upload,
 * and every Report is prepared before any create; one Report that cannot post parks the whole Post
 * with that Report's reason, named by its lake, so a two-lake day never lands as one, the skater
 * knows which leg to fix, and a first leg's photos are not uploaded for a Post a second leg was
 * always going to sink.
 */
/**
 * What a Post still trying after three server failures says (B07): it hasn't gone, where the open
 * water and thin ice it marked stand, and that it keeps trying on its own.
 */
export function postStillTryingWords(draft: Pick<PostDraft, 'reports'>): string {
  const pins = pinStateWords(postPinState(draft));
  return `This post hasn't gone through yet — something went wrong on our end.${pins === null ? '' : ` ${pins}`} It's saved on this phone and keeps trying on its own — or send it again now.`;
}

/**
 * The words a Post that failed inside the server parks with (B07): kept, and where the open water
 * and thin ice it marked stand — read from the draft (`postPinState`), so they always say whether
 * any is on the map (D3: never implied there when it is not).
 */
export function postServerFailureWords(draft: Pick<PostDraft, 'reports'>): string {
  const kept =
    "This post couldn't be sent as it is — it may be too much for one go. It's kept here, so you can try again or send less of it.";
  const pins = pinStateWords(postPinState(draft));
  return pins === null ? kept : `${kept} ${pins}`;
}

export async function flushPost(
  draft: PostDraft,
  effects: PostFlushEffects,
  now: number,
): Promise<PostFlushResult> {
  let d = draft;
  const save = async (patch: Partial<PostDraft>): Promise<void> => {
    d = { ...d, ...patch, updatedAt: now };
    await effects.persist(d);
  };
  const saveReport = async (report: ReportDraft): Promise<void> => {
    await save({ reports: d.reports.map((r) => (r.id === report.id ? report : r)) });
  };
  /** What the device holds for a Report's placements (`placementKnown`), asked once per Report. */
  const knownByReport = new Map<string, PlacementKnown | undefined>();
  const placementKnownOf = (report: ReportDraft): PlacementKnown | undefined => {
    if (!knownByReport.has(report.id))
      knownByReport.set(report.id, effects.placementKnown?.(report));
    return knownByReport.get(report.id);
  };
  /** Prefix a member's failure with its lake, so a two-lake Post says which leg. */
  const leg = (report: ReportDraft, message: string): string =>
    d.reports.length > 1 && report.bodyName ? `${report.bodyName}: ${message}` : message;
  /** The create was sent once already (see the create-only rules below). */
  const createSent = postCreateSent(draft);
  /**
   * Each Report's sighting pins, on their own (B07, D3), for a Post that failed inside the server:
   * a Report with a sighting still owed a pin (`reportPinState`) sends them, and each comes back
   * keyed by its sighting and is checkpointed onto the Report (`sentPins`), so a later send attaches
   * the ones its sightings still have and files none twice. A pin sent for a sighting changed since
   * is kept in the list, never attached: it is on the map, and the app says so. One that fails is
   * left owed, never thrown: the draft's state says what is on the map.
   */
  const sendPinsAlone = async (mayPostHazards: boolean): Promise<void> => {
    if (!effects.fileSightingPins || !mayPostHazards) return;
    for (const original of d.reports) {
      if (original.waterBodyId === undefined || reportPinState(original).owed === 0) continue;
      const input = reportDraftInput(original, original.waterBodyId);
      const refs = original.hazardRefs ?? [];
      try {
        const filed = await effects.fileSightingPins({
          waterBodyId: original.waterBodyId,
          idempotencyKey: original.idempotencyKey,
          ...(input !== null ? { skateEndTime: input.skateEndTime } : {}),
          ...(input?.observedFrom !== undefined ? { observedFrom: input.observedFrom } : {}),
          sightings: input?.sightings ?? [],
          ...(input?.sameAs !== undefined ? { sameAs: input.sameAs } : {}),
          coveredBy: refs.flatMap((ref) => (ref.hazardId !== undefined ? [ref.hazardId] : [])),
        });
        const fresh = new Set(filed.map((p) => p.key));
        const kept = (original.sentPins ?? []).filter((p) => !fresh.has(p.key));
        const said = saidSameByPinKey(original);
        const settled = filed.map((p): SentPin => {
          const saidSame = p.id === undefined ? said.get(p.key) : undefined;
          return saidSame === undefined ? p : { ...p, saidSame };
        });
        await saveReport({ ...original, sentPins: [...kept, ...settled] });
      } catch {
        // Still owed: the next failure sends it again, and the words say it isn't up.
      }
    }
  };

  try {
    if (d.reports.length === 0) throw new PermanentFlushError('This post has no report in it.');
    const unassigned = (d.photos ?? []).filter((p) => p.attachTo === undefined).length;
    if (unassigned > 0) throw new PermanentFlushError(unassignedPhotosMessage(unassigned));
    // A draft found in `creating` keeps the mark through its retry: it is the one fact that says
    // the create was sent (the check below, and the catch's reset, both read it), and downgrading it
    // to `uploading` here would lose it to a transient failure — or an app kill — before step 6,
    // after which the next retry would refuse a stale draft for a Post the server already has.
    await save({
      status: d.status === 'creating' ? 'creating' : 'uploading',
      errorMessage: undefined,
      limitMessage: undefined,
    });

    // Pass one — every Report resolved, validated, its hazards claimed and the rules asked, before
    // any Report's photos go up. (A hazard a ref flushes on demand here is not an upload spent on
    // this Post: it is safety content that goes first in every drain and posts on its own anyway.)
    const checked: {
      report: ReportDraft;
      input: ReportInput;
      waterBodyId: string;
      attachHazardIds: string[];
      leaveOutHazardIds: string[];
    }[] = [];
    for (const original of d.reports) {
      let r = original;

      // 1. Resolve the lake — local id from capture, else the coord at flush time.
      let waterBodyId = r.waterBodyId;
      if (waterBodyId === undefined) {
        if (r.coord === undefined) {
          throw new PermanentFlushError(
            leg(r, 'This report has no lake and no location to find one.'),
          );
        }
        const resolved = await effects.resolveBody(r.coord);
        if (resolved === null) {
          throw new PermanentFlushError(
            leg(r, "Couldn't match your location to a known lake — open the draft to pick one."),
          );
        }
        waterBodyId = resolved;
        r = { ...r, waterBodyId };
        await saveReport(r);
      }

      // 2. Rebuild + re-validate the report input (a permanently-invalid draft fails before uploads).
      const input = reportDraftInput(r, waterBodyId);
      if (input === null) throw new PermanentFlushError(leg(r, 'This report has no content.'));
      const validation = validateReportInput(input, { now });
      if (!validation.ok) {
        throw new PermanentFlushError(
          leg(r, reportErrorWords(validation.errors, input.observedFrom)),
        );
      }
      // 3. Resolve the bundled hazards (D55) — **before** the rules and the uploads: a server id passes
      //    through; a local id is asked of the hazard queue (which flushes it first if it hasn't
      //    landed — hazards go first in every drain anyway) and checkpointed onto the ref. A checked
      //    hazard is never quietly left out (D55 amended at A10-3): one still waiting holds the
      //    Post in the queue until it sends, one the server refused parks the Post with a sentence
      //    saying which, and only one the author deleted from the queue is dropped. Resolving here
      //    is what lets the minimum-set check below count only the hazards the Post will actually
      //    claim, so a ref that comes back empty cannot pass the check and then fail the create
      //    after the photos were spent.
      const attachHazardIds: string[] = [];
      if (r.hazardRefs && r.hazardRefs.length > 0) {
        const refs: HazardRef[] = [];
        for (const ref of r.hazardRefs) {
          let hazardId = ref.hazardId;
          if (hazardId === undefined && ref.localId !== undefined && effects.resolveHazardId) {
            const resolution = await effects.resolveHazardId(ref.localId);
            if (resolution.kind === 'sent') hazardId = resolution.hazardId;
            // A draft whose create was already sent posted with what it had; holding it now would
            // hold a Post that may be live (the same exemption as the create-only rules below).
            else if (!createSent && resolution.kind === 'waiting') {
              throw new Error('A hazard in this post is still waiting to send.');
            } else if (!createSent && resolution.kind === 'refused') {
              throw new PermanentFlushError(leg(r, resolution.message));
            }
          }
          refs.push(hazardId !== undefined ? { ...ref, hazardId } : ref);
          if (hazardId !== undefined && !attachHazardIds.includes(hazardId))
            attachHazardIds.push(hazardId);
        }
        r = { ...r, hazardRefs: refs };
        await saveReport(r);
      }
      // The ones they unticked (D655). One still waiting in the hazard queue holds nothing back: the worst
      // is that the report lists a hazard its author did mark there that day.
      const leaveOutHazardIds: string[] = [];
      for (const ref of r.leftOutHazardRefs ?? []) {
        let hazardId = ref.hazardId;
        if (hazardId === undefined && ref.localId !== undefined && effects.resolveHazardId) {
          const resolution = await effects.resolveHazardId(ref.localId);
          if (resolution.kind === 'sent') hazardId = resolution.hazardId;
        }
        if (hazardId !== undefined) leaveOutHazardIds.push(hazardId);
      }
      // The pins a server failure sent on their own (B07) go with the Report as bundled hazards —
      // only those whose sighting it still has. One past the Report's hazard cap, or whose author
      // may no longer post hazards, the server leaves off rather than refusing the Report.
      for (const id of pinsToAttach(r)) if (!attachHazardIds.includes(id)) attachHazardIds.push(id);

      // The create-only rules at flush too (A10 §9.4): a phone that comes back online after a week
      // must not post a stale report, and a draft the sheet never finished must not post half-made.
      // Asked before the uploads, in the words the server would refuse with, so an expired item is
      // surfaced to the skater rather than spending its photos first. A bundled hazard that resolved
      // counts as the observation (D189), as it does on the server.
      //
      // **Not for a draft found in `creating`, nor one that already has its Post id.** That draft's
      // create was already sent once — the ack was lost, or the create went through and a later step
      // (a condition alert) lost signal; its photos are spent, and the server's idempotent
      // short-circuit (D30) is the only thing that can tell "posted at day 6.9, retried at 7.1" from
      // "never posted" — refusing it here would show an error for a post that is live, and invite a
      // second by hand.
      if (!createSent) {
        const refusal = formCreateRefusal(validation.normalized, attachHazardIds.length, now);
        if (refusal !== null) throw new PermanentFlushError(leg(r, refusal));
        // The photo caps (B07), asked as the server asks them, before a photo is spent.
        const photosRefusal = reportPhotosRefusal(r.photos.length);
        if (photosRefusal !== null) throw new PermanentFlushError(leg(r, photosRefusal));
      }

      checked.push({ report: r, input, waterBodyId, attachHazardIds, leaveOutHazardIds });
    }

    if (!createSent) {
      const photosRefusal = postPhotosRefusal(
        checked.reduce((n, { report }) => n + report.photos.length, 0),
      );
      if (photosRefusal !== null) throw new PermanentFlushError(photosRefusal);
    }

    // Pass two — the uploads and the track, each checkpointed; nothing here can refuse the Post,
    // only fail transiently, so a retry resumes from the checkpoint rather than re-spending.
    //
    // **Except a photo limit's refusal, for a Post that files a hazard** (B07-2, D3): nothing may
    // hold a hazard back, so the photos still to go are left out of this create — the draft keeps
    // them, so a create refused after all still sends them later — and the Post goes now. The
    // person hears how many in the result's `notice`.
    //
    // **And every photo still without its row, once the create was sent.** That create went with
    // the photos it had; one sent now would never be attached (the server answers the retry with
    // the Post it already has), so it is left out and counted in the notice, never uploaded.
    const mayPostHazards = postFilesHazard(checked)
      ? ((await effects.canPostHazards?.().catch(() => true)) ?? true)
      : true;
    const holdsHazard = postFilesHazard(checked, mayPostHazards);
    /** The ids of the Report photos left out of this create (`leftOut` is a count of them). */
    const leftOutIds = new Set<string>();
    const prepared: Parameters<PostFlushEffects['createPost']>[0]['reports'] = [];
    for (const { report, input, waterBodyId, attachHazardIds, leaveOutHazardIds } of checked) {
      let r = report;

      // 4. Upload photos, checkpointing each storageId / photoId the instant it lands (so a partial
      //    failure keeps what uploaded and a retry reuses it — the durable form of web's in-memory
      //    recording). A photo with a `photoId` is already fully done from a prior attempt.
      const photoIds: string[] = [];
      for (const photo of r.photos) {
        let p = photo;
        // What an upload built now would send (D478): the gate every photo row passes, a row an
        // earlier attempt made included. The device is asked only for a photo the gate reads it
        // for, once per Report per flush (the phone reads and cleans a whole recording to answer).
        const hides = reportDraftHidesPutIn(r);
        const now = (): RowPlacement =>
          rowPlacementOf(
            sendablePlacement(
              p,
              hides,
              sendNeedsPlacementKnown(p, hides) ? placementKnownOf(r) : undefined,
            ),
            p.caption,
          );
        // A row an attempt made before the create was sent goes with the Post only while it still
        // says what the sheet does: moved, taken off the map, the put-in hidden, the lake or the
        // track changed since, and it is uploaded again with what it says now, never sent as it was.
        if (p.photoId !== undefined && !createSent && !rowStillSays(p, now())) {
          const stale = p.photoId;
          if (p.hazardId === undefined) {
            p = withoutRow(p);
            r = { ...r, photos: replacePhoto(r.photos, p) };
            await saveReport(r);
            await effects.removePhotoRow?.(stale).catch(() => {});
          } else if (leftOutIds.size > 0) {
            leftOutIds.add(p.id);
            continue;
          } else {
            // A hazard has this one. It goes on the report as the sheet has it now, or, when it went
            // with its hazard since, is sent again as any photo is.
            try {
              const row = now();
              const there = (await effects.reuseHazardPhoto?.({ photoId: stale, ...row })) ?? false;
              p = there ? { ...p, rowPlacement: row } : withoutRow(p);
              r = { ...r, photos: replacePhoto(r.photos, p) };
              await saveReport(r);
            } catch (error) {
              if (!holdsHazard || limitRefusalIn(error) === null) throw error;
              leftOutIds.add(p.id);
              continue;
            }
          }
        }
        if (notOnReportYet(p) && (createSent || leftOutIds.size > 0)) {
          // The create went without it, or a limit refused one already (the rest would be refused
          // too): left out, and the draft keeps it in case the create waits after all.
          leftOutIds.add(p.id);
          continue;
        }
        if (p.photoId === undefined) {
          try {
            let fullStorageId = p.fullStorageId;
            if (fullStorageId === undefined) {
              fullStorageId = await effects.uploadPhoto(p.fullUri);
              p = { ...p, fullStorageId };
              r = { ...r, photos: replacePhoto(r.photos, p) };
              await saveReport(r);
            }
            let thumbStorageId = p.thumbStorageId;
            if (thumbStorageId === undefined) {
              thumbStorageId = await effects.uploadPhoto(p.thumbUri);
              p = { ...p, thumbStorageId };
              r = { ...r, photos: replacePhoto(r.photos, p) };
              await saveReport(r);
            }
            // Judged now, against what the device holds now (D478), and recorded beside the row.
            const rowPlacement = now();
            const photoId = await effects.createPhotoRow({
              storageId: fullStorageId,
              thumbStorageId,
              ...rowPlacement,
            });
            p = { ...p, photoId, rowPlacement };
            r = { ...r, photos: replacePhoto(r.photos, p) };
            await saveReport(r);
            photoIds.push(photoId);
          } catch (error) {
            if (!holdsHazard || limitRefusalIn(error) === null) throw error;
            // The checkpoint stands: the half that landed is the draft's, should the create wait.
            leftOutIds.add(p.id);
          }
        } else {
          photoIds.push(p.photoId);
        }
      }

      // 5. Resolve a linked recorded track to its server id (Phase 08). Best-effort by design: a
      //    track that can't be sent must not hold back the report, so a null resolution drops the path.
      let activityId = r.activityId;
      if (activityId === undefined && r.trackDraftId !== undefined && effects.resolveActivityId) {
        activityId = (await effects.resolveActivityId(r.trackDraftId)) ?? undefined;
        if (activityId !== undefined) {
          r = { ...r, activityId };
          await saveReport(r);
        }
      }

      prepared.push({
        ...input,
        waterBodyId,
        idempotencyKey: r.idempotencyKey,
        photoIds,
        ...(activityId !== undefined ? { activityId } : {}),
        ...(attachHazardIds.length > 0 ? { attachHazardIds } : {}),
        ...(leaveOutHazardIds.length > 0 ? { leaveOutHazardIds } : {}),
      });
    }

    // 6. Create the Post — idempotent on the draft's key, so a lost-ack retry returns the same one.
    await save({ status: 'creating' });
    let created: { postId: string; reportIds: string[] };
    try {
      created = await effects.createPost({
        idempotencyKey: d.idempotencyKey,
        ...(d.title !== undefined ? { title: d.title } : {}),
        ...(d.body !== undefined ? { body: d.body } : {}),
        reports: prepared,
      });
    } catch (error) {
      // A limit's refusal is the server's answer, and it says no Post was written: the create
      // dedups on its key before the limit is asked (`createPost`'s order), so a Post that had
      // landed would have come back instead. The draft is not "sent": back to `pending`, editable,
      // and the create-only rules asked again on the retry (B07-2).
      if (limitRefusalIn(error) !== null) await save({ status: 'pending' });
      // A failure inside the server (B07): what was seen goes at once, each Report's pins on their
      // own (a pin already sent is not sent again), and the draft attaches them. The server's
      // transaction rolled back, so no Post landed: the draft is `pending` — saved first, so an app
      // killed while the pins go finds it editable, never "sent". The Post is tried again three
      // times quickly; then a Post with no open water or thin ice still owed the map parks with
      // its words, and one that still owes some keeps trying with a growing gap, as a hazard does
      // (D3), its words announced at the third failure.
      if (classifyFlushError(error) === 'server') {
        const serverFailures = (d.serverFailures ?? 0) + 1;
        await save({ status: 'pending', serverFailures, limitMessage: undefined });
        await sendPinsAlone(mayPostHazards);
        const owesPins =
          mayPostHazards && effects.fileSightingPins !== undefined && postPinState(d).owed > 0;
        const failedAt = effects.clock?.() ?? now;
        const retryAt = owesPins
          ? hazardRetryAt(serverFailures, failedAt)
          : serverRetryAt(serverFailures, failedAt);
        if (retryAt !== null) {
          const words =
            serverFailures >= SERVER_FAILURE_TRIES ? postStillTryingWords(d) : undefined;
          await save({ retryAt, errorMessage: words });
          return {
            ok: false,
            draft: d,
            kind: 'transient',
            message: words ?? SERVER_FAILURE_MESSAGE,
            retryAt,
            ...(serverFailures === SERVER_FAILURE_TRIES && words !== undefined
              ? { announce: words }
              : {}),
          };
        }
        await save({ retryAt: undefined });
        throw new PermanentFlushError(postServerFailureWords(d));
      }
      throw error;
    }
    const { postId, reportIds } = created;
    // The photos left out (above) are not this Post's: the halves that landed are freed, and the
    // same save that records the Post forgets them, so no later step or retry can name a file
    // that is gone (one `uploadPhoto` would otherwise skip, and a photo row would point at).
    const freed: string[] = [];
    let forgot = false;
    const reports = d.reports.map((r) => ({
      ...r,
      photos: r.photos.map((p) => {
        if (!leftOutIds.has(p.id)) return p;
        if (p.photoId !== undefined) {
          // A hazard's own photo that didn't get on the report: it stays the hazard's.
          forgot = true;
          return withoutRow(p);
        }
        if (p.fullStorageId === undefined && p.thumbStorageId === undefined) return p;
        if (p.fullStorageId !== undefined) freed.push(p.fullStorageId);
        if (p.thumbStorageId !== undefined) freed.push(p.thumbStorageId);
        const { fullStorageId: _full, thumbStorageId: _thumb, ...kept } = p;
        return kept;
      }),
    }));
    await save({ postId, reportIds, ...(freed.length > 0 || forgot ? { reports } : {}) });
    for (const id of freed) await effects.removeBlob?.(id).catch(() => {});
    /** The pool's photos a limit left out (step 8): the Post is live, so they don't fail it. */
    let poolLeftOut = 0;

    // 7. The condition alerts (D197 / §7.2), now that each Report has an id to be their provenance.
    //    Checkpointed by reason so a retry files only what is missing. A server refusal on one — a
    //    put-in a moderator hid since — skips it: the Post is live, and a plank nobody can file is
    //    not a reason to show the skater an error for a post that went through. A network failure
    //    throws as transient like any other, and the retry re-enters through the idempotent create.
    if (effects.createAccessAlert) {
      for (const [i, r] of d.reports.entries()) {
        if (r.sheet === undefined) continue;
        const reportId = reportIds[i];
        if (reportId === undefined) continue;
        const filed = new Set(r.filedAccessReasons ?? []);
        for (const filing of accessConditionFilings(r.sheet)) {
          if (filed.has(filing.reason)) continue;
          try {
            await effects.createAccessAlert({
              ...filing,
              reportId,
              idempotencyKey: accessConditionKey(r.idempotencyKey, filing.reason),
            });
          } catch (error) {
            if (retryKindOf(error) === 'transient') throw error;
          }
          filed.add(filing.reason);
          await saveReport({ ...r, filedAccessReasons: [...filed] });
        }
      }
    }

    // 8. The Post's own photos that went to a put-in or a lot (A10-7): uploaded like a Report's,
    //    checkpointed the same way, then attached as an access photo (A06d) — a refusal (the cap, a
    //    launch a moderator hid since) is skipped, as a condition alert's is: the Post is live.
    //    **A limit's refusal here leaves the photo out** (B07-2): the Post is live, so it is never
    //    failed for a launch photo. That photo and the rest of the pool are settled as not sent
    //    (`attachedAccess: false`), the halves that landed freed in the save that forgets them, and
    //    the person told in the notice.
    if (effects.attachAccessPhoto) {
      for (const photo of d.photos ?? []) {
        const target = photo.attachTo;
        if (target === undefined || photo.attachedAccess !== undefined) continue;
        let p = photo;
        const savePool = async (): Promise<void> => {
          await save({ photos: (d.photos ?? []).map((q) => (q.id === p.id ? p : q)) });
        };
        if (poolLeftOut > 0) {
          poolLeftOut += 1;
          p = { ...p, attachedAccess: false };
          await savePool();
          continue;
        }
        // A launch photo's row is never placed (below): one an earlier attempt made placed (a
        // Report's photo the author sent to the launch since) is uploaded again, never attached.
        // A row with no record of what it was made with (an earlier build's) is uploaded again too
        // — that build carried a Report photo's row, placed or not, to the launch — but is never
        // deleted: it may be this launch's already (an attach that landed with its answer lost),
        // and one nothing attaches is the orphan sweep's. A row recorded as placed was made for a
        // Report before the create went out, and a sent Post takes no change, so nothing attached
        // it: deleted.
        // Nor is one a hazard has deleted: the launch's is sent as its own.
        const launchRow = launchRowOf(p);
        if (p.photoId !== undefined && !rowStillSays(p, launchRow)) {
          const stale =
            p.rowPlacement !== undefined && p.hazardId === undefined ? p.photoId : undefined;
          p = withoutRow(p);
          await savePool();
          if (stale !== undefined) await effects.removePhotoRow?.(stale).catch(() => {});
        }
        try {
          if (p.photoId === undefined) {
            let fullStorageId = p.fullStorageId;
            if (fullStorageId === undefined) {
              fullStorageId = await effects.uploadPhoto(p.fullUri);
              p = { ...p, fullStorageId };
              await savePool();
            }
            let thumbStorageId = p.thumbStorageId;
            if (thumbStorageId === undefined) {
              thumbStorageId = await effects.uploadPhoto(p.thumbUri);
              p = { ...p, thumbStorageId };
              await savePool();
            }
            // Never placed and never located: it documents a launch, whose location is the launch's.
            const photoId = await effects.createPhotoRow({
              storageId: fullStorageId,
              thumbStorageId,
              ...launchRow,
            });
            p = { ...p, photoId, rowPlacement: launchRow };
            await savePool();
          }
          try {
            await effects.attachAccessPhoto({ photoId: p.photoId as string, target });
          } catch (error) {
            if (retryKindOf(error) === 'transient') throw error;
          }
          p = { ...p, attachedAccess: true };
          await savePool();
        } catch (error) {
          if (limitRefusalIn(error) === null) throw error;
          poolLeftOut += 1;
          const halves =
            p.photoId === undefined
              ? [p.fullStorageId, p.thumbStorageId].filter((id): id is string => id !== undefined)
              : [];
          if (p.photoId === undefined) {
            const { fullStorageId: _full, thumbStorageId: _thumb, ...kept } = p;
            p = kept;
          }
          p = { ...p, attachedAccess: false };
          await savePool();
          for (const id of halves) await effects.removeBlob?.(id).catch(() => {});
        }
      }
    }

    await save({ status: 'done' });
    // Everything that didn't go: the Report photos left out of the create, and the pool's a limit
    // held at step 8, whichever flush settled them — so a retry still tells the person.
    const leftOut =
      d.reports.reduce((n, r) => n + r.photos.filter((p) => p.photoId === undefined).length, 0) +
      (d.photos ?? []).filter((p) => p.attachTo !== undefined && p.attachedAccess === false).length;
    return {
      ok: true,
      draft: d,
      postId,
      reportIds,
      ...(leftOut > 0 ? { notice: photosLeftOutWords('post', leftOut) } : {}),
    };
  } catch (error) {
    // A server failure anywhere but the create (caught above) is retried as it always was.
    const kind = retryKindOf(error);
    const message = flushErrorMessage(error);
    const refusal = limitRefusalIn(error);
    // Permanent → park in `error` for the user; transient → back to `pending` for the next flush —
    // except a create that was sent and never answered (`creating`, no Post id yet), which stays
    // `creating`: that is the one fact the retry's create-only check above reads to know it must
    // leave the draft to the server's dedup, and resetting it to `pending` would let a lost ack at
    // day 6.9 be refused at day 7.1 for a Post that is already live. Still flushable (`isFlushable`).
    // A limit's refusal waits here too, its words on `limitMessage` and its `retryAt` on the result:
    // each app sets one timer for it, so a held Post goes out when its window clears with the app
    // left open (`heldWakeDelayMs`: the phone's drain in `flushService`, the web sheet's resend in
    // `useResendOnReconnect`).
    // An attempt that ends here sets no server wait, so it clears the last one (B07): a `retryAt`
    // already past would otherwise read as due at once, and the phone's retry timer would drain
    // again with no wait, over and over, while offline or while a limit holds the Post. A limit's
    // window is the limit's own timer (`heldWakeDelayMs`), never the server ladder's.
    const sentUnanswered = d.status === 'creating' && d.postId === undefined;
    await save({
      status: kind === 'permanent' ? 'error' : sentUnanswered ? 'creating' : 'pending',
      errorMessage: kind === 'permanent' ? message : undefined,
      limitMessage: refusal !== null ? refusal.message : undefined,
      retryAt: undefined,
    });
    return { ok: false, draft: d, kind, message, ...(refusal !== null ? { refusal } : {}) };
  }
}

/**
 * The *Waiting to send* line (A10 §9.2) — the promise the queue makes, worded once. `offline` is
 * the one that matters: it has to say that closing the app is fine, because the fear it answers is
 * "if I leave this screen my report is gone".
 */
export const WAITING_TO_SEND_COPY = {
  offline:
    "No signal. Everything here is saved on your phone and sends on its own when you're back in range — it's safe to close the app.",
  online: 'Back online — sending now. Anything that needs attention stays here until you fix it.',
} as const;

/**
 * The *Waiting to send* line for the queue as it stands: offline, the promise; online, a limit's own
 * words while one holds a queued Post (B07-2: it isn't sending now, and says when it can), else
 * "sending now".
 */
export function waitingToSendLine(drafts: readonly PostDraft[], offline: boolean): string {
  if (offline) return WAITING_TO_SEND_COPY.offline;
  const held = drafts.find((d) => isFlushable(d) && d.limitMessage !== undefined);
  return held?.limitMessage ?? WAITING_TO_SEND_COPY.online;
}

/** How long past a window's end the queue waits before trying again: the server's clock is not ours. */
export const HELD_WAKE_SLACK_MS = 5_000;
/** `setTimeout`'s longest delay; a later wake is cut to it and simply runs, and finds the Post still held. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * When a drain should run again on its own for the Posts a limit held (B07-2): the soonest window's
 * end the refusals named, a little after it, so a held Post goes out once its window clears even
 * with the app left open and online, when no reconnect or foreground would start a drain. Null when
 * no refusal names a time (`retryAt: null` is a cost that can never fit; nothing to wait for).
 */
export function heldWakeDelayMs(retryAts: readonly (number | null)[], now: number): number | null {
  const times = retryAts.filter((t): t is number => t !== null);
  if (times.length === 0) return null;
  return Math.min(MAX_TIMER_MS, Math.max(0, Math.min(...times) - now) + HELD_WAKE_SLACK_MS);
}

/** A queued Post's one-line label: its title, else its lakes in the author's order. */
export function postDraftLabel(draft: PostDraft): string {
  if (draft.title) return draft.title;
  const names = draft.reports.map((r) => r.bodyName ?? 'Unknown lake');
  return names.join(' · ');
}
