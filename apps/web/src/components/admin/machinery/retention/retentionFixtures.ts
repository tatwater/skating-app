import type { Id } from '@skating/convex/dataModel';
import { DELETION_GRACE_MS, type DeletionStageRecord, type RetentionJob } from '@skating/core';
import {
  barKeyOf,
  FAMILY_DAYS,
  FAMILY_TODAY,
  NOW,
  UNRECORDED_DAYS,
} from '../family/familyFixtures';
import type { FamilyDaysRead, FamilyTodayRead } from '../family/familyModel';
import type { LegalHoldsRead } from './LegalHolds';
import {
  BAR_COUNT,
  type RetentionDeletionsRead,
  type RetentionWaitingRead,
} from './retentionModel';

/**
 * **Retention's own reads, on the cron pieces' clock** (Wed 14 Oct 2026, 14:12:30 in New York;
 * stories and tests only): what the sweeps have waiting, and *Account deletions* — two people waiting
 * out their 30 days, one chain mid-run, three finalized — with handles (an admin's view) and without.
 * The handles are made up for the fixtures; nobody's.
 */

export { NOW };

/** A day's work with each sweep's count under the key Retention's bars draw (the scaffold's draw its first change). */
function rekey<D extends { work: readonly { job: string; counts: Record<string, number> }[] }>(
  day: D,
): D {
  return {
    ...day,
    work: day.work.map((w) => {
      const job = w.job as RetentionJob;
      const n = w.counts[barKeyOf(job)] ?? 0;
      return { ...w, counts: { ...w.counts, [BAR_COUNT[job]]: n } };
    }),
  };
}

/** The scaffold's 30 days and today, counted under Retention's own bar keys. */
export const RETENTION_DAYS: FamilyDaysRead = { ...FAMILY_DAYS, days: FAMILY_DAYS.days.map(rekey) };
/** Yesterday and the day before rolled up before work was kept: their totals a floor, their bars no record. */
export const RETENTION_UNRECORDED_DAYS: FamilyDaysRead = {
  ...UNRECORDED_DAYS,
  days: UNRECORDED_DAYS.days.map(rekey),
};
export const RETENTION_TODAY: FamilyTodayRead = {
  ...FAMILY_TODAY,
  today: rekey(FAMILY_TODAY.today),
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const WAITING: RetentionWaitingRead = {
  answeredAt: NOW,
  waiting: {
    'sweep expired exports': { n: 0, capped: false },
    'purge removed photos': { n: 2, capped: false },
    'expire departed skaters photos': { n: 0, capped: false },
  },
};

/** Past every cap: *100+*. */
export const WAITING_CAPPED: RetentionWaitingRead = {
  answeredAt: NOW,
  waiting: {
    'sweep expired exports': { n: 100, capped: true },
    'purge removed photos': { n: 100, capped: true },
    'expire departed skaters photos': { n: 25, capped: true },
  },
};

const pid = (s: string) => s as Id<'profiles'>;
const rid = (s: string) => s as Id<'deletionRecords'>;

/** A whole chain's stages, finished `at`, with its counts. */
function chain(
  at: number,
  c: { deleted: number; redacted: number; severed: number; kept: number },
): DeletionStageRecord[] {
  const t = (i: number) => at - (7 - i) * 400;
  return [
    { stage: 'lock', startedAt: t(0), finishedAt: t(0) + 20, pages: 1 },
    { stage: 'redact', startedAt: t(1), finishedAt: t(1) + 300, pages: 1, redacted: c.redacted },
    { stage: 'erase', startedAt: t(2), finishedAt: t(2) + 300, pages: 1, deleted: c.deleted },
    { stage: 'tracks', startedAt: t(3), finishedAt: t(3) + 200, pages: 1, severed: c.severed },
    { stage: 'photos', startedAt: t(4), finishedAt: t(4) + 200, pages: 1, kept: c.kept },
    { stage: 'consent', startedAt: t(5), finishedAt: t(5) + 50, pages: 1, severed: 1 },
    { stage: 'tombstone', startedAt: t(6), finishedAt: at, pages: 1 },
  ];
}

const ASKED_A = NOW - 23 * DAY - 2 * HOUR - 41 * MIN;
const ASKED_B = NOW - 9 * DAY - 5 * HOUR - 17 * MIN;
const ASKED_RUN = NOW - DELETION_GRACE_MS - 52 * MIN;

/** The board's busy hour: two waiting, one mid-chain, three finalized; an admin's view. */
export const DELETIONS: RetentionDeletionsRead = {
  answeredAt: NOW,
  seesPeople: true,
  waiting: {
    count: { n: 2, capped: false },
    firstDueAt: ASKED_A + DELETION_GRACE_MS,
    people: [
      {
        profileId: pid('kp_waiting_a'),
        handle: '@river_otter',
        askedAt: ASKED_A,
        dueAt: ASKED_A + DELETION_GRACE_MS,
      },
      {
        profileId: pid('kp_waiting_b'),
        handle: '@slow_glide',
        askedAt: ASKED_B,
        dueAt: ASKED_B + DELETION_GRACE_MS,
      },
    ],
  },
  running: {
    count: { n: 1, capped: false },
    people: [
      {
        profileId: pid('kp_running'),
        handle: '@north_cove',
        askedAt: ASKED_RUN,
        dueAt: ASKED_RUN + DELETION_GRACE_MS,
        startedAt: NOW - 52 * MIN,
        stage: 'erase',
      },
    ],
  },
  overdue: { n: 0, capped: false },
  finalized: {
    count: { n: 3, capped: false },
    records: [
      {
        recordId: rid('rec_1'),
        askedAt: NOW - 31 * DAY,
        startedAt: NOW - DAY - 52 * MIN,
        finishedAt: NOW - DAY - 49 * MIN,
        stages: chain(NOW - DAY - 49 * MIN, { deleted: 21, redacted: 4, severed: 2, kept: 3 }),
      },
      {
        recordId: rid('rec_2'),
        askedAt: NOW - 52 * DAY,
        startedAt: NOW - 22 * DAY,
        finishedAt: NOW - 22 * DAY + 3 * MIN,
        stages: chain(NOW - 22 * DAY + 3 * MIN, { deleted: 9, redacted: 0, severed: 0, kept: 0 }),
      },
      {
        recordId: rid('rec_3'),
        askedAt: NOW - 58 * DAY,
        startedAt: NOW - 28 * DAY,
        finishedAt: NOW - 28 * DAY + 4 * MIN,
        stages: chain(NOW - 28 * DAY + 4 * MIN, { deleted: 31, redacted: 7, severed: 6, kept: 5 }),
      },
    ],
  },
};

/** The same hour, for a viewer who may not see people: no handle anywhere, no link. */
export const DELETIONS_NO_PEOPLE: RetentionDeletionsRead = {
  ...DELETIONS,
  seesPeople: false,
  waiting: {
    ...DELETIONS.waiting,
    people: DELETIONS.waiting.people.map((p) => ({ ...p, handle: null })),
  },
  running: {
    ...DELETIONS.running,
    people: DELETIONS.running.people.map((p) => ({ ...p, handle: null })),
  },
};

/** Quiet: two waiting, nothing running, one overdue chain begun before records were kept. */
export const DELETIONS_QUIET: RetentionDeletionsRead = {
  ...DELETIONS,
  running: {
    count: { n: 1, capped: false },
    people: [
      {
        profileId: pid('kp_old_chain'),
        handle: '@first_ice',
        askedAt: NOW - 32 * DAY,
        dueAt: NOW - 2 * DAY,
        startedAt: null,
        stage: null,
      },
    ],
  },
  overdue: { n: 1, capped: false },
  finalized: { count: { n: 0, capped: false }, records: [] },
};

/** Nobody asked; nothing ran. */
export const DELETIONS_EMPTY: RetentionDeletionsRead = {
  answeredAt: NOW,
  seesPeople: true,
  waiting: { count: { n: 0, capped: false }, firstDueAt: null, people: [] },
  running: { count: { n: 0, capped: false }, people: [] },
  overdue: { n: 0, capped: false },
  finalized: { count: { n: 0, capped: false }, records: [] },
};

type HoldRow = NonNullable<LegalHoldsRead>['standing']['rows'][number];

/** A standing hold, past its account. */
const HOLD_STANDING: HoldRow = {
  holdId: 'hold_b' as never,
  ticketId: 'ticket_b' as never,
  origin: 'email',
  placedAt: Date.UTC(2026, 9, 12, 13, 5),
  placedBy: 'Teagan',
  note: 'County records request 26-118. Keep until the case closes.',
  accountGoneAt: Date.UTC(2026, 9, 13, 8, 0),
  liftedAt: null,
  liftedBy: null,
  erasedOnLift: false,
};
/** A lifted hold, whose lift erased its conversation. */
const HOLD_LIFTED: HoldRow = {
  holdId: 'hold_a' as never,
  ticketId: null,
  origin: 'app',
  placedAt: Date.UTC(2026, 5, 2, 15, 30),
  placedBy: 'Matt',
  note: 'Insurance claim about the June fall, kept for the adjuster.',
  accountGoneAt: Date.UTC(2026, 6, 20, 9, 0),
  liftedAt: Date.UTC(2026, 8, 30, 16, 45),
  liftedBy: 'Teagan',
  erasedOnLift: true,
};

/** *Legal holds* (an admin's read): one standing past its account, one lifted that erased it. */
export const LEGAL_HOLDS: NonNullable<LegalHoldsRead> = {
  standing: { capped: false, rows: [HOLD_STANDING] },
  lifted: { capped: false, rows: [HOLD_LIFTED] },
};
export const LEGAL_HOLDS_NONE: NonNullable<LegalHoldsRead> = {
  standing: { capped: false, rows: [] },
  lifted: { capped: false, rows: [] },
};
/** Past both bounds: fifty standing and fifty lifted, each read stopped short ("50+"). */
export const LEGAL_HOLDS_CAPPED: NonNullable<LegalHoldsRead> = {
  standing: {
    capped: true,
    rows: Array.from({ length: 50 }, (_, i) => ({
      ...HOLD_STANDING,
      holdId: `hold_s${i}` as never,
    })),
  },
  lifted: {
    capped: true,
    rows: Array.from({ length: 50 }, (_, i) => ({ ...HOLD_LIFTED, holdId: `hold_l${i}` as never })),
  },
};
