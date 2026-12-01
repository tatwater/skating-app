import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner } from '../../../actions/useDecisionRunner';
import type { CorpusDecisionResult, DecideDuplicateArgs } from '../../corpusTypes';
import { landedOn } from '../taskItem';
import {
  type DuplicatesItem,
  type DuplicateVerb,
  landingBody,
  receiptOf,
  sideName,
} from './duplicatesModel';
import { DUPLICATE_WORDS as W } from './duplicateWords';

/**
 * **The Duplicates handler's one write** (board 4.1): `corpusDuplicates.decideDuplicate` with the
 * task and the verb — *Keep A* / *Keep B* (the merge as built, its Undo the unmerge), *Not
 * duplicates* (both flags cleared, undone by putting them back) or *Looks right* (a solo or
 * *Catalog twice* settled with nothing changed). Through the shared decision runner: a refusal is
 * one toast (D268), a landed decision the shell's receipt in the present tense with Undo on the row
 * the write answered with, never looked up. Nothing optimistic: the item's read draws what changed.
 */

/** The write, as the handler calls it (a story or a test fakes it). */
export type DuplicateServer = {
  decideDuplicate: (args: DecideDuplicateArgs) => Promise<CorpusDecisionResult>;
};

/** The mutation the handler decides through (a test holds the handler to it). */
export const DECIDE_DUPLICATE = api.corpusDuplicates.decideDuplicate;

export function useDuplicateServer(): DuplicateServer {
  const decideDuplicate = useMutation(DECIDE_DUPLICATE);
  return useMemo(() => ({ decideDuplicate }), [decideDuplicate]);
}

export function useDuplicateWrites(
  item: Pick<DuplicatesItem, 'taskId' | 'a' | 'b' | 'evidence'>,
  server: DuplicateServer,
): { decide: (verb: DuplicateVerb) => Promise<boolean>; pending: DuplicateVerb | null } {
  const { run, pending } = useDecisionRunner<DuplicateVerb>({
    itemId: item.taskId,
    subject: sideName(item.a),
  });
  const decide = useCallback(
    (verb: DuplicateVerb) =>
      run({
        act: verb,
        what: W.theDecision,
        write: async () =>
          landedOn(
            landingBody(item, verb),
            // The evidence the inspector drew (Co40): a pair refreshed since is refused, a toast.
            await server.decideDuplicate({
              taskId: item.taskId,
              verb,
              evidence: item.evidence ?? '',
            }),
          ),
        receipt: receiptOf(item, verb),
      }),
    [run, server, item],
  );
  return { decide, pending };
}
