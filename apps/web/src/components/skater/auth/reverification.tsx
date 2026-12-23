import { isReverificationHint } from '@clerk/shared/authorization-errors';
import { useClerk, useReverification as useClerkReverification } from '@clerk/tanstack-react-start';
import * as Sentry from '@sentry/tanstackstart-react';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isConfigured } from '@/lib/env';
import { ConfirmItsYouDialog, type ConfirmRequest } from './ConfirmItsYou';
import { clerkVerifier, type Verifier } from './confirmWays';
import { usePasskeySupport } from './passkeySupport';

/**
 * **Clerk's reverification, answered by our dialog** (D490). Clerk guards some changes to an
 * account (a passkey, an address, a number, a connected account, the other devices signed in) and
 * refuses one from a session that hasn't confirmed it's the person lately. Clerk's own
 * `useReverification` answers that refusal with its stock dialog; this one answers it with ours
 * (`ConfirmItsYou`), through Clerk's `onNeedsReverification`, which takes the stock dialog out of
 * the way. Everything else is Clerk's: a confirmed check runs the same call again by itself, and a
 * cancel rejects it with Clerk's own *cancelled* error (`isReverificationCancelledError`).
 *
 * **Every guarded call on the web goes through this hook, never Clerk's** — `packages/guards`'
 * `reverificationDialog.test.ts` fails the day one doesn't — and `ReverificationProvider` sits
 * once in the app's providers, inside Clerk's, holding the one dialog.
 */

/** Clerk's hook, its general overload: the shape of its `onNeedsReverification`'s argument. */
type ClerkUseReverification = typeof useClerkReverification;
type ClerkOptions = NonNullable<Parameters<ClerkUseReverification>[1]>;
type NeedsReverification = Parameters<NonNullable<ClerkOptions['onNeedsReverification']>>[0];

const AskContext = createContext<((needs: NeedsReverification) => void) | null>(null);

/** What the hook says when it is used outside the provider: a build mistake, never a person's. */
export class NoConfirmDialogError extends Error {
  constructor() {
    super('useReverification is used outside ReverificationProvider');
    this.name = 'NoConfirmDialogError';
  }
}

/** A call Clerk still refused after a check that went through: said as the call failing. */
export class StillNeedsConfirmError extends Error {
  constructor() {
    super('Clerk still wanted a fresh check after one went through');
    this.name = 'StillNeedsConfirmError';
  }
}

/**
 * Clerk's `useReverification`, answered by our dialog. Same arguments, same result: a function
 * that runs `fetcher`, asks the person to confirm it's them when Clerk wants that, and runs it again
 * once they have.
 *
 * Unlike Clerk's, a call Clerk refuses again after a check that went through rejects
 * (`StillNeedsConfirmError`), where Clerk's would resolve with its refusal as though it were the
 * answer, and every caller would read that as done.
 */
// biome-ignore lint/suspicious/noExplicitAny: Clerk's own constraint on a fetcher, kept so any call it takes, this does.
export function useReverification<Fetcher extends (...args: any[]) => Promise<any> | undefined>(
  fetcher: Fetcher,
): ReturnType<typeof useClerkReverification<Fetcher>> {
  const ask = use(AskContext);
  // Clerk keeps the newest options it was given and reads them when a call needs a check.
  const guarded = useClerkReverification(fetcher, {
    onNeedsReverification: (needs) => {
      if (ask !== null) {
        ask(needs);
        return;
      }
      // No dialog to ask in: the call is refused as a cancel would be, and the mistake is reported.
      if (isConfigured.sentry) Sentry.captureException(new NoConfirmDialogError());
      needs.cancel();
    },
  });
  return useCallback(
    async (...args: Parameters<Fetcher>) => {
      const result = await guarded(...args);
      if (isReverificationHint(result)) throw new StillNeedsConfirmError();
      return result;
    },
    [guarded],
  ) as ReturnType<typeof useClerkReverification<Fetcher>>;
}

/** The requests waiting on the one dialog: each call that asked, answered together. */
interface Waiting {
  request: ConfirmRequest;
  answers: { complete: () => void; cancel: () => void }[];
}

let nextRequest = 1;

/**
 * The one dialog, and the context the hook asks through. Two calls that ask while it is open share
 * it: one check answers both, and a cancel cancels both. Clerk's level is the first call's;
 * unstated, it is `second_factor`, as Clerk's own dialog reads it (which an account with no second
 * factor meets with its first).
 */
export function ReverificationProvider({
  children,
  verifier: given,
  container,
}: {
  children: ReactNode;
  /** A stand-in for Clerk's session, for a story or a test. */
  verifier?: Verifier;
  container?: HTMLElement | null;
}) {
  const clerk = useClerk();
  const passkeys = usePasskeySupport();
  const verifier = useMemo(() => given ?? clerkVerifier(clerk), [given, clerk]);
  const waiting = useRef<Waiting | null>(null);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  const ask = useCallback((needs: NeedsReverification) => {
    const answer = { complete: () => needs.complete(), cancel: needs.cancel };
    if (waiting.current !== null) {
      waiting.current.answers.push(answer);
      return;
    }
    const opened = { id: nextRequest++, level: needs.level ?? 'second_factor' } as const;
    waiting.current = { request: opened, answers: [answer] };
    setRequest(opened);
  }, []);

  const settle = useCallback((id: number, how: 'complete' | 'cancel') => {
    const held = waiting.current;
    if (held === null || held.request.id !== id) return;
    waiting.current = null;
    setRequest(null);
    for (const answer of held.answers) answer[how]();
  }, []);

  // The session it would confirm can end while it's open (signed out from another device): there is
  // nobody left to confirm, and it would sit over sign-in. Closed as a cancel is, with nothing said.
  // Clerk says `undefined` for a moment as it changes sessions, and `null` once there is none.
  const open = request?.id;
  useEffect(() => {
    if (open === undefined || given !== undefined) return;
    return clerk.addListener(({ session }) => {
      if (session === null) settle(open, 'cancel');
    });
  }, [open, given, clerk, settle]);

  return (
    <AskContext value={ask}>
      {children}
      <ConfirmItsYouDialog
        request={request}
        verifier={verifier}
        passkeys={passkeys}
        onConfirmed={(id) => settle(id, 'complete')}
        onCancel={(id) => settle(id, 'cancel')}
        container={container}
      />
    </AskContext>
  );
}
