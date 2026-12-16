/**
 * What is offered is what the write accepts — one rule (`lib/peopleCan.writeRefusal`). Over any
 * sequence of person actions, role changes, ledger grants and account-state changes (the deletion
 * window, the finalization lock, the tombstone, the last ledger editor, and a right, a limit or a
 * status put back by a change no row records — a repair by hand): every undo History offers succeeds
 * when run, and every one it doesn't offer is refused; and every lever `people.person` draws is
 * accepted by its forward write, every one it doesn't draw refused.
 */
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { markReady, refreshPersonRow } from './lib/peopleRows';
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
/**
 * A change no row records, as a repair by hand or an import makes: `flagOff`, `reportsOn`, `limitOff`,
 * `activeAgain` and `bannedAgain` move a right, the bounty limit or the status with no audit row.
 */
type RawState =
  | 'leave'
  | 'cancel'
  | 'lock'
  | 'tombstone'
  | 'flagOff'
  | 'reportsOn'
  | 'limitOff'
  | 'activeAgain'
  | 'bannedAgain';
type Step =
  | { kind: 'right'; by: Actor; permission: 'reports' | 'flagging'; allowed: boolean }
  | { kind: 'limit'; by: Actor; limit: number | undefined }
  | { kind: 'suspend' | 'ban' | 'lift'; by: Actor }
  | { kind: 'role'; role: 'member' | 'moderator' | 'admin' }
  | { kind: 'ledgerGrant' | 'ledgerRevoke' | 'admStepsDown' }
  | { kind: 'state'; state: RawState };

const actor = fc.constantFrom<Actor>('adm', 'mod');
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    kind: fc.constant('right' as const),
    by: actor,
    permission: fc.constantFrom('reports' as const, 'flagging' as const),
    allowed: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('limit' as const),
    by: actor,
    limit: fc.constantFrom(undefined, 0, 1, 5),
  }),
  fc.record({
    kind: fc.constantFrom('suspend' as const, 'ban' as const, 'lift' as const),
    by: actor,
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
      'reportsOn',
      'limitOff',
      'activeAgain',
      'bannedAgain',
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
          reason: 'r',
        }),
      );
    case 'limit':
      return run(
        as(s.by).mutation(api.moderation.setBountyPostLimit, {
          userId: target,
          ...(s.limit !== undefined ? { limit: s.limit } : {}),
          reason: 'r',
        }),
      );
    case 'suspend':
      return run(
        as(s.by).mutation(api.moderation.suspendUser, {
          userId: target,
          reason: 'r',
          suspendedUntil: now + DAY,
        }),
      );
    case 'ban':
      return run(as(s.by).mutation(api.moderation.banUser, { userId: target, reason: 'r' }));
    case 'lift':
      return run(as(s.by).mutation(api.moderation.unbanUser, { userId: target, reason: 'r' }));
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
      const patch: Partial<Doc<'profiles'>> = {
        leave: { deletionRequestedAt: now },
        cancel: { deletionRequestedAt: undefined },
        lock: { status: 'deleting' as const, deletionRequestedAt: now - 31 * DAY },
        tombstone: { status: 'deleted' as const, deletedAt: now, deletionRequestedAt: undefined },
        flagOff: { canFlag: false },
        reportsOn: { canPostReports: undefined },
        limitOff: { activeBountyPostLimit: undefined },
        activeAgain: {
          status: 'active' as const,
          statusReason: undefined,
          suspendedUntil: undefined,
        },
        // The terms a ban by `apply` sets: its reason is `r`.
        bannedAgain: { status: 'banned' as const, statusReason: 'r', suspendedUntil: undefined },
      }[s.state];
      await t.run(async (ctx) => {
        await ctx.db.patch(target, patch);
        await refreshPersonRow(ctx, target);
      });
    }
  }
}

/**
 * Runs of the property — `PEOPLE_UNDO_RUNS` raises it for a long local pass — and `PEOPLE_UNDO_SEED`
 * replays a seed a failure printed. Unset on CI: its pinned examples, then a random seed.
 */
const RUNS = Math.max(1, Number(process.env.PEOPLE_UNDO_RUNS ?? 60));
const SEED = process.env.PEOPLE_UNDO_SEED;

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
            const ran = await v.mutation(api.undo.run, { actionId: row.id, reason: 'r' }).then(
              () => true,
              () => false,
            );
            expect(ran, `${row.action} ${JSON.stringify(row.undo)}`).toBe(
              row.undo.state === 'available',
            );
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
});
