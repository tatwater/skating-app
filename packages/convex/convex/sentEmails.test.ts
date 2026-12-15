/**
 * **The send log of mail a person gets** (B08, D443): `lib/sentEmails`, its one writer, and the
 * `sentEmails.record` mutation the senders call — a row only for a real REF, kept 90 days, Resend's id
 * cut to its bound, never a body or an address — and *prune cron records* sweeping it.
 */

import { SENT_EMAIL_KEEP_DAYS, SENT_EMAIL_KINDS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import { PRUNED_TABLES } from './cronRunJobs';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { recordSentEmail, sentOutcomeOf } from './lib/sentEmails';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-10T15:00:00Z');
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const rows = (t: T) => t.run((ctx) => ctx.db.query('sentEmails').collect());

async function profile(t: T) {
  return await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'user_sam',
      displayName: 'Sam Rivera',
      username: 'sam',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: NOW,
    }),
  );
}

describe('sentOutcomeOf', () => {
  test('accepted keeps Resend’s id when it has one; the rest file by their kind alone', () => {
    expect(sentOutcomeOf({ kind: 'accepted', id: 'em_1' })).toEqual({
      outcome: 'accepted',
      resendId: 'em_1',
    });
    expect(sentOutcomeOf({ kind: 'accepted' })).toEqual({ outcome: 'accepted' });
    expect(sentOutcomeOf({ kind: 'rejected', code: 'rateLimited' })).toEqual({
      outcome: 'rejected',
    });
    expect(sentOutcomeOf({ kind: 'unknown', code: 'timeout' })).toEqual({ outcome: 'unknown' });
  });
});

describe('recordSentEmail', () => {
  test('one row: its kind, REF, profile, time, outcome and Resend id, kept 90 days', async () => {
    const t = harness();
    const profileId = await profile(t);
    const id = await t.run((ctx) =>
      recordSentEmail(ctx, {
        kind: 'terms',
        refCode: '4C1D-90AE',
        profileId,
        sentAt: NOW,
        outcome: 'accepted',
        resendId: 'em_1',
      }),
    );
    expect(id).not.toBeNull();
    const [row] = await rows(t);
    expect(row).toMatchObject({
      kind: 'terms',
      refCode: '4C1D-90AE',
      profileId,
      sentAt: NOW,
      outcome: 'accepted',
      resendId: 'em_1',
      keepUntil: NOW + 90 * DAY,
    });
    expect(SENT_EMAIL_KEEP_DAYS).toBe(90);
  });

  test('a Resend id past 100 characters is cut to 100; a missing profile or id is left out', async () => {
    const t = harness();
    await t.run((ctx) =>
      recordSentEmail(ctx, {
        kind: 'dataExport',
        refCode: '0000-FFFF',
        sentAt: NOW,
        outcome: 'accepted',
        resendId: 'x'.repeat(150),
      }),
    );
    await t.run((ctx) =>
      recordSentEmail(ctx, {
        kind: 'supportReply',
        refCode: 'FFFF-0000',
        sentAt: NOW,
        outcome: 'unknown',
      }),
    );
    const [long, bare] = await rows(t);
    expect(long?.resendId).toBe('x'.repeat(100));
    expect(long).not.toHaveProperty('profileId');
    expect(bare).not.toHaveProperty('resendId');
    expect(bare).not.toHaveProperty('profileId');
  });

  test('a code that is not a REF is refused: no row, and the log names only the kind', async () => {
    const t = harness();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const refCode of ['', 'abcd-1234', 'ABCD1234', 'ABCD-12345', ' ABCD-1234', 'GHIJ-1234']) {
      const id = await t.run((ctx) =>
        recordSentEmail(ctx, { kind: 'terms', refCode, sentAt: NOW, outcome: 'accepted' }),
      );
      expect(id).toBeNull();
    }
    expect(await rows(t)).toEqual([]);
    expect(warn).toHaveBeenCalledWith('sentEmails: not recorded (terms): the REF is not one');
  });
});

describe('sentEmails.record', () => {
  test('the senders’ mutation writes through the one writer, and refuses what it refuses', async () => {
    const t = harness();
    const profileId = await profile(t);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const id = await t.mutation(internal.sentEmails.record, {
      kind: 'supportReply',
      refCode: 'ABCD-0123',
      profileId,
      sentAt: NOW - 1000,
      outcome: 'rejected',
    });
    expect(id).not.toBeNull();
    expect(
      await t.mutation(internal.sentEmails.record, {
        kind: 'supportReply',
        refCode: 'nope',
        sentAt: NOW,
        outcome: 'accepted',
      }),
    ).toBeNull();
    expect(await rows(t)).toMatchObject([
      {
        kind: 'supportReply',
        refCode: 'ABCD-0123',
        profileId,
        sentAt: NOW - 1000,
        outcome: 'rejected',
        keepUntil: NOW - 1000 + 90 * DAY,
      },
    ]);
  });

  test('every kind a person’s mail files under is one the row takes', async () => {
    const t = harness();
    for (const kind of SENT_EMAIL_KINDS) {
      await t.mutation(internal.sentEmails.record, {
        kind,
        refCode: 'ABCD-0123',
        sentAt: NOW,
        outcome: 'accepted',
      });
    }
    expect((await rows(t)).map((r) => r.kind)).toEqual([...SENT_EMAIL_KINDS]);
  });
});

describe('prune cron records sweeps the send log', () => {
  test('a row past its keep is deleted; one inside it stays', async () => {
    expect(PRUNED_TABLES).toContain('sentEmails');
    const t = harness();
    await t.run(async (ctx) => {
      await recordSentEmail(ctx, {
        kind: 'terms',
        refCode: 'AAAA-0001',
        sentAt: NOW - 91 * DAY,
        outcome: 'accepted',
      });
      await recordSentEmail(ctx, {
        kind: 'terms',
        refCode: 'AAAA-0002',
        sentAt: NOW - 89 * DAY,
        outcome: 'accepted',
      });
    });
    const out = await t.mutation(internal.cronRunJobs.prune, { table: 'sentEmails' });
    expect(out.deleted).toBe(1);
    expect((await rows(t)).map((r) => r.refCode)).toEqual(['AAAA-0002']);
  });

  test('the sweep reaches it from the staff mail before it, and goes on to the next table', async () => {
    const t = harness();
    await t.run((ctx) =>
      recordSentEmail(ctx, {
        kind: 'dataExport',
        refCode: 'AAAA-0003',
        sentAt: NOW - 100 * DAY,
        outcome: 'accepted',
      }),
    );
    const at = PRUNED_TABLES.indexOf('sentEmails');
    expect(PRUNED_TABLES[at - 1]).toBe('staffEmails');
    await t.mutation(internal.cronRunJobs.prune, { table: 'staffEmails' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rows(t)).toEqual([]);
  });
});
