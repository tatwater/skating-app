import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The pins, wired (`useTownPins` under `NamesTab`): the reads at the Convex hooks, the write's list
 * and `expected`, its receipts, and a list another staffer moved — an amber toast naming them, never
 * the red refusal.
 */

const mocks = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  asked: [] as Array<[string, unknown]>,
  calls: [] as Array<[string, unknown]>,
  can: new Set<string>(['body.identity', 'body.read']),
  announce: vi.fn(async () => {}),
  throwWith: null as unknown,
}));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    useQueries: (queries: Record<string, { query: never; args: unknown }>) =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query, args }]) => {
          mocks.asked.push([getFunctionName(query), args]);
          return [key, mocks.results.get(getFunctionName(query))];
        }),
      ),
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
      mocks.calls.push([getFunctionName(ref), args]);
      if (mocks.throwWith !== null) throw mocks.throwWith;
    },
  };
});
vi.mock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => mocks.can.has(c) }) }));
vi.mock('../../../shell/undo', () => ({ useUndo: () => ({ announce: mocks.announce }) }));
const toasts = vi.hoisted(
  () => [] as Array<{ tone?: string; title?: unknown; description?: unknown }>,
);
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (t: { tone?: string }) => toasts.push(t),
}));

import { api } from '@skating/convex/api';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { resetConsoleReads } from '@/components/admin/reads/consoleReads';
import { stubJsdomAnimations } from '../jsdomStubs';
import { NamesTab } from './NamesTab';
import { MASCOMA_NEAR, MASCOMA_PINS } from './namesFixtures';
import { PIN_WORDS, SEARCH_SETTLE_MS } from './useTownPins';

beforeAll(stubJsdomAnimations);

const ID = 'k17a2b3c4d5e6f7g8h9j0k1m2n3p4q5r';

beforeEach(() => {
  resetConsoleReads();
  mocks.results.clear();
  mocks.asked.length = 0;
  mocks.calls.length = 0;
  mocks.can = new Set(['body.identity', 'body.read']);
  mocks.announce.mockClear();
  mocks.throwWith = null;
  toasts.length = 0;
  mocks.results.set(getFunctionName(api.waterBodies.get), {
    available: true,
    body: { _id: ID, name: 'Mascoma Lake', type: 'lakePond', states: ['NH'], nameClaims: [] },
  });
  mocks.results.set(getFunctionName(api.bodyConsole.places), {
    towns: ['Enfield', 'Lebanon'],
    counties: ['Grafton'],
    states: ['NH'],
    computedAt: 1,
  });
  mocks.results.set(getFunctionName(api.bodyPins.pins), MASCOMA_PINS);
  mocks.results.set(getFunctionName(api.bodyPins.townsNear), MASCOMA_NEAR);
});

const location = () => screen.getByRole('region', { name: /Location/ });
const asked = (fn: string) => mocks.asked.filter(([name]) => name === fn);

describe('useTownPins', () => {
  it('reads the near towns only once the picker opens, and pins with the list it was built on', async () => {
    render(<NamesTab bodyId={ID} />);
    expect(asked('bodyPins:townsNear')).toEqual([]);
    await userEvent.click(within(location()).getByRole('button', { name: 'Pin a town' }));
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    expect(asked('bodyPins:townsNear').length).toBeGreaterThan(0);
    const first = picker.querySelector('[data-slot="town-offer"]') as HTMLElement;
    await userEvent.click(within(first).getByRole('button', { name: 'Pin' }));
    expect(mocks.calls).toEqual([
      [
        'waterBodies:setModeratorTowns',
        {
          waterBodyId: ID,
          townKeys: [...MASCOMA_PINS.keys, '33009-12345'],
          expected: [...MASCOMA_PINS.keys],
        },
      ],
    ]);
    expect(mocks.announce).toHaveBeenCalledWith({
      title: 'Pinned in Canaan',
      description: 'This body now lists under Canaan, NH',
      target: { targetType: 'waterbody', targetId: ID },
      subject: undefined,
    });
  });

  it('unpins with the reason, and says the state the lake left', async () => {
    render(<NamesTab bodyId={ID} />);
    await userEvent.click(within(location()).getByRole('button', { name: 'Unpin Hartford' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Across the river');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpin' }));
    await waitFor(() => expect(mocks.announce).toHaveBeenCalled());
    expect(mocks.calls[0]).toEqual([
      'waterBodies:setModeratorTowns',
      {
        waterBodyId: ID,
        townKeys: ['33009-33860'],
        expected: [...MASCOMA_PINS.keys],
        reason: 'Across the river',
      },
    ]);
    expect(mocks.announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Unpinned from Hartford',
        description: 'This body left Vermont’s lists',
      }),
    );
  });

  it('says a list another staffer moved in amber, naming them, and announces nothing', async () => {
    mocks.throwWith = new ConvexError({
      code: 'list_changed',
      message: 'moved',
      current: [],
      by: 'Sarah Whitcomb',
    });
    render(<NamesTab bodyId={ID} />);
    await userEvent.click(within(location()).getByRole('button', { name: 'Unpin Hanover' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Not on the water');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpin' }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toMatchObject({
      tone: 'warn',
      title: 'Sarah changed this body’s pins a moment ago.',
      description: PIN_WORDS.movedUnpin,
    });
    expect(mocks.announce).not.toHaveBeenCalled();
  });

  it('says a refusal in the write path’s red toast', async () => {
    mocks.throwWith = new ConvexError('A body is pinned in at most 8 towns');
    render(<NamesTab bodyId={ID} />);
    await userEvent.click(within(location()).getByRole('button', { name: 'Pin a town' }));
    const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
    const first = picker.querySelector('[data-slot="town-offer"]') as HTMLElement;
    await userEvent.click(within(first).getByRole('button', { name: 'Pin' }));
    await waitFor(() => expect(toasts.some((t) => t.tone === 'bad')).toBe(true));
    expect(toasts.some((t) => t.tone === 'warn')).toBe(false);
  });

  it('searches once typing settles, in the lake’s states and the near towns’', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<NamesTab bodyId={ID} />);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(within(location()).getByRole('button', { name: 'Pin a town' }));
      const picker = await screen.findByRole('dialog', { name: 'Pin a town' });
      await user.type(within(picker).getByRole('textbox', { name: 'Find a town' }), 'Nor');
      await act(async () => {
        vi.advanceTimersByTime(SEARCH_SETTLE_MS + 10);
      });
      expect(asked('bodyPins:findTowns').at(-1)).toEqual([
        'bodyPins:findTowns',
        { search: 'Nor', states: ['NH', 'VT'] },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws the pins without a button or × for a viewer who can’t edit names', () => {
    mocks.can = new Set(['body.read']);
    render(<NamesTab bodyId={ID} />);
    expect(within(location()).getByText('Sarah Whitcomb')).toBeTruthy();
    expect(within(location()).queryByRole('button', { name: 'Pin a town' })).toBeNull();
    expect(within(location()).queryByRole('button', { name: /Unpin/ })).toBeNull();
  });

  it('reads no pins for an id that can’t be a body', () => {
    render(<NamesTab bodyId="wb1" />);
    expect(asked('bodyPins:pins')).toEqual([]);
  });
});
