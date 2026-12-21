import { type Ref, useEffect, useState } from 'react';
import { Button } from '../../kit/button';
import { AuthField } from './AuthField';
import { formatCooldown, RESEND_COOLDOWN_S } from './authFlow';
import { CodeInput } from './CodeInput';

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

/** *Send a new code*, counting down its wait in its own words while the clock runs. */
export function ResendButton({
  cooldown,
  loading,
  disabled = false,
  onClick,
  className,
}: {
  cooldown: number;
  loading: boolean;
  /** Something else is under way (the code being checked). */
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      size="sm"
      className={className}
      disabled={cooldown > 0 || disabled}
      loading={loading}
      onClick={onClick}
    >
      {cooldown > 0 ? `Send a new code · ${formatCooldown(cooldown)}` : 'Send a new code'}
    </Button>
  );
}

/**
 * The labeled six slots: *Code*, with what's wrong with the code under them in amber
 * (`failureWords` of a code-field failure), as sign-in says it.
 */
export function CodeField({
  value,
  onValueChange,
  disabled,
  need,
  rootRef,
}: {
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
  need: string | null;
  rootRef: Ref<HTMLDivElement>;
}) {
  return (
    <AuthField label="Code" need={need}>
      <CodeInput
        rootRef={rootRef}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
      />
    </AuthField>
  );
}

/** Focus the slot the code field roves to: one tab stop however many slots. */
export function focusCodeField(root: HTMLElement | null): void {
  root?.querySelector<HTMLInputElement>('input[tabindex="0"]')?.focus();
}
