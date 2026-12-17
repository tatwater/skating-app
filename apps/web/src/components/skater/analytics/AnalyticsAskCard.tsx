import { api } from '@skating/convex/api';
import { analyticsAnswerDue, isLockedOut } from '@skating/core';
import { useQuery } from 'convex/react';
import { useState } from 'react';

import { analyticsConfigured } from '@/lib/analyticsClient';
import { removeKey, sessionStore } from '@/stores/storage';

import { AnalyticsCard } from './AnalyticsAsk';
import { useAnalyticsAnswer } from './useAnalyticsAnswer';

/**
 * Where *Not now* is kept: this tab's session storage, holding the profile it was said for, so the
 * question stays away for the rest of the visit (a reload included) and comes back on the next one.
 * Another account signing in on the tab is asked as usual.
 */
export const ANALYTICS_LATER_KEY = 'gli-analytics-later';

function laterFor(): string | null {
  try {
    return sessionStore()?.getItem(ANALYTICS_LATER_KEY) ?? null;
  } catch {
    return null;
  }
}

function sayLater(profileId: string): void {
  try {
    sessionStore()?.setItem(ANALYTICS_LATER_KEY, profileId);
  } catch {
    // Storage blocked: the card still goes for this page, as the state below says.
  }
}

/** Forget a *Not now* — for tests and stories. */
export function forgetAnalyticsLater(): void {
  removeKey(sessionStore(), ANALYTICS_LATER_KEY);
}

/**
 * The in-app ask, for an account past the welcome that was never asked (every account from before
 * B07, and any whose wording changed since): docked at the page's foot, above the phone's tab bar,
 * until either answer saves or the skater says *Not now*. Not while the account waits out its
 * deletion or is banned — a yes would be refused either way (a banned account's no is still in
 * Settings). A suspended account is asked like any other: an answer here is not a contribution.
 * Never in a build with no PostHog token (`analyticsConfigured`): there is nothing to say yes to.
 */
export function AnalyticsAskCard() {
  const profile = useQuery(api.profiles.current, {});
  const { busy, answer } = useAnalyticsAnswer();
  const [later, setLater] = useState<string | null>(laterFor);
  if (
    !analyticsConfigured() ||
    !profile ||
    profile.deletionRequestedAt !== undefined ||
    isLockedOut(profile) ||
    !analyticsAnswerDue(profile) ||
    later === profile._id
  ) {
    return null;
  }
  return (
    <AnalyticsCard
      busy={busy}
      onAnswer={(value) => void answer(value)}
      onLater={() => {
        sayLater(profile._id);
        setLater(profile._id);
      }}
    />
  );
}
