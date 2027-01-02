import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  flushPost,
  type PostDraft,
  type PostFlushEffects,
  reportDraftHidesPutIn,
  reportDraftPlacementIds,
} from './draftQueue';
import { haversineMeters, type LatLng } from './geometry';
import { photoSpotWithheld } from './photo';
import { openPostSheet, placeAlongTracks, reportCandidate, toPostDraft } from './postSheet';
import { emptyReportForm } from './reportForm';
import { PUT_IN_CLIP_M } from './track';
import {
  asTaken,
  candidateFromKnown,
  heldOff,
  hiddenPutInPlacement,
  ownLocation,
  type PlacementKnown,
  placementKnownFor,
  placeOnReportLake,
  putOnTheMap,
  type RowPlacement,
  rowPlacementOf,
  rowStillSays,
  sendablePlacement,
  spotRule,
  takenOffTheMap,
  unplacedByTheApp,
  withoutRow,
  withoutTrackPlacement,
  withUploadsOf,
} from './trackPlacement';

/**
 * The hidden put-in fails closed (D58, D478; Review 10): a photo the track placed is a pin on the
 * skate, and on a Report that hides its put-in the device sends one only when it has just judged
 * it again against the trimmed track. Anything it can't judge right now — no outline, no track, no
 * zone for a zone-less clock — goes unplaced in the sheet and without a coordinate in the upload.
 */

const NOW = Date.UTC(2026, 0, 10, 22);
const ZONE = 'America/New_York';
const crystal: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.16, 43.63],
      [-72.11, 43.63],
      [-72.11, 43.65],
      [-72.16, 43.65],
      [-72.16, 43.63],
    ],
  ],
};
// 81 fixes 10 s apart heading east along 43.64, ~20 m apart: ~1.6 km, all well on the water.
const T = Date.parse('2026-01-10T19:00:00Z');
const track = Array.from({ length: 81 }, (_, i) => ({
  lat: 43.64,
  lng: -72.145 + i * 0.00025,
  timestamp: T + i * 10_000,
}));
const cum = [0];
for (let i = 1; i < track.length; i++) {
  cum.push((cum[i - 1] as number) + haversineMeters(track[i - 1] as LatLng, track[i] as LatLng));
}
const TOTAL = cum.at(-1) as number;
/** Along the track from the start, for a point on it (the track runs due east). */
const alongOf = (c: LatLng) => haversineMeters(track[0] as LatLng, { lat: 43.64, lng: c.lng });
/** Where the track was at `ms`, as a stale placement made with the put-in shown would sit. */
const trackAt = (ms: number): LatLng => {
  const f = (ms - T) / 10_000;
  return { lat: 43.64, lng: -72.145 + f * 0.00025 };
};
/** The wall clock at Crystal (UTC−5) for an instant. */
const wallAt = (ms: number) => new Date(ms - 5 * 3_600_000).toISOString().slice(0, 19);

const photo = (id: string, over: Partial<DraftPhoto> = {}): DraftPhoto => ({
  id,
  fullUri: `${id}:full`,
  thumbUri: `${id}:thumb`,
  placeOnMap: false,
  ...over,
});
/** A photo the track placed at `ms` (exact, or by its wall clock), sitting where the track was. */
const placed = (id: string, ms: number, wall = false): DraftPhoto =>
  photo(id, {
    takenAtMs: ms,
    ...(wall ? { takenAtWall: wallAt(ms) } : { takenAtExact: true as const }),
    coord: trackAt(ms),
    placeOnMap: true,
    placement: 'track',
  });
const all: PlacementKnown = { polygon: crystal, track, timeZone: ZONE };

describe('hiddenPutInPlacement — the sheet’s side', () => {
  const early = placed('early', T + 40_000); // ~80 m from the launch
  const mid = placed('mid', T + 400_000);
  const cand = (known: PlacementKnown, hides = true) => candidateFromKnown('r', known, hides);

  it('unplaces a track placement the device can’t judge, whatever piece is missing', () => {
    for (const known of [
      { track, timeZone: ZONE },
      { polygon: crystal, timeZone: ZONE },
      {},
    ] as PlacementKnown[]) {
      const off = hiddenPutInPlacement(mid, true, cand(known));
      expect(off).toMatchObject({ placeOnMap: false });
      expect(off?.coord).toBeUndefined();
      expect(off?.placement).toBeUndefined();
    }
    // A wall clock with no zone for it can't be judged either; an exact time can.
    const wall = placed('w', T + 400_000, true);
    expect(hiddenPutInPlacement(wall, true, cand({ polygon: crystal, track }))?.placeOnMap).toBe(
      false,
    );
    expect(hiddenPutInPlacement(mid, true, cand({ polygon: crystal, track }))).toBeUndefined();
    expect(hiddenPutInPlacement(mid, true, undefined)?.placeOnMap).toBe(false);
  });

  it('judges a track placement again against the trim when it can', () => {
    expect(hiddenPutInPlacement(early, true, cand(all))).toMatchObject({ placeOnMap: false });
    expect(hiddenPutInPlacement(mid, true, cand(all))).toBeUndefined();
    // A stale coordinate is corrected to where the trimmed track puts it.
    const moved = hiddenPutInPlacement({ ...mid, coord: trackAt(T) }, true, cand(all));
    expect(moved?.placement).toBe('track');
    expect(moved?.coord?.lng).toBeCloseTo(trackAt(T + 400_000).lng, 6);
  });

  it('never touches a hand placement, an own location, an off, or a Report showing its put-in', () => {
    const hand = { ...early, placement: 'hand' as const };
    const own = photo('own', { coord: trackAt(T + 20_000), placeOnMap: true });
    const off = { ...early, placement: 'off' as const, placeOnMap: false };
    for (const p of [hand, own, off])
      expect(hiddenPutInPlacement(p, true, cand({}))).toBeUndefined();
    expect(hiddenPutInPlacement(early, false, cand({}, false))).toBeUndefined();
  });

  it('marks what it unplaces as the app’s, and never judges an unmarked unplaced one into a place', () => {
    expect(hiddenPutInPlacement(early, true, cand(all))).toMatchObject({ unplacedByApp: true });
    expect(hiddenPutInPlacement(mid, true, cand({}))).toMatchObject({ unplacedByApp: true });
    // A track placement unplaced with no mark (no build writes one; held off all the same): its
    // track point goes, nothing places it, and it gains no mark.
    const unmarked = { ...mid, placeOnMap: false };
    for (const known of [all, {}] as PlacementKnown[]) {
      const next = hiddenPutInPlacement(unmarked, true, cand(known));
      expect(next).toMatchObject({ placeOnMap: false });
      expect(next?.coord).toBeUndefined();
      expect(next && heldOff(next)).toBe(true);
    }
    // Marked (a lake change took it off), it is judged again and placed off the trim.
    const marked = { ...mid, placeOnMap: false, unplacedByApp: true as const };
    const back = hiddenPutInPlacement(marked, true, cand(all));
    expect(back).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(back).not.toHaveProperty('unplacedByApp');
  });

  it('runs on a Report whose outline never arrived, and on an edit', () => {
    const post = openPostSheet(
      'activity',
      { waterBodyId: 'c', activityId: 'a', showPutIn: false },
      NOW,
      () => 'x',
    );
    const r = post.reports[0];
    if (!r) throw new Error('no report');
    const withPhotos = { ...post, reports: [{ ...r, photos: [mid] }] };
    // No outline at all: the ordinary pass skips the Report, the hidden put-in's rule does not.
    const noOutline = reportCandidate(withPhotos.reports[0] as typeof r, { track });
    const closed = placeAlongTracks(withPhotos, [noOutline]);
    expect(closed.reports[0]?.photos[0]).toMatchObject({ placeOnMap: false });
    const edit = { ...withPhotos, mode: { kind: 'edit' as const, reportId: 'rep' } };
    expect(placeAlongTracks(edit, [noOutline]).reports[0]?.photos[0]?.placeOnMap).toBe(false);
    // A Report the caller didn't name is left alone (the phone passes one Report at a time).
    expect(placeAlongTracks(withPhotos, [])).toBe(withPhotos);
  });
});

describe('sendablePlacement — what an upload may carry', () => {
  it('sends a track placement on a hidden put-in only when judged again now', () => {
    expect(sendablePlacement(placed('m', T + 400_000), true, all)).toMatchObject({
      placeOnMap: true,
    });
    expect(sendablePlacement(placed('e', T + 40_000), true, all)).toEqual({ placeOnMap: false });
    expect(sendablePlacement(placed('m', T + 400_000), true, undefined)).toEqual({
      placeOnMap: false,
    });
    expect(
      sendablePlacement(placed('m', T + 400_000), true, { polygon: crystal, track }),
    ).toMatchObject({ placeOnMap: true });
    expect(
      sendablePlacement(placed('w', T + 400_000, true), true, { polygon: crystal, track }),
    ).toEqual({ placeOnMap: false });
  });

  it('leaves everything else as the author left it', () => {
    const e = placed('e', T + 40_000);
    expect(sendablePlacement(e, false, undefined)).toEqual({ placeOnMap: true, coord: e.coord });
    const hand = { ...e, placement: 'hand' as const, spotPicked: true as const };
    expect(sendablePlacement(hand, true, undefined)).toEqual({
      placeOnMap: true,
      coord: e.coord,
      placedByHand: true,
    });
    const bare = photo('b');
    expect(sendablePlacement(bare, true, undefined)).toEqual({ placeOnMap: false });
  });

  it('sends a track placement the sheet shows unplaced as unplaced, never re-judged into a pin', () => {
    // A lake change (`setReportBody` on the web) unplaces it and keeps the placement underneath.
    const changed = { ...placed('m', T + 400_000), placeOnMap: false };
    expect(sendablePlacement(changed, true, all)).toEqual({ placeOnMap: false });
    expect(sendablePlacement(changed, false, all)).toEqual({
      placeOnMap: false,
      coord: changed.coord,
    });
  });

  it('reads a queued Report’s ids and its put-in switch from either shape', () => {
    const post = openPostSheet(
      'activity',
      { waterBodyId: 'c', activityId: 'a', showPutIn: false },
      NOW,
      () => 'x',
    );
    const draft = toPostDraft(post, 'pending', NOW);
    const r = draft.reports[0];
    if (!r) throw new Error('no report');
    expect(reportDraftHidesPutIn(r)).toBe(true);
    expect(reportDraftPlacementIds(r)).toEqual({ waterBodyId: 'c', activityId: 'a' });
    const form = createReportDraft({
      id: 'f',
      idempotencyKey: 'k',
      form: emptyReportForm(NOW, { showPutIn: false }),
      waterBodyId: 'w',
      trackDraftId: 't',
    });
    expect(reportDraftHidesPutIn(form)).toBe(true);
    expect(reportDraftPlacementIds(form)).toEqual({ waterBodyId: 'w', trackDraftId: 't' });
    expect(reportDraftHidesPutIn({ ...form, form: emptyReportForm(NOW) })).toBe(false);
    expect(
      placementKnownFor(
        { waterBodyId: 'c', trackDraftId: 't' },
        { outlines: { c: crystal }, tracks: { t: track }, zones: {} },
      ),
    ).toEqual({ polygon: crystal, track });
  });
});

/** Flush one queued Post and return the photo rows it created. */
async function rowsOf(
  photos: DraftPhoto[],
  showPutIn: boolean,
  known: PlacementKnown | undefined | PostFlushEffects['placementKnown'],
  reportCount = 1,
): Promise<Parameters<PostFlushEffects['createPhotoRow']>[0][]> {
  const rows: Parameters<PostFlushEffects['createPhotoRow']>[0][] = [];
  let n = 0;
  const draft = createPostDraft({
    id: 'd',
    idempotencyKey: 'k',
    now: NOW,
    reports: Array.from({ length: reportCount }, (_, ri) => ({
      ...createReportDraft({
        id: `r${ri}`,
        idempotencyKey: `rk${ri}`,
        form: {
          ...emptyReportForm(NOW, { showPutIn }),
          skateQuality: 'good',
          iceTypes: ['black_ice'],
        },
        waterBodyId: 'c',
        photos: photos.map((p) => ({ ...p, id: `${p.id}-${ri}` })),
      }),
      activityId: 'a',
    })),
  });
  const result = await flushPost(
    draft,
    {
      resolveBody: async () => 'c',
      uploadPhoto: async (uri) => `s-${uri}`,
      createPhotoRow: async (input) => {
        rows.push(input);
        return `p${n++}`;
      },
      createPost: async (input) => ({ postId: 'post', reportIds: input.reports.map(() => 'rep') }),
      persist: async () => {},
      ...(typeof known === 'function'
        ? { placementKnown: known }
        : known !== undefined
          ? { placementKnown: () => known }
          : {}),
    },
    NOW,
  );
  expect(result.ok).toBe(true);
  return rows;
}

describe('the flush sends a coordinate only as judged at that moment (both apps’ creates)', () => {
  it('web: a GPX placed a photo 80 m from the launch; the reload lost the track; put-in hidden', async () => {
    const early = placed('early', T + 40_000);
    // The sheet still says placed (the reload's restore failed, so nothing re-judged it).
    const rows = await rowsOf([early], false, { polygon: crystal, timeZone: ZONE });
    expect(rows).toEqual([expect.objectContaining({ placeOnMap: false })]);
    expect(rows[0]?.coord).toBeUndefined();
  });

  it('phone: placed online, sent from the queue offline with no cached outline', async () => {
    const mid = placed('mid', T + 400_000);
    const rows = await rowsOf([mid], false, { track, timeZone: ZONE });
    expect(rows[0]).toMatchObject({ placeOnMap: false });
    expect(rows[0]?.coord).toBeUndefined();
    // With everything here it goes placed, and with the put-in shown as it was left.
    expect((await rowsOf([mid], false, all))[0]).toMatchObject({ placeOnMap: true });
    expect((await rowsOf([mid], true, undefined))[0]).toMatchObject({
      placeOnMap: true,
      coord: mid.coord,
    });
  });

  it('never uploads a track placement within the trim, nor any when a piece is missing (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            at: fc.integer({ min: 0, max: 800_000 }),
            wall: fc.boolean(),
            how: fc.constantFrom('track', 'unplaced', 'hand', 'own', 'none'),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        fc.record({ polygon: fc.boolean(), track: fc.boolean(), zone: fc.boolean() }),
        async (specs, has) => {
          const photos = specs.map((s, i) => {
            const base = placed(`p${i}`, T + s.at, s.wall);
            if (s.how === 'hand') return { ...base, placement: 'hand' as const };
            if (s.how === 'own') return { ...photo(`p${i}`), coord: base.coord, placeOnMap: true };
            if (s.how === 'none') return photo(`p${i}`, { takenAtMs: T + s.at });
            // The sheet shows it unplaced (a lake change), its track placement kept underneath.
            if (s.how === 'unplaced') return { ...base, placeOnMap: false };
            return base;
          });
          const known: PlacementKnown = {
            ...(has.polygon ? { polygon: crystal } : {}),
            ...(has.track ? { track } : {}),
            ...(has.zone ? { timeZone: ZONE } : {}),
          };
          const rows = await rowsOf(photos, false, known);
          return rows.every((row, i) => {
            const p = photos[i] as DraftPhoto;
            if (p.placement !== 'track') {
              return (
                row.placeOnMap === p.placeOnMap &&
                row.coord === (p.placeOnMap ? p.coord : undefined)
              );
            }
            if (row.coord === undefined) return row.placeOnMap === false;
            // Shown unplaced, it goes unplaced: no coordinate, whatever the device holds.
            if (!p.placeOnMap) return false;
            const judged = has.polygon && has.track && (p.takenAtExact === true || has.zone);
            const along = alongOf(row.coord);
            return judged && along >= PUT_IN_CLIP_M && TOTAL - along >= PUT_IN_CLIP_M;
          });
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('the flush asks the device only when the gate reads the answer', () => {
  const mid = placed('mid', T + 400_000);
  const later = placed('later', T + 500_000);
  const hand = { ...placed('hand', T + 40_000), placement: 'hand' as const };

  it('never asks with the put-in shown, nor for a Report with no track placement on the map', async () => {
    const asked: string[] = [];
    const spy = (r: { id: string }) => {
      asked.push(r.id);
      return all;
    };
    await rowsOf([mid, later, hand], true, spy);
    await rowsOf([hand, photo('own', { coord: mid.coord, placeOnMap: true })], false, spy);
    await rowsOf([{ ...mid, placeOnMap: false }], false, spy);
    expect(asked).toEqual([]);
  });

  it('asks at most once per Report per flush, and builds the same uploads as asking per photo', async () => {
    const asked: string[] = [];
    const rows = await rowsOf(
      [mid, hand, later, placed('early', T + 40_000)],
      false,
      (r) => {
        asked.push(r.id);
        return all;
      },
      2,
    );
    expect(asked.sort()).toEqual(['r0', 'r1']);
    // The same rows the gate gives each photo on its own.
    const photos = [mid, hand, later, placed('early', T + 40_000)];
    expect(rows.map(({ placeOnMap, coord }) => ({ placeOnMap, coord }))).toEqual(
      [0, 1].flatMap(() =>
        photos.map((p) => {
          const sent = sendablePlacement(p, true, all);
          return { placeOnMap: sent.placeOnMap, coord: sent.placeOnMap ? sent.coord : undefined };
        }),
      ),
    );
  });
});

describe('a Google pick follows a new track before the lake’s zone loads', () => {
  it('is judged by its file’s exact instant, needing no zone', () => {
    const post = openPostSheet(
      'activity',
      { waterBodyId: 'c', activityId: 'a', showPutIn: true },
      NOW,
      () => 'x',
    );
    const r = post.reports[0];
    if (!r) throw new Error('no report');
    // Google's time (a wall clock read as UTC, hours off) beside the file's exact instant.
    const pick = photo('g', {
      takenAtMs: T + 400_000 + 5 * 3_600_000,
      takenAtInstantMs: T + 400_000,
      coord: trackAt(T),
      placeOnMap: true,
      placement: 'track',
    });
    const wall = { ...placed('w', T + 400_000, true), coord: trackAt(T) };
    const withPhotos = { ...post, reports: [{ ...r, photos: [pick, wall] }] };
    const next = placeAlongTracks(withPhotos, [
      reportCandidate(withPhotos.reports[0] as typeof r, { polygon: crystal, track }),
    ]);
    const [g, w] = next.reports[0]?.photos ?? [];
    expect(g?.placement).toBe('track');
    expect(g?.coord?.lng).toBeCloseTo(trackAt(T + 400_000).lng, 6);
    // A bare wall clock still waits for the zone.
    expect(w).toBe(wall);
  });
});

/**
 * Greptile on #298 (P1): a row an attempt made before the Post went keeps the coordinate it was
 * given. A retry reuses it only while it still says what the sheet does now; else the photo is
 * uploaded again and the old row deleted. The coordinate that reaches the Post is always
 * `sendablePlacement` at the moment of the send.
 */
describe('a row an unsent attempt made never carries an old placement into the Post (D478)', () => {
  const elsewhere: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-71.0, 44.0],
        [-70.9, 44.0],
        [-70.9, 44.1],
        [-71.0, 44.1],
        [-71.0, 44.0],
      ],
    ],
  };
  const handAt = (i: number): LatLng => ({ lat: 43.635 + i * 0.001, lng: -72.12 });

  /** The server as far as photo rows go: what each row stores (D42), and what each Post attaches. */
  function server() {
    const rows = new Map<string, RowPlacement>();
    const removed: string[] = [];
    const posted: string[][] = [];
    let n = 0;
    return {
      rows,
      removed,
      posted,
      effects(fail: number | null, known: () => PlacementKnown): PostFlushEffects {
        let calls = 0;
        const step = () => {
          if (fail !== null && calls++ === fail) throw new Error('Network request failed');
        };
        return {
          resolveBody: async () => 'c',
          uploadPhoto: async (uri) => {
            step();
            return `s-${uri}-${n++}`;
          },
          createPhotoRow: async (input) => {
            step();
            const id = `row${n++}`;
            rows.set(id, {
              placeOnMap: input.placeOnMap,
              ...(input.placeOnMap && input.coord !== undefined ? { coord: input.coord } : {}),
              ...(input.placedByHand ? { placedByHand: true as const } : {}),
            });
            return id;
          },
          removePhotoRow: async (id) => {
            removed.push(id);
            rows.delete(id);
          },
          createPost: async (input) => {
            posted.push(input.reports.flatMap((r) => r.photoIds));
            return { postId: 'post', reportIds: input.reports.map(() => 'rep') };
          },
          persist: async () => {},
          placementKnown: () => known(),
        };
      },
    };
  }
  const draftOf = (photos: DraftPhoto[], showPutIn: boolean): PostDraft =>
    createPostDraft({
      id: 'd',
      idempotencyKey: 'k',
      now: NOW,
      reports: [
        {
          ...createReportDraft({
            id: 'r',
            idempotencyKey: 'rk',
            form: {
              ...emptyReportForm(NOW, { showPutIn }),
              skateQuality: 'good',
              iceTypes: ['black_ice'],
            },
            waterBodyId: 'c',
            photos,
          }),
          activityId: 'a',
        },
      ],
    });
  /** What each photo's row must say if the Post goes now. */
  const owed = (d: PostDraft, known: PlacementKnown): RowPlacement[] => {
    const r = d.reports[0];
    if (!r) throw new Error('no report');
    return r.photos.map((p) =>
      rowPlacementOf(sendablePlacement(p, reportDraftHidesPutIn(r), known)),
    );
  };

  it('the photo taken off the map after its row landed goes with no coordinate', async () => {
    const srv = server();
    const first = placed('first', T + 400_000);
    const second = placed('second', T + 500_000);
    // The first photo's two files and row land (calls 0–2); the second's upload fails (call 3).
    const failed = await flushPost(
      draftOf([first, second], true),
      srv.effects(3, () => all),
      NOW,
    );
    expect(failed.ok).toBe(false);
    const row = failed.draft.reports[0]?.photos[0]?.photoId;
    expect(row !== undefined && srv.rows.get(row)?.coord).toBeTruthy();
    // The author takes it off the map; the retry posts.
    const r = failed.draft.reports[0];
    if (!r) throw new Error('no report');
    const changed: PostDraft = {
      ...failed.draft,
      reports: [{ ...r, photos: r.photos.map((p, i) => (i === 0 ? takenOffTheMap(p) : p)) }],
    };
    const sent = await flushPost(
      changed,
      srv.effects(null, () => all),
      NOW,
    );
    expect(sent.ok).toBe(true);
    const [firstRow] = srv.posted[0] ?? [];
    expect(firstRow).not.toBe(row);
    expect(srv.rows.get(firstRow as string)).toEqual({ placeOnMap: false });
    expect(srv.removed).toEqual([row]);
  });

  it('keeps a row that still says the same, uploading nothing twice', async () => {
    const srv = server();
    const failed = await flushPost(
      draftOf([placed('a', T + 400_000), placed('b', T + 500_000)], true),
      srv.effects(3, () => all),
      NOW,
    );
    const row = failed.draft.reports[0]?.photos[0]?.photoId;
    await flushPost(
      failed.draft,
      srv.effects(null, () => all),
      NOW,
    );
    expect(srv.posted[0]?.[0]).toBe(row);
    expect(srv.removed).toEqual([]);
  });

  it('whatever changes between failed attempts, the Post gets what the gate says at its send (property)', async () => {
    type Change =
      | { kind: 'move' | 'off'; i: number }
      | { kind: 'hide' | 'show' | 'lake' | 'untrack' | 'retrack' };
    const change: fc.Arbitrary<Change> = fc.oneof(
      fc.record({ kind: fc.constantFrom('move' as const, 'off' as const), i: fc.nat(3) }),
      fc.record({
        kind: fc.constantFrom(
          'hide' as const,
          'show' as const,
          'lake' as const,
          'untrack' as const,
          'retrack' as const,
        ),
      }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('track', 'hand', 'own'), { minLength: 1, maxLength: 4 }),
        fc.array(fc.record({ fail: fc.nat(9), change, web: fc.boolean() }), { maxLength: 5 }),
        fc.boolean(),
        async (kinds, attempts, showPutIn) => {
          const srv = server();
          let known: PlacementKnown = all;
          const photos = kinds.map((k, i) => {
            const base = placed(`p${i}`, T + 100_000 + i * 150_000);
            if (k === 'hand') return { ...base, coord: handAt(i), placement: 'hand' as const };
            if (k === 'own') return photo(`p${i}`, { coord: handAt(i + 4), placeOnMap: true });
            return base;
          });
          let draft = draftOf(photos, showPutIn);
          for (const attempt of [...attempts, null]) {
            const expected = owed(draft, known);
            const result = await flushPost(
              draft,
              srv.effects(attempt === null ? null : attempt.fail, () => known),
              NOW,
            );
            if (result.ok) {
              // It went: every row it attaches is a live one saying what the gate said at the send.
              const ids = srv.posted.at(-1) ?? [];
              return (
                ids.length === expected.length &&
                ids.every(
                  (id, i) => JSON.stringify(srv.rows.get(id)) === JSON.stringify(expected[i]),
                )
              );
            }
            if (attempt === null) return false;
            const { change: c, web } = attempt;
            const r = result.draft.reports[0];
            if (!r) return false;
            let next = r.photos;
            let form = r.form;
            if (c.kind === 'move' && c.i < next.length) {
              next = next.map((p, i) =>
                i === c.i
                  ? { ...p, coord: handAt(c.i + 8), placeOnMap: true, placement: 'hand' }
                  : p,
              );
            } else if (c.kind === 'off' && c.i < next.length) {
              next = next.map((p, i) => (i === c.i ? takenOffTheMap(p) : p));
            } else if (c.kind === 'hide' || c.kind === 'show') {
              form = form ? { ...form, showPutIn: c.kind === 'show' } : form;
            } else if (c.kind === 'lake') {
              next = next.map((p) => (p.placeOnMap ? { ...p, placeOnMap: false } : p));
              known = { ...known, polygon: elsewhere };
            } else if (c.kind === 'untrack') {
              const { track: _gone, ...rest } = known;
              known = rest;
            } else if (c.kind === 'retrack') {
              known = { ...known, track };
            }
            // The web rebuilds the draft from its sheet and keeps only the attempt's uploads.
            if (web) {
              next = next.map((p) => {
                const {
                  photoId: _r,
                  rowPlacement: _p,
                  fullStorageId: _f,
                  thumbStorageId: _t,
                  ...sheet
                } = p;
                return withUploadsOf(sheet, p);
              });
            }
            draft = {
              ...result.draft,
              reports: [{ ...r, photos: next, ...(form ? { form } : {}) }],
            };
          }
          return false;
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('who left a photo off the map (D478, review 13)', () => {
  it('holds off an unplaced photo unless the app’s mark says the app unplaced it', () => {
    expect(heldOff(photo('a'))).toBe(true);
    expect(heldOff(photo('a', { coord: trackAt(T) }))).toBe(true);
    expect(heldOff(photo('a', { unplacedByApp: true }))).toBe(false);
    expect(heldOff(photo('a', { placeOnMap: true }))).toBe(false);
  });

  it('marks only a placed photo the app takes off; an author’s take-off stays theirs', () => {
    expect(unplacedByTheApp(placed('p', T))).toMatchObject({
      placeOnMap: false,
      unplacedByApp: true,
    });
    const theirs = photo('o', { coord: trackAt(T) });
    expect(unplacedByTheApp(theirs)).toBe(theirs);
    const off = takenOffTheMap(placed('p', T));
    expect(unplacedByTheApp(off)).toBe(off);
    expect(withoutTrackPlacement(placed('p', T))).toMatchObject({ unplacedByApp: true });
    expect(withoutTrackPlacement({ ...placed('p', T), placeOnMap: false })).not.toHaveProperty(
      'unplacedByApp',
    );
  });

  it('drops the mark when the author places a photo or takes it off', () => {
    const marked = photo('m', { coord: trackAt(T), unplacedByApp: true });
    expect(putOnTheMap(marked, crystal)).toEqual(
      photo('m', { coord: trackAt(T), placeOnMap: true }),
    );
    expect(putOnTheMap(photo('m', { unplacedByApp: true }), crystal, trackAt(T + 10_000))).toEqual(
      photo('m', {
        coord: trackAt(T + 10_000),
        placeOnMap: true,
        placement: 'hand',
        spotPicked: true,
      }),
    );
    expect(takenOffTheMap(marked)).not.toHaveProperty('unplacedByApp');
    expect(takenOffTheMap({ ...marked, placement: 'track' })).not.toHaveProperty('unplacedByApp');
  });
});

describe('whose say a photo’s spot is (D746)', () => {
  const pin = { lat: 43.64, lng: -72.13 };
  const shore = { lat: 43.6298, lng: -72.13 }; // ~22 m up the bank
  const home = { lat: 43.6, lng: -72.13 };

  it('is its own location’s, if it has one: there, or not on this lake’s map', () => {
    for (const [coord, rule] of [
      [pin, 'own'],
      [shore, 'own'],
      [home, 'none'],
    ] as const) {
      const p = photo('p', { coord });
      expect(ownLocation(p)).toEqual(coord);
      expect(spotRule(p, crystal)).toBe(rule);
      expect(spotRule(takenOffTheMap(p), crystal)).toBe(rule);
      // No outline yet: nobody can tell, so nothing is offered and nothing happens.
      for (const none of [undefined, null]) {
        expect(spotRule(p, none)).toBe('wait');
        expect(putOnTheMap(p, none, pin)).toBe(p);
      }
    }
    expect(putOnTheMap(photo('p', { coord: shore }), crystal)).toEqual(
      photo('p', { coord: shore, placeOnMap: true }),
    );
  });

  it('off the map and back on, it is where it was taken, picked by nobody, and held back by a hidden launch', () => {
    const own = photo('p', { coord: pin, placeOnMap: true });
    const back = putOnTheMap(takenOffTheMap(own), crystal, trackAt(T));
    expect(back).toEqual(own);
    const row = rowPlacementOf(sendablePlacement(back, true, undefined));
    expect(row).toEqual({ placeOnMap: true, coord: pin });
    expect(photoSpotWithheld(row, [{ lat: pin.lat + 0.0005, lng: pin.lng }])).toBe(true);
  });

  it('is the track’s where that placed it, and a hidden put-in goes on judging it there', () => {
    const mid = T + 400_000; // well clear of both trimmed ends
    const early = T + 20_000;
    for (const coord of [shore, home]) {
      for (const ms of [mid, early]) {
        const p = photo('p', { ...asTaken(coord), takenAtMs: ms, takenAtExact: true });
        const on = placeOnReportLake(p, candidateFromKnown('r', all, false));
        expect(on).toMatchObject({ coord: trackAt(ms), placeOnMap: true, placement: 'track' });
        expect(ownLocation(on)).toEqual(coord);
        const off = takenOffTheMap(on);
        for (const q of [on, off]) expect(spotRule(q, crystal)).toBe('own');
        expect(putOnTheMap(off, crystal, pin)).toEqual(on);

        const hid = candidateFromKnown('r', all, true);
        const noTrack = candidateFromKnown('r', { polygon: crystal }, true);
        const stays = ms === mid;
        // The trim takes its spot: off the map, and not onto it where the file says.
        for (const [q, c] of [
          [on, stays ? noTrack : hid],
          [off, stays ? noTrack : hid],
        ] as const) {
          const gone = hiddenPutInPlacement(q, true, c) as DraftPhoto;
          expect(gone).toMatchObject({ coord, placeOnMap: false });
          expect(hiddenPutInPlacement(gone, true, c)).toBeUndefined();
          expect(spotRule(gone, crystal)).toBe(coord === shore ? 'own' : 'none');
          expect(placeOnReportLake(gone, hid).placeOnMap).toBe(stays && q === on);
        }
        if (stays)
          for (const q of [on, off]) expect(hiddenPutInPlacement(q, true, hid)).toBeUndefined();
        // At the send too, and nobody is said to have picked it, so near a hidden launch it's held back.
        const row = rowPlacementOf(sendablePlacement(on, true, all));
        expect(row).toEqual(
          stays ? { placeOnMap: true, coord: trackAt(ms) } : { placeOnMap: false },
        );
        expect(rowPlacementOf(sendablePlacement(on, true, undefined))).toEqual({
          placeOnMap: false,
        });
        if (coord !== shore) continue;
        const pressed = putOnTheMap(
          hiddenPutInPlacement(on, true, noTrack) as DraftPhoto,
          crystal,
          undefined,
          'c',
        );
        const sent = rowPlacementOf(sendablePlacement(pressed, true, undefined));
        expect(sent).toEqual({ placeOnMap: true, coord: shore });
        expect(photoSpotWithheld(sent, [{ lat: shore.lat + 0.0005, lng: shore.lng }])).toBe(true);
      }
    }
  });

  it('a press by the shore is for the one lake, and no track moves it there (D478)', () => {
    const p = photo('p', { ...asTaken(shore), takenAtMs: T + 20_000, takenAtExact: true });
    const pressed = putOnTheMap(p, crystal, undefined, 'c');
    expect(pressed).toMatchObject({ coord: shore, placeOnMap: true, pressedOn: 'c' });
    const noTrack = { reportId: 'r', waterBodyId: 'c', polygon: crystal };
    expect(placeOnReportLake(pressed, noTrack)).toEqual(pressed);
    // By the shore of a lake across the road as well: nobody pressed it there.
    expect(placeOnReportLake(pressed, { ...noTrack, waterBodyId: 'm' }).placeOnMap).toBe(false);
    expect(placeOnReportLake(pressed, { ...noTrack, track })).toEqual(pressed);
    // One nobody pressed goes to the track's spot, and hiding the put-in doesn't put it at its own by itself.
    const on = placeOnReportLake(p, { ...noTrack, track });
    expect(on).toMatchObject({ coord: trackAt(T + 20_000), placement: 'track' });
    const trimmed = { ...candidateFromKnown('r', all, true), waterBodyId: 'c' };
    const gone = hiddenPutInPlacement(on, true, trimmed) as DraftPhoto;
    expect(placeOnReportLake(gone, trimmed)).toMatchObject({ coord: shore, placeOnMap: false });
    // Leaving the lake, it goes by its own location: the track's spot was on the one it leaves.
    expect(unplacedByTheApp(on)).toMatchObject({ coord: shore, placeOnMap: false });
    expect(unplacedByTheApp(takenOffTheMap(on))).toMatchObject({ coord: shore, placement: 'off' });
  });

  it('is the author’s when it doesn’t say, or the track said for it', () => {
    const picked = putOnTheMap(photo('p'), crystal, pin);
    for (const p of [photo('p'), placed('p', T), picked, takenOffTheMap(picked)]) {
      expect(ownLocation(p)).toBeUndefined();
      expect(spotRule(p, crystal)).toBe('pick');
      expect(putOnTheMap(p, crystal, trackAt(T + 20_000))).toMatchObject({
        coord: trackAt(T + 20_000),
        placeOnMap: true,
        placement: 'hand',
        spotPicked: true,
      });
    }
    // With no spot pressed and none on the water to go back to, it stays as it was.
    const bare = photo('p');
    expect(putOnTheMap(bare, crystal)).toBe(bare);
  });

  it('keeps what somebody chose in an older draft, which can’t say where the file was', () => {
    const older = photo('p', { coord: pin, placeOnMap: true, placement: 'hand' });
    expect(spotRule(older, crystal)).toBe('pick');
    const sheet = openPostSheet('body', { waterBodyId: 'c' }, NOW, () => 'id');
    const post = { ...sheet, reports: sheet.reports.map((r) => ({ ...r, photos: [older] })) };
    expect(placeAlongTracks(post, [{ reportId: 'id', polygon: crystal, track }])).toBe(post);
    // Taken off, their spot is all it knows of where it goes.
    expect(putOnTheMap(takenOffTheMap(older), crystal)).toMatchObject({
      coord: pin,
      placeOnMap: true,
    });
  });
});

describe('what a photo row says, and what is kept of one across attempts (D478)', () => {
  const pin = { lat: 43.64, lng: -72.13 };
  const row = photo('r', {
    coord: pin,
    placeOnMap: true,
    fullStorageId: 'f',
    thumbStorageId: 't',
    photoId: 'row',
    rowPlacement: { placeOnMap: true, coord: pin },
    attachedAccess: true,
  });

  it('a row says what it was made with, to the bit, and never without a record of it', () => {
    expect(rowPlacementOf({ placeOnMap: false, coord: pin })).toEqual({ placeOnMap: false });
    expect(rowStillSays(row, { placeOnMap: true, coord: pin })).toBe(true);
    expect(rowStillSays(row, { placeOnMap: true, coord: { ...pin, lng: pin.lng + 1e-9 } })).toBe(
      false,
    );
    expect(rowStillSays(row, { placeOnMap: false })).toBe(false);
    expect(
      rowStillSays({ ...row, rowPlacement: undefined }, { placeOnMap: true, coord: pin }),
    ).toBe(false);
    expect(rowStillSays(photo('none'), { placeOnMap: false })).toBe(false);
  });

  it('says a spot was picked only when it was, and a row without that word is made again (D746)', () => {
    const byHand = { placeOnMap: true, coord: pin, placedByHand: true as const };
    const sent = (p: DraftPhoto, hides: boolean) =>
      rowPlacementOf(sendablePlacement(p, hides, undefined));
    for (const hides of [true, false]) {
      const picked = putOnTheMap(photo('p'), crystal, pin);
      expect(sent(picked, hides)).toEqual(byHand);
      // Back on the spot they picked, by the app (its lake's outline came back) or a press: still theirs.
      expect(sent(putOnTheMap(unplacedByTheApp(picked), crystal), hides)).toEqual(byHand);
      expect(sent(takenOffTheMap(picked), hides)).toEqual({ placeOnMap: false });
      expect(sent(putOnTheMap(takenOffTheMap(picked), crystal), hides)).toEqual(byHand);
      // On the map, and nobody picked where: its own location, put on by the app or a press, whatever spot
      // was pressed; and one from a draft saved before a picked spot was marked, its map closed untouched.
      const own = photo('p', { coord: pin, placeOnMap: true });
      const older = photo('p', { coord: pin, placeOnMap: true, placement: 'hand' });
      for (const p of [
        own,
        putOnTheMap(takenOffTheMap(own), crystal),
        putOnTheMap(photo('p', { coord: pin }), crystal, trackAt(T)),
        older,
        putOnTheMap(older, crystal, { ...pin }),
      ]) {
        expect(sent(p, hides)).toEqual({ placeOnMap: true, coord: pin });
      }
    }
    // On the map by the app first, then put at that very spot by hand: the old row doesn't say so.
    expect(rowStillSays(row, byHand)).toBe(false);
    expect(rowStillSays({ ...row, rowPlacement: byHand }, byHand)).toBe(true);
    expect(rowStillSays({ ...row, rowPlacement: byHand }, { placeOnMap: true, coord: pin })).toBe(
      false,
    );
  });

  it('forgets a row with its files; keeps an attempt’s uploads beside the sheet’s placement', () => {
    expect(withoutRow(row)).toEqual({
      id: 'r',
      fullUri: 'r:full',
      thumbUri: 'r:thumb',
      coord: pin,
      placeOnMap: true,
      attachedAccess: true,
    });
    const now = photo('r', { placeOnMap: false, placement: 'off' });
    expect(withUploadsOf(now, row)).toEqual({
      ...now,
      fullStorageId: 'f',
      thumbStorageId: 't',
      photoId: 'row',
      rowPlacement: { placeOnMap: true, coord: pin },
      attachedAccess: true,
    });
    expect(withUploadsOf(now, undefined)).toBe(now);
    expect(withUploadsOf(now, photo('r'))).toEqual(now);
  });
});
