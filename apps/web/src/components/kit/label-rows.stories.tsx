import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { LabelRows } from './label-rows';
import { computedColor, sameColor } from './measure';

/** Label rows (the record sheet's *If overturned*, 8.7). */
const meta = {
  title: 'Kit/LabelRows',
  component: LabelRows,
  globals: { surface: 'admin', mode: 'dark' },
  args: {
    rows: [
      { label: 'Record', value: 'The decision comes off Rob’s record' },
      { label: 'Comment', value: 'Stays deleted · it never comes back' },
      { label: 'Erased', value: 'Sun 25 Oct · 30 days after Rob deleted it' },
    ],
  },
  decorators: [(Story) => <div className="w-[36rem]">{Story()}</div>],
} satisfies Meta<typeof LabelRows>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const terms = within(canvasElement).getAllByRole('term');
    await expect(terms.map((t) => t.textContent)).toEqual(['Record', 'Comment', 'Erased']);
    // The labels share one column: every value starts at the same left edge.
    const values = within(canvasElement).getAllByRole('definition');
    const lefts = values.map((v) => Math.round(v.getBoundingClientRect().left));
    await expect(new Set(lefts).size).toBe(1);
  },
};

/**
 * The wide label column (Rollovers' notes and gates): the boards' 124 px beside the text, and on a
 * phone each label over its text, the text the pane's whole width.
 */
export const WideLabelColumn: Story = {
  args: {
    labelColumn: 'wide',
    rows: [
      { label: 'Recurrence', value: 'Runs after the standing pass, on the same pages' },
      { label: 'Coming back', value: 'A body a skater reports on comes back the next day' },
    ],
  },
  play: async ({ canvasElement }) => {
    const list = canvasElement.querySelector<HTMLElement>('[data-slot="label-rows"]');
    await expect(list).toHaveAttribute('data-label-column', 'wide');
    const rows = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="label-row"]')];
    await expect(rows).toHaveLength(2);
    // `sm` is the page's breakpoint (40rem): past it two columns, the first 124 px; under it one.
    const wide = window.matchMedia('(min-width: 40rem)').matches;
    for (const row of rows) {
      const [term, value] = [...row.children] as HTMLElement[];
      const tracks = getComputedStyle(row).gridTemplateColumns.split(' ');
      const t = (term as HTMLElement).getBoundingClientRect();
      const v = (value as HTMLElement).getBoundingClientRect();
      if (wide) {
        await expect(tracks).toHaveLength(2);
        await expect(tracks[0]).toBe('124px');
        await expect(Math.round(v.top)).toBe(Math.round(t.top));
      } else {
        await expect(tracks).toHaveLength(1);
        // The label over its text, the text the row's whole width.
        await expect(v.top).toBeGreaterThanOrEqual(t.bottom);
        await expect(Math.round(v.width)).toBe(Math.round(row.getBoundingClientRect().width));
      }
    }
  },
};

/** The default column is the boards' 76 px, at every width. */
export const StandardLabelColumn: Story = {
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="label-rows"]')).toHaveAttribute(
      'data-label-column',
      'standard',
    );
    for (const row of canvasElement.querySelectorAll<HTMLElement>('[data-slot="label-row"]')) {
      await expect(getComputedStyle(row).gridTemplateColumns.split(' ')[0]).toBe('76px');
    }
  },
};

/** All four surface × mode maps: the label's ink and the value's follow each map's tokens. */
export const FourUp: Story = {
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      const [term] = within(q).getAllByRole('term');
      const [value] = within(q).getAllByRole('definition');
      await expect(getComputedStyle(term as HTMLElement).color).toEqual(
        sameColor(computedColor(q, 'var(--fg3)')),
      );
      await expect(getComputedStyle(value as HTMLElement).color).toEqual(
        sameColor(computedColor(q, 'var(--fg2)')),
      );
    }
  },
};
