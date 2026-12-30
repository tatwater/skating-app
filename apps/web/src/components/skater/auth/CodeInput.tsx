import { OTPField } from '@base-ui/react/otp-field';
import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { useAuthLook } from './authLook';

/** Clerk's email codes are six digits. */
export const CODE_LENGTH = 6;

const SLOTS = Array.from({ length: CODE_LENGTH }, (_, i) => i);

/** How many slots differ between two whole codes. */
const changedSlots = (a: string, b: string) => SLOTS.filter((i) => a[i] !== b[i]).length;

/**
 * The six-digit code: six underlined slots on Base UI's OTP field, the slot being typed into lit.
 * One tab stop however many slots (the field roves), paste and the phone's autofill fill all six,
 * and it gets its name and its error from the surrounding `Field`. A kit candidate — Settings' change
 * of email (7.3) wants the same control.
 *
 * **`submitWhenFull` sends the form as the sixth digit lands**, typed, pasted or autofilled: on a
 * phone the button under the field is behind the keyboard, and an iPhone's number pad has no Return.
 * Off unless asked for, so a code that does something hard to undo keeps its own press. Fixing one
 * digit in a full code doesn't send it, since there may be another to fix. (Base UI's own
 * `autoSubmit` isn't used: it says nothing when autofill replaces one whole code with the next.)
 * A code that hasn't changed is never sent again by itself.
 *
 * **`refused` is a code that was turned down and is still in the slots.** A digit typed over its
 * first slot starts a new code instead of changing one digit of the old, so typing the next one in
 * works as it did the first time, and sends itself the same way.
 */
export function CodeInput({
  value,
  onValueChange,
  disabled = false,
  rootRef,
  submitWhenFull = false,
  refused = null,
}: {
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  rootRef?: Ref<HTMLDivElement>;
  submitWhenFull?: boolean;
  refused?: string | null;
}) {
  const look = useAuthLook();
  const root = useRef<HTMLDivElement>(null);
  useImperativeHandle(rootRef, () => root.current as HTMLDivElement, []);
  // The code to send once it has been drawn (the form reads it from there), and a new code's first
  // digit, whose slot hands on to the second once it has.
  const sending = useRef<string | null>(null);
  const startedOver = useRef<string | null>(null);

  function change(next: string, pasted: boolean) {
    const whole = next.length === CODE_LENGTH;
    const landed = pasted || value.length < CODE_LENGTH || changedSlots(value, next) > 1;
    sending.current = submitWhenFull && whole && landed ? next : null;
    onValueChange(next);
  }

  function startOver(digit: string) {
    startedOver.current = digit;
    sending.current = null;
    onValueChange(digit);
  }

  useLayoutEffect(() => {
    if (startedOver.current !== null && startedOver.current === value) {
      root.current?.querySelectorAll('input')[1]?.focus();
    }
    startedOver.current = null;
    if (sending.current !== null && sending.current === value) {
      root.current?.closest('form')?.requestSubmit();
    }
    sending.current = null;
  }, [value]);

  const overRefused = refused !== null && value === refused;

  return (
    <OTPField.Root
      ref={root}
      length={CODE_LENGTH}
      value={value}
      onValueChange={(next, details) => {
        // The same keystroke, already taken as the start of a new code (`onInput` below runs first).
        if (startedOver.current !== null) return;
        change(next, details.reason === 'input-paste');
      }}
      disabled={disabled}
      data-slot="code-input"
      className={look?.classes.slots ?? 'flex gap-[0.625rem]'}
    >
      {SLOTS.map((slot) => (
        <OTPField.Input
          key={slot}
          // The first slot takes its name from the field's label; Base UI refuses one here.
          aria-label={slot === 0 ? undefined : `Digit ${slot + 1} of ${CODE_LENGTH}`}
          {...(slot === 0 && overRefused
            ? {
                // A keyboard's own key: Base UI steps over a digit typed onto itself and never says so.
                onKeyDown: (e) => {
                  if (!/^\d$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
                  e.preventDefault();
                  e.preventBaseUIHandler();
                  startOver(e.key);
                },
                // A phone's keyboard names no key: the digit is only in what it put in the slot. More
                // than one is a whole code autofilled, which is Base UI's to spread over the slots.
                onInput: (e) => {
                  const data = (e.nativeEvent as InputEvent).data;
                  if (data && /^\d$/.test(data)) startOver(data);
                },
              }
            : {})}
          className={
            look?.classes.slot ??
            'h-[3.375rem] w-full min-w-0 rounded-none border-0 border-line2 border-b border-solid bg-transparent text-center font-(family-name:--family-mono) font-medium text-disp text-fg leading-none outline-none transition-[border-color,box-shadow] duration-(--duration-fast) ease-standard focus:border-fg focus:shadow-[0_1px_0_0_var(--fg)] data-disabled:text-fg-disabled data-invalid:border-warn aria-invalid:border-warn data-invalid:focus:shadow-[0_1px_0_0_var(--warn)] aria-invalid:focus:shadow-[0_1px_0_0_var(--warn)]'
          }
        />
      ))}
    </OTPField.Root>
  );
}
