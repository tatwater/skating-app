/**
 * **A skater's answer on usage analytics** (B07-4, D468): stored on the profile, so it follows them
 * to every browser they sign in on, with when they gave it and which wording they answered. The
 * website starts PostHog only on a yes to the current wording (core's `analyticsAllowed`); nothing on
 * the server reads the answer, so a no turns off no feature.
 *
 * **A no is always taken.** Withdrawing must work for anyone who still has an account, even one that
 * is suspended, banned or waiting out its deletion, and from a page bundling older words — the gate
 * that keeps them from contributing has no business keeping them in an analytics set. **A suspended
 * account answers either way**: a suspension stops contributing, and an answer on analytics is not a
 * contribution, so this deliberately doesn't go through `requireProfile`. A yes needs the current
 * words, an account that isn't banned, and no deletion under way. An account being finalized or gone
 * takes neither: there is nobody to ask.
 */

import {
  ACCOUNT_NOT_ACTIVE_MESSAGE,
  ANALYTICS_ANSWERS,
  ANALYTICS_CONSENT_VERSION,
  isAnalyticsConsentVersion,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { mutation } from './_generated/server';
import { getCurrentProfile, isLockedOut } from './lib/auth';
import { literals } from './lib/validators';

/** What a client bundling older words is told: its answer would be to a question no longer asked. */
export const ANALYTICS_WORDS_OUTDATED =
  'Gli has changed since this page loaded. Reload the page and answer again.';

/** What a yes is told while the account waits out its deletion. */
export const ANALYTICS_WHILE_LEAVING =
  'Your account is scheduled for deletion, so usage analytics stay off. Cancel the deletion to turn them on.';

export const set = mutation({
  args: { answer: literals(ANALYTICS_ANSWERS), version: v.string() },
  handler: async (ctx, { answer, version }) => {
    // Bounded before anything is read: the version is stored, so it's a date the website could have
    // bundled, never an arbitrary string.
    if (!isAnalyticsConsentVersion(version)) throw new ConvexError(ANALYTICS_WORDS_OUTDATED);
    const profile = await getCurrentProfile(ctx);
    if (profile === null) throw new ConvexError('Not authenticated');
    if (profile.status === 'deleting' || profile.status === 'deleted') {
      throw new ConvexError(ACCOUNT_NOT_ACTIVE_MESSAGE);
    }
    // A no to older words is still a no; it keeps the version it answered, so the newer words are
    // asked once more (`analyticsAnswerDue`) — never as a yes.
    if (answer === 'yes' && version !== ANALYTICS_CONSENT_VERSION) {
      throw new ConvexError(ANALYTICS_WORDS_OUTDATED);
    }
    // Banned: `requireProfile`'s refusal, for the yes alone.
    if (answer === 'yes' && isLockedOut(profile)) throw new ConvexError(ACCOUNT_NOT_ACTIVE_MESSAGE);
    // A pending deletion wiped the answer with the rest of the profile (`requestDeletion`), and a yes
    // can't come back while the account is on its way out: it would count someone who is leaving.
    if (answer === 'yes' && profile.deletionRequestedAt !== undefined) {
      throw new ConvexError(ANALYTICS_WHILE_LEAVING);
    }
    const now = Date.now();
    await ctx.db.patch(profile._id, { analyticsConsent: { answer, at: now, version } });
    return { answer, at: now };
  },
});
