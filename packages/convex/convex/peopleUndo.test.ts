/**
 * What is offered is what the write accepts — one rule (`lib/peopleCan.writeRefusal`). The property
 * draws up to eight steps on one member: posting rights (reports, flagging), the bounty limit,
 * suspensions, bans and lifts (each with one of two reasons), role changes, ledger grants, and changes
 * no audit row records — the deletion window, the finalization lock, the tombstone, and repairs by
 * hand of a right, a limit, the status or the role, with the People row kept in step or dropped (as
 * before the rows backfill). For the History line it picks, an undo offered runs and one withheld is
 * refused; one withheld as already back is already back, and one offered is not, by an oracle written
 * apart from the code. For the lever it picks, `people.person` draws it exactly when the forward write
 * accepts it. A People row that lags its profile is not drawn: the steps keep every row in step.
 */
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { markReady, REASON_LINE_CHARS, refreshPersonRow } from './lib/peopleRows';
import { ROW_MAX } from './lib/readBudget';
import { undoHandlers } from './lib/undoHandlers';
import { ALREADY_PUT_BACK } from './lib/undoTypes';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
type T = ReturnType<typeof convexTest>;

const NOTIF_PREFS = {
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

async function seed(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
      ...over,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
}

type Actor = 'adm' | 'mod';
type Reason = 'r' | 's';
/**
 * A change no row records, as a repair by hand or an import makes: the rights, the bounty limit, the
 * status and the role moved with no audit row (the People row refreshed, as a well-behaved repair
 * does), and `dropRow`, the People row taken away (as before the rows backfill).
 */
type RawState =
  | 'leave'
  | 'cancel'
  | 'lock'
  | 'tombstone'
  | 'flagOff'
  | 'flagOn'
  | 'reportsOn'
  | 'reportsOff'
  | 'limitOff'
  | 'limit0'
  | 'limit1'
  | 'activeAgain'
  | 'bannedAgain'
  | 'bannedAgainS'
  | 'promoteByHand'
  | 'dropRow';
/** A write's reason, `r` unless a step says: two of them, so a reason alone can change the terms. */
type Step =
  | {
      kind: 'right';
      by: Actor;
      permission: 'reports' | 'flagging';
      allowed: boolean;
      reason?: Reason;
    }
  | { kind: 'limit'; by: Actor; limit: number | undefined; reason?: Reason }
  | { kind: 'suspend' | 'ban' | 'lift'; by: Actor; reason?: Reason }
  | { kind: 'role'; role: 'member' | 'moderator' | 'admin' }
  | { kind: 'ledgerGrant' | 'ledgerRevoke' | 'admStepsDown' }
  | { kind: 'state'; state: RawState };

const actor = fc.constantFrom<Actor>('adm', 'mod');
const reason = fc.constantFrom<Reason>('r', 's');
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    kind: fc.constant('right' as const),
    by: actor,
    permission: fc.constantFrom('reports' as const, 'flagging' as const),
    allowed: fc.boolean(),
    reason,
  }),
  fc.record({
    kind: fc.constant('limit' as const),
    by: actor,
    // 1 and 2 both restrict (the cap is 3); 5 and none both don't.
    limit: fc.constantFrom(undefined, 0, 1, 2, 5),
    reason,
  }),
  fc.record({
    kind: fc.constantFrom('suspend' as const, 'ban' as const, 'lift' as const),
    by: actor,
    reason,
  }),
  fc.record({
    kind: fc.constant('role' as const),
    role: fc.constantFrom('member' as const, 'moderator' as const, 'admin' as const),
  }),
  fc.record({
    kind: fc.constantFrom('ledgerGrant' as const, 'ledgerRevoke' as const, 'admStepsDown' as const),
  }),
  fc.record({
    kind: fc.constant('state' as const),
    state: fc.constantFrom<RawState>(
      'leave',
      'cancel',
      'lock',
      'tombstone',
      'flagOff',
      'flagOn',
      'reportsOn',
      'reportsOff',
      'limitOff',
      'limit0',
      'limit1',
      'activeAgain',
      'bannedAgain',
      'bannedAgainS',
      'promoteByHand',
      'dropRow',
    ),
  }),
);

async function apply(t: T, target: Id<'profiles'>, admId: Id<'profiles'>, s: Step): Promise<void> {
  const as = (who: Actor) => t.withIdentity({ subject: who });
  const now = Date.now();
  const run = async (p: Promise<unknown>) => {
    await p.catch(() => undefined);
  };
  switch (s.kind) {
    case 'right':
      return run(
        as(s.by).mutation(api.moderation.setPostingPermission, {
          userId: target,
          permission: s.permission,
          allowed: s.allowed,
          reason: s.reason ?? 'r',
        }),
      );
    case 'limit':
      return run(
        as(s.by).mutation(api.moderation.setBountyPostLimit, {
          userId: target,
          ...(s.limit !== undefined ? { limit: s.limit } : {}),
          reason: s.reason ?? 'r',
        }),
      );
    case 'suspend':
      return run(
        as(s.by).mutation(api.moderation.suspendUser, {
          userId: target,
          reason: s.reason ?? 'r',
          suspendedUntil: now + DAY,
        }),
      );
    case 'ban':
      return run(
        as(s.by).mutation(api.moderation.banUser, { userId: target, reason: s.reason ?? 'r' }),
      );
    case 'lift':
      return run(
        as(s.by).mutation(api.moderation.unbanUser, { userId: target, reason: s.reason ?? 'r' }),
      );
    case 'role':
      return run(
        s.role === 'member'
          ? as('adm').mutation(api.admin.revokeRole, { userId: target, reason: 'r' })
          : as('adm').mutation(api.admin.grantRole, { userId: target, role: s.role, reason: 'r' }),
      );
    case 'ledgerGrant':
      return run(as('adm').mutation(api.ledger.grantEditor, { userId: target }));
    case 'ledgerRevoke':
      return run(as('adm').mutation(api.ledger.revokeEditor, { userId: target, reason: 'r' }));
    case 'admStepsDown':
      return run(as('adm').mutation(api.ledger.revokeEditor, { userId: admId, reason: 'r' }));
    case 'state': {
      const rowOf = (ctx: MutationCtx) =>
        ctx.db
          .query('peopleRows')
          .withIndex('by_user', (q) => q.eq('userId', target))
          .first();
      if (s.state === 'dropRow') {
        await t.run(async (ctx) => {
          const row = await rowOf(ctx);
          if (row) await ctx.db.delete(row._id);
        });
        return;
      }
      const patch: Partial<Doc<'profiles'>> = {
        leave: { deletionRequestedAt: now },
        cancel: { deletionRequestedAt: undefined },
        lock: { status: 'deleting' as const, deletionRequestedAt: now - 31 * DAY },
        tombstone: { status: 'deleted' as const, deletedAt: now, deletionRequestedAt: undefined },
        flagOff: { canFlag: false },
        flagOn: { canFlag: true },
        reportsOn: { canPostReports: undefined },
        reportsOff: { canPostReports: false },
        limitOff: { activeBountyPostLimit: undefined },
        limit0: { activeBountyPostLimit: 0 },
        limit1: { activeBountyPostLimit: 1 },
        activeAgain: {
          status: 'active' as const,
          statusReason: undefined,
          suspendedUntil: undefined,
        },
        // The terms a ban by `apply` sets, with either reason.
        bannedAgain: { status: 'banned' as const, statusReason: 'r', suspendedUntil: undefined },
        bannedAgainS: { status: 'banned' as const, statusReason: 's', suspendedUntil: undefined },
        promoteByHand: { role: 'moderator' as const },
      }[s.state];
      await t.run(async (ctx) => {
        await ctx.db.patch(target, patch);
        // A row that exists is kept in step; one dropped stays dropped.
        if (await rowOf(ctx)) await refreshPersonRow(ctx, target);
      });
    }
  }
}

/**
 * **Whether the person already stands where undoing `row` would put them** — written apart from
 * `lib/undoHandlers`, from the profile alone, so the property catches an undo wrongly withheld as
 * well as one wrongly offered. `'n/a'` for a row no such check reads.
 */
function oracleBack(person: Doc<'profiles'>, row: Doc<'moderationActions'>): boolean | 'n/a' {
  // biome-ignore lint/suspicious/noExplicitAny: an audit row's metadata, as each writer recorded it
  const m = (row.metadata ?? {}) as Record<string, any>;
  if (row.action === 'set_posting_permission') {
    if (m.prev === undefined) return 'n/a';
    if (m.permission === 'bounties') {
      return (person.activeBountyPostLimit ?? null) === (m.prev.limit ?? null);
    }
    const field = {
      reports: 'canPostReports',
      hazards: 'canPostHazards',
      comments: 'canPostComments',
      flagging: 'canFlag',
    }[m.permission as string] as keyof Doc<'profiles'>;
    return (person[field] !== false) === m.prev.allowed;
  }
  if (row.action === 'ban' || row.action === 'suspend' || row.action === 'unban') {
    const prev = m.prev ?? { status: 'active', statusReason: null, suspendedUntil: null };
    const reason = person.statusReason?.trim() ?? null;
    const prevReason = prev.statusReason?.trim() ?? null;
    if (prev.status === 'banned') {
      return (
        person.status === 'banned' && reason === prevReason && person.suspendedUntil === undefined
      );
    }
    if (prev.status === 'suspended' && prev.suspendedUntil !== null) {
      return (
        person.status === 'suspended' &&
        reason === prevReason &&
        person.suspendedUntil === prev.suspendedUntil
      );
    }
    return (
      person.status === 'active' &&
      person.statusReason === undefined &&
      person.suspendedUntil === undefined
    );
  }
  return 'n/a';
}

/**
 * Runs of the property — `PEOPLE_UNDO_RUNS` raises it for a long local pass — and `PEOPLE_UNDO_SEED`
 * replays a seed a failure printed; either one not a whole number is ignored. Unset on CI: its
 * pinned examples, then 60 runs on a random seed.
 */
const RUNS_ASKED = Number(process.env.PEOPLE_UNDO_RUNS);
const RUNS = Number.isInteger(RUNS_ASKED) && RUNS_ASKED >= 1 ? RUNS_ASKED : 60;
const SEED_TEXT = process.env.PEOPLE_UNDO_SEED?.trim() ?? '';
const SEED_ASKED = Number(SEED_TEXT);
const SEED = SEED_TEXT !== '' && Number.isInteger(SEED_ASKED) ? SEED_ASKED : undefined;

/** Three staff and a member, with `steps` applied to the member. */
async function world(steps: readonly Step[]) {
  const t = convexTest(schema, modules);
  const admId = await seed(t, 'adm', { role: 'admin', canEditLedger: true });
  await seed(t, 'adm2', { role: 'admin' });
  await seed(t, 'mod', { role: 'moderator' });
  const target = await seed(t, 'target');
  await t.run(async (ctx) => {
    await markReady(ctx, 'rows');
    await markReady(ctx, 'flagSubjects');
  });
  for (const s of steps) await apply(t, target, admId, s);
  return { t, target, admId };
}

describe('offered is accepted, for undo and for can', () => {
  test('over any sequence of actions on a person', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 1, maxLength: 8 }),
        actor,
        fc.nat(50),
        fc.constantFrom(
          'undo' as const,
          'restrict',
          'flaggingOff',
          'suspend',
          'ban',
          'lift',
          'promote',
        ),
        async (steps, viewer, pick, check) => {
          const { t, target } = await world(steps);
          const v = t.withIdentity({ subject: viewer });

          if (check === 'undo') {
            const history = await v.query(api.people.history, { userId: target });
            const rows = history?.rows ?? [];
            fc.pre(rows.length > 0);
            const row = rows[pick % rows.length];
            if (!row) return;
            const { person, audit } = await t.run(async (ctx) => ({
              person: (await ctx.db.get(target)) as Doc<'profiles'>,
              audit: (await ctx.db.get(row.id)) as Doc<'moderationActions'>,
            }));
            const back = oracleBack(person, audit);
            const said = `${row.action} ${JSON.stringify(row.undo)} ${JSON.stringify(audit.metadata)}`;
            if (row.undo.state === 'unavailable' && row.undo.why === ALREADY_PUT_BACK) {
              expect(back, `withheld as already back: ${said}`).toBe(true);
            }
            if (row.undo.state === 'available') {
              expect(back, `offered though already back: ${said}`).not.toBe(true);
            }
            const ran = await v.mutation(api.undo.run, { actionId: row.id, reason: 'r' }).then(
              () => true,
              () => false,
            );
            expect(ran, said).toBe(row.undo.state === 'available');
            return;
          }

          const page = await v.query(api.people.person, { userId: target });
          if (!page) throw new Error('no page');
          const can = {
            restrict: page.can.restrict,
            flaggingOff: page.can.flaggingOff,
            suspend: page.can.suspend,
            ban: page.can.ban,
            lift: page.can.lift,
            promote: page.can.role.moderator,
          }[check];
          const write = () => {
            switch (check) {
              case 'restrict':
                return v.mutation(api.moderation.setPostingPermission, {
                  userId: target,
                  permission: 'reports',
                  allowed: false,
                  reason: 'r',
                });
              case 'flaggingOff':
                return v.mutation(api.moderation.setPostingPermission, {
                  userId: target,
                  permission: 'flagging',
                  allowed: false,
                  reason: 'r',
                });
              case 'suspend':
                return v.mutation(api.moderation.suspendUser, {
                  userId: target,
                  reason: 'r',
                  suspendedUntil: Date.now() + 2 * DAY,
                });
              case 'ban':
                return v.mutation(api.moderation.banUser, { userId: target, reason: 'r' });
              case 'lift':
                return v.mutation(api.moderation.unbanUser, { userId: target });
              case 'promote':
                // A reason exactly when the page would ask one.
                return v.mutation(api.admin.grantRole, {
                  userId: target,
                  role: 'moderator',
                  ...(can.ok && can.needsReason ? { reason: 'r' } : {}),
                });
            }
          };
          const accepted = await write().then(
            () => true,
            () => false,
          );
          expect(can.ok, `${check}: ${JSON.stringify(can)}`).toBe(accepted);
        },
      ),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: Number(SEED) } : {}),
        examples: [
          // A member's flagging switched off, then promoted, then given flagging back: undoing that
          // would switch it off on staff, which the write refuses — so it is never offered.
          [
            [
              { kind: 'state', state: 'flagOff' },
              { kind: 'role', role: 'moderator' },
              { kind: 'right', by: 'adm', permission: 'flagging', allowed: true },
            ],
            'adm',
            0,
            'undo',
          ],
          // The seed CI found (-1305856304): flagging switched off by hand, given back by an admin,
          // then switched off by hand again. Kept here, and named below.
          [
            [
              { kind: 'state', state: 'flagOff' },
              { kind: 'right', by: 'adm', permission: 'flagging', allowed: true },
              { kind: 'state', state: 'flagOff' },
            ],
            'adm',
            0,
            'undo',
          ],
          // A ban's reason alone changed, then the People row dropped: the profile decides, and a
          // check that ignored the reason would withhold the undo as already back.
          [
            [
              { kind: 'ban', by: 'adm', reason: 'r' },
              { kind: 'ban', by: 'adm', reason: 's' },
              { kind: 'state', state: 'dropRow' },
            ],
            'adm',
            0,
            'undo',
          ],
        ],
      },
    );
  });
});

/**
 * **A person already back as a row found them, by a change no row records** (D270): the undo's write
 * would change nothing, so `undo.run` refuses it — and History, asking the writer's own no-op test on
 * the person as they stand, never offers it. Before, History read only the row and offered an Undo the
 * run then refused. Each case is a sequence the property above can draw, pinned so none waits on a seed.
 */
describe('an undo the person is already back from is neither offered nor run', () => {
  /** The newest History line of `action` on the member, as the admin reads it, and its undo's run. */
  async function offeredAndRun(steps: readonly Step[], action: string) {
    const { t, target } = await world(steps);
    const a = t.withIdentity({ subject: 'adm' });
    const rows = (await a.query(api.people.history, { userId: target }))?.rows ?? [];
    const row = rows.find((r) => r.action === action);
    if (!row) throw new Error(`no ${action} line`);
    const audits = () =>
      t.run(async (ctx) => (await ctx.db.query('moderationActions').collect()).length);
    const before = await audits();
    const ran = await a.mutation(api.undo.run, { actionId: row.id, reason: 'r' }).then(
      () => 'ran',
      (e: Error) => e.message,
    );
    return { offered: row.undo, ran, wrote: (await audits()) - before };
  }

  const refused = {
    offered: { state: 'unavailable', why: ALREADY_PUT_BACK },
    ran: expect.stringContaining(ALREADY_PUT_BACK),
    wrote: 0,
  };

  test('flagging given back, then switched off again by hand (the seed CI found)', async () => {
    expect(
      await offeredAndRun(
        [
          { kind: 'state', state: 'flagOff' },
          { kind: 'right', by: 'adm', permission: 'flagging', allowed: true },
          { kind: 'state', state: 'flagOff' },
        ],
        'set_posting_permission',
      ),
    ).toEqual(refused);
  });

  test('…and offered, and run, again once flagging is back on by hand', async () => {
    const { t, target } = await world([
      { kind: 'state', state: 'flagOff' },
      { kind: 'right', by: 'adm', permission: 'flagging', allowed: true },
      { kind: 'state', state: 'flagOff' },
    ]);
    await t.run((ctx) => ctx.db.patch(target, { canFlag: true }));
    const a = t.withIdentity({ subject: 'adm' });
    const [row] = (await a.query(api.people.history, { userId: target }))?.rows ?? [];
    if (!row) throw new Error('no line');
    expect(row.undo).toEqual({ state: 'available', needsReason: true });
    await a.mutation(api.undo.run, { actionId: row.id, reason: 'r' });
    expect((await t.run((ctx) => ctx.db.get(target)))?.canFlag).toBe(false);
  });

  test('a posting right taken away, then given back by hand', async () => {
    expect(
      await offeredAndRun(
        [
          { kind: 'right', by: 'mod', permission: 'reports', allowed: false },
          { kind: 'state', state: 'reportsOn' },
        ],
        'set_posting_permission',
      ),
    ).toEqual(refused);
  });

  test('a bounty limit set, then cleared by hand', async () => {
    expect(
      await offeredAndRun(
        [
          { kind: 'limit', by: 'mod', limit: 1 },
          { kind: 'state', state: 'limitOff' },
        ],
        'set_posting_permission',
      ),
    ).toEqual(refused);
  });

  test('a ban, then the account put back to active by hand', async () => {
    expect(
      await offeredAndRun(
        [
          { kind: 'ban', by: 'adm' },
          { kind: 'state', state: 'activeAgain' },
        ],
        'ban',
      ),
    ).toEqual(refused);
  });

  test('a suspension, then the account put back to active by hand', async () => {
    expect(
      await offeredAndRun(
        [
          { kind: 'suspend', by: 'mod' },
          { kind: 'state', state: 'activeAgain' },
        ],
        'suspend',
      ),
    ).toEqual(refused);
  });

  test('a ban lifted, then banned again by hand on the same terms', async () => {
    expect(
      await offeredAndRun(
        [
          { kind: 'ban', by: 'adm' },
          { kind: 'lift', by: 'adm' },
          { kind: 'state', state: 'bannedAgain' },
        ],
        'unban',
      ),
    ).toEqual(refused);
  });

  test('someone with no People row yet: their profile, read in full, says so', async () => {
    const steps: Step[] = [
      { kind: 'right', by: 'mod', permission: 'reports', allowed: false },
      { kind: 'state', state: 'reportsOn' },
    ];
    const { t, target } = await world(steps);
    const dropRow = () =>
      t.run(async (ctx) => {
        const row = await ctx.db
          .query('peopleRows')
          .withIndex('by_user', (q) => q.eq('userId', target))
          .first();
        if (row) await ctx.db.delete(row._id);
      });
    await dropRow();
    const a = t.withIdentity({ subject: 'adm' });
    const line = async () =>
      ((await a.query(api.people.history, { userId: target }))?.rows ?? [])[0];
    const first = await line();
    expect(first?.undo).toEqual({ state: 'unavailable', why: ALREADY_PUT_BACK });
    await expect(
      a.mutation(api.undo.run, { actionId: first?.id as never, reason: 'r' }),
    ).rejects.toThrow(ALREADY_PUT_BACK);
    // Restricted again by hand, still with no row: offered, and the run puts reports back on.
    await t.run((ctx) => ctx.db.patch(target, { canPostReports: false }));
    await dropRow();
    const again = await line();
    expect(again?.undo).toEqual({ state: 'available', needsReason: false });
    await a.mutation(api.undo.run, { actionId: again?.id as never, reason: 'r' });
    expect((await t.run((ctx) => ctx.db.get(target)))?.canPostReports).toBe(true);
  });

  test('flagging on staff, which their People row never shows: the profile says', async () => {
    // Flagging switched off on a member, who is then made a moderator by hand (no row overtakes).
    const { t, target } = await world([
      { kind: 'right', by: 'adm', permission: 'flagging', allowed: false },
    ]);
    const promote = (canFlag: boolean) =>
      t.run(async (ctx) => {
        await ctx.db.patch(target, { role: 'moderator', canFlag });
        await refreshPersonRow(ctx, target);
      });
    const a = t.withIdentity({ subject: 'adm' });
    const line = async () =>
      ((await a.query(api.people.history, { userId: target }))?.rows ?? [])[0];
    // Already back on by hand: nothing to undo.
    await promote(true);
    expect((await line())?.undo).toEqual({ state: 'unavailable', why: ALREADY_PUT_BACK });
    // Still off: the undo turns it back on, and runs.
    await promote(false);
    const row = await line();
    expect(row?.undo).toEqual({ state: 'available', needsReason: false });
    await a.mutation(api.undo.run, { actionId: row?.id as never, reason: 'r' });
    expect((await t.run((ctx) => ctx.db.get(target)))?.canFlag).toBe(true);
  });

  test('with a People row or without, the same refusals in the same order: the viewer, then already back', async () => {
    const steps: Step[] = [
      { kind: 'right', by: 'mod', permission: 'reports', allowed: false },
      { kind: 'state', state: 'reportsOn' },
    ];
    const lineFor = async (viewer: string, dropRow: boolean) => {
      const { t, target } = await world(
        dropRow ? [...steps, { kind: 'state', state: 'dropRow' }] : steps,
      );
      await seed(t, 'leaving', { role: 'moderator', deletionRequestedAt: Date.now() });
      const h = await t.withIdentity({ subject: viewer }).query(api.people.history, {
        userId: target,
      });
      return h?.rows[0]?.undo;
    };
    // A viewer who can't undo reads why not, never that it's already back — row or no row.
    const leaving = {
      state: 'unavailable',
      why: 'Your account is being deleted, so you can no longer undo.',
    };
    expect(await lineFor('leaving', false)).toEqual(leaving);
    expect(await lineFor('leaving', true)).toEqual(leaving);
    // One who can reads that it's already back, either way.
    const back = { state: 'unavailable', why: ALREADY_PUT_BACK };
    expect(await lineFor('mod', false)).toEqual(back);
    expect(await lineFor('mod', true)).toEqual(back);
  });

  test('the People row settles a suspension whose end alone changed, and a ban whose reason alone changed', async () => {
    const { t, target } = await world([]);
    const m = t.withIdentity({ subject: 'mod' });
    const facts = async (action: 'suspend' | 'ban' | 'set_posting_permission') =>
      t.run(async (ctx) => {
        const light = await ctx.db
          .query('peopleRows')
          .withIndex('by_user', (q) => q.eq('userId', target))
          .first();
        const audit = (await ctx.db.query('moderationActions').order('desc').collect()).find(
          (r) => r.action === action,
        );
        if (!light || !audit) throw new Error('no facts');
        return undoHandlers()[action]?.alreadyBack?.onRow(light, audit);
      });
    const now = Date.now();
    await m.mutation(api.moderation.suspendUser, {
      userId: target,
      reason: 'r',
      suspendedUntil: now + DAY,
    });
    await m.mutation(api.moderation.suspendUser, {
      userId: target,
      reason: 'r',
      suspendedUntil: now + 2 * DAY,
    });
    // Still suspended, for the same reason, to a different end: no profile read.
    expect(await facts('suspend')).toBe(false);
    await m.mutation(api.moderation.banUser, { userId: target, reason: 'r' });
    await m.mutation(api.moderation.banUser, { userId: target, reason: 's' });
    // Still banned, the reason alone changed: no profile read either.
    expect(await facts('ban')).toBe(false);
    // Banned again by hand on the first reason: the row's line matches, so the profile says.
    await t.run(async (ctx) => {
      await ctx.db.patch(target, { statusReason: 'r' });
      await refreshPersonRow(ctx, target);
    });
    expect(await facts('ban')).toBe('profile');
    // A limit moved between two that both restrict: the row keeps only that it restricts.
    await t.run(async (ctx) => {
      await ctx.db.patch(target, { status: 'active', statusReason: undefined });
      await refreshPersonRow(ctx, target);
    });
    await m.mutation(api.moderation.setBountyPostLimit, { userId: target, limit: 2, reason: 'r' });
    await m.mutation(api.moderation.setBountyPostLimit, { userId: target, limit: 1, reason: 'r' });
    expect(await facts('set_posting_permission')).toBe('profile');
  });

  test('a person handler with a refusal of its own: its own first, then already back, reserving both — with a People row or without', async () => {
    const handler = undoHandlers().ban;
    if (!handler) throw new Error('no ban handler');
    let own: string | null = null;
    // Its own check reads one document, the actor's profile, and declares exactly that: the line's
    // share must hold it and the profile check's read together, or the second read is past its
    // reservation and the page throws.
    handler.refusal = async (_ctx, row, read) => {
      if (row.actorId) await read.row('profile', row.actorId);
      return own;
    };
    handler.refusalCost = () => ({ bytes: ROW_MAX.profile, reads: 1, docs: 1 });
    const OWN = 'Its own reason.';
    try {
      for (const back of [false, true]) {
        for (const ownWhy of [null, OWN]) {
          // Its own refusal's words win whenever it refuses; past it, already back when they are.
          const why = ownWhy ?? (back ? ALREADY_PUT_BACK : null);
          for (const dropRow of [false, true]) {
            const steps: Step[] = [{ kind: 'ban', by: 'adm' }];
            if (back) steps.push({ kind: 'state', state: 'activeAgain' });
            if (dropRow) steps.push({ kind: 'state', state: 'dropRow' });
            const { t, target } = await world(steps);
            own = ownWhy;
            const a = t.withIdentity({ subject: 'adm' });
            const history = (
              (await a.query(api.people.history, { userId: target }))?.rows ?? []
            ).find((r) => r.action === 'ban');
            const toast = await a.query(api.undo.latestOwn, {
              targetType: 'user',
              targetId: target,
            });
            const ran = await a
              .mutation(api.undo.run, { actionId: history?.id as never, reason: 'r' })
              .then(
                () => null,
                (e: Error) => e.message,
              );
            const label = `back=${back} own=${ownWhy !== null} row=${!dropRow}`;
            const expected = why
              ? { state: 'unavailable', why }
              : { state: 'available', needsReason: false };
            expect({ label, history: history?.undo }).toEqual({ label, history: expected });
            expect({ label, toast: toast?.undo }).toEqual({ label, toast: expected });
            expect({ label, ran }).toEqual({
              label,
              ran: why ? expect.stringContaining(why) : null,
            });
          }
        }
      }
    } finally {
      delete handler.refusal;
      delete handler.refusalCost;
    }
  });
});

/**
 * **The reason line the People row keeps** (`reasonLine`: trimmed, cut at 280 UTF-16 units, never
 * through an emoji): two reasons cut alike, or alike once trimmed, read as a match on the row, so the
 * profile decides — never the row alone.
 */
describe('a ban whose reason is put back by hand, as the row keeps reasons', () => {
  /** Two reasons that share their first 280 units, an emoji across the cut, and differ after it. */
  const SHARED = 'x'.repeat(REASON_LINE_CHARS - 1);
  const LA = `${SHARED}\u{1F600}a`;
  const LB = `${SHARED}\u{1F600}b`;

  /** By hand, as a repair does: the profile patched, the People row refreshed to match. */
  const byHand = (t: T, target: Id<'profiles'>, patch: Partial<Doc<'profiles'>>) =>
    t.run(async (ctx) => {
      await ctx.db.patch(target, patch);
      await refreshPersonRow(ctx, target);
    });

  /** The newest ban line as the admin reads it, its undo run, and the reason on file after. */
  async function newestBan(t: T, target: Id<'profiles'>) {
    const a = t.withIdentity({ subject: 'adm' });
    const rows = (await a.query(api.people.history, { userId: target }))?.rows ?? [];
    const row = rows.find((r) => r.action === 'ban');
    if (!row) throw new Error('no ban line');
    const ran = await a.mutation(api.undo.run, { actionId: row.id, reason: 'r' }).then(
      () => 'ran',
      (e: Error) => e.message,
    );
    const after = await t.run((ctx) => ctx.db.get(target));
    return { undo: row.undo, ran, reason: after?.statusReason };
  }

  const withheld = {
    undo: { state: 'unavailable', why: ALREADY_PUT_BACK },
    ran: expect.stringContaining(ALREADY_PUT_BACK),
  };

  test('long reasons cut alike: offered while they differ, withheld once put back', async () => {
    expect(LA.slice(0, REASON_LINE_CHARS)).toBe(LB.slice(0, REASON_LINE_CHARS));
    const banTwice = async () => {
      const w = await world([]);
      const a = w.t.withIdentity({ subject: 'adm' });
      await a.mutation(api.moderation.banUser, { userId: w.target, reason: LA });
      await a.mutation(api.moderation.banUser, { userId: w.target, reason: LB });
      return w;
    };
    // Still LB: the undo puts LA back, and runs.
    const differ = await banTwice();
    expect(await newestBan(differ.t, differ.target)).toEqual({
      undo: { state: 'available', needsReason: true },
      ran: 'ran',
      reason: LA,
    });
    // LA put back by hand: the row's lines match, the profile says it's already back.
    const back = await banTwice();
    await byHand(back.t, back.target, { statusReason: LA });
    expect(await newestBan(back.t, back.target)).toMatchObject(withheld);
  });

  test('a whitespace-only reason, and a padded one, are the reasons they trim to', async () => {
    /** Banned with `prior` on file by hand, then an audited ban `s` over it, then `now` by hand. */
    const overPrior = async (prior: string, now: string | undefined) => {
      const w = await world([]);
      await byHand(w.t, w.target, { status: 'banned', statusReason: prior });
      await w.t
        .withIdentity({ subject: 'adm' })
        .mutation(api.moderation.banUser, { userId: w.target, reason: 's' });
      await byHand(w.t, w.target, { statusReason: now });
      return newestBan(w.t, w.target);
    };
    // The blank reason put back: already back.
    expect(await overPrior('   ', '   ')).toMatchObject(withheld);
    // A blank reason before, none now: not the same, so offered, and the run puts it back.
    expect(await overPrior('   ', undefined)).toMatchObject({
      undo: { state: 'available' },
      ran: 'ran',
    });
    // `r` before, `  r ` put back: the same reason once trimmed.
    expect(await overPrior('r', '  r ')).toMatchObject(withheld);
  });
});
