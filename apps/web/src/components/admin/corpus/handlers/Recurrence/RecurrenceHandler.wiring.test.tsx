import { fireEvent, screen, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { page } from '../../corpusFixtures';
import {
  argSets,
  harness as h,
  installCorpusRouteMocks,
  linkPlace,
  must,
  resetHarness,
  writesTo,
} from '../../testing/routeHarness';
import {
  MASCOMA,
  MASCOMA_DECIDED,
  RUN_WINDOW_ROWS,
  rowOf,
  STALE_OLDER_RUN,
  STALE_PATTERN,
  SUPPRESSED,
} from './recurrenceFixtures';
import type { RecurrenceItem } from './recurrenceModel';

/**
 * **The Recurrence handler through the real route** (the shared harness): `?lane=recurrence&item=`
 * opens a pattern in this handler — found by the registry, not imported — which asks the lake's
 * outline for its head map, links the lake's Hazards tab on the Body console with the way back, and
 * sends `corpusPass.decidePattern` (promote, suppress), `recurrence.unsuppress` (a Suppressed tab's
 * pattern) and `recurrence.recomputeForBody`; a landed decision is a receipt with Undo on the write's
 * own row, a refusal a toast, a decided task no bar.
 */

// A read-only tab's pattern has no lake to read, so its map draws at once: the canvas stood in
// (jsdom has no WebGL), the map's frame and legend still the handler's.
vi.doMock('../../../inbox/map/InboxMap', async (orig) => ({
  ...(await orig<typeof import('../../../inbox/map/InboxMap')>()),
  InboxMap: () => <div data-slot="inbox-map-stand-in" />,
}));

const { mount } = await installCorpusRouteMocks();

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () =>
      ({
        cancel() {},
        pause() {},
        play() {},
        currentTime: 0,
        finished: Promise.resolve(),
      }) as unknown as Animation,
  });
  stubJsdomAnimations();
});
beforeEach(resetHarness);

const DECIDE = 'corpusPass:decidePattern';
const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const bar = () =>
  must(
    [...inspector().querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
    'the bar',
  );

function open(item: RecurrenceItem, ref: string, tab?: string) {
  const answer = { item, pending: false };
  h.search = { lane: 'recurrence', item: ref, ...(tab !== undefined && { tab }) };
  h.answers['corpusTasks:item'] = () => answer;
  const rows = page([rowOf(item)]);
  h.answers['corpusTasks:listPage'] = () => rows;
  return mount();
}

const reason = (text: string) =>
  fireEvent.change(
    within(inspector()).getByPlaceholderText(/What makes this a pattern|Why this goes back/),
    { target: { value: text } },
  );

describe('the Recurrence handler, wired', () => {
  it('draws the pattern in this handler, asks the lake once, and links its Hazards tab', () => {
    h.here = `/admin/corpus?lane=recurrence&item=${MASCOMA.taskId}`;
    open(MASCOMA, MASCOMA.taskId);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="corpus-placeholder-facts"]')).toBeNull();
    expect(pane.querySelector('[data-slot="recurrence-handler"]')).not.toBeNull();
    expect(argSets('waterBodies:get')).toEqual([JSON.stringify({ waterBodyId: MASCOMA.body.id })]);
    expect(linkPlace(within(pane).getByRole('link', { name: /Open in Body/ }))).toEqual({
      path: `/admin/body/${MASCOMA.body.id}`,
      search: { tab: 'hazards', from: h.here },
    });
    const grid = screen.getByRole('grid', { name: 'Recurrence' });
    expect(within(grid).getByText('7 pins · 4 people')).toBeInTheDocument();
  });

  it('promotes with the type, the note and the reason, and announces it with Undo', async () => {
    open(MASCOMA, MASCOMA.taskId);
    fireEvent.change(
      within(inspector()).getByPlaceholderText('e.g. Reported here in most winters'),
      {
        target: { value: 'Reported most winters near the point' },
      },
    );
    reason('Seven pins in three winters');
    fireEvent.click(within(bar()).getByRole('button', { name: /Promote/ }));
    expect((await screen.findAllByText(/becomes a known feature/)).length).toBeGreaterThan(0);
    expect(writesTo(DECIDE)).toEqual([
      {
        name: DECIDE,
        args: {
          taskId: MASCOMA.taskId,
          verb: 'promote',
          type: 'recurring_pressure_ridge',
          note: 'Reported most winters near the point',
          reason: 'Seven pins in three winters',
        },
      },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('sends nothing without a reason, and says so', () => {
    open(MASCOMA, MASCOMA.taskId);
    fireEvent.click(within(bar()).getByRole('button', { name: /Suppress/ }));
    expect(h.writes).toEqual([]);
    expect(within(inspector()).getByText(/a reason is kept/)).toBeInTheDocument();
  });

  it('suppresses with the reason', async () => {
    open(MASCOMA, MASCOMA.taskId);
    reason('One shadow, three people');
    fireEvent.click(within(bar()).getByRole('button', { name: /Suppress/ }));
    expect((await screen.findAllByText(/pattern is suppressed/)).length).toBeGreaterThan(0);
    expect(writesTo(DECIDE)).toEqual([
      {
        name: DECIDE,
        args: { taskId: MASCOMA.taskId, verb: 'suppress', reason: 'One shadow, three people' },
      },
    ]);
  });

  it('recomputes the lake through the old mutation', async () => {
    open(MASCOMA, MASCOMA.taskId);
    fireEvent.click(within(inspector()).getByRole('button', { name: 'Recompute this lake' }));
    expect((await screen.findAllByText(/patterns are read again/)).length).toBeGreaterThan(0);
    expect(writesTo('recurrence:recomputeForBody')).toEqual([
      { name: 'recurrence:recomputeForBody', args: { waterBodyId: MASCOMA.body.id } },
    ]);
  });

  it('unsuppresses a Suppressed tab’s pattern, which has no task and no body', async () => {
    open(SUPPRESSED, `pattern:${SUPPRESSED.pattern}`, 'suppressed');
    expect(within(inspector()).queryByRole('link', { name: /Open in Body/ })).toBeNull();
    expect(argSets('waterBodies:get')).toEqual([]);
    expect(inspector().querySelector('[data-slot="inbox-map-stand-in"]')).not.toBeNull();
    reason('Worth another look');
    fireEvent.click(within(bar()).getByRole('button', { name: /Unsuppress/ }));
    expect((await screen.findAllByText(/pattern waits again/)).length).toBeGreaterThan(0);
    expect(writesTo('recurrence:unsuppress')).toEqual([
      {
        name: 'recurrence:unsuppress',
        args: { recurrenceId: SUPPRESSED.pattern, reason: 'Worth another look' },
      },
    ]);
    // Its receipt offers Undo on the row the write answered with, as every other verb's does.
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('says a refusal in a toast naming the lake, and announces nothing', async () => {
    h.writeAnswers[DECIDE] = () => {
      throw new ConvexError('This pattern was recomputed since the pass opened.');
    };
    open(MASCOMA, MASCOMA.taskId);
    reason('Seven pins');
    fireEvent.click(within(bar()).getByRole('button', { name: /Promote/ }));
    expect((await screen.findAllByText('Not saved · Mascoma Lake')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/becomes a known feature/)).toBeNull();
  });

  it('a decided pattern opens locked: no bar, nothing to send', () => {
    open(MASCOMA_DECIDED, MASCOMA_DECIDED.taskId);
    expect(within(inspector()).queryByRole('button', { name: /Promote/ })).toBeNull();
    expect(within(inspector()).getAllByText(/Sarah Berman/).length).toBeGreaterThan(0);
    expect(h.writes).toEqual([]);
  });
});

describe('the Recurrence list through the route, in the library’s layout', () => {
  // jsdom lays nothing out: the list's width is said here, as the browser would measure it.
  const list = { px: 0 };
  beforeEach(() => {
    const own = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.slot !== 'corpus-task-table') return own.call(this);
      return {
        width: list.px,
        height: 600,
        top: 0,
        left: 0,
        right: list.px,
        bottom: 600,
      } as DOMRect;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const table = () =>
    must(document.querySelector<HTMLElement>('[data-slot="corpus-task-table"]'), 'the table');
  const heads = () =>
    [...document.querySelectorAll<HTMLElement>('[data-slot="corpus-task-heads"] th')].map(
      (th) => th.textContent,
    );
  const showing = (rows: readonly ReturnType<typeof rowOf>[], tab?: string) => {
    h.search = { lane: 'recurrence', ...(tab !== undefined && { tab }) };
    const answer = page([...rows]);
    h.answers['corpusTasks:listPage'] = () => answer;
    return mount();
  };

  it('lays the page out as the library does, and draws a column a winter where the list holds them', () => {
    // The boards' 1440: the list takes 760 of it.
    list.px = 760;
    showing(RUN_WINDOW_ROWS);
    expect(
      must(document.querySelector('[data-slot="corpus-task-page"]'), 'the page'),
    ).toHaveAttribute('data-layout', 'library');
    expect(table()).toHaveAttribute('data-columns', 'wide');
    // The winters' heads, each over the months' letters; the one the run computed in under way.
    expect(heads()).toEqual([
      'Pattern',
      '2023–24NDJFM',
      '2024–25NDJFM',
      '2025–26NDJFM',
      'Under way2026–27NDJFM',
      'Seen',
      'First reported',
    ]);
    const grid = screen.getByRole('grid', { name: 'Recurrence' });
    const rows = within(grid).getAllByRole('row');
    expect(rows).toHaveLength(RUN_WINDOW_ROWS.length);
    for (const row of rows) {
      expect(row.querySelectorAll('td')).toHaveLength(7);
      // No winter written in a row, and no month's letter: the heads say them once.
      expect(row.querySelector('[data-slot="winter-strip"]')).toBeNull();
      expect(row.textContent).not.toMatch(/20\d\d–\d\d/);
    }
    expect(
      within(grid).getAllByRole('img', { name: /2026–27: not over when computed/ }),
    ).toHaveLength(RUN_WINDOW_ROWS.length);
  });

  it('falls back to each row’s own strip where the list is too narrow for the winters', () => {
    // A laptop's 1280: the list's 600 can't hold four winters' columns beside the pattern.
    list.px = 600;
    showing(RUN_WINDOW_ROWS);
    expect(table()).toHaveAttribute('data-columns', 'narrow');
    expect(heads()).toEqual(['Pattern', 'Seen']);
    const grid = screen.getByRole('grid', { name: 'Recurrence' });
    for (const row of within(grid).getAllByRole('row')) {
      expect(row.querySelector('[data-slot="winter-strip"]')).not.toBeNull();
      expect(row.textContent).toContain('2023–24');
    }
  });

  it('draws a read-only tab the same way, and the strips where its rows’ windows differ', () => {
    list.px = 760;
    const view = showing([rowOf(STALE_PATTERN)], 'stale');
    expect(table()).toHaveAttribute('data-columns', 'wide');
    // A pattern kept from an older run beside it: no head names both rows' winters.
    const mixed = page([rowOf(STALE_PATTERN), rowOf(STALE_OLDER_RUN)]);
    h.answers['corpusTasks:listPage'] = () => mixed;
    view.refresh();
    expect(table()).toHaveAttribute('data-columns', 'narrow');
    expect(heads()).toEqual(['Pattern', 'Seen']);
  });
});
