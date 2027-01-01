/**
 * The open Post sheet on web (A10-5 / §10.3), held outside the route.
 *
 * Same shape as mobile's `sheetStore`, and for the same reason: the console's affordances — the
 * body picker, the hazard form over the map, a tab switch between Reports — must not take the
 * half-written Post with them, and a route component's own state is unmounted by the router.
 * Nothing here decides anything: the pure model (core's `postSheet`) does, and this holds it.
 *
 * **What web adds is the refresh (§10.3).** A Post survives an accidental reload through
 * `localStorage`: the words, the chips, the put-in, every scalar.
 *
 * **Photos come back too, when the browser lets them (B03 §5).** The blobs live in IndexedDB
 * (`sheetPhotos`); what the record holds is where each one was placed. The record is the one source
 * of truth: it is written synchronously, it claims the photos, and the store of blobs is reconciled
 * to that claim — so a blob can never outlive the draft that names it, whichever door the draft left
 * by. `restoreStoredSheet` is the async read a restoring state renders over; when IndexedDB is gone,
 * full, denied or slow it resolves to what `readStoredSheet` has always given, the words without the
 * photos, and `useSheetPhotosLost` is how the sheet says so. The typing is what is expensive to lose,
 * and no storage failure can cost it: the words are in hand before IndexedDB is asked anything.
 *
 * **A sheet belongs to the account that wrote it** (PR #77 review). A browser is shared more often
 * than a phone, and the stored copy outlives a session, so the record carries its owner — the
 * Clerk user `AuthGate` binds (`bindSheetOwner`) — and restores only to that owner. A change of
 * account drops the open sheet; an explicit sign-out (`forgetSheet`) wipes the stored one too. A
 * session that merely lapses keeps it, for the same author to find on signing back in.
 *
 * **It also holds the last failed attempt**, stored beside the sheet: the checkpoints a retry
 * resumes from, and — once the create has gone out (`postCreateSent`) — the lock that keeps the
 * sheet from taking a change the server's idempotent create would silently drop.
 *
 * **And a failed attempt resends itself when the connection returns** (B03 §5, Review 3): a report
 * is a local draft from its first keystroke. The attempt says whether a retry could work
 * (`isFlushable`: a transient failure, not a parked refusal); `resendArmed` says the author still
 * wants what they pressed *Post* on. Any change they make afterward disarms it, as does a restore
 * that lost one of its photos — a half-made edit, or a Post silently missing a photo, must not go
 * out on its own because a network came back. A change the sheet makes itself (`quiet`: a peer
 * suggestion offered, hazard candidates arriving, the fold, the photo pool re-sorting) is not the
 * author writing again, and leaves it armed. A *sent* Post stays armed through both: it cannot
 * change, it may already be live, and only a retry finds out. `resendSheet` is what
 * `useResendOnReconnect` calls; the store runs the send, one at a time, and takes no change while
 * one is in flight. A change made in another tab of the same browser disarms it too
 * (`onStoredElsewhere`): the tabs share the record, not their memory. That includes a sent Post,
 * which this tab would have kept armed — the other tab's copy may predate the lock, so the safe
 * reading is that the author is writing again; *Try again* still resumes the attempt.
 *
 * What does not disarm it: a lost blob that this tab rewrote before *Post* was pressed. The
 * reconcile stores every claimed photo this tab still holds, so a blob the browser dropped comes back
 * on the next change to the set of photos, and a restore after that finds every photo — the Post is
 * still exactly what the author pressed *Post* on. (That change, made after the press, is the author
 * writing again and disarms it on its own.)
 *
 * **A Post a limit held resends itself when its window clears** (B07-2): the refusal names when it
 * can be sent (`retryAt`), the store keeps it beside the attempt (`useSheetHeld`), and the reconnect
 * hook sets one timer for a little after it — the same armed resend, so the same guard: an author who
 * changed the Post since presses *Post* themselves. Without it a refused Post sat in an open, online
 * tab until a reconnect or a reload, however long ago its window had cleared.
 */

import {
  type DraftPhoto,
  editUndone,
  isFlushable,
  type LimitRefusal,
  type PostDraft,
  type PostSheet,
  postCreateSent,
  revivePostDraft,
  revivePostSheet,
} from '@skating/core';
import { useSyncExternalStore } from 'react';
import { gpxIn } from './gpxRuns';
import {
  adoptSheetPhotos,
  readSheetPhotos,
  releaseAllSheetPhotos,
  releaseRestoredPhotosExcept,
  type SheetPhotoClaim,
  syncSheetPhotos,
} from './sheetPhotos';
import {
  releaseAllSheetTracks,
  restoreSheetTracks,
  type SheetTrackClaim,
  syncSheetTracks,
} from './sheetTracks';

const STORAGE_KEY = 'skating.reportSheet.v2';
/** The record as first built carried no owner, so it can never be restored — only removed. */
const LEGACY_STORAGE_KEY = 'skating.reportSheet.v1';

/**
 * How long a stored sheet is worth restoring. Past this it is almost certainly a tab left open
 * over a weekend, and the D199 window would refuse its end time anyway — better to open a fresh
 * sheet than to restore one that cannot post.
 */
const STORED_MAX_AGE_MS = 7 * 24 * 3600_000;

/** What a reload finds: the sheet and the attempt it had failed, if any. */
export interface StoredSheet {
  sheet: PostSheet;
  attempt: PostDraft | null;
  /** Pass this to `setSheet` with the sheet, so a reload keeps a resend the author is owed. */
  resendArmed: boolean;
}

/**
 * Where the open sheet stands on resending: `waiting` — it failed in a way a retry could fix, and
 * goes out when `resendSheet` is next called; `sending` — on its way, the sheet takes no change.
 */
export type SheetResendState = 'none' | 'waiting' | 'sending';

/** What a send function answers — `postSheetOnWeb`'s outcome, without the store importing Convex. */
export type SheetSendOutcome =
  | { kind: 'posted'; postId: string; reportId: string; notice?: string }
  | { kind: 'refused'; message: string; draft: PostDraft; refusal?: LimitRefusal };

/** A Post a limit held: its draft, and when the refusal said it can be sent again. */
export type SheetHeld = { draftId: string; retryAt: number };

/** Runs the send: the sheet as it stands, and the attempt to resume from. */
export type SheetSender = (
  post: PostSheet,
  previous: PostDraft | null,
) => Promise<SheetSendOutcome>;

/**
 * What came of `sendSheet`. `posted`: the sheet is closed and forgotten, the caller says so and goes
 * where it likes — but only when `stillOpen`: a sheet that was no longer the open one when its Post
 * landed (the author closed it and opened another) is already forgotten here, and the caller must
 * not clear or navigate away from what is open now. `refused`: the sheet stands, its attempt
 * updated; a permanent refusal stops waiting (the words are on `attempt.errorMessage` too, for a
 * sheet that was not on screen). `skipped`: nothing was sent — nothing to send, or a send already
 * in flight.
 */
export type SheetSendResult =
  | { kind: 'posted'; postId: string; reportId: string; stillOpen: boolean; notice?: string }
  /** `refusal`: a limit's (B07-2), for a toast in its own words while the sheet keeps the Post. */
  | { kind: 'refused'; message: string; refusal?: LimitRefusal }
  | { kind: 'skipped' };

/** What `restoreStoredSheet` finds: the sheet with its photos back, and how many could not come. */
export interface RestoredSheet extends StoredSheet {
  photosLost: number;
}

/**
 * Where each photo sat when the record was written — the records `serializable` strips off the
 * sheet, so that `sheet` stays what a reader without IndexedDB can use as it stands. Absent when the
 * sheet had no photos, and on every record stored before this field.
 */
interface StoredPhotos {
  reports?: Record<string, DraftPhoto[]>;
  pool?: DraftPhoto[];
}

interface StoredRecord {
  owner: string;
  sheet: PostSheet;
  attempt: PostDraft | null;
  photos?: StoredPhotos;
  resendArmed?: boolean;
}

let current: PostSheet | null = null;
let attempt: PostDraft | null = null;
let owner: string | null = null;
/** When the open sheet last reached `localStorage` — the status bar's "saved in this browser". */
let persistedAt: number | null = null;
/** A photo read is in flight (`restoreStoredSheet`). */
let restoring = false;
let restoreToken = 0;
let restoreInFlight: Promise<RestoredSheet | null> | null = null;

/** The same restore till whoever asked for it has put its sheet up, a moment after it answers. */
let restorePuttingUp: Promise<void> | null = null;
/** What the last restore could not bring back, and for which draft — it says so only on that one. */
let lostPhotos: { draftId: string; count: number } | null = null;
/**
 * A photo on the open sheet that will not survive a reload, for one of two reasons with two different
 * clocks: the record that claims it could not be written, or the blob store refused it. Kept apart so
 * that a reconcile finishing late cannot clear what a failed write has just said.
 */
let recordRefused = false;
let blobsRefused = false;
/** The claim last handed to the blob store, so a keystroke does not reconcile an unchanged set. */
let lastClaim: string | null = null;
let lastTrackClaim: string | null = null;
let swept = false;
/** How many changes the author has made to an open sheet: what's been said of it before one may be over. */
let authorEdits = 0;
/** The author pressed *Post*, it failed in a way a retry could fix, and they have changed nothing. */
let resendArmed = false;
/** When a limit's refusal said the open Post can go again (B07-2): what the held-Post wake waits for. */
let held: SheetHeld | null = null;
/** The send on its way, and which draft it is for: only that draft's sheet is locked by it. */
let sending: { draftId: string } | null = null;
/**
 * Another tab changed this draft's record while its send was on the way (`onStoredElsewhere`): the
 * answer that comes back must not re-arm the resend, nor write this tab's copy over that change.
 */
let changedWhileSending = false;
/** The draft a restore is reading photos for, and whether another tab changed it meanwhile. */
let restoringDraft: string | null = null;
let changedWhileRestoring = false;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => current;
const getAttemptSnapshot = () => attempt;
// SSR has no sheet and no storage; the server renders nothing and the route's door fills it on mount.
const getServerSnapshot = (): null => null;

/** The stored copy, stripped of what cannot survive a reload (the picked files — the Reports' and the pool's). */
function serializable(post: PostSheet): PostSheet {
  const { photos: _pool, ...rest } = post;
  return {
    ...rest,
    reports: post.reports.map((r) => ({ ...r, photos: [] })),
  };
}

/** The photo records on a sheet, by where they sit. `undefined` when there are none. */
function storedPhotos(post: PostSheet): StoredPhotos | undefined {
  const reports: Record<string, DraftPhoto[]> = {};
  for (const r of post.reports) if (r.photos.length > 0) reports[r.id] = r.photos;
  const pool = post.photos ?? [];
  if (Object.keys(reports).length === 0 && pool.length === 0) return undefined;
  return { reports, ...(pool.length > 0 ? { pool } : {}) };
}

/** A stored list of photo records, tolerating whatever a torn or foreign record left there. */
function photoList(value: unknown): DraftPhoto[] {
  if (!Array.isArray(value)) return [];
  return value.filter((p) => typeof (p as DraftPhoto | null)?.id === 'string');
}

/** What the record claims exists in IndexedDB: its photos' blobs, and its Reports' timed tracks. */
type StoredClaim = SheetPhotoClaim & Pick<SheetTrackClaim, 'activityIds'>;

/** What the record claims exists in the blob and track stores. */
function claimOf(record: StoredRecord): StoredClaim {
  const inReports = Object.values(record.photos?.reports ?? {}).flatMap(photoList);
  const reports = Array.isArray(record.sheet.reports) ? record.sheet.reports : [];
  return {
    owner: record.owner,
    draftId: record.sheet.draftId,
    photoIds: [...inReports, ...photoList(record.photos?.pool)].map((p) => p.id),
    activityIds: reports.flatMap((r) => (typeof r?.activityId === 'string' ? [r.activityId] : [])),
  };
}

function photoIdsOf(post: PostSheet): string[] {
  return [...post.reports.flatMap((r) => r.photos), ...(post.photos ?? [])].map((p) => p.id);
}

function onPhotosSynced(everyPhotoStored: boolean): void {
  if (blobsRefused === !everyPhotoStored) return;
  blobsRefused = !everyPhotoStored;
  emit();
}

/**
 * Hand the blob and track stores a claim. The set of photos and of tracks rarely changes; a
 * keystroke must not reconcile either.
 */
function claimStored(claim: StoredClaim | null): void {
  const key =
    claim === null ? '' : JSON.stringify([claim.owner, claim.draftId, [...claim.photoIds].sort()]);
  if (key !== lastClaim) {
    lastClaim = key;
    syncSheetPhotos(claim, onPhotosSynced);
  }
  const trackKey =
    claim === null
      ? ''
      : JSON.stringify([claim.owner, claim.draftId, [...claim.activityIds].sort()]);
  if (trackKey !== lastTrackClaim) {
    lastTrackClaim = trackKey;
    syncSheetTracks(
      claim && { owner: claim.owner, draftId: claim.draftId, activityIds: claim.activityIds },
    );
  }
}

function removeStored(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to do; the next write overwrites it.
  }
}

/** Anything that changes what is stored outdates a read in flight — its result is not to be used. */
function cancelRestore(): void {
  restoreToken++;
  restoreInFlight = null;
  restorePuttingUp = null;
  restoring = false;
  restoringDraft = null;
}

function persist(): void {
  if (typeof window === 'undefined') return;
  cancelRestore();
  // An edit is never restored: the published Report is the durable copy, and a stale draft of it
  // restored over a later edit would silently undo someone else's save. A new report left for later
  // is not the edit's to take, so the record (and its photos) stays as it is (D503).
  if (current?.mode.kind === 'edit') {
    persistedAt = null;
    recordRefused = false;
    return;
  }
  if (current === null) {
    persistedAt = null;
    recordRefused = false;
    removeStored();
    claimStored(null);
    return;
  }
  // A sheet with no signed-in author to file it under is not written down for the next one.
  if (owner === null) {
    persistedAt = null;
    return;
  }
  const photos = storedPhotos(current);
  const record: StoredRecord = {
    owner,
    sheet: serializable(current),
    attempt,
    ...(photos !== undefined ? { photos } : {}),
    ...(resendArmed ? { resendArmed } : {}),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    persistedAt = Date.now();
    recordRefused = false;
    claimStored(claimOf(record));
  } catch {
    // A full or disabled store costs the restore, never the sheet in front of the author. The
    // blobs stay matched to whatever record did survive, and these photos were never claimed.
    const survivor = readRecord();
    claimStored(survivor && claimOf(survivor));
    recordRefused = photos !== undefined;
    // Whatever was stored before isn't this: nothing may say the draft is kept.
    persistedAt = null;
  }
}

/** The record as stored, if it has the shape of one — whoever's it is and however old. */
function readRecord(): StoredRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseRecord(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

/** A record's stored text, if it has the shape of one — `readRecord`'s check, on any copy of it. */
function parseRecord(raw: string | null): StoredRecord | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredRecord> | null;
    const sheet = parsed?.sheet;
    if (
      typeof parsed?.owner !== 'string' ||
      typeof sheet?.draftId !== 'string' ||
      !Array.isArray(sheet.reports) ||
      sheet.reports.length === 0
    ) {
      return null;
    }
    return parsed as StoredRecord;
  } catch {
    return null;
  }
}

function isExpired(record: StoredRecord, now: number): boolean {
  return now - record.sheet.openedAtMs > STORED_MAX_AGE_MS;
}

/** A stored resend, given how many photos this read could not bring back. */
function staysArmed(record: StoredRecord, attempt: PostDraft | null, photosLost: number): boolean {
  return record.resendArmed === true && (photosLost === 0 || postCreateSent(attempt));
}

/**
 * The record's sheet and attempt, as this build reads them. A sheet an earlier build stored carries
 * that build's fields (D210 renamed one); every reader indexes this build's, so the record is
 * revived before anything reads it. `null` when it cannot be.
 */
function wordsOf(record: StoredRecord): StoredSheet | null {
  try {
    const stored = record.attempt;
    const attempt = stored?.id === record.sheet.draftId ? revivePostDraft(stored) : null;
    return {
      sheet: revivePostSheet(record.sheet),
      attempt,
      resendArmed: staysArmed(record, attempt, claimOf(record).photoIds.length),
    };
  } catch {
    return null;
  }
}

/**
 * The page's first look at the blob store, once per load: whatever a closed tab left that no live
 * record names — a sign-out whose delete never ran, a draft that expired while nobody was here.
 * The words of an expired draft stay where they are, inert (`readStoredSheet` refuses them).
 */
function sweepOnce(): void {
  if (swept || typeof window === 'undefined') return;
  swept = true;
  const record = readRecord();
  claimStored(record !== null && !isExpired(record, Date.now()) ? claimOf(record) : null);
}

/**
 * The account the sheet belongs to — `AuthGate` calls this with Clerk's user id, `null` when
 * signed out. A change drops the open sheet and its photos from memory (it was the last account's),
 * and leaves the stored one to the owner check in `readStoredSheet`.
 */
export function bindSheetOwner(next: string | null): void {
  sweepOnce();
  if (next === owner) return;
  owner = next;
  // The ownerless record the first build wrote is nobody's to restore; it goes on the first bind.
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // A disabled store holds nothing to remove.
    }
  }
  // A photo read started for the last account is not for this one, and what it held goes too.
  cancelRestore();
  current = null;
  attempt = null;
  resendArmed = false;
  persistedAt = null;
  lostPhotos = null;
  recordRefused = false;
  blobsRefused = false;
  releaseAllSheetPhotos();
  releaseAllSheetTracks();
  emit();
}

/** The sheet a reload left behind for the bound owner, if it is recent enough to be worth restoring. */
export function readStoredSheet(now: number): StoredSheet | null {
  if (owner === null) return null;
  const record = readRecord();
  if (record === null || record.owner !== owner || isExpired(record, now)) return null;
  return wordsOf(record);
}

async function runRestore(now: number): Promise<RestoredSheet | null> {
  if (owner === null) return null;
  const record = readRecord();
  // Nothing readable stored: nothing can claim a blob. Another account's record is left alone — it
  // is that author's until something overwrites it — but it is not this one's to read.
  if (record === null) {
    claimStored(null);
    return null;
  }
  if (record.owner !== owner) return null;
  if (isExpired(record, now)) {
    removeStored();
    claimStored(null);
    return null;
  }
  // The words first, and they are final: nothing that happens in IndexedDB below can take them.
  const words = wordsOf(record);
  if (words === null) {
    claimStored(null);
    return null;
  }
  const claim = claimOf(record);
  // The timed tracks come back beside the words, never in their way: the photos placed along them
  // already are, and one added after places when they land (D478).
  if (claim.activityIds.length > 0) {
    void restoreSheetTracks({
      owner: claim.owner,
      draftId: claim.draftId,
      activityIds: claim.activityIds,
    });
  }
  // No photos to read, none to lose: the words' own answer on the resend stands.
  if (claim.photoIds.length === 0) return { ...words, photosLost: 0 };

  const token = ++restoreToken;
  restoring = true;
  restoringDraft = record.sheet.draftId;
  changedWhileRestoring = false;
  emit();
  const rows = await readSheetPhotos(claim);
  // The sheet, the account or the store moved on while this read: it answers nobody now.
  if (token !== restoreToken) return null;
  restoringDraft = null;
  // Another tab changed this draft while the photos were read: the words still come back, but what
  // the record said about resending is no longer the author's last word (`onStoredElsewhere`).
  const changedElsewhere = changedWhileRestoring;
  adoptSheetPhotos(rows);

  const found = new Set(rows.map((row) => row.photoId));
  const kept = (list: unknown) => photoList(list).filter((p) => found.has(p.id));
  const pool = kept(record.photos?.pool);
  const sheet: PostSheet = {
    ...words.sheet,
    reports: words.sheet.reports.map((r) => ({
      ...r,
      photos: kept(record.photos?.reports?.[r.id]),
    })),
    ...(pool.length > 0 ? { photos: pool } : {}),
  };
  const photosLost = claim.photoIds.length - photoIdsOf(sheet).length;
  lostPhotos = photosLost > 0 ? { draftId: sheet.draftId, count: photosLost } : null;
  restoring = false;
  emit();
  return {
    ...words,
    sheet,
    photosLost,
    resendArmed: !changedElsewhere && staysArmed(record, words.attempt, photosLost),
  };
}

/**
 * `readStoredSheet` with the photos back: the same gate, and the same shape for the route to check
 * against its door and hand to `setSheet`. Every IndexedDB failure resolves to the words alone with
 * `photosLost` counting what did not come, and `useSheetRestoring` is true for as long as it waits.
 *
 * `null` means nothing restored *for this call*: nothing stored, not this account's, expired, or
 * outdated by a sheet being set while it read. Concurrent calls share one read — a remounting effect
 * must not have its first call answered "nothing" and open a door over the real draft.
 */
export function restoreStoredSheet(now: number): Promise<RestoredSheet | null> {
  if (restoreInFlight !== null) return restoreInFlight;
  const flight: Promise<RestoredSheet | null> = runRestore(now).finally(() => {
    if (restoreInFlight === flight) restoreInFlight = null;
  });
  restoreInFlight = flight;
  const up: Promise<void> = flight
    .catch(() => null)
    .then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    .then(() => {
      if (restorePuttingUp === up) restorePuttingUp = null;
    });
  restorePuttingUp = up;
  return flight;
}

/** Forget the stored copy — after a Post lands, or when the author starts over. */
export function clearStoredSheet(): void {
  removeStored();
  claimStored(null);
}

/** The new reports their author threw away in this tab, by draft. */
const thrownAway = new Set<string>();

/**
 * The author is done with the open sheet: it goes, and its photos. A new report is gone from storage
 * too, and what was still on its way to it (a file, a skate) has nobody to hear of it (`isWanted`).
 * A draft that isn't the stored one, an edit or one another tab has replaced, leaves that one be.
 */
export function throwSheetAway(): void {
  const thrown = current;
  releaseAllSheetPhotos();
  releaseAllSheetTracks();
  if (thrown !== null && thrown.mode.kind !== 'edit') thrownAway.add(thrown.draftId);
  setSheet(null);
}

/**
 * Whether anyone is waiting on what comes in for this draft: not once its author threw it away, nor
 * for whoever is here now when `by` has signed out.
 */
export function isWanted(draftId: string, by: string | null): boolean {
  return owner === by && !thrownAway.has(draftId);
}

/**
 * Forget the sheet everywhere — memory, its photos, storage. The explicit sign-out's half: the
 * author is leaving this browser, and what they were writing leaves with them.
 */
export function forgetSheet(): void {
  cancelRestore();
  current = null;
  attempt = null;
  resendArmed = false;
  persistedAt = null;
  lostPhotos = null;
  recordRefused = false;
  blobsRefused = false;
  releaseAllSheetPhotos();
  releaseAllSheetTracks();
  removeStored();
  claimStored(null);
  emit();
}

/**
 * Whether what's stored goes when this sheet does. Not for an edit, which is never stored, nor when
 * another tab has since stored a draft of its own: there's one record, and it's that one's.
 */
function holdsRecord(sheet: PostSheet): boolean {
  if (sheet.mode.kind === 'edit') return false;
  const stored = readRecord()?.sheet.draftId;
  return stored === undefined || stored === sheet.draftId;
}

/**
 * The author said to keep the open draft: stored again if another tab took its place, or its copy,
 * meanwhile. `false` when it couldn't be, and there's nothing kept to promise.
 */
export function keepSheet(): boolean {
  if (current !== null && readRecord()?.sheet.draftId !== current.draftId) {
    // The other tab's claim took this draft's photos and tracks with it: claimed again too.
    lastClaim = null;
    lastTrackClaim = null;
    persist();
    emit();
  }
  return persistedAt !== null;
}

/**
 * Replace the open sheet (or close it). The attempt goes with it: a new sheet starts with none, a
 * restored one brings the one it was stored with — and, if it passes `armed` from the restore, the
 * resend it was owed. Off by default: nothing goes out on its own unless a caller asked for that.
 */
export function setSheet(
  next: PostSheet | null,
  nextAttempt: PostDraft | null = null,
  armed = false,
): void {
  // Put up again, from another tab's copy say: what comes in for it is wanted again.
  if (next !== null) thrownAway.delete(next.draftId);
  const storedStays = next === null && current !== null && !holdsRecord(current);
  current = next;
  attempt = next === null ? null : nextAttempt;
  resendArmed = armed && canResend(current, attempt);
  // A restore this door turned down brought back photos no sheet is using.
  releaseRestoredPhotosExcept(next === null ? [] : photoIdsOf(next));
  if (storedStays) {
    cancelRestore();
    persistedAt = null;
    recordRefused = false;
  } else persist();
  emit();
}

/**
 * Advance the open sheet through a pure update. A no-op when nothing is open — and when the open
 * Post has been sent (`postCreateSent`): the retry resends what went, so a change here would be
 * shown to the author and then silently dropped by the server's idempotent create. Likewise while a
 * send is on its way: what lands is what went, and a closing sheet would take the change with it.
 *
 * A change this takes disarms a resend: the author is writing again, and *Post* is theirs to press.
 * Unless it is `quiet` — the sheet's own doing (the same flag `updateReport` takes to leave `dirty`
 * alone), which the author did not make and so cannot be half of an edit.
 */
export function updateSheet(
  update: (post: PostSheet) => PostSheet,
  opts: { quiet?: boolean } = {},
): void {
  if (current === null || postCreateSent(attempt) || sending?.draftId === current.draftId) return;
  const next = update(current);
  if (next === current) return;
  current = editUndone(current, next);
  if (opts.quiet !== true) {
    resendArmed = false;
    authorEdits++;
  }
  persist();
  emit();
}

/** A count that moves with each change the author makes, and never for the sheet's own (`quiet`). */
export const getAuthorEdits = (): number => authorEdits;

/** What came of a change to a draft that may not be on screen (`updateDraft`). */
export type DraftChange = 'changed' | 'gone' | 'unsaved';

/**
 * Change a draft that may not be the open sheet any more: what a file read for it brings, however
 * long that took. An open one is changed as `updateSheet` changes it. One an edit has taken the
 * screen from is changed where it waits, in the stored record, so it's there when the author comes
 * back to it. A restore or a send of it under way is waited out first: either would undo the change,
 * or miss it.
 *
 * `gone`, and `update` not called, when the draft can't take a change: thrown away, posted, sent
 * and waiting on its answer (`postCreateSent`), or another account's by now. `unsaved` when it's
 * there, and the browser wouldn't store the change.
 */
export async function updateDraft(
  draftId: string,
  update: (post: PostSheet) => PostSheet,
): Promise<DraftChange> {
  const by = owner;
  const settling = settledDraft(draftId);
  if (settling !== null) await settling;
  if (owner !== by) return 'gone';
  if (current?.draftId !== draftId) return updateStored(draftId, update);
  if (postCreateSent(attempt)) return 'gone';
  updateSheet(update);
  return 'changed';
}

/**
 * Once no restore, and no send of this draft, is under way: either would undo a change, or miss it.
 * `null` when there's nothing to wait for, so a change to the open draft is made at once.
 */
function settledDraft(draftId: string): Promise<void> | null {
  if (restorePuttingUp === null && sending?.draftId !== draftId) return null;
  return (async () => {
    for (;;) {
      if (restorePuttingUp !== null) await restorePuttingUp;
      else if (sending?.draftId === draftId) {
        await new Promise<void>((resolve) => {
          const stop = subscribe(() => {
            stop();
            resolve();
          });
        });
      } else break;
    }
  })();
}

/**
 * Something for this draft has to be given again, so *Post* is the author's to press: a resend it's
 * owed would go without it. Wherever the draft is by now, and only when it's owed one: another tab's
 * copy is not to be written over for nothing. A sent Post keeps its own: only a retry finds out.
 */
export async function disarmDraft(draftId: string): Promise<void> {
  const by = owner;
  const settling = settledDraft(draftId);
  if (settling !== null) await settling;
  if (owner !== by) return;
  if (current?.draftId === draftId) {
    if (!postCreateSent(attempt)) disarmResend();
  } else if (readRecord()?.resendArmed === true) {
    updateStored(draftId, (post) => ({ ...post }));
  }
}

/** `updateDraft` for the draft in the stored record: the same record, changed. */
function updateStored(draftId: string, update: (post: PostSheet) => PostSheet): DraftChange {
  const record = readRecord();
  if (
    record === null ||
    record.owner !== owner ||
    record.sheet.draftId !== draftId ||
    isExpired(record, Date.now())
  ) {
    return 'gone';
  }
  const words = wordsOf(record);
  if (words === null || postCreateSent(words.attempt)) return 'gone';
  // With its photo records back in place, so a change that moves or un-places one is kept.
  const pool = photoList(record.photos?.pool);
  const post: PostSheet = {
    ...words.sheet,
    reports: words.sheet.reports.map((r) => ({
      ...r,
      photos: photoList(record.photos?.reports?.[r.id]),
    })),
    ...(pool.length > 0 ? { photos: pool } : {}),
  };
  const next = update(post);
  if (next === post) return 'changed';
  const photos = storedPhotos(next);
  // No `resendArmed`: a change, so *Post* is the author's to press, as in `updateSheet`.
  const changed: StoredRecord = {
    owner: record.owner,
    sheet: serializable(next),
    attempt: record.attempt,
    ...(photos !== undefined ? { photos } : {}),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(changed));
  } catch {
    return 'unsaved';
  }
  claimStored(claimOf(changed));
  return 'changed';
}

/**
 * Record the attempt a failed *Post* returned (or clear it), so the retry resumes from it. A
 * checkpoint the send writes on its way (`webPostDeps.persist`) after another tab changed this draft
 * is kept the way the send's own answer is (`keepAfterElsewhere`): it must not re-arm the resend.
 */
export function setSheetAttempt(next: PostDraft | null): void {
  if (current === null) return;
  if (changedWhileSending && sending?.draftId === current.draftId) keepAfterElsewhere(next);
  else recordAttempt(next, true);
}

/**
 * An attempt for a draft another tab changed while its send was out: kept here for the author's next
 * *Post*, the resend left disarmed. A create that went out must still reach the record — the Post may
 * be live, and a reload has to find it locked — but short of that the record stays as the other tab
 * wrote it.
 */
function keepAfterElsewhere(next: PostDraft | null): void {
  if (postCreateSent(next)) {
    recordAttempt(next, false);
    return;
  }
  attempt = next;
  resendArmed = false;
  emit();
}

/** Record the open sheet's attempt; `mayArm` false keeps the resend disarmed whatever it says. */
function recordAttempt(next: PostDraft | null, mayArm: boolean): void {
  attempt = next;
  resendArmed = mayArm && canResend(current, attempt);
  persist();
  emit();
}

/**
 * Another tab of this browser changed the stored record. Tabs share the record but not their memory,
 * so a resend armed here stays armed only while the record agrees: the author changing this draft in
 * the other tab (its record no longer armed), throwing it away or posting it there (the record gone),
 * or another account writing (its owner not this one) means what this tab holds is no longer what
 * they last pressed *Post* on. Another draft of the same author's, started in the other tab, is not a
 * change to this one and leaves it alone. Disarming sends nothing, and the record stays as the other
 * tab wrote it: rewriting it from here would undo the change that disarmed it. A send already on its
 * way when the change lands is told too, so the answer it brings back does not re-arm it
 * (`sendSheet`).
 */
function onStoredElsewhere(event: StorageEvent): void {
  // `null` is the other tab clearing the whole store.
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  // What the other tab wrote, not what the store holds now: a write of this tab's own that landed
  // before the event arrived would hide the change. A clear carries no value; the store says.
  const record = event.key === null ? readRecord() : parseRecord(event.newValue);
  const changes = (draftId: string) =>
    record === null ||
    record.owner !== owner ||
    (record.sheet.draftId === draftId && record.resendArmed !== true);
  // A restore still reading photos answers with what the record said when it started; it must not
  // hand back a resend the author has since taken back.
  if (restoringDraft !== null && changes(restoringDraft)) changedWhileRestoring = true;
  if (current === null) return;
  const inFlight = sending?.draftId === current.draftId;
  if ((!resendArmed && !inFlight) || !changes(current.draftId)) return;
  if (inFlight) changedWhileSending = true;
  if (!resendArmed) return;
  resendArmed = false;
  emit();
}

if (typeof window !== 'undefined') window.addEventListener('storage', onStoredElsewhere);

/** Could a retry of this attempt work? A parked refusal cannot, and an edit is never resent. */
function canResend(post: PostSheet | null, failed: PostDraft | null): boolean {
  return post?.mode.kind === 'create' && failed !== null && isFlushable(failed);
}

/**
 * Send the open sheet, one send at a time, recording what came of it. A create sheet only: an edit
 * has no attempt to resume (`saveSheetEditOnWeb`). Never rejects — a send that throws is a refusal,
 * and the attempt it would have replaced stands. A sheet or account that changed while it was out is
 * left alone: the answer was about the sheet that went.
 */
export async function sendSheet(send: SheetSender): Promise<SheetSendResult> {
  if (current === null || current.mode.kind === 'edit' || sending !== null) {
    return { kind: 'skipped' };
  }
  const post = current;
  sending = { draftId: post.draftId };
  changedWhileSending = false;
  emit();
  let outcome: SheetSendOutcome;
  try {
    outcome = await send(post, attempt);
  } catch (error) {
    sending = null;
    emit();
    return { kind: 'refused', message: error instanceof Error ? error.message : String(error) };
  }
  sending = null;
  const stillOpen = current?.draftId === post.draftId;
  const changedElsewhere = changedWhileSending;
  changedWhileSending = false;
  if (outcome.kind === 'posted') {
    if (stillOpen) {
      releaseAllSheetPhotos();
      releaseAllSheetTracks();
      setSheet(null);
    } else {
      // Not on screen any more (an account change, say), but it is live now: its stored copy must
      // not come back to the author as a draft of something already posted.
      if (readRecord()?.sheet.draftId === post.draftId) clearStoredSheet();
      emit();
    }
    return {
      kind: 'posted',
      postId: outcome.postId,
      reportId: outcome.reportId,
      stillOpen,
      ...(outcome.notice !== undefined ? { notice: outcome.notice } : {}),
    };
  }
  if (!stillOpen) emit();
  else if (changedElsewhere) keepAfterElsewhere(outcome.draft);
  else {
    // A fresh object for each refusal, so a wake that is refused again sets its timer again.
    const retryAt = outcome.refusal?.retryAt ?? null;
    held = retryAt === null ? null : { draftId: post.draftId, retryAt };
    setSheetAttempt(outcome.draft);
  }
  return {
    kind: 'refused',
    message: outcome.message,
    ...(outcome.refusal !== undefined ? { refusal: outcome.refusal } : {}),
  };
}

/**
 * The connection is back: send the sheet if it is waiting, and do nothing if not. Call this on the
 * way **into** online, and once after a restore — not from an effect on the resend state, or a
 * server that keeps failing transiently while online becomes a loop.
 *
 * Files given to the Post since come first, as they do before a pressed *Post*. A track that lands is
 * a change, so it's the author's to post by then; a Post whose files were all refused still goes
 * (unless one has to be given again, `disarmDraft`), if the sheet is on screen by then (`onScreen`): a resend that lands is one the author sees land.
 */
export async function resendSheet(
  send: SheetSender,
  onScreen: () => boolean = () => true,
): Promise<SheetSendResult> {
  const draftId = current?.draftId;
  if (draftId === undefined || getSheetResend() !== 'waiting') return { kind: 'skipped' };
  const files = gpxIn(draftId);
  if (files !== null) {
    await files;
    if (!onScreen() || current?.draftId !== draftId || getSheetResend() !== 'waiting')
      return { kind: 'skipped' };
  }
  return await sendSheet(send);
}

/** The author took the open sheet up again without changing it: *Post* is theirs to press, as after a change. */
export function disarmResend(): void {
  if (!resendArmed) return;
  resendArmed = false;
  persist();
  emit();
}

/** Where the open sheet stands on resending, read outside React. */
export function getSheetResend(): SheetResendState {
  if (current === null) return 'none';
  if (sending?.draftId === current.draftId) return 'sending';
  return resendArmed ? 'waiting' : 'none';
}

const getServerResend = (): SheetResendState => 'none';

/**
 * The open Post a limit held, while a resend is still owed it: `null` once it went, was changed or
 * closed, or the refusal named no time (a cost that can never fit has nothing to wait for).
 */
export function getSheetHeld(): SheetHeld | null {
  return held !== null && resendArmed && current?.draftId === held.draftId ? held : null;
}

const getServerHeld = (): SheetHeld | null => null;

/** Subscribe to the open Post a limit held (the wake's timer). */
export function useSheetHeld(): SheetHeld | null {
  return useSyncExternalStore(subscribe, getSheetHeld, getServerHeld);
}

/** Subscribe to where the open sheet stands on resending. */
export function useSheetResend(): SheetResendState {
  return useSyncExternalStore(subscribe, getSheetResend, getServerResend);
}

/** The account the sheet belongs to now, read outside React. */
export function getSheetOwner(): string | null {
  return owner;
}

/** The open sheet, read outside React. */
export function getSheet(): PostSheet | null {
  return current;
}

/** The open sheet's last failed attempt, read outside React. */
export function getSheetAttempt(): PostDraft | null {
  return attempt;
}

/** Subscribe to the open sheet. */
export function useSheet(): PostSheet | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Subscribe to the open sheet's last failed attempt. */
export function useSheetAttempt(): PostDraft | null {
  return useSyncExternalStore(subscribe, getAttemptSnapshot, getServerSnapshot);
}

const getPersistedAt = () => persistedAt;
const getServerPersistedAt = (): number | null => null;

/** When the open sheet last reached storage, or `null` when it has not (an edit never does). */
export function usePersistedAt(): number | null {
  return useSyncExternalStore(subscribe, getPersistedAt, getServerPersistedAt);
}

const getRestoring = () => restoring;
const getServerRestoring = () => false;

/** A restore is reading the photos back; the words arrive with them. */
export function useSheetRestoring(): boolean {
  return useSyncExternalStore(subscribe, getRestoring, getServerRestoring);
}

const getPhotosLost = () =>
  lostPhotos?.draftId === current?.draftId ? (lostPhotos?.count ?? 0) : 0;
const getServerPhotosLost = () => 0;

/** How many of the open sheet's photos the restore could not bring back — the sheet says so. */
export function useSheetPhotosLost(): number {
  return useSyncExternalStore(subscribe, getPhotosLost, getServerPhotosLost);
}

/** The author has seen it: the sheet stops saying its photos were lost. */
export function dismissSheetPhotosLost(): void {
  if (lostPhotos === null) return;
  lostPhotos = null;
  emit();
}

const getPhotosNotKept = () => current !== null && (recordRefused || blobsRefused);
const getServerPhotosNotKept = () => false;

/**
 * Storage refused a photo on the open sheet (quota, a private window). It is still here and still
 * posts; it will not be here after a reload. Cleared when a later change gets every photo stored.
 */
export function useSheetPhotosNotKept(): boolean {
  return useSyncExternalStore(subscribe, getPhotosNotKept, getServerPhotosNotKept);
}

/** Test seam: forget the open sheet and its owner without touching storage — a reload, in effect. */
export function resetSheetStoreForTests(): void {
  cancelRestore();
  current = null;
  attempt = null;
  resendArmed = false;
  held = null;
  sending = null;
  changedWhileSending = false;
  restoringDraft = null;
  changedWhileRestoring = false;
  owner = null;
  persistedAt = null;
  lostPhotos = null;
  recordRefused = false;
  blobsRefused = false;
  lastClaim = null;
  lastTrackClaim = null;
  swept = false;
  thrownAway.clear();
  listeners.clear();
}
