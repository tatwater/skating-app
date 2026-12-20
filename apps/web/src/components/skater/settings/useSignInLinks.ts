import type { ExternalAccountResource } from '@clerk/shared/types';
import { useReverification, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import { useEffect, useRef, useState } from 'react';

import { useAnalytics } from '@/lib/analytics';
import { toast } from '../../kit/toast';
import { useOnPageRestore } from '../auth/pageRestore';
import { SOCIAL_PROVIDERS, type SocialProviderId, strategyOf } from '../auth/socialProviders';
import { isLeaving } from '../auth/socialStart';
import type { SignInWithBusy, SignInWithSectionProps } from './SignInWithSection';
import {
  callOutcome,
  connectingFrom,
  connectReturnUrl,
  disconnectedWords,
  linkWords,
  returnOutcome,
  signInLinks,
} from './signInLinks';

const nameOf = (provider: SocialProviderId) =>
  SOCIAL_PROVIDERS.find((p) => p.id === provider)?.name ?? provider;

/**
 * The *Sign in with* block, bound to Clerk (B07-9, D477).
 *
 * **Connecting is a trip, like the cards'.** `user.createExternalAccount` makes an unverified link
 * and hands back the provider's address on its verification; the page goes there, and the provider
 * sends the person back to `/settings/account?connecting=<provider>`. Leaving is read off that
 * verification as the cards read theirs (`isLeaving`), and the button spins until the page goes.
 * Clerk keeps the link's state on the account, so the way back needs no page of its own and
 * survives a reload: once Clerk has loaded the user, the page reads the newest link for that
 * provider, says how it went in a toast, and takes the marker off the address. Back from the
 * provider brings the page out of the cache, where the button draws ready again, and says nothing.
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
  const analytics = useAnalytics();
  const [busy, setBusy] = useState<SignInWithBusy>(null);
  const answered = useRef(false);
  // `busy` is read from the render that drew the button; two presses in one frame see the same.
  const working = useRef(false);
  const settle = () => {
    working.current = false;
    setBusy(null);
  };

  useOnPageRestore(settle);

  const create = useReverification((strategy: ReturnType<typeof strategyOf>, redirectUrl: string) =>
    // biome-ignore lint/style/noNonNullAssertion: only called with a user (`onConnect`)
    user!.createExternalAccount({ strategy, redirectUrl }),
  );
  const destroy = useReverification(async (account: ExternalAccountResource) => {
    await account.destroy();
    await user?.reload();
  });

  // The way back: said once, from what Clerk now holds, and taken off the address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as Clerk's user arrives
  useEffect(() => {
    if (!isLoaded || !user || answered.current) return;
    const provider = connectingFrom(window.location.search);
    if (provider === null) return;
    answered.current = true;
    onNavigate('/settings/account', { replace: true });
    const outcome = returnOutcome(user.externalAccounts, provider);
    if (outcome === 'connected') {
      toast({ title: linkWords('connected', nameOf(provider)) });
      analytics.capture('sign_in_connected', { provider });
    } else {
      toast({ title: linkWords(outcome, nameOf(provider)), tone: 'bad' });
    }
  }, [isLoaded, user]);

  const links = signInLinks(
    user?.externalAccounts,
    user?.primaryEmailAddress?.emailAddress ?? null,
  );

  return {
    links,
    busy,
    onConnect: (provider) => {
      if (working.current || !user) return;
      working.current = true;
      setBusy({ kind: 'connecting', provider });
      create(strategyOf(provider), connectReturnUrl(provider, window.location.origin)).then(
        (account) => {
          const verification = account?.verification ?? null;
          if (verification && isLeaving(verification)) {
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
      const link = links.find((l) => l.provider === provider);
      const account = user?.externalAccounts.find((a) => a.id === link?.accountId);
      if (working.current || !link?.canDisconnect || !account) return false;
      working.current = true;
      setBusy({ kind: 'disconnecting', provider });
      try {
        await destroy(account);
        toast({ title: disconnectedWords(nameOf(provider)) });
        analytics.capture('sign_in_disconnected', { provider });
        return true;
      } catch (error) {
        if (!isReverificationCancelledError(error)) {
          toast({
            title: linkWords(callOutcome(error, 'disconnect_failed'), nameOf(provider)),
            tone: 'bad',
          });
        }
        return false;
      } finally {
        settle();
      }
    },
  };
}
