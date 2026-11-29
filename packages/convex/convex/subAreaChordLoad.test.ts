/**
 * **A load line whose lake has too many chord bays to re-fit in one go is refused, not timed out**
 * (B01-7c). Re-deriving a chord bay against its lake's moved shore (D215) costs ~15 ms on a local
 * backend once each clip meets only the lake's window; a 48-bay lake took ~750 ms of a mutation's
 * 1 s and 80 timed out. Past {@link CHORD_REDERIVES_PER_LOAD_LINE} the import skips the line before
 * any write: the lake keeps its old shore (its bays still fit it), the run names it, and the
 * campaign re-affirms it as a cap's skip does. A bay kept as drawn against the very shore (GR21), a
 * delisted bay and a free-drawn one don't count.
 */

import {
  chordSubArea,
  NOTIFICATION_PREF_DEFAULTS,
  polygonBBox,
  representativePoint,
  surfaceAreaSqM,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon, Position } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { outlineStamp } from './lib/bodyGeo';
import schema from './schema';
import { CHORD_REDERIVES_PER_LOAD_LINE, chordLoadRefusal, chordRederivationsOf } from './subAreas';

const modules = import.meta.glob('./**/*.*s');

function harness() {
  vi.useFakeTimers();
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

const W = 0.01; // a notch's width, degrees
/** A lake 2° wide whose south shore carries `n` notches `depth`° deep, one per 0.04°. */
function combLake(n: number, depth: number): Polygon {
  const ring: Position[] = [[-74, 44]];
  for (let i = 0; i < n; i++) {
    const x = -74 + 0.02 + i * 0.04;
    ring.push([x, 44], [x, 44 - depth], [x + W, 44 - depth], [x + W, 44]);
  }
  ring.push([-72, 44], [-72, 45], [-74, 45], [-74, 44]);
  return { type: 'Polygon', coordinates: [ring] };
}
const mouthOf = (i: number) => {
  const x = -74 + 0.02 + i * 0.04;
  return {
    a: { lat: 44, lng: x },
    b: { lat: 44, lng: x + W },
    side: { lat: 43.995, lng: x + W / 2 },
    sagittaM: 0,
  };
};

function reimport(t: T, polygon: Polygon, campaignId: string) {
  return t.mutation(internal.waterBodies.importCanonical, {
    campaignId,
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'way/comb',
        osmId: 'way/comb',
        name: 'Comb Lake',
        type: 'lakePond' as const,
        polygon,
        bbox: polygonBBox(polygon),
        centroid: { lat: 44.5, lng: -73 },
        surfaceAreaSqM: surfaceAreaSqM(polygon),
      },
    ],
  });
}

/** Comb Lake with `n` chord bays, one in each notch. */
async function combWith(n: number) {
  const t = harness();
  await reimport(t, combLake(n, 0.01), 'campaign-base');
  const lake = (await t.run((ctx) =>
    ctx.db
      .query('waterBodies')
      .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', 'way/comb'))
      .first(),
  )) as Doc<'waterBodies'>;
  const bays = await t.run(async (ctx) => {
    const by = await ctx.db.insert('profiles', {
      clerkUserId: 'mod',
      displayName: 'Mod Test-Person',
      username: 'mod',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator',
      status: 'active' as const,
      createdAt: Date.now(),
    });
    const ids: Id<'waterBodySubAreas'>[] = [];
    for (let i = 0; i < n; i++) {
      const r = chordSubArea(lake.polygon as unknown as Polygon, mouthOf(i));
      if (!r.ok) throw new Error(`notch ${i}: ${r.reason}`);
      const point = representativePoint(r.polygon);
      ids.push(
        await ctx.db.insert('waterBodySubAreas', {
          waterBodyId: lake._id,
          name: `Notch ${i}`,
          searchText: `notch ${i}`,
          subAreaKey: `sa_notch_${i}`,
          polygon: r.polygon as never,
          bbox: polygonBBox(r.polygon),
          centroid: point,
          representativePoint: point,
          surfaceAreaSqM: surfaceAreaSqM(r.polygon),
          displayScore: 1,
          minVisibleZoom: 10,
          mouth: r.mouth,
          createdByUserId: by,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );
    }
    return ids;
  });
  return { t, lake, bays };
}

const lakeNow = (t: T, id: Id<'waterBodies'>) =>
  t.run(async (ctx) => (await ctx.db.get(id)) as Doc<'waterBodies'>);
const baysOf = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('waterBodySubAreas')
      .withIndex('by_parent', (q) => q.eq('waterBodyId', id))
      .collect(),
  );

describe('a load line’s chord bays, bounded at the write', () => {
  test('holds the interim cap at 16, a ~2× margin under one local 32-bay line, until dev measures a cloud batch', () => {
    // 32 rested on one local measurement (517 ms for that lake's line alone); a cloud batch shares
    // its second with up to 149 other lines (Co26).
    expect(CHORD_REDERIVES_PER_LOAD_LINE).toBe(16);
  });

  test(`re-fits a lake of ${CHORD_REDERIVES_PER_LOAD_LINE} chord bays, and refuses one more with a sentence`, async () => {
    // At the cap: every notch deepened past half again, so every bay's re-fit is held back.
    const at = await combWith(CHORD_REDERIVES_PER_LOAD_LINE);
    const ok = await reimport(
      at.t,
      combLake(CHORD_REDERIVES_PER_LOAD_LINE, 0.03),
      'campaign-moved',
    );
    expect(ok).toMatchObject({ updated: 1, tooManyBays: 0 });
    const reviewed = await baysOf(at.t, at.lake._id);
    expect(reviewed.filter((b) => b.mouthReview?.outcome === 'kept')).toHaveLength(
      CHORD_REDERIVES_PER_LOAD_LINE,
    );

    // One past it: the line is skipped before any write — the old shore, no review, the run says why.
    const over = await combWith(CHORD_REDERIVES_PER_LOAD_LINE + 1);
    const before = await lakeNow(over.t, over.lake._id);
    const out = await reimport(
      over.t,
      combLake(CHORD_REDERIVES_PER_LOAD_LINE + 1, 0.03),
      'campaign-moved',
    );
    expect(out).toMatchObject({ updated: 0, tooManyBays: 1 });
    expect(out.unresolved).toEqual([
      {
        externalId: 'way/comb',
        action: 'skipped',
        reason: chordLoadRefusal('Comb Lake', CHORD_REDERIVES_PER_LOAD_LINE + 1),
      },
    ]);
    const after = await lakeNow(over.t, over.lake._id);
    expect(outlineStamp(after)).toBe(outlineStamp(before));
    // Re-affirmed, so the campaign's prune doesn't read the skip as the catalogs dropping it.
    expect(after.lastCampaignId).toBe('campaign-moved');
    const untouched = await baysOf(over.t, over.lake._id);
    expect(untouched.every((b) => b.mouthReview === undefined && b.mouthStale === undefined)).toBe(
      true,
    );
    expect(await over.t.run((ctx) => ctx.db.query('subAreaRefits').collect())).toEqual([]);
    // Said as the run says it: the lake, the count, the cap, what was done and what isn't built.
    expect(chordLoadRefusal('Comb Lake', 40)).toBe(
      "Comb Lake has 40 chord-drawn bays to re-fit to its new shore, more than the 16 one load can take, so its outline was left as it was. Re-fitting that many in steps isn't built yet.",
    );
  });

  test('an unchanged re-load reads no bay, so a lake of any number of chord bays loads', async () => {
    const { t, lake } = await combWith(CHORD_REDERIVES_PER_LOAD_LINE + 1);
    const out = await reimport(
      t,
      combLake(CHORD_REDERIVES_PER_LOAD_LINE + 1, 0.01),
      'campaign-same',
    );
    expect(out).toMatchObject({ updated: 1, tooManyBays: 0 });
    expect((await lakeNow(t, lake._id)).lastCampaignId).toBe('campaign-same');
  });

  test('counts only the bays a re-clip would re-derive: not delisted, free-drawn, or kept as drawn on this shore', async () => {
    const { t, lake, bays } = await combWith(4);
    const moved = {
      ...lake,
      polygon: combLake(4, 0.03) as never,
      bbox: polygonBBox(combLake(4, 0.03)),
    };
    const all = await baysOf(t, lake._id);
    expect(chordRederivationsOf(all, moved)).toBe(4);
    const [delisted, freeDrawn, keptHere, keptElsewhere] = bays as [
      Id<'waterBodySubAreas'>,
      Id<'waterBodySubAreas'>,
      Id<'waterBodySubAreas'>,
      Id<'waterBodySubAreas'>,
    ];
    // The rule is pure: the settle's row is never read, only its stamp.
    const actionId = 'ma_settle' as Id<'moderationActions'>;
    const marked = all.map((b) =>
      b._id === delisted
        ? { ...b, removedAt: 1 }
        : b._id === freeDrawn
          ? { ...b, mouth: undefined }
          : b._id === keptHere
            ? { ...b, refitSettled: { parentStamp: outlineStamp(moved), actionId, at: 1 } }
            : b._id === keptElsewhere
              ? { ...b, refitSettled: { parentStamp: outlineStamp(lake), actionId, at: 1 } }
              : b,
    );
    // Only the bay kept against the old shore is asked again.
    expect(chordRederivationsOf(marked, moved)).toBe(1);
  });
});
