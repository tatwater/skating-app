import { api } from '@skating/convex/api';
import {
  ANALYTICS_CONSENT_COPY,
  ANALYTICS_CONSENT_VERSION,
  type AnalyticsAnswer,
} from '@skating/core';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useRef, useState } from 'react';

import { allowAnalytics, withdrawAnalytics } from '@/lib/analyticsClient';

import { toast } from '../../kit/toast';
import type { AnswerBusy } from './AnalyticsAsk';

/** Plain-string refusals that are no sentence for a skater: the session lapsed mid-call. */
const UNSHOWN = new Set(['Not authenticated']);

/**
 * What a refused answer says, as a toast (D268): the server's own words when it gave a sentence
 * (older wording, an account that can't act, one waiting out its deletion), else "wasn't saved".
 */
export function analyticsRefusalMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === 'string') {
    const data = error.data.trim();
    if (data !== '' && !UNSHOWN.has(data)) return data;
  }
  return ANALYTICS_CONSENT_COPY.notSaved;
}

/**
 * Save the skater's answer (`analyticsConsent.set`), to the wording this build shows. One at a time;
 * a refusal is a toast. Resolves `true` when the answer saved.
 *
 * Nothing is counted for the answer itself: before a yes the SDK isn't loaded, and after a no it is
 * stopped. A yes starts it once the profile updates (`AnalyticsBridge`). **A no stops first**:
 * PostHog is stopped and cleared in this browser before the answer is sent, and stays stopped on
 * this page if the save fails (the toast says so; the switch reads what is stored).
 */
export function useAnalyticsAnswer(): {
  busy: AnswerBusy;
  answer: (answer: AnalyticsAnswer) => Promise<boolean>;
} {
  const set = useMutation(api.analyticsConsent.set);
  const [busy, setBusy] = useState<AnswerBusy>(null);
  const out = useRef(false);

  const answer = async (value: AnalyticsAnswer): Promise<boolean> => {
    if (out.current) return false;
    out.current = true;
    setBusy(value);
    if (value === 'no') withdrawAnalytics();
    else allowAnalytics();
    try {
      await set({ answer: value, version: ANALYTICS_CONSENT_VERSION });
      return true;
    } catch (error) {
      toast({ title: analyticsRefusalMessage(error), tone: 'bad' });
      return false;
    } finally {
      out.current = false;
      setBusy(null);
    }
  };

  return { busy, answer };
}
