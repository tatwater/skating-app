import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/sharp-regular-svg-icons';
import type { ReactNode } from 'react';
import { Button } from '../../kit/button';
import { OrRule } from '../settings/SettingsParts';
import { SOCIAL_PROVIDERS, type SocialProviderId } from './socialProviders';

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
export type MethodBusy = SocialProviderId | 'passkey' | null;

/**
 * The ways in besides the emailed code, under the email form and set apart from it by the "or"
 * rule: each social sign-in (`SOCIAL_PROVIDERS`) on both cards, a passkey on the sign-in card where
 * the browser can use one. Props only; a method left out draws nothing.
 */
export function OtherMethods({
  mode,
  social,
  passkey,
  busy,
  disabled = false,
}: {
  mode: 'sign-in' | 'sign-up';
  /** Starts the trip to one provider; absent, no social buttons draw. */
  social?: (provider: SocialProviderId) => void;
  passkey?: () => void;
  busy: MethodBusy;
  /** Something else on the card is under way (a code being sent). */
  disabled?: boolean;
}) {
  if (!social && !passkey) return null;
  const waiting = disabled || busy !== null;
  return (
    <div data-slot="other-methods" className="flex flex-col gap-[0.875rem]">
      <OrRule />
      <div className="flex flex-col gap-[0.625rem]">
        {social &&
          SOCIAL_PROVIDERS.map((provider) => (
            <MethodButton
              key={provider.id}
              mark={provider.mark}
              loading={busy === provider.id}
              disabled={waiting}
              onClick={() => social(provider.id)}
              dataAttr={`${mode}-${provider.id}`}
            >
              {provider.words[mode]}
            </MethodButton>
          ))}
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
