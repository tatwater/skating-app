import { api } from '@skating/convex/api';
import { useAction } from 'convex/react';
import { useCallback, useMemo, useState } from 'react';

import type { ToastManager } from '@/components/kit/toast';
import { said } from '../said';
import * as W from './refreshWords';

/**
 * **The Refresh press's one write path**: `devRefresh.start` (any staff member, dev only). A
 * refusal — off dev, no token, one already going, GitHub not taking it, a throw, a failed send — is
 * one toast titled *Refresh not started*, in the server's own words, wherever the operator is;
 * never inline. A landing needs no toast of its own: the page's read follows the new run.
 *
 * The stories and tests drive a fake server, never the action.
 */

/** The start, as this path calls it (a story or a test fakes it). */
export type RefreshServer = { start: () => Promise<unknown> };

/** The real server: the action. */
export function useRefreshServer(): RefreshServer {
  const act = useAction(api.devRefresh.start);
  return useMemo(() => ({ start: () => act({}) }), [act]);
}

/** The press: `start` to call, `starting` while it is out. */
export function useRefreshStart(
  server: RefreshServer,
  manager?: ToastManager,
): { start: () => Promise<boolean>; starting: boolean } {
  const [starting, setStarting] = useState(false);
  const start = useCallback(async () => {
    setStarting(true);
    try {
      const sent = await said(
        () => server.start(),
        (why) => ({ title: W.NOT_STARTED, description: why }),
        manager !== undefined ? { manager } : {},
      );
      return sent.landed;
    } finally {
      setStarting(false);
    }
  }, [server, manager]);
  return { start, starting };
}
