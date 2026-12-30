import { PERSON_HISTORY_GROUPS } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HISTORY_WORDS, NO_FILTER } from '../../history/historyFilter';
import { type HistoryControls, PersonHistoryControls } from '../../history/useHistoryPages';
import { stubLayout } from '../list/testLayout';
import { HistoryBlock } from './PersonFeeds';
import { NOW, ROB_HISTORY } from './personFixtures';
import type { ActionRow } from './personModel';
import { staffOf, whoMayBeMore } from './usePersonHistoryControls';

/**
 * A person's History with its controls (board *5.4 Body | History | Filters*, its person half):
 * the same *Filter*, the person's kinds, *Older*, and a filtered list that ends without the account's
 * creation. Every row is invented.
 */

beforeAll(stubLayout);

const ROWS = ROB_HISTORY.rows as ActionRow[];

function controls(over: Partial<HistoryControls<ActionRow>> = {}): HistoryControls<ActionRow> {
  return {
    filter: NO_FILTER,
    setFilter: vi.fn(),
    on: false,
    view: { rows: ROWS, capped: false },
    total: ROWS.length,
    older: null,
    olderPending: false,
    groups: PERSON_HISTORY_GROUPS,
    who: staffOf(ROWS),
    panelOpen: false,
    setPanelOpen: vi.fn(),
    ...over,
  };
}

function draw(value: HistoryControls<ActionRow>) {
  return render(
    <PersonHistoryControls.Provider value={value as HistoryControls<unknown>}>
      <HistoryBlock history={ROB_HISTORY} now={NOW} timeZone="UTC" onUndo={() => {}} />
    </PersonHistoryControls.Provider>,
  );
}

describe('a person’s History, filtered', () => {
  it('at rest: its count, the quiet Filter, the account’s creation last', () => {
    draw(controls());
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    expect(screen.getByText('Account created')).toBeInTheDocument();
  });

  it('open: the person’s own kinds', () => {
    draw(controls({ panelOpen: true }));
    for (const kind of ['Everything', 'Discipline', 'Standing', 'Role', 'The record']) {
      expect(screen.getByRole('button', { name: kind })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Places' })).toBeNull();
  });

  it('a kind picked: N of M, its line with Clear, no account creation', () => {
    const setFilter = vi.fn();
    draw(
      controls({
        filter: { ...NO_FILTER, what: 'discipline' },
        on: true,
        setFilter,
        view: { rows: ROWS.slice(0, 1), capped: false },
        total: 11,
      }),
    );
    expect(screen.getByText('1 of 11')).toBeInTheDocument();
    expect(screen.getByText('Discipline')).toBeInTheDocument();
    expect(screen.queryByText('Account created')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(setFilter).toHaveBeenCalledWith(NO_FILTER);
  });

  it('nothing matches; capped pages Older', () => {
    const { unmount } = draw(
      controls({
        filter: { ...NO_FILTER, who: 'machine' },
        on: true,
        view: { rows: [], capped: false },
      }),
    );
    expect(
      screen.getByText('No changes in this person’s History by the machine.'),
    ).toBeInTheDocument();
    unmount();
    // A capped page with no match still reads on.
    const onEmpty = vi.fn();
    const empty = draw(
      controls({
        filter: { ...NO_FILTER, who: 'machine' },
        on: true,
        view: { rows: [], capped: true },
        older: onEmpty,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(onEmpty).toHaveBeenCalled();
    empty.unmount();
    const older = vi.fn();
    draw(controls({ view: { rows: ROWS, capped: true }, older }));
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(older).toHaveBeenCalled();
    expect(screen.queryByText('Account created')).toBeNull();
  });
});

describe('who has acted on a person', () => {
  it('is the staff the rows name, sorted, and the machine for a row with no one on it', () => {
    const actor = (userId: string, displayName: string | null, username: string | null = null) => ({
      userId,
      displayName,
      username,
      profileImageUrl: null,
    });
    expect(
      staffOf([
        { actor: actor('u2', 'Sarah Berman') },
        { actor: null },
        { actor: actor('u1', null, 'teagan') },
        { actor: actor('u3', null) },
        { actor: actor('u2', 'Sarah Berman') },
      ] as never),
    ).toEqual({
      people: [
        { id: 'u2', name: 'Sarah Berman', src: null },
        { id: 'u3', name: 'Someone', src: null },
        { id: 'u1', name: 'teagan', src: null },
      ],
      machine: true,
      capped: false,
    });
  });

  it('may be missing someone while an Older page is unread, or under a filter while History reads short', () => {
    expect(whoMayBeMore(true, false, false)).toBe(true);
    // A filtered view at its end still misses staff on the unfiltered History's unread rows.
    expect(whoMayBeMore(false, true, true)).toBe(true);
    // Unfiltered and read to the end: everyone is listed, though the first page was capped.
    expect(whoMayBeMore(false, false, true)).toBe(false);
    expect(whoMayBeMore(false, true, false)).toBe(false);
  });

  it('is capped while an Older page may name more, and the panel says not everyone is listed', () => {
    expect(staffOf([], true).capped).toBe(true);
    draw(controls({ panelOpen: true, who: staffOf(ROWS, true) }));
    expect(screen.getByText(HISTORY_WORDS.whoCapped)).toBeInTheDocument();
  });
});
