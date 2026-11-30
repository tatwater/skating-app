import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { AerialBuildPageView } from '../machineryTypes';
import {
  at,
  BUILT_NOW,
  built,
  earlierTiles,
  STALLED_NOW,
  tilesFailed,
  tilesStalled,
  tilesWaiting,
  ZONE,
} from './aerialFixtures';
import { buildStateAt, stageRowsOf } from './aerialModel';
import { StagesTable } from './StagesTable';

/**
 * **The Stages table** (kit candidate): a build's four stages with what each does, its state toned
 * by meaning, when it started, how long it took and its runs. Every tone in one place — done quiet,
 * stalled red, held amber, failed red with two runs, a stage that ran before the last select dim —
 * and a row pressed to show that stage.
 */

function rowsOf(view: AerialBuildPageView, now: number) {
  const state = buildStateAt(view, now);
  const liveness = state.current === null ? ({ state: 'finished' } as const) : state.liveness;
  return stageRowsOf(state, liveness).map((r) => ({ ...r, key: r.stage }));
}

function Table({ view, now }: { view: AerialBuildPageView; now: number }) {
  const rows = rowsOf(view, now);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="w-[52rem] overflow-x-auto">
      <StagesTable rows={rows} selected={selected} onSelect={setSelected} timeZone={ZONE} />
    </div>
  );
}

const meta = {
  title: 'Admin/Machinery/Summer aerial/Stages table',
  component: Table,
  globals: { surface: 'admin', mode: 'dark' },
  args: { view: tilesStalled(), now: STALLED_NOW },
} satisfies Meta<typeof Table>;

export default meta;
type Story = StoryObj<typeof meta>;

const row = (root: HTMLElement, stage: string) =>
  must(root.querySelector<HTMLElement>(`[data-stage="${stage}"]`));

/** Tiles stalled: red, its dot red; the stages after it not started, dim. */
export const Stalled: Story = {
  play: async ({ canvasElement }) => {
    await expect(row(canvasElement, 'tiles')).toHaveAttribute('data-tone', 'bad');
    await expect(row(canvasElement, 'assemble')).toHaveTextContent('Not started');
    // A row with a run shows that stage when pressed.
    await userEvent.click(row(canvasElement, 'select'));
    await expect(row(canvasElement, 'select')).toHaveAttribute('aria-current', 'true');
    await expect(within(canvasElement).getAllByRole('row')).toHaveLength(5);
  },
};
export const StalledFourUp: Story = { name: 'Stalled · four-up', parameters: { fourUp: true } };

/** Held by a wait: amber. */
export const Waiting: Story = {
  args: { view: tilesWaiting(), now: STALLED_NOW },
  play: async ({ canvasElement }) => {
    await expect(row(canvasElement, 'tiles')).toHaveAttribute('data-tone', 'warn');
  },
};

/** Failed on its second run: red, *2 runs*. */
export const Failed: Story = {
  args: { view: tilesFailed(), now: at(18, 40) },
  play: async ({ canvasElement }) => {
    await expect(row(canvasElement, 'tiles')).toHaveTextContent('Failed');
    await expect(row(canvasElement, 'tiles')).toHaveTextContent('2 runs');
  },
};
export const FailedFourUp: Story = {
  name: 'Failed · four-up',
  args: { view: tilesFailed(), now: at(18, 40) },
  parameters: { fourUp: true },
};

/** A stage that ran before the last select: dim, never *Done*. */
export const Earlier: Story = {
  args: { view: earlierTiles(), now: at(17, 30) },
  play: async ({ canvasElement }) => {
    await expect(row(canvasElement, 'tiles')).toHaveTextContent('Ran before the last select');
    await expect(row(canvasElement, 'tiles')).toHaveAttribute('data-tone', 'dim');
  },
};

/** Built: four done, each with how long it took. */
export const Built: Story = {
  args: { view: built(), now: BUILT_NOW },
  play: async ({ canvasElement }) => {
    await expect(row(canvasElement, 'verify')).toHaveTextContent('34 m 00');
  },
};
export const BuiltFourUp: Story = {
  name: 'Built · four-up',
  args: { view: built(), now: BUILT_NOW },
  parameters: { fourUp: true },
};
