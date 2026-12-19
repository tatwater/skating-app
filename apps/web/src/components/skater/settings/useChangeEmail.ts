import { useReverification, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import {
  beginEmailChange,
  completeEmailChange,
  type EmailAddressLike,
  isCurrentEmail,
  isVerifiedEmail,
  type OldEmailOutcome,
  removeOldEmail,
  type UserLike,
} from '@skating/core';
import { useState } from 'react';
import { toast } from '../../kit/toast';
import { clerkCodes, FAILURE_COPY } from '../auth/authFlow';
import { SOCIAL_PROVIDERS } from '../auth/socialProviders';
import type { ChangeEmailStep, ChangeEmailViewProps } from './ChangeEmail';

/**
 * A refusal in our words, by Clerk's code, never Clerk's text (which can quote the address). An
 * address the person can fix (not an address, already on another account, the one they have) is
 * the field's own line; every other refusal is a toast, like the rest of Settings.
 */
export type EmailChangeRefusal = { place: 'field' | 'toast'; words: string };

const FIELD_REFUSALS: Readonly<Record<string, string>> = {
  form_param_format_invalid: FAILURE_COPY.invalid_email,
  form_param_nil: FAILURE_COPY.invalid_email,
  // Not expected under Strict (D475), where Clerk shows the code step and sends nothing; kept for
  // Bulk. The by-hand walk in B07 §8.1 checks it.
  form_identifier_exists: 'That address is already on another Gli account.',
};

const TOAST_REFUSALS: Readonly<Record<string, string>> = {
  form_code_incorrect: FAILURE_COPY.wrong_code,
  verification_expired: FAILURE_COPY.expired_code,
  verification_failed: FAILURE_COPY.too_many_tries,
  too_many_requests: FAILURE_COPY.rate_limited,
};

/** Where a refusal is said and its words; `fallback` for a code we don't know. */
export function emailChangeRefusal(error: unknown, fallback: string): EmailChangeRefusal {
  const codes = clerkCodes(error);
  const field = codes.find((code) => Object.hasOwn(FIELD_REFUSALS, code));
  if (field) return { place: 'field', words: FIELD_REFUSALS[field] as string };
  const known = codes.find((code) => Object.hasOwn(TOAST_REFUSALS, code));
  return { place: 'toast', words: known ? (TOAST_REFUSALS[known] as string) : fallback };
}

/** The line for an address that is already the account's. Checked here, before Clerk is asked. */
export const ALREADY_YOURS = 'That’s already your email address.';

/**
 * The social sign-ins on the cards that this account has linked, by name. Clerk's external account
 * names its provider without the strategy's `oauth_` prefix. Only a verified link counts: a trip to
 * Google or Apple that was started and never finished leaves an unverified one behind, and it can't
 * be used to sign in.
 */
export function linkedSocialSignIns(
  accounts:
    | readonly { provider: string; verification?: { status?: string | null } | null }[]
    | undefined,
): string[] {
  const linked = new Set(
    (accounts ?? [])
      .filter((account) => account.verification?.status === 'verified')
      .map((account) => account.provider),
  );
  return SOCIAL_PROVIDERS.filter((provider) => linked.has(provider.id)).map((p) => p.name);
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

  /**
   * Runs one step. `onField` is the address step's: only there is the address field on screen, so
   * only there can a refusal about the address be the field's line; on any other step it is a toast.
   */
  const guard = async (work: () => Promise<void>, fallback: string, onField = false) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      // Closing Clerk's "confirm it's you" dialog isn't a failure.
      if (isReverificationCancelledError(e)) return;
      const refusal = emailChangeRefusal(e, fallback);
      if (refusal.place === 'field' && onField) setError(refusal.words);
      else toast({ title: refusal.words, tone: 'bad' });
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
        void guard(
          async () => {
            if (!user) return;
            if (isCurrentEmail(user, email)) {
              setError(ALREADY_YOURS);
              return;
            }
            const address = await begin(user, email);
            setPending(address);
            // An address Clerk already holds verified has no code to enter.
            if (isVerifiedEmail(address)) await finish(user, address, '');
            else setStep('code');
          },
          'We couldn’t send a code to that address.',
          true,
        ),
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
