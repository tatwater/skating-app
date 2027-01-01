import type { WatchMakerId } from '@skating/core';
import { timeLeftInWords } from '@/lib/ages';
import {
  kindsLine,
  type RecordPresence,
  recordRowShows,
  standingWords,
} from '../record/recordModel';
import { FACT_WORDS as F } from './factWords';
import {
  countText,
  dateWords,
  type PersonCan,
  type PersonRead,
  ROLE_WORDS,
  type Role,
  shownName,
} from './personModel';
import { WORDS } from './personWords';

/**
 * The page's levers, from the person read — pure. **`can` is the law**: a control the server would
 * refuse is never drawn as available, and nothing here decides a permission of its own. Every
 * lever reads its own entry (`lib/peopleCan.writeRefusal` on the server): a right given back
 * (`can.restore`), flagging switched back on (`can.flaggingOn`), the bounty limit raised or lowered
 * (`can.bountyRaise`, `can.bountyLower` — *Set limit* is drawn while either is open, and its dialog
 * allows only the way that is). The one control drawn though refused is the board's: a grant's last
 * holder's *Step down* / *Revoke* (ledger editing, expensive runs), disabled, with why.
 *
 * The facts under a row are the read's own: since when a right is off (`rightsSince`) and a grant
 * held (`ledger.since`, `expensive.since`), and this season's bounty asks (`bountySeason`) — each a date or a
 * count, *not recorded yet* for `null`, *not found in what this read covers* for a read that
 * stopped short or couldn't be afforded.
 *
 * Rows hold facts and say what may be done; a row with nothing to say and nothing to do is left out
 * (a page about yourself shows its facts, and no levers on yourself).
 */

export type LeverTone = 'quiet' | 'ok' | 'warn' | 'bad';

export type Permission = 'reports' | 'hazards' | 'comments' | 'flagging' | 'groups';

/** What a lever's button does, as the page asks it of the server. */
export type PersonAction =
  | { kind: 'right'; permission: Permission; allowed: boolean; reason?: string }
  | { kind: 'bountyLimit'; limit: number | null; reason?: string }
  | {
      kind: 'suspend';
      until: number;
      reason: string;
      extend: boolean;
      /** What a new window did, for its receipt: more time, an end set, or a new window from now. */
      shape?: 'extend' | 'setEnd' | 'renew';
    }
  | { kind: 'lift' }
  | { kind: 'ban'; reason: string }
  | { kind: 'role'; role: Role; reason?: string }
  | { kind: 'ledger'; grant: boolean; reason?: string }
  | { kind: 'expensive'; grant: boolean; reason?: string }
  /** The Strava gate (D481, `stravaInvite.ts`): invite, or withdraw with a reason. */
  | { kind: 'strava'; invite: boolean; reason?: string }
  /** A watch maker's invitation (`watchInvite.ts`): invite, or withdraw with a reason. */
  | { kind: 'watch'; provider: WatchMakerId; invite: boolean; reason?: string };

/** One button on a lever row. */
export type LeverButton =
  | {
      id: string;
      label: string;
      /** How pressing it proceeds: a write at once, or a dialog. */
      opens:
        | { kind: 'now'; action: PersonAction }
        | { kind: 'reason'; ask: ReasonAsk }
        | { kind: 'suspend'; extend: boolean }
        | { kind: 'bounty' }
        | { kind: 'roleMenu'; items: RoleItem[] };
      danger?: boolean;
    }
  | {
      id: string;
      label: string;
      /** Drawn, but refused: the board's tooltip says why. */
      refused: { title: string; body: string };
    };

/** A take-away asked in the reason dialog. */
export type ReasonAsk = {
  title: string;
  description: string;
  confirm: string;
  /** The write, given the reason typed. */
  action: (reason: string) => PersonAction;
  destructive?: boolean;
};

export type RoleItem = {
  role: Role;
  label: string;
  /** A demotion asks a reason; a promotion asks none. */
  needsReason: boolean;
  /**
   * Asks a plain confirm (no reason) first: a promotion, whose powers start at once — an admin's
   * over roles and the machinery, a moderator's over support (people's messages and their email
   * addresses) — and an undo won't reach what they do or read in the meantime.
   */
  confirm: boolean;
  /** "Also revokes ledger editing", where the read says it applies. */
  note: string | null;
  /** What that note says goes with the role (*ledger editing*, *expensive runs*, or both), or `null`. */
  loses: string | null;
};

export type LeverRow = {
  key: string;
  label: string;
  status: string;
  tone: LeverTone;
  /** A second line under the row. */
  second?: string;
  /** A second line under the state alone. */
  statusSecond?: string;
  buttons: LeverButton[];
  /** Two buttons drawn as one joined group (Extend | Lift). */
  joined?: boolean;
  /** The row's action opens the record sheet (*On the record*'s *Review*). */
  review?: boolean;
};

const RIGHT_WORDS: Record<
  Exclude<Permission, 'flagging' | 'groups'>,
  { label: string; verb: string }
> = {
  reports: { label: 'Reports', verb: WORDS.rightVerb.reports },
  hazards: { label: 'Hazards', verb: WORDS.rightVerb.hazards },
  comments: { label: 'Comments', verb: WORDS.rightVerb.comments },
};

const LAST_EDITOR = {
  title: 'Give it to another admin first',
  body: 'The ledger always keeps an editor.',
};
const LAST_RUNNER = {
  title: 'Give it to another admin first',
  body: 'Someone always has to be able to start expensive runs.',
};

/** A grant's row on an admin's page, as the read draws it — for a viewer who holds that grant. */
type GrantRowSpec = {
  key: 'ledger' | 'expensive';
  label: string;
  /** Its status while held, and the last holder's. */
  on: string;
  onlyOne: string;
  revokeTitle: string;
  stepDownTitle: string;
  offBody: (name: string) => string;
  last: { title: string; body: string };
};

const GRANT_ROWS: Record<'ledger' | 'expensive', GrantRowSpec> = {
  ledger: {
    key: 'ledger',
    label: 'Ledger editing',
    on: 'On',
    onlyOne: 'On · the only editor',
    revokeTitle: WORDS.revokeLedgerTitle,
    stepDownTitle: WORDS.stepDownTitle,
    offBody: WORDS.ledgerOffBody,
    last: LAST_EDITOR,
  },
  expensive: {
    key: 'expensive',
    label: 'Expensive runs',
    on: 'On',
    onlyOne: 'On · the only one',
    revokeTitle: WORDS.revokeExpensiveTitle,
    stepDownTitle: WORDS.stepDownExpensiveTitle,
    offBody: WORDS.expensiveOffBody,
    last: LAST_RUNNER,
  },
};

/** A start as a row's sub-line: its date, not recorded, or older than one read covers. */
function sinceWords(
  at: number | null,
  capped: boolean,
  now: number,
  timeZone: string | undefined,
): string {
  if (at !== null) return F.since(dateWords(at, now, timeZone));
  return capped ? F.sinceUnread : F.sinceUnrecorded;
}

/** This season's bounty asks, as the Bounties row's sub-line. */
export function seasonAsksWords(season: PersonRead['bountySeason']): string {
  if (season === null) return F.seasonAsksUnrecorded;
  const { asks, overLimit, hadRecentReport } = season;
  if (asks.count === 0 && !asks.capped) return F.noSeasonAsks;
  return F.seasonAsks(
    F.asks(countText(asks), asks.count === 1 && !asks.capped),
    countText(overLimit),
    countText(hadRecentReport),
  );
}

/** "Can do": the posting rights, the bounty limit, flagging and sharing to groups. */
export function canDoRows(p: PersonRead, opts: { now: number; timeZone?: string }): LeverRow[] {
  const { rights, can } = p;
  const name = shownName(p);
  const offSince = (right: Permission) =>
    sinceWords(p.rightsSince[right], p.rightsSinceCapped, opts.now, opts.timeZone);
  const rows: LeverRow[] = (['reports', 'hazards', 'comments'] as const).map((permission) => {
    const w = RIGHT_WORDS[permission];
    const allowed = rights[permission];
    const buttons: LeverButton[] = [];
    if (allowed && can.restrict.ok) {
      buttons.push({
        id: `${permission}-restrict`,
        label: 'Restrict',
        opens: {
          kind: 'reason',
          ask: {
            title: WORDS.restrictTitle(w.label.toLowerCase()),
            description: WORDS.restrictBody(name, w.verb),
            confirm: 'Restrict',
            action: (reason) => ({ kind: 'right', permission, allowed: false, reason }),
          },
        },
      });
    } else if (!allowed && can.restore[permission].ok) {
      buttons.push({
        id: `${permission}-restrict`,
        label: 'Restore',
        opens: { kind: 'now', action: { kind: 'right', permission, allowed: true } },
      });
    }
    return {
      key: permission,
      label: w.label,
      status: allowed ? 'Allowed' : WORDS.restricted,
      tone: allowed ? 'ok' : 'bad',
      ...(!allowed && { second: offSince(permission) }),
      buttons,
    };
  });

  const limit = rights.bountyLimit;
  const below = limit !== null && limit < rights.defaultBountyLimit;
  rows.push({
    key: 'bounties',
    label: 'Bounties',
    status:
      limit === null
        ? `Limit ${rights.defaultBountyLimit} · the default`
        : `Limit ${limit} (default ${rights.defaultBountyLimit})`,
    tone: below ? 'warn' : 'ok',
    second: seasonAsksWords(p.bountySeason),
    buttons:
      can.bountyRaise.ok || can.bountyLower.ok
        ? [{ id: 'bounties-set', label: 'Set limit', opens: { kind: 'bounty' } }]
        : [],
  });

  const filed = `${countText(rights.flagsFiled)} filed`;
  const flagButtons: LeverButton[] = [];
  if (rights.flagging && can.flaggingOff.ok) {
    flagButtons.push({
      id: 'flagging-switch',
      label: 'Switch off',
      opens: {
        kind: 'reason',
        ask: {
          title: WORDS.flaggingOffTitle,
          description: WORDS.flaggingOffBody(name),
          confirm: 'Switch off',
          action: (reason) => ({ kind: 'right', permission: 'flagging', allowed: false, reason }),
        },
      },
    });
  } else if (!rights.flagging && can.flaggingOn.ok) {
    flagButtons.push({
      id: 'flagging-switch',
      label: WORDS.switchOn,
      opens: { kind: 'now', action: { kind: 'right', permission: 'flagging', allowed: true } },
    });
  }
  rows.push({
    key: 'flagging',
    label: 'Flagging',
    status: rights.flagging ? `Allowed · ${filed}` : WORDS.switchedOff(filed),
    tone: rights.flagging ? 'ok' : 'bad',
    ...(!rights.flagging && { second: offSince('flagging') }),
    buttons: flagButtons,
  });

  // Sharing posts to the skating groups (B08-3b): a switch like flagging's, staff included.
  const groupButtons: LeverButton[] = [];
  if (rights.groups && can.restrict.ok) {
    groupButtons.push({
      id: 'groups-switch',
      label: 'Switch off',
      opens: {
        kind: 'reason',
        ask: {
          title: WORDS.groupsOffTitle,
          description: WORDS.groupsOffBody(name),
          confirm: 'Switch off',
          action: (reason) => ({ kind: 'right', permission: 'groups', allowed: false, reason }),
        },
      },
    });
  } else if (!rights.groups && can.restore.groups.ok) {
    groupButtons.push({
      id: 'groups-switch',
      label: WORDS.switchOn,
      opens: { kind: 'now', action: { kind: 'right', permission: 'groups', allowed: true } },
    });
  }
  rows.push({
    key: 'groups',
    label: 'Sharing to groups',
    status: rights.groups ? 'Allowed' : 'Switched off',
    tone: rights.groups ? 'ok' : 'bad',
    ...(!rights.groups && { second: offSince('groups') }),
    buttons: groupButtons,
  });
  return rows;
}

/** The role menu's choices: every role `can` allows but the one held. */
export function roleItems(p: PersonRead): RoleItem[] {
  // What a demotion takes with it, as far as this viewer may know (each grant's row is a holder's).
  const lost = [
    ...(p.ledger?.editor === true ? ['ledger editing'] : []),
    ...(p.expensive?.editor === true ? ['expensive runs'] : []),
  ];
  const loses = lost.length === 0 ? null : lost.join(' and ');
  return (['admin', 'moderator', 'member'] as const)
    .filter((role) => role !== p.role && p.can.role[role].ok)
    .map((role) => {
      const verdict = p.can.role[role];
      return {
        role,
        label: role === 'member' ? 'Make skater' : `Make ${role}`,
        needsReason: verdict.ok && verdict.needsReason,
        confirm: role !== 'member' && !(verdict.ok && verdict.needsReason),
        note: loses !== null && role !== 'admin' ? WORDS.alsoRevokes(loses) : null,
        loses: role !== 'admin' ? loses : null,
      };
    });
}

/**
 * A grant's row (ledger editing, expensive runs), drawn only where the read carries it — for a viewer
 * who holds the grant (D227, D426): *Grant* when they lack it, *Revoke* / *Step down* when they hold
 * it, and the last holder's drawn refused with why.
 */
function grantRow(
  spec: GrantRowSpec,
  facts: NonNullable<PersonRead['ledger']>,
  can: NonNullable<PersonRead['can']['ledger']>,
  p: PersonRead,
  opts: { now: number; timeZone?: string; self: boolean },
): LeverRow {
  const { editor, last, since, sinceCapped } = facts;
  const word = opts.self ? 'Step down' : 'Revoke';
  const act = (grant: boolean, reason?: string): PersonAction => ({
    kind: spec.key,
    grant,
    ...(reason !== undefined && { reason }),
  });
  let buttons: LeverButton[] = [];
  if (!editor && can.grant.ok) {
    buttons = [{ id: spec.key, label: 'Grant', opens: { kind: 'now', action: act(true) } }];
  } else if (editor && can.revoke.ok) {
    buttons = [
      {
        id: spec.key,
        label: word,
        opens: {
          kind: 'reason',
          ask: {
            title: opts.self ? spec.stepDownTitle : spec.revokeTitle,
            description: spec.offBody(shownName(p)),
            confirm: word,
            action: (reason) => act(false, reason),
          },
        },
      },
    ];
  } else if (editor && last) {
    buttons = [{ id: spec.key, label: word, refused: spec.last }];
  }
  return {
    key: spec.key,
    label: spec.label,
    status: editor ? (last ? spec.onlyOne : spec.on) : 'Off',
    tone: editor ? 'ok' : 'quiet',
    ...(editor && { second: sinceWords(since, sinceCapped, opts.now, opts.timeZone) }),
    buttons,
  };
}

/**
 * "Email · Google · Phone": email first, since every account has one. Passkeys are a count, on a line under
 * it: with everything connected, one line was cut off.
 */
export function signInWords(m: PersonRead['signInMethods'] | undefined): string {
  // Absent, not `null`, from a server older than this page (a rollout, a rollback).
  if (m == null) return F.signInUnread;
  return [F.email, m.google && F.google, m.apple && F.apple, m.phone && F.phone]
    .filter((part) => part !== false)
    .join(' · ');
}

/**
 * "Account": the role, ledger editing, expensive runs, the suspension, the ban, and what is on the
 * record.
 */
export function accountRows(
  p: PersonRead,
  opts: {
    now: number;
    timeZone?: string;
    self: boolean;
    /**
     * Whether the record's other two lists hold anything (`contentRecord.recordPresence`): `null`
     * while on its way; `'failed'` when it couldn't be read — then the row stands, and says so.
     */
    presence?: RecordPresence | 'failed' | null;
  },
): LeverRow[] {
  const { can } = p;
  const rows: LeverRow[] = [];

  const items = roleItems(p);
  rows.push({
    key: 'role',
    label: 'Role',
    status: ROLE_WORDS[p.role],
    tone: p.role === 'member' ? 'quiet' : 'ok',
    buttons:
      items.length > 0
        ? [{ id: 'role-menu', label: 'Change role', opens: { kind: 'roleMenu', items } }]
        : [],
  });

  if (p.ledger !== null && can.ledger !== null) {
    rows.push(grantRow(GRANT_ROWS.ledger, p.ledger, can.ledger, p, opts));
  }
  // The expensive-runs row (D426), the ledger's twin: a holder's to see and to change.
  if (p.expensive !== null && can.expensive !== null) {
    rows.push(grantRow(GRANT_ROWS.expensive, p.expensive, can.expensive, p, opts));
  }

  // An account on its way out has nothing kept to show (the deletion request cleared it).
  if (p.status !== 'deleted' && p.leavingUntil === null) {
    const passkeys = p.signInMethods?.passkeys ?? 0;
    rows.push({
      key: 'sign-in',
      label: F.signsInWith,
      status: signInWords(p.signInMethods),
      tone: p.signInMethods == null ? 'quiet' : 'ok',
      ...(passkeys > 0 && { statusSecond: F.passkeys(passkeys) }),
      buttons: [],
    });
  }

  const note = p.statusNote;
  const suspended = p.status === 'suspended';
  if (suspended) {
    const until = note?.suspendedUntil ?? null;
    // The read's `lapsed` is as of the minute the page opened; the end passing since is lapsed too.
    const lapsed = note?.lapsed === true || (until !== null && until <= opts.now);
    const buttons: LeverButton[] = [];
    // A new window on any suspended account, exactly as the server answers it: its own `extend` when
    // the read carries one, else the rule it writes a suspension by (`suspend`) — never the page's
    // idea of the suspension's shape. An open-ended one gets an end; one that ran its course, a new
    // window from now; a dated one, more time on its end (the dialog says which).
    const extend = (can as PersonCan).extend ?? can.suspend;
    if (extend.ok) {
      buttons.push({
        id: 'suspend',
        label: until === null ? WORDS.setAnEnd : WORDS.extend,
        opens: { kind: 'suspend', extend: true },
      });
    }
    if (can.lift.ok) {
      buttons.push({ id: 'lift', label: 'Lift', opens: { kind: 'now', action: { kind: 'lift' } } });
    }
    rows.push({
      key: 'suspension',
      label: 'Suspension',
      status: lapsed
        ? WORDS.lapsed
        : until === null
          ? WORDS.untilLifted
          : timeLeftInWords(until, opts.now),
      tone: lapsed ? 'quiet' : 'warn',
      buttons,
      joined: buttons.length > 1,
    });
  } else if (can.suspend.ok) {
    rows.push({
      key: 'suspension',
      label: 'Suspension',
      status: 'Not suspended',
      tone: 'quiet',
      buttons: [{ id: 'suspend', label: 'Suspend', opens: { kind: 'suspend', extend: false } }],
    });
  }

  if (p.status === 'banned') {
    rows.push({
      key: 'ban',
      label: 'Ban',
      status: WORDS.bannedStatus,
      tone: 'bad',
      buttons: can.lift.ok
        ? [{ id: 'lift', label: 'Lift', opens: { kind: 'now', action: { kind: 'lift' } } }]
        : [],
    });
  } else if (can.ban.ok) {
    rows.push({
      key: 'ban',
      label: 'Ban',
      status: 'Account kept for appeal',
      tone: 'quiet',
      buttons: [
        {
          id: 'ban',
          label: 'Ban',
          danger: true,
          opens: {
            kind: 'reason',
            ask: {
              title: WORDS.banTitle(shownName(p)),
              description: WORDS.banBody,
              confirm: 'Ban',
              destructive: true,
              action: (reason) => ({ kind: 'ban', reason }),
            },
          },
        },
      ],
    });
  }

  // *On the record*: the sheet's three lists. Drawn whenever any list has items, a count stopped at
  // its cap, or the record is still being prepared (`recordRowShows`) — Standing from this read
  // (`hidden`), Deleted and Reversed from `contentRecord.recordPresence` once it lands. Its count is
  // what stands, as the sheet's head says it ("0 items" when only the others hold anything).
  const preparing = p.pending.includes('verdicts');
  if (recordRowShows(p.hidden, opts.presence ?? null, preparing)) {
    rows.push({
      key: 'record',
      label: WORDS.onTheRecord,
      // What stands, as the sheet's head says it (a floor that read none in words, never a zero).
      status: standingWords(p.hidden, preparing),
      tone: 'quiet',
      ...(!preparing && p.hidden.total > 0
        ? { second: hiddenKinds(p.hidden) }
        : opts.presence === 'failed' && { second: WORDS.recordOthersFailed }),
      buttons: [],
      review: true,
    });
  }
  return rows;
}

/**
 * "2 reports · 2 comments": each kind with any, in a fixed order. No photos: they have no verdicts.
 * Under a cap each kind's count is a floor too ("300+ reports"), never an exact number.
 */
export const hiddenKinds = (hidden: PersonRead['hidden']): string =>
  kindsLine(hidden.byKind, hidden.capped);

/** Every button a set of rows draws, menu items included — for the property tests. */
export function allButtons(rows: readonly LeverRow[]): LeverButton[] {
  return rows.flatMap((r) => r.buttons);
}
