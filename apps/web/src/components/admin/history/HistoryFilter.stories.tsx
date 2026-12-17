import { BODY_HISTORY_OFFERED } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { BodyHistorySection } from '../body/frame/BodyLeftColumn';
import { BODY_NOW } from '../body/frame/bodyFixtures';
import type { HistoryAction } from '../body/frame/bodyModel';
import { filterArgs, type HistoryFilter, isFilterOn, NO_FILTER } from './historyFilter';
import { BodyHistoryControls, type HistoryControls } from './useHistoryPages';

/**
 * History's filter (board *5.4 Body | History | Filters*) in the Body console's left column: at rest,
 * open, a kind picked, nothing matching, capped with *Older*. The rows are invented sample data; the
 * filter here narrows them in hand as the server would.
 */

const DAY = 86_400_000;
const row = (
  id: string,
  daysAgo: number,
  action: HistoryAction['action'],
  targetType: HistoryAction['targetType'],
  who: string | null,
  metadata?: unknown,
): HistoryAction & { group: string; actorId: string | null } => ({
  id,
  action,
  targetType,
  targetId: 'b',
  createdAt: BODY_NOW - daysAgo * DAY,
  actor: who === null ? null : { displayName: who, username: who.toLowerCase() },
  ...(metadata !== undefined ? { metadata } : {}),
  group: '',
  actorId: who === null ? 'machine' : (who.split(' ')[0]?.toLowerCase() ?? null),
});

const ROWS = [
  { ...row('r1', 1, 'hide', 'report', 'Matt Steinberg'), group: 'record' },
  { ...row('r9', 3, 'hide', 'hazard', 'Matt Steinberg'), group: 'hazards' },
  { ...row('r10', 12, 'merge_hazards', 'hazard', null), group: 'hazards' },
  {
    ...row('r2', 60, 'set_moderator_towns', 'waterbody', 'Sarah Berman', {
      added: [{ key: 'k', name: 'Canaan' }],
      removed: [],
    }),
    group: 'names',
  },
  { ...row('r3', 73, 'create_landmark', 'bodyLandmark', null), group: 'places' },
  { ...row('r4', 78, 'edit_landmark', 'bodyLandmark', 'Teagan Atwater'), group: 'places' },
  { ...row('r5', 81, 'set_public_access', 'waterbody', 'Teagan Atwater'), group: 'access' },
  { ...row('r6', 83, 'set_curated_boost', 'waterbody', null), group: 'standing' },
  { ...row('r7', 92, 'create_sub_area', 'waterBodySubArea', 'Teagan Atwater'), group: 'places' },
  { ...row('r8', 95, 'set_lake_depth', 'waterbody', 'Sarah Berman'), group: 'data' },
];

const WHO = [
  { id: 'matt', name: 'Matt Steinberg' },
  { id: 'sarah', name: 'Sarah Berman' },
  { id: 'teagan', name: 'Teagan Atwater' },
];

function Column({
  initial,
  open = false,
  capped = false,
}: {
  initial: HistoryFilter;
  open?: boolean;
  capped?: boolean;
}) {
  const [filter, setFilter] = useState(initial);
  const [panelOpen, setPanelOpen] = useState(open);
  const on = isFilterOn(filter);
  const args = filterArgs(filter, BODY_NOW, 'UTC');
  const rows = ROWS.filter(
    (r) =>
      (args.group === undefined || r.group === args.group) &&
      (args.actor === undefined || r.actorId === args.actor) &&
      (args.from === undefined || r.createdAt >= args.from) &&
      (args.to === undefined || r.createdAt <= args.to),
  );
  const controls: HistoryControls<HistoryAction> = {
    filter,
    setFilter,
    on,
    view: { rows: capped ? rows.slice(0, 4) : rows, capped },
    total: capped ? null : ROWS.length,
    older: capped ? () => {} : null,
    olderPending: false,
    groups: BODY_HISTORY_OFFERED,
    who: { people: WHO, machine: true },
    panelOpen,
    setPanelOpen,
  };
  return (
    <div style={{ width: '21.25rem' }} className="px-gutter">
      <BodyHistoryControls.Provider value={controls as HistoryControls<unknown>}>
        <BodyHistorySection history={undefined} now={BODY_NOW} timeZone="UTC" className="" />
      </BodyHistoryControls.Provider>
    </div>
  );
}

const meta = {
  title: 'Admin/History/Filters',
  component: Column,
  globals: { surface: 'admin', mode: 'dark' },
  args: { initial: NO_FILTER },
} satisfies Meta<typeof Column>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At rest: one quiet button beside the count. */
export const AtRest: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('10 changes')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Filter' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Places' }));
    await expect(canvas.getByText('3 of 10')).toBeVisible();
    // Depth, imagery, links and sample points are Data, apart from the body's names.
    await userEvent.click(canvas.getByRole('button', { name: 'Data' }));
    await expect(canvas.getByText('1 of 10')).toBeVisible();
    // A body's hazards and their merges are offered: a pin taken down, two pins merged.
    await userEvent.click(canvas.getByRole('button', { name: 'Hazards' }));
    await expect(canvas.getByText('2 of 10')).toBeVisible();
  },
};

/** Open: what was done, when, and by whom. */
export const Open: Story = { args: { open: true } };

/** Hazards picked: the body's pins taken down and merged. */
export const Hazards: Story = { args: { initial: { ...NO_FILTER, what: 'hazards' } } };

/** Closed with a kind and a staffer on: one line says what's on, with Clear. */
export const KindAndStaffer: Story = {
  args: { initial: { ...NO_FILTER, what: 'places', who: 'teagan' } },
};

/** Nothing matches: said plainly, with the way out. */
export const NothingMatches: Story = {
  args: { initial: { ...NO_FILTER, what: 'access', when: 'last30' } },
};

/** A range of two days, the panel open. */
export const ARange: Story = {
  args: {
    open: true,
    initial: { ...NO_FILTER, when: 'range', from: '2026-09-01', to: '2026-09-30' },
  },
};

/** More than one read holds: Latest N, and Older. */
export const Capped: Story = { args: { capped: true } };

/** Light mode. */
export const OpenLight: Story = { ...Open, globals: { surface: 'admin', mode: 'light' } };
