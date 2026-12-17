import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import type { MutationCtx } from '../_generated/server';
import schema from '../schema';
import { requireRunWriter } from './machineryGate';

const modules = import.meta.glob('../**/*.*s');

async function asRole(role: 'moderator' | 'admin') {
  const t = convexTest(schema, modules);
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: role,
      displayName: role,
      username: role,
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
        supportEmailReceived: false,
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject: role });
}

describe('requireRunWriter', () => {
  test('lets an admin write runs on either page', async () => {
    const admin = await asRole('admin');
    for (const listing of ['corpus', 'enrichment'] as const) {
      const profile = await admin.run((ctx) => requireRunWriter(ctx as MutationCtx, listing));
      expect(profile.role).toBe('admin');
    }
  });

  test('refuses a moderator on either page: Machinery is admin-only', async () => {
    const mod = await asRole('moderator');
    for (const listing of ['corpus', 'enrichment'] as const) {
      await expect(mod.run((ctx) => requireRunWriter(ctx as MutationCtx, listing))).rejects.toThrow(
        'Requires admin role',
      );
    }
  });
});
