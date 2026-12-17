/**
 * **A signed-in skater with a profile, for the tests** (B07-2; test-only — its name has two dots, so
 * Convex never deploys it). A call that may reach an outside service counts against the caller's
 * limits (`lib/limits`), which are kept per profile: an identity with no profile behind it is
 * refused there, as in the app, so a test that calls one as a bare identity seeds its person here.
 */

import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { refreshPersonRow } from './lib/peopleRows';

/** What a test harness offers: `t.run`. */
type Runs = { run: <T>(fn: (ctx: MutationCtx) => Promise<T>) => Promise<T> };

/** The profile signed in as `subject`, inserted (an active adult member) when there is none. */
export async function profileFor(
  t: Runs,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
): Promise<Id<'profiles'>> {
  return t.run(async (ctx) => {
    const held = await ctx.db
      .query('profiles')
      .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', subject))
      .unique();
    if (held !== null) return held._id;
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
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
      status: 'active',
      createdAt: Date.UTC(2025, 0, 1),
    });
    // As every profile insert does, so People's row is there for a test that reads it.
    await refreshPersonRow(ctx, id);
    return id;
  });
}
