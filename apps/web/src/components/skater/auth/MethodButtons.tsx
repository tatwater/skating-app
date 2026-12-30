import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/sharp-regular-svg-icons';
import type { ReactNode } from 'react';
import { Badge } from '../../kit/badge';
import { useAuthLook } from './authLook';
import { AuthButton } from './authParts';
import type { LastUsedWay } from './lastUsed';
import { SOCIAL_PROVIDERS, type SocialProviderId } from './socialProviders';

/**
 * A button's words, marked **Last used** when this device came in that way last time (D475): a
 * small badge on the button's top-right corner, straddling its top edge (the founder's choice,
 * 2026-12-19). It is shown on every marked button at every width, since it sits above the words'
 * line and never beside them.
 *
 * - **Its size and rise.** 0.875rem tall (the kit's outline badge, shorter than its default 1.0625rem),
 *   rising 0.25rem above the edge. The kit's focus ring reaches 4px out from a button; in the cards'
 *   0.625rem gap the badge is 0.375rem clear of the button above and 2px clear of its ring. Its foot
 *   ends 0.625rem into the button, above the words.
 * - **On a phone it rises 0.125rem further**, and the gap grows to hold it: the words there run right
 *   under the badge, where a wide card leaves them well to its left. Read off
 *   the methods' own width (`@container/methods`), so the card's one wide button is untouched.
 * - **Its inset.** 0.75rem from the right edge: clear of the corner's radius and its dots.
 * - **Its ground.** The card's own, with the kit's outline hairline and ink, so it reads the same
 *   across the edge, on an outline button and on the filled primary alike.
 * - **It sits over the focus ring.** The button's ring is a shadow on the button itself, painted
 *   under its content, so the badge, positioned and opaque with its own hairline, covers the ring
 *   for its width and its letters are never cut (the founder's call, after a render of the ring
 *   drawn over it).
 * - **Nothing moves when it appears:** it is out of the flow.
 *
 * A reader hears it as part of the button's name ("Continue with Google, last used") through hidden
 * text after the words, never an `aria-label` (a browser may put a space before the comma, which a
 * reader doesn't voice); the badge itself is hidden from a reader. It says nothing about the person.
 */
export function MarkedWords({ lastUsed, children }: { lastUsed: boolean; children: ReactNode }) {
  const look = useAuthLook();
  return (
    <>
      <span>
        {children}
        {lastUsed && <span className="sr-only">, last used</span>}
      </span>
      {lastUsed && look && <look.Badge>Last used</look.Badge>}
      {lastUsed && !look && (
        <Badge
          aria-hidden="true"
          variant="outline"
          data-slot="last-used"
          className="pointer-events-none absolute -top-[0.25rem] @max-[21rem]/methods:-top-[0.375rem] right-[0.75rem] h-[0.875rem] bg-bg group-data-disabled/button:text-fg-disabled"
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
    <AuthButton
      type="button"
      variant="outline"
      loading={loading}
      disabled={disabled}
      onClick={onClick}
      data-attr={dataAttr}
      // A press made before the page was ready marks the button (`earlyPress`), which React would
      // otherwise call a mismatch as it takes the page over.
      suppressHydrationWarning
      className="h-[max(2.625rem,var(--size-btn))] w-full data-early-press:cursor-progress data-early-press:bg-lift-12"
    >
      {mark}
      <MarkedWords lastUsed={lastUsed}>{children}</MarkedWords>
    </AuthButton>
  );
}

/** Which other way is under way, so its button spins and every other one waits. */
export type MethodBusy = SocialProviderId | 'passkey' | null;

/**
 * The ways in besides the emailed code, which the card draws under the email form and an "or" rule
 * (`OrSplit`): each social sign-in (`SOCIAL_PROVIDERS`) on both cards, a passkey on the sign-in card
 * where the browser can use one. Props only; a method left out draws nothing, and with neither the
 * card leaves this out, and the rule with it.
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
  const look = useAuthLook();
  const waiting = disabled || busy !== null;
  return (
    <div data-slot="other-methods" className={look?.classes.methods ?? '@container/methods'}>
      <div
        className={
          look?.classes.methodStack ??
          'flex flex-col gap-[0.625rem] @max-[21rem]/methods:gap-[0.875rem]'
        }
      >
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
