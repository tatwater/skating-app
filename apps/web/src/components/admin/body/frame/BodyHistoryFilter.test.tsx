import { BODY_HISTORY_GROUPS, BODY_HISTORY_OFFERED } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HISTORY_WORDS, type HistoryFilter, NO_FILTER } from '../../history/historyFilter';
import { BodyHistoryControls, type HistoryControls } from '../../history/useHistoryPages';
import { stubJsdomAnimations } from '../tabs/jsdomStubs';
import { BodyHistorySection } from './BodyLeftColumn';
import { BODY_NOW } from './bodyFixtures';
import { type HistoryAction, pinWords } from './bodyModel';

/**
 * The Body console's History with its controls (board *5.4 Body | History | Filters*): the head's
 * count or *Latest N*, the quiet *Filter*, the panel, the closed filter's line with *Clear*, the empty
 * answer, *Older*. Every row is invented.
 */

beforeAll(stubJsdomAnimations);

const at = BODY_NOW - 60_000;
const ROWS: HistoryAction[] = [
  {
    id: 'p1',
    action: 'set_moderator_towns',
    targetType: 'waterbody',
    targetId: 'b',
    createdAt: at,
    actor: { displayName: 'Sarah Berman', username: 'sarah' },
    reason: 'Pinned a town',
    metadata: { added: [{ key: 'k1', name: 'Canaan' }], removed: [], reasonDefaulted: true },
  },
  {
    id: 'p2',
    action: 'set_moderator_towns',
    targetType: 'waterbody',
    targetId: 'b',
    createdAt: at - 1,
    actor: { displayName: 'Teagan Atwater', username: 'teagan' },
    reason: 'No skater there reports it',
    metadata: { added: [], removed: [{ key: 'k2', name: 'Hartford' }] },
  },
];

function controls(over: Partial<HistoryControls<HistoryAction>> = {}) {
  const value: HistoryControls<HistoryAction> = {
    filter: NO_FILTER,
    setFilter: vi.fn(),
    on: false,
    view: { rows: ROWS, capped: false },
    total: 31,
    older: null,
    olderPending: false,
    groups: BODY_HISTORY_GROUPS,
    who: { people: [{ id: 'u1', name: 'Teagan Atwater' }], machine: true },
    panelOpen: false,
    setPanelOpen: vi.fn(),
    ...over,
  };
  return value;
}

function draw(value: HistoryControls<HistoryAction>) {
  return render(
    <BodyHistoryControls.Provider value={value as HistoryControls<unknown>}>
      <BodyHistorySection history={undefined} now={BODY_NOW} timeZone="America/New_York" />
    </BodyHistoryControls.Provider>,
  );
}

describe('History, filtered', () => {
  it('at rest: the count, the quiet Filter, and a pin’s rows in words', () => {
    draw(controls({ view: { rows: ROWS, capped: false } }));
    expect(screen.getByText('2 changes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByText('Pinned the body in Canaan')).toBeInTheDocument();
    expect(screen.getByText('Unpinned the body from Hartford')).toBeInTheDocument();
    // A removal shows its reason; an add only when one was typed.
    expect(screen.getByText('No skater there reports it')).toBeInTheDocument();
    expect(screen.queryByText('Pinned a town')).toBeNull();
  });

  it('opens its panel from the button', () => {
    const setPanelOpen = vi.fn();
    const { rerender } = draw(controls({ setPanelOpen }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(setPanelOpen).toHaveBeenCalledWith(true);
    rerender(
      <BodyHistoryControls.Provider
        value={controls({ panelOpen: true }) as HistoryControls<unknown>}
      >
        <BodyHistorySection history={undefined} now={BODY_NOW} />
      </BodyHistoryControls.Provider>,
    );
    expect(screen.getByRole('group', { name: 'What' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'The machine' })).toBeInTheDocument();
    expect(screen.queryByText(HISTORY_WORDS.whoCapped)).toBeNull();
  });

  it('says under Who when the staff were read short of everyone', () => {
    draw(
      controls({
        panelOpen: true,
        who: { people: [{ id: 'u1', name: 'Teagan Atwater' }], machine: false, capped: true },
      }),
    );
    expect(screen.getByText(HISTORY_WORDS.whoCapped)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Teagan/ })).toBeInTheDocument();
  });

  it('closed with a filter on: N of M, one line saying what’s on, and Clear', () => {
    const setFilter = vi.fn();
    const filter: HistoryFilter = { ...NO_FILTER, what: 'names', who: 'u1' };
    draw(controls({ filter, on: true, setFilter, view: { rows: ROWS.slice(1), capped: false } }));
    expect(screen.getByText('1 of 31')).toBeInTheDocument();
    expect(screen.getByText('Names · by Teagan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(setFilter).toHaveBeenCalledWith(NO_FILTER);
  });

  it('nothing matches: said plainly, with the way out', () => {
    const filter: HistoryFilter = { ...NO_FILTER, what: 'access', when: 'last30' };
    draw(controls({ filter, on: true, view: { rows: [], capped: false } }));
    expect(screen.getByText('0 of 31')).toBeInTheDocument();
    expect(screen.getByText('No changes match')).toBeInTheDocument();
    expect(
      screen.getByText('No Access changes in this body’s History in the last 30 days.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear the filter' })).toBeInTheDocument();
  });

  it('nothing matches on a capped page: Older still reads on for a match', () => {
    const older = vi.fn();
    const filter: HistoryFilter = { ...NO_FILTER, what: 'access' };
    draw(controls({ filter, on: true, view: { rows: [], capped: true }, older }));
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(older).toHaveBeenCalled();
  });

  it('capped: Latest N, never a total, and Older', () => {
    const older = vi.fn();
    draw(controls({ view: { rows: ROWS, capped: true }, older }));
    expect(screen.getByText('Latest 2')).toBeInTheDocument();
    expect(screen.getByText('2 shown, newest first')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(older).toHaveBeenCalled();
  });

  it('nothing recorded with no filter on; a failed read says so in place', () => {
    const { unmount } = draw(controls({ view: { rows: [], capped: false } }));
    expect(screen.getByText('Nothing recorded')).toBeInTheDocument();
    unmount();
    draw(controls({ view: { failed: true, pending: false, retry: () => {} } }));
    expect(screen.getByText('The history couldn’t be read')).toBeInTheDocument();
  });
});

describe('a body’s hazards, posts and alerts in its History', () => {
  const content = (
    id: string,
    action: HistoryAction['action'],
    targetType: HistoryAction['targetType'],
    actor: HistoryAction['actor'],
  ): HistoryAction => ({
    id,
    action,
    targetType,
    targetId: 't',
    createdAt: at - Number(id.slice(1)),
    actor,
    reason: 'r',
  });
  const MATT = { displayName: 'Matt Steinberg', username: 'matt' };
  const PAT = { displayName: 'Pat Lee', username: 'pat' };

  it('says each in its verb’s words, the machine by no name and a person by first name', () => {
    draw(
      controls({
        view: {
          rows: [
            content('c1', 'hide', 'hazard', MATT),
            content('c2', 'merge_hazards', 'hazard', null),
            content('c3', 'erase', 'hazard', null),
            content('c4', 'author_delete', 'report', PAT),
            content('c5', 'pin_access_alert', 'accessAlert', MATT),
            content('c6', 'purge_photo', 'photo', null),
            content('c7', 'suppress_recurrence', 'hazardRecurrence', MATT),
            content('c8', 'remove', 'comment', MATT),
          ],
          capped: false,
        },
      }),
    );
    for (const words of [
      'Hid a hazard',
      'Merged hazards',
      'Erased a hazard',
      'Author deleted a report',
      'Pinned an access alert',
      'Deleted the file of a photo',
      'Suppressed a recurring hazard',
      'Removed a comment',
    ]) {
      expect(screen.getByText(words)).toBeInTheDocument();
    }
    expect(screen.getAllByText('Matt')).toHaveLength(4);
    expect(screen.getByText('Pat')).toBeInTheDocument();
    expect(screen.queryByText('Pat Lee')).toBeNull();
  });

  it('offers Hazards on a body', () => {
    draw(controls({ panelOpen: true, groups: BODY_HISTORY_OFFERED }));
    expect(screen.getByRole('button', { name: 'Hazards' })).toBeInTheDocument();
  });
});

describe('a pin write’s words', () => {
  it('names what went in and what came out; an old row keeps its verb’s label', () => {
    const row = (metadata: unknown) => ({ action: 'set_moderator_towns' as const, metadata });
    expect(
      pinWords(
        row({ added: [{ key: 'a', name: 'Hanover' }], removed: [{ key: 'b', name: null }] }),
      ),
    ).toBe('Pinned the body in Hanover and unpinned it from a town no longer loaded');
    expect(
      pinWords(
        row({
          added: [
            { key: 'a', name: 'Hanover' },
            { key: 'c', name: 'Lyme' },
          ],
          removed: [],
        }),
      ),
    ).toBe('Pinned the body in Hanover and Lyme');
    expect(pinWords(row({ moderatorTownKeys: [] }))).toBeNull();
    expect(pinWords(row({ added: [], removed: [] }))).toBeNull();
    expect(pinWords({ action: 'set_aliases', metadata: {} })).toBeNull();
  });
});
