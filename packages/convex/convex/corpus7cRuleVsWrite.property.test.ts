/**
 * **One rule, two answers, for 7c's lanes — proved by property** (B01-7c, the independent review's
 * widening of 7b's `corpusRuleVsWrite.property.test.ts`): for random worlds, what the reads offer is
 * what the writes do.
 *
 * - **Place names**: a place name open, placed or dismissed (its decider on file or not), on a lake or
 *   none; *Set lake* naming its own lake, another or one merged away; *Set spellings* the same, new or
 *   blank; a moderator or an admin. For every verb, the list row's `can` (`corpusTasks.listPage`,
 *   the name's tab) equals the item's (`corpusTasks.item`), and the write agrees: a verb allowed is
 *   accepted — or refused only by its argument's own check (`placeNameLakeRefusal`,
 *   `placeNameSpellingsRefusal`: the rule has no argument to ask, as Name conflicts' *Pick*); a verb
 *   refused is refused in the same sentence.
 * - **Chord re-fits**: a corner bay re-fit held back or applied unseen, or a bay whose mouth went
 *   stale; its side row standing, gone, or with its re-fit lost; settled first by another moderator,
 *   or its bay delisted; a moderator or an admin. For each of the four takes, the item's `can` for the
 *   verb the take asks (`verbOfTake`): drawn and allowed ⇒ accepted; drawn and refused ⇒ refused in
 *   that sentence; not drawn ⇒ refused. The row's `can` (the light read off the lake's library row)
 *   equals the item's wherever the task has a row.
 *
 * Every write runs in a fresh world built from the same spec. `CORPUS_PROPERTY_RUNS` scales the runs.
 */

import { NOTIFICATION_PREF_DEFAULTS, placeNameRef, refitOutcomeOf } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { verbOfTake } from './corpusRefits';
import type { CorpusCan } from './lib/corpusRules';
import { placeNameLakeRefusal, placeNameSpellingsRefusal } from './lib/corpusRules/placeNames';
import { refitTaskKeyOf } from './lib/corpusTasks';
import { placeNameSearchText } from './lib/placeNameRows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
/** The re-stamp is a scheduled chain: fake timers from before the first schedule. */
function harness() {
  vi.useFakeTimers();
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));

async function person(t: T, subject: string, role: Doc<'profiles'>['role']) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

function rect(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

/** The write's answer: `null` accepted, else its message. */
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: Error) => e.message,
  );

// ── Place names ──────────────────────────────────────────────────────────────────────────────────

type NameSpec = {
  status: 'open' | 'placed' | 'dismissed';
  deciderOnFile: boolean;
  onLake: boolean;
  target: 'own' | 'other' | 'merged';
  spell: 'same' | 'new' | 'blank';
  role: 'moderator' | 'admin';
};

const nameSpec: fc.Arbitrary<NameSpec> = fc.record({
  status: fc.constantFrom('open', 'placed', 'dismissed'),
  deciderOnFile: fc.boolean(),
  onLake: fc.boolean(),
  target: fc.constantFrom('own', 'other', 'merged'),
  spell: fc.constantFrom('same', 'new', 'blank'),
  role: fc.constantFrom('moderator', 'admin'),
});

const NAME_VERBS = ['setLake', 'dismissPlaceName', 'reopenPlaceName', 'setSpellings'] as const;

async function nameWorld(s: NameSpec) {
  const t = harness();
  const who = await person(t, 'viewer', s.role);
  const decider = await person(t, 'decider', 'moderator');
  const lakeOf = (name: string, extra: Partial<Doc<'waterBodies'>> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name,
        searchText: name,
        type: 'lakePond' as const,
        source: 'osm' as const,
        polygon: rect(-73.5, 44, -72.5, 45),
        bbox: { minLat: 44, minLng: -73.5, maxLat: 45, maxLng: -72.5 },
        centroid: { lat: 44.5, lng: -73 },
        surfaceAreaSqM: 8.7e9,
        states: ['VT'],
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
        ...extra,
      }),
    );
  const own = await lakeOf('Lake One');
  const other = await lakeOf('Lake Two');
  const merged = await lakeOf('Lake Gone', { dedupStatus: 'merged' });
  const id = await t.run((ctx) => {
    const row = {
      name: 'Gull Ledge',
      aliases: ['Gull Ledges'],
      askKey: 'gull ledge|',
      messages: 3,
      skatedMessages: 1,
      states: ['VT'],
      status: s.status,
      ...(s.onLake ? { waterBodyId: own, lakeLabel: 'Lake One · VT' } : {}),
      ...(s.status !== 'open' && s.deciderOnFile
        ? { decidedByUserId: decider.id, decidedAt: Date.now() }
        : {}),
      ...(s.status === 'dismissed' ? { dismissReason: 'too_vague' as const } : {}),
      createdAt: 1,
      updatedAt: 1,
    };
    return ctx.db.insert('corpusPlaceNames', { ...row, searchText: placeNameSearchText(row) });
  });
  const target = s.target === 'own' ? own : s.target === 'other' ? other : merged;
  const spellings =
    s.spell === 'same'
      ? { name: 'Gull Ledge', aliases: ['Gull Ledges'] }
      : s.spell === 'new'
        ? { name: 'Gull Ledge', aliases: ['Gulls Ledge'] }
        : { name: '   ', aliases: [] };
  return { t, who, id, target, spellings };
}

/** The write a verb runs, and the refusal its argument's own check would give (the rule's leeway). */
async function nameWrite(s: NameSpec, verb: (typeof NAME_VERBS)[number]) {
  const w = await nameWorld(s);
  const row = (await w.t.run((ctx) => ctx.db.get(w.id))) as Doc<'corpusPlaceNames'>;
  const args = { id: w.id };
  switch (verb) {
    case 'setLake': {
      const lake = await w.t.run((ctx) => ctx.db.get(w.target));
      return {
        written: await outcome(
          w.who.as.mutation(api.corpusPlaceNames.setLake, { ...args, waterBodyId: w.target }),
        ),
        argument: placeNameLakeRefusal(row, lake),
      };
    }
    case 'dismissPlaceName':
      return {
        written: await outcome(
          w.who.as.mutation(api.corpusPlaceNames.dismiss, { ...args, reason: 'other' }),
        ),
        argument: null,
      };
    case 'reopenPlaceName':
      return {
        written: await outcome(w.who.as.mutation(api.corpusPlaceNames.reopen, args)),
        argument: null,
      };
    case 'setSpellings': {
      const checked = placeNameSpellingsRefusal(row, w.spellings.name, w.spellings.aliases);
      return {
        written: await outcome(
          w.who.as.mutation(api.corpusPlaceNames.setSpellings, { ...args, ...w.spellings }),
        ),
        argument: 'refused' in checked ? checked.refused : null,
      };
    }
  }
}

async function checkName(s: NameSpec) {
  const label = JSON.stringify(s);
  const w = await nameWorld(s);
  const { item } = await w.who.as.query(api.corpusTasks.item, { ref: placeNameRef(w.id) });
  if (item?.lane !== 'placeNames') throw new Error(`${label}: no place-name item`);
  const page = await w.who.as.query(api.corpusTasks.listPage, {
    lane: 'placeNames',
    tab: s.status,
  });
  const row = page.rows.find((r) => r.lane === 'placeNames' && r.id === w.id);
  expect(row?.can, `${label}: the row's can is the item's`).toEqual(item.can);
  for (const verb of NAME_VERBS) {
    const read = (item.can as CorpusCan)[verb];
    expect(read, `${label}: ${verb} is drawn`).not.toBeUndefined();
    const { written, argument } = await nameWrite(s, verb);
    if (read === null) {
      expect(written, `${label}: ${verb} offered; only its argument's check may refuse`).toBe(
        argument,
      );
    } else {
      expect(written, `${label}: ${verb} refused in the rule's words`).toBe(read);
    }
  }
}

describe('Place names: the rule against the write', () => {
  test(
    'row and item draw the same can, and every write agrees with it',
    async () => {
      await fc.assert(fc.asyncProperty(nameSpec, checkName), { numRuns: 12 * RUNS });
    },
    120_000 * RUNS,
  );
});

// ── Chord re-fits ────────────────────────────────────────────────────────────────────────────────

/** The south-east corner, cut by a chord (the D215 suite's). */
const CORNER = {
  a: { lat: 44.2, lng: -72.5 },
  b: { lat: 44.0, lng: -72.7 },
  side: { lat: 44.05, lng: -72.64 },
  sagittaM: 0,
};
const WEST = {
  a: { lat: 44.2, lng: -73.5 },
  b: { lat: 44.0, lng: -73.3 },
  side: { lat: 44.01, lng: -73.49 },
  sagittaM: 0,
};
const lakeAt = (maxLng: number) => rect(-73.5, 44.0, maxLng, 45.0);

function reimport(t: T, polygon: Polygon, campaignId: string) {
  const ring = polygon.coordinates[0] ?? [];
  const lngs = ring.map((p) => p[0] as number);
  const lats = ring.map((p) => p[1] as number);
  return t.mutation(internal.waterBodies.importCanonical, {
    campaignId,
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'way/1',
        osmId: 'way/1',
        name: 'Lake Champlain',
        type: 'lakePond' as const,
        polygon,
        bbox: {
          minLat: Math.min(...lats),
          minLng: Math.min(...lngs),
          maxLat: Math.max(...lats),
          maxLng: Math.max(...lngs),
        },
        centroid: { lat: 44.5, lng: -73.0 },
        surfaceAreaSqM: 7.8e9 + Math.max(...lngs),
      },
    ],
  });
}

type RefitSpec = {
  review: 'heldBack' | 'applied' | 'stale';
  side: 'standing' | 'gone' | 'refitLost';
  after: 'nothing' | 'settledElsewhere' | 'bayDelisted';
  role: 'moderator' | 'admin';
};

const refitSpec: fc.Arbitrary<RefitSpec> = fc.record({
  review: fc.constantFrom('heldBack', 'applied', 'stale'),
  side: fc.constantFrom('standing', 'gone', 'refitLost'),
  after: fc.constantFrom('nothing', 'settledElsewhere', 'bayDelisted'),
  role: fc.constantFrom('moderator', 'admin'),
});

const TAKES = ['refit', 'drawn', 'reclip', 'asIs'] as const;

async function refitWorld(s: RefitSpec) {
  const t = harness();
  const who = await person(t, 'viewer', s.role);
  const other = await person(t, 'other', 'moderator');
  await reimport(t, lakeAt(-72.5), 'campaign-base');
  const lake = (await t.run((ctx) => ctx.db.query('waterBodies').first())) as Doc<'waterBodies'>;
  const { subAreaId: bay } = await other.as.mutation(api.subAreas.createFromChord, {
    waterBodyId: lake._id,
    name: 'Corner Bay',
    mouth: s.review === 'stale' ? WEST : CORNER,
  });
  if (s.review === 'stale') {
    // An islet right at the mouth's end, the west shore moved off it: the mouth no longer derives.
    await reimport(
      t,
      {
        type: 'Polygon',
        coordinates: [
          rect(-73.52, 44.02, -72.5, 45.0).coordinates[0] as number[][],
          rect(-73.502, 44.198, -73.498, 44.202).coordinates[0] as number[][],
        ],
      },
      'campaign-moved',
    );
  } else {
    await reimport(t, lakeAt(s.review === 'heldBack' ? -72.3 : -72.6), 'campaign-moved');
  }
  if (s.side !== 'standing') {
    await t.run(async (ctx) => {
      const rows = await ctx.db
        .query('subAreaRefits')
        .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay))
        .collect();
      for (const row of rows) {
        if (s.side === 'gone') await ctx.db.delete(row._id);
        else await ctx.db.patch(row._id, { notKept: undefined });
      }
    });
    await t.mutation(internal.corpusTaskJobs.syncBayOne, { subAreaId: bay });
  }
  const taskOf = async () =>
    (await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(bay)))
        .first(),
    )) as Doc<'corpusTasks'>;
  const task = await taskOf();
  if (s.after === 'settledElsewhere') {
    // Settled first in another tab, with the first take its review accepts.
    for (const take of TAKES) {
      const done = await outcome(
        other.as.mutation(api.corpusRefits.settleRefit, { taskId: task._id, take }),
      );
      if (done === null) break;
    }
  } else if (s.after === 'bayDelisted') {
    await other.as.mutation(api.subAreas.remove, { subAreaId: bay });
  }
  return { t, who, bay, task: await taskOf() };
}

async function checkRefit(s: RefitSpec) {
  const label = JSON.stringify(s);
  const w = await refitWorld(s);
  const { item } = await w.who.as.query(api.corpusTasks.item, { ref: w.task._id });
  const can = item !== null && 'can' in item ? (item.can as CorpusCan) : null;
  // The row, wherever the task lists: its open facet, or the decided tab.
  const tab = w.task.status === 'open' ? (w.task.facet as string) : 'decided';
  const page = await w.who.as.query(api.corpusTasks.listPage, { lane: 'chordRefits', tab });
  const row = page.rows.find((r) => 'taskId' in r && r.taskId === w.task._id);
  if (row !== undefined) {
    expect(row.can, `${label}: the row's can is the item's`).toEqual(can);
  }
  const bay = (await w.t.run((ctx) => ctx.db.get(w.bay))) as Doc<'waterBodySubAreas'>;
  const stored = refitOutcomeOf(bay);
  for (const take of TAKES) {
    const verb = verbOfTake(take, stored);
    const read = can === null ? undefined : can[verb];
    const fresh = await refitWorld(s);
    const written = await outcome(
      fresh.who.as.mutation(api.corpusRefits.settleRefit, { taskId: fresh.task._id, take }),
    );
    if (read === null) {
      expect(written, `${label}: ${take} offered, but the write refused`).toBeNull();
    } else if (read !== undefined) {
      expect(written, `${label}: ${take} refused in the rule's words`).toBe(read);
    } else {
      expect(written, `${label}: ${take} not drawn, but the write accepted it`).not.toBeNull();
    }
  }
}

describe('Chord re-fits: the rule against the write', () => {
  test(
    'row and item draw the same can, and every take agrees with it',
    async () => {
      await fc.assert(fc.asyncProperty(refitSpec, checkRefit), { numRuns: 6 * RUNS });
    },
    240_000 * RUNS,
  );
});
