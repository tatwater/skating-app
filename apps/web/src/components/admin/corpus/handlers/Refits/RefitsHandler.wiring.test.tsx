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
  ALTON,
  ALTON_DECIDED,
  HERRICK_UNRECORDED,
  MALLETTS,
  REFIT_DECIDED_ROWS,
  rowOf,
  ST_ALBANS,
} from './refitsFixtures';
import type { RefitsItem } from './refitsModel';

/**
 * **The Chord re-fits handler through the real route** (the shared harness):
 * `?lane=chord-refits&item=` opens the re-fit in this handler — found by the registry, not imported —
 * which asks the lake's outline for its map, links the bay's lake on the Body console with the bay
 * lit, and sends `corpusRefits.settleRefit` with the task and what it takes; a landed decision is a
 * receipt with Undo on the write's own row, a refusal a toast, a decided task no bar.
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

const SETTLE = 'corpusRefits:settleRefit';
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
function open(item: RefitsItem) {
  const answer = { item, pending: false };
  h.search = { lane: 'chord-refits', item: item.taskId };
  h.answers['corpusTasks:item'] = () => answer;
  const rows = page([rowOf(item)]);
  const tail = page([...REFIT_DECIDED_ROWS]);
  h.answers['corpusTasks:listPage'] = (args) => (args.tab === 'decided' ? tail : rows);
  return mount();
}

describe('the Chord re-fits handler, wired', () => {
  it('draws the re-fit in this handler, asks the lake once, and hands the bay’s mouth to Body', () => {
    h.here = `/admin/corpus?lane=chord-refits&item=${ALTON.taskId}`;
    open(ALTON);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="corpus-placeholder-facts"]')).toBeNull();
    expect(pane.querySelector('[data-slot="refits-outlines"]')).not.toBeNull();
    expect(argSets('waterBodies:get')).toEqual([JSON.stringify({ waterBodyId: ALTON.body.id })]);
    // *Redraw in Body →* (D326): the lake's Shape tab, the bay lit, its mouth tool armed, and the
    // way back to this task.
    expect(linkPlace(within(pane).getByRole('link', { name: /Redraw in Body/ }))).toEqual({
      path: `/admin/body/${ALTON.body.id}`,
      search: { lit: `bay:${ALTON.bay.id}`, mouth: ALTON.bay.id, from: h.here },
    });
    // The list draws the row and, under it, the lane's decided tail.
    const grid = screen.getByRole('grid', { name: 'Chord re-fits' });
    expect(within(grid).getByText('Re-fit held back')).toBeInTheDocument();
    expect(within(grid).getByText('Re-fit taken')).toBeInTheDocument();
  });

  it('sends the re-fit taken, and announces it with Undo on the write’s own row', async () => {
    open(ALTON);
    fireEvent.click(within(bar()).getByRole('button', { name: /Take the re-fit/ }));
    expect((await screen.findAllByText(/Alton Bay takes the re-fit/)).length).toBeGreaterThan(0);
    expect(writesTo(SETTLE)).toEqual([
      { name: SETTLE, args: { taskId: ALTON.taskId, take: 'refit' } },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('sends the drawing kept once it is picked', async () => {
    open(ALTON);
    fireEvent.click(within(inspector()).getByRole('radio', { name: 'As drawn' }));
    fireEvent.click(within(bar()).getByRole('button', { name: /Keep as drawn/ }));
    expect((await screen.findAllByText(/keeps its outline as drawn/)).length).toBeGreaterThan(0);
    expect(writesTo(SETTLE).map((w) => w.args.take)).toEqual(['drawn']);
  });

  it('sends each other review’s one take', async () => {
    for (const [item, button, take] of [
      [MALLETTS, /Keep the re-fit/, 'refit'],
      [ST_ALBANS, /Keep the re-clipped outline/, 'reclip'],
      [HERRICK_UNRECORDED, /Keep as it is/, 'asIs'],
    ] as const) {
      resetHarness();
      const view = open(item);
      fireEvent.click(within(bar()).getByRole('button', { name: button }));
      await screen.findAllByText(new RegExp(item.bay.name));
      expect(writesTo(SETTLE)).toEqual([{ name: SETTLE, args: { taskId: item.taskId, take } }]);
      view.unmount();
    }
  });

  it('says a refusal in a toast naming the bay, and announces nothing', async () => {
    h.writeAnswers[SETTLE] = () => {
      throw new ConvexError('Alton Bay was redrawn since this was asked.');
    };
    open(ALTON);
    fireEvent.click(within(bar()).getByRole('button', { name: /Take the re-fit/ }));
    expect((await screen.findAllByText('Not saved · Alton Bay')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Alton Bay takes the re-fit/)).toBeNull();
  });

  it('a decided re-fit opens locked: no bar, nothing to send', () => {
    open(ALTON_DECIDED);
    expect(within(inspector()).queryByRole('button', { name: /Take the re-fit/ })).toBeNull();
    expect(within(inspector()).getAllByText(/Kate Donovan/).length).toBeGreaterThan(0);
    expect(h.writes).toEqual([]);
  });
});
