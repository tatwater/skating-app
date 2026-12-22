import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRightFromBracket } from '@fortawesome/sharp-light-svg-icons';
import { useEffect, useRef, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../kit/alert-dialog';
import { Button } from '../../kit/button';
import { Section } from '../../kit/section-slug';
import { Actions, Block, BlockText } from './SettingsParts';

/**
 * The button's words. The new-device email names them (`@skating/email`'s `auth.ts` holds a copy),
 * and `packages/guards`' `signOutOthersLabel.test.ts` fails the day the two part (D486).
 */
export const SIGN_OUT_OTHERS_LABEL = 'Sign out everywhere else';

/**
 * How many other places are signed in to the account: a count, `checking` while Clerk's list
 * loads, or `unknown` when it couldn't be read (the page's toast says so).
 */
export type OtherSessionsCount = number | 'checking' | 'unknown';

export interface OtherSessionsSectionProps {
  others: OtherSessionsCount;
  /** Signing the others out. */
  busy: boolean;
  /** Signs out every other place; resolves once the toast has said how it went. */
  onSignOutOthers: () => Promise<void>;
  /** Where the confirm portals to (a story's themed quad); the page's body otherwise. */
  container?: HTMLElement | null;
}

/** The block's state line, for a count Clerk gave. */
export function othersWords(others: number): string {
  if (others <= 0) return 'You’re only signed in here.';
  return `You’re also signed in on ${others} other ${others === 1 ? 'device' : 'devices'}.`;
}

/**
 * **Other devices** (Settings › Account), props only: how many other places are signed in to the
 * account, and one button that signs every one of them out and keeps this one signed in (D486).
 * With nothing else signed in the button leaves, as *Add a passkey* does when there's no room. The
 * outcome, and every refusal, is the page's toast, never a line here (D268).
 */
export function OtherSessionsSection({
  others,
  busy,
  onSignOutOthers,
  container,
}: OtherSessionsSectionProps) {
  const [confirming, setConfirming] = useState(false);
  const block = useRef<HTMLDivElement>(null);
  const line =
    others === 'checking'
      ? 'Checking where else you’re signed in…'
      : others === 'unknown'
        ? null
        : othersWords(others);
  const offered = others === 'unknown' || (typeof others === 'number' && others > 0);

  // The button leaves once nothing else is signed in: a confirm left open goes with it rather than
  // coming back on its own the next time there's someone to sign out. When it leaves at the end of
  // the person's own press, focus lands on the block rather than the top of the page; a count that
  // drops by itself (a read on the tab's focus) moves nothing.
  const wasOffered = useRef(offered);
  const pressed = useRef(false);
  useEffect(() => {
    const left = wasOffered.current && !offered;
    wasOffered.current = offered;
    if (left) {
      setConfirming(false);
      const focused = document.activeElement;
      if (pressed.current && (focused === null || focused === document.body)) {
        block.current?.focus({ preventScroll: true });
      }
    }
    if (!busy) pressed.current = false;
  }, [offered, busy]);

  return (
    <Section title="Other devices">
      <div ref={block} tabIndex={-1} className="outline-none">
        <Block>
          <BlockText muted>
            Signed in somewhere you don’t use anymore, or got an email about a sign-in that wasn’t
            you? Sign out on every other device and browser, and stay signed in here.
          </BlockText>
          {line !== null && <BlockText>{line}</BlockText>}
          {offered && (
            <Actions>
              <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogTrigger
                  disabled={busy}
                  data-attr="settings-sign-out-others"
                  render={<Button loading={busy} />}
                >
                  <FontAwesomeIcon icon={faArrowRightFromBracket} aria-hidden="true" />
                  {SIGN_OUT_OTHERS_LABEL}
                </AlertDialogTrigger>
                <AlertDialogContent container={container}>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Sign out everywhere else?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Every other device and browser, the Gli app on your phone included, will need
                      a new sign-in. You’ll stay signed in here.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel />
                    {/* Closed before the work, which Clerk may stop to ask "confirm it's you"
                      (our dialog, D490); a confirm left open under that would sit behind it. The outcome is
                      the page's toast, and the button holds busy meanwhile. */}
                    <AlertDialogAction
                      onClick={() => {
                        pressed.current = true;
                        setConfirming(false);
                        void onSignOutOthers();
                      }}
                    >
                      {SIGN_OUT_OTHERS_LABEL}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </Actions>
          )}
        </Block>
      </div>
    </Section>
  );
}
