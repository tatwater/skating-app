import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  flushPost,
  type PostFlushEffects,
  reportDraftHidesPutIn,
  reportDraftPlacementIds,
} from './draftQueue';
import { haversineMeters, type LatLng } from './geometry';
import { openPostSheet, placeAlongTracks, reportCandidate, toPostDraft } from './postSheet';
import { emptyReportForm } from './reportForm';
import { PUT_IN_CLIP_M } from './track';
import {
  candidateFromKnown,
  hiddenPutInPlacement,
  type PlacementKnown,
  placementKnownFor,
  sendablePlacement,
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
    const hand = { ...e, placement: 'hand' as const };
    expect(sendablePlacement(hand, true, undefined)).toEqual({ placeOnMap: true, coord: e.coord });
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
