import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/kit/toast';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../body/tabs/jsdomStubs';
import { FAILED_READ } from '../reads/readFailureFixtures';
import { UndoProvider } from '../shell/undo';
import { ALERT_ITEM } from './handlers/Flag/flagFixtures';
import { ALL_OPEN_ROWS, LANES } from './list/inboxFixtures';
import type { InboxLanesView } from './list/inboxTypes';
import {
  argSets,
  asRole,
  harness as h,
  installInboxRouteMocks,
  lastArgs,
  must,
  resetHarness,
} from './testing/routeHarness';
import { ITEM_FAILED } from './words/inboxWords';

/**
 * **The route and the view together** (Greptile on #171, round 1): what the wiring does, where the
 * pieces' own tests couldn't see it — through the shared harness (`testing/routeHarness`), which
 * stands in only the router, the role and the read layer and records every read's arguments.
 */

// A handler's writes (the flag handler's, opened below) are bound, never called, here.
vi.doMock('convex/react', async (orig) => ({
  ...(await orig<typeof import('convex/react')>()),
  useMutation: () => async () => ({}),
}));

const { Route: InboxRoute, mount } = await installInboxRouteMocks();

beforeAll(stubJsdomAnimations);
beforeEach(resetHarness);

describe('the day rolls over with the list open (finding 1)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    h.asked = [];
    h.search = {};
    h.navigate = () => {};
    // Inbox zero, so the day's own read (`inbox.today`) is asked beside the lanes'.
    h.lanes = { ...LANES, allOpen: 0, pending: false } satisfies InboxLanesView;
  });
  afterEach(() => vi.useRealTimers());

  it('counts today from the new midnight; the pages keep their clock; a minute re-asks nothing', () => {
    const evening = new Date(2026, 10, 21, 23, 58, 30);
    vi.setSystemTime(evening);
    mount();
    const listClock = lastArgs('inbox:listPage')?.now;
    const yesterday = new Date(2026, 10, 21).getTime();
    expect(lastArgs('inbox:lanes')).toMatchObject({ dayStart: yesterday, now: listClock });
    expect(lastArgs('inbox:today')).toMatchObject({ dayStart: yesterday, now: listClock });
    const before = {
      lanes: argSets('inbox:lanes'),
      today: argSets('inbox:today'),
      pages: argSets('inbox:listPage'),
    };

    // An ordinary minute: nothing any read is asked with changes.
    act(() => vi.advanceTimersByTime(60_000));
    expect(argSets('inbox:lanes')).toEqual(before.lanes);
    expect(argSets('inbox:today')).toEqual(before.today);
    expect(argSets('inbox:listPage')).toEqual(before.pages);

    // Past local midnight, the list still open: the day's reads count from the new midnight (with
    // a clock the server's `[now − 1.5 days, now]` hold keeps it at), and the pages don't move.
    act(() => vi.advanceTimersByTime(2 * 60_000));
    const midnight = new Date(2026, 10, 22).getTime();
    expect(lastArgs('inbox:lanes')).toEqual({ now: midnight, dayStart: midnight });
    expect(lastArgs('inbox:today')).toEqual({ now: midnight, dayStart: midnight });
    expect(argSets('inbox:listPage')).toEqual(before.pages);
    expect(lastArgs('inbox:listPage')?.now).toBe(listClock);

    // And the next minute re-asks nothing again.
    const after = argSets('inbox:lanes');
    act(() => vi.advanceTimersByTime(60_000));
    expect(argSets('inbox:lanes')).toEqual(after);
  });
});

describe('another lane, tab or filter keeps a linked item and closes a list-opened one (finding 2)', () => {
  const linked = ALL_OPEN_ROWS[0]?.itemId as string;
  let view: ReturnType<typeof mount>;
  const navigated: Record<string, unknown>[] = [];

  beforeEach(() => {
    h.asked = [];
    navigated.length = 0;
    h.lanes = LANES;
    h.navigate = ({ search }) => {
      navigated.push(search);
      h.search = search;
      view.rerender(<InboxRoute />);
    };
  });

  const lane = (label: string) =>
    fireEvent.click(
      within(
        must(document.querySelector<HTMLElement>('[data-pane="lanes"]'), 'the lanes'),
      ).getByText(label),
    );
  const lastPlace = () => navigated.at(-1);

  it('keeps an item that came by a link, through a lane, a tab and a filter', () => {
    h.search = { lane: 'contentFlags', item: linked, age: 7 };
    view = mount();
    // A tab (a kind).
    fireEvent.click(
      must(within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button')[1], 'a tab'),
    );
    expect(lastPlace()?.item).toBe(linked);
    // A filter cleared.
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(lastPlace()?.item).toBe(linked);
    expect(lastPlace()?.age).toBeUndefined();
    // Another lane.
    lane('Safety');
    expect(lastPlace()).toMatchObject({ lane: 'safety', item: linked });
  });

  it('closes an item opened from the list on a lane, a tab or a filter', () => {
    const openFromList = () => {
      const rows = screen.getAllByRole('option');
      fireEvent.click(must(rows[0], 'a row'));
      expect(lastPlace()?.item).toBeDefined();
    };
    h.search = { lane: 'contentFlags', age: 7 };
    view = mount();
    openFromList();
    fireEvent.click(
      must(within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button')[1], 'a tab'),
    );
    expect(lastPlace()?.item).toBeUndefined();

    openFromList();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(lastPlace()?.item).toBeUndefined();

    openFromList();
    lane('Safety');
    expect(lastPlace()).toMatchObject({ lane: 'safety' });
    expect(lastPlace()?.item).toBeUndefined();
  });
});

describe('an item the server couldn’t read (R8: a required row past the budget throws)', () => {
  it('draws the inspector’s failed read with Try again — never a crash or a blank pane', () => {
    h.lanes = LANES;
    h.search = { lane: 'requests', item: 'request:rq_heavy' };
    // The read layer turns the query's throw into its failure (`consoleReads`' own tests hold that).
    h.answers['inbox:item'] = () => FAILED_READ;
    mount();
    const pane = must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
    expect(within(pane).getAllByText(ITEM_FAILED).length).toBeGreaterThan(0);
    expect(within(pane).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    // The list beside it still draws: one failed read takes down its own block, not the page.
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
  });
});

describe('a link to a flag about the moderator reading', () => {
  it('says one waits for somebody else: not “No such item”, and nothing of the flag', () => {
    h.lanes = { ...LANES, aboutYou: true } satisfies InboxLanesView;
    h.search = { lane: 'contentFlags', item: 'flag:f_theirs' };
    h.answers['inbox:item'] = () => ({ item: null, aboutYou: true, pending: false });
    mount();
    const pane = must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
    expect(pane).toHaveTextContent('A flag about you is waiting for another moderator.');
    expect(pane).not.toHaveTextContent('No such item');
    expect(document.querySelector('[data-slot="inbox-about-you"]')).toHaveTextContent(
      'A flag about you is waiting for another moderator.',
    );
  });
});

describe('the flag handler’s Open in Body', () => {
  it('is the router’s link with the way back, as every handler builds it', () => {
    h.lanes = LANES;
    h.here = `/admin/inbox?lane=contentFlags&item=${ALERT_ITEM.itemId}`;
    h.search = { lane: 'contentFlags', item: ALERT_ITEM.itemId };
    h.answers['inbox:item'] = () => ({ item: ALERT_ITEM, pending: false });
    render(
      <Toaster>
        <UndoProvider server={{ latestOwn: async () => null, run: async () => {} }}>
          <InboxRoute />
        </UndoProvider>
      </Toaster>,
      { wrapper: KeysProvider },
    );
    const link = must(
      document.querySelector<HTMLElement>('[data-slot="flag-history"]'),
      'the link',
    );
    expect(link).toHaveTextContent('Open in Body');
    const to = new URL(must(link.getAttribute('href'), 'href'), 'https://gli.test');
    expect(to.pathname).toBe('/admin/body/wb_morey');
    expect(to.searchParams.get('from')).toBe(h.here);
  });
});

describe('Inbox zero’s Not in the inbox', () => {
  const zero = () => {
    h.lanes = { ...LANES, allOpen: 0, pending: false } satisfies InboxLanesView;
    h.search = {};
  };
  const corpusRow = () =>
    must(
      document.querySelector<HTMLElement>('[data-slot="inbox-zero-elsewhere"]'),
      'the elsewhere rows',
    ).firstElementChild as HTMLElement;
  const lanes = (nameConflicts: number, classConflicts: number, pending = false) => ({
    lanes: {
      duplicates: { open: 0, facets: {} },
      nameConflicts: { open: nameConflicts, facets: {} },
      classConflicts: { open: classConflicts, facets: {} },
      orphanBays: { open: 0, facets: {} },
      chordRefits: { open: 0, facets: {} },
      placeNames: { open: 0, facets: {} },
      recurrence: { open: 0, facets: {} },
      promotion: { open: 0, facets: {} },
      knownFeatures: { open: 0, facets: {} },
    },
    pending,
  });

  it('says what waits in Corpus and links to the first task lane with an open task', () => {
    zero();
    h.answers['corpusTasks:lanes'] = () => lanes(0, 140);
    mount();
    expect(corpusRow()).toHaveTextContent('140 open tasks');
    const link = must(
      corpusRow().querySelector<HTMLAnchorElement>('[data-slot="inbox-zero-link"]'),
      'the Corpus link',
    );
    expect(link.getAttribute('href')).toBe('/admin/corpus?lane=class-conflicts');
    expect(link).toHaveTextContent('Corpus');
  });

  it('with nothing open, says so and opens the first lane; while filing, draws no count', () => {
    zero();
    h.answers['corpusTasks:lanes'] = () => lanes(0, 0);
    const first = mount();
    expect(corpusRow()).toHaveTextContent('Nothing open');
    // The first lane in the sidebar's (core's) order: Duplicates, since B01-7b.
    expect(corpusRow().querySelector('[data-slot="inbox-zero-link"]')?.getAttribute('href')).toBe(
      '/admin/corpus?lane=duplicates',
    );
    first.unmount();
    h.answers['corpusTasks:lanes'] = () => lanes(3, 0, true);
    mount();
    expect(corpusRow()).not.toHaveTextContent('3');
  });

  it('asks the task lanes only at zero', () => {
    h.lanes = LANES;
    mount();
    expect(h.asked.some((a) => a.name === 'corpusTasks:lanes')).toBe(false);
  });
});

describe('Inbox zero’s Machinery line', () => {
  const zero = () => {
    h.lanes = { ...LANES, allOpen: 0, pending: false } satisfies InboxLanesView;
    h.search = {};
  };
  const elsewhere = () =>
    must(
      document.querySelector<HTMLElement>('[data-slot="inbox-zero-elsewhere"]'),
      'the elsewhere rows',
    );
  const machineryRow = () =>
    [...elsewhere().children].find((r) => r.textContent?.includes('Machinery')) as
      | HTMLElement
      | undefined;

  it('says a stalled run and links to Machinery, read on the page’s minute', () => {
    zero();
    h.answers['machineryRuns:corpusLane'] = () => ({ state: 'stalled', at: 1 });
    mount();
    const row = must(machineryRow(), 'the Machinery row');
    expect(row).toHaveTextContent('1 run stalled');
    const link = must(row.querySelector('[data-slot="inbox-zero-link"]'), 'the Machinery link');
    expect(link.getAttribute('href')).toBe('/admin/machinery');
    expect(lastArgs('machineryRuns:corpusLane')).toEqual({ now: expect.any(Number) });
  });

  it('links with no words while every run is quiet', () => {
    zero();
    h.answers['machineryRuns:corpusLane'] = () => ({ state: 'ok', at: 1 });
    mount();
    const row = must(machineryRow(), 'the Machinery row');
    expect(row).not.toHaveTextContent('run');
    expect(row.querySelector('[data-slot="inbox-zero-link"]')).not.toBeNull();
  });

  it('leaves the line out, and asks nothing, for a viewer who can’t open Machinery', () => {
    zero();
    h.can = (c) => c !== 'machinery.read';
    mount();
    expect(machineryRow()).toBeUndefined();
    expect(h.asked.some((a) => a.name === 'machineryRuns:corpusLane')).toBe(false);
    // Corpus is the last line now: no rule under it.
    expect(elsewhere().children).toHaveLength(1);
  });

  it('asks the pipelines only at zero', () => {
    h.lanes = LANES;
    mount();
    expect(h.asked.some((a) => a.name === 'machineryRuns:corpusLane')).toBe(false);
  });
});

describe('who sees the Support lane (moderators read support)', () => {
  const lanes = () =>
    document.querySelector<HTMLElement>('[data-pane="lanes"]') ?? document.createElement('div');

  it('a moderator sees the Support lane and asks for its list', () => {
    h.lanes = LANES;
    h.can = asRole('moderator');
    h.search = { lane: 'support' };
    mount();
    expect(within(lanes()).getByText('Support')).toBeInTheDocument();
    expect(lastArgs('inbox:listPage')).toMatchObject({ lane: 'support' });
  });

  it('a role below moderator sees no Support lane', () => {
    h.lanes = LANES;
    h.can = asRole('member');
    mount();
    expect(within(lanes()).queryByText('Support')).toBeNull();
  });
});
