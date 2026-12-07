import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ThemePair } from '../../../.storybook/theme';
import { Pager } from './pager';
import { must } from './storyKit';

/**
 * The pager under a list read a page at a time — dark and light, at a list's width and a phone's.
 * Its states: a middle page, each end, one page (no buttons), and counts in the thousands.
 */

const meta = {
  title: 'Kit/Pager',
  component: Pager,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  args: { 'aria-label': 'The list’s pages', page: 2, pages: 9, onPage: fn() },
} satisfies Meta<typeof Pager>;

export default meta;
type Story = StoryObj<typeof meta>;

const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];

/** A pager that keeps its own page, so a press moves it as a list would. */
function Live({ pages, start = 0 }: { pages: number; start?: number }) {
  const [page, setPage] = useState(start);
  return <Pager aria-label="The list’s pages" page={page} pages={pages} onPage={setPage} />;
}

/** Every state, each in its own row: a middle page, the first, the last, one page, thousands. */
const STATES = [
  { key: 'middle', page: 2, pages: 9 },
  { key: 'first', page: 0, pages: 9 },
  { key: 'last', page: 8, pages: 9 },
  { key: 'single', page: 0, pages: 1 },
  { key: 'thousands', page: 1_233, pages: 40_000 },
] as const;

export const States: Story = {
  render: (args) => (
    <ThemePair surface="admin" columns="lg" heading>
      {() => (
        <div className="flex flex-col gap-(--space-5)">
          {STATES.map((s) => (
            <div key={s.key} data-state={s.key}>
              <Pager {...args} page={s.page} pages={s.pages} />
            </div>
          ))}
        </div>
      )}
    </ThemePair>
  ),
  play: async ({ canvasElement }) => {
    await expect(quads(canvasElement)).toHaveLength(2);
    for (const q of quads(canvasElement)) {
      const state = (k: string) => must(q.querySelector<HTMLElement>(`[data-state="${k}"]`));
      const buttons = (k: string) => within(state(k)).queryAllByRole('button');
      await expect(buttons('single')).toHaveLength(0);
      await expect(state('single')).toHaveTextContent('Page 1 of 1');
      await expect(state('thousands')).toHaveTextContent('Page 1,234 of 40,000');
      const first = buttons('first');
      await expect(first.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
        true,
        true,
        false,
        false,
      ]);
      const last = buttons('last');
      await expect(last.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
        false,
        false,
        true,
        true,
      ]);
    }
  },
};

/** A press moves the page and the line says where it landed. */
export const Pressed: Story = {
  render: () => (
    <ThemePair surface="admin" columns="lg" heading>
      {() => <Live pages={66} />}
    </ThemePair>
  ),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    const pageOf = () => must(q.querySelector('[data-slot="pager-page-of"]')).textContent;
    await userEvent.click(within(q).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(pageOf()).toBe('Page 2 of 66'));
    await userEvent.click(within(q).getByRole('button', { name: 'Last' }));
    await waitFor(() => expect(pageOf()).toBe('Page 66 of 66'));
    await userEvent.click(within(q).getByRole('button', { name: 'First' }));
    await waitFor(() => expect(pageOf()).toBe('Page 1 of 66'));
  },
};

/** At a phone's 328 px a long count wraps the row onto two lines; nothing runs out sideways. */
export const Phone: Story = {
  render: (args) => (
    <ThemePair surface="admin" columns="one" heading>
      {() => (
        <div data-slot="phone" style={{ width: 328 }}>
          <Pager {...args} page={1_233} pages={40_000} />
        </div>
      )}
    </ThemePair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const box = must(q.querySelector<HTMLElement>('[data-slot="phone"]'));
      await waitFor(() => expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth));
    }
  },
};
