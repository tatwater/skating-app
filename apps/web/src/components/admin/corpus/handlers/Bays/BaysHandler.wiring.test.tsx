import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { page } from '../../corpusFixtures';
import type { BayParentsView } from '../../corpusTypes';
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
  HEBRON,
  HEBRON_DECIDED,
  HEBRON_PARENTS,
  MELVIN,
  MELVIN_PARENTS,
  rowOf,
  SNOWS_COVE,
  SNOWS_COVE_PARENTS,
} from './baysFixtures';
import type { BaysItem } from './baysModel';

/**
 * **The Orphan bays handler through the real route** (the shared harness): `?lane=orphan-bays&item=`
 * opens the bay in this handler, which asks `corpusBays.bayParents` for the task (while it is open)
 * and the outlines for its map, and sends each way out with the task and its parent, bay or class;
 * a landed decision is a receipt with Undo on the write's own row, a refusal a toast, a decided task
 * no bar and no candidates' read.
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

const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const bar = () =>
  must(
    [...inspector().querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
    'the bar',
  );

/** Open `item` in its lane with `parents` as `bayParents`' answer. */
function open(item: BaysItem, parents: BayParentsView = HEBRON_PARENTS) {
  const answer = { item, pending: false };
  h.search = { lane: 'orphan-bays', item: item.taskId };
  h.answers['corpusTasks:item'] = () => answer;
  h.answers['corpusBays:bayParents'] = () => parents;
  const rows = page([rowOf(item)]);
  h.answers['corpusTasks:listPage'] = (args) => (args.tab === 'decided' ? page([]) : rows);
  return mount();
}

describe('the Orphan bays handler, wired', () => {
  it('draws the bay in this handler, asks its candidates and outlines, and links its console', () => {
    h.here = `/admin/corpus?lane=orphan-bays&item=${HEBRON.taskId}`;
    open(HEBRON);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="corpus-placeholder-facts"]')).toBeNull();
    expect(argSets('corpusBays:bayParents')).toEqual([JSON.stringify({ taskId: HEBRON.taskId })]);
    // The bay, then the picked parent and the item's other holder.
    const holders = must(HEBRON.holders, 'holders').map((x) => x.id);
    expect(argSets('waterBodies:get')).toEqual(
      [HEBRON.body.id, ...holders].map((id) => JSON.stringify({ waterBodyId: id })),
    );
    expect(within(pane).getByRole('radio', { name: 'Newfound Lake' })).toBeChecked();
    expect(linkPlace(within(pane).getByRole('link', { name: /Open in Body/ }))).toEqual({
      path: `/admin/body/${HEBRON.body.id}`,
      search: { from: h.here },
    });
  });

  it('sends Make a bay with the parent picked, and announces it with Undo', async () => {
    open(HEBRON);
    fireEvent.click(within(bar()).getByRole('button', { name: /Make a bay of Newfound Lake/ }));
    expect((await screen.findAllByText(/Is a bay of Newfound Lake now/)).length).toBeGreaterThan(0);
    expect(writesTo('corpusBays:makeBay')).toEqual([
      {
        name: 'corpusBays:makeBay',
        args: { taskId: HEBRON.taskId, parentId: must(HEBRON_PARENTS.candidates[0], 'lake').id },
      },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('sends Demote to landmark with the parent picked', async () => {
    open(HEBRON);
    fireEvent.click(within(bar()).getByRole('button', { name: /Demote to landmark/ }));
    await screen.findAllByText(/Is a landmark on Newfound Lake now/);
    expect(writesTo('corpusBays:bayToLandmark').map((w) => w.args)).toEqual([
      { taskId: HEBRON.taskId, parentId: must(HEBRON_PARENTS.candidates[0], 'lake').id },
    ]);
  });

  it('a bay that only touches its lake sends Demote with that lake; Make a bay isn’t drawn (D329)', async () => {
    open(SNOWS_COVE, SNOWS_COVE_PARENTS);
    expect(within(bar()).queryByRole('button', { name: /Make a bay/ })).toBeNull();
    expect(within(inspector()).getAllByText(/sits beside the lake, not inside it/)).toHaveLength(1);
    fireEvent.click(within(bar()).getByRole('button', { name: /Demote to landmark/ }));
    await screen.findAllByText(/Is a landmark on Wequaquet Lake now/);
    expect(writesTo('corpusBays:bayToLandmark').map((w) => w.args)).toEqual([
      { taskId: SNOWS_COVE.taskId, parentId: must(SNOWS_COVE_PARENTS.candidates[0], 'lake').id },
    ]);
  });

  it('sends Not a bay with the class picked from its menu', async () => {
    const user = userEvent.setup();
    open(HEBRON);
    await user.click(within(bar()).getByRole('button', { name: /Not a bay/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Wetland' }));
    await screen.findAllByText(/Stays its own body, as Wetland/);
    expect(writesTo('corpusBays:notABay').map((w) => w.args)).toEqual([
      {
        taskId: HEBRON.taskId,
        bodyClass: 'wetland',
        shown: HEBRON.body.cls,
        evidence: HEBRON.evidence,
      },
    ]);
  });

  it('sends the fold with the bay its lake already holds (D323)', async () => {
    open(MELVIN, MELVIN_PARENTS);
    // Four long buttons may fold into *More*; the key reaches the fold wherever it is drawn.
    const button = within(bar()).queryByRole('button', { name: /Fold into/ });
    if (button !== null) fireEvent.click(button);
    else {
      const user = userEvent.setup();
      await user.click(within(bar()).getByRole('button', { name: 'More actions' }));
      await user.click(await screen.findByRole('menuitem', { name: /Fold into/ }));
    }
    await screen.findAllByText(/Folded into Lake Winnipesaukee’s Melvin Bay/);
    expect(writesTo('corpusBays:foldIntoBay').map((w) => w.args)).toEqual([
      {
        taskId: MELVIN.taskId,
        subAreaId: must(must(MELVIN_PARENTS.candidates[0], 'lake').existingBay, 'bay').id,
      },
    ]);
  });

  it('says a refusal in a toast naming the bay, and announces nothing', async () => {
    h.writeAnswers['corpusBays:makeBay'] = () => {
      throw new ConvexError('The clip would keep less than a quarter of the bay.');
    };
    open(HEBRON);
    fireEvent.click(within(bar()).getByRole('button', { name: /Make a bay of Newfound Lake/ }));
    expect((await screen.findAllByText('Not saved · Hebron Bay')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Is a bay of Newfound Lake now/)).toBeNull();
  });

  it('a decided bay opens locked: no bar, no candidates read, nothing to send', () => {
    open(HEBRON_DECIDED);
    expect(inspector().querySelector('[data-slot="bays-actions"]')).toBeNull();
    expect(argSets('corpusBays:bayParents')).toEqual([]);
    expect(within(inspector()).getAllByText(/Kate Donovan/).length).toBeGreaterThan(0);
    expect(h.writes).toEqual([]);
  });
});
