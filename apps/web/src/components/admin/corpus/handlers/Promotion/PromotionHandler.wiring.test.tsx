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
  CRYSTAL_PIN,
  CRYSTAL_PROMOTED,
  MOREY_LEFT_HIDDEN,
  MOREY_PIN,
  rowOf,
} from './promotionFixtures';
import type { PromotionItem } from './promotionModel';

/**
 * **The Promotion candidates handler through the real route** (the shared harness):
 * `?lane=promotion&item=` opens a pin in this handler — found by the registry — which asks the lake's
 * outline for its head map, links the lake's Hazards tab and the pattern holding the pin, and sends
 * `corpusPass.decideCandidate` (promote with its reason; leave hidden with or without one); a landed
 * decision is a receipt with Undo on the write's own row, a refusal a toast, a decided task no bar.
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

const DECIDE = 'corpusPass:decideCandidate';
const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const bar = () =>
  must(
    [...inspector().querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
    'the bar',
  );

function open(item: PromotionItem) {
  const answer = { item, pending: false };
  h.search = { lane: 'promotion', item: item.taskId };
  h.answers['corpusTasks:item'] = () => answer;
  const rows = page([rowOf(item)]);
  h.answers['corpusTasks:listPage'] = () => rows;
  return mount();
}

describe('the Promotion candidates handler, wired', () => {
  it('draws the pin in this handler, asks the lake once, and links the lake and the pattern', () => {
    h.here = `/admin/corpus?lane=promotion&item=${CRYSTAL_PIN.taskId}`;
    open(CRYSTAL_PIN);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="promotion-handler"]')).not.toBeNull();
    expect(argSets('waterBodies:get')).toEqual([
      JSON.stringify({ waterBodyId: CRYSTAL_PIN.body.id }),
    ]);
    expect(linkPlace(within(pane).getByRole('link', { name: /Open in Body/ }))).toEqual({
      path: `/admin/body/${CRYSTAL_PIN.body.id}`,
      search: { tab: 'hazards', from: h.here },
    });
    expect(linkPlace(within(pane).getByRole('link', { name: /Recurrence/ }))).toEqual({
      path: '/admin/corpus',
      search: { lane: 'recurrence', item: `pattern:${CRYSTAL_PIN.alsoPattern?.id}` },
    });
    const grid = screen.getByRole('grid', { name: 'Promotion candidates' });
    expect(within(grid).getByText('No one voted it gone')).toBeInTheDocument();
  });

  it('promotes with the type and the reason, and announces it with Undo', async () => {
    open(CRYSTAL_PIN);
    fireEvent.change(within(inspector()).getByPlaceholderText(/Why this belongs/), {
      target: { value: 'Open every January' },
    });
    fireEvent.click(within(bar()).getByRole('button', { name: /Promote/ }));
    expect((await screen.findAllByText(/pin becomes a known feature/)).length).toBeGreaterThan(0);
    expect(writesTo(DECIDE)).toEqual([
      {
        name: DECIDE,
        args: {
          taskId: CRYSTAL_PIN.taskId,
          verb: 'promote',
          type: 'gas_hole',
          reason: 'Open every January',
        },
      },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('leaves it hidden without a reason (it takes nothing away)', async () => {
    open(MOREY_PIN);
    fireEvent.click(within(bar()).getByRole('button', { name: /Leave hidden/ }));
    expect((await screen.findAllByText(/stays off the skater map/)).length).toBeGreaterThan(0);
    expect(writesTo(DECIDE)).toEqual([
      { name: DECIDE, args: { taskId: MOREY_PIN.taskId, verb: 'leaveHidden' } },
    ]);
  });

  it('sends no promotion without a reason', () => {
    open(CRYSTAL_PIN);
    fireEvent.click(within(bar()).getByRole('button', { name: /Promote/ }));
    expect(h.writes).toEqual([]);
  });

  it('says a refusal in a toast naming the lake', async () => {
    h.writeAnswers[DECIDE] = () => {
      throw new ConvexError('This pin was hidden since the pass opened.');
    };
    open(MOREY_PIN);
    fireEvent.click(within(bar()).getByRole('button', { name: /Leave hidden/ }));
    expect((await screen.findAllByText('Not saved · Lake Morey')).length).toBeGreaterThan(0);
  });

  it('a pin left hidden offers Reopen from can, sends it, and says the lock’s words nowhere', async () => {
    h.search = { lane: 'promotion', tab: 'leftHidden', item: MOREY_LEFT_HIDDEN.taskId };
    h.answers['corpusTasks:item'] = () => ({ item: MOREY_LEFT_HIDDEN, pending: false });
    h.answers['corpusTasks:listPage'] = () => page([rowOf(MOREY_LEFT_HIDDEN)]);
    mount();
    expect(within(bar()).queryByRole('button', { name: /Promote/ })).toBeNull();
    expect(inspector().querySelector('[data-slot="promotion-refusal"]')).toBeNull();
    fireEvent.click(within(bar()).getByRole('button', { name: /Reopen/ }));
    expect((await screen.findAllByText(/is a candidate again/)).length).toBeGreaterThan(0);
    expect(writesTo('corpusPass:reopenCorpusTask')).toEqual([
      { name: 'corpusPass:reopenCorpusTask', args: { taskId: MOREY_LEFT_HIDDEN.taskId } },
    ]);
  });

  it('a decided pin opens locked: no bar', () => {
    open(CRYSTAL_PROMOTED);
    expect(within(inspector()).queryByRole('button', { name: /Promote/ })).toBeNull();
    expect(h.writes).toEqual([]);
  });
});
