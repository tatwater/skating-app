import { placeNameRef } from '@skating/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
  FLATS_DISMISSED,
  HEROS,
  HEROS_PLACED,
  NARROWS,
  rowOf,
  TOWN_LINE,
} from './placeNamesFixtures';
import type { PlaceNameItem } from './placeNamesModel';

/**
 * **The Place names handler through the real route** (the shared harness):
 * `?lane=place-names&item=placeName:<id>` opens the name in this handler — found by the registry, not
 * imported — which asks each lake card's outline, searches *Another lake* over every body, and sends
 * `corpusPlaceNames.setLake`, `dismiss`, `reopen` and `setSpellings` with the name and what changed;
 * a landed decision is a receipt with Undo on the write's own row, a refusal a toast, a placed name
 * no bar.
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

const SET_LAKE = 'corpusPlaceNames:setLake';
const DISMISS = 'corpusPlaceNames:dismiss';
const REOPEN = 'corpusPlaceNames:reopen';
const SPELLINGS = 'corpusPlaceNames:setSpellings';
const inspector = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const bar = () =>
  must(
    [...inspector().querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
      (t) => t.closest('[data-slot="action-bar-measure"]') === null,
    ),
    'the bar',
  );

/** Open `item` in its lane (its tab by its status); one answer object for every render. */
function open(item: PlaceNameItem) {
  const answer = { item, pending: false };
  h.search = {
    lane: 'place-names',
    item: placeNameRef(item.id),
    ...(item.status !== 'open' && { tab: item.status }),
  };
  h.answers['corpusTasks:item'] = () => answer;
  const rows = page([rowOf(item)]);
  h.answers['corpusTasks:listPage'] = () => rows;
  // The write answers as GR30's verbs do: the place name, its audit row, the undo offer.
  for (const name of [SET_LAKE, DISMISS, REOPEN, SPELLINGS]) {
    h.writeAnswers[name] = (args) => ({
      placeNameId: args.id,
      actionId: WIRED_ACTION_ID,
      undoable: true,
      undoNeedsReason: false,
    });
  }
  return mount();
}

describe('the Place names handler, wired', () => {
  it('draws the name in this handler, asks each lake card’s outline, and reads no decided tail', () => {
    open(HEROS);
    const pane = inspector();
    expect(pane.querySelector('[data-slot="corpus-placeholder-facts"]')).toBeNull();
    expect(pane.querySelector('[data-slot="place-names-spellings"]')).not.toBeNull();
    expect(argSets('waterBodies:get')).toEqual(
      HEROS.lakes.map((l) => JSON.stringify({ waterBodyId: l.id })),
    );
    expect(lastArgs('corpusTasks:item')).toMatchObject({ ref: placeNameRef(HEROS.id) });
    expect(argSets('corpusTasks:listPage').some((a) => a.includes('"decided"'))).toBe(false);
  });

  it('sorts the list by mentions both ways from its head, the order in the URL and the read', async () => {
    const went: Record<string, unknown>[] = [];
    h.navigate = (opts) => went.push(opts.search);
    open(HEROS);
    // Most first by default: the read asks no order (the server's default).
    expect(lastArgs('corpusTasks:listPage')).not.toHaveProperty('order');
    await userEvent.click(screen.getByRole('button', { name: /Mentions/ }));
    // Another order is another list: the name opened from the list stays only by link.
    expect(went.at(-1)).toMatchObject({ lane: 'place-names', dir: 'asc' });
    h.search = { lane: 'place-names', dir: 'asc' };
    mount();
    expect(lastArgs('corpusTasks:listPage')).toMatchObject({ lane: 'placeNames', order: 'asc' });
    await userEvent.click(
      screen.getAllByRole('button', { name: /Mentions/ }).at(-1) as HTMLElement,
    );
    expect(went.at(-1)).not.toHaveProperty('dir');
  });

  it('hands a name with a lake to its lake’s Places tab, the name lit, and back (D326)', () => {
    h.here = `/admin/corpus?lane=place-names&item=${placeNameRef(NARROWS.id)}`;
    open(NARROWS);
    const link = within(inspector()).getByRole('link', { name: /Place it in Body/ });
    expect(linkPlace(link)).toEqual({
      path: `/admin/body/${NARROWS.lake?.id}`,
      search: { tab: 'places', lit: placeNameRef(NARROWS.id), from: h.here },
    });
  });

  it('draws no way into Body for a name with no lake', () => {
    open(HEROS);
    expect(within(inspector()).queryByRole('link', { name: /Place it in Body/ })).toBeNull();
  });

  it('sets the suggested lake, and announces it with Undo on the write’s own row', async () => {
    open(HEROS);
    fireEvent.click(within(bar()).getByRole('button', { name: /Set Lake Champlain/ }));
    expect(
      (await screen.findAllByText(/“Hero’s Welcome” is on Lake Champlain/)).length,
    ).toBeGreaterThan(0);
    expect(writesTo(SET_LAKE)).toEqual([
      { name: SET_LAKE, args: { id: HEROS.id, waterBodyId: HEROS.lakes[0]?.id } },
    ]);
    expect((await screen.findAllByRole('button', { name: /Undo/ })).length).toBeGreaterThan(0);
  });

  it('dismisses with the reason picked from the menu', async () => {
    open(HEROS);
    await userEvent.click(within(bar()).getByRole('button', { name: /^Dismiss/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Outside the region' }));
    await screen.findAllByText(/“Hero’s Welcome” is dismissed/);
    expect(writesTo(DISMISS)).toEqual([
      { name: DISMISS, args: { id: HEROS.id, reason: 'outside_region' } },
    ]);
  });

  it('changes the spellings, sending the name and its aliases after the change', async () => {
    open(HEROS);
    fireEvent.click(
      within(inspector()).getByRole('button', { name: 'Make “Heros Welcome” the name' }),
    );
    await screen.findAllByText(/“Heros Welcome” is the name now/);
    expect(writesTo(SPELLINGS)).toEqual([
      {
        name: SPELLINGS,
        args: {
          id: HEROS.id,
          name: 'Heros Welcome',
          aliases: ['Hero’s Welcome', 'the Hero’s Welcome store'],
        },
      },
    ]);
  });

  it('finds another lake by name and sets it', async () => {
    h.answers['waterBodies:searchByName'] = () => [
      { waterBodyId: 'wbpleasant'.padEnd(32, '0'), name: 'Pleasant Lake', states: ['NH'] },
    ];
    open(TOWN_LINE);
    await userEvent.type(
      within(inspector()).getByRole('searchbox', { name: 'Search any body' }),
      'pleasant',
    );
    await waitFor(() =>
      expect(lastArgs('waterBodies:searchByName')).toMatchObject({
        query: 'pleasant',
        bodiesOnly: true,
      }),
    );
    fireEvent.click(await within(inspector()).findByRole('button', { name: /Pleasant Lake/ }));
    // The lake found gets a card of its own, its outline read as every other card's.
    await waitFor(() =>
      expect(argSets('waterBodies:get')).toContain(
        JSON.stringify({ waterBodyId: 'wbpleasant'.padEnd(32, '0') }),
      ),
    );
    fireEvent.click(within(bar()).getByRole('button', { name: /Set Pleasant Lake/ }));
    await screen.findAllByText(/is on Pleasant Lake/);
    expect(writesTo(SET_LAKE).map((w) => w.args.waterBodyId)).toEqual([
      'wbpleasant'.padEnd(32, '0'),
    ]);
  });

  it('says an empty Placed or Dismissed tab holds nothing decided, never nothing open', () => {
    const empty = page([]);
    h.answers['corpusTasks:listPage'] = () => empty;
    for (const tab of ['placed', 'dismissed'] as const) {
      h.search = { lane: 'place-names', tab };
      const view = mount();
      expect(within(view.container).getAllByText('Nothing decided yet').length).toBeGreaterThan(0);
      expect(within(view.container).queryByText('Nothing open')).toBeNull();
      view.unmount();
    }
  });

  it('reopens a dismissed name', async () => {
    open(FLATS_DISMISSED);
    fireEvent.click(within(bar()).getByRole('button', { name: /Reopen/ }));
    await screen.findAllByText(/“the flats” is open again/);
    expect(writesTo(REOPEN)).toEqual([{ name: REOPEN, args: { id: FLATS_DISMISSED.id } }]);
  });

  it('says a refusal in a toast naming the name, and announces nothing', async () => {
    open(HEROS);
    h.writeAnswers[SET_LAKE] = () => {
      throw new ConvexError('That lake is not on the map');
    };
    fireEvent.click(within(bar()).getByRole('button', { name: /Set Lake Champlain/ }));
    expect((await screen.findAllByText('Not saved · “Hero’s Welcome”')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/is on Lake Champlain/)).toBeNull();
  });

  it('a placed name opens locked: no bar, nothing to send', () => {
    open(HEROS_PLACED);
    expect(within(inspector()).queryByRole('button', { name: /^Set / })).toBeNull();
    expect(within(inspector()).getAllByText(/Kate Donovan/).length).toBeGreaterThan(0);
    expect(h.writes).toEqual([]);
  });
});
