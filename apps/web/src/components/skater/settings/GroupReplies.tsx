import type { EmailAddressResource } from '@clerk/shared/types';
import { useClerk, useUser } from '@clerk/tanstack-react-start';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import * as Sentry from '@sentry/tanstackstart-react';
import { api } from '@skating/convex/api';
import {
  GROUP_REPLY_WORDS,
  isGroupReplyRefusal,
  isVerifiedEmail,
  normalizeEmail,
  settingsCodeOnItsWay,
} from '@skating/core';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useEffect, useRef, useState } from 'react';
import { toast } from '@/components/kit/toast';
import { isConfigured } from '@/lib/env';
import { toastLimitRefusal } from '../../../lib/limitToast';
import { Button } from '../../kit/button';
import { Field, FieldDescription, FieldLabel, Input } from '../../kit/input';
import { Section } from '../../kit/section-slug';
import { AuthField, NEED_INPUT } from '../auth/AuthField';
import { CODE_LENGTH, CodeInput } from '../auth/CodeInput';
import { useReverification } from '../auth/reverification';
import { INK_PRIMARY } from '../styles';
import {
  codeOf,
  codeWasSent,
  confirmByState,
  NotChanged,
  UNCHECKED_WORDS,
  Unchecked,
} from './clerkState';
import { Actions, EmailText } from './SettingsParts';
import { emailChangeRefusal } from './useChangeEmail';

export const GROUP_REPLIES_HEADING = 'Sharing to skating groups';
const EXPLAINER =
  'When you share a post to a skating group, members who reply by email reach you here. It starts as the address you sign in with. Change it to any address you can confirm with a code; you’ll be able to sign in with that one too.';
const AFTER_NOTE =
  'Once it’s confirmed, replies to your next group posts go there, and you can sign in with it too. Posts you’ve already shared keep the address they went out with.';

export type GroupRepliesStep = 'idle' | 'enter' | 'code';

export interface GroupRepliesViewProps {
  /** Where replies go now; `null` when no address is known here (the sign-in one is used). */
  address: string | null;
  /** Whether it's an address they chose (not the sign-in one). */
  chosen: boolean;
  step: GroupRepliesStep;
  /** Where the code went (`code`). */
  pendingEmail: string | null;
  busy: boolean;
  /** Clerk's words for a code or address it refused; the server's refusals are toasts. */
  error: string | null;
  onStart: () => void;
  onSendCode: (email: string) => void;
  onResend: () => void;
  onVerify: (code: string) => void;
  onUseSignIn: () => void;
  onCancel: () => void;
}

/**
 * **Replies to your group posts** (9.5, 9.6): the address members' replies reach, and the change —
 * a new address, then the six-digit code it's sent. The address and the code live in component
 * state only, inside `ph-no-capture`.
 */
export function GroupRepliesView(props: GroupRepliesViewProps) {
  const [email, setEmail] = useState(props.pendingEmail ?? '');
  const [code, setCode] = useState('');
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.step === 'enter') emailRef.current?.focus();
    if (props.step === 'code') {
      codeRef.current?.querySelector<HTMLInputElement>('input[tabindex="0"]')?.focus();
    }
    if (props.step === 'idle') {
      setEmail('');
      setCode('');
    }
  }, [props.step]);

  const coding = props.step === 'code';
  return (
    <Section title={GROUP_REPLIES_HEADING} className="ph-no-capture">
      <div
        data-slot="group-replies"
        className="flex flex-col gap-(--space-5) border-0 border-t border-solid border-line py-(--space-4)"
      >
        <div className="flex items-start gap-(--space-4)">
          <div className="flex min-w-0 flex-1 flex-col gap-(--space-1_5)">
            <span className="text-body text-fg">Replies to your group posts go to</span>
            <span
              data-slot="group-replies-address"
              className="font-(family-name:--family-mono) text-assist text-fg wrap-anywhere"
            >
              {props.address === null ? (
                'The address you sign in with'
              ) : (
                <EmailText address={props.address} />
              )}
            </span>
            <span className="text-assist leading-body text-fg3">{EXPLAINER}</span>
          </div>
          {props.step === 'idle' && (
            <div className="flex shrink-0 flex-col items-end gap-(--space-2)">
              <Button size="sm" onClick={props.onStart} data-attr="settings-group-replies-change">
                Change
              </Button>
              {props.chosen && (
                <Button
                  size="sm"
                  variant="bare"
                  loading={props.busy}
                  onClick={props.onUseSignIn}
                  data-attr="settings-group-replies-sign-in"
                >
                  Use my sign-in address
                </Button>
              )}
            </div>
          )}
        </div>
        {props.step !== 'idle' && (
          <form
            className="flex flex-col gap-(--space-5)"
            onSubmit={(event) => {
              event.preventDefault();
              if (coding) props.onVerify(code);
              else props.onSendCode(email);
            }}
          >
            <Field>
              <FieldLabel>New address</FieldLabel>
              <Input
                ref={emailRef}
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                readOnly={coding}
                onChange={(e) => setEmail(e.target.value)}
                className={NEED_INPUT}
                aria-invalid={!coding && props.error !== null ? true : undefined}
              />
              {!coding && props.error !== null && (
                <FieldDescription role="alert" className="text-warn">
                  {props.error}
                </FieldDescription>
              )}
            </Field>
            {coding && (
              <AuthField label="Verification code" need={props.error}>
                <CodeInput
                  rootRef={codeRef}
                  value={code}
                  onValueChange={setCode}
                  disabled={props.busy}
                />
                <FieldDescription>
                  {settingsCodeOnItsWay(props.pendingEmail ?? '')}
                </FieldDescription>
              </AuthField>
            )}
            <Actions>
              {coding ? (
                <>
                  <Button
                    type="submit"
                    variant="primary"
                    className={INK_PRIMARY}
                    loading={props.busy}
                    disabled={code.length < CODE_LENGTH}
                    data-attr="settings-group-replies-verify"
                  >
                    Verify
                  </Button>
                  <Button type="button" onClick={props.onResend} disabled={props.busy}>
                    Send a new code
                  </Button>
                </>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  className={INK_PRIMARY}
                  loading={props.busy}
                  disabled={email.trim().length === 0}
                  data-attr="settings-group-replies-send"
                >
                  Send code
                </Button>
              )}
              <Button
                type="button"
                className="ms-auto"
                onClick={props.onCancel}
                disabled={props.busy}
              >
                Cancel
              </Button>
            </Actions>
            <p className="m-0 text-assist leading-body text-fg3">{AFTER_NOTE}</p>
          </form>
        )}
      </div>
    </Section>
  );
}

/** A refusal in our own words, thrown here to be shown as it is. */
class OurWords extends Error {}

/**
 * What a refusal says: ours as written, Clerk's by its code through Change email's table, and
 * `fallback` for a code we don't know. Never Clerk's text, which can quote the address.
 */
function refusalWords(error: unknown, fallback: string): string {
  return error instanceof OurWords ? error.message : emailChangeRefusal(error, fallback).words;
}

/** What `onSendCode` added to Clerk for this attempt, so only that is ever taken back off. */
type Attempt = { address: EmailAddressResource; addedNow: boolean };

/** Why an address that should have come back off is still on the account. */
type TakeOffMiss = 'cancelled' | 'failed' | 'unchanged';

/**
 * The person sees only the taken line, so a removal that didn't land goes to Sentry: a message with
 * the flow and why as tags, and nothing about the address or the person: the app sets no Sentry
 * user, so it carries only Sentry's own page context, through the privacy hooks every event does.
 */
function reportTakeOffMiss(why: TakeOffMiss): void {
  if (!isConfigured.sentry) return;
  Sentry.captureMessage('A group reply address stayed on the account after a taken answer', {
    level: 'warning',
    tags: { flow: 'group-reply-take-off', why },
  });
}

/**
 * **The row, wired**: Convex says where replies go and keeps the pending address; Clerk adds the new
 * address to the account as a second one and checks its code (create → prepare → attempt); Convex's
 * `confirm` asks Clerk whether it's verified before storing it. Nothing shows while sharing is off.
 *
 * Each Clerk call goes through `useReverification`, as in *Change email* and *Phone number*: adding
 * an address is one of the actions Clerk guards, so a session past its window confirms it's them
 * first, and closing that dialog stops quietly. A new address is added to Clerk **before** `begin`,
 * so a confirmation Clerk asks for doesn't spend one of the day's `groupReplyBegin` first; `begin`
 * still comes before each code is sent, so the code's email reads as this setting's. Adding the
 * address first tells no one anything `begin` didn't: under Strict, Clerk answers an address on
 * another account exactly as a free one, and `begin` refuses neither. If `begin` then refuses, the
 * address just added comes off again.
 *
 * A right code for an address on another account (`confirm` refuses it as `taken`) has verified it
 * on this person's Clerk user too, where it would stay as a second way to sign in: an address this
 * page's own code verified comes off again, judged by the account (`clerkState`), remembered by its
 * id so a retry of `confirm` in the same visit still knows. Never the primary, and never an address
 * that was verified before. A removal that doesn't land is reported, not shown: the person reads the
 * taken line either way.
 */
export function GroupReplies() {
  const { user } = useUser();
  const clerk = useClerk();
  const live = () => clerk.user ?? user;
  const current = useQuery(api.groupReply.current, {});
  const begin = useMutation(api.groupReply.begin);
  const confirm = useAction(api.groupReply.confirm);
  const backToSignIn = useMutation(api.groupReply.useSignIn);
  const addAddress = useReverification((email: string) => live()?.createEmailAddress({ email }));
  const sendCode = useReverification((address: EmailAddressResource) =>
    address.prepareVerification({ strategy: 'email_code' }),
  );
  const tryCode = useReverification((address: EmailAddressResource, code: string) =>
    address.attemptVerification({ code }),
  );
  const removeAddress = useReverification((address: EmailAddressResource) => address.destroy());
  /** The ids of addresses this page's own code verified: the only ones a `taken` takes off. */
  const verifiedHere = useRef(new Set<string>());
  const [step, setStep] = useState<GroupRepliesStep>('idle');
  const [pending, setPending] = useState<Attempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!current?.sharing) return null;

  const reset = () => {
    setStep('idle');
    setPending(null);
    setError(null);
  };

  /** Our server's refusals and the unchecked line are toasts; Clerk's go under the field. */
  const guard = async (work: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      // Closing the "confirm it's you" dialog isn't a failure.
      if (isReverificationCancelledError(e)) return;
      if (toastLimitRefusal(e)) return;
      if (e instanceof Unchecked) toast({ title: UNCHECKED_WORDS, tone: 'bad' });
      else if (e instanceof ConvexError) toast({ title: String(e.data), tone: 'bad' });
      else setError(refusalWords(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Takes an address back off the account when `ours` (this flow put it there, or verified it);
   * best effort, judged by state, and a removal that doesn't land is reported.
   */
  const takeOff = async (address: EmailAddressResource, ours: boolean): Promise<void> => {
    const holder = live();
    if (!ours || !holder || holder.primaryEmailAddressId === address.id) return;
    let why: TakeOffMiss;
    try {
      await removeAddress(address);
      await confirmByState(
        () => live()?.reload(),
        () => !(live()?.emailAddresses ?? []).some((held) => held.id === address.id),
      );
      verifiedHere.current.delete(address.id);
      return;
    } catch (e) {
      why = isReverificationCancelledError(e)
        ? 'cancelled'
        : e instanceof NotChanged
          ? 'unchanged'
          : 'failed';
    }
    reportTakeOffMiss(why);
  };

  const done = (address: string) => {
    toast({ title: `Replies to your group posts now go to ${address}.` });
    reset();
  };

  /**
   * Convex's confirm, after Clerk has the address verified. Its refusals are its own (toasts); a
   * failure that isn't one (the network, mostly) comes after a right code, so it says so, and a
   * retry asks again without a code (the address is verified now). `taken` takes off the address
   * this page's code verified. `noPending` after a lost answer, with the address already where
   * replies go, means the first try stored it: that's the success it was.
   */
  const stored = async (address: EmailAddressResource) => {
    let answer: Awaited<ReturnType<typeof confirm>>;
    try {
      answer = await confirm({});
    } catch (e) {
      if (isGroupReplyRefusal(e, 'taken')) {
        await takeOff(address, verifiedHere.current.has(address.id));
        toast({ title: GROUP_REPLY_WORDS.taken, tone: 'bad' });
        reset();
        return;
      }
      if (
        isGroupReplyRefusal(e, 'noPending') &&
        current.chosen &&
        current.address !== null &&
        normalizeEmail(current.address) === normalizeEmail(address.emailAddress)
      ) {
        done(current.address);
        return;
      }
      if (e instanceof ConvexError || toastLimitRefusal(e)) throw e;
      throw new Unchecked();
    }
    done(answer.address);
  };

  return (
    <GroupRepliesView
      address={current.address}
      chosen={current.chosen}
      step={step}
      pendingEmail={pending?.address.emailAddress ?? null}
      busy={busy}
      error={error}
      onStart={() => setStep('enter')}
      onCancel={reset}
      onSendCode={(input) =>
        void guard(async () => {
          const holder = live();
          if (!holder) return;
          const email = normalizeEmail(input);
          const held = holder.emailAddresses.find((a) => normalizeEmail(a.emailAddress) === email);
          // A new address goes on Clerk first: any "confirm it's you" comes before `begin` counts.
          // Judged by the account, not by Clerk's call resolving (`clerkState`): offline, a new
          // address comes back with no id.
          const added = held ? undefined : await addAddress(email);
          if (!held && !added?.id) throw new NotChanged();
          const address = held ?? (added as EmailAddressResource);
          const attempt: Attempt = { address, addedNow: !held };
          let started: Awaited<ReturnType<typeof begin>>;
          try {
            started = await begin({ address: input });
          } catch (e) {
            await takeOff(address, attempt.addedNow);
            throw e;
          }
          if (started.kind === 'signIn') {
            await takeOff(address, attempt.addedNow);
            toast({ title: 'Replies to your group posts go to your sign-in address.' });
            reset();
            return;
          }
          setPending(attempt);
          // An address Clerk already holds verified has no code to enter.
          if (isVerifiedEmail(address)) {
            await stored(address);
            return;
          }
          const before = codeOf(address)?.expireAt;
          await sendCode(address);
          if (!codeWasSent(before, codeOf(address))) throw new NotChanged();
          setStep('code');
        }, 'We couldn’t send a code to that address.')
      }
      onResend={() =>
        void guard(async () => {
          if (!pending) return;
          // Begun again first, so the change's window restarts with the new code and its email
          // reads as the group reply address's.
          await begin({ address: pending.address.emailAddress });
          const before = codeOf(pending.address)?.expireAt;
          await sendCode(pending.address);
          if (!codeWasSent(before, codeOf(pending.address))) throw new NotChanged();
        }, 'We couldn’t send a new code.')
      }
      onVerify={(code) =>
        void guard(async () => {
          if (!pending) return;
          // A retry after the check failed: the code was right, and Clerk won't take it twice.
          if (!isVerifiedEmail(pending.address)) {
            const attempt = await tryCode(pending.address, code.trim());
            if (attempt?.verification?.status !== 'verified') {
              throw new OurWords('That code didn’t verify. Check it and try again.');
            }
            // This page's code verified it: if it's another account's, it comes back off.
            verifiedHere.current.add(pending.address.id);
          }
          await stored(pending.address);
        }, 'That code didn’t work.')
      }
      onUseSignIn={() =>
        void guard(async () => {
          await backToSignIn({});
          toast({ title: 'Replies to your group posts go to your sign-in address.' });
        }, 'Couldn’t change it. Try again.')
      }
    />
  );
}
