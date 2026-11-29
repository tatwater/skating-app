/**
 * The Cost Ledger's record (B01-8f): its gates, its views' shapes, and the seams' stubs. The server
 * builder replaces this file's stub expectations with the record's real tests (every write, refusal,
 * undo and read; the harness's transaction limits); the gates stay.
 */

import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import { LEDGER_NOT_BUILT } from './ledger';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

type T = ReturnType<typeof convexTest>;

async function seed(t: T, subject: string, role: 'moderator' | 'admin', canEditLedger = false) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
      ...(canEditLedger ? { canEditLedger: true } : {}),
    }),
  );
  return t.withIdentity({ subject });
}

const invoice = { provider: 'convex' as const, month: '2026-09', amountCents: 2_500 };
const rate = { meter: 'fly' as const, kind: 'price' as const, effectiveDay: Date.UTC(2026, 6, 1) };

describe('dollars never reach a moderator', () => {
  test('every read refuses a moderator', async () => {
    const t = convexTest(schema, modules);
    const mod = await seed(t, 'mod', 'moderator');
    await expect(mod.query(api.ledger.season, {})).rejects.toThrow();
    await expect(mod.query(api.ledger.totals, {})).rejects.toThrow();
    await expect(mod.query(api.ledger.rates, {})).rejects.toThrow();
    await expect(mod.query(api.ledger.history, { target: { kind: 'invoices' } })).rejects.toThrow();
    await expect(
      mod.query(api.ledger.repricePreview, { meter: 'fly', effectiveDay: rate.effectiveDay }),
    ).rejects.toThrow();
  });

  test('every admin reads, an empty ledger until the record lands', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'admin', 'admin');
    expect((await admin.query(api.ledger.season, {})).invoices).toEqual([]);
    expect((await admin.query(api.ledger.totals, {})).totals).toBeNull();
    expect(await admin.query(api.ledger.rates, {})).toEqual({ prices: [], limits: [] });
    expect(await admin.query(api.ledger.history, { target: { kind: 'rates' } })).toEqual({
      lines: [],
      truncated: false,
    });
    expect(
      (await admin.query(api.ledger.repricePreview, { meter: 'r2', effectiveDay: 0 })).days,
    ).toBe(0);
  });
});

describe('only a holder of ledger editing writes', () => {
  test('an admin without the grant is refused at the gate', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'admin', 'admin');
    await expect(admin.mutation(api.ledger.addInvoice, invoice)).rejects.toThrow();
    await expect(admin.mutation(api.ledger.setRate, rate)).rejects.toThrow();
    await expect(admin.mutation(api.ledger.addInvoice, invoice)).rejects.not.toThrow(
      LEDGER_NOT_BUILT,
    );
  });

  test('a holder passes the gate and meets the seam', async () => {
    const t = convexTest(schema, modules);
    const holder = await seed(t, 'holder', 'admin', true);
    await expect(holder.mutation(api.ledger.addInvoice, invoice)).rejects.toThrow(LEDGER_NOT_BUILT);
    await expect(holder.mutation(api.ledger.setRate, rate)).rejects.toThrow(LEDGER_NOT_BUILT);
  });
});

describe('the seams record nothing yet', () => {
  test('the rollup, the meters and the backfill write no row', async () => {
    const t = convexTest(schema, modules);
    expect(await t.mutation(internal.ledgerRollup.rollupMonths, {})).toEqual({
      months: [],
      written: 0,
    });
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: Date.now() });
    await t.mutation(internal.ledgerMeters.recordR2Storage, { bytes: 1, nowMs: Date.now() });
    expect(await t.action(internal.ledgerMeters.readR2Storage, {})).toEqual({ recorded: false });
    expect(
      (await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: Date.now() })).done,
    ).toBe(true);
    const rows = await t.run(async (ctx) => ({
      calls: await ctx.db.query('externalApiCalls').take(10),
      months: await ctx.db.query('ledgerMonths').take(10),
    }));
    expect(rows).toEqual({ calls: [], months: [] });
  });
});
