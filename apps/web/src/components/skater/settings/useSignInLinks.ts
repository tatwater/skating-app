import type { ExternalAccountResource, UserResource } from '@clerk/shared/types';
import { useClerk, useUser } from '@clerk/tanstack-react-start';
import {
  isClerkAPIResponseError,
  isReverificationCancelledError,
} from '@clerk/tanstack-react-start/errors';
import * as Sentry from '@sentry/tanstackstart-react';
import { useEffect, useRef, useState } from 'react';

import { useAnalytics } from '@/lib/analytics';
import { useAnalyticsClient } from '@/lib/analyticsClient';
import { isConfigured } from '@/lib/env';
import { toast } from '../../kit/toast';
import { useOnPageRestore } from '../auth/pageRestore';
import { useReverification } from '../auth/reverification';
import { SOCIAL_PROVIDERS, type SocialProviderId, strategyOf } from '../auth/socialProviders';
import { isLeaving } from '../auth/socialStart';
import { confirmByState, settle as settleReload, UNCHECKED_WORDS } from './clerkState';
import type { SignInWithBusy, SignInWithSectionProps } from './SignInWithSection';
import {
  callOutcome,
  connectingFrom,
  connectReturnUrl,
  disconnectedWords,
  isClearableLeftover,
  keptForEmailWords,
  linkWords,
  noEmailKeptWords,
  ownTripLinkId,
  returnOutcome,
  signInLinks,
  takeTrip,
  withoutConnecting,
  writeTrip,
} from './signInLinks';

const nameOf = (provider: SocialProviderId) =>
  SOCIAL_PROVIDERS.find((p) => p.id === provider)?.name ?? provider;

/** Clerk's refusal that wants a fresh session first: `useReverification` answers it, as it reads it. */
const wantsFreshSession = (error: unknown) =>
  isClerkAPIResponseError(error) &&
  error.errors.some(({ code }) => code === 'session_reverification_required');

/**
 * An earlier trip's leftover link that wouldn't come off. Nobody is told (the new trip goes all the
 * same, and an unverified link can't sign anyone in), so Sentry hears it. The message and its tags
 * (the provider and why) carry nothing about the account or its addresses, and the app sets no
 * Sentry user. The event's breadcrumbs carry Clerk's opaque ids in its request paths
 * (`…/external_accounts/<id>`, `…/sessions/<id>/…`), as every Sentry event from the app does today.
 */
function reportLeftoverStayed(provider: SocialProviderId, why: 'failed' | 'unchanged'): void {
  if (!isConfigured.sentry) return;
  Sentry.captureMessage('An earlier connect trip’s link stayed on the account', {
    level: 'warning',
    tags: { flow: 'sign-in-connect-leftover', provider, why },
  });
}

/**
 * The *Sign in with* block, bound to Clerk (B07-9, D477).
 *
 * **Connecting is a trip, like the cards'.** The press reloads the account, then removes any link an
 * earlier trip to that provider left unfinished (`isClearableLeftover`: failed or expired, or this
 * tab's own abandoned trip, never another tab's trip still under way; best effort: one that won't
 * go doesn't stop the trip), then
 * `user.createExternalAccount` makes this trip's link and hands back the provider's address on its
 * verification. The page notes the trip in this tab (`writeTrip`: the provider, the link's id, the
 * time) and goes; the provider sends the person back to `/settings/account?connecting=<provider>`.
 * Leaving is read off that verification as the cards read theirs (`isLeaving`), and the button
 * spins until the page goes.
 *
 * **The way back reads this trip's link alone.** Once Clerk has loaded the user, the page takes the
 * trip (cleared as it's read), reads that link's state, says how it went in a toast and takes the
 * marker off the address. A marker with no trip behind it, another provider's, or one older than
 * fifteen minutes (`TRIP_TTL_MS`) says nothing and counts nothing. Back from the provider brings the page out
 * of the cache, where the button draws ready again, and says nothing.
 *
 * **Told by state, not by which call threw.** clerk-js answers an offline request with nothing
 * rather than an error, so a removal is judged by whether the link is still on the account after
 * it and a reload (`confirmByState`), and a create by whether it gave a link with somewhere to go.
 * A removal whose call failed on the network with the link still there can't be told either way:
 * it says *We couldn’t check that went through*, never that it failed. A leftover that won't come
 * off is reported to Sentry, not shown.
 *
 * **The last way in stays.** The email is every account's way in, so *Disconnect* is offered only
 * beside one, and never for the link that email belongs to (`signInLinks`). The press judges again
 * from the account as Clerk holds it then; a refusal there closes the confirm and says why.
 *
 * **Both calls go through Clerk's reverification**, as Clerk's own connected-accounts screen does:
 * a session past its window confirms it's them first, and closing that dialog says nothing.
 */
export function useSignInLinks({
  onNavigate,
  leave = (href) => window.location.assign(href),
}: {
  onNavigate: (href: string, options?: { replace?: boolean }) => void;
  /** Where the page goes to reach the provider; a test's stand-in for the browser's own move. */
  leave?: (href: string) => void;
}): SignInWithSectionProps {
  const { user, isLoaded } = useUser();
  const clerk = useClerk();
  const analytics = useAnalytics();
  const analyticsLive = useAnalyticsClient() !== null;
  const [busy, setBusy] = useState<SignInWithBusy>(null);
  const answered = useRef(false);
  // A connect said on the way back, counted once the analytics client is live: on the fresh page
  // after the trip it usually isn't yet, and `capture` drops an event while it's missing.
  const [toCount, setToCount] = useState<SocialProviderId | null>(null);
  // `busy` is read from the render that drew the button; two presses in one frame see the same.
  const working = useRef(false);
  const settle = () => {
    working.current = false;
    setBusy(null);
  };

  useOnPageRestore(settle);

  /** The account as Clerk now holds it: a removal's answer updates Clerk's user, not ours. */
  const current = () => clerk.user ?? user;
  const reload = () => current()?.reload();

  const create = useReverification(async (u: UserResource, provider: SocialProviderId) => {
    // The account as Clerk holds it now, not as this tab last saw it: another tab may have just
    // finished a link this copy still holds unfinished.
    await settleReload(reload);
    // Never another tab's trip still under way: only this tab's own, or one Clerk has given up on.
    const own = ownTripLinkId(provider);
    const now = Date.now();
    const stale = (current() ?? u).externalAccounts.filter(
      (a) => a.provider === provider && isClearableLeftover(a, own, now),
    );
    let failed = false;
    for (const leftover of stale) {
      // A leftover from an earlier trip. If it won't go, the new link still can. Clerk's call for a
      // fresh session is `useReverification`'s to answer, before anything is reported.
      await leftover.destroy().catch((error: unknown) => {
        if (wantsFreshSession(error)) throw error;
        failed = true;
      });
    }
    if (stale.length > 0) {
      const ids = new Set(stale.map((a) => a.id));
      await confirmByState(reload, () =>
        (current()?.externalAccounts ?? []).every((a) => !ids.has(a.id)),
      ).catch(() => reportLeftoverStayed(provider, failed ? 'failed' : 'unchanged'));
    }
    return u.createExternalAccount({
      strategy: strategyOf(provider),
      redirectUrl: connectReturnUrl(provider, window.location.origin),
    });
  });
  const destroy = useReverification((account: ExternalAccountResource) => account.destroy());

  // The way back: said once, for this tab's trip alone, and taken off the address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as Clerk's user arrives
  useEffect(() => {
    if (!isLoaded || !user || answered.current) return;
    const provider = connectingFrom(window.location.search);
    if (provider === null) return;
    answered.current = true;
    onNavigate(`/settings/account${withoutConnecting(window.location.search)}`, { replace: true });
    const trip = takeTrip(provider);
    if (trip === null) return;
    const outcome = returnOutcome(user.externalAccounts, trip.linkId);
    if (outcome === 'connected') {
      toast({ title: linkWords('connected', nameOf(provider)) });
      setToCount(provider);
    } else {
      toast({ title: linkWords(outcome, nameOf(provider)), tone: 'bad' });
    }
  }, [isLoaded, user]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: counted once, when both are ready
  useEffect(() => {
    if (toCount === null || !analyticsLive) return;
    analytics.capture('sign_in_connected', { provider: toCount });
    setToCount(null);
  }, [toCount, analyticsLive]);

  const links = signInLinks(user?.externalAccounts, user?.primaryEmailAddress ?? null);

  return {
    links,
    busy,
    onConnect: (provider) => {
      const holder = current();
      if (working.current || !holder) return;
      working.current = true;
      setBusy({ kind: 'connecting', provider });
      create(holder, provider).then(
        (link) => {
          const verification = link?.verification ?? null;
          if (link?.id && verification && isLeaving(verification)) {
            writeTrip({ provider, linkId: link.id, at: Date.now() });
            // The page is on its way: the button keeps spinning until it goes.
            leave(String(verification.externalVerificationRedirectURL));
            return;
          }
          settle();
          toast({ title: linkWords('not_started', nameOf(provider)), tone: 'bad' });
        },
        (error: unknown) => {
          settle();
          if (isReverificationCancelledError(error)) return;
          toast({
            title: linkWords(callOutcome(error, 'not_started'), nameOf(provider)),
            tone: 'bad',
          });
        },
      );
    },
    onDisconnect: async (provider) => {
      // Judged from the account as Clerk holds it at the press, not as the row was drawn.
      const live = current();
      const link = signInLinks(live?.externalAccounts, live?.primaryEmailAddress ?? null).find(
        (l) => l.provider === provider,
      );
      const account = live?.externalAccounts.find((a) => a.id === link?.accountId);
      if (working.current || !live) return false;
      // Refused at the press: the confirm closes and a toast says why, as every refusal does. The
      // link already gone (another tab took it off) is said as it stands, and counted nowhere.
      if (!link?.connected || !account) {
        toast({ title: disconnectedWords(nameOf(provider)) });
        return true;
      }
      if (!link.canDisconnect) {
        toast({
          title: link.keptForEmail ? keptForEmailWords(link.name) : noEmailKeptWords(link.name),
          tone: 'bad',
        });
        return true;
      }
      working.current = true;
      setBusy({ kind: 'disconnecting', provider });
      let thrown: unknown = null;
      try {
        await destroy(account);
      } catch (error) {
        if (isReverificationCancelledError(error)) {
          settle();
          return false;
        }
        thrown = error;
      }
      // Judged by the account after a best-effort reload: `confirmByState` throws only `NotChanged`.
      const gone = await confirmByState(
        reload,
        () => !(current()?.externalAccounts ?? []).some((a) => a.id === account.id),
      ).then(
        () => true,
        () => false,
      );
      settle();
      if (gone) {
        toast({ title: disconnectedWords(nameOf(provider)) });
        analytics.capture('sign_in_disconnected', { provider });
        return true;
      }
      // The link is still there. A call that failed on the network may have landed all the same,
      // and nothing here can tell: that's the unchecked line, not a failure.
      const outcome =
        thrown === null ? 'disconnect_failed' : callOutcome(thrown, 'disconnect_failed');
      toast({
        title: outcome === 'unreachable' ? UNCHECKED_WORDS : linkWords(outcome, nameOf(provider)),
        tone: 'bad',
      });
      return false;
    },
  };
}
