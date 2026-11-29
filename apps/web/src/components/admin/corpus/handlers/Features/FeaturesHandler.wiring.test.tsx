import { featureRef } from '@skating/core';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { page } from '../../corpusFixtures';
import {
  argSets,
  harness as h,
  installCorpusRouteMocks,
  lastArgs,
  linkPlace,
  must,
  resetHarness,
  WIRED_ACTION_ID,
  writesTo,
} from '../../testing/routeHarness';
import {
  FAIRLEE_DEMOTED,
  FAIRLEE_REFUSED,
  INLET_NO_CAPABILITY,
  NORTH_COVE,
  rowOf,
} from './featuresFixtures';
import type { FeatureItem } from './featuresModel';

/**
 * **The Known features handler through the real route** (the shared harness):
 * `?lane=known-features&item=feature:<id>` opens the feature in this handler — found by the registry,
 * not imported — which asks its lake's outline for the head map, links to the lake's Hazards tab with
 * the feature lit, and sends `bodyFeatures.demote` with its reason or `reactivate` with an optional
 * one; a landed decision is a receipt with Undo on the write's own row, a refusal a toast, a refused
 * verb a line in the body and no button.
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

const DEMOTE = 'bodyFeatures:demote';
const REACTIVATE = 'bodyFeatures:reactivate';
const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const bar = () =>
  must(
    [...inspector().querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
    'the bar',
  );

/** Open `item` in its lane (its tab by its state); one answer object for every render. */
function open(item: FeatureItem) {
  const answer = { item, pending: false };
  h.search = {
    lane: 'known-features',
    item: featureRef(item.feature),
    ...(!item.active && { tab: 'demoted' }),
  };
  h.answers['corpusTasks:item'] = () => answer;
  const rows = page([rowOf(item)]);
  h.answers['corpusTasks:listPage'] = () => rows;
  for (const name of [DEMOTE, REACTIVATE]) {
    h.writeAnswers[name] = (args) => ({
      bodyFeatureId: args.bodyFeatureId,
      actionId: WIRED_ACTION_ID,
      undoable: true,
      undoNeedsReason: name === REACTIVATE,
    });
  }
  return mount();
}

describe('the Known features handler, wired', () => {
  it('draws the feature in this handler, asks its lake’s outline, and reads no decided tail', () => {
    open(NORTH_COVE);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="corpus-placeholder-facts"]')).toBeNull();
    expect(pane.querySelector('[data-slot="features-origin"]')).not.toBeNull();
    expect(argSets('waterBodies:get')).toEqual([
      JSON.stringify({ waterBodyId: NORTH_COVE.body.id }),
    ]);
    expect(lastArgs('corpusTasks:item')).toMatchObject({ ref: featureRef(NORTH_COVE.feature) });
    expect(argSets('corpusTasks:listPage').some((a) => a.includes('"decided"'))).toBe(false);
    // The list draws the card: its kind, its title, where it came from.
    const grid = screen.getByRole('grid', { name: 'Known features' });
    expect(within(grid).getByText('North cove')).toBeTruthy();
    expect(within(grid).getByText('From a pattern · 3 of 4 winters')).toBeTruthy();
    expect(within(grid).getByRole('img', { name: /North cove: its shape/ })).toBeTruthy();
  });

  it('opens the lake’s Hazards tab with the feature lit, and back', () => {
    h.here = `/admin/corpus?lane=known-features&item=${featureRef(NORTH_COVE.feature)}`;
    open(NORTH_COVE);
    const link = within(inspector()).getByRole('link', { name: /Open in Body/ });
    expect(linkPlace(link)).toEqual({
      path: `/admin/body/${NORTH_COVE.body.id}`,
      search: { tab: 'hazards', lit: featureRef(NORTH_COVE.feature), from: h.here },
    });
  });

  it('demotes with its reason, and announces it with Undo on the write’s own row', async () => {
    open(NORTH_COVE);
    await userEvent.type(
      within(inspector()).getByPlaceholderText('Why this should come off the map'),
      'A one-off',
    );
    fireEvent.click(within(bar()).getByRole('button', { name: /Demote/ }));
    expect((await screen.findAllByText(/North cove is off the map/)).length).toBeGreaterThan(0);
    expect(writesTo(DEMOTE)).toEqual([
      { name: DEMOTE, args: { bodyFeatureId: NORTH_COVE.feature, reason: 'A one-off' } },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('a demote with no reason sends nothing and says so under the field', async () => {
    open(NORTH_COVE);
    fireEvent.click(within(bar()).getByRole('button', { name: /Demote/ }));
    expect(await within(inspector()).findByText('A reason is required')).toBeTruthy();
    expect(writesTo(DEMOTE)).toEqual([]);
  });

  it('reactivates a demoted feature, its reason optional', async () => {
    open(FAIRLEE_DEMOTED);
    fireEvent.click(within(bar()).getByRole('button', { name: /Reactivate/ }));
    await screen.findAllByText(/Lake Fairlee is back on the map/);
    expect(writesTo(REACTIVATE)).toEqual([
      { name: REACTIVATE, args: { bodyFeatureId: FAIRLEE_DEMOTED.feature } },
    ]);
  });

  it('says a refusal in a toast naming the feature, and announces nothing', async () => {
    open(NORTH_COVE);
    h.writeAnswers[DEMOTE] = () => {
      throw new ConvexError('This feature is already off the map.');
    };
    await userEvent.type(
      within(inspector()).getByPlaceholderText('Why this should come off the map'),
      'r',
    );
    fireEvent.click(within(bar()).getByRole('button', { name: /Demote/ }));
    expect((await screen.findAllByText('Not saved · North cove')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/North cove is off the map/)).toBeNull();
  });

  it('a refused verb is no button: its reason is said once in the body', () => {
    open(FAIRLEE_REFUSED);
    expect(within(inspector()).queryByRole('button', { name: /Reactivate/ })).toBeNull();
    expect(
      within(inspector()).getAllByText(
        'This feature’s pattern has been promoted again since; demote that one first.',
      ),
    ).toHaveLength(1);
    expect(h.writes).toEqual([]);
  });

  it('a viewer without the capability is offered no Demote: the reason said once', () => {
    open(INLET_NO_CAPABILITY);
    expect(within(inspector()).queryByRole('button', { name: /Demote/ })).toBeNull();
    expect(within(inspector()).getByText('Requires moderator role')).toBeTruthy();
    expect(h.writes).toEqual([]);
  });
});
