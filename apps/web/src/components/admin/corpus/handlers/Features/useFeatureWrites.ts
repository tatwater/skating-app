import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner, type WriteAnswer } from '../../../actions/useDecisionRunner';
import type { UndoTarget } from '../../../shell/undo';
import type { ReactivateFeatureArgs } from '../../corpusTypes';
import type { FeatureDecision } from './FeaturesInspector';
import type { FeatureItem, FeatureVerb } from './featuresModel';
import { FEATURE_WORDS as W } from './featureWords';

/**
 * **The Known features handler's two writes** (board 4.10): `bodyFeatures.demote` with the reason,
 * and `bodyFeatures.reactivate` with an optional one (GR46). Through the shared decision runner: a
 * refusal is one toast (D268), a landed decision the shell's receipt in the present tense, its Undo the
 * row the write answered with (`FeatureDecisionResult`), never looked up. Nothing optimistic: the
 * item's read draws what changed (the feature moves tabs; its row leaves this one).
 */

/** What a feature write answers: the feature, its audit row (the receipt's Undo), the offer. */
export type FeatureDecisionResult = FunctionReturnType<typeof api.bodyFeatures.demote>;
/** What `bodyFeatures.demote` is asked. */
type DemoteFeatureArgs = { bodyFeatureId: Id<'bodyFeatures'>; reason: string };

/** The writes, as the handler calls them (a story or a test fakes them). */
export type FeatureServer = {
  demote: (args: DemoteFeatureArgs) => Promise<FeatureDecisionResult>;
  reactivate: (args: ReactivateFeatureArgs) => Promise<FeatureDecisionResult>;
};

/** The mutations the handler decides through (a test holds the handler to them). */
export const FEATURE_WRITES = {
  demote: api.bodyFeatures.demote,
  reactivate: api.bodyFeatures.reactivate,
} as const;

export function useFeatureServer(): FeatureServer {
  const demote = useMutation(FEATURE_WRITES.demote);
  const reactivate = useMutation(FEATURE_WRITES.reactivate);
  return useMemo(() => ({ demote, reactivate }), [demote, reactivate]);
}

/** A write's answer as the receipt's Undo reads it: its audit row and offer, or none on file. */
export function answerOf(raw: unknown): WriteAnswer | null {
  if (raw === null || typeof raw !== 'object') return null;
  const a = raw as Partial<FeatureDecisionResult>;
  if (typeof a.actionId !== 'string' || typeof a.undoable !== 'boolean') return null;
  return a.undoable
    ? { actionId: a.actionId, undoable: true, undoNeedsReason: a.undoNeedsReason === true }
    : { actionId: a.actionId, undoable: false };
}

export function useFeatureWrites(
  item: Pick<FeatureItem, 'feature' | 'title'>,
  server: FeatureServer,
): { decide: (d: FeatureDecision) => Promise<boolean>; pending: FeatureVerb | null } {
  const { run, pending } = useDecisionRunner<FeatureVerb>({
    itemId: item.feature,
    subject: item.title,
  });
  const decide = useCallback(
    (d: FeatureDecision) => {
      const id = item.feature;
      const send = (): Promise<unknown> =>
        d.verb === 'demoteFeature'
          ? server.demote({ bodyFeatureId: id, reason: d.reason })
          : server.reactivate({
              bodyFeatureId: id,
              ...(d.reason.trim() !== '' ? { reason: d.reason.trim() } : {}),
            });
      return run({
        act: d.verb,
        what: W.theDecision,
        write: async () => ({
          target: { targetType: 'bodyFeature', targetId: id } satisfies UndoTarget,
          answer: answerOf(await send()),
        }),
        receipt: {
          title:
            d.verb === 'demoteFeature'
              ? W.receiptDemoted(item.title)
              : W.receiptReactivated(item.title),
        },
      });
    },
    [run, server, item],
  );
  return { decide, pending };
}
