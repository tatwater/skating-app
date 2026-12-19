import { useReverification, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import {
  beginEmailChange,
  completeEmailChange,
  type EmailAddressLike,
  isVerifiedEmail,
  type OldEmailOutcome,
  removeOldEmail,
  type UserLike,
} from '@skating/core';
import { useState } from 'react';
import { SOCIAL_PROVIDERS } from '../auth/socialProviders';
import type { ChangeEmailStep, ChangeEmailViewProps } from './ChangeEmail';

/** Clerk's message, or ours when it has none worth showing. Never echoes the address. */
function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The flow's state and Clerk's calls. `user` is Clerk's `UserResource`, which satisfies core's
 * structural `UserLike` unchanged.
 *
 * **Clerk guards these steps when reverification is on** (production's setting): adding an address,
 * making it primary and removing the old one each need a session confirmed in the last ten minutes,
 * and Clerk refuses them otherwise. Each step that starts one goes through `useReverification`, which
 * opens Clerk's "confirm it's you" dialog and runs the step again once it's done; closing that
 * dialog stops quietly. The first step asks, so the rest normally fall inside the same window. The
 * one that can't ask is removing the old address: core's `removeOldEmail` reports any refusal as
 * `remove_failed` rather than throwing, so a removal past the window says so and offers its retry.
 */
/**
 * The social sign-ins on the cards that this account has linked, by name. Clerk's external account
 * names its provider without the strategy's `oauth_` prefix.
 */
export function linkedSocialSignIns(
  accounts: readonly { provider: string }[] | undefined,
): string[] {
  const linked = new Set((accounts ?? []).map((account) => account.provider));
  return SOCIAL_PROVIDERS.filter((provider) => linked.has(provider.id)).map((p) => p.name);
}

export function useChangeEmail(): {
  currentEmail: string | null;
  /** The social sign-ins linked to the account, by name, in the cards' order. */
  socialSignIns: string[];
  step: ChangeEmailStep;
  view: Omit<ChangeEmailViewProps, 'step'>;
  start: () => void;
} {
  const { user } = useUser();
  const [step, setStep] = useState<ChangeEmailStep>('idle');
  const [pending, setPending] = useState<EmailAddressLike | null>(null);
  const [previous, setPrevious] = useState<EmailAddressLike | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [old, setOld] = useState<OldEmailOutcome | null>(null);
  const begin = useReverification(beginEmailChange);
  const complete = useReverification(completeEmailChange);

  const reset = () => {
    setStep('idle');
    setPending(null);
    setPrevious(null);
    setError(null);
    setOld(null);
  };

  const finish = async (u: UserLike, address: EmailAddressLike, code: string) => {
    const wasPrimary = u.primaryEmailAddress;
    const result = await complete(u, address, code);
    setPrevious(wasPrimary);
    setOld(result.old);
    setStep('done');
  };

  const guard = async (work: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      // Closing Clerk's "confirm it's you" dialog isn't a failure.
      if (!isReverificationCancelledError(e)) setError(message(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  return {
    currentEmail: user?.primaryEmailAddress?.emailAddress ?? null,
    socialSignIns: linkedSocialSignIns(user?.externalAccounts),
    step,
    start: () => setStep('enter'),
    view: {
      pendingEmail: pending?.emailAddress ?? null,
      busy,
      error,
      old,
      onCancel: reset,
      onSendCode: (email) =>
        void guard(async () => {
          if (!user) return;
          const address = await begin(user, email);
          setPending(address);
          // An address Clerk already holds verified has no code to enter.
          if (isVerifiedEmail(address)) await finish(user, address, '');
          else setStep('code');
        }, 'We couldn’t send a code to that address.'),
      onResend: () =>
        void guard(async () => {
          await pending?.prepareVerification({ strategy: 'email_code' });
        }, 'We couldn’t send a new code.'),
      onVerify: (code) =>
        void guard(async () => {
          if (!user || !pending) return;
          await finish(user, pending, code);
        }, 'That code didn’t work.'),
      onRetryRemove: () =>
        void guard(async () => {
          if (previous) setOld(await removeOldEmail(previous));
        }, 'We couldn’t remove the old address.'),
    },
  };
}
