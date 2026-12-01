import { fireEvent, screen, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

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
  CRYSTAL_TWICE,
  MOORE,
  MOORE_DECIDED,
  MOORE_REFUSED,
  rowOf,
  SOLO,
} from './duplicatesFixtures';
import type { DuplicatesItem } from './duplicatesModel';

/**
 * **The Duplicates handler through the real route** (the shared harness): `?lane=duplicates&item=`
 * opens the pair in this handler — found by the registry, not imported — which asks both outlines
 * for its map, links the side on top to its Body console, and sends
 * `corpusDuplicates.decideDuplicate` with the task and the verb; a landed decision is a receipt with
 * Undo on the write's own row, a refusal a toast, a decided task no bar.
 */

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

const DECIDE = 'corpusDuplicates:decideDuplicate';
const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const bar = () =>
  must(
    [...inspector().querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
    'the bar',
  );

/** Open `item` in its lane; one answer object, so every render reads the same item. */
function open(item: DuplicatesItem) {
  const answer = { item, pending: false };
  h.search = { lane: 'duplicates', item: item.taskId };
  h.answers['corpusTasks:item'] = () => answer;
  const rows = page([rowOf(item)]);
  h.answers['corpusTasks:listPage'] = (args) => (args.tab === 'decided' ? page([]) : rows);
  return mount();
}

describe('the Duplicates handler, wired', () => {
  it('draws the pair in this handler, asks both outlines, and links the side on top', () => {
    h.here = `/admin/corpus?lane=duplicates&item=${MOORE.taskId}`;
    open(MOORE);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="corpus-placeholder-facts"]')).toBeNull();
    expect(pane.querySelector('[data-slot="duplicates-side-by-side"]')).not.toBeNull();
    // The map asks each side's outline, one read each.
    expect(argSets('waterBodies:get')).toEqual(
      [MOORE.a.id, must(MOORE.b, 'B').id].map((id) => JSON.stringify({ waterBodyId: id })),
    );
    // *Open A in Body*: A is on top until the switch says otherwise; the way back is this task.
    expect(linkPlace(within(pane).getByRole('link', { name: /Open A in Body/ }))).toEqual({
      path: `/admin/body/${MOORE.a.id}`,
      search: { from: h.here },
    });
  });

  it('sends Keep A with the task, and announces the merge with Undo on the write’s own row', async () => {
    open(MOORE);
    fireEvent.click(within(bar()).getByRole('button', { name: /^Keep A/ }));
    expect((await screen.findAllByText(/Keeps A; B is merged into it/)).length).toBeGreaterThan(0);
    expect(writesTo(DECIDE)).toEqual([
      { name: DECIDE, args: { taskId: MOORE.taskId, verb: 'keepA', evidence: MOORE.evidence } },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('sends Keep B and Not duplicates as their own verbs', async () => {
    open(MOORE);
    fireEvent.click(within(bar()).getByRole('button', { name: /^Keep B/ }));
    await screen.findAllByText(/Keeps B; A is merged into it/);
    fireEvent.click(within(bar()).getByRole('button', { name: /^Not duplicates/ }));
    await screen.findAllByText(/A and B stay two bodies/);
    expect(writesTo(DECIDE).map((w) => w.args.verb)).toEqual(['keepB', 'notDuplicates']);
  });

  it('says a refusal in a toast naming the body, and announces nothing', async () => {
    h.writeAnswers[DECIDE] = () => {
      throw new ConvexError('B was merged into another body since this was asked.');
    };
    open(MOORE);
    fireEvent.click(within(bar()).getByRole('button', { name: /^Keep A/ }));
    expect((await screen.findAllByText('Not saved · Moore Reservoir')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Keeps A; B is merged into it/)).toBeNull();
  });

  it('says a merge too heavy for one transaction in a toast, with its words', async () => {
    // The write's refusal carries its code beside the sentence; the toast reads the sentence.
    const tooBig =
      'Too much would move in this merge to do it in one go, usually because the lake is very large. Merges this big have to run in steps, which isn’t built yet, so it can’t be done here today.';
    h.writeAnswers[DECIDE] = () => {
      throw new ConvexError({ message: tooBig, code: 'tooBig' });
    };
    open(MOORE);
    fireEvent.click(within(bar()).getByRole('button', { name: /^Keep A/ }));
    expect((await screen.findAllByText('Not saved · Moore Reservoir')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/too large|very large/)).length).toBeGreaterThan(0);
  });

  it('a pair every verb refuses draws no bar and says why once', () => {
    open(MOORE_REFUSED);
    expect(inspector().querySelector('[data-slot="duplicates-actions"]')).toBeNull();
    expect(
      within(inspector()).getAllByText(
        'A skater’s drawing of this water is still in review in the Inbox.',
      ),
    ).toHaveLength(1);
  });

  it('a decided pair opens locked: no bar, nothing to send', () => {
    open(MOORE_DECIDED);
    expect(within(inspector()).queryByRole('button', { name: /^Keep A/ })).toBeNull();
    expect(within(inspector()).getAllByText(/Kate Donovan/).length).toBeGreaterThan(0);
    expect(h.writes).toEqual([]);
  });

  it('a catalog’s feature twice: no map, no pair verbs, Looks right sent as itself', async () => {
    open(CRYSTAL_TWICE);
    expect(argSets('waterBodies:get')).toEqual([]);
    expect(within(bar()).queryByRole('button', { name: /^Keep/ })).toBeNull();
    fireEvent.click(within(bar()).getByRole('button', { name: /Looks right/ }));
    expect((await screen.findAllByText(/Crystal Lake stays as it is/)).length).toBeGreaterThan(0);
    expect(writesTo(DECIDE)).toEqual([
      {
        name: DECIDE,
        args: { taskId: CRYSTAL_TWICE.taskId, verb: 'looksRight', evidence: '' },
      },
    ]);
  });

  it('a solo flagged body links its own console', () => {
    open(SOLO);
    expect(linkPlace(within(inspector()).getByRole('link', { name: /Open in Body/ })).path).toBe(
      `/admin/body/${SOLO.a.id}`,
    );
  });
});
