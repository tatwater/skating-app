import { api } from '@skating/convex/api';
import { healthTitleOf } from '@skating/core';
import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useCallback, useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';

import { said } from '../../said';
import { type Receipt, useUndo } from '../../shell/undo';
import type { HealthRunnableJob } from '../machineryTypes';
import * as H from './healthWords';

/**
 * **Machinery › Health's one write path** — *Run now* on one of Health's six
 * (`machineryHealth.runNow`, `machinery.crons`). A refusal — the server's sentence (a run already
 * going, a press already started, due within half an hour, ran a moment ago, nothing parked), a
 * throw, a failed send — is one toast naming the cron that didn't start, in the server's own words,
 * wherever the operator is (D268); never inline. A landing raises the receipt with no Undo: a trigger
 * is nothing a person would undo, and the run says who pressed it.
 *
 * Nothing optimistic: the summary moves by itself once the run is recorded.
 */

type Receipted = FunctionReturnType<typeof api.machineryHealth.runNow>;

/** The write, as this path calls it (a story or a test fakes it). */
export type HealthServer = { runNow: (args: { job: HealthRunnableJob }) => Promise<Receipted> };

/** The real server: the mutation. */
export function useHealthServer(): HealthServer {
  const runNow = useMutation(api.machineryHealth.runNow);
  return useMemo(() => ({ runNow }), [runNow]);
}

/** What the page calls: resolves whether its write landed. */
export type HealthWrites = { runNow: (job: HealthRunnableJob) => Promise<boolean> };

export function useHealthWrites({
  server,
  announce,
  manager,
}: {
  server: HealthServer;
  announce: (receipt: Receipt) => Promise<void>;
  manager?: ToastManager;
}): HealthWrites {
  const options = useMemo(() => (manager !== undefined ? { manager } : {}), [manager]);
  const runNow = useCallback(
    async (job: HealthRunnableJob) => {
      const title = healthTitleOf(job);
      const sent = await said(
        () => server.runNow({ job }),
        (why) => ({ title: H.notStartedToast(title), description: why }),
        options,
      );
      if (!sent.landed) return false;
      void announce({
        title: H.startedToast(title),
        description: H.STARTED_LINE,
        target: { targetType: 'cronJob', targetId: job },
        actionId: sent.value.actionId,
        undoNeedsReason: false,
        undoable: false,
      }).catch(() => {});
      return true;
    },
    [server, options, announce],
  );
  return useMemo(() => ({ runNow }), [runNow]);
}

/** The page's write, wired: the real mutation and the console's receipts. */
export function useLiveHealthWrites(): HealthWrites {
  const server = useHealthServer();
  const { announce } = useUndo();
  return useHealthWrites({ server, announce });
}
