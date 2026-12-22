import type { PhoneNumberResource } from '@clerk/shared/types';
import { useClerk, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import { useEffect, useRef, useState } from 'react';
import { toast } from '../../kit/toast';
import { clerkCodes, FAILURE_COPY, RESEND_COOLDOWN_S } from '../auth/authFlow';
import { useReverification } from '../auth/reverification';
import { codeWasSent, confirmByState, NotChanged } from './clerkState';
import type { PhoneBusy, PhoneSectionProps, PhoneStep } from './PhoneSection';

/** Our words for a refused number or code, by Clerk's code, never Clerk's text. */
const REFUSALS: Readonly<Record<string, string>> = {
  // Not expected under Strict (D475), where Clerk shows the code step and sends nothing; kept for
  // Bulk. The by-hand walk in B07 §8.1 checks it.
  form_identifier_exists: 'That number is already on another Gli account.',
  form_param_format_invalid: 'That number doesn’t look right. Use a US or Canadian mobile number.',
  form_param_nil: 'That number doesn’t look right. Use a US or Canadian mobile number.',
  form_code_incorrect: FAILURE_COPY.wrong_code,
  verification_expired: FAILURE_COPY.expired_code,
  verification_failed: FAILURE_COPY.too_many_tries,
  // A code asked for while Clerk wasn't sending (its send limit; seen on dev 2026-12-19, after
  // `too_many_requests`): no code went out, so it is the wrong-code line, which is true either way.
  verification_not_sent: FAILURE_COPY.wrong_code,
  too_many_requests: FAILURE_COPY.rate_limited,
};

/** A refusal's words, or `fallback` for a code we don't know. */
export function phoneFailureWords(error: unknown, fallback: string): string {
  const known = clerkCodes(error).find((code) => Object.hasOwn(REFUSALS, code));
  return known ? (REFUSALS[known] as string) : fallback;
}

const verified = (phone: PhoneNumberResource) => phone.verification?.status === 'verified';

/**
 * The Phone number block, bound to Clerk: `createPhoneNumber`, then the code it texts
 * (`prepareVerification`, `attemptVerification`), and `destroy` to remove it. Each call goes
 * through `useReverification`, as adding or removing a way in is one of the actions Clerk guards
 * when reverification is on: a session older than its window confirms it's them first, in our
 * *Confirm it's you* dialog (D490), and stepping back from it says nothing. Every refusal is a toast.
 *
 * A number left unconfirmed (the code never typed) is Clerk's to hold; adding the same number again
 * picks it up rather than tripping over it, and the block shows it as not confirmed yet, with
 * *Confirm* (a new code) and *Remove*. *Cancel* takes off only a number this flow made; one that
 * was already there is removed only by *Remove*, behind its confirm. The block stays busy on the
 * code step until that removal has landed or failed, so nothing can act on the number meanwhile: a
 * *Confirm* pressed on it would open a code step the removal then deletes underneath.
 *
 * Each step is judged by what Clerk then holds (`clerkState.ts`): offline, its calls resolve with
 * nothing done, so a number with no id, a code whose expiry didn't move, a number not verified after
 * its code, or one still there after *Remove* is the step's failure line.
 */
export function usePhoneNumber(): Omit<PhoneSectionProps, 'container'> {
  const { user } = useUser();
  const clerk = useClerk();
  /** The account as Clerk now holds it: a call's answer updates Clerk's user, not always ours. */
  const live = () => clerk.user ?? user;
  const reload = () => live()?.reload();
  const [step, setStep] = useState<PhoneStep>('idle');
  const [busy, setBusy] = useState<PhoneBusy>(null);
  const [cooldown, setCooldown] = useState(0);
  // The number being confirmed: Clerk's resource, kept between the send and the code.
  const pending = useRef<PhoneNumberResource | null>(null);
  // Whether this flow made that number: only then does *Cancel* take it off. A number already on
  // the account unconfirmed, picked up by *Confirm* or by typing it again, stays for *Remove*.
  const created = useRef(false);
  const [pendingNumber, setPendingNumber] = useState<string | null>(null);
  // The id of a number *Cancel* is taking off: nothing else acts on it until that has settled.
  const cancelling = useRef<string | null>(null);

  const counting = cooldown > 0;
  useEffect(() => {
    if (!counting) return;
    const id = window.setInterval(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, [counting]);

  /** Texts a code to `phone`, and throws unless Clerk's answer shows a fresh one. */
  const textCode = async (phone: PhoneNumberResource) => {
    const before = phone.verification?.expireAt;
    await phone.prepareVerification();
    if (!codeWasSent(before, phone.verification)) throw new NotChanged();
  };
  const add = useReverification(async (phoneNumber: string) => {
    const leftover = (user?.phoneNumbers ?? []).find(
      (phone) => phone.phoneNumber === phoneNumber && !verified(phone),
    );
    const phone = leftover ?? (await user?.createPhoneNumber({ phoneNumber }));
    if (!phone) throw new Error('no user');
    if (!phone.id) throw new NotChanged();
    await textCode(phone);
    return { phone, created: leftover === undefined };
  });
  const resend = useReverification(textCode);
  const confirm = useReverification(async (phone: PhoneNumberResource, code: string) => {
    await phone.attemptVerification({ code });
    await confirmByState(
      reload,
      () =>
        verified(phone) ||
        (live()?.phoneNumbers ?? []).some((p) => p.id === phone.id && verified(p)),
    );
  });
  const remove = useReverification(async (phone: PhoneNumberResource) => {
    await phone.destroy();
    await confirmByState(
      reload,
      () => !(live()?.phoneNumbers ?? []).some((p) => p.id === phone.id),
    );
  });

  const confirmed = (user?.phoneNumbers ?? []).find(verified) ?? null;
  // A number added and never confirmed: shown, so it's never left on the account unseen.
  const leftover = confirmed
    ? null
    : ((user?.phoneNumbers ?? []).find((p) => !verified(p)) ?? null);

  /** Runs `call` as `kind`; a refusal is a toast unless it was the person stepping back. */
  const run = async (
    kind: Exclude<PhoneBusy, null>,
    call: () => Promise<void>,
    fallback: string,
  ) => {
    if (busy !== null) return false;
    setBusy(kind);
    try {
      await call();
      return true;
    } catch (error) {
      if (!isReverificationCancelledError(error)) {
        toast({ title: phoneFailureWords(error, fallback), tone: 'bad' });
      }
      return false;
    } finally {
      setBusy(null);
    }
  };

  const forget = () => {
    pending.current = null;
    created.current = false;
    setPendingNumber(null);
    setCooldown(0);
  };

  return {
    number: confirmed?.phoneNumber ?? null,
    unconfirmed: leftover?.phoneNumber ?? null,
    step: confirmed ? 'idle' : step,
    pending: pendingNumber,
    busy,
    cooldown,
    onStart: () => setStep('enter'),
    onConfirm: () => {
      const phone = leftover;
      if (!phone || phone.id === cancelling.current) return;
      void run(
        'sending',
        async () => {
          await resend(phone);
          pending.current = phone;
          created.current = false;
          setPendingNumber(phone.phoneNumber);
          setCooldown(RESEND_COOLDOWN_S);
          setStep('code');
        },
        'We couldn’t text a code to that number. Try again in a moment.',
      );
    },
    onCancel: () => {
      const left = created.current ? pending.current : null;
      if (!left) {
        forget();
        setStep('idle');
        return;
      }
      // A number this flow made comes off, judged by the account, with the block busy until then;
      // if it can't, it stays unconfirmed and harmless, said nowhere, and the block shows it with
      // *Remove*.
      void run(
        'cancelling',
        async () => {
          cancelling.current = left.id;
          try {
            await remove(left);
          } catch {
            // Quiet: the number stays, shown as not confirmed yet.
          } finally {
            cancelling.current = null;
          }
          forget();
          setStep('idle');
        },
        'We couldn’t remove that number. Try again.',
      );
    },
    onSend: (phoneNumber) =>
      void run(
        'sending',
        async () => {
          const { phone, created: made } = await add(phoneNumber);
          pending.current = phone;
          created.current = made;
          setPendingNumber(phone.phoneNumber);
          setCooldown(RESEND_COOLDOWN_S);
          setStep('code');
        },
        'We couldn’t text a code to that number. Try again in a moment.',
      ),
    onResend: () => {
      const phone = pending.current;
      if (!phone || cooldown > 0) return;
      void run(
        'resending',
        async () => {
          await resend(phone);
          setCooldown(RESEND_COOLDOWN_S);
        },
        'We couldn’t send a new code. Try again in a moment.',
      );
    },
    onVerify: (code) => {
      const phone = pending.current;
      if (!phone) return;
      void run(
        'verifying',
        async () => {
          await confirm(phone, code);
          forget();
          setStep('idle');
          toast({ title: 'Number added. You can sign in with a code sent to it.' });
        },
        'We couldn’t confirm that number. Try again.',
      );
    },
    onRemove: async () => {
      const target = confirmed ?? leftover;
      if (!target) return false;
      const done = await run(
        'removing',
        () => remove(target),
        'We couldn’t remove that number. Try again.',
      );
      if (done) toast({ title: 'Number removed.' });
      return done;
    },
  };
}
