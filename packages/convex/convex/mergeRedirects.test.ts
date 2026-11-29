/**
 * **A fold never comes back as a duplicate of itself** (B01-7b, D331; founder, 2026-11-28, on Divol
 * Pond: "What will prevent this from continuing to happen in the future?").
 *
 * On 9 Aug `retire-absorbed` folded a duplicate into Divol Pond (Rindge NH). The survivor never held
 * the folded row's 3DHP id, and the n7-4 line — the survivor's own, carrying that id because the merge
 * grouped both features into one lake — resolved to the survivor *and* its own tombstone, was declined
 * ("osmId+nhdId+threeDhpId resolve to 2 rows") and flagged the pair. The fix is the import's
 * (`followMergeRedirects`): on a line that names the survivor itself, a matched tombstone stands for its
 * survivor (the chain followed bounded and cycle-safe), the two are one row, and an id found only on the
 * tombstone moves onto the survivor.
 *
 * What it deliberately doesn't do: follow a tombstone the line names **alone** — the loser's own line,
 * a pair a moderator merged that the catalogs still publish apart (*Keep A / Keep B*) — onto the
 * survivor, which would write the loser's outline over the survivor's; or move ids at merge time, for
 * the same reason. What stays: a line naming two **live** bodies is declined and filed as a pair, and no
 * flag names a body merged away (S4's live filter), even where a chain can't be followed. And the repair
 * for a body already flagged against its own tombstone (`repairMergedAway`, dry by default).
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { DEDUP_GROUP_CAP } from './lib/dedupQueue';
import schema from './schema';
import { IMPORT_MERGE_HOPS, MERGED_AWAY_REPAIR_PAGE, mergeBodyInto } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 0],
      [x + 1, 0],
      [x + 1, 1],
      [x, 1],
      [x, 0],
    ],
  ],
});

type Ids = { osmId?: string; nhdId?: string; threeDhpId?: string };
type Rec = Ids & {
  externalId: string;
  x?: number;
  reviewReasons?: Doc<'waterBodies'>['reviewReasons'];
  duplicateOf?: Ids[];
};

function record(r: Rec) {
  const x = r.x ?? 0;
  return {
    source: 'osm' as const,
    states: ['NH'],
    externalId: r.externalId,
    ...(r.osmId !== undefined ? { osmId: r.osmId } : {}),
    ...(r.nhdId !== undefined ? { nhdId: r.nhdId } : {}),
    ...(r.threeDhpId !== undefined ? { threeDhpId: r.threeDhpId } : {}),
    ...(r.reviewReasons !== undefined ? { reviewReasons: r.reviewReasons } : {}),
    ...(r.duplicateOf !== undefined ? { duplicateOf: r.duplicateOf } : {}),
    name: 'Divol Pond',
    type: 'lakePond' as const,
    polygon: square(x),
    bbox: { minLat: 0, minLng: x, maxLat: 1, maxLng: x + 1 },
    centroid: { lat: 0.5, lng: x + 0.5 },
    surfaceAreaSqM: 170_000,
  };
}

const load = (t: T, recs: Rec[]) =>
  t.mutation(internal.waterBodies.importCanonical, {
    bodies: recs.map(record),
    campaignId: 'n7-proof',
  });

async function bodyByExternalId(t: T, externalId: string): Promise<Doc<'waterBodies'>> {
  const body = await t.run((ctx) =>
    ctx.db
      .query('waterBodies')
      .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', externalId))
      .unique(),
  );
  if (body === null) throw new Error(`no body ${externalId}`);
  return body;
}

const openPairs = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('corpusTasks').collect()).filter(
      (x) => x.kind === 'pair' && x.status === 'open',
    ),
  );

/** Divol Pond as dev held it: the survivor (OSM + NHD), and the duplicate the 9 Aug pass folded in. */
const SURVIVOR: Rec = { externalId: 'way/522157160', osmId: 'way/522157160', nhdId: '645d6cc2' };
const FOLDED: Rec = {
  externalId: 'way/242673473',
  x: 0.1,
  osmId: 'way/242673473',
  nhdId: '136017702',
  threeDhpId: 'KJSJF',
};
/** Tonight's line: the survivor's OSM and NHD ids, and the folded row's 3DHP id. */
const N7_4_LINE: Rec = { ...SURVIVOR, threeDhpId: 'KJSJF' };

/** The two rows loaded, then folded as the 9 Aug pass did — by hand, with no ids moved. */
async function foldedBeforeTheFix(t: T) {
  await load(t, [SURVIVOR, FOLDED]);
  const survivor = await bodyByExternalId(t, SURVIVOR.externalId);
  const folded = await bodyByExternalId(t, FOLDED.externalId);
  await t.run((ctx) =>
    ctx.db.patch(folded._id, { dedupStatus: 'merged', mergedIntoId: survivor._id }),
  );
  return { survivor: survivor._id, folded: folded._id };
}

describe('the import: on a survivor’s own line, its tombstone is the survivor', () => {
  test('Divol Pond, replayed: the n7-4 line patches the survivor, flags nothing, and takes the id', async () => {
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    const result = await load(t, [N7_4_LINE]);
    expect(result).toMatchObject({
      inserted: 0,
      updated: 1,
      queuedForMerge: 0,
      conflicts: 0,
      followedMerges: 1,
    });
    expect(result.unresolved).toEqual([]);
    const survivor = await t.run((ctx) => ctx.db.get(ids.survivor));
    const folded = await t.run((ctx) => ctx.db.get(ids.folded));
    expect(survivor).toMatchObject({
      threeDhpId: 'KJSJF',
      dedupStatus: 'clean',
      lastCampaignId: 'n7-proof',
    });
    expect(survivor?.duplicateCandidateIds).toBeUndefined();
    // Each id on one row, the live one: the tombstone keeps only what the survivor can't hold.
    expect(folded?.threeDhpId).toBeUndefined();
    expect(folded).toMatchObject({
      osmId: 'way/242673473',
      nhdId: '136017702',
      dedupStatus: 'merged',
    });
    expect(await openPairs(t)).toEqual([]);
    // And the next campaign finds it there with nothing to follow.
    expect(await load(t, [N7_4_LINE])).toMatchObject({ updated: 1, followedMerges: 0 });
  });

  test('a line carrying the folded row’s OSM id and the survivor’s NHD id lands on the survivor', async () => {
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    const result = await load(t, [
      { externalId: 'way/242673473', osmId: 'way/242673473', nhdId: '645d6cc2' },
    ]);
    expect(result).toMatchObject({ inserted: 0, updated: 1, queuedForMerge: 0, followedMerges: 1 });
    // The line asserts its OSM id, which overwrites the survivor's, as an asserted id always does;
    // it is now on that one row.
    const survivor = await t.run((ctx) => ctx.db.get(ids.survivor));
    expect(survivor?.osmId).toBe('way/242673473');
    const holders = await t.run((ctx) =>
      ctx.db
        .query('waterBodies')
        .withIndex('by_osm_id', (q) => q.eq('osmId', 'way/242673473'))
        .collect(),
    );
    expect(holders.map((h) => h._id)).toEqual([ids.survivor]);
  });

  test('the loser’s own line (naming only its tombstone) lands on the tombstone, never the survivor', async () => {
    // A pair a moderator merged (Keep A) that the catalogs still publish as two lakes: next campaign,
    // the loser's line must not overwrite the survivor's outline and name.
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    const before = await t.run((ctx) => ctx.db.get(ids.survivor));
    const result = await load(t, [{ ...FOLDED, x: 5 }]);
    expect(result).toMatchObject({ updated: 1, queuedForMerge: 0, followedMerges: 0 });
    const survivor = await t.run((ctx) => ctx.db.get(ids.survivor));
    expect(survivor?.polygon).toEqual(before?.polygon);
    expect(survivor?.lastCampaignId).toBe(before?.lastCampaignId);
    const folded = await t.run((ctx) => ctx.db.get(ids.folded));
    expect(folded).toMatchObject({
      dedupStatus: 'merged',
      mergedIntoId: ids.survivor,
      threeDhpId: 'KJSJF',
      lastCampaignId: 'n7-proof',
    });
  });

  test('a chain is followed to its end: C folded into B, B into A', async () => {
    const t = harness();
    await load(t, [
      { externalId: 'way/a', osmId: 'way/a' },
      { externalId: 'way/b', x: 2, osmId: 'way/b' },
      { externalId: 'way/c', x: 4, osmId: 'way/c', threeDhpId: 'C3' },
    ]);
    const a = await bodyByExternalId(t, 'way/a');
    const b = await bodyByExternalId(t, 'way/b');
    const c = await bodyByExternalId(t, 'way/c');
    await t.run(async (ctx) => {
      await ctx.db.patch(c._id, { dedupStatus: 'merged', mergedIntoId: b._id });
      await ctx.db.patch(b._id, { dedupStatus: 'merged', mergedIntoId: a._id });
    });
    expect(
      await load(t, [{ externalId: 'way/a', osmId: 'way/a', threeDhpId: 'C3' }]),
    ).toMatchObject({
      updated: 1,
      queuedForMerge: 0,
      followedMerges: 1,
    });
    expect((await t.run((ctx) => ctx.db.get(a._id)))?.threeDhpId).toBe('C3');
  });

  test('a chain that can’t be followed stays a refusal — and still flags no merged-away row', async () => {
    const t = harness();
    await load(t, [
      { externalId: 'way/a', osmId: 'way/a', nhdId: 'NA' },
      { externalId: 'way/b', x: 2, osmId: 'way/b' },
      { externalId: 'way/c', x: 4, osmId: 'way/c' },
    ]);
    const a = await bodyByExternalId(t, 'way/a');
    const b = await bodyByExternalId(t, 'way/b');
    const c = await bodyByExternalId(t, 'way/c');
    // A cycle (B → C → B): nothing live at its end, so B stands for itself.
    await t.run(async (ctx) => {
      await ctx.db.patch(b._id, { dedupStatus: 'merged', mergedIntoId: c._id });
      await ctx.db.patch(c._id, { dedupStatus: 'merged', mergedIntoId: b._id });
    });
    const result = await load(t, [{ externalId: 'way/a', osmId: 'way/b', nhdId: 'NA' }]);
    expect(result).toMatchObject({ updated: 0, queuedForMerge: 1, followedMerges: 0 });
    // S4's rule: only live bodies are named, so A carries no flag naming the tombstone.
    const A = await t.run((ctx) => ctx.db.get(a._id));
    expect(A?.dedupStatus).toBe('clean');
    expect(A?.duplicateCandidateIds).toBeUndefined();
    expect(await openPairs(t)).toEqual([]);
  });

  test('a chain past the hop cap stays a refusal', async () => {
    const t = harness();
    const n = IMPORT_MERGE_HOPS + 2;
    await load(t, [
      { externalId: 'way/live', osmId: 'way/live', nhdId: 'NL' },
      ...Array.from({ length: n }, (_, i) => ({
        externalId: `way/h${i}`,
        x: 2 + i * 2,
        osmId: `way/h${i}`,
      })),
    ]);
    const live = await bodyByExternalId(t, 'way/live');
    const hops = await Promise.all(
      Array.from({ length: n }, (_, i) => bodyByExternalId(t, `way/h${i}`)),
    );
    await t.run(async (ctx) => {
      // Each hop folded into the next, the last into the live body.
      for (const [i, hop] of hops.entries()) {
        const into = hops[i + 1]?._id ?? live._id;
        await ctx.db.patch(hop._id, { dedupStatus: 'merged', mergedIntoId: into });
      }
    });
    expect(await load(t, [{ externalId: 'way/live', osmId: 'way/h0', nhdId: 'NL' }])).toMatchObject(
      {
        updated: 0,
        queuedForMerge: 1,
      },
    );
  });

  test('two LIVE bodies on one line are still declined, and their pair is filed', async () => {
    const t = harness();
    await load(t, [SURVIVOR, FOLDED]);
    const result = await load(t, [N7_4_LINE]);
    expect(result).toMatchObject({ updated: 0, queuedForMerge: 1, followedMerges: 0 });
    expect(result.unresolved[0]?.reason).toBe('osmId+nhdId+threeDhpId resolve to 2 rows');
    expect(await openPairs(t)).toHaveLength(1);
  });

  test('a tombstone whose chain ends at a different survivor stays a refusal; nothing moves', async () => {
    const t = harness();
    await load(t, [
      { externalId: 'way/a', osmId: 'way/a' },
      { externalId: 'way/b', x: 2, osmId: 'way/b' },
      { externalId: 'way/c', x: 4, osmId: 'way/c', threeDhpId: 'C3' },
    ]);
    const a = await bodyByExternalId(t, 'way/a');
    const b = await bodyByExternalId(t, 'way/b');
    const c = await bodyByExternalId(t, 'way/c');
    // C folded into B — not into A, whom the line names.
    await t.run((ctx) => ctx.db.patch(c._id, { dedupStatus: 'merged', mergedIntoId: b._id }));
    const result = await load(t, [{ externalId: 'way/a', osmId: 'way/a', threeDhpId: 'C3' }]);
    expect(result).toMatchObject({ updated: 0, queuedForMerge: 1, followedMerges: 0 });
    expect((await t.run((ctx) => ctx.db.get(c._id)))?.threeDhpId).toBe('C3');
    expect((await t.run((ctx) => ctx.db.get(a._id)))?.threeDhpId).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(a._id)))?.duplicateCandidateIds).toBeUndefined();
    expect(await openPairs(t)).toEqual([]);
  });
});

describe('a partner is resolved by the body rule: through a tombstone only to the survivor it names', () => {
  const DUP: Doc<'waterBodies'>['reviewReasons'] = ['duplicate-candidate'];

  test('a partner named by the folded row’s id and the survivor’s own is the survivor', async () => {
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    // The partner as the merge names it: the n7-4 line's ids, the folded OSM id first.
    const result = await load(t, [
      {
        externalId: 'way/lister',
        x: 3,
        osmId: 'way/lister',
        reviewReasons: DUP,
        duplicateOf: [{ osmId: FOLDED.osmId, nhdId: SURVIVOR.nhdId }],
      },
    ]);
    expect(result.partners.flagged).toBe(1);
    const lister = await bodyByExternalId(t, 'way/lister');
    expect(lister.duplicateCandidateIds).toEqual([ids.survivor]);
    expect((await t.run((ctx) => ctx.db.get(ids.survivor)))?.duplicateCandidateIds).toEqual([
      lister._id,
    ]);
  });

  test('a partner id the survivor and its tombstone both hold is the survivor', async () => {
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    await t.run((ctx) => ctx.db.patch(ids.folded, { nhdId: SURVIVOR.nhdId }));
    const result = await load(t, [
      {
        externalId: 'way/lister',
        x: 3,
        osmId: 'way/lister',
        reviewReasons: DUP,
        duplicateOf: [{ nhdId: SURVIVOR.nhdId }],
      },
    ]);
    expect(result.partners.flagged).toBe(1);
    const lister = await bodyByExternalId(t, 'way/lister');
    expect(lister.duplicateCandidateIds).toEqual([ids.survivor]);
  });

  test('an id a third live body holds too is a split, never the survivor the first two make', async () => {
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    await load(t, [{ externalId: 'way/other', x: 5, osmId: 'way/other' }]);
    const other = await bodyByExternalId(t, 'way/other');
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.folded, { nhdId: SURVIVOR.nhdId });
      await ctx.db.patch(other._id, { nhdId: SURVIVOR.nhdId });
    });
    const result = await load(t, [
      {
        externalId: 'way/lister',
        x: 3,
        osmId: 'way/lister',
        reviewReasons: DUP,
        duplicateOf: [{ nhdId: SURVIVOR.nhdId }],
      },
    ]);
    // The survivor, its tombstone and `other` all hold the id: the import's own lookup reads that as
    // a split, so the partner resolves to none of them.
    expect(result.partners.flagged).toBe(0);
    expect((await bodyByExternalId(t, 'way/lister')).duplicateCandidateIds ?? []).toEqual([]);
  });

  test('a partner named only by the folded row’s ids is unresolved, never its survivor', async () => {
    const t = harness();
    await foldedBeforeTheFix(t);
    const result = await load(t, [
      {
        externalId: 'way/lister',
        x: 3,
        osmId: 'way/lister',
        reviewReasons: DUP,
        duplicateOf: [{ osmId: FOLDED.osmId, nhdId: FOLDED.nhdId }],
      },
    ]);
    expect(result.partners.flagged).toBe(0);
    expect((await bodyByExternalId(t, 'way/lister')).duplicateCandidateIds ?? []).toEqual([]);
  });
});

describe('the merge leaves catalog ids where they were', () => {
  test('mergeBodyInto moves no id; the survivor’s next line still finds it, once', async () => {
    const t = harness();
    await load(t, [SURVIVOR, FOLDED]);
    const survivor = await bodyByExternalId(t, SURVIVOR.externalId);
    const folded = await bodyByExternalId(t, FOLDED.externalId);
    await t.run(async (ctx) => {
      await mergeBodyInto(ctx, { survivor, loser: folded, reason: 'Absorbed by the merge' });
    });
    const after = await t.run((ctx) => ctx.db.get(survivor._id));
    const tomb = await t.run((ctx) => ctx.db.get(folded._id));
    expect(after?.threeDhpId).toBeUndefined();
    expect(tomb).toMatchObject({ osmId: 'way/242673473', nhdId: '136017702', threeDhpId: 'KJSJF' });
    // The merge's next campaign: the survivor's own line carries the folded 3DHP id, and lands.
    expect(await load(t, [N7_4_LINE])).toMatchObject({
      updated: 1,
      queuedForMerge: 0,
      followedMerges: 1,
    });
    expect((await t.run((ctx) => ctx.db.get(survivor._id)))?.threeDhpId).toBe('KJSJF');
  });
});

describe('the repair for a body flagged against its own tombstone (dry by default)', () => {
  /** Dev's Divol Pond after n7-4: folded, and the survivor flagged against its merged-away half. */
  async function devDivol(t: T) {
    const ids = await foldedBeforeTheFix(t);
    await t.run((ctx) =>
      ctx.db.patch(ids.survivor, {
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [ids.folded],
        dedupEvidence: [{ otherId: ids.folded, reason: 'catalog-id' }],
      }),
    );
    return ids;
  }

  test('a dry run names the false flag, and writes nothing', async () => {
    const t = harness();
    const ids = await devDivol(t);
    const before = await t.run((ctx) => ctx.db.get(ids.survivor));
    const dry = await t.mutation(internal.waterBodies.repairMergedAway, {});
    expect(dry).toMatchObject({
      applied: false,
      scanned: 1,
      flagsCleared: [{ body: ids.survivor, name: 'Divol Pond', tombstone: ids.folded }],
      deadEnds: [],
      isDone: true,
    });
    expect(await t.run((ctx) => ctx.db.get(ids.survivor))).toEqual(before);
  });

  test('applied: the flag clears, ids stay put, a second run finds nothing, the next load lands', async () => {
    const t = harness();
    const ids = await devDivol(t);
    await t.mutation(internal.waterBodies.repairMergedAway, { apply: true });
    const survivor = await t.run((ctx) => ctx.db.get(ids.survivor));
    expect(survivor).toMatchObject({ dedupStatus: 'clean' });
    expect(survivor?.duplicateCandidateIds).toBeUndefined();
    expect(survivor?.threeDhpId).toBeUndefined();
    const again = await t.mutation(internal.waterBodies.repairMergedAway, { apply: true });
    expect(again).toMatchObject({ flagsCleared: [] });
    expect(await load(t, [N7_4_LINE])).toMatchObject({
      updated: 1,
      queuedForMerge: 0,
      followedMerges: 1,
    });
    expect(await openPairs(t)).toEqual([]);
  });

  test('a partner the tombstone listed is cleared too; a dead end is named and left', async () => {
    const t = harness();
    const ids = await foldedBeforeTheFix(t);
    await load(t, [{ externalId: 'way/other', x: 3, osmId: 'way/other' }]);
    const other = await bodyByExternalId(t, 'way/other');
    await load(t, [{ externalId: 'way/lost', x: 6, osmId: 'way/lost' }]);
    const lost = await bodyByExternalId(t, 'way/lost');
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.folded, { duplicateCandidateIds: [other._id] });
      await ctx.db.patch(other._id, {
        dedupStatus: 'suspected_duplicate',
        duplicateCandidateIds: [ids.folded],
      });
      await ctx.db.patch(lost._id, { dedupStatus: 'merged', mergedIntoId: lost._id });
    });
    const result = await t.mutation(internal.waterBodies.repairMergedAway, { apply: true });
    expect(result.flagsCleared).toEqual([
      { body: other._id, name: 'Divol Pond', tombstone: ids.folded },
    ]);
    expect(result.deadEnds).toEqual([lost._id]);
    expect((await t.run((ctx) => ctx.db.get(other._id)))?.dedupStatus).toBe('clean');
  });

  test('a row merged with no pointer is named as a dead end, never passed over in silence', async () => {
    const t = harness();
    await load(t, [{ externalId: 'way/adrift', osmId: 'way/adrift' }]);
    const adrift = await bodyByExternalId(t, 'way/adrift');
    await t.run((ctx) => ctx.db.patch(adrift._id, { dedupStatus: 'merged' }));
    const result = await t.mutation(internal.waterBodies.repairMergedAway, {});
    expect(result).toMatchObject({ scanned: 1, flagsCleared: [], deadEnds: [adrift._id] });
  });

  test('a full page at its heaviest — every tombstone’s survivor and every partner it lists flagged — applies in one call', async () => {
    // The job's writes scale with the flags it finds: a page of tombstones, each clearing its survivor
    // and up to a group of partners. Held to the harness's transaction limits at that worst case.
    const t = harness();
    const n = MERGED_AWAY_REPAIR_PAGE;
    const k = DEDUP_GROUP_CAP;
    const recs = Array.from({ length: n * (k + 2) }, (_, i) => ({
      externalId: `way/r${i}`,
      x: i * 2,
      osmId: `way/r${i}`,
    }));
    for (let i = 0; i < recs.length; i += 50) await load(t, recs.slice(i, i + 50));
    const rows = await Promise.all(recs.map((r) => bodyByExternalId(t, r.externalId)));
    await t.run(async (ctx) => {
      for (let g = 0; g < n; g++) {
        const [survivor, tomb, ...partners] = rows.slice(g * (k + 2), (g + 1) * (k + 2));
        if (survivor === undefined || tomb === undefined) throw new Error('fixture');
        await ctx.db.patch(tomb._id, {
          dedupStatus: 'merged',
          mergedIntoId: survivor._id,
          duplicateCandidateIds: partners.map((p) => p._id),
        });
        for (const body of [survivor, ...partners]) {
          await ctx.db.patch(body._id, {
            dedupStatus: 'near_certain',
            duplicateCandidateIds: [tomb._id],
          });
        }
      }
    });
    const result = await t.mutation(internal.waterBodies.repairMergedAway, { apply: true });
    expect(result.flagsCleared).toHaveLength(n * (k + 1));
    const flagged = await t.run(async (ctx) =>
      (await ctx.db.query('waterBodies').collect()).filter((b) => b.dedupStatus === 'near_certain'),
    );
    expect(flagged).toEqual([]);
  });
});
