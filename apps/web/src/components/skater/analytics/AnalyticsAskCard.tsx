import { api } from '@skating/convex/api';
import { analyticsAnswerDue, isLockedOut } from '@skating/core';
import { useQuery } from 'convex/react';

import { cn } from '@/lib/utils';

import { AnalyticsCard } from './AnalyticsAsk';
import { useAnalyticsAnswer } from './useAnalyticsAnswer';

/**
 * The in-app ask, for an account past the welcome that was never asked (every account from before
 * B07, and any whose wording changed since): over the page's bottom corner, above the phone's tab
 * bar, until either answer saves. Not while the account waits out its deletion or is banned —
 * a yes would be refused either way (a banned account's no is still in Settings). A suspended
 * account is asked like any other: an answer here is not a contribution.
 */
export function AnalyticsAskCard() {
  const profile = useQuery(api.profiles.current, {});
  const { busy, answer } = useAnalyticsAnswer();
  if (
    !profile ||
    profile.deletionRequestedAt !== undefined ||
    isLockedOut(profile) ||
    !analyticsAnswerDue(profile)
  ) {
    return null;
  }
  return (
    <AnalyticsCard
      busy={busy}
      onAnswer={(value) => void answer(value)}
      className={cn(
        'absolute right-(--space-4) bottom-(--space-4) z-(--z-raised)',
        'max-md:left-1/2 max-md:right-auto max-md:-translate-x-1/2',
      )}
    />
  );
}
