import { api } from '@skating/convex/api';
import type { WatchMakerId } from '@skating/core';
import { useAction, useConvexAuth } from 'convex/react';
import { useEffect, useRef } from 'react';
import { callbackToast, WATCH_SCREEN_COPY, type WatchConnectFailure } from '@/lib/watchWords';
import { CellLoader } from '../../kit/meter';
import { toast } from '../../kit/toast';

/** Where every outcome returns: Settings' connected accounts. */
export const WATCH_CALLBACK_RETURN = '/settings/reporting';

/** What the maker's redirect carried, read from its address. */
export type CallbackParams =
  | { kind: 'code'; state: string; code: string }
  | { kind: 'declined' }
  | { kind: 'broken' };

/**
 * The maker's answer in the address (OAuth 2.0's own words, RFC 6749 §4.1.2): a `code` with the
 * `state` we minted, or an `error` — `access_denied` when the person said no, anything else when
 * the maker couldn't ask. Anything else is a broken return.
 */
export function readCallbackParams(search: string): CallbackParams {
  const q = new URLSearchParams(search);
  const error = q.get('error');
  if (error === 'access_denied') return { kind: 'declined' };
  if (error !== null) return { kind: 'broken' };
  const state = q.get('state');
  const code = q.get('code');
  if (!state || !code) return { kind: 'broken' };
  return { kind: 'code', state, code };
}

/** What finishing a connect answered, as `connections.complete` returns it. */
export type CompleteAnswer =
  | { ok: true }
  | { ok: false; reason: WatchConnectFailure; words?: string | undefined };

/**
 * **Where a maker's sign-in returns** (B09 §8): `/<maker>/callback`, outside the skater shell. It
 * finishes the connect **as the signed-in person** (`connections.complete`, which takes the state
 * only from the person who minted it, so a sign-in someone else began never lands on this account),
 * then goes back to Settings with a toast for whatever happened: connected, said no, the sign-in
 * didn't finish, refused, failed, or not signed in to Gli in this browser.
 *
 * A page with no state of its own to show: a loader while it works, then the toast and Settings.
 */
export function WatchCallback({
  provider,
  navigate,
}: {
  provider: WatchMakerId;
  /** Off to Settings, replacing this page in history (a Back never lands on a spent code). */
  navigate: (href: string) => void;
}) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const complete = useAction(api.connections.complete);
  const ran = useRef(false);
  const copy = WATCH_SCREEN_COPY[provider];

  useEffect(() => {
    if (ran.current || isLoading) return;
    ran.current = true;
    const done = (answer: Parameters<typeof callbackToast>[1]) => {
      const said = callbackToast(copy, answer);
      toast({
        title: said.title,
        ...(said.description !== undefined ? { description: said.description } : {}),
        tone: said.tone,
      });
      navigate(WATCH_CALLBACK_RETURN);
    };
    if (!isAuthenticated) {
      done({ ok: false, reason: 'signedOut' });
      return;
    }
    const params = readCallbackParams(window.location.search);
    if (params.kind === 'declined') {
      done({ ok: false, reason: 'declined' });
      return;
    }
    if (params.kind === 'broken') {
      done({ ok: false, reason: 'failed' });
      return;
    }
    complete({ provider, state: params.state, code: params.code })
      .then((answer: CompleteAnswer) => done(answer))
      .catch(() => done({ ok: false, reason: 'failed' }));
  }, [isLoading, isAuthenticated, complete, copy, navigate, provider]);

  return (
    <main
      data-surface="skater"
      className="flex min-h-(--app-h) items-center justify-center bg-bg font-(family-name:--family-sans) text-fg"
    >
      <CellLoader label={`Connecting ${copy.appPlain}`} />
    </main>
  );
}
