import { type ReactNode, useLayoutEffect, useRef } from 'react';

import {
  type LaneDress,
  type LaneGroup,
  type LaneGroupCollapse,
  Lanes,
} from '@/components/kit/lanes';

import { type Count, countText } from '../overview/overviewModel';

/**
 * **The one Corpus sidebar** — the task lanes and the library's, in groups (*Tasks*, *Views*,
 * *Standing*: the order is the lanes' own, as data), each with its count: the kit's `Lanes`, mounted
 * as it stands. A count no read gives is absent, never a zero; a lane with nothing in it is dim,
 * still a lane you can open. No tooltips: this is navigation.
 *
 * **A group's shape** (B01-7d, {@link SidebarGroupShape}): a group is plain unless the caller shapes
 * it by its kicker — the Pre-Season Pass's, by the season's pass (`passVisibility`): **dressed**
 * (the kit's bracketed card, its meter and line in its `foot`) is drawn **first** while the pass
 * waits on a person; **collapsed** (one plain line, the caller's open state and its short summary)
 * is drawn at the **foot**, below *Standing*, once it is done or ended — and back at the top as the
 * card on a reopen (D302, amended). A hidden pass is no group at all: the caller leaves its lanes
 * out. The three groups that exist are plain, and draw exactly as before.
 *
 * Routing is the caller's: `onSelect` hears the lane's id, and the route opens it fresh.
 */

export type SidebarLane = {
  id: string;
  group: string;
  label: string;
  /** The lane's count, when a read gives one. */
  count: Count | null;
};

/**
 * **How a sidebar group is drawn** (B01-7d), handed through to the kit's group:
 *
 * - `plain` — a kicker over its lanes, in its first lane's place (every group but the pass's);
 * - `dressed` — set apart (`dress`: the pass's bracketed card) with its own `foot` under its lanes
 *   (the meter and its line: *3 of 10 decided*, *Being computed*, a red *Not computed — see
 *   Machinery*), and drawn **first**;
 * - `collapsed` — folded to one line (`collapsible`: the caller's open state, the URL's or storage's
 *   keeping, and its summary — FQ5 (c): the date alone, *14 Sep*; *No tasks*; *Ended*), never
 *   dressed and with no foot, drawn **last**, at the sidebar's foot. `long` is the summary's long
 *   form (*Done 14 Sep*, *Nothing to decide*, *Ended with 3 undecided*): the line's accessible name
 *   says it with the kicker, so a reader hears the whole of what the short word stands for.
 */
export type SidebarGroupShape =
  | { kind: 'plain' }
  | { kind: 'dressed'; dress: LaneDress; foot?: ReactNode }
  | { kind: 'collapsed'; collapsible: LaneGroupCollapse; long?: string };

/** A group as the sidebar draws it: its kicker, its lanes in order, and its shape. */
export type SidebarGroup = { label: string; lanes: SidebarLane[]; shape: SidebarGroupShape };

export type CorpusLanesProps = {
  /** Every lane, in the sidebar's order; groups follow their first lane's place. */
  lanes: readonly SidebarLane[];
  /**
   * Each group's shape, by its kicker (B01-7d): a group named here is dressed and drawn first, or
   * collapsed and drawn last; every other group is plain, in its place.
   */
  groupShapes?: Readonly<Partial<Record<string, SidebarGroupShape>>>;
  /** The lane on screen. */
  selected: string;
  onSelect: (id: string) => void;
  /** The counts' failure note, at the lanes' foot (a block the one-line status bar would clip). */
  countsNote?: ReactNode;
};

const PLAIN: SidebarGroupShape = { kind: 'plain' };

/** Where a shape puts its group: dressed first, plain in place, collapsed at the foot (D302). */
const PLACE: Record<SidebarGroupShape['kind'], number> = { dressed: 0, plain: 1, collapsed: 2 };

/**
 * The lanes grouped as the sidebar draws them: groups in their first lane's order, each with its
 * shape (`plain` unless `shapes` names it), then placed by shape — a dressed group first, a
 * collapsed one last, the rest where they were (a stable sort).
 */
export function sidebarGroups(
  lanes: readonly SidebarLane[],
  shapes: Readonly<Partial<Record<string, SidebarGroupShape>>> = {},
): SidebarGroup[] {
  const groups: SidebarGroup[] = [];
  for (const l of lanes) {
    const group = groups.find((g) => g.label === l.group);
    if (group) group.lanes.push(l);
    else groups.push({ label: l.group, lanes: [l], shape: shapes[l.group] ?? PLAIN });
  }
  return groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => PLACE[a.g.shape.kind] - PLACE[b.g.shape.kind] || a.i - b.i)
    .map(({ g }) => g);
}

/** A sidebar group as the kit's: its lanes' counts and dimness, and its shape passed through. */
function kitGroup(group: SidebarGroup): LaneGroup {
  const lanes = group.lanes.map((l) => ({
    id: l.id,
    label: l.label,
    ...(l.count !== null && { count: countText(l.count) }),
    ...(l.count !== null && l.count.count === 0 && !l.count.capped && { dim: true }),
  }));
  switch (group.shape.kind) {
    case 'plain':
      return { label: group.label, lanes };
    case 'dressed':
      return {
        label: group.label,
        lanes,
        dress: group.shape.dress,
        ...(group.shape.foot !== undefined && { foot: group.shape.foot }),
      };
    case 'collapsed':
      return { label: group.label, lanes, collapsible: group.shape.collapsible };
  }
}

/**
 * **The collapsed line's accessible name** (B01-7d, FQ5 (c)): the kicker and the long form (*Pre-Season
 * Pass: Nothing to decide*), so the short word beside the kicker never stands alone for a reader —
 * unless the line holds the chosen lane, when its word is that lane's name and the line's own text
 * says it. The kit's line takes no name of its own yet (`LaneGroupCollapse` has `summary` only: a kit
 * seam is asked for), so the name is set on the line the kit draws, after it draws it.
 */
function useLineNames(nav: { current: HTMLElement | null }, groups: readonly SidebarGroup[]): void {
  useLayoutEffect(() => {
    const root = nav.current;
    if (root === null) return;
    for (const line of root.querySelectorAll<HTMLElement>('[data-slot="lanes-line"]')) {
      const kicker = line.querySelector('[id]')?.textContent ?? '';
      const group = groups.find((g) => g.label === kicker);
      const long =
        group?.shape.kind === 'collapsed' && line.dataset.holdsSelected === undefined
          ? group.shape.long
          : undefined;
      if (long === undefined) line.removeAttribute('aria-label');
      else line.setAttribute('aria-label', `${kicker}: ${long}`);
    }
    // `groups` is drawn anew each render, so this runs after each: a choice that moves which line
    // holds the chosen lane (the kit's `data-holds-selected`) is read as it lands.
  }, [nav, groups]);
}

export function CorpusLanes({
  lanes,
  groupShapes,
  selected,
  onSelect,
  countsNote,
}: CorpusLanesProps) {
  const nav = useRef<HTMLElement>(null);
  const groups = sidebarGroups(lanes, groupShapes);
  useLineNames(nav, groups);
  return (
    <>
      <Lanes
        ref={nav}
        label="Corpus"
        selected={selected}
        onSelect={(id) => {
          // The lane on screen again keeps its place; another lane opens fresh.
          if (id !== selected) onSelect(id);
        }}
        groups={groups.map(kitGroup)}
      />
      {countsNote}
    </>
  );
}
