import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { type HolderRow, HolderRows } from './HolderRows';
import { ShareBar } from './ShareBar';

/**
 * The bodies that could take a piece of water, each with its share against the half a holder needs
 * (two kit candidates: `HolderRows`, and the `ShareBar` its rows and the list's *Held most by* draw).
 */
const meta = {
  title: 'Admin/Corpus/Candidates/HolderRows',
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { fourUp: true },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const ROWS: HolderRow[] = [
  {
    value: 'newfound',
    name: 'Newfound Lake',
    sub: '4,468 ac · touching',
    suggested: true,
    share: 0.43,
    figure: '43 %',
    kept: '48 of 112 ac',
  },
  {
    value: 'mill',
    name: 'Mill Pond',
    sub: '310 ac · not touching',
    share: 0.28,
    figure: '28 %',
    kept: '31 of 112 ac',
  },
  {
    value: 'marsh',
    name: 'Hebron Marsh',
    sub: '86 ac · touching',
    disabled: true,
    note: 'Smaller than the bay, so it can’t hold it',
    share: 0.21,
    figure: '21 %',
  },
];

const HEADS = { body: 'Body', bar: 'Half', share: 'Holds', kept: 'Keeps, clipped' };

function Picker({ readOnly = false, width = '42rem' }: { readOnly?: boolean; width?: string }) {
  const [value, setValue] = useState<string | null>('newfound');
  return (
    <div className="max-w-full p-(--space-5)" style={{ width }}>
      <HolderRows
        aria-label="Pick a body to hold the bay"
        rows={ROWS}
        value={readOnly ? null : value}
        onValueChange={setValue}
        readOnly={readOnly}
        threshold={0.5}
        heads={HEADS}
      />
    </div>
  );
}

/** The suggested holder picked; picking moves the pick; the marsh is no choice, and says why. */
export const Pick: Story = {
  render: () => <Picker />,
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const s = within(quad);
    await expect(s.getByRole('radio', { name: 'Newfound Lake' })).toBeChecked();
    await expect(s.getByText('Suggested')).toBeVisible();
    await expect(s.getByRole('radio', { name: 'Hebron Marsh' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(s.getByText('Smaller than the bay, so it can’t hold it')).toBeVisible();
    await userEvent.click(s.getByRole('radio', { name: 'Mill Pond' }));
    await expect(s.getByRole('radio', { name: 'Mill Pond' })).toBeChecked();
    // Each bar is a meter naming its share (inside a radio, whose children a reader hears as its
    // name, so it is read here by its attributes).
    const meter = must(
      quad.querySelector<HTMLElement>('[role="meter"][aria-label="Newfound Lake · 43 %"]'),
    );
    await expect(meter).toHaveAttribute('aria-valuenow', '43');
  },
};

/** Read only (a decided task): the shares, nothing picked. */
export const ReadOnly: Story = {
  render: () => <Picker readOnly />,
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    for (const r of within(quad).getAllByRole('radio')) await expect(r).not.toBeChecked();
  },
};

/** Narrow (under 36 rem): the bar and what it keeps go; the name and the figure stay. */
export const Narrow: Story = {
  render: () => <Picker width="22rem" />,
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const kept = must(quad.querySelector<HTMLElement>('[data-slot="holder-kept"]'));
    await expect(getComputedStyle(kept).display).toBe('none');
    await expect(within(quad).getByText('43 %')).toBeVisible();
  },
};

/** The share bar alone: a share against its tick, lit, and with no tick. */
export const Bars: Story = {
  render: () => (
    <div className="flex flex-col gap-(--space-3) p-(--space-5)">
      <ShareBar share={0.43} threshold={0.5} label="Newfound Lake holds 43 %" />
      <ShareBar share={0.71} threshold={0.5} label="Lake Wentworth holds 71 %" lit />
      <ShareBar share={0} threshold={0.5} label="Lake Champlain holds 0 %" />
      <ShareBar share={1.4} label="Clamped to the whole" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const meters = within(quad).getAllByRole('meter');
    await expect(meters.map((m) => m.getAttribute('aria-valuenow'))).toEqual([
      '43',
      '71',
      '0',
      '100',
    ]);
    await expect(quad.querySelectorAll('[data-slot="share-bar-tick"]')).toHaveLength(3);
  },
};
