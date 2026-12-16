import type { api } from '@skating/convex/api';
import { KNOWN_STATE_CODES } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { utcDayMonth } from '../../../shell/timeWords';
import * as G from './groupsWords';

/**
 * **The *Groups* tab's model** (B08-3a): the reads' shapes, the day grid (each group and the
 * unmatched row across the 14 UTC days the read covers), and the editor's draft. Pure.
 */

export type SkatingGroupRow = FunctionReturnType<typeof api.machineryGroups.groups>[number];
export type GroupMailDaysRead = FunctionReturnType<typeof api.machineryGroups.days>;
export type GroupMailDeletion = NonNullable<
  FunctionReturnType<typeof api.machineryGroups.deletion>
>;

const DAY_MS = 86_400_000;

/** One row of the day grid: a group (or the unmatched), its count each day, and its totals. */
export type DayGridRow = {
  key: string;
  name: string;
  /** The unmatched row: mail no group matched. */
  unmatched: boolean;
  test: boolean;
  active: boolean;
  cells: number[];
  total: number;
  failed: number;
  capped: number;
};

export type DayGrid = {
  /** Each column's UTC midnight, oldest first, and its label (*3 Dec*). */
  days: { at: number; label: string }[];
  rows: DayGridRow[];
  /** Nothing counted in the window, anywhere. */
  empty: boolean;
};

/**
 * The grid: one row a group, in the list's order, then the unmatched row. A counter row for a group
 * the list doesn't hold is left out (groups are never deleted, so only a read between the two can).
 */
export function dayGridOf(groups: readonly SkatingGroupRow[], read: GroupMailDaysRead): DayGrid {
  const days: DayGrid['days'] = [];
  for (let at = read.from; at <= read.to; at += DAY_MS) days.push({ at, label: utcDayMonth(at) });
  const blank = (key: string, name: string, unmatched: boolean, test = false, active = true) => ({
    key,
    name,
    unmatched,
    test,
    active,
    cells: days.map(() => 0),
    total: 0,
    failed: 0,
    capped: 0,
  });
  const rows: DayGridRow[] = groups.map((g) => blank(g.id, g.name, false, g.test, g.active));
  const unmatched = blank('unmatched', G.UNMATCHED, true);
  const byId = new Map(rows.map((r) => [r.key, r]));
  for (const r of read.rows) {
    const row = r.groupId === null ? unmatched : byId.get(r.groupId);
    const col = Math.round((r.day - read.from) / DAY_MS);
    if (row === undefined || col < 0 || col >= days.length) continue;
    row.cells[col] = (row.cells[col] ?? 0) + r.count;
    row.total += r.count;
    row.failed += r.failed;
    row.capped += r.capped;
  }
  const all = [...rows, unmatched];
  return { days, rows: all, empty: all.every((r) => r.total === 0 && r.capped === 0) };
}

// ── The editor ──────────────────────────────────────────────────────────────────────────────────

export type GroupDraft = {
  name: string;
  address: string;
  states: string[];
  test: boolean;
  active: boolean;
};

/** The editor's starting draft: the group's own fields, or a blank active group. */
export function draftOf(group: SkatingGroupRow | null): GroupDraft {
  if (group === null) return { name: '', address: '', states: [], test: false, active: true };
  return {
    name: group.name,
    address: group.address,
    states: [...group.states],
    test: group.test,
    active: group.active,
  };
}

/** Whether *Save* can be pressed: a name, an address and a state. The server checks the rest. */
export const draftReady = (d: GroupDraft): boolean =>
  d.name.trim() !== '' && d.address.trim() !== '' && d.states.length > 0;

/** The states the editor offers, in core's order. */
export const STATE_CHOICES: readonly string[] = KNOWN_STATE_CODES;

/** The deletion's line: how far it has got. */
export const deletionWords = (d: GroupMailDeletion): string =>
  d.done
    ? G.deletedAll(d.deleted)
    : d.waiting > 0
      ? G.waitingFor(d.deleted, d.waiting)
      : G.deletingSoFar(d.deleted);
