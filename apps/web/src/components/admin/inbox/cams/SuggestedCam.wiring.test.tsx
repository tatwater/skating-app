import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/kit/toast';
import { KeysProvider } from '@/lib/keys';
import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { UndoProvider } from '../../shell/undo';
import type { RequestItem } from '../handlers/Request/requestModel';
import { LANES } from '../list/inboxFixtures';
import type { InboxItemView } from '../list/inboxTypes';
import { harness as h, installInboxRouteMocks, must, resetHarness } from '../testing/routeHarness';
import {
  LIVE,
  PAGE,
  REQUEST_ID,
  SUGGEST_NOW,
  SUGGESTED_ITEM,
  SUGGESTED_TWICE,
} from './suggestionFixtures';
import type { Suggestion } from './suggestionModel';

/**
 * **A suggested camera through the Inbox's real route and view**: one press adds what the pane says it
 * adds, a question left open goes through the form, and declining sends the note they'll read.
 */
const writes = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  refuse: {} as Record<string, Error>,
}));
vi.doMock('convex/react', async (orig) => {
  const write = (ref: never) => {
    const name = getFunctionName(ref);
    return async (args: Record<string, unknown>) => {
      writes.calls.push({ name, args });
      if (writes.refuse[name]) throw writes.refuse[name];
      return { ...args, itemId: null, actionId: 'ma_1', undoable: true, undoNeedsReason: false };
    };
  };
  return {
    ...(await orig<typeof import('convex/react')>()),
    useAction: write,
    useMutation: write,
  };
});
vi.doMock('../../cams/placing/CamPlaceMap', async (orig) => {
  const actual = await orig<typeof import('../../cams/placing/CamPlaceMap')>();
  return {
    ...actual,
    CamPlaceMap: ({ mode: _, ...p }: Parameters<typeof actual.CamPlaceMap>[0]) => (
      <actual.CamPlaceMapStill {...p} width={390} height={320} />
    ),
  };
});
const { Route } = await installInboxRouteMocks();

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      cancel() {},
      pause() {},
      play() {},
      currentTime: 0,
      finished: Promise.resolve(),
    }),
  });
  stubJsdomAnimations();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SUGGEST_NOW);
  resetHarness();
  writes.calls = [];
  writes.refuse = {};
  h.lanes = LANES;
  h.answers['waterBodies:get'] = () => ({ available: false });
});
afterEach(() => vi.useRealTimers());

const page = () => (
  <Toaster>
    <UndoProvider server={{ latestOwn: async () => null, run: async () => {} }}>
      <Route />
    </UndoProvider>
  </Toaster>
);
const open = (suggestion: Suggestion | null | undefined, item: RequestItem = SUGGESTED_ITEM) => {
  h.search = { lane: 'requests', item: item.itemId };
  h.answers['inbox:item'] = () => ({ item: item as InboxItemView, pending: false });
  h.answers['lakeCamsAsks:suggestion'] = () => suggestion;
  return render(page(), { wrapper: KeysProvider });
};
const pane = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const press = (name: string | RegExp, root: HTMLElement = pane()) =>
  fireEvent.click(within(root).getByRole('button', { name }));
const sent = (name: string) => writes.calls.filter((c) => c.name === name).map((c) => c.args);
const ADD = 'lakeCamsAsks:approveSuggestion';

describe('a suggested camera', () => {
  it('reads the ask it decides, and links to the lake', () => {
    open(LIVE);
    expect(h.asked.find((a) => a.name === 'lakeCamsAsks:suggestion')?.args).toEqual({
      requestId: REQUEST_ID,
    });
    expect(pane()).toHaveTextContent('Add a lake camera');
    expect(pane()).toHaveTextContent('Kate placed the pin and turned it');
    expect(within(pane()).getByRole('link', { name: /Open youtube\.com/ })).toHaveAttribute(
      'href',
      LIVE.address,
    );
  });

  it('one that’s ready goes up in one press, where the pin was moved to', async () => {
    open(LIVE);
    press('Leave out the direction');
    press(/^Approve/);
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
    expect(sent(ADD)[0]).toMatchObject({
      requestId: REQUEST_ID,
      name: 'Mascoma Lake camera',
      source: { kind: 'youtube', channelId: 'UCabcdefghijklmnopqrstuv' },
      placement: { point: LIVE.placed?.point },
    });
    expect(sent(ADD)[0]?.placement).not.toHaveProperty('bearingDeg');
    expect(sent('corpusRequests:approve')).toEqual([]);
    expect((await screen.findAllByText(/Camera added/)).length).toBeGreaterThan(0);
  });

  it('YouTube hears nothing of a stream until its player is asked for', () => {
    open(LIVE);
    expect(document.querySelector('iframe')).toBeNull();
    press('Watch live');
    expect(document.querySelector('iframe')?.src).toMatch(
      /^https:\/\/www\.youtube-nocookie\.com\/embed\//,
    );
  });

  it('one that isn’t opens the form instead, and goes up from there', async () => {
    const unnamed = {
      ...LIVE,
      youTube: { ...must(LIVE.youTube, 'what YouTube said'), title: 'Cam 2' },
    };
    open(unnamed);
    expect(pane()).toHaveTextContent('Not ready yet.');
    press(/^Approve/);
    await within(pane()).findByRole('button', { name: 'Back to the request' });
    expect(writes.calls).toEqual([]);
    press('Back to the request');
    expect(pane()).toHaveTextContent('What we checked');
  });

  it('what goes up can be changed first; refused, the form stays with what was typed', async () => {
    writes.refuse[ADD] = new ConvexError('That camera’s on file already.');
    open(PAGE);
    press('Change what goes up');
    const name = await within(pane()).findByRole('textbox', { name: /^Name/ });
    fireEvent.change(name, { target: { value: 'Shore Road beach' } });
    press(/^Add/);
    expect((await screen.findAllByText(/That camera’s on file already/)).length).toBeGreaterThan(0);
    expect(sent(ADD)[0]).toMatchObject({ name: 'Shore Road beach' });
    expect(sent(ADD)[0]).not.toHaveProperty('placement');
    expect(within(pane()).getByRole('textbox', { name: /^Name/ })).toHaveValue('Shore Road beach');
  });

  it('added from the form and taken back, it’s the request again', async () => {
    const { rerender } = open(PAGE);
    press('Change what goes up');
    await within(pane()).findByRole('textbox', { name: /^Name/ });
    press(/^Add/);
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
    await waitFor(() =>
      expect(within(pane()).queryByRole('button', { name: 'Back to the request' })).toBeNull(),
    );
    rerender(page());
    expect(pane()).toHaveTextContent('What we checked');
  });

  it('somebody else sending the same link takes nothing from the form, or from a moved pin', async () => {
    const { rerender } = open(LIVE);
    press('Leave out the direction');
    press('Change what goes up');
    const name = await within(pane()).findByRole('textbox', { name: /^Name/ });
    fireEvent.change(name, { target: { value: 'Shore Road beach' } });
    const newer = 'rq_newer' as typeof REQUEST_ID;
    const [kate, luc] = SUGGESTED_TWICE.asks;
    const item: RequestItem = {
      ...SUGGESTED_TWICE,
      primaryRequestId: newer,
      asks: [{ ...must(luc, 'the newer ask'), requestId: newer }, must(kate, 'the first ask')],
    };
    h.answers['inbox:item'] = () => ({ item: item as InboxItemView, pending: false });
    for (const answer of [undefined, { ...LIVE, requestId: newer }]) {
      h.answers['lakeCamsAsks:suggestion'] = () => answer;
      rerender(page());
      expect(within(pane()).getByRole('textbox', { name: /^Name/ })).toHaveValue(
        'Shore Road beach',
      );
    }
    press(/^Add/);
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
    expect(sent(ADD)[0]).toMatchObject({ requestId: newer, name: 'Shore Road beach' });
    expect(sent(ADD)[0]?.placement).toEqual({ point: LIVE.placed?.point });
  });

  it('another person’s pin is one the map opens on, never one off its edge', async () => {
    const { rerender } = open(LIVE);
    const at = () =>
      must(pane().querySelector('[data-slot="cam-wedge"]'), 'the wedge').getAttribute('points');
    const before = at();
    const theirs = 'rq_theirs' as typeof REQUEST_ID;
    const placed = must(LIVE.placed, 'the pin');
    h.answers['lakeCamsAsks:suggestion'] = () => ({
      ...LIVE,
      placed: { ...placed, requestId: theirs, point: { lat: 43.66, lng: -72.19 } },
    });
    rerender(page());
    // The map has gone to it, so it's drawn just where the first one was.
    expect(at()).toBe(before);
    press(/^Approve/);
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
    expect(sent(ADD)[0]?.placement).toMatchObject({ point: { lat: 43.66, lng: -72.19 } });
  });

  const theirs = (point: { lat: number; lng: number }) => ({
    ...LIVE,
    placed: { ...must(LIVE.placed, 'the pin'), requestId: 'rq_theirs' as typeof REQUEST_ID, point },
  });
  const wedge = () =>
    must(pane().querySelector('[data-slot="cam-wedge"]'), 'the wedge').getAttribute('points');

  it('a pin that comes in behind the form isn’t sent unseen', async () => {
    const { rerender } = open(LIVE);
    press('Change what goes up');
    await within(pane()).findByRole('textbox', { name: /^Name/ });
    h.answers['lakeCamsAsks:suggestion'] = () => theirs({ lat: 43.66, lng: -72.19 });
    rerender(page());
    press(/^Add/);
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
    expect(sent(ADD)[0]?.placement).toMatchObject({ point: LIVE.placed?.point });
  });

  it('one put back is where the map is, and a moved one keeps its map', () => {
    const { rerender } = open(LIVE);
    const first = wedge();
    fireEvent.click(within(pane()).getByRole('button', { name: 'Leave out the spot' }));
    h.answers['lakeCamsAsks:suggestion'] = () => theirs({ lat: 43.66, lng: -72.19 });
    rerender(page());
    press('Put it back');
    expect(wedge()).toBe(first);
  });

  it('is only put back where a skater had put it', () => {
    const at = (lng: number, lat: number) => [lng, lat];
    const ring = [at(-72.2, 43.6), at(-72.1, 43.6), at(-72.1, 43.7), at(-72.2, 43.6)];
    h.answers['waterBodies:get'] = () => ({
      available: true,
      body: { polygon: { type: 'Polygon', coordinates: [ring] } },
    });
    open({ ...LIVE, placed: null });
    const map = must(pane().querySelector('[data-slot="cam-place-map"]'), 'the map');
    fireEvent.pointerDown(map, { clientX: 40, clientY: 40, button: 0, isPrimary: true });
    fireEvent.pointerUp(map, { clientX: 40, clientY: 40, button: 0, isPrimary: true });
    expect(within(pane()).getByRole('button', { name: 'Leave out the spot' })).toBeInTheDocument();
    expect(within(pane()).queryByRole('button', { name: 'Put it back' })).toBeNull();
  });

  it('a pin that’s wrong can be left out, and nothing is sent of it', async () => {
    open(LIVE);
    press('Leave out the spot');
    expect(within(pane()).queryByRole('button', { name: 'Leave out the spot' })).toBeNull();
    // The button's gone, and the focus hasn't.
    expect(document.activeElement).toContainElement(
      within(pane()).getByRole('button', { name: 'Put it back' }),
    );
    expect(document.body).not.toHaveFocus();
    press('Put it back');
    expect(within(pane()).queryByRole('button', { name: 'Put it back' })).toBeNull();
    expect(document.body).not.toHaveFocus();
    press('Leave out the spot');
    press(/^Approve/);
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
    expect(sent(ADD)[0]).not.toHaveProperty('placement');
  });

  it('declining sends the note they’ll read', async () => {
    open(PAGE);
    press(/^Decline/);
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'It points at a road.' },
    });
    press(/^Decline/, dialog);
    await waitFor(() => expect(sent('corpusRequests:decline')).toHaveLength(1));
    expect(sent('corpusRequests:decline')[0]).toMatchObject({
      requestId: REQUEST_ID,
      note: 'It points at a road.',
    });
  });

  it('YouTube can be asked again, and its refusal is a toast', async () => {
    writes.refuse['lakeCamsAsks:lookAgain'] = new ConvexError('YouTube didn’t answer.');
    open(LIVE);
    press('Ask YouTube again');
    expect((await screen.findAllByText('YouTube didn’t answer.')).length).toBeGreaterThan(0);
    expect(sent('lakeCamsAsks:lookAgain')).toEqual([{ requestId: REQUEST_ID }]);
  });

  it('only a video can be asked about, and only what we’d show needs its site’s terms read', () => {
    open(LIVE);
    expect(pane()).toHaveTextContent('Look for a no on their site');
    cleanup();
    open(PAGE);
    expect(pane()).not.toHaveTextContent('Look for a no on their site');
    expect(within(pane()).queryByRole('button', { name: 'Ask YouTube again' })).toBeNull();
  });

  it('someone who may not answer sees why, and changes nothing', () => {
    const no = 'Requires moderator role';
    open(LIVE, { ...SUGGESTED_ITEM, can: { approve: no, decline: no } });
    expect(pane()).toHaveTextContent(no);
    for (const name of ['Change what goes up', 'Leave out the direction', 'Ask YouTube again'])
      expect(within(pane()).queryByRole('button', { name })).toBeNull();
  });

  it('says so while it loads, when it’s gone, and when it can’t be read', () => {
    const { unmount } = open(undefined);
    expect(within(pane()).getByLabelText('Loading the suggestion')).toBeInTheDocument();
    unmount();
    const gone = open(null);
    expect(pane()).toHaveTextContent('That suggestion isn’t here any more.');
    gone.unmount();
    open({ failed: true, pending: false, retry: () => {} } as never);
    expect(pane()).toHaveTextContent('This suggestion couldn’t be read.');
  });
});
