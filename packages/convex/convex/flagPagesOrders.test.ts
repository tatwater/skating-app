/**
 * **Any order of presses ends where the last of them says** (D717). A decision with more flags than one
 * transaction takes closes them a page at a time behind it, and its undo opens them the same way, so a
 * second press lands among the first one's pages. Here two moderators hide, dismiss, restore and undo in
 * random orders, two flags a page, while flags come in and are withdrawn, and some pages fail and are run
 * again. Once everything has run, no flag may still be closed by a decision that is undone, which nobody
 * would see, or open on what a takedown pressed after it answered, and the stored Inbox must be what
 * its flags say.
 *
 * A page here fails three times at most, so none gives up: what the Inbox says of one that does is
 * `flagPagesFail.test.ts`'s.
 */

import { makeFunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { FLAG_PAGES } from './lib/inboxFlags';
import { fileMember, flagSource, PAGE_SEAM } from './lib/inboxItems';
import { inboxDrift } from './lib/inboxRepair';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const START = Date.UTC(2027, 0, 10, 12);
const PREFS = {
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
const PAGES: readonly string[] = FLAG_PAGES.map((p) => `inboxWrites:${p}`);
const CHECK = 'inboxWrites:checkFlagsPage';
/** Five people's flags are there from the start; the two moderators can send one as well. */
const SENDERS = 5;
const FAILS_MAX = 3;

beforeEach(() => {
  PAGE_SEAM.sources = 2;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: START });
});
afterEach(() => {
  PAGE_SEAM.sources = Number.POSITIVE_INFINITY;
  vi.useRealTimers();
});

type Press = 'hide' | 'remove' | 'takeDown' | 'restore' | 'dismiss' | 'restoreAndDismiss';
type Step =
  | { do: Press; who: number }
  /** Of the newest decision that can be undone, or the one before it. */
  | { do: 'undo'; who: number; back: number }
  | { do: 'flag'; who: number }
  | { do: 'withdraw'; who: number }
  /** One page, or the look at one that failed. */
  | { do: 'page'; pick: number; fails: boolean }
  /** Long enough for everything on its way. */
  | { do: 'wait' };

const who = fc.nat(1);
const press = (weight: number, ...presses: Press[]) => ({
  weight,
  arbitrary: fc.record({ do: fc.constantFrom(...presses), who }),
});
const steps: fc.Arbitrary<Step[]> = fc.array(
  fc.oneof(
    press(3, 'hide', 'remove', 'takeDown'),
    press(3, 'dismiss'),
    press(2, 'restore', 'restoreAndDismiss'),
    {
      weight: 9,
      arbitrary: fc.record({
        do: fc.constant('undo' as const),
        who,
        back: fc.constantFrom(0, 0, 0, 1),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({ do: fc.constant('flag' as const), who: fc.nat(SENDERS + 1) }),
    },
    {
      weight: 1,
      arbitrary: fc.record({ do: fc.constant('withdraw' as const), who: fc.nat(SENDERS - 1) }),
    },
    {
      weight: 6,
      arbitrary: fc.record({
        do: fc.constant('page' as const),
        pick: fc.nat(3),
        fails: fc.nat(2).map((n) => n === 0),
      }),
    },
    { weight: 3, arbitrary: fc.constant({ do: 'wait' as const }) },
  ),
  { minLength: 4, maxLength: 14 },
);

async function world() {
  const t = convexTest(schema, modules);
  const { staff, people, report } = await t.run(async (ctx) => {
    const person = (subject: string, role: 'member' | 'admin' = 'member') =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: subject,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active',
        createdAt: 1,
      });
    const staff = [await person('actor', 'admin'), await person('colleague', 'admin')];
    const people: Id<'profiles'>[] = [];
    for (let i = 0; i < SENDERS; i++) people.push(await person(`p${i}`));
    const author = await person('author');
    const lake = await ctx.db.insert('waterBodies', {
      name: 'Pond',
      searchText: 'Pond',
      type: 'lakePond',
      source: 'osm',
      dedupStatus: 'clean',
      polygon: {
        type: 'Polygon',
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
      centroid: { lat: 0.5, lng: 0.5 },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      createdAt: START,
    } as never);
    const report = await ctx.db.insert('reports', {
      authorId: author,
      waterBodyId: lake,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: START - 3_600_000,
      reportTime: START - 3_600_000,
      source: 'native',
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible',
      hazardIdsCreated: [],
      createdAt: START - 3_600_000,
      updatedAt: START - 3_600_000,
    });
    return { staff, people, report };
  });
  return { t, staff, people, report };
}
type W = Awaited<ReturnType<typeof world>>;

/** The steps played one after another, and then everything still on its way. */
async function play(w: W, order: readonly Step[], log: string[]) {
  const { t, report } = w;
  const on = { targetType: 'report' as const, targetId: report as string };
  const flags: Id<'contentFlags'>[] = [];
  const ran = new Set<string>();
  let failed = 0;
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const flag = (flaggerId: Id<'profiles'>) =>
    t.run(async (ctx) => {
      const theirs = await ctx.db
        .query('contentFlags')
        .withIndex('by_target_flagger_status_origin', (q) =>
          q
            .eq('targetType', 'report')
            .eq('targetId', report)
            .eq('flaggerId', flaggerId)
            .eq('status', 'open'),
        )
        .first();
      if (theirs) return;
      const id = await ctx.db.insert('contentFlags', {
        ...on,
        flaggerId,
        reason: 'spam',
        origin: 'user',
        status: 'open',
        createdAt: Date.now(),
      });
      await fileMember(ctx, flagSource(id));
      flags.push(id);
    });
  /** The next page to run, or the look at one that has; `false` when nothing is on its way. */
  const page = async (pick: number, fails: boolean): Promise<boolean> => {
    const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const waiting = jobs.filter((j) => j.state.kind === 'pending' && !ran.has(j._id));
    const unrun = new Set<string>(
      waiting.filter((j) => PAGES.includes(j.name)).map((j) => j._id as string),
    );
    const next = waiting
      .filter((j) => unrun.has(j._id) || (j.name === CHECK && !unrun.has(j.args[0].jobId)))
      .sort((a, b) => a.scheduledTime - b.scheduledTime);
    const job = next[pick % next.length];
    if (!job) return false;
    ran.add(job._id);
    vi.setSystemTime(Math.max(Date.now(), job.scheduledTime));
    const breaks = fails && unrun.has(job._id) && failed < FAILS_MAX;
    if (breaks) failed++;
    else await t.mutation(makeFunctionReference<'mutation'>(job.name), job.args[0]);
    // The scheduler is held, so what became of the page is written here, for the look at it.
    await t.run((ctx) =>
      ctx.db.patch(
        job._id as never,
        {
          state: breaks
            ? { kind: 'failed', error: 'ran past its second', completedTime: Date.now() }
            : { kind: 'success', completedTime: Date.now() },
        } as never,
      ),
    );
    log.push(`  ${job.name} ${breaks ? 'failed' : 'ran'}`);
    return true;
  };
  const everything = async () => {
    for (let n = 0; await page(0, false); n++) {
      if (n > 200) throw new Error('the pages never end');
      later(1100);
    }
  };

  for (const sender of w.people) {
    later(1100);
    await flag(sender);
  }
  for (const step of order) {
    later(1100);
    if (step.do === 'wait') {
      await everything();
      log.push('wait');
      continue;
    }
    if (step.do === 'page') {
      await page(step.pick, step.fails);
      continue;
    }
    if (step.do === 'flag') {
      await flag([...w.people, ...w.staff][step.who] as Id<'profiles'>);
      log.push(`flag by ${step.who}`);
      continue;
    }
    try {
      if (step.do === 'withdraw') {
        await t
          .withIdentity({ subject: `p${step.who}` })
          .mutation(api.contentFlags.retract, { flagId: flags[step.who] as Id<'contentFlags'> });
      } else {
        await decide(w, step);
      }
      log.push(JSON.stringify(step));
    } catch (e) {
      // A press the rules refuse is part of any order; anything else is a fault.
      if (!(e instanceof ConvexError)) throw e;
      log.push(`${step.do} refused`);
    }
  }
  await everything();
  return flags;
}

async function decide(w: W, step: { do: Press | 'undo'; who: number; back?: number }) {
  const as = w.t.withIdentity({ subject: step.who === 0 ? 'actor' : 'colleague' });
  const on = { targetType: 'report' as const, targetId: w.report as string };
  switch (step.do) {
    case 'hide':
    case 'remove':
      return as.mutation(api.moderation.setModerationStatus, {
        ...on,
        status: step.do === 'hide' ? 'hidden' : 'removed',
        reason: 'Checked',
      });
    case 'restore':
      return as.mutation(api.moderation.setModerationStatus, { ...on, status: 'visible' });
    case 'undo': {
      const decisions = (
        await w.t.run((ctx) => ctx.db.query('moderationActions').collect())
      ).filter((r) => r.metadata?.withActionId === undefined);
      const row = decisions.at(-1 - (step.back ?? 0));
      if (!row) return;
      return as.mutation(api.undo.run, { actionId: row._id, reason: 'Undone' });
    }
    default: {
      const item = await w.t.run((ctx) => ctx.db.query('inboxItems').order('desc').first());
      const itemId = item?._id as Id<'inboxItems'>;
      if (step.do === 'dismiss') return as.mutation(api.inboxWrites.dismissFlags, { itemId });
      if (step.do === 'restoreAndDismiss') {
        return as.mutation(api.inboxWrites.restoreAndDismiss, { itemId });
      }
      return as.mutation(api.inboxWrites.takeDown, { itemId, status: 'hidden', reason: 'Checked' });
    }
  }
}

/** What is wrong once everything has run, a line each. */
async function wrongs(w: W, flags: readonly Id<'contentFlags'>[]): Promise<string[]> {
  return w.t.run(async (ctx) => {
    const wrong: string[] = [];
    const rows = await ctx.db.query('moderationActions').collect();
    const members = await ctx.db.query('inboxItemMembers').collect();
    const verdicts = await ctx.db.query('contentVerdicts').collect();
    const report = await ctx.db.get(w.report);
    const docs = (await Promise.all(flags.map((id) => ctx.db.get(id)))).filter((f) => f !== null);
    const row = (id: string | undefined) => rows.find((r) => r._id === id);
    const undoOf = (r: Doc<'moderationActions'>) =>
      rows.find((u) => u.undoesActionId === r._id && u.targetId === r.targetId);
    const undone = (r: Doc<'moderationActions'>): boolean => {
      const u = undoOf(r);
      return u !== undefined && !undone(u);
    };
    const down = report?.moderationStatus !== 'visible';
    const standing = row(verdicts.find((v) => v.standing)?.actionId);

    for (const f of docs) {
      const by = row(members.find((m) => m.sourceId === f._id)?.closedByActionId);
      if (f.status === 'open' && down) {
        // A moderator's own flag waits for another (D289), and one sent since is a new question.
        if (!standing || f.flaggerId === standing.actorId) continue;
        if (f.createdAt > standing.createdAt) continue;
        // Put down again by an undo, part-way through an earlier one's flags, some can stay open: they're in
        // the queue, and which ones is `flagPagesFail.test.ts`'s.
        if (standing.undoDepth) continue;
        // A dismissal undone once it was down: its flags were opened again on purpose.
        const opened = rows
          .filter((r) => r.action === 'reopen_flag' && r.targetId === f._id)
          .at(-1);
        const of = row(opened?.undoesActionId);
        const undo = of && undoOf(of);
        if (of?.action === 'dismiss_flag' && undo && undo._creationTime > standing._creationTime) {
          continue;
        }
        wrong.push(`${f._id} is open on what ${standing._id} took down`);
      }
      if ((f.status === 'actioned' || f.status === 'dismissed') && by && undone(by)) {
        // Nobody opens their own again, nor one whose sender has sent another since.
        if (w.staff.includes(f.flaggerId)) continue;
        if (docs.some((g) => g._id !== f._id && g.flaggerId === f.flaggerId)) continue;
        if (down && f.status === 'actioned') continue;
        wrong.push(`${f._id} is still closed by ${by.action} ${by._id}, which is undone`);
      }
    }
    for (const r of rows) {
      if (r.metadata?.flagsOpening && !down && undone(r))
        wrong.push(`${r._id} says flags are opening`);
    }
    for (const item of await ctx.db.query('inboxItems').collect()) {
      const drift = await inboxDrift(ctx, item);
      if (drift.length > 0) wrong.push(`the stored item differs: ${drift.join(', ')}`);
    }
    return wrong;
  });
}

const settles = async (order: readonly Step[]) => {
  vi.setSystemTime(START);
  const log: string[] = [];
  const w = await world();
  const wrong = await wrongs(w, await play(w, order, log));
  expect(wrong, log.join('\n')).toEqual([]);
};

test('two moderators, flags coming and going, and pages that fail: it ends where the last press says', async () => {
  await fc.assert(fc.asyncProperty(steps, settles), { numRuns: 25 });
}, 60_000);
