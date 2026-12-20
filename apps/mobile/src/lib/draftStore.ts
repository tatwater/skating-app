/**
 * Persistent store for the offline draft queue (Phase 02a §6.2; Posts since A10 §9.1) — the
 * `expo-sqlite` glue behind the pure `@skating/core` draft-queue logic. Each draft is stored as a JSON blob (it's a nested, reopenable
 * record) plus a few queryable columns. `saveDraft` is the `persist` effect the core `flushDraft`
 * calls after every checkpoint, so an interrupted flush always leaves a resumable draft on disk.
 * Untested native glue (like `photoPipeline`); the queue *logic* is tested in `@skating/core`.
 */

import {
  CONFIRMATION_VOTE_KIND,
  type HazardQueueItem,
  type LegacyReportDraft,
  type PassedTrackPoint,
  type PostDraft,
  type PostSheet,
  postDraftFromLegacy,
  type QueuedTrack,
  revivePostDraft,
  type TrackPoint,
} from '@skating/core';
import * as SQLite from 'expo-sqlite';
import { getSheet } from './sheetStore';

/**
 * The queue is one table with a `kind` discriminator (Phase 09a offline), not a table per kind.
 *
 * They share a status machine, a flush loop and a retry contract, so splitting them would mean
 * keeping three copies of that in sync — and the flush has to drain them in **capture order**
 * anyway, which is trivial in one table and fiddly across three.
 */
/** What a report draft was before A10 §9.1 made the Post the unit; only the migration reads it. */
const KIND_REPORT = 'report';
const KIND_POST = 'post';
const HAZARD_KINDS = ['hazard', CONFIRMATION_VOTE_KIND] as const;
const KIND_TRACK = 'track';
/**
 * What a queued confirmation was called before A08 renamed it (see `CONFIRMATION_VOTE_KIND` in core
 * for why). Only `ensureSchema` reads this, to rewrite rows a device queued under the old name.
 */
const LEGACY_CONFIRMATION_KIND = 'hazard_confirmation';

/**
 * The subset of `expo-sqlite`'s sync API this store uses. Factored out so `ensureSchema` — the one
 * piece here that touches *existing on-device user data* (the `kind` migration) — can be exercised
 * against a real SQLite engine in a unit test, which the rest of this native glue can't be.
 */
export interface SqliteLike {
  execSync(source: string): void;
  runSync(source: string, params: (string | number | null)[]): unknown;
  getAllSync<T>(source: string, params: (string | number | null)[]): T[];
  getFirstSync<T>(source: string, params: (string | number | null)[]): T | null;
}

/**
 * Create the table if missing and run the two `kind` migrations.
 *
 * Installs from before Phase 09a have the table without `kind`. Adding the column with a default is
 * what makes the migration a no-op for the drafts already sitting on those devices — they're reports,
 * and they keep being reports (the `NOT NULL DEFAULT 'report'` backfills every existing row). Guarded
 * by a column check because `ADD COLUMN` throws on a rerun. Pure w.r.t. the injected db so it's tested.
 *
 * The second migration (A08) renames a queued confirmation's kind from `hazard_confirmation` to
 * `confirmation_vote`. The kind is stored **twice** — as the queryable column and inside the JSON
 * blob the flush deserializes — so both are rewritten, in one statement each, and only for rows still
 * carrying the old name (a rerun matches nothing). A confirmation cast on the ice and left in the queue
 * across the app update is exactly the row this exists for: without it the flush would never select it,
 * and the vote would sit there forever, unsent and unlisted.
 *
 * The third backfills `form.showPutIn` on report drafts saved before the put-in switch existed
 * (2026-09-20). `ReportFormState.showPutIn` is a required boolean and the form renders it as-is, so
 * a draft with no field at all drew the switch *off* while `buildReportInput` (which reads only an
 * explicit `false` as the opt-out) went on publishing the put-in — the one place the switch could
 * say one thing and the report do the other. Filled in on disk, once, with the field's own default
 * (shown), so every reader stays a plain `JSON.parse`.
 *
 * The fourth (A10 §9.1) lifts every `report` row into the one-Report **Post** draft it is
 * (`postDraftFromLegacy`), under the `post` kind, keeping its id, key, status and clock. Row by row
 * in JS rather than in SQL, because the blob is restructured, not patched; a rerun finds no `report`
 * rows. A draft queued on the ice the day before the update flushes as a Post after it, with the
 * same key, so a lost ack from before still replays to the report it made.
 */
export function ensureSchema(db: SqliteLike): void {
  db.execSync(
    `CREATE TABLE IF NOT EXISTS report_drafts (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      data TEXT NOT NULL
    )`,
  );
  const columns = db.getAllSync<{ name: string }>('PRAGMA table_info(report_drafts)', []);
  if (!columns.some((c) => c.name === 'kind')) {
    db.execSync(`ALTER TABLE report_drafts ADD COLUMN kind TEXT NOT NULL DEFAULT '${KIND_REPORT}'`);
  }
  // `json_set` keeps the rest of the blob byte-for-byte; the column and the blob move together so a
  // row can't end up selectable under the new name but deserialized under the old one.
  db.runSync(
    `UPDATE report_drafts
       SET kind = ?, data = json_set(data, '$.kind', ?)
     WHERE kind = ?`,
    [CONFIRMATION_VOTE_KIND, CONFIRMATION_VOTE_KIND, LEGACY_CONFIRMATION_KIND],
  );
  // `json('true')`, not the string 'true': the form reads a boolean. `json_type` is NULL only when the
  // path is absent, so a draft that already carries an explicit choice — either way — is untouched.
  db.runSync(
    `UPDATE report_drafts
       SET data = json_set(data, '$.form.showPutIn', json('true'))
     WHERE kind = ? AND json_type(data, '$.form.showPutIn') IS NULL`,
    [KIND_REPORT],
  );
  for (const row of db.getAllSync<{ data: string }>(
    'SELECT data FROM report_drafts WHERE kind = ?',
    [KIND_REPORT],
  )) {
    const post = postDraftFromLegacy(JSON.parse(row.data) as LegacyReportDraft);
    db.runSync(
      `UPDATE report_drafts SET kind = ?, status = ?, updatedAt = ?, data = ? WHERE id = ?`,
      [KIND_POST, post.status, post.updatedAt, JSON.stringify(post), post.id],
    );
  }
  // An imported GPX's timed points (D478): their own table, beside the queue rather than in it —
  // nothing flushes them; they are only what places a photo along an imported track.
  db.execSync(
    `CREATE TABLE IF NOT EXISTS imported_tracks (
      activityId TEXT PRIMARY KEY,
      points TEXT NOT NULL,
      storedAt INTEGER NOT NULL
    )`,
  );
}

/**
 * Hold an imported GPX's timed points under the activity its import made (D478) — what a photo
 * added later places along, as a local recording's are. Kept on the phone and never sent: the
 * server keeps the line and its two ends, no time on any point between. Fewer than two points is
 * no track to place along (a file whose times name no zone gives none, `planGpxImport`): whatever
 * was held for that activity goes.
 */
export function writeImportedTrack(
  db: SqliteLike,
  activityId: string,
  points: readonly TrackPoint[],
  now: number,
): void {
  if (points.length < 2) {
    db.runSync('DELETE FROM imported_tracks WHERE activityId = ?', [activityId]);
    return;
  }
  const stored: PassedTrackPoint[] = points.map((p) => ({
    lat: p.lat,
    lng: p.lng,
    timestamp: p.t,
  }));
  db.runSync(
    `INSERT INTO imported_tracks (activityId, points, storedAt) VALUES (?, ?, ?)
     ON CONFLICT(activityId) DO UPDATE SET points = excluded.points, storedAt = excluded.storedAt`,
    [activityId, JSON.stringify(stored), now],
  );
}

/** The timed points held for an imported activity, or `null` when the phone holds none. */
export function readImportedTrack(db: SqliteLike, activityId: string): PassedTrackPoint[] | null {
  const row = db.getFirstSync<{ points: string }>(
    'SELECT points FROM imported_tracks WHERE activityId = ?',
    [activityId],
  );
  return row ? (JSON.parse(row.points) as PassedTrackPoint[]) : null;
}

/**
 * Drop every held import no Report still links — the one rule for how long the points stay: as
 * long as a saved draft or the open sheet names the activity. Returns how many went.
 */
export function pruneImportedTracksIn(db: SqliteLike, keep: ReadonlySet<string>): number {
  const rows = db.getAllSync<{ activityId: string }>('SELECT activityId FROM imported_tracks', []);
  let gone = 0;
  for (const { activityId } of rows) {
    if (keep.has(activityId)) continue;
    db.runSync('DELETE FROM imported_tracks WHERE activityId = ?', [activityId]);
    gone += 1;
  }
  return gone;
}

/** The activities the saved drafts and the open sheet link — what `pruneImportedTracksIn` keeps. */
export function linkedActivityIds(
  drafts: readonly PostDraft[],
  open: PostSheet | null,
): Set<string> {
  const ids = new Set<string>();
  for (const d of drafts) for (const r of d.reports) if (r.activityId) ids.add(r.activityId);
  for (const r of open?.reports ?? []) if (r.activityId) ids.add(r.activityId);
  return ids;
}

/** All **Post** drafts, oldest first — the read half of `listDrafts`, factored out to test alongside
 *  `ensureSchema` (a migrated pre-Phase-09a row, lifted to a Post, must still come back here). Each
 *  is revived (`revivePostDraft`): a sheet saved by an earlier build carries its fields, not ours. */
export function readPostDrafts(db: SqliteLike): PostDraft[] {
  return db
    .getAllSync<{ data: string }>(
      'SELECT data FROM report_drafts WHERE kind = ? ORDER BY createdAt ASC',
      [KIND_POST],
    )
    .map((r) => revivePostDraft(JSON.parse(r.data) as PostDraft));
}

let db: SQLite.SQLiteDatabase | null = null;
function getDb(): SQLite.SQLiteDatabase {
  if (db === null) {
    const opened = SQLite.openDatabaseSync('skating-drafts.db');
    ensureSchema(opened);
    db = opened;
    // Imports a draft no longer links — a sheet closed unsaved, a crash — go when the app opens.
    // Best-effort: a held import is a convenience, never a reason the queue won't open.
    try {
      pruneImportedTracksIn(opened, linkedActivityIds(readPostDrafts(opened), getSheet()));
    } catch {
      // Left for the next prune.
    }
  }
  return db;
}

function upsert(
  kind: string,
  row: { id: string; status: string; createdAt: number; updatedAt: number },
  record: unknown,
): void {
  getDb().runSync(
    `INSERT INTO report_drafts (id, kind, status, createdAt, updatedAt, data)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status, updatedAt = excluded.updatedAt, data = excluded.data`,
    [row.id, kind, row.status, row.createdAt, row.updatedAt, JSON.stringify(record)],
  );
}

/** Upsert a Post draft (the `persist` effect). Whole record serialized; status/timestamps kept queryable. */
export function saveDraft(draft: PostDraft): void {
  upsert(KIND_POST, draft, draft);
}

/**
 * All **Post** drafts, oldest first (capture order — the flush work list order).
 *
 * Deliberately kind-filtered: the drafts list screen and the post flush both mean Posts by
 * "drafts", and a hazard silently appearing in either would be a bug rather than a feature.
 */
export function listDrafts(): PostDraft[] {
  return readPostDrafts(getDb());
}

export function getDraft(id: string): PostDraft | null {
  const row = getDb().getFirstSync<{ data: string }>(
    'SELECT data FROM report_drafts WHERE id = ? AND kind = ?',
    [id, KIND_POST],
  );
  return row ? revivePostDraft(JSON.parse(row.data) as PostDraft) : null;
}

export function deleteDraft(id: string): void {
  getDb().runSync('DELETE FROM report_drafts WHERE id = ?', [id]);
  // Sent or discarded: an import only this draft linked goes with it.
  pruneImportedTracks();
}

/** Hold an import's timed points (`writeImportedTrack`), and drop any import nothing links now. */
export function saveImportedTrack(activityId: string, points: readonly TrackPoint[]): void {
  const d = getDb();
  const keep = linkedActivityIds(readPostDrafts(d), getSheet());
  keep.add(activityId);
  pruneImportedTracksIn(d, keep);
  writeImportedTrack(d, activityId, points, Date.now());
}

/** The held points for an import, or `null` — none held, or a read that failed (no placement). */
export function getImportedTrack(activityId: string): PassedTrackPoint[] | null {
  try {
    return readImportedTrack(getDb(), activityId);
  } catch {
    return null;
  }
}

/** Drop every held import no saved draft or open sheet links. Best-effort, like the open's. */
export function pruneImportedTracks(): void {
  try {
    const d = getDb();
    pruneImportedTracksIn(d, linkedActivityIds(readPostDrafts(d), getSheet()));
  } catch {
    // Left for the next prune.
  }
}

/** Upsert a queued hazard or confirmation (Phase 09a offline) — the hazard `persist` effect. */
export function saveHazardItem(item: HazardQueueItem): void {
  upsert(item.kind, item, item);
}

/** Every queued hazard + confirmation, oldest first — the read half of `listHazardItems`, factored
 *  out so the A08 kind rename is tested against a real engine the same way the column migration is. */
export function readHazardItems(db: SqliteLike): HazardQueueItem[] {
  return db
    .getAllSync<{ data: string }>(
      `SELECT data FROM report_drafts WHERE kind IN (${HAZARD_KINDS.map(() => '?').join(',')})
       ORDER BY createdAt ASC`,
      [...HAZARD_KINDS],
    )
    .map((r) => JSON.parse(r.data) as HazardQueueItem);
}

/** Every queued hazard + confirmation, oldest first. */
export function listHazardItems(): HazardQueueItem[] {
  return readHazardItems(getDb());
}

export function getHazardItem(id: string): HazardQueueItem | null {
  const row = getDb().getFirstSync<{ data: string }>(
    `SELECT data FROM report_drafts WHERE id = ? AND kind IN (${HAZARD_KINDS.map(() => '?').join(',')})`,
    [id, ...HAZARD_KINDS],
  );
  return row ? (JSON.parse(row.data) as HazardQueueItem) : null;
}

export function deleteHazardItem(id: string): void {
  getDb().runSync('DELETE FROM report_drafts WHERE id = ?', [id]);
}

/**
 * Upsert a recorded track (Phase 08) — the recorder's `persist` effect.
 *
 * Called **during** recording, not only at stop: a three-hour skate is the one artifact a user cannot
 * recreate, so the buffer is checkpointed to disk as it grows. The whole point array is re-serialized
 * each time, which is why the recorder batches its saves rather than writing per fix.
 */
export function saveTrack(track: QueuedTrack): void {
  upsert(KIND_TRACK, track, track);
}

/** Every recorded track on the device, oldest first — including still-recording ones. */
export function listTracks(): QueuedTrack[] {
  return getDb()
    .getAllSync<{ data: string }>(
      'SELECT data FROM report_drafts WHERE kind = ? ORDER BY createdAt ASC',
      [KIND_TRACK],
    )
    .map((r) => JSON.parse(r.data) as QueuedTrack);
}

export function getTrack(id: string): QueuedTrack | null {
  const row = getDb().getFirstSync<{ data: string }>(
    'SELECT data FROM report_drafts WHERE id = ? AND kind = ?',
    [id, KIND_TRACK],
  );
  return row ? (JSON.parse(row.data) as QueuedTrack) : null;
}

export function deleteTrack(id: string): void {
  getDb().runSync('DELETE FROM report_drafts WHERE id = ?', [id]);
}

/**
 * The session left running when the app was killed mid-recording, if any.
 *
 * On launch the recorder adopts it rather than starting fresh — otherwise a crash on the ice would
 * silently split one skate into two, or lose it entirely. There should be at most one; if a bug ever
 * leaves several, the newest wins and the others are still flushable on their own.
 */
export function findUnfinishedTrack(): QueuedTrack | null {
  const unfinished = listTracks().filter((t) => !t.finished);
  return unfinished.at(-1) ?? null;
}
