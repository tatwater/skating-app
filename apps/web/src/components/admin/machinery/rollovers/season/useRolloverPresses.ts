import { api } from '@skating/convex/api';
import { ROLLOVER_RECURRENCE_JOB, ROLLOVER_STANDING_JOB } from '@skating/core';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';
import { said } from '../../../said';
import { type Receipt, useUndo } from '../../../shell/undo';
import type { DryRunReceipt, ResumeReceipt } from '../rolloversModel';
import { expectedTook } from './seasonModel';
import * as W from './seasonWords';

/**
 * **The two presses' one write path** (B01-8h-2; W-B), `machinery.rollovers` (admins):
 * `machineryRollovers.dryRunStanding` (*Dry run now*) and `.resumePass` (*Resume the pass*). A
 * refusal — the server's sentence (core's `ROLLOVER_REFUSALS`: July's window, a dry run or the July
 * pass still going, a dry run this week, a pass that isn't stopped; or the role's own refusal), a
 * throw, a failed send — is one toast in the server's words, wherever the operator is (D268), never
 * inline. A landing raises the receipt with no Undo (a trigger is nothing a person undoes) and
 * answers what the page moves to: the dry run's season, or the resumed pass's.
 *
 * These change real state (a dry run writes its record and reads the whole corpus; a resume restarts
 * the pass): stories and tests drive a fake server, never the mutations.
 */

/** The writes, as this path calls them (a story or a test fakes them). */
export type RolloverServer = {
  dryRunStanding: () => Promise<DryRunReceipt>;
  resumePass: () => Promise<ResumeReceipt>;
};

/** The real server: the two mutations. */
export function useRolloverServer(): RolloverServer {
  const dry = useMutation(api.machineryRollovers.dryRunStanding);
  const resume = useMutation(api.machineryRollovers.resumePass);
  return useMemo(
    () => ({ dryRunStanding: () => dry({}), resumePass: () => resume({}) }),
    [dry, resume],
  );
}

/** What the presses call: the season to show when the write landed, else `null` (its toast said why). */
export type RolloverWrites = {
  dryRun: () => Promise<number | null>;
  resume: () => Promise<number | null>;
};

export function useRolloverWrites({
  server,
  announce,
  manager,
}: {
  server: RolloverServer;
  announce: (receipt: Receipt) => Promise<void>;
  manager?: ToastManager;
}): RolloverWrites {
  const options = useMemo(() => (manager !== undefined ? { manager } : {}), [manager]);
  const dryRun = useCallback(async () => {
    const sent = await said(
      () => server.dryRunStanding(),
      (why) => ({ title: W.NOT_STARTED, description: why }),
      options,
    );
    if (!sent.landed) return null;
    void announce({
      title: W.STARTED,
      description: W.startedLine(expectedTook(sent.value.expected)),
      target: { targetType: 'cronJob', targetId: ROLLOVER_STANDING_JOB },
      undoable: false,
    }).catch(() => {});
    return sent.value.season;
  }, [server, announce, options]);
  const resume = useCallback(async () => {
    const sent = await said(
      () => server.resumePass(),
      (why) => ({ title: W.NOT_RESUMED, description: why }),
      options,
    );
    if (!sent.landed) return null;
    void announce({
      title: W.RESUMED,
      description: W.RESUMED_LINE,
      target: { targetType: 'cronJob', targetId: ROLLOVER_RECURRENCE_JOB },
      undoable: false,
    }).catch(() => {});
    return sent.value.season;
  }, [server, announce, options]);
  return useMemo(() => ({ dryRun, resume }), [dryRun, resume]);
}

/** The presses, wired: the real mutations and the console's receipts. */
export function useLiveRolloverWrites(): RolloverWrites {
  const server = useRolloverServer();
  const { announce } = useUndo();
  return useRolloverWrites({ server, announce });
}
