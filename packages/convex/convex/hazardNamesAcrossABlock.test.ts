/** What a reader is told of the people behind a hazard: across a block (D32), and of a private profile (D65). */
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOTIFICATIONS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

const answer = (
  who: { as: ReturnType<ReturnType<typeof convexTest>['withIdentity']> },
  hazardId: Id<'hazards'>,
) =>
  who.as.mutation(api.hazardConfirmations.confirm, {
    hazardId,
    verdict: 'still_there',
    via: 'app_open_nearby',
  });

async function world(seesTheOther: 'blocked them' | 'was blocked by them' | 'no block') {
  const t = convexTest(schema, modules);
  const person = async (name: string, profileVisibility: 'public' | 'private' = 'public') => {
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: name,
        displayName: `The ${name}`,
        username: name,
        profileImageUrl: `https://example.test/${name}.jpg`,
        driveTimePrefMinutes: 60,
        profileVisibility,
        notificationPrefs: NOTIFICATIONS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: Date.now(),
      }),
    );
    return { id, as: t.withIdentity({ subject: name }) };
  };
  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Test Pond',
      searchText: 'Test Pond',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
  const mark = (who: Awaited<ReturnType<typeof person>>) =>
    who.as.mutation(api.hazards.create, {
      waterBodyId,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
      radiusMeters: 40,
    });
  const reader = await person('reader');
  const reporter = await person('reporter');
  const confirmer = await person('confirmer');
  const privately = await person('privately', 'private');
  const hazardId = await mark(reporter);
  for (const who of [confirmer, privately]) await answer(who, hazardId);
  const block = async (other: Id<'profiles'>) => {
    if (seesTheOther === 'no block') return;
    const [blockerId, blockedId] =
      seesTheOther === 'blocked them' ? [reader.id, other] : [other, reader.id];
    await t.run((ctx) => ctx.db.insert('blocks', { blockerId, blockedId, createdAt: Date.now() }));
  };
  await block(reporter.id);
  await block(confirmer.id);
  return { t, reader, reporter, confirmer, privately, hazardId, waterBodyId, mark, person };
}

describe.each(['blocked them', 'was blocked by them'] as const)('a reader who %s', (how) => {
  test("the reporter's page is gone, and the hazard is there", async () => {
    const { reader, hazardId } = await world(how);
    expect(
      await reader.as.query(api.profiles.getPublicProfile, { username: 'reporter' }),
    ).toBeNull();
    expect(await reader.as.query(api.hazards.get, { hazardId })).not.toBeNull();
  });

  test('the hazard says nothing of who reported it, and is the same hazard', async () => {
    const { t, reader, reporter, hazardId } = await world(how);
    const hazard = await reader.as.query(api.hazards.get, { hazardId });
    expect(hazard).not.toHaveProperty('reporterName');
    expect(JSON.stringify(hazard)).not.toContain(reporter.id);
    // All of it that somebody signed out is given: a block takes a name off a warning and nothing else (D3).
    expect(hazard).toEqual(await t.query(api.hazards.get, { hazardId }));
  });

  test('nor does their own answer about it: that the reporter gave one, and not who they are', async () => {
    const { t, reader, reporter, hazardId } = await world(how);
    await answer(reporter, hazardId);
    const read = async () => {
      const votes = await reader.as.query(api.hazardConfirmations.listForHazard, { hazardId });
      expect(votes).toHaveLength(3);
      return { votes, theirs: votes.filter((vote) => vote.isAuthor) };
    };
    const { votes, theirs } = await read();
    expect(theirs).toHaveLength(1);
    expect(theirs[0]).toMatchObject({ verdict: 'still_there' });
    expect(theirs[0]).not.toHaveProperty('displayName');
    expect(theirs[0]).not.toHaveProperty('userId');
    expect(JSON.stringify(votes)).not.toContain(reporter.id);
    // Staff still see who it is.
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    expect((await read()).theirs).toMatchObject([
      { userId: reporter.id, displayName: 'The reporter' },
    ]);
  });

  test('somebody who confirmed it is counted, and not named or given by id', async () => {
    const { t, reader, confirmer, hazardId, person } = await world(how);
    const other = await person('other');
    await answer(other, hazardId);
    const read = () => reader.as.query(api.hazardConfirmations.listForHazard, { hazardId });
    const votes = await read();
    expect(votes.map((vote) => vote.verdict)).toEqual(Array(3).fill('still_there'));
    expect(JSON.stringify(votes)).not.toContain(confirmer.id);
    // Only the one with no block between them: "Confirmed by The other and 2 others".
    expect(votes.flatMap((vote) => vote.displayName ?? [])).toEqual(['The other']);
    expect((await reader.as.query(api.hazards.get, { hazardId }))?.confirmCount).toBe(3);
    // Nobody else's page changes, and staff still see who it is.
    const named = { userId: confirmer.id, displayName: 'The confirmer' };
    const others = await other.as.query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(others).toContainEqual(expect.objectContaining(named));
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    expect(await read()).toContainEqual(expect.objectContaining(named));
  });

  test('nor on a pin another was folded into', async () => {
    const { t, reader, confirmer, hazardId, person, mark } = await world(how);
    const other = await person('other');
    const second = await mark(other);
    await answer(confirmer, second);
    const survivor = await foldTogether(t, hazardId, second);
    for (const id of [hazardId, second, survivor]) {
      const votes = await reader.as.query(api.hazardConfirmations.listForHazard, { hazardId: id });
      expect(votes.length).toBeGreaterThan(0);
      expect(JSON.stringify(votes)).not.toContain(confirmer.id);
      expect(JSON.stringify(votes)).not.toContain('The confirmer');
    }
  });

  test('a list and the map have the hazard, and not whose it is', async () => {
    const { reader, reporter, hazardId, waterBodyId } = await world(how);
    const listed = await reader.as.query(api.hazards.listForBody, { waterBodyId });
    const { hazards } = await reader.as.query(api.hazards.listInViewport, {
      viewport: { minLat: -90, minLng: -180, maxLat: 90, maxLng: 180 },
    });
    for (const rows of [listed, hazards]) {
      expect(rows.map((row) => row._id)).toEqual([hazardId]);
      expect(JSON.stringify(rows)).not.toContain(reporter.id);
      expect(JSON.stringify(rows)).not.toContain('The reporter');
    }
  });

  test('a moderator is still told whose it is', async () => {
    const { t, reader, reporter, hazardId } = await world(how);
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    expect(await reader.as.query(api.hazards.get, { hazardId })).toMatchObject({
      reporterName: 'The reporter',
      createdByUserId: reporter.id,
    });
  });

  test('the pins drawn as one with it keep the name back, and send no id', async () => {
    const { t, reader, reporter, hazardId, mark } = await world(how);
    const mine = await mark(reader);
    const survivor = await foldTogether(t, hazardId, mine);
    const pins = await reader.as.query(api.hazards.listClusterMembers, { hazardId: survivor });
    expect(pins.map((pin) => pin.reporterName).sort()).toEqual(['The reader', undefined]);
    expect(JSON.stringify(pins)).not.toContain(reporter.id);
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    const told = await reader.as.query(api.hazards.listClusterMembers, { hazardId: survivor });
    expect(told.map((pin) => pin.reporterName).sort()).toEqual(['The reader', 'The reporter']);
  });
});

/** What's in an answer, key by key, with each value's kind for the value. */
const shapeOf = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(shapeOf)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, shapeOf(each)]))
      : typeof value;

describe.each(['blocked them', 'was blocked by them'] as const)(
  'across a block, to a reader who %s, and for an account that was deleted',
  (how) => {
    test.each([
      ['asked for', { deletionRequestedAt: 1, profileVisibility: 'private' as const }],
      ['done', { status: 'deleted' as const, profileVisibility: 'private' as const }],
    ])('the hazard’s page is sent the same, with the deletion %s', async (_, gone) => {
      const scene = async (of: typeof how | 'no block') => {
        const w = await world(of);
        const mine = await w.mark(w.reader);
        await answer(w.reporter, mine);
        return { ...w, survivor: await foldTogether(w.t, w.hazardId, mine) };
      };
      const read = async ({
        reader,
        reporter,
        survivor: hazardId,
      }: Awaited<ReturnType<typeof scene>>) => {
        const sent = {
          page: await reader.as.query(api.hazards.get, { hazardId }),
          pins: await reader.as.query(api.hazards.listClusterMembers, { hazardId }),
          answers: await reader.as.query(api.hazardConfirmations.listForHazard, { hazardId }),
        };
        expect(sent.pins).toHaveLength(2);
        for (const who of [reporter.id, 'The reporter', 'Deleted skater'])
          expect(JSON.stringify(sent)).not.toContain(who);
        return shapeOf(sent);
      };
      const acrossABlock = await scene(how);
      const deleted = await scene('no block');
      await deleted.t.run(async (ctx) => {
        await ctx.db.patch(deleted.reporter.id, { ...gone, displayName: 'Deleted skater' });
        // Somebody the block is with as well: held alike, so that only the reporter differs.
        await ctx.db.patch(deleted.confirmer.id, { profileVisibility: 'private' });
      });
      expect(await read(deleted)).toEqual(await read(acrossABlock));
    });
  },
);

describe('with no block', () => {
  test('a reporter on their way out is still told a hazard is theirs, and staff what’s left of the name', async () => {
    const { t, reader, reporter, hazardId: first, mark } = await world('no block');
    const hazardId = await foldTogether(t, first, await mark(reporter));
    await t.run((ctx) =>
      ctx.db.patch(reporter.id, { deletionRequestedAt: 1, displayName: 'Deleted skater' }),
    );
    const theirs = await reporter.as.query(api.hazards.get, { hazardId });
    expect(theirs?.createdByUserId).toBe(reporter.id);
    expect(theirs).not.toHaveProperty('reporterName');
    // Nor on the pins drawn as one with it: they read their own as everybody does.
    const pins = await reporter.as.query(api.hazards.listClusterMembers, { hazardId });
    expect(pins.map((pin) => pin.reporterName)).toEqual([undefined, undefined]);
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    expect(await reader.as.query(api.hazards.get, { hazardId })).toMatchObject({
      reporterName: 'Deleted skater',
      createdByUserId: reporter.id,
    });
  });

  test('the hazard names its reporter, and its own reporter is told it is theirs', async () => {
    const { reader, reporter, hazardId } = await world('no block');
    for (const who of [reader, reporter]) {
      expect(await who.as.query(api.hazards.get, { hazardId })).toMatchObject({
        reporterName: 'The reporter',
        createdByUserId: reporter.id,
      });
    }
  });

  test('a private confirmer is counted with no name and no id, and still finds their own answer', async () => {
    const { reader, confirmer, privately, hazardId } = await world('no block');
    const votes = await reader.as.query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(votes).toHaveLength(2);
    expect(votes.find((vote) => vote.userId === confirmer.id)?.displayName).toBe('The confirmer');
    expect(JSON.stringify(votes)).not.toContain(privately.id);
    const theirs = await privately.as.query(api.hazardConfirmations.listForHazard, { hazardId });
    expect(theirs.find((vote) => vote.userId === privately.id)?.verdict).toBe('still_there');
  });

  test('where somebody stood to answer goes to nobody, staff and signed out included', async () => {
    const { t, reader, person, hazardId } = await world('no block');
    const near = await person('near');
    const atCoord = { lat: 0.512345, lng: 0.5 };
    await near.as.mutation(api.hazardConfirmations.confirm, {
      hazardId,
      verdict: 'still_there',
      via: 'app_open_nearby',
      atCoord,
    });
    const stored = await t.run((ctx) => ctx.db.query('hazardConfirmations').collect());
    expect(stored.map((vote) => vote.atCoord)).toContainEqual(atCoord);
    await t.run((ctx) => ctx.db.patch(reader.id, { role: 'moderator' }));
    for (const who of [near.as, reader.as, t]) {
      const votes = await who.query(api.hazardConfirmations.listForHazard, { hazardId });
      expect(votes).toHaveLength(3);
      for (const vote of votes) expect(vote).not.toHaveProperty('atCoord');
    }
  });

  test('a list and the map say which pins are the reader’s own, and nobody else’s', async () => {
    const { reader, reporter, hazardId, waterBodyId, mark } = await world('no block');
    const mine = await mark(reader);
    const whose = (rows: { _id: string; createdByUserId?: string }[]) =>
      new Map(rows.map((row) => [row._id, row.createdByUserId]));
    const viewport = { minLat: -90, minLng: -180, maxLat: 90, maxLng: 180 };
    for (const [who, own, other] of [
      [reader, mine, hazardId],
      [reporter, hazardId, mine],
    ] as const) {
      const listed = await who.as.query(api.hazards.listForBody, { waterBodyId });
      const { hazards } = await who.as.query(api.hazards.listInViewport, { viewport });
      for (const rows of [whose(listed), whose(hazards)]) {
        expect(rows.size).toBe(2);
        expect(rows.get(own)).toBe(who.id);
        expect(rows.get(other)).toBeUndefined();
      }
    }
  });
});
