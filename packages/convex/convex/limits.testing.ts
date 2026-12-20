/**
 * **A signed-in skater with a profile, for the tests** (B07-2; test-only — its name has two dots, so
 * Convex never deploys it). A call that may reach an outside service counts against the caller's
 * limits (`lib/limits`), which are kept per profile: an identity with no profile behind it is
 * refused there, as in the app, so a test that calls one as a bare identity seeds its person here.
 */

import { storedName } from '@skating/core';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { refreshPersonRow } from './lib/peopleRows';
import { profileNameFields } from './lib/profileName';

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
    // Named as every living profile is (D476): the subject as the given name, a family name beside it.
    const name = storedName({ givenName: subject, familyName: 'Tester' });
    if (!name.ok) throw new Error(`${subject}: not a given name (${name.reason})`);
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      ...profileNameFields(name.name),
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

/** What a signed-in test identity offers: `mutation` (typed at the call below). */
type Calls = { mutation: unknown };

/**
 * `photos.create` as its uploader would reach it (B07-2): an ordinary photo spends two of the
 * person's ordinary upload grants, which only minting its two upload addresses leaves — so a test
 * that stores its files directly mints the two addresses here first.
 */
export async function createPhotoAs(
  as: Calls,
  args: FunctionArgs<typeof api.photos.create>,
): Promise<Id<'photos'>> {
  const call = as.mutation as unknown as <F extends FunctionReference<'mutation'>>(
    ref: F,
    args: FunctionArgs<F>,
  ) => Promise<FunctionReturnType<F>>;
  await call(api.photos.generateUploadUrl, {});
  await call(api.photos.generateUploadUrl, {});
  return call(api.photos.create, args);
}
