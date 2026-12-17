import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { Season } from '@skating/core';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import { type Landed, useDecisionRunner, type WriteAnswer } from '../../actions/useDecisionRunner';
import { lakeName, type MergeView, receiptOf } from './mergesModel';
import { MERGES_WORDS as W } from './mergesWords';

/**
 * **Hazard merges' one write** (Co2): *Unmerge* is `hazards.unmerge` on the folded pin, carrying the
 * pin it was folded into as the page read it — so a pair a colleague unmerged first (and perhaps
 * folded elsewhere since) is refused in words, never taken out of a merge nobody here looked at.
 * Through `useDecisionRunner`: a refusal is one toast naming the lake; the receipt carries Undo on
 * the unmerge's own row (re-merging takes a pin off the map, so its Undo asks why), with the audit
 * verb so the shell's Undone line says the pair is merged again.
 */

/** The write, as the page calls it (a story or a test fakes it). */
export type MergeServer = {
  unmerge: (args: {
    hazardId: Id<'hazards'>;
    survivorId: Id<'hazards'>;
    reason: string;
  }) => Promise<WriteAnswer>;
};

export const MERGE_UNMERGE = api.hazards.unmerge;

export function useMergeServer(): MergeServer {
  const unmerge = useMutation(MERGE_UNMERGE);
  return useMemo(() => ({ unmerge }), [unmerge]);
}

export function useMergeWrites(
  view: MergeView | null,
  current: Season,
  server: MergeServer,
): { unmerge: (reason: string) => Promise<boolean>; pending: boolean } {
  const { run, pending } = useDecisionRunner<'unmerge'>({
    itemId: view?.actionId ?? '',
    subject: view === null ? '' : lakeName(view),
  });
  const unmerge = useCallback(
    (reason: string): Promise<boolean> => {
      const folded = view?.folded ?? null;
      // The merge as the page read it: the kept pin's id from the row, so a kept pin erased since
      // still names the merge the folded pin is in.
      const keptId = view?.keptId ?? null;
      if (view === null || folded === null || keptId === null) return Promise.resolve(false);
      const words = receiptOf(view, current);
      return run({
        act: 'unmerge',
        what: W.notSavedWhat,
        write: async (): Promise<Landed> => {
          const answer = await server.unmerge({
            hazardId: folded.hazardId as Id<'hazards'>,
            survivorId: keptId as Id<'hazards'>,
            // The history keeps a reason on every row: a blank one is said as none given.
            reason: reason.trim() === '' ? W.noReason : reason.trim(),
          });
          // The pin unmerged is the folded one: the undo engine finds the row on it.
          return { target: { targetType: 'hazard', targetId: folded.hazardId }, answer };
        },
        receipt: { ...words, action: 'unmerge_hazards' },
      });
    },
    [view, current, run, server],
  );
  return { unmerge, pending: pending !== null };
}
