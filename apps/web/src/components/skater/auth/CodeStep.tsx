import { type ReactNode, type Ref, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { AuthField } from './AuthField';
import { formatCooldown, RESEND_COOLDOWN_S } from './authFlow';
import { useAuthLook } from './authLook';
import { AuthButton } from './authParts';
import { CODE_LENGTH, CodeInput } from './CodeInput';

/**
 * **The code step's parts**, shared by every screen that asks for an emailed or texted code: the
 * sign-in and sign-up cards (`CodeFlow`) and the dialog that asks a signed-in person to confirm it's
 * them (`ConfirmItsYou`, D490). One field, one resend clock, one resend button, so the two never say
 * a code's refusal or its wait differently.
 */

/**
 * The resend clock: after a code goes out, another can't be asked for until it runs down
 * ({@link RESEND_COOLDOWN_S}). `start` sets it going, `clear` stops it (a refused code is the moment
 * to ask for another).
 */
export function useResendClock(): { cooldown: number; start: () => void; clear: () => void } {
  const [cooldown, setCooldown] = useState(0);
  const counting = cooldown > 0;
  useEffect(() => {
    if (!counting) return;
    const id = window.setInterval(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, [counting]);
  return {
    cooldown,
    start: () => setCooldown(RESEND_COOLDOWN_S),
    clear: () => setCooldown(0),
  };
}

/** What a resend button says where one kind of code is in play, as on the sign-in cards. */
const RESEND = 'Send a new code';

/**
 * *Send a new code* (or the screen's own words for it), with its wait while the clock runs. The
 * wait's digits are tabular, so the label holds its width as they count down.
 */
export function resendLabel(cooldown: number, words: string = RESEND): ReactNode {
  if (cooldown <= 0) return words;
  return (
    <>
      {words} · <span className="tabular-nums">{formatCooldown(cooldown)}</span>
    </>
  );
}

/** A code screen's one main button: full width, taller than anything under it. */
export const MAIN_BUTTON = 'h-[max(2.625rem,var(--size-btn))] w-full';

/**
 * The code step's submit (*Sign in*, *Create account*, *Confirm*): solid, full width, right under the
 * field, off until six digits that Clerk hasn't just refused are in it. One component for every code
 * screen, so what sends the code always looks and sits the same.
 */
export function CodeSubmit({
  code,
  refused,
  loading,
  children,
  ...props
}: {
  code: string;
  /** The code Clerk refused, which can't be tried again until it changes. */
  refused: string | null;
  loading: boolean;
  children: ReactNode;
  'data-attr'?: string;
}) {
  return (
    <AuthButton
      type="submit"
      variant="primary"
      disabled={code.length !== CODE_LENGTH || code === refused}
      loading={loading}
      className={MAIN_BUTTON}
      {...props}
    >
      {children}
    </AuthButton>
  );
}

/**
 * The code step's quiet buttons, stacked full width under its main one (the founder's option A,
 * 2026-12-21): side by side, *Send a new code · 0:22* ran past a phone-width card's edge.
 */
export function CodeStepActions({ children }: { children: ReactNode }) {
  const look = useAuthLook();
  return <div className={look?.classes.actions ?? 'flex min-w-0 flex-col gap-2'}>{children}</div>;
}

/**
 * *Send a new code*, counting down its wait in its own words while the clock runs; full width, small
 * and outlined, at the size of the buttons it stacks with. `words` names the channel where another
 * one is offered beside it (*Email a new code*).
 */
export function ResendButton({
  cooldown,
  loading,
  disabled = false,
  onClick,
  className,
  words,
}: {
  cooldown: number;
  words?: string;
  loading: boolean;
  /** Something else is under way (the code being checked). */
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <AuthButton
      size="sm"
      className={cn('w-full min-w-0', className)}
      disabled={cooldown > 0 || disabled}
      loading={loading}
      onClick={onClick}
    >
      {resendLabel(cooldown, words)}
    </AuthButton>
  );
}

/**
 * The labeled six slots: *Code*, with what's wrong with the code under them in amber
 * (`failureWords` of a code-field failure), as sign-in says it. The sixth digit sends the form by
 * itself (`CodeInput`); `CodeSubmit` stays for anyone who would rather press it.
 */
export function CodeField({
  value,
  onValueChange,
  disabled,
  need,
  refused,
  rootRef,
}: {
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
  need: string | null;
  /** The code Clerk refused: the next digit typed over it starts a new one. */
  refused: string | null;
  rootRef: Ref<HTMLDivElement>;
}) {
  return (
    <AuthField label="Code" need={need}>
      <CodeInput
        rootRef={rootRef}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        submitWhenFull
        refused={refused}
      />
    </AuthField>
  );
}

/**
 * Focus the slot the code field roves to: one tab stop however many slots. A code being typed is left
 * alone: the slot typed into can be a beat ahead of the one the field roves to, and taking focus back
 * there (as a send finished mid-code) put two digits in one slot and lost one. An empty field always
 * starts at its first slot, wherever the last code left off, and so does one still holding a
 * `refused` code: typing there starts the next one (`CodeInput`).
 */
export function focusCodeField(root: HTMLElement | null, refused = false): void {
  if (root === null) return;
  if (refused) {
    root.querySelector('input')?.focus();
    return;
  }
  const filled = [...root.querySelectorAll('input')].some((slot) => slot.value !== '');
  if (filled && root.contains(document.activeElement)) return;
  root.querySelector<HTMLInputElement>(filled ? 'input[tabindex="0"]' : 'input')?.focus();
}
