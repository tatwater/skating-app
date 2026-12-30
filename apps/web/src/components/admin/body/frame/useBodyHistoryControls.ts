import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { BODY_HISTORY_OFFERED } from '@skating/core';
import { useMemo, useState } from 'react';
import { useRole } from '@/lib/useRole';
import { viewerZone } from '@/lib/viewerZone';
import {
  type HistoryControls,
  useHistoryFilterUrl,
  useHistoryPages,
} from '../../history/useHistoryPages';
import { isFailed, read, useConsoleReads } from '../../reads/consoleReads';
import { ID_SHAPE, useClockFor } from '../../reads/readArgs';
import type { HistoryAction } from './bodyModel';
import { HISTORY_LIMIT } from './useBodyConsole';

/**
 * **The Body console's History controls** (board *5.4 Body | History | Filters*): the filter from the
 * page's address, the pages it reads (`bodyConsole.history` with its group, range, actor and cursor),
 * and the Who row's staff (`bodyConsole.historyActors`, read only once the panel opens or a staffer is
 * the filter). The frame's own first read (`useBodyConsole`'s) is the unfiltered first page — the same
 * function and arguments, so one subscription.
 */
export function useBodyHistoryControls(bodyId: string): HistoryControls<HistoryAction> | null {
  const { can } = useRole();
  const audit = can('audit.read') && ID_SHAPE.test(bodyId);
  const waterBodyId = bodyId as Id<'waterBodies'>;
  const { filter, setFilter } = useHistoryFilterUrl(BODY_HISTORY_OFFERED, bodyId);
  const [panelOpen, setPanelOpen] = useState(false);
  const now = useClockFor(bodyId);
  const args = useMemo(
    () => (audit ? { waterBodyId, limit: HISTORY_LIMIT } : null),
    [audit, waterBodyId],
  );
  const wantWho = audit && (panelOpen || filter.who !== null);
  const r = useConsoleReads({
    base: args === null ? null : read(api.bodyConsole.history, args),
    who: wantWho ? read(api.bodyConsole.historyActors, { waterBodyId }) : null,
  });
  const pages = useHistoryPages({
    query: api.bodyConsole.history,
    args,
    base: args === null ? null : r.base,
    rowsOf: (page) => page.entries as readonly HistoryAction[],
    filter,
    setFilter,
    now,
    timeZone: viewerZone(),
    failedId: `body-history:${bodyId}`,
  });
  const who = r.who === undefined || r.who === null || isFailed(r.who) ? null : r.who;
  const people = useMemo(
    () =>
      (who?.people ?? []).map((p) => ({
        id: p.userId as string,
        name: p.displayName,
        src: p.profileImageUrl ?? null,
      })),
    [who],
  );
  if (!audit) return null;
  return {
    ...pages,
    groups: BODY_HISTORY_OFFERED,
    who: { people, machine: who?.machine ?? false, capped: who?.capped === true },
    panelOpen,
    setPanelOpen,
  };
}
