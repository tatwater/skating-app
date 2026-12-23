import { api } from '@skating/convex/api';
import type { WatchMakerId } from '@skating/core';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useWatchConnection, type WatchView } from '@/lib/watchConnection';
import { WATCH_ROW_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { toast } from '../../kit/toast';
import type { WatchRowProps } from './ReportingSection';

/** A refusal the server threw in a person's words (the gate's, "not available yet"). */
function refusalWords(error: unknown): string | null {
  return error instanceof ConvexError && typeof error.data === 'string' ? error.data : null;
}

/** How long *Continue* stays held once we've left for the maker: they may choose to stay instead. */
const LEAVE_MS = 5000;

/**
 * A watch maker's Settings row, wired (B09 §8): its connection, *Continue* starting the connect
 * (`connections.begin`, then off to the maker's sign-in), and *Disconnect*. Every refusal and
 * failure is a toast (D268); a disconnect that went through says so too.
 *
 * Closing the explainer (`onCancel`) or the page calls off a connect that hasn't left yet: nobody is
 * sent to the maker after *Not now*.
 *
 * An invitee is offered *Connect* even before the maker's sign-in is wired on this deployment
 * (`available: false`): the explainer reads the same, and *Continue* says it isn't available yet
 * in the server's words. Only invitees see the row, and the list ships empty.
 */
export function useWatchRow(
  provider: WatchMakerId,
  leaving: boolean,
  go: (url: string) => void = (url) => window.location.assign(url),
): { row: WatchRowProps; view: WatchView; loading: boolean } {
  const { view, loading } = useWatchConnection(provider);
  const begin = useMutation(api.connections.begin);
  const disconnect = useMutation(api.connections.disconnect);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const copy = WATCH_SCREEN_COPY[provider];

  /** The connect under way; one called off, or left behind, no longer matches it. */
  const attempt = useRef(0);
  const callOff = useCallback(() => {
    attempt.current += 1;
    setConnecting(false);
  }, []);
  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );

  // Back from the maker's sign-in into a page the browser kept: Continue is pressable again.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setConnecting(false);
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  return {
    view,
    loading,
    row: {
      provider,
      view,
      canConnect: !leaving && !loading,
      connecting,
      disconnecting,
      onContinue: () => {
        attempt.current += 1;
        const mine = attempt.current;
        const current = () => attempt.current === mine;
        setConnecting(true);
        begin({ provider })
          .then(({ authorizeUrl }) => {
            if (!current()) return;
            go(authorizeUrl);
            // Still here (they stayed when the browser asked, or it never left): pressable again.
            setTimeout(() => {
              if (current()) setConnecting(false);
            }, LEAVE_MS);
          })
          .catch((error: unknown) => {
            if (!current()) return;
            toast({ title: refusalWords(error) ?? WATCH_ROW_WORDS.beginFailed, tone: 'bad' });
            setConnecting(false);
          });
      },
      onCancel: callOff,
      onDisconnect: async () => {
        setDisconnecting(true);
        try {
          await disconnect({ provider });
          toast({ title: `${copy.appPlain} is disconnected`, tone: 'lit' });
          return true;
        } catch (error) {
          toast({ title: refusalWords(error) ?? WATCH_ROW_WORDS.disconnectFailed, tone: 'bad' });
          return false;
        } finally {
          setDisconnecting(false);
        }
      },
    },
  };
}
