import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner, type WriteAnswer } from '../../../actions/useDecisionRunner';
import type { UndoTarget } from '../../../shell/undo';
import type {
  DismissPlaceNameArgs,
  PlaceNameDecisionResult,
  ReopenPlaceNameArgs,
  SetPlaceNameLakeArgs,
  SetSpellingsArgs,
} from '../../corpusTypes';
import type { PlaceNameDecision } from './PlaceNamesInspector';
import { type PlaceNameItem, type PlaceNameVerb, spellingsAfter } from './placeNamesModel';
import { PLACE_NAME_WORDS as W } from './placeNameWords';

/**
 * **The Place names handler's four writes** (board 4.7): `corpusPlaceNames.setLake` with the lake
 * picked, `dismiss` with the reason, `reopen`, and `setSpellings` with the name and its aliases after
 * one change. Through the shared decision runner: a refusal is one toast (D268), a landed decision the
 * shell's receipt in the present tense, its Undo the row the write answered with (GR30's verbs, on the
 * place name), never looked up. Nothing optimistic: the item's read draws what changed.
 *
 * Today's `setLake`, `dismiss` and `reopen` answer nothing (S7 gives them `PlaceNameDecisionResult`,
 * GR30): an answer without its audit row offers no Undo rather than a guessed one.
 */

/** The writes, as the handler calls them (a story or a test fakes them). */
export type PlaceNameServer = {
  setLake: (args: SetPlaceNameLakeArgs) => Promise<unknown>;
  dismiss: (args: DismissPlaceNameArgs) => Promise<unknown>;
  reopen: (args: ReopenPlaceNameArgs) => Promise<unknown>;
  setSpellings: (args: SetSpellingsArgs) => Promise<PlaceNameDecisionResult>;
};

/** The mutations the handler decides through (a test holds the handler to them). */
export const PLACE_NAME_WRITES = {
  setLake: api.corpusPlaceNames.setLake,
  dismiss: api.corpusPlaceNames.dismiss,
  reopen: api.corpusPlaceNames.reopen,
  setSpellings: api.corpusPlaceNames.setSpellings,
} as const;

export function usePlaceNameServer(): PlaceNameServer {
  const setLake = useMutation(PLACE_NAME_WRITES.setLake);
  const dismiss = useMutation(PLACE_NAME_WRITES.dismiss);
  const reopen = useMutation(PLACE_NAME_WRITES.reopen);
  const setSpellings = useMutation(PLACE_NAME_WRITES.setSpellings);
  return useMemo(
    () => ({ setLake, dismiss, reopen, setSpellings }),
    [setLake, dismiss, reopen, setSpellings],
  );
}

/** A write's answer as the receipt's Undo reads it: its audit row and offer, or none on file. */
export function answerOf(raw: unknown): WriteAnswer | null {
  if (raw === null || typeof raw !== 'object') return null;
  const a = raw as Partial<PlaceNameDecisionResult>;
  if (typeof a.actionId !== 'string' || typeof a.undoable !== 'boolean') return null;
  return a.undoable
    ? { actionId: a.actionId, undoable: true, undoNeedsReason: a.undoNeedsReason === true }
    : { actionId: a.actionId, undoable: false };
}

/** The receipt a landed decision raises, in the present tense. */
export function receiptOf(
  item: Pick<PlaceNameItem, 'name'>,
  d: PlaceNameDecision,
): { title: string; description?: string } {
  switch (d.verb) {
    case 'setLake':
      return { title: W.receiptSet(item.name, d.lake), description: W.receiptSetDetail };
    case 'dismissPlaceName':
      return { title: W.receiptDismissed(item.name), description: W.reasons[d.reason] };
    case 'reopenPlaceName':
      return { title: W.receiptReopened(item.name) };
    case 'setSpellings':
      switch (d.change.kind) {
        case 'name':
          return {
            title: W.receiptNamed(d.change.spelling.trim()),
            description: W.receiptSpellingsDetail,
          };
        case 'remove':
          return { title: W.receiptRemoved(d.change.spelling.trim()) };
        case 'add':
          return { title: W.receiptAdded(d.change.spelling.trim()) };
      }
  }
}

export function usePlaceNameWrites(
  item: Pick<PlaceNameItem, 'id' | 'name' | 'aliases'>,
  server: PlaceNameServer,
): { decide: (d: PlaceNameDecision) => Promise<boolean>; pending: PlaceNameVerb | null } {
  const { run, pending } = useDecisionRunner<PlaceNameVerb>({
    itemId: item.id,
    subject: `“${item.name}”`,
  });
  const decide = useCallback(
    (d: PlaceNameDecision) => {
      // A spelling change that changes nothing (a blank, one already there) sends nothing.
      const spellings = d.verb === 'setSpellings' ? spellingsAfter(item, d.change) : null;
      if (d.verb === 'setSpellings' && spellings === null) return Promise.resolve(false);
      const id = item.id;
      const send = (): Promise<unknown> => {
        switch (d.verb) {
          case 'setLake':
            return server.setLake({
              id,
              waterBodyId: d.lakeId as SetPlaceNameLakeArgs['waterBodyId'],
            });
          case 'dismissPlaceName':
            return server.dismiss({ id, reason: d.reason });
          case 'reopenPlaceName':
            return server.reopen({ id });
          case 'setSpellings':
            return server.setSpellings({
              id,
              ...(spellings as { name: string; aliases: string[] }),
            });
        }
      };
      return run({
        act: d.verb,
        what: d.verb === 'setSpellings' ? W.theSpellings : W.theDecision,
        write: async () => ({
          target: { targetType: 'corpusPlaceName', targetId: id } satisfies UndoTarget,
          answer: answerOf(await send()),
        }),
        receipt: receiptOf(item, d),
      });
    },
    [run, server, item],
  );
  return { decide, pending };
}
