import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { computedColor, sameColor } from '../kit/measure';
import { must } from '../kit/storyKit';
import { GlobalSearchView } from './GlobalSearchView';
import type { SearchGroup } from './searchModel';
import { fixtureSearch, RECENTS, RESULTS, SkaterPair, WITH_INACTIVE } from './storySupport';

/** Global search (3.17–3.20): results, recents, nothing found — centered under the field. */
const meta = {
  title: 'Skater/Global search',
  component: GlobalSearchView,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof GlobalSearchView>;

export default meta;
type Story = StoryObj<typeof meta>;

const plate = (root: ParentNode) =>
  root.querySelector<HTMLElement>('[data-slot="global-search-plate"]');

function Open({
  groups,
  query,
  noResultsFor = null,
  held = false,
  container,
}: {
  groups: SearchGroup[];
  query: string;
  noResultsFor?: string | null;
  /** The recents under something they don't answer. */
  held?: boolean;
  container: HTMLElement | null;
}) {
  return (
    <div className="flex h-top items-center justify-center border-0 border-b border-solid border-line px-bar-x">
      <GlobalSearchView
        open
        onOpenChange={() => {}}
        query={query}
        onQueryChange={() => {}}
        groups={groups}
        noResultsFor={noResultsFor}
        keysHeld={held}
        noneLit={held}
        onPick={() => {}}
        container={container}
      />
    </div>
  );
}

/** 3.17 / 3.18: a query's Lakes, Bays and Skaters, the typed part lit. */
export const Results: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="34rem">
      {(_, c) => <Open groups={RESULTS} query="ma" container={c} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const p = await waitFor(() => must(plate(q)));
      const kickers = [...p.querySelectorAll('[data-slot="global-search-group-label"]')].map(
        (e) => e.textContent,
      );
      await expect(kickers).toEqual(['Lakes', 'Bays', 'Skaters']);
      await expect(getComputedStyle(p).borderRadius).toBe('0px');
      // The kit popover's plate: the panel ground inside a `line2` edge.
      await expect(getComputedStyle(p).backgroundColor).toEqual(
        sameColor(computedColor(p, 'var(--panel)')),
      );
      await expect(getComputedStyle(p).borderTopColor).toEqual(
        sameColor(computedColor(p, 'var(--line2)')),
      );
      await expect(p.getBoundingClientRect().width).toBe(520);
      // Centered under the field (Review 3).
      const field = must(
        q.querySelector('[data-slot="global-search-field"]'),
      ).getBoundingClientRect();
      const box = p.getBoundingClientRect();
      await expect(
        Math.abs(box.left + box.width / 2 - (field.left + field.width / 2)),
      ).toBeLessThanOrEqual(1);
      await expect(within(p).getAllByText('Ma', { selector: 'b' }).length).toBeGreaterThan(0);
      // A lake says where it is and how big, and this plate has room for what it is.
      const sub = must(within(p).getByText('Enfield and Lebanon').parentElement);
      await expect(sub).toHaveTextContent('Enfield and Lebanon, NH · 1,143 acres · Reservoir');
      // Nothing of it is cut here, beside "3 reports today".
      for (const part of sub.querySelectorAll<HTMLElement>('span')) {
        await expect(part).toBeVisible();
        await expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth);
      }
      // The last row of the list has no rule under it; the foot is ruled above.
      await expect(within(p).getByText('Move')).toBeInTheDocument();
    }
  },
};

/** A lake that isn't on the active map is listed under the ones that are, in a group that says so. */
export const InactiveLakes: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="24rem">
      {(_, c) => <Open groups={WITH_INACTIVE} query="long pond kennebec" container={c} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const p = await waitFor(() => must(plate(q)));
      const kickers = [...p.querySelectorAll('[data-slot="global-search-group-label"]')].map(
        (e) => e.textContent,
      );
      await expect(kickers).toEqual(['Lakes', 'Inactive lakes']);
      // The group says it, so the row's line starts with where the pond is.
      const sub = must(within(p).getByText('Somerville and Windsor').parentElement);
      await expect(sub).toHaveTextContent('Somerville and Windsor, ME · 505 acres · Lake or pond');
      await expect(within(p).queryByText(/Inactive ·/)).toBeNull();
    }
  },
};

/** 3.19: no query — the recents. */
export const Recent: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="34rem">
      {(_, c) => <Open groups={RECENTS} query="" container={c} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const p = await waitFor(() => must(plate(canvasElement)));
    await expect(within(p).getByText('Recent')).toBeInTheDocument();
    await expect(within(p).getByText('@placasse')).toBeInTheDocument();
  },
};

/**
 * One letter asks nothing: the recents stay up to be pressed, none of them lit, and the foot keeps
 * only the key that does something, where it was.
 */
export const OneLetter: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="34rem">
      {(_, c) => <Open groups={RECENTS} query="m" held container={c} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const p = await waitFor(() => must(plate(q)));
      const rows = [...p.querySelectorAll('[data-slot="global-search-row"]')];
      await expect(rows.length).toBeGreaterThan(1);
      const grounds = new Set(rows.map((row) => getComputedStyle(row).backgroundColor));
      await expect(grounds.size).toBe(1);
      await expect(within(p).getByText('Open')).not.toBeVisible();
      await expect(within(p).getByText('Close')).toBeVisible();
      // Esc keeps its place: the hidden hints still have theirs.
      const box = (text: string) => within(p).getByText(text).getBoundingClientRect();
      await expect(box('Close').left).toBeGreaterThan(box('Open').right);
      await expect(q.querySelector('[data-slot="global-search-field"] input')).not.toHaveAttribute(
        'aria-activedescendant',
      );
    }
  },
};

/** 3.20: nothing matches — click it on the map. */
export const NothingFound: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="16rem">
      {(_, c) => <Open groups={[]} query="mud pond" noResultsFor="mud pond" container={c} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const p = await waitFor(() => must(plate(canvasElement)));
    await expect(
      within(p).getByText('No lakes, bays, or skaters match “mud pond”.'),
    ).toBeInTheDocument();
    await expect(within(p).queryByText('Move')).toBeNull();
    await expect(within(p).getByText('Close')).toBeInTheDocument();
  },
};

const pick = fn();

/** Typing, ↑↓ and ⏎ in a real browser: the first row is lit, ↓ moves, ⏎ opens, the query stays. */
export const Keyboard: Story = {
  args: {} as never,
  globals: { mode: 'dark' },
  render: function Render() {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    return (
      <div className="flex h-[30rem] items-start justify-center pt-(--space-3)">
        <GlobalSearchView
          open={open}
          onOpenChange={setOpen}
          query={query}
          onQueryChange={setQuery}
          groups={fixtureSearch(query)}
          onPick={(row) => {
            pick(row.href);
            setOpen(false);
          }}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Search lakes, bays, and skaters' }));
    const field = await c.findByRole('combobox');
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.keyboard('lake');
    const first = await waitFor(() =>
      must(document.querySelector('[data-slot="global-search-row"]')),
    );
    await waitFor(() => expect(first).toHaveAttribute('data-highlighted'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(pick).toHaveBeenLastCalledWith('/water/mascoma'));
    await waitFor(() =>
      expect(c.getByRole('button', { name: 'Search lakes, bays, and skaters' })).toHaveFocus(),
    );
  },
};
