import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertSeeded } from '@/test/seeded';
import type { RecordPresence } from '../record/recordModel';
import {
  accountRows,
  allButtons,
  canDoRows,
  hiddenKinds,
  type LeverButton,
  type LeverRow,
  roleItems,
  seasonAsksWords,
  signInWords,
} from './levers';
import {
  IDS,
  LAST_EDITOR,
  NOW,
  no,
  personOf,
  ROB,
  ROB_DELETED,
  SARAH_BY_MODERATOR,
  SARAH_BY_RUNNER,
  SARAH_GRANTED,
  SARAH_PAGE,
  SARAH_RUNNER,
  TEAGAN_BOTH,
  TEAGAN_PAGE,
  yes,
} from './personFixtures';
import type { Can, PersonCan, PersonRead } from './personModel';

const AT = { now: NOW };

const labels = (rows: readonly LeverRow[], key: string) =>
  (rows.find((r) => r.key === key)?.buttons ?? []).map((b) => b.label);
const row = (rows: readonly LeverRow[], key: string) => rows.find((r) => r.key === key);

/** A pressable button (not the board's refused one). */
const pressable = (b: LeverButton) => !('refused' in b);

describe('Can do', () => {
  it('draws board 8.1: Comments restricted with Restore, a limit below the default in amber', () => {
    const rows = canDoRows(ROB, AT);
    expect(rows.map((r) => [r.label, r.status, r.tone])).toEqual([
      ['Reports', 'Allowed', 'ok'],
      ['Hazards', 'Allowed', 'ok'],
      ['Comments', 'Restricted', 'bad'],
      ['Bounties', 'Limit 1 (default 3)', 'warn'],
      ['Flagging', 'Allowed · 0 filed', 'ok'],
      ['Sharing to groups', 'Allowed', 'ok'],
    ]);
    expect(labels(rows, 'groups')).toEqual(['Switch off']);
    expect(labels(rows, 'reports')).toEqual(['Restrict']);
    expect(labels(rows, 'comments')).toEqual(['Restore']);
    expect(labels(rows, 'bounties')).toEqual(['Set limit']);
    expect(labels(rows, 'flagging')).toEqual(['Switch off']);
  });

  it('a give-back acts at once; a take-away asks why', () => {
    const rows = canDoRows(ROB, AT);
    const restore = row(rows, 'comments')?.buttons[0];
    expect(restore && 'opens' in restore && restore.opens).toEqual({
      kind: 'now',
      action: { kind: 'right', permission: 'comments', allowed: true },
    });
    const restrict = row(rows, 'reports')?.buttons[0];
    if (!restrict || !('opens' in restrict) || restrict.opens.kind !== 'reason')
      throw new Error('ask');
    expect(restrict.opens.ask.action('Spam')).toEqual({
      kind: 'right',
      permission: 'reports',
      allowed: false,
      reason: 'Spam',
    });
  });

  it('flagging switched off reads red, and switches back on without a reason', () => {
    const off = canDoRows(
      personOf({
        rights: { ...ROB.rights, flagging: false, flagsFiled: { count: 100, capped: true } },
      }),
      AT,
    );
    expect(row(off, 'flagging')).toMatchObject({
      status: 'Switched off · 100+ filed',
      tone: 'bad',
    });
    const b = row(off, 'flagging')?.buttons[0];
    expect(b && 'opens' in b && b.opens).toEqual({
      kind: 'now',
      action: { kind: 'right', permission: 'flagging', allowed: true },
    });
  });

  it('sharing to groups switches off with a reason, reads red, and switches back on without one', () => {
    const on = row(canDoRows(ROB, AT), 'groups')?.buttons[0];
    if (!on || !('opens' in on) || on.opens.kind !== 'reason') throw new Error('ask');
    expect(on.opens.ask.title).toBe('Switch off sharing to groups?');
    expect(on.opens.ask.description).toMatch(/A share that’s still waiting won’t go out\./);
    expect(on.opens.ask.action('Spam')).toEqual({
      kind: 'right',
      permission: 'groups',
      allowed: false,
      reason: 'Spam',
    });
    const off = canDoRows(personOf({ rights: { ...ROB.rights, groups: false } }), AT);
    expect(row(off, 'groups')).toMatchObject({
      status: 'Switched off',
      tone: 'bad',
      second: 'Since: not recorded yet',
    });
    const b = row(off, 'groups')?.buttons[0];
    expect(b && 'opens' in b && b.opens).toEqual({
      kind: 'now',
      action: { kind: 'right', permission: 'groups', allowed: true },
    });
    // Nobody who may not restrict sees the switch.
    expect(labels(canDoRows(TEAGAN_PAGE, AT), 'groups')).toEqual([]);
  });

  it('the default bounty limit and a limit at or over it read quiet-white', () => {
    expect(row(canDoRows(SARAH_PAGE, AT), 'bounties')).toMatchObject({
      status: 'Limit 3 · the default',
      tone: 'ok',
    });
    const over = canDoRows(personOf({ rights: { ...ROB.rights, bountyLimit: 5 } }), AT);
    expect(row(over, 'bounties')).toMatchObject({ status: 'Limit 5 (default 3)', tone: 'ok' });
  });

  it('staff can always flag: no Switch off on a staffer', () => {
    expect(labels(canDoRows(SARAH_PAGE, AT), 'flagging')).toEqual([]);
  });

  it('your own page draws the facts and no levers', () => {
    expect(allButtons(canDoRows(TEAGAN_PAGE, AT))).toEqual([]);
  });
});

describe('Account', () => {
  it('draws board 8.1: Role, Suspension (Extend | Lift joined), Ban, On the record', () => {
    const rows = accountRows(ROB, { now: NOW, self: false });
    expect(rows.map((r) => [r.label, r.status])).toEqual([
      ['Role', 'Skater'],
      ['Signs in with', 'Email · Google'],
      ['Suspension', '1 day left'],
      ['Ban', 'Account kept for appeal'],
      ['On the record', '4 items'],
    ]);
    expect(row(rows, 'suspension')).toMatchObject({ joined: true, tone: 'warn' });
    expect(labels(rows, 'suspension')).toEqual(['Extend', 'Lift']);
    expect(row(rows, 'ban')?.buttons[0]).toMatchObject({ label: 'Ban', danger: true });
    expect(row(rows, 'record')).toMatchObject({
      second: '2 reports · 2 comments',
      review: true,
      buttons: [],
    });
  });

  it('Signs in with: email always, then what is connected; said unread until Clerk is read', () => {
    const none = { google: false, apple: false, passkeys: 0, phone: false };
    expect(signInWords(none)).toBe('Email');
    expect(signInWords({ google: true, apple: true, passkeys: 1, phone: true })).toBe(
      'Email · Google · Apple · Phone',
    );
    const at = (over: Partial<PersonRead>) =>
      row(accountRows(personOf(over), { now: NOW, self: false }), 'sign-in');
    expect(at({ signInMethods: none })).toMatchObject({ status: 'Email', buttons: [] });
    expect(at({ signInMethods: none })?.statusSecond).toBeUndefined();
    expect(at({ signInMethods: { ...none, passkeys: 1 } })?.statusSecond).toBe('1 passkey');
    expect(at({ signInMethods: { ...none, passkeys: 2 } })?.statusSecond).toBe('2 passkeys');
    // A server older than the page sends none at all.
    expect(at({ signInMethods: undefined })?.status).toBe('Not read from Clerk yet');
    expect(at({ signInMethods: null })).toMatchObject({
      status: 'Not read from Clerk yet',
      tone: 'quiet',
    });
  });

  it('Signs in with isn’t there for someone leaving or gone', () => {
    expect(
      row(accountRows(personOf({ leavingUntil: NOW + 1 }), { now: NOW, self: false }), 'sign-in'),
    ).toBeUndefined();
    expect(row(accountRows(ROB_DELETED, { now: NOW, self: false }), 'sign-in')).toBeUndefined();
  });

  it('On the record shows for any of its three lists, a floor, or a record being prepared', () => {
    const none = {
      total: 0,
      capped: false,
      byKind: { report: 0, post: 0, comment: 0, hazard: 0, accessAlert: 0, photo: 0 },
    };
    const clean = personOf({ hidden: none });
    expect(row(accountRows(clean, { now: NOW, self: false }), 'record')).toBeUndefined();
    const presence = { deleted: true, reversed: false, pending: [] } as RecordPresence;
    // Only what they deleted: the row stands, and says what stands — none, as a count.
    const deleted = row(accountRows(clean, { now: NOW, self: false, presence }), 'record');
    expect(deleted).toMatchObject({ status: '0 items', review: true });
    expect(deleted?.second).toBeUndefined();
    // Still being prepared: never a number.
    const preparing = personOf({ hidden: none, pending: ['verdicts'] });
    expect(row(accountRows(preparing, { now: NOW, self: false }), 'record')?.status).toBe(
      'Still being prepared',
    );
  });

  it('draws board 8.2: ledger Off with Grant, Change role, Suspend, Ban', () => {
    const rows = accountRows(SARAH_PAGE, { now: NOW, self: false });
    expect(rows.map((r) => [r.label, r.status, r.buttons.map((b) => b.label)])).toEqual([
      ['Role', 'Admin', ['Change role']],
      ['Ledger editing', 'Off', ['Grant']],
      ['Signs in with', 'Email · Google', []],
      ['Suspension', 'Not suspended', ['Suspend']],
      ['Ban', 'Account kept for appeal', ['Ban']],
    ]);
  });

  it('draws board 8.5: ledger On with Revoke; the role menu says it also revokes ledger editing', () => {
    const rows = accountRows(SARAH_GRANTED, { now: NOW, self: false });
    expect(row(rows, 'ledger')).toMatchObject({ status: 'On' });
    expect(labels(rows, 'ledger')).toEqual(['Revoke']);
    expect(roleItems(SARAH_GRANTED)).toEqual([
      {
        role: 'moderator',
        label: 'Make moderator',
        needsReason: true,
        confirm: false,
        note: 'Also revokes ledger editing',
        loses: 'ledger editing',
      },
      {
        role: 'member',
        label: 'Make skater',
        needsReason: true,
        confirm: false,
        note: 'Also revokes ledger editing',
        loses: 'ledger editing',
      },
    ]);
    expect(roleItems(SARAH_PAGE).every((i) => i.note === null)).toBe(true);
  });

  it('expensive runs: a holder sees Off with Grant on another admin; giving asks no reason (D426)', () => {
    const rows = accountRows(SARAH_BY_RUNNER, { now: NOW, self: false });
    expect(rows.map((r) => r.key).slice(0, 3)).toEqual(['role', 'ledger', 'expensive']);
    expect(row(rows, 'expensive')).toMatchObject({
      label: 'Expensive runs',
      status: 'Off',
      tone: 'quiet',
    });
    expect(row(rows, 'expensive')?.buttons).toEqual([
      {
        id: 'expensive',
        label: 'Grant',
        opens: { kind: 'now', action: { kind: 'expensive', grant: true } },
      },
    ]);
    // A viewer without it gets no row: the read carries none.
    expect(accountRows(SARAH_PAGE, { now: NOW, self: false }).map((r) => r.key)).not.toContain(
      'expensive',
    );
  });

  it('expensive runs held beside another holder: Revoke asks why, and a demotion says it goes too', () => {
    const rows = accountRows(SARAH_RUNNER, { now: NOW, self: false });
    expect(row(rows, 'expensive')).toMatchObject({ status: 'On', tone: 'ok' });
    const b = row(rows, 'expensive')?.buttons[0];
    expect(b).toMatchObject({
      label: 'Revoke',
      opens: { kind: 'reason', ask: { title: 'Revoke expensive runs?', confirm: 'Revoke' } },
    });
    if (b && 'opens' in b && b.opens.kind === 'reason') {
      expect(b.opens.ask.action('done')).toEqual({
        kind: 'expensive',
        grant: false,
        reason: 'done',
      });
    }
    expect(roleItems(SARAH_RUNNER).map((i) => [i.role, i.note, i.loses])).toEqual([
      ['moderator', 'Also revokes expensive runs', 'expensive runs'],
      ['member', 'Also revokes expensive runs', 'expensive runs'],
    ]);
    const both = { ...SARAH_RUNNER, ledger: SARAH_GRANTED.ledger };
    expect(roleItems(both)[0]?.note).toBe('Also revokes ledger editing and expensive runs');
  });

  it('the only holder of both: each Step down drawn refused, with its own words', () => {
    const rows = accountRows(TEAGAN_BOTH, { now: NOW, self: true });
    expect(rows.map((r) => r.key)).toEqual(['role', 'ledger', 'expensive', 'sign-in']);
    expect(row(rows, 'expensive')).toMatchObject({ status: 'On · the only one' });
    expect(row(rows, 'expensive')?.buttons).toEqual([
      {
        id: 'expensive',
        label: 'Step down',
        refused: {
          title: 'Give it to another admin first',
          body: 'Someone always has to be able to start expensive runs.',
        },
      },
    ]);
  });

  it('making an admin or a moderator asks a plain confirm: both start at once', () => {
    expect(roleItems(ROB).map((i) => [i.role, i.needsReason, i.confirm])).toEqual([
      ['admin', false, true],
      ['moderator', false, true],
    ]);
  });

  it('draws board 8.6: Role with no menu; the only editor’s Step down disabled with the board’s tooltip', () => {
    const rows = accountRows(TEAGAN_PAGE, { now: NOW, self: true });
    expect(rows.map((r) => r.key)).toEqual(['role', 'ledger', 'sign-in']);
    expect(row(rows, 'role')?.buttons).toEqual([]);
    expect(row(rows, 'ledger')).toMatchObject({ status: 'On · the only editor' });
    expect(row(rows, 'ledger')?.buttons).toEqual([
      {
        id: 'ledger',
        label: 'Step down',
        refused: {
          title: 'Give it to another admin first',
          body: 'The ledger always keeps an editor.',
        },
      },
    ]);
  });

  it('a step down when another editor exists asks why', () => {
    const page = {
      ...TEAGAN_PAGE,
      ledger: { editor: true, last: false, since: null, sinceCapped: false },
      can: { ...TEAGAN_PAGE.can, ledger: { grant: no('x'), revoke: yes(true) } },
    };
    const b = row(accountRows(page, { now: NOW, self: true }), 'ledger')?.buttons[0];
    expect(b).toMatchObject({ label: 'Step down', opens: { kind: 'reason' } });
  });

  it('a moderator on an admin’s page sees no ledger row and no levers', () => {
    const rows = accountRows(SARAH_BY_MODERATOR, { now: NOW, self: false });
    expect(rows.map((r) => r.key)).toEqual(['role', 'sign-in']);
    expect(allButtons(rows)).toEqual([]);
    expect(allButtons(canDoRows(SARAH_BY_MODERATOR, AT))).toEqual([]);
  });

  it('a banned account: Lift on the Ban row; Suspend replaces it', () => {
    const banned = personOf({ status: 'banned' });
    const rows = accountRows(banned, { now: NOW, self: false });
    expect(row(rows, 'ban')).toMatchObject({
      status: 'Banned · account kept for appeal',
      tone: 'bad',
    });
    expect(labels(rows, 'ban')).toEqual(['Lift']);
    expect(labels(rows, 'suspension')).toEqual(['Suspend']);
  });

  it('a suspension that ran its course or has no end', () => {
    const lapsed = personOf({
      status: 'suspended',
      statusNote: {
        action: 'suspend',
        at: NOW,
        by: null,
        via: null,
        reason: null,
        suspendedUntil: NOW - 1,
        lapsed: true,
        atCapped: false,
      },
    });
    expect(row(accountRows(lapsed, { now: NOW, self: false }), 'suspension')).toMatchObject({
      status: 'Ran its course',
      tone: 'quiet',
    });
    // A new window from now: the server allows one on any suspended account.
    expect(labels(accountRows(lapsed, { now: NOW, self: false }), 'suspension')).toEqual([
      'Extend',
      'Lift',
    ]);
    const open = personOf({
      status: 'suspended',
      statusNote: {
        action: 'suspend',
        at: NOW,
        by: null,
        via: null,
        reason: null,
        suspendedUntil: null,
        lapsed: false,
        atCapped: false,
      },
    });
    expect(row(accountRows(open, { now: NOW, self: false }), 'suspension')?.status).toBe(
      'Until lifted',
    );
    // No end to extend from: the action sets one.
    expect(labels(accountRows(open, { now: NOW, self: false }), 'suspension')).toEqual([
      'Set an end',
      'Lift',
    ]);
  });

  it('a suspension whose end passed after the page opened has run its course', () => {
    const p = personOf({
      status: 'suspended',
      statusNote: {
        action: 'suspend',
        at: NOW - 86_400_000,
        by: null,
        via: null,
        reason: null,
        suspendedUntil: NOW + 60_000,
        // As of the minute the page opened.
        lapsed: false,
        atCapped: false,
      },
    });
    const later = accountRows(p, { now: NOW + 2 * 60_000, self: false });
    expect(row(later, 'suspension')).toMatchObject({ status: 'Ran its course', tone: 'quiet' });
    expect(labels(later, 'suspension')).toEqual(['Extend', 'Lift']);
  });

  describe('the suspension’s new window follows can, whatever its shape', () => {
    const note = (suspendedUntil: number | null, lapsed: boolean) => ({
      action: 'suspend' as const,
      at: NOW - 86_400_000,
      by: null,
      via: null,
      reason: null,
      suspendedUntil,
      lapsed,
      atCapped: false,
    });
    const shapes = [
      ['dated', note(NOW + 86_400_000, false), 'Extend'],
      ['open-ended', note(null, false), 'Set an end'],
      ['run its course', note(NOW - 60_000, true), 'Extend'],
    ] as const;
    const yes = { ok: true as const, needsReason: true };
    const no = { ok: false as const, why: 'Refused' };

    it.each(shapes)(
      '%s: drawn when can.extend allows it, even if suspend would not',
      (_, n, label) => {
        const p = personOf({ status: 'suspended', statusNote: n });
        const allowed = { ...p, can: { ...p.can, suspend: no, extend: yes } };
        expect(labels(accountRows(allowed, { now: NOW, self: false }), 'suspension')).toContain(
          label,
        );
      },
    );

    it.each(shapes)(
      '%s: not drawn when can.extend refuses it, even if suspend would allow',
      (_, n, label) => {
        const p = personOf({ status: 'suspended', statusNote: n });
        const refused = { ...p, can: { ...p.can, suspend: yes, extend: no } };
        expect(labels(accountRows(refused, { now: NOW, self: false }), 'suspension')).not.toContain(
          label,
        );
      },
    );

    it.each(shapes)('%s: without can.extend (today’s server), suspend decides', (_, n, label) => {
      const p = personOf({ status: 'suspended', statusNote: n });
      // A server that sends no `extend`: the field is required now, so it's taken away by hand.
      const { extend: _extend, ...withoutExtend } = p.can;
      for (const suspend of [yes, no]) {
        const can = { ...withoutExtend, suspend } as PersonRead['can'];
        const drawn = labels(
          accountRows({ ...p, can }, { now: NOW, self: false }),
          'suspension',
        ).includes(label);
        expect(drawn).toBe(suspend.ok);
      }
    });
  });

  it('a deleted account offers nothing the server would refuse', () => {
    const rows = [
      ...canDoRows(ROB_DELETED, AT),
      ...accountRows(ROB_DELETED, { now: NOW, self: false }),
    ];
    expect(allButtons(rows)).toEqual([]);
  });

  it('the record counts each kind, never photos; capped is a floor', () => {
    expect(
      hiddenKinds({
        total: 6,
        capped: false,
        byKind: { report: 1, post: 2, comment: 0, hazard: 1, accessAlert: 2, photo: 0 },
      }),
    ).toBe('1 report · 2 posts · 1 hazard · 2 access alerts');
    const one = accountRows(
      personOf({
        hidden: {
          total: 1,
          capped: false,
          byKind: { report: 1, post: 0, comment: 0, hazard: 0, accessAlert: 0, photo: 0 },
        },
      }),
      { now: NOW, self: false },
    );
    expect(row(one, 'record')?.status).toBe('1 item');
    const many = accountRows(
      personOf({
        hidden: {
          total: 500,
          capped: true,
          byKind: { report: 500, post: 0, comment: 0, hazard: 0, accessAlert: 0, photo: 0 },
        },
      }),
      { now: NOW, self: false },
    );
    expect(row(many, 'record')?.status).toBe('500+ items');
    // Under the cap every kind's count is a floor as well, never an exact number.
    expect(row(many, 'record')?.second).toBe('500+ reports');
    expect(
      hiddenKinds({
        total: 500,
        capped: true,
        byKind: { report: 299, post: 0, comment: 200, hazard: 1, accessAlert: 0, photo: 0 },
      }),
    ).toBe('299+ reports · 200+ comments · 1+ hazards');
  });
});

// ── The law: for any `can`, the drawn controls are exactly what it allows ───────────────────

const canArb: fc.Arbitrary<Can> = fc.oneof(
  fc.boolean().map((needsReason) => ({ ok: true as const, needsReason })),
  fc.constant({ ok: false as const, why: 'Refused' }),
);

const personArb = fc
  .record({
    role: fc.constantFrom('member' as const, 'moderator' as const, 'admin' as const),
    status: fc.constantFrom(
      'active' as const,
      'suspended' as const,
      'banned' as const,
      'deleting' as const,
      'deleted' as const,
    ),
    lapsed: fc.boolean(),
    reports: fc.boolean(),
    hazards: fc.boolean(),
    comments: fc.boolean(),
    flagging: fc.boolean(),
    groups: fc.boolean(),
    ledgerShown: fc.boolean(),
    editor: fc.boolean(),
    last: fc.boolean(),
    can: fc.record({
      restrict: canArb,
      flaggingOff: canArb,
      suspend: canArb,
      ban: canArb,
      lift: canArb,
      role: fc.record({ admin: canArb, moderator: canArb, member: canArb }),
      grant: canArb,
      revoke: canArb,
      extend: fc.option(canArb, { nil: undefined }),
      // Each give-back and each way the bounty limit moves, answered on its own.
      restoreReports: canArb,
      restoreHazards: canArb,
      restoreComments: canArb,
      restoreGroups: canArb,
      flaggingOn: canArb,
      bountyRaise: canArb,
      bountyLower: canArb,
    }),
    open: fc.boolean(),
  })
  .map(
    (x): PersonRead =>
      personOf({
        userId: IDS.rob,
        role: x.role,
        status: x.status,
        statusNote:
          x.status === 'suspended'
            ? {
                action: 'suspend',
                at: NOW,
                by: null,
                via: null,
                reason: null,
                suspendedUntil: x.open ? null : NOW + 86_400_000,
                lapsed: x.lapsed,
                atCapped: false,
              }
            : null,
        rights: {
          ...ROB.rights,
          reports: x.reports,
          hazards: x.hazards,
          comments: x.comments,
          flagging: x.flagging,
          groups: x.groups,
        },
        ledger: x.ledgerShown
          ? { editor: x.editor, last: x.last, since: null, sinceCapped: false }
          : null,
        can: {
          restrict: x.can.restrict,
          flaggingOff: x.can.flaggingOff,
          suspend: x.can.suspend,
          ban: x.can.ban,
          lift: x.can.lift,
          role: x.can.role,
          ledger: x.ledgerShown ? { grant: x.can.grant, revoke: x.can.revoke } : null,
          restore: {
            reports: x.can.restoreReports,
            hazards: x.can.restoreHazards,
            comments: x.can.restoreComments,
            groups: x.can.restoreGroups,
          },
          flaggingOn: x.can.flaggingOn,
          bountyRaise: x.can.bountyRaise,
          bountyLower: x.can.bountyLower,
          // The server follow-up's explicit answer, or none (a server without it).
          ...(x.can.extend !== undefined && { extend: x.can.extend }),
        } as PersonRead['can'],
      }),
  );

/** What `can` allows, as the button ids each allowed write is drawn as. */
function expected(p: PersonRead): string[] {
  const ids: string[] = [];
  const { can, rights } = p;
  // Each right by its own entry: *Restrict* while it is on, *Restore* (its give-back) while off.
  for (const r of ['reports', 'hazards', 'comments'] as const)
    if (rights[r] ? can.restrict.ok : can.restore[r].ok) ids.push(`${r}-restrict`);
  if (can.bountyRaise.ok || can.bountyLower.ok) ids.push('bounties-set');
  if (rights.flagging ? can.flaggingOff.ok : can.flaggingOn.ok) ids.push('flagging-switch');
  if (rights.groups ? can.restrict.ok : can.restore.groups.ok) ids.push('groups-switch');
  if ((['admin', 'moderator', 'member'] as const).some((r) => r !== p.role && can.role[r].ok))
    ids.push('role-menu');
  if (p.ledger !== null && can.ledger !== null) {
    if (!p.ledger.editor && can.ledger.grant.ok) ids.push('ledger');
    if (p.ledger.editor && can.ledger.revoke.ok) ids.push('ledger');
  }
  const suspended = p.status === 'suspended';
  const extend = (can as PersonCan).extend ?? can.suspend;
  if (suspended ? extend.ok : can.suspend.ok) ids.push('suspend');
  if (can.lift.ok && (suspended || p.status === 'banned')) ids.push('lift');
  if (can.ban.ok && p.status !== 'banned') ids.push('ban');
  return ids.sort();
}

describe('can is the law (property)', () => {
  it('no control is drawn that can forbids, and none it allows is missing', () => {
    assertSeeded(
      fc.property(personArb, fc.boolean(), (p, self) => {
        const rows = [...canDoRows(p, AT), ...accountRows(p, { now: NOW, self })];
        const drawn = allButtons(rows)
          .filter(pressable)
          .map((b) => b.id)
          .sort();
        expect(drawn).toEqual(expected(p));
        // The menu lists exactly the roles `can` allows, never the one held.
        const menu = allButtons(rows).find((b) => b.id === 'role-menu');
        const items =
          menu && 'opens' in menu && menu.opens.kind === 'roleMenu' ? menu.opens.items : [];
        expect(items.map((i) => i.role).sort()).toEqual(
          (['admin', 'moderator', 'member'] as const)
            .filter((r) => r !== p.role && p.can.role[r].ok)
            .sort(),
        );
        for (const i of items) {
          const v = p.can.role[i.role];
          expect(i.needsReason).toBe(v.ok && v.needsReason);
        }
        // The only refused control drawn is the board's: the last editor's way off the ledger.
        const refused = allButtons(rows).filter((b) => !pressable(b));
        const wantRefused =
          p.ledger !== null &&
          p.can.ledger !== null &&
          p.ledger.editor &&
          p.ledger.last &&
          !p.can.ledger.revoke.ok;
        expect(refused.length).toBe(wantRefused ? 1 : 0);
      }),
    );
  });

  it('the refused control’s words are the board’s, never the server’s message', () => {
    const page: PersonRead = {
      ...TEAGAN_PAGE,
      can: { ...TEAGAN_PAGE.can, ledger: { grant: no('x'), revoke: no(LAST_EDITOR) } },
    };
    const b = row(accountRows(page, { now: NOW, self: false }), 'ledger')?.buttons[0];
    expect(b).toMatchObject({
      label: 'Revoke',
      refused: { title: 'Give it to another admin first' },
    });
  });
});

// ── The facts under the rows (B01-4j) ──────────────────────────────────────────────────────────

describe('the facts the server sends, drawn under their rows', () => {
  // Dates are the viewer's calendar day: one zone, so the suite reads the same anywhere.
  const IN_NH = { now: NOW, timeZone: 'America/New_York' };
  const off = (over: Partial<PersonRead> = {}) =>
    personOf({
      rights: { ...ROB.rights, comments: false, flagging: false },
      ...over,
    });

  it('a right that is off says since when — a date, not recorded, or not found in the read', () => {
    const at = Date.UTC(2026, 9, 3, 12);
    const dated = off({
      rightsSince: { reports: null, hazards: null, comments: at, flagging: null, groups: null },
    });
    expect(row(canDoRows(dated, IN_NH), 'comments')?.second).toBe('Since 3 Oct');
    expect(row(canDoRows(dated, IN_NH), 'flagging')?.second).toBe('Since: not recorded yet');
    expect(row(canDoRows(off({ rightsSinceCapped: true }), IN_NH), 'comments')?.second).toBe(
      'Since: not found in what this read covers',
    );
    // A right they have says nothing more.
    expect(row(canDoRows(dated, IN_NH), 'reports')?.second).toBeUndefined();
    // Another year writes its year.
    const old = off({
      rightsSince: {
        reports: null,
        hazards: null,
        comments: Date.UTC(2025, 1, 2, 12),
        flagging: null,
        groups: null,
      },
    });
    expect(row(canDoRows(old, IN_NH), 'comments')?.second).toBe('Since 2 Feb 2025');
  });

  it('ledger editing says since when a holder was given it — and nothing for one who holds none', () => {
    const page = (ledger: PersonRead['ledger']) =>
      row(accountRows({ ...TEAGAN_PAGE, ledger }, { ...IN_NH, self: false }), 'ledger')?.second;
    expect(
      page({ editor: true, last: false, since: Date.UTC(2026, 9, 14, 12), sinceCapped: false }),
    ).toBe('Since 14 Oct');
    expect(page({ editor: true, last: false, since: null, sinceCapped: false })).toBe(
      'Since: not recorded yet',
    );
    expect(page({ editor: true, last: false, since: null, sinceCapped: true })).toBe(
      'Since: not found in what this read covers',
    );
    expect(page({ editor: false, last: false, since: null, sinceCapped: false })).toBeUndefined();
  });

  it('the bounty limit says this season’s asks: counts, floors, none, or not recorded', () => {
    const c = (count: number, capped = false) => ({ count, capped });
    const season = (asks: number, over: number, recent: number, capped = false) => ({
      since: NOW - 86_400_000,
      asks: c(asks, capped),
      overLimit: c(over, capped),
      hadRecentReport: c(recent, capped),
    });
    expect(seasonAsksWords(null)).toBe('This season’s asks: not recorded yet');
    expect(seasonAsksWords(season(0, 0, 0))).toBe('No bounty asks this season');
    expect(seasonAsksWords(season(1, 0, 1))).toBe(
      'This season: 1 ask, 0 over the limit, 1 turned away for a recent report',
    );
    expect(seasonAsksWords(season(4, 2, 1))).toBe(
      'This season: 4 asks, 2 over the limit, 1 turned away for a recent report',
    );
    // A read stopped at its cap: every figure a floor, a zero included.
    expect(seasonAsksWords(season(0, 0, 0, true))).toBe(
      'This season: 0+ asks, 0+ over the limit, 0+ turned away for a recent report',
    );
    expect(
      row(canDoRows(personOf({ bountySeason: season(4, 2, 1) }), AT), 'bounties')?.second,
    ).toBe('This season: 4 asks, 2 over the limit, 1 turned away for a recent report');
  });
});
