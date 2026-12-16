import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';
import { useRole } from '@/lib/useRole';
import { said } from '../../../said';
import { type Receipt, useUndo } from '../../../shell/undo';
import type { GroupDraft } from './groupsModel';
import * as G from './groupsWords';

/**
 * **The *Groups* tab's two write paths** (B08-3a), both `machinery.notifications` (admins):
 *
 * - **`save`** — `machineryGroups.saveGroup`: add a group (no `id`) or change one. A refusal (a field
 *   core refuses, an address another group has, a full list, a group that's gone) is one toast titled
 *   *Group not saved* in the server's words (D268), never inline; a landing is a receipt with no Undo
 *   (change it again to put it back), and answers `true` so the editor closes.
 * - **`deleteFrom`** — `machineryGroups.deleteMailFrom`: every archived message from one address. A
 *   refusal is a toast titled *Nothing deleted*; a landing is a receipt with no Undo (deleted is gone),
 *   on the presser's own record (the audit row's target: it names no address), and answers the
 *   deletion record's id, for the tab to read its progress.
 *
 * The stories and tests drive a fake server, never the mutations.
 */

/** The writes, as these paths call them (a story or a test fakes them). */
export type GroupsServer = {
  saveGroup: (args: GroupDraft & { id?: string }) => Promise<{ actionId: string; groupId: string }>;
  deleteMailFrom: (args: { address: string }) => Promise<{ actionId: string; deletionId: string }>;
};

/** The real server: the mutations. */
export function useGroupsServer(): GroupsServer {
  const save = useMutation(api.machineryGroups.saveGroup);
  const del = useMutation(api.machineryGroups.deleteMailFrom);
  return useMemo(
    () => ({
      saveGroup: ({ id, ...fields }) =>
        save({ ...fields, ...(id !== undefined && { id: id as Id<'skatingGroups'> }) }),
      deleteMailFrom: (args) => del(args),
    }),
    [save, del],
  );
}

export type GroupWrites = {
  /** Add (no `id`) or change a group; `true` when it landed (its toast said why when not). */
  save: (draft: GroupDraft, id?: string) => Promise<boolean>;
  /** Delete one sender's archived mail; the deletion record's id when it landed, else `null`. */
  deleteFrom: (address: string) => Promise<string | null>;
};

export function useGroupWrites({
  server,
  announce,
  userId,
  manager,
}: {
  server: GroupsServer;
  announce: (receipt: Receipt) => Promise<void>;
  /** The presser, whose own record a deletion's audit row is on. */
  userId: string | undefined;
  manager?: ToastManager;
}): GroupWrites {
  const opts = useMemo(() => (manager !== undefined ? { manager } : {}), [manager]);
  const save = useCallback(
    async (draft: GroupDraft, id?: string) => {
      const name = draft.name.trim();
      const out = await said(
        () => server.saveGroup({ ...draft, ...(id !== undefined && { id }) }),
        (why) => ({ title: G.NOT_SAVED, description: why }),
        opts,
      );
      if (!out.landed) return false;
      void announce({
        title: id === undefined ? G.added(name) : G.saved(name),
        target: { targetType: 'skatingGroup', targetId: out.value.groupId },
        actionId: out.value.actionId,
        undoable: false,
      }).catch(() => {});
      return true;
    },
    [server, announce, opts],
  );
  const deleteFrom = useCallback(
    async (address: string) => {
      const out = await said(
        () => server.deleteMailFrom({ address }),
        (why) => ({ title: G.NOT_DELETED, description: why }),
        opts,
      );
      if (!out.landed) return null;
      void announce({
        title: G.DELETING_TOAST,
        description: G.DELETING_TOAST_LINE,
        target: { targetType: 'user', targetId: userId ?? '' },
        actionId: out.value.actionId,
        undoable: false,
      }).catch(() => {});
      return out.value.deletionId;
    },
    [server, announce, userId, opts],
  );
  return useMemo(() => ({ save, deleteFrom }), [save, deleteFrom]);
}

/** The writes, wired: the real mutations and the console's receipts. */
export function useLiveGroupWrites(): GroupWrites {
  const server = useGroupsServer();
  const { announce } = useUndo();
  const { userId } = useRole();
  return useGroupWrites({ server, announce, userId });
}
