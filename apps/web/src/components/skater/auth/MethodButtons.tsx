import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/sharp-regular-svg-icons';
import type { ReactNode } from 'react';
import { Button } from '../../kit/button';
import { GoogleMark } from '../settings/brandMarks';
import { OrRule } from '../settings/SettingsParts';

/**
 * One other way in, as a full-width outline button with its mark (a kit candidate: every card that
 * offers more than one way to do a thing wants it). The mark sits before the words; the button is
 * the card's primary height, so the column reads as one set.
 */
export function MethodButton({
  mark,
  loading = false,
  disabled = false,
  onClick,
  dataAttr,
  children,
}: {
  mark: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
  dataAttr?: string;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      loading={loading}
      disabled={disabled}
      onClick={onClick}
      data-attr={dataAttr}
      className="h-[2.625rem] w-full"
    >
      {mark}
      {children}
    </Button>
  );
}

/** Which other way is under way, so its button spins and every other one waits. */
export type MethodBusy = 'google' | 'passkey' | null;

/**
 * The ways in besides the emailed code, under the email form and set apart from it by the "or"
 * rule: Google on both cards, a passkey on the sign-in card where the browser can use one. Props
 * only; a method left out draws nothing, and another (a phone number, a second provider) is one
 * more entry here.
 */
export function OtherMethods({
  mode,
  google,
  passkey,
  busy,
  disabled = false,
}: {
  mode: 'sign-in' | 'sign-up';
  google?: () => void;
  passkey?: () => void;
  busy: MethodBusy;
  /** Something else on the card is under way (a code being sent). */
  disabled?: boolean;
}) {
  if (!google && !passkey) return null;
  const waiting = disabled || busy !== null;
  return (
    <div data-slot="other-methods" className="flex flex-col gap-[0.875rem]">
      <OrRule />
      <div className="flex flex-col gap-[0.625rem]">
        {google && (
          <MethodButton
            mark={<GoogleMark />}
            loading={busy === 'google'}
            disabled={waiting}
            onClick={google}
            dataAttr={`${mode}-google`}
          >
            {mode === 'sign-in' ? 'Sign in with Google' : 'Sign up with Google'}
          </MethodButton>
        )}
        {passkey && (
          <MethodButton
            mark={<FontAwesomeIcon icon={faKey} aria-hidden="true" />}
            loading={busy === 'passkey'}
            disabled={waiting}
            onClick={passkey}
            dataAttr="sign-in-passkey"
          >
            Sign in with a passkey
          </MethodButton>
        )}
      </div>
    </div>
  );
}
