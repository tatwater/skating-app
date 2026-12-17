import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ as readFailed } from '../../reads/readFailureFixtures';
import {
  argSets,
  harness as h,
  installCorpusRouteMocks,
  lastArgs,
  must,
  resetHarness,
  writesTo,
} from '../testing/routeHarness';
import { CRYSTAL_LEAD, MASCOMA_DONE, MASCOMA_THIN, SUNAPEE_ERASED } from './mergesFixtures';
import type { MergeView } from './mergesModel';

/**
 * **Hazard merges through the real route** (the Corpus harness): `?lane=hazard-merges` draws the
 * lane beside the one sidebar, asks the season's merges, its count and the open merge, and sends
 * *Unmerge* — two presses — with the pin it was folded into; a landed unmerge is a receipt with
 * Undo, a refusal a toast; a read that fails is a toast with *Try again*.
 */

// The failed reads' toasts, heard by title: a toast said in a mount's first effects lands before
// the test's toaster listens (in the console the toaster is long mounted), so it is read here.
const toasts: string[] = [];
vi.doMock('../../said', async (orig) => ({
  ...(await orig<typeof import('../../said')>()),
  sayRefusal: ({ title, action }: { title: string; action?: { label: string } }) => {
    toasts.push(`${title} | ${action?.label ?? ''}`);
  },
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
beforeEach(() => {
  resetHarness();
  toasts.length = 0;
});

/** An id the route's search takes (`ID_SHAPE`). */
const ID = 'k17a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';
const THIN: MergeView = { ...MASCOMA_THIN, actionId: ID as MergeView['actionId'] };
const page = (rows: readonly MergeView[]) => ({ rows, isDone: true, continueCursor: 'end' });
const UNMERGE = 'hazards:unmerge';

const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');

function open(view: MergeView | null, rows: readonly MergeView[] = [THIN, CRYSTAL_LEAD]) {
  h.search = { lane: 'hazard-merges', ...(view !== null && { item: ID }) };
  const answer = view;
  const list = page(rows);
  h.answers['hazardMerges:listPage'] = () => list;
  const count = { count: rows.length, capped: false };
  h.answers['hazardMerges:seasonCount'] = () => count;
  h.answers['hazardMerges:item'] = () => answer;
  return mount();
}

describe('Hazard merges, wired', () => {
  it('asks this winter’s merges, its count and the open merge, and draws them', () => {
    open(THIN);
    expect(lastArgs('hazardMerges:listPage')).toEqual({
      season: 2026,
      state: 'all',
      cursor: null,
    });
    expect(argSets('hazardMerges:seasonCount')).toEqual([JSON.stringify({ season: 2026 })]);
    expect(argSets('hazardMerges:item')).toEqual([JSON.stringify({ actionId: ID })]);
    expect(argSets('hazardMerges:shapes')).toEqual([JSON.stringify({ actionId: ID })]);
    expect(screen.getByText(/2 merges · folded automatically/)).toBeInTheDocument();
    const grid = screen.getByRole('grid', { name: 'Hazard merges' });
    expect(within(grid).getByText('Crystal Lake')).toBeInTheDocument();
    expect(within(inspector()).getByText('If it’s unmerged')).toBeInTheDocument();
    // The sidebar names the lane under *All season*.
    expect(screen.getByText('All season')).toBeInTheDocument();
  });

  it('asks the tab’s state and a past winter, and opens a row by navigating', () => {
    let went: Record<string, unknown> | null = null;
    h.navigate = (opts) => {
      went = opts.search;
    };
    h.search = { lane: 'hazard-merges', season: 2025, tab: 'unmerged' };
    h.answers['hazardMerges:listPage'] = () => page([THIN]);
    mount();
    expect(lastArgs('hazardMerges:listPage')).toMatchObject({ season: 2025, state: 'unmerged' });
    fireEvent.click(screen.getByText('Mascoma Lake'));
    expect(went).toEqual({ lane: 'hazard-merges', season: 2025, tab: 'unmerged', item: ID });
  });

  it('opens from another lane’s sidebar fresh: this winter, *All*, nothing open', () => {
    let went: Record<string, unknown> | null = null;
    h.navigate = (opts) => {
      went = opts.search;
    };
    h.search = { lane: 'name-conflicts' };
    mount();
    fireEvent.click(screen.getByText('Hazard merges'));
    expect(went).toEqual({ lane: 'hazard-merges' });
  });

  it('unmerges in two presses, with the kept pin and the reason, and announces it with Undo', async () => {
    open(THIN);
    fireEvent.click(within(inspector()).getByRole('button', { name: /^Unmerge/ }));
    const field = within(inspector()).getByRole('textbox');
    expect(writesTo(UNMERGE)).toEqual([]);
    fireEvent.change(field, { target: { value: '  Two soft spots  ' } });
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    await waitFor(() =>
      expect(writesTo(UNMERGE)).toEqual([
        {
          name: UNMERGE,
          args: {
            hazardId: THIN.folded?.hazardId,
            survivorId: THIN.kept?.hazardId,
            reason: 'Two soft spots',
          },
        },
      ]),
    );
    expect(
      (await screen.findAllByText(/Unmerged · Thin ice on Mascoma Lake/)).length,
    ).toBeGreaterThan(0);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('sends a blank reason as none given, and Esc closes the bar without a write', async () => {
    open(THIN);
    fireEvent.click(within(inspector()).getByRole('button', { name: /^Unmerge/ }));
    fireEvent.keyDown(within(inspector()).getByRole('textbox'), { key: 'Escape' });
    expect(within(inspector()).queryByRole('textbox')).toBeNull();
    expect(writesTo(UNMERGE)).toEqual([]);
    fireEvent.click(within(inspector()).getByRole('button', { name: /^Unmerge/ }));
    fireEvent.click(within(inspector()).getAllByRole('button', { name: /^Unmerge/ })[0] as Element);
    await waitFor(() => expect(writesTo(UNMERGE)[0]?.args.reason).toBe('No reason given'));
  });

  it('says a refusal in an amber toast and keeps the bar open over what was typed', async () => {
    // Someone unmerged it first: the page was overtaken, not wrong.
    h.writeAnswers[UNMERGE] = () => {
      throw new ConvexError({
        code: 'overtaken',
        message: 'These two are already apart. Sarah unmerged them.',
      });
    };
    open(THIN);
    fireEvent.click(within(inspector()).getByRole('button', { name: /^Unmerge/ }));
    const field = within(inspector()).getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Two' } });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    const said = await screen.findAllByText(/These two are already apart. Sarah unmerged them./);
    expect(said.length).toBeGreaterThan(0);
    expect(said[0]?.closest('[data-type]')).toHaveAttribute('data-type', 'warn');
    expect((within(inspector()).getByRole('textbox') as HTMLInputElement).value).toBe('Two');
  });

  it('offers no Unmerge to a reader who may not, nor on a pair apart or a pin erased', () => {
    h.can = (c) => c !== 'corpus.preIce';
    const view = open(THIN);
    expect(within(inspector()).queryByRole('button', { name: /^Unmerge/ })).toBeNull();
    view.unmount();
    resetHarness();
    const apart = open({ ...MASCOMA_DONE, actionId: ID as MergeView['actionId'] });
    expect(within(inspector()).queryByRole('button', { name: /^Unmerge/ })).toBeNull();
    apart.unmount();
    resetHarness();
    open({ ...SUNAPEE_ERASED, actionId: ID as MergeView['actionId'] });
    expect(within(inspector()).queryByRole('button', { name: /^Unmerge/ })).toBeNull();
  });

  it('reads nothing for a viewer without the corpus', () => {
    h.can = () => false;
    open(THIN);
    expect(h.asked.filter((a) => a.name.startsWith('hazardMerges:'))).toEqual([]);
  });

  it('toasts each failed read with Try again, and says the list’s where the list would be', async () => {
    const cases = [
      ['hazardMerges:listPage', 'The hazard merges didn’t load.'],
      ['hazardMerges:seasonCount', 'The season’s count didn’t load.'],
      ['hazardMerges:item', 'This merge didn’t load.'],
    ] as const;
    for (const [name, words] of cases) {
      resetHarness();
      h.search = { lane: 'hazard-merges', item: ID };
      h.answers['hazardMerges:listPage'] = () => page([THIN]);
      h.answers['hazardMerges:item'] = () => THIN;
      h.answers[name] = () => readFailed;
      const view = mount();
      // Once, as a toast with *Try again*.
      expect(toasts).toEqual([`${words} | Try again`]);
      toasts.length = 0;
      if (name === 'hazardMerges:listPage') {
        expect(document.querySelector('[data-slot="merges-list-error"]')?.textContent).toContain(
          words,
        );
      }
      if (name === 'hazardMerges:seasonCount') {
        expect(screen.getByText('Folded automatically when two pins overlap')).toBeInTheDocument();
      }
      view.unmount();
    }
  });

  it('says a merge not on record, and the map’s failure where the map would be', async () => {
    h.search = { lane: 'hazard-merges', item: ID };
    h.answers['hazardMerges:item'] = () => null;
    const view = mount();
    expect(within(view.container).getAllByText('That merge isn’t on record.').length).toBe(1);
    view.unmount();
    resetHarness();
    h.answers['hazardMerges:shapes'] = () => readFailed;
    open(THIN);
    expect(toasts).toEqual(['The map for this merge didn’t load. | Try again']);
    expect(document.querySelector('[data-slot="merge-map-failed"]')?.textContent).toContain(
      'The map for this merge didn’t load.',
    );
  });
});
