import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/sharp-regular-svg-icons';
import type { ReactNode } from 'react';
import { Badge } from '../../kit/badge';
import { Button } from '../../kit/button';
import { OrRule } from '../settings/SettingsParts';
import type { LastUsedWay } from './lastUsed';
import { SOCIAL_PROVIDERS, type SocialProviderId } from './socialProviders';

/**
 * A button's words, marked **Last used** when this device came in that way last time (D475): the
 * kit's outline badge on the button's top edge, out of the flow, so nothing under or beside it moves
 * when it appears. A reader hears it as part of the button's name ("Continue with Google, last
 * used"), through hidden text after the words and never an `aria-label` (a browser may put a space
 * before the comma, which a reader doesn't voice); the badge itself is hidden from a reader. It says
 * nothing about the person.
 */
export function MarkedWords({ lastUsed, children }: { lastUsed: boolean; children: ReactNode }) {
  return (
    <>
      <span>
        {children}
        {lastUsed && <span className="sr-only">, last used</span>}
      </span>
      {lastUsed && (
        <Badge
          aria-hidden="true"
          variant="outline"
          tone="lit"
          data-slot="last-used"
          className="pointer-events-none absolute top-0 right-[0.75rem] -translate-y-1/2 bg-bg"
        >
          Last used
        </Badge>
      )}
    </>
  );
}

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
  lastUsed = false,
  children,
}: {
  mark: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
  dataAttr?: string;
  /** This device came in this way last time. */
  lastUsed?: boolean;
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
      <MarkedWords lastUsed={lastUsed}>{children}</MarkedWords>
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
  lastUsed = null,
}: {
  mode: 'sign-in' | 'sign-up';
  /** Starts the trip to one provider; absent, no social buttons draw. */
  social?: (provider: SocialProviderId) => void;
  passkey?: () => void;
  busy: MethodBusy;
  /** Something else on the card is under way (a code being sent). */
  disabled?: boolean;
  /** The way in this device used last, marked where it is one of these. */
  lastUsed?: LastUsedWay | null;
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
              lastUsed={lastUsed === provider.id}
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
            lastUsed={lastUsed === 'passkey'}
          >
            Sign in with a passkey
          </MethodButton>
        )}
      </div>
    </div>
  );
}
