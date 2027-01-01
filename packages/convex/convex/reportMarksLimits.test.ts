import { askLeftOut, type PostCardData, splitLeftOut } from '@skating/core';
import type { Polygon } from 'geojson';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  harness,
  NOW,
  OFF_ICE,
  type Person,
  pinArgs,
  post,
  seedLake,
  seedPerson,
  type T,
} from '../test/accidentFixtures';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { AUTHOR_PINS_READ } from './lib/reportMarks';

/**
 * **What a report and a page of cards read of hazards, at the heaviest the app lets anyone draw** (D655). The
 * harness holds Convex's own limits, so a read past one throws here as it would there. A pin 5 km across is
 * stored with every point of the shore it covers: about 160 KB of it on the lake below, where an ordinary one
 * is half a KB. Nothing may fail over that, and nothing unread may read as nothing there (D3).
 */

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  // The suite's own after-test read of every lake has nothing to say of pins, and is slow over these.
  (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
});

/** An outline with as many points as one ring may have. */
const SHORE: Polygon = {
  type: 'Polygon',
  coordinates: [
    Array.from({ length: 8_001 }, (_, i) => {
      const turn = ((i % 8_000) / 8_000) * 2 * Math.PI;
      const r = i % 2 === 1 ? 0.03 : 0.029;
      return [0.5 + r * Math.cos(turn), 0.5 + r * Math.sin(turn)];
    }),
  ],
};
const PLAIN = { accident: undefined, observedFrom: 'on_ice' as const };
const WIDE = { radiusMeters: 5_000, type: 'pressure_ridge', seenAt: OFF_ICE };

async function world() {
  const t = harness();
  const lake = await seedLake(t, 'Long Lake', {
    polygon: SHORE,
    bbox: { minLat: 0.47, minLng: 0.47, maxLat: 0.53, maxLng: 0.53 },
  });
  return { t, lake, author: await seedPerson(t, 'Pat'), reader: await seedPerson(t, 'reader') };
}

/** `count` more like the one `by` draws here: the first through the app, so it's as the app stores it. */
async function wide(t: T, by: Person, waterBodyId: Id<'waterBodies'>, count: number, over = {}) {
  const first = await by.as.mutation(api.hazards.create, {
    waterBodyId,
    ...pinArgs({ ...WIDE, ...over }),
  } as never);
  for (let left = count - 1; left > 0; left -= 20) {
    await t.run(async (ctx) => {
      const row = await ctx.db.get(first as Id<'hazards'>);
      if (row === null) throw new Error('no pin');
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < Math.min(20, left); i++) await ctx.db.insert('hazards', rest);
    });
  }
  return first as Id<'hazards'>;
}

describe('the heaviest hazards there can be', () => {
  test('a page of cards is still a page, and the ones not read for say there may be more', async () => {
    const { t, lake, author, reader } = await world();
    for (let i = 0; i < 20; i++) await post(author, lake, PLAIN);
    await wide(t, author, lake, AUTHOR_PINS_READ);
    const { page } = await reader.as.query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null },
    } as never);
    const cards = page.flatMap((p: { reports: object[] }) => p.reports) as {
      hazardTypes?: string[];
      hazardsUnread?: true;
    }[];
    expect(cards).toHaveLength(20);
    expect(cards[0]?.hazardTypes?.[0]).toBe('pressure_ridge');
    // Every card names one or owns up to it: none is silent.
    for (const card of cards)
      expect((card.hazardTypes?.length ?? 0) > 0 || card.hazardsUnread === true).toBe(true);
    expect(cards.at(-1)).toMatchObject({ hazardsUnread: true });
    expect(cards.at(-1)).not.toHaveProperty('hazardTypes');
  });

  test('a page in groups is still a page, and what its thickness left out says what was marked there', async () => {
    const { t, lake, author, reader } = await world();
    const other = await seedPerson(t, 'Sam');
    const drilled = (inches: number) => ({
      ...PLAIN,
      iceThickness: { readings: [{ valueCm: inches * 2.54, method: 'measured' as const }] },
    });
    await other.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ seenAt: OFF_ICE }),
    } as never);
    const short = await post(other, lake, drilled(4));
    vi.setSystemTime(NOW + 60_000);
    for (let i = 0; i < 19; i++) await post(author, lake, drilled(i % 2 === 0 ? 4 : 6));
    await wide(t, author, lake, AUTHOR_PINS_READ);
    const { page } = await reader.as.query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null },
      filters: askLeftOut({ thicknessFloorCm: 5 * 2.54 }),
    } as never);
    const { posts, leftOut } = splitLeftOut(page as PostCardData[]);
    expect([posts.length, leftOut.length]).toEqual([9, 11]);
    // The ones left out spend the same room as the cards, and one author's share isn't another's.
    expect(posts.at(-1)?.reports[0]).toMatchObject({ hazardsUnread: true });
    expect(leftOut.find((r) => r.reportId === short)).toMatchObject({ thinIceMarked: true });
  });

  test('one person’s take no room on a page from the thin ice others marked', async () => {
    const { t, lake, author, reader } = await world();
    const other = await seedPerson(t, 'Sam');
    await other.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ seenAt: OFF_ICE }),
    } as never);
    const theirs = await post(other, lake, PLAIN);
    // Newer, so read first.
    vi.setSystemTime(NOW + 60_000);
    for (let i = 0; i < 19; i++) await post(author, lake, PLAIN);
    await wide(t, author, lake, AUTHOR_PINS_READ);
    const { page } = await reader.as.query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null },
    } as never);
    const cards = page.flatMap((p: { reports: object[] }) => p.reports) as {
      reportId: string;
      hazardsUnread?: true;
    }[];
    expect(cards).toHaveLength(20);
    expect(cards.at(-1)).toMatchObject({ reportId: theirs, thinIceMarked: true });
    expect(cards.at(-1)).not.toHaveProperty('hazardsUnread');
    expect(cards[0]).toMatchObject({ hazardsUnread: true });
  });

  test('an open report still opens, and counts what it could of its lake’s', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    const mine = await wide(t, author, lake, 5);
    // No more than a lake can have: past about a hundred of these, putting up another is what fails.
    await wide(t, reader, lake, 90);
    const seen = await reader.as.query(api.hazards.aroundReport, { reportId });
    expect(seen.also.map((h) => h.id)).toContain(mine);
    expect(seen.also).toHaveLength(5);
    expect(seen.onLakeCapped).toBe(true);
    expect(seen.onLake.length).toBeGreaterThan(10);
  });
});

describe('what isn’t read', () => {
  test('is never what an ordinary page of cards has', async () => {
    const { lake, author, reader } = await world();
    for (let i = 0; i < 10; i++)
      await author.as.mutation(api.hazards.create, {
        waterBodyId: lake,
        ...pinArgs({ seenAt: OFF_ICE }, i * 200),
      } as never);
    for (let i = 0; i < 20; i++) await post(author, lake, PLAIN);
    const { page } = await reader.as.query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null },
    } as never);
    expect(page).toHaveLength(20);
    expect(JSON.stringify(page)).not.toContain('hazardsUnread');
  });

  test('isn’t owned up to for the hazards somebody marks there in the weeks after', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    const card = async () =>
      (await reader.as.query(api.reports.recentCardsForBodies, { waterBodyIds: [lake] })).find(
        (c) => c.reportId === reportId,
      );
    const many = async (seenAt: number) => {
      const one = await author.as.mutation(api.hazards.create, {
        waterBodyId: lake,
        ...pinArgs({ seenAt }),
      } as never);
      await t.run(async (ctx) => {
        const row = await ctx.db.get(one as Id<'hazards'>);
        if (row === null) throw new Error('no pin');
        const { _id, _creationTime, ...rest } = row;
        for (let i = 0; i < AUTHOR_PINS_READ; i++) await ctx.db.insert('hazards', rest);
      });
    };
    vi.setSystemTime(NOW + 2 * DAY);
    await many(NOW + 2 * DAY);
    expect(await card()).not.toHaveProperty('hazardsUnread');
    // That many the same day, and it says so.
    vi.setSystemTime(NOW);
    const crowded = await world();
    const busy = await post(crowded.author, crowded.lake, PLAIN);
    const one = await crowded.author.as.mutation(api.hazards.create, {
      waterBodyId: crowded.lake,
      ...pinArgs({ seenAt: OFF_ICE }),
    } as never);
    await crowded.t.run(async (ctx) => {
      const row = await ctx.db.get(one as Id<'hazards'>);
      if (row === null) throw new Error('no pin');
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < AUTHOR_PINS_READ; i++) await ctx.db.insert('hazards', rest);
    });
    const [seen] = await crowded.reader.as.query(api.reports.recentCardsForBodies, {
      waterBodyIds: [crowded.lake],
    });
    expect(seen).toMatchObject({ reportId: busy, hazardsUnread: true, thinIceMarked: true });
  });

  test('isn’t what has healed: those take no room from the ones that haven’t', async () => {
    const { t, lake, author, reader } = await world();
    const reportId = await post(author, lake, PLAIN);
    const open = await reader.as.mutation(api.hazards.create, {
      waterBodyId: lake,
      ...pinArgs({ seenAt: OFF_ICE }),
    } as never);
    await t.run(async (ctx) => {
      const row = await ctx.db.get(open as Id<'hazards'>);
      if (row === null) throw new Error('no pin');
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < 320; i++)
        await ctx.db.insert('hazards', {
          ...rest,
          status: 'archived',
          firstReportedAt: OFF_ICE + i,
        });
    });
    const seen = await reader.as.query(api.hazards.aroundReport, { reportId });
    expect(seen.onLake).toEqual([open]);
    expect(seen).not.toHaveProperty('onLakeCapped');
  });
});
