import { CATALOG_COVERAGE_COMMAND, REGION_STATS_COMMAND } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { cn } from '@/lib/utils';

import { ZONE } from '../corpus/runFixtures';
import { Afterwards } from './Afterwards';
import {
  afterwardsView,
  type CellsCase,
  PAGE_NOW,
  READ_AT,
  REGION_RULE,
  type RegionCase,
} from './afterwardsFixtures';
import { afterwardsModel } from './afterwardsModel';
import { AFTER_WORDS } from './commandWords';

/**
 * Board 6.2's **Afterwards on Convex**, in its column (379 px, or a phone's 360): three lines and
 * no button — the weather cells (synced, asked and waiting, not asked for each reason, not needed),
 * catalog coverage (measured or never, its command to copy), and region stats (never run, running,
 * late, stalled, finished, failed; its command to copy). The read is the fixture's at 14:10, the
 * page's clock 14:12. Where the board draws *Sync weather cells*, *Measure catalog coverage* and
 * *Recompute region stats* as buttons, these draw the status and the command (D353).
 */

type Args = {
  cells: CellsCase;
  region: RegionCase;
  measured: boolean;
  narrow: boolean;
  open?: boolean;
  /** The deployment states no tier it can trust: no commands (D474). */
  tierUnknown?: boolean;
};

const copied: string[] = [];

function Board({ cells, region, measured, narrow, open = false, tierUnknown = false }: Args) {
  return (
    <div
      data-slot="story-afterwards"
      className={cn(
        'bg-bg p-gutter font-(family-name:--family-sans) text-fg',
        narrow ? 'w-[22.5rem]' : 'w-[calc(23.6875rem+2*var(--spacing-gutter))]',
      )}
    >
      <Afterwards
        model={afterwardsModel(
          afterwardsView(cells, region, measured, !tierUnknown),
          READ_AT,
          PAGE_NOW,
          ZONE,
          REGION_RULE,
          open,
        )}
        chartHref="#dashboard"
        onCopy={(t) => {
          copied.push(t);
          return true;
        }}
      />
    </div>
  );
}

const meta = {
  title: 'Admin/Machinery/Afterwards',
  component: Board,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { cells: 'synced', region: 'finished', measured: true, narrow: false },
} satisfies Meta<typeof Board>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** Synced after the load; catalog measured 1 Oct; region stats finished on 3 Oct. No button. */
export const Synced: Story = {
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent('Synced after this load');
    await expect(slot(canvasElement, 'after-catalog')).toHaveTextContent('Last measured');
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('5 states written');
    // The founder's ruling: nothing here is pressed but a copy.
    for (const b of within(canvasElement).getAllByRole('button')) {
      await expect(b).toHaveAccessibleName(/Copy this command|Copied/);
    }
    await expect(slot(canvasElement, 'afterwards-assist')).toHaveTextContent(AFTER_WORDS.assist);
    await expect(canvasElement.querySelector('[data-slot="after-no-command"]')).toBeNull();
  },
};

/** Each command's copy puts exactly the command. */
export const CopiesTheCommands: Story = {
  play: async ({ canvasElement }) => {
    copied.length = 0;
    const [catalog, region] = within(canvasElement).getAllByRole('button', {
      name: 'Copy this command',
    });
    await userEvent.click(must(catalog));
    await userEvent.click(must(region));
    await waitFor(() => expect(copied).toEqual([CATALOG_COVERAGE_COMMAND, REGION_STATS_COMMAND]));
  },
};

/** The load asked; the walk hasn't answered yet. Region stats running on pace. */
export const WaitingAndRunning: Story = {
  args: { cells: 'waiting', region: 'running' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent('Asked 13:40');
    await expect(slot(canvasElement, 'after-cells')).toHaveAttribute('data-tone', 'warn');
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('Running');
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('started 13:58');
  },
};

/** The load failed, so it asked for nothing; region stats late on the page's clock. */
export const NotAskedFailedAndLate: Story = {
  args: { cells: 'notAskedFailed', region: 'late' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent(
      'Not asked: the load failed',
    );
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent(AFTER_WORDS.weekly);
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('Late · 10 min quiet');
  },
};

/** The load changed no bodies; region stats stalled. */
export const NotAskedNothingAndStalled: Story = {
  args: { cells: 'notAskedNothing', region: 'stalled' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent('changed no bodies');
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('Stalled · 42 min quiet');
    await expect(slot(canvasElement, 'after-region')).toHaveAttribute('data-tone', 'bad');
  },
};

/** A kind that never moves weather cells; region stats never run; catalog never measured. */
export const NotNeededNeverRun: Story = {
  args: { cells: 'notNeeded', region: 'never', measured: false },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent(
      'Not needed after this kind of run',
    );
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent('Last walk Sun');
    await expect(slot(canvasElement, 'after-catalog')).toHaveTextContent('Never measured');
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('Never run');
    // The command is there to copy all the same.
    await expect(slot(canvasElement, 'after-region-command')).toHaveTextContent(
      REGION_STATS_COMMAND,
    );
  },
};

/** The newest recompute failed. */
export const RegionFailed: Story = {
  args: { region: 'failed' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('Failed 12:44');
    await expect(slot(canvasElement, 'after-region')).toHaveAttribute('data-tone', 'bad');
  },
};

/** The load is still running: it asks when it closes (and the page doesn't read it until then). */
export const AsksAtClose: Story = {
  args: { open: true, region: 'running' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-cells')).toHaveTextContent(
      'Asks for the sync when this load closes',
    );
    await expect(slot(canvasElement, 'after-region-command')).toHaveTextContent('about 84 MB');
    // The team is on Convex's paid plan: the note names no free plan's allowance.
    await expect(slot(canvasElement, 'after-region-command')).not.toHaveTextContent(/free plan/i);
  },
};

/** A console that can't tell which deployment it is on: the lines, no command, one line why. */
export const ConsoleUnknown: Story = {
  args: { tierUnknown: true },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'after-region')).toHaveTextContent('5 states written');
    await expect(canvasElement.querySelector('[data-slot="after-catalog-command"]')).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="after-region-command"]')).toBeNull();
    await expect(within(canvasElement).queryAllByRole('button')).toEqual([]);
    await expect(slot(canvasElement, 'after-no-command')).toHaveTextContent(
      AFTER_WORDS.consoleUnknown,
    );
  },
};

/** A phone's width: the commands wrap inside the column. */
export const Narrow: Story = {
  args: { narrow: true, cells: 'waiting', region: 'stalled' },
  play: async ({ canvasElement }) => {
    const box = slot(canvasElement, 'story-afterwards');
    await expect(box.scrollWidth).toBe(box.clientWidth);
  },
};

/** Both surfaces, both modes. */
export const FourUp: Story = {
  args: { cells: 'waiting', region: 'stalled' },
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll('[data-theme-scope] [data-slot="afterwards"]'),
    ).toHaveLength(4);
  },
};
