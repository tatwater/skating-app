import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { HazardMergeMapView, mergeMapState } from './HazardMergeMap';
import { joinMergePages } from './HazardMergesRoute';
import { HazardMergesView, type HazardMergesViewProps } from './HazardMergesView';
import { MergesTable } from './MergesTable';
import {
  CRYSTAL_LEAD,
  CURRENT,
  MASCOMA_BY_SARAH,
  MASCOMA_DONE,
  MASCOMA_OUTLINE,
  MASCOMA_RIDGE,
  MASCOMA_THIN,
  NOW,
  THIN_SHAPES,
  ZONE,
} from './mergesFixtures';
import type { MergeView } from './mergesModel';

/**
 * Hazard merges' list and page, from props: the keyboard grid, the load-ahead's key, the winter
 * picker and the tabs, the empty winter's words, and the map band's states.
 */

beforeAll(stubJsdomAnimations);

const ROWS: readonly MergeView[] = [MASCOMA_THIN, CRYSTAL_LEAD];

describe('the list', () => {
  it('moves with the arrows, Home and End, and opens on ⏎ or Space', async () => {
    const onOpen = vi.fn();
    render(
      <MergesTable
        list={{ status: 'done', rows: ROWS, pages: 1 }}
        emptyWords="None yet"
        selectedId={null}
        onOpen={onOpen}
        timeZone={ZONE}
      />,
    );
    const grid = screen.getByRole('grid', { name: 'Hazard merges' });
    grid.focus();
    fireEvent.focus(grid);
    const cursor = () => grid.querySelector('[data-cursor]')?.getAttribute('data-state');
    expect(grid.getAttribute('aria-activedescendant')).toMatch(/ma_mascoma_thin$/);
    await userEvent.keyboard('{ArrowDown}');
    expect(grid.getAttribute('aria-activedescendant')).toMatch(/ma_crystal$/);
    await userEvent.keyboard('{Home}');
    expect(grid.getAttribute('aria-activedescendant')).toMatch(/ma_mascoma_thin$/);
    await userEvent.keyboard('{End}{ArrowUp}{Enter}');
    expect(onOpen).toHaveBeenLastCalledWith(MASCOMA_THIN.actionId);
    await userEvent.keyboard('{ArrowDown} ');
    expect(onOpen).toHaveBeenLastCalledWith(CRYSTAL_LEAD.actionId);
    // ⇧⏎ is the page's; a modifier is never the grid's.
    onOpen.mockClear();
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}{Meta>}{ArrowUp}{/Meta}');
    expect(onOpen).not.toHaveBeenCalled();
    expect(cursor()).toBe('merged');
  });

  it('puts the cursor on the open merge when focus comes back, and on a press', () => {
    const onOpen = vi.fn();
    render(
      <MergesTable
        list={{ status: 'done', rows: ROWS, pages: 1 }}
        emptyWords="None yet"
        selectedId={CRYSTAL_LEAD.actionId}
        onOpen={onOpen}
      />,
    );
    const grid = screen.getByRole('grid');
    fireEvent.focus(grid);
    expect(grid.getAttribute('aria-activedescendant')).toMatch(/ma_crystal$/);
    const row = within(grid).getByText('Mascoma Lake').closest('tr') as HTMLElement;
    fireEvent.mouseDown(row);
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledWith(MASCOMA_THIN.actionId);
  });

  it('names who unmerged a row by first name, their circle the inspector’s initials', () => {
    const { container } = render(
      <MergesTable
        list={{ status: 'done', rows: [MASCOMA_BY_SARAH], pages: 1 }}
        emptyWords="None yet"
        selectedId={null}
        onOpen={() => {}}
        timeZone={ZONE}
      />,
    );
    const by = container.querySelector('[data-slot="merge-state-by"]') as HTMLElement;
    expect(by).toHaveTextContent(/^SBSarah$/);
    expect(by.querySelector('[aria-hidden="true"]')).toHaveTextContent('SB');
  });

  it('says where it stands: loading, more on its way, empty, failed', () => {
    const { container, rerender } = render(
      <MergesTable
        list={{ status: 'loading', rows: [], pages: 0 }}
        emptyWords="None yet"
        selectedId={null}
        onOpen={() => {}}
      />,
    );
    expect(container.querySelectorAll('[data-skeleton]').length).toBe(4);
    expect(container.querySelector('[data-slot="merges-end"]')).toBeNull();
    rerender(
      <MergesTable
        list={{ status: 'more', rows: ROWS, pages: 1 }}
        emptyWords="None yet"
        selectedId={null}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText('Loading more')).toBeInTheDocument();
    rerender(
      <MergesTable
        list={{ status: 'done', rows: [], pages: 2 }}
        emptyWords="None still merged"
        selectedId={null}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText('None still merged')).toBeInTheDocument();
    const grid = screen.getByRole('grid');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(grid.getAttribute('aria-activedescendant')).toBeNull();
    rerender(
      <MergesTable
        list={{ status: 'error', rows: [], pages: 0 }}
        emptyWords="None yet"
        selectedId={null}
        onOpen={() => {}}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText('The hazard merges didn’t load.')).toBeInTheDocument();
  });
});

function page(props: Partial<HazardMergesViewProps> = {}) {
  const base: HazardMergesViewProps = {
    sidebar: <nav>lanes</nav>,
    season: CURRENT,
    current: CURRENT,
    tab: null,
    onSeasonChange: () => {},
    onTabChange: () => {},
    count: { count: 2, capped: false },
    list: { status: 'done', rows: ROWS, pages: 1 },
    inspector: { kind: 'none' },
    renderMap: () => null,
    may: true,
    onUnmerge: async () => true,
    pending: false,
    onOpenItem: () => {},
    onCloseItem: () => {},
    now: NOW,
    timeZone: ZONE,
    linkFor: (path) => <a href={path}>{path}</a>,
  };
  const view = render(<HazardMergesView {...base} {...props} />, { wrapper: KeysProvider });
  return {
    ...view,
    /** The same page with some props changed (another merge opened). */
    again: (more: Partial<HazardMergesViewProps>) =>
      view.rerender(<HazardMergesView {...base} {...props} {...more} />),
  };
}

describe('the page', () => {
  it('changes tab and winter', async () => {
    const onTabChange = vi.fn();
    const onSeasonChange = vi.fn();
    page({ onTabChange, onSeasonChange });
    fireEvent.click(screen.getByRole('button', { name: 'Unmerged' }));
    expect(onTabChange).toHaveBeenLastCalledWith('unmerged');
    await userEvent.click(screen.getByRole('button', { name: 'Winter' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Winter 2024–25' }));
    expect(onSeasonChange).toHaveBeenCalledWith(2024);
  });

  it('says an empty winter in the inspector, this one and a past one', () => {
    const empty = { status: 'done' as const, rows: [], pages: 1 };
    const { unmount } = page({ list: empty });
    expect(screen.getByText('Nothing has been folded together this season')).toBeInTheDocument();
    expect(screen.getByText('None yet')).toBeInTheDocument();
    unmount();
    page({ list: empty, season: 2024 });
    expect(screen.getByText('Nothing was folded together that season')).toBeInTheDocument();
    expect(screen.getByText('None that winter')).toBeInTheDocument();
  });

  it('heads the inspector with where the hazard is: the lake, its sub-area, its town (Co43)', () => {
    const { unmount } = page({ inspector: { kind: 'item', view: MASCOMA_THIN } });
    const where = () => document.querySelector('[data-slot="merge-where"]')?.textContent;
    expect(where()).toBe('Mascoma Lake · North basin · Enfield, NH');
    unmount();
    // A past winter's says its winter last; a merge whose town is not known says none.
    const past = page({ inspector: { kind: 'item', view: MASCOMA_RIDGE } });
    expect(where()).toMatch(/^Mascoma Lake · North basin · Enfield, NH · .*2025/);
    past.unmount();
    page({ inspector: { kind: 'item', view: { ...MASCOMA_THIN, town: null } } });
    expect(where()).toBe('Mascoma Lake · North basin');
  });

  it('draws the inspector’s states, and Esc in it goes back to the list', () => {
    const { unmount } = page({ inspector: { kind: 'loading' } });
    expect(document.querySelector('[data-slot="merge-loading"]')).not.toBeNull();
    unmount();
    const retry = vi.fn();
    const failed = page({ inspector: { kind: 'failed', retry, retrying: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    failed.unmount();
    page({ inspector: { kind: 'item', view: MASCOMA_DONE } });
    const pane = document.querySelector<HTMLElement>('[data-pane="detail"]') as HTMLElement;
    const grid = screen.getByRole('grid');
    pane.focus();
    fireEvent.keyDown(pane, { key: 'Escape' });
    expect(document.activeElement).toBe(grid);
    // A key with a modifier, or a repeat, is not the way back.
    pane.focus();
    fireEvent.keyDown(pane, { key: 'Escape', metaKey: true });
    expect(document.activeElement).toBe(pane);
  });
});

describe('a send that lands once another merge is open', () => {
  it('leaves that merge’s bar open over what was typed, and its focus alone', async () => {
    let land: (ok: boolean) => void = () => {};
    const onUnmerge = vi.fn(() => new Promise<boolean>((resolve) => (land = resolve)));
    const view = page({ inspector: { kind: 'item', view: MASCOMA_THIN }, onUnmerge });
    const pane = () => document.querySelector<HTMLElement>('[data-pane="detail"]') as HTMLElement;
    fireEvent.click(within(pane()).getByRole('button', { name: /^Unmerge/ }));
    fireEvent.click(within(pane()).getAllByRole('button', { name: /^Unmerge/ })[0] as Element);
    expect(onUnmerge).toHaveBeenCalledTimes(1);
    // Another merge opened before the answer, its bar opened over a reason.
    view.again({ inspector: { kind: 'item', view: CRYSTAL_LEAD } });
    fireEvent.click(within(pane()).getByRole('button', { name: /^Unmerge/ }));
    const field = within(pane()).getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Two leads' } });
    field.focus();
    expect(document.activeElement).toBe(field);
    land(true);
    await new Promise((r) => setTimeout(r, 0));
    expect((within(pane()).getByRole('textbox') as HTMLInputElement).value).toBe('Two leads');
    expect(document.activeElement).toBe(within(pane()).getByRole('textbox'));
  });
});

describe('the map band', () => {
  const lake = { available: true as const, body: { polygon: MASCOMA_OUTLINE } as never };
  it('waits on the pins, then the lake; draws the pins alone when the lake fails', () => {
    expect(mergeMapState(MASCOMA_THIN, CURRENT, undefined, lake)).toBeUndefined();
    expect(mergeMapState(MASCOMA_THIN, CURRENT, null, lake)).toBeNull();
    expect(mergeMapState(MASCOMA_THIN, CURRENT, THIN_SHAPES, undefined)).toBeUndefined();
    const alone = mergeMapState(MASCOMA_THIN, CURRENT, THIN_SHAPES, {
      failed: true,
      pending: false,
      retry: () => {},
    });
    expect(alone && 'scene' in alone ? alone.reach : 'none').toBeNull();
    const past = mergeMapState(MASCOMA_RIDGE, CURRENT, THIN_SHAPES, lake);
    expect(past && 'legend' in past ? past.legend.at(-1)?.label : '').toBe(
      'As it was shown · one pin',
    );
    const apart = mergeMapState(MASCOMA_DONE, CURRENT, THIN_SHAPES, null);
    expect(apart && 'legend' in apart ? apart.legend.at(-1)?.label : '').toBe(
      'On the map now · two pins',
    );
  });
  it('draws its states', () => {
    const { container, rerender } = render(
      <HazardMergeMapView state={undefined} renderMap={() => <i>map</i>} />,
    );
    expect(container.querySelector('[data-slot="merge-map-loading"]')).not.toBeNull();
    rerender(<HazardMergeMapView state={null} renderMap={() => <i>map</i>} />);
    expect(container.textContent).toBe('');
  });
});

describe('the chain', () => {
  it('joins pages, each merge once, and counts the pages landed', () => {
    const p = (rows: readonly MergeView[], isDone: boolean) => ({
      rows: [...rows],
      isDone,
      continueCursor: 'c',
    });
    expect(joinMergePages(null)).toEqual({ status: 'unread', rows: [], pages: 0, failed: false });
    const joined = joinMergePages([
      p([MASCOMA_THIN], false),
      p([MASCOMA_THIN, CRYSTAL_LEAD], true),
    ]);
    expect(joined.rows.map((r) => r.actionId)).toEqual([
      MASCOMA_THIN.actionId,
      CRYSTAL_LEAD.actionId,
    ]);
    expect(joined).toMatchObject({ status: 'done', pages: 2 });
    expect(joinMergePages([p([], false), p([], false)])).toMatchObject({
      status: 'more',
      pages: 2,
    });
  });
});
