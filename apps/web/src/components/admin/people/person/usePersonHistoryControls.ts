import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { PERSON_HISTORY_GROUPS } from '@skating/core';
import { useMemo, useState } from 'react';
import { viewerZone } from '@/lib/viewerZone';
import {
  type HistoryControls,
  useHistoryFilterUrl,
  useHistoryPages,
} from '../../history/useHistoryPages';
import { isFailed, type Loadable } from '../../reads/consoleReads';
import { useClockFor } from '../../reads/readArgs';
import type { ActionRow, HistoryRead } from './personModel';

/**
 * **A person's History controls** (board *5.4 Body | History | Filters*, its person half): the same
 * filter as the Body console's, in the person page's address, and its pages (`people.history` with a
 * group, range, actor and cursor). The page's own first read (`PersonPane`'s) is the unfiltered first
 * page. Who lists the staff the read rows name — the page's first read and whatever pages it holds —
 * and the machine when a row has no person on it: no index serves a person's actors.
 */
export function usePersonHistoryControls(
  userId: string,
  limit: number,
  base: Loadable<HistoryRead | null> | null,
): HistoryControls<ActionRow> | null {
  const { filter, setFilter } = useHistoryFilterUrl(PERSON_HISTORY_GROUPS, userId);
  const [panelOpen, setPanelOpen] = useState(false);
  const now = useClockFor(userId);
  const readable = base !== null;
  const args = useMemo(
    () => (readable ? { userId: userId as Id<'profiles'>, limit } : null),
    [readable, userId, limit],
  );
  const pages = useHistoryPages({
    query: api.people.history,
    args,
    base,
    rowsOf: (page) => page.rows as readonly ActionRow[],
    filter,
    setFilter,
    now,
    timeZone: viewerZone(),
    failedId: `person-history:${userId}`,
  });
  const baseRead = base === undefined || base === null || isFailed(base) ? null : base;
  const baseRows = baseRead?.rows ?? null;
  const viewRows = pages.view === undefined || isFailed(pages.view) ? null : pages.view.rows;
  const more = whoMayBeMore(pages.older !== null, pages.on, baseRead?.capped === true);
  const who = useMemo(
    () => staffOf([...(baseRows ?? []), ...(viewRows ?? [])], more),
    [baseRows, viewRows, more],
  );
  if (base === null) return null;
  return { ...pages, groups: PERSON_HISTORY_GROUPS, who, panelOpen, setPanelOpen };
}

/**
 * Whether Who may be missing someone: an *Older* page is still unread, or — under a filter, whose
 * rows name only who made the changes it keeps — the unfiltered History read short of its end, so
 * staff on its older rows were never seen, even once the filtered pages run out.
 */
export function whoMayBeMore(
  olderUnread: boolean,
  filtered: boolean,
  baseCapped: boolean,
): boolean {
  return olderUnread || (filtered && baseCapped);
}

/**
 * The staff the rows name, by name, and whether a row has no person on it (the machine's). `more`
 * when an *Older* page is still unread: it may name others, so the list is `capped`.
 */
export function staffOf(
  rows: readonly Pick<ActionRow, 'actor'>[],
  more = false,
): {
  people: { id: string; name: string; src: string | null }[];
  machine: boolean;
  capped: boolean;
} {
  const people = new Map<string, { name: string; src: string | null }>();
  let machine = false;
  for (const row of rows) {
    if (row.actor === null) machine = true;
    else {
      people.set(row.actor.userId, {
        name: row.actor.displayName ?? row.actor.username ?? 'Someone',
        src: row.actor.profileImageUrl,
      });
    }
  }
  return {
    people: [...people]
      .map(([id, who]) => ({ id, ...who }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    machine,
    capped: more,
  };
}
