import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useCallback, useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';

import { said } from '../../said';
import { type Receipt, useUndo } from '../../shell/undo';
import type { WeatherJob } from '../weatherSearch';
import { cronLabel, REPAIR } from './weatherModel';
import * as W from './weatherWords';

/**
 * **Machinery › Weather's one write path** — *Run now* on a cron and *Repair gaps now*, each to its
 * `machineryWeather` write. A refusal — the server's (the season shut, a run already going), a
 * throw, a failed send — is one toast naming the cron that didn't start, in the server's own words,
 * wherever the operator is (D268); the caller learns only that it didn't land. A landing raises the
 * receipt with no Undo: a trigger is nothing a person would undo, and the run says who pressed it.
 *
 * - **Nothing optimistic**: the page's read moves by itself once the run begins.
 * - **The words of a refusal are never read here**: `said` reads them, into its toast.
 */

type RunNowArgs = FunctionArgs<typeof api.machineryWeather.runNow>;
type Receipted = FunctionReturnType<typeof api.machineryWeather.runNow>;

/** The two writes, as this path calls them (a story or a test fakes them). */
export type WeatherServer = {
  runNow: (args: RunNowArgs) => Promise<Receipted>;
  repairGapsNow: (args: Record<string, never>) => Promise<Receipted>;
};

/** The crons *Run now* may be sent for (the server's validator takes no other). */
export type RunnableJob = RunNowArgs['job'];

/** The real server: the two mutations. */
export function useWeatherServer(): WeatherServer {
  const runNow = useMutation(api.machineryWeather.runNow);
  const repairGapsNow = useMutation(api.machineryWeather.repairGapsNow);
  return useMemo(() => ({ runNow, repairGapsNow }), [runNow, repairGapsNow]);
}

/**
 * What the page calls: each resolves whether its write landed. `repairGapsNow` is told the cron the
 * page had selected when it was pressed (`from`): its run lands under the gap repair, so the
 * receipt says so whenever that is another cron.
 */
export type WeatherWrites = {
  runNow: (job: RunnableJob) => Promise<boolean>;
  repairGapsNow: (from?: WeatherJob) => Promise<boolean>;
};

export function useWeatherWrites({
  server,
  announce,
  manager,
}: {
  server: WeatherServer;
  announce: (receipt: Receipt) => Promise<void>;
  manager?: ToastManager;
}): WeatherWrites {
  const options = useMemo(() => (manager !== undefined ? { manager } : {}), [manager]);
  const receipt = useCallback(
    (job: WeatherJob, actionId: string, from: WeatherJob = job) => {
      void announce({
        title: W.startedToast(cronLabel(job)),
        description: from === job ? W.STARTED_LINE : W.startedElsewhere(cronLabel(job)),
        target: { targetType: 'cronJob', targetId: job },
        actionId,
        undoNeedsReason: false,
        undoable: false,
      }).catch(() => {});
    },
    [announce],
  );

  const runNow = useCallback(
    async (job: RunnableJob) => {
      const sent = await said(
        () => server.runNow({ job }),
        (why) => ({ title: W.notStartedToast(cronLabel(job)), description: why }),
        options,
      );
      if (!sent.landed) return false;
      receipt(job, sent.value.actionId);
      return true;
    },
    [server, options, receipt],
  );

  const repairGapsNow = useCallback(
    async (from: WeatherJob = REPAIR) => {
      const sent = await said(
        () => server.repairGapsNow({}),
        (why) => ({ title: W.notStartedToast(cronLabel(REPAIR)), description: why }),
        options,
      );
      if (!sent.landed) return false;
      receipt(REPAIR, sent.value.actionId, from);
      return true;
    },
    [server, options, receipt],
  );

  return useMemo(() => ({ runNow, repairGapsNow }), [runNow, repairGapsNow]);
}

/** The page's writes, wired: the real mutations and the console's receipts. */
export function useLiveWeatherWrites(): WeatherWrites {
  const server = useWeatherServer();
  const { announce } = useUndo();
  return useWeatherWrites({ server, announce });
}
