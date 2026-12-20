import { DatabaseSync } from 'node:sqlite';
import {
  emptySheet,
  type LegacyReportDraft,
  openPostSheet,
  type PostDraft,
  selectedValues,
} from '@skating/core';
import { describe, expect, it, vi } from 'vitest';

// `draftStore` imports `expo-sqlite` at module load (→ react-native, which Vitest can't transform).
// We only exercise its db-injectable pure functions, so stub the native module out entirely; the real
// `openDatabaseSync` is never reached in these tests.
vi.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    throw new Error('expo-sqlite is not available under test');
  },
}));

import {
  ensureSchema,
  linkedActivityIds,
  pruneImportedTracksIn,
  readHazardItems,
  readImportedTrack,
  readPostDrafts,
  type SqliteLike,
  writeImportedTrack,
} from './draftStore';

/**
 * Covers the one part of `draftStore` that touches *existing on-device user data*: the `kind`
 * migration (`ALTER TABLE … ADD COLUMN kind NOT NULL DEFAULT 'report'`) that runs the first time a
 * pre-Phase-09a install opens the app. A bug there would strand or drop real queued drafts, so it gets
 * coverage even though the rest of this file is untestable native glue.
 *
 * The store is written against a small `SqliteLike` interface; here we back it with Node's built-in
 * SQLite so the migration runs against a *real* engine (same SQL semantics as `expo-sqlite`), not a
 * hand-rolled fake that would just re-encode the behavior under test.
 */
function adapt(db: DatabaseSync): SqliteLike {
  return {
    execSync: (sql) => {
      db.exec(sql);
    },
    runSync: (sql, params) => db.prepare(sql).run(...params),
    getAllSync: <T>(sql: string, params: (string | number | null)[] = []) =>
      db.prepare(sql).all(...params) as T[],
    getFirstSync: <T>(sql: string, params: (string | number | null)[]) =>
      (db.prepare(sql).get(...params) ?? null) as T | null,
  };
}

function reportDraft(id: string, createdAt: number): LegacyReportDraft {
  return {
    id,
    idempotencyKey: `key-${id}`,
    status: 'pending',
    bodyName: `Lake ${id}`,
    form: {} as LegacyReportDraft['form'],
    photos: [],
    createdAt,
    updatedAt: createdAt,
  };
}

/** Insert a row into the *pre-migration* table shape (no `kind` column), as an old install would. */
function insertLegacyRow(db: DatabaseSync, draft: LegacyReportDraft): void {
  db.prepare(
    'INSERT INTO report_drafts (id, status, createdAt, updatedAt, data) VALUES (?, ?, ?, ?, ?)',
  ).run(draft.id, draft.status, draft.createdAt, draft.updatedAt, JSON.stringify(draft));
}

describe('draftStore kind migration', () => {
  it('backfills existing report drafts and still lists them after the migration', () => {
    const raw = new DatabaseSync(':memory:');
    // The exact schema a pre-Phase-09a device carries — no `kind` column.
    raw.exec(
      `CREATE TABLE report_drafts (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        data TEXT NOT NULL
      )`,
    );
    insertLegacyRow(raw, reportDraft('b', 2000));
    insertLegacyRow(raw, reportDraft('a', 1000));

    const db = adapt(raw);
    ensureSchema(db);

    // Migration is what makes the pre-existing rows readable through the kind-filtered query —
    // first as `report` rows, then lifted to the one-Report `post` each of them is (A10 §9.1).
    const drafts = readPostDrafts(db);
    expect(drafts.map((d) => d.id)).toEqual(['a', 'b']); // oldest first (capture order)
    expect(drafts[0]).toMatchObject({ kind: 'post', idempotencyKey: 'key-a', status: 'pending' });
    expect(drafts[0]?.reports).toHaveLength(1);
    expect(drafts[0]?.reports[0]).toMatchObject({
      id: 'a',
      idempotencyKey: 'key-a',
      bodyName: 'Lake a',
    });

    // Every backfilled row is now a post, so none was lost to the filter and none is still a report.
    const kinds = raw.prepare('SELECT kind FROM report_drafts').all() as { kind: string }[];
    expect(kinds).toEqual([{ kind: 'post' }, { kind: 'post' }]);

    raw.close();
  });

  it('renames a queued confirmation from the pre-A08 kind, in the column and the blob alike', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    // A vote cast on the ice under the old build and left waiting for signal across the update.
    const legacy = {
      kind: 'hazard_confirmation',
      id: 'v1',
      status: 'pending',
      hazardId: 'h1',
      verdict: 'still_there',
      via: 'proximity_alert',
      observedAt: 4000,
      createdAt: 4000,
      updatedAt: 4000,
    };
    raw
      .prepare(
        'INSERT INTO report_drafts (id, kind, status, createdAt, updatedAt, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        legacy.id,
        legacy.kind,
        legacy.status,
        legacy.createdAt,
        legacy.updatedAt,
        JSON.stringify(legacy),
      );
    // A row already on the new name must come through untouched.
    const current = {
      ...legacy,
      kind: 'confirmation_vote',
      id: 'v2',
      createdAt: 5000,
      updatedAt: 5000,
    };
    raw
      .prepare(
        'INSERT INTO report_drafts (id, kind, status, createdAt, updatedAt, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        current.id,
        current.kind,
        current.status,
        current.createdAt,
        current.updatedAt,
        JSON.stringify(current),
      );

    ensureSchema(db); // the rename runs on every open; this is the one that matters

    const items = readHazardItems(db);
    expect(items.map((i) => [i.id, i.kind])).toEqual([
      ['v1', 'confirmation_vote'],
      ['v2', 'confirmation_vote'],
    ]);
    // The blob's other fields survived `json_set` — the vote is still the vote that was cast.
    expect(items[0]).toMatchObject({ hazardId: 'h1', verdict: 'still_there', observedAt: 4000 });
    const kinds = raw.prepare('SELECT kind FROM report_drafts ORDER BY createdAt').all() as {
      kind: string;
    }[];
    expect(kinds).toEqual([{ kind: 'confirmation_vote' }, { kind: 'confirmation_vote' }]);

    raw.close();
  });

  it('backfills form.showPutIn on drafts saved before the switch existed, and only on those', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    // A draft from before 2026-09-20: the form has no `showPutIn` at all. The switch must read as
    // *shown* — the same default the stored report field has — not render as off.
    insertLegacyRow(raw, reportDraft('old', 1000));
    // Two drafts saved after: each carries an explicit choice that the backfill must not overwrite.
    const opted = reportDraft('hidden', 2000);
    opted.form = { showPutIn: false } as LegacyReportDraft['form'];
    insertLegacyRow(raw, opted);
    const shown = reportDraft('shown', 3000);
    shown.form = { showPutIn: true } as LegacyReportDraft['form'];
    insertLegacyRow(raw, shown);

    ensureSchema(db); // the backfill runs on every open; this is the one that matters

    const byId = Object.fromEntries(
      readPostDrafts(db).map((d) => [d.id, d.reports[0]?.form?.showPutIn]),
    );
    expect(byId).toEqual({ old: true, hidden: false, shown: true });
    // A real boolean in the blob, not the string 'true' — the form reads it as one.
    expect(typeof byId.old).toBe('boolean');

    raw.close();
  });

  it('revives a Post draft whose sheet an earlier build saved, keeping its sighting (D210)', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    // Queued on the ice under the pre-D210 build: the single-select `sighting`, no `sightings`.
    const { sightings: _absent, ...fields } = emptySheet(1000, 'wb1').fields;
    const sheet = {
      ...emptySheet(1000, 'wb1'),
      fields: {
        ...fields,
        sighting: { chips: [{ key: 'open', value: 'open', tier: 'solid' }], multi: false },
      },
    };
    const post = {
      kind: 'post',
      id: 'p1',
      idempotencyKey: 'key-p1',
      status: 'pending',
      reports: [{ id: 'r1', idempotencyKey: 'rk1', sheet, photos: [] }],
      createdAt: 1000,
      updatedAt: 1000,
    };
    raw
      .prepare(
        'INSERT INTO report_drafts (id, kind, status, createdAt, updatedAt, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(post.id, post.kind, post.status, post.createdAt, post.updatedAt, JSON.stringify(post));

    const revived = readPostDrafts(db)[0]?.reports[0]?.sheet;
    expect(revived && selectedValues(revived, 'sightings')).toEqual([{ type: 'open' }]);

    raw.close();
  });

  it('keeps who left a photo off the map through a save and a reopen (D478)', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    const byApp = {
      id: 'a',
      fullUri: 'a:full',
      thumbUri: 'a:thumb',
      coord: { lat: 43.64, lng: -72.13 },
      placeOnMap: false,
      unplacedByApp: true as const,
    };
    // Taken off by an earlier build's chip: no mark, no `off`, its coordinate kept.
    const earlier = {
      id: 'e',
      fullUri: 'e:full',
      thumbUri: 'e:thumb',
      coord: byApp.coord,
      placeOnMap: false,
    };
    const post = {
      kind: 'post',
      id: 'p1',
      idempotencyKey: 'key-p1',
      status: 'draft',
      reports: [
        {
          id: 'r1',
          idempotencyKey: 'rk1',
          sheet: emptySheet(1000, 'wb1'),
          photos: [byApp, earlier],
        },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    };
    raw
      .prepare(
        'INSERT INTO report_drafts (id, kind, status, createdAt, updatedAt, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(post.id, post.kind, post.status, post.createdAt, post.updatedAt, JSON.stringify(post));

    const photos = readPostDrafts(db)[0]?.reports[0]?.photos;
    expect(photos).toEqual([byApp, earlier]);
    expect(photos?.[1]).not.toHaveProperty('unplacedByApp');

    raw.close();
  });

  it('is idempotent — a second run neither throws nor re-adds the column', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db); // fresh install: creates the table already carrying `kind`
    expect(() => ensureSchema(db)).not.toThrow();

    // A row inserted without an explicit kind takes the column default (`report`) and is lifted to
    // a post on the next open, so it lists.
    insertLegacyRow(raw, reportDraft('c', 3000));
    ensureSchema(db);
    expect(readPostDrafts(db).map((d) => d.id)).toEqual(['c']);

    raw.close();
  });
});

describe('an imported GPX’s timed points, held on the phone (D478)', () => {
  const points = [
    { lat: 44.5, lng: -73.2, t: 1000, elevation: 30 },
    { lat: 44.501, lng: -73.2, t: 61_000, accuracy: 5 },
  ];

  it('keeps each point’s place and instant, and nothing else, under the activity', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    writeImportedTrack(db, 'act1', points, 5);
    expect(readImportedTrack(db, 'act1')).toEqual([
      { lat: 44.5, lng: -73.2, timestamp: 1000 },
      { lat: 44.501, lng: -73.2, timestamp: 61_000 },
    ]);
    expect(readImportedTrack(db, 'other')).toBeNull();
    // A second import over the first replaces it.
    writeImportedTrack(db, 'act1', [...points].reverse(), 6);
    expect(readImportedTrack(db, 'act1')?.[0]?.timestamp).toBe(61_000);
    raw.close();
  });

  it('holds nothing for fewer than two points, and drops what was held', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    writeImportedTrack(db, 'act1', points, 5);
    writeImportedTrack(db, 'act1', points.slice(0, 1), 6);
    expect(readImportedTrack(db, 'act1')).toBeNull();
    writeImportedTrack(db, 'act2', [], 7);
    expect(readImportedTrack(db, 'act2')).toBeNull();
    raw.close();
  });

  it('keeps an import while a saved draft or the open sheet links it, and drops it after', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    for (const id of ['saved', 'open', 'gone']) writeImportedTrack(db, id, points, 1);
    const draft = {
      kind: 'post',
      id: 'd1',
      reports: [{ activityId: 'saved' }, {}],
    } as unknown as PostDraft;
    const open = openPostSheet('activity', { activityId: 'open' }, 0, () => 'x');
    const keep = linkedActivityIds([draft], open);
    expect([...keep].sort()).toEqual(['open', 'saved']);
    expect(pruneImportedTracksIn(db, keep)).toBe(1);
    expect(readImportedTrack(db, 'gone')).toBeNull();
    expect(readImportedTrack(db, 'saved')).not.toBeNull();
    expect(readImportedTrack(db, 'open')).not.toBeNull();
    // The draft sent and the sheet closed: nothing links either.
    expect(pruneImportedTracksIn(db, linkedActivityIds([], null))).toBe(2);
    raw.close();
  });

  it('adds its table to an existing install without touching the queue, and reruns cleanly', () => {
    const raw = new DatabaseSync(':memory:');
    const db = adapt(raw);
    ensureSchema(db);
    writeImportedTrack(db, 'act1', points, 1);
    ensureSchema(db);
    expect(readImportedTrack(db, 'act1')).not.toBeNull();
    expect(readPostDrafts(db)).toEqual([]);
    raw.close();
  });
});
