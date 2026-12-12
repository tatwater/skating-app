import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A lot's card, wired (`useLotCard`): open only while one of the body's lots is lit, the edit sent
 * as every field with `exact` and `expected`, the removal with its reason, each announced for Undo
 * on the lot — and a lot another staffer moved said amber, naming them.
 */

const mocks = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  asked: [] as string[],
  calls: [] as Array<[string, unknown]>,
  can: new Set<string>(['body.access']),
  announce: vi.fn(async () => {}),
  throwWith: null as unknown,
  answer: null as unknown,
}));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    useQueries: (queries: Record<string, { query: never }>) =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query }]) => {
          mocks.asked.push(getFunctionName(query));
          return [key, mocks.results.get(getFunctionName(query))];
        }),
      ),
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
      mocks.calls.push([getFunctionName(ref), args]);
      if (mocks.throwWith !== null) throw mocks.throwWith;
      return mocks.answer;
    },
  };
});
vi.mock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => mocks.can.has(c) }) }));
vi.mock('../../../shell/undo', () => ({ useUndo: () => ({ announce: mocks.announce }) }));
const toasts = vi.hoisted(() => [] as Array<{ tone?: string; title?: unknown }>);
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (t: { tone?: string }) => toasts.push(t),
}));

import { api } from '@skating/convex/api';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { resetConsoleReads } from '@/components/admin/reads/consoleReads';
import { stubJsdomAnimations } from '../jsdomStubs';
import { BODY_ID, LOT_ID, OFFICIAL_LOT, OSM_LOT } from './lotCardFixtures';
import { LOT_WORDS } from './lotCardModel';
import { openLotOf, useLotCard } from './useLotCard';

beforeAll(stubJsdomAnimations);

const LOTS = [{ id: LOT_ID, name: null, at: OSM_LOT.coord }];
const onLitChange = vi.fn();

function Host({ lit }: { lit: string | null }) {
  return <>{useLotCard({ bodyId: BODY_ID, lit, lots: LOTS, now: 0, onLitChange })}</>;
}

beforeEach(() => {
  resetConsoleReads();
  mocks.results.clear();
  mocks.asked.length = 0;
  mocks.calls.length = 0;
  mocks.can = new Set(['body.access']);
  mocks.announce.mockClear();
  mocks.throwWith = null;
  mocks.answer = null;
  toasts.length = 0;
  onLitChange.mockClear();
  mocks.results.set(getFunctionName(api.accessPoints.lotCard), OSM_LOT);
});

const theCard = () => screen.getByRole('region', { name: 'Back to access' });

describe('useLotCard', () => {
  it('opens only for one of the body’s lots, lit', () => {
    expect(openLotOf(`lot:${LOT_ID}`, LOTS)?.id).toBe(LOT_ID);
    expect(openLotOf('lot:elsewhere', LOTS)).toBeNull();
    expect(openLotOf(`putIn:${LOT_ID}`, LOTS)).toBeNull();
    expect(openLotOf(null, LOTS)).toBeNull();
    render(<Host lit={null} />);
    expect(screen.queryByRole('region', { name: 'Back to access' })).toBeNull();
    expect(mocks.asked).not.toContain('accessPoints:lotCard');
  });

  it('saves every field with exact and expected, announced on the lot', async () => {
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.type(within(theCard()).getByRole('textbox', { name: 'Name' }), 'North lot');
    await userEvent.click(within(theCard()).getByRole('button', { name: 'Unknown' }));
    await userEvent.click(within(theCard()).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(mocks.announce).toHaveBeenCalled());
    expect(mocks.calls).toEqual([
      [
        'accessPoints:setOfficialParking',
        {
          parkingAreaId: LOT_ID,
          coord: OSM_LOT.coord,
          name: 'North lot',
          amenities: ['toilets'],
          capacity: 12,
          waterBodyIds: [BODY_ID],
          exact: true,
          expected: OSM_LOT.expected,
        },
      ],
    ]);
    expect(mocks.announce).toHaveBeenCalledWith({
      title: LOT_WORDS.saved,
      description: LOT_WORDS.nowOfficial,
      target: { targetType: 'parkingArea', targetId: LOT_ID },
      subject: undefined,
    });
  });

  it('says nothing of becoming official for a lot that already is', async () => {
    mocks.results.set(getFunctionName(api.accessPoints.lotCard), OFFICIAL_LOT);
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.click(within(theCard()).getByRole('button', { name: 'Trail' }));
    await userEvent.click(within(theCard()).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(mocks.announce).toHaveBeenCalled());
    expect(mocks.announce).toHaveBeenCalledWith(
      expect.not.objectContaining({ description: expect.anything() }),
    );
  });

  it('removes with the reason, announces the undo on its own row, and closes the card', async () => {
    mocks.answer = { actionId: 'act1', putIns: 2 };
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.click(within(theCard()).getByRole('button', { name: 'Remove lot' }));
    await userEvent.type(within(theCard()).getByRole('textbox'), 'Gated');
    await userEvent.click(within(theCard()).getByRole('button', { name: /Remove lot/ }));
    await waitFor(() => expect(onLitChange).toHaveBeenCalledWith(null));
    expect(mocks.calls[0]).toEqual([
      'accessPoints:removeLot',
      { parkingAreaId: LOT_ID, reason: 'Gated', expected: OSM_LOT.expected },
    ]);
    expect(mocks.announce).toHaveBeenCalledWith({
      title: LOT_WORDS.removed,
      description: '2 put-ins now have no lot',
      target: { targetType: 'parkingArea', targetId: LOT_ID },
      actionId: 'act1',
      undoNeedsReason: false,
      subject: undefined,
    });
  });

  it('says a lot another staffer moved in amber, naming them, and keeps the card', async () => {
    mocks.throwWith = new ConvexError({
      code: 'changed_meanwhile',
      message: 'moved',
      by: 'Matt Lindqvist',
    });
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.click(within(theCard()).getByRole('button', { name: 'Trail' }));
    await userEvent.click(within(theCard()).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toMatchObject({
      tone: 'warn',
      title: 'Matt changed this lot a moment ago.',
    });
    expect(mocks.announce).not.toHaveBeenCalled();
    expect(onLitChange).not.toHaveBeenCalled();
  });

  it('says an import’s change in amber without naming anyone', async () => {
    mocks.throwWith = new ConvexError({
      code: 'changed_meanwhile',
      message: 'moved',
      machine: true,
    });
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.click(within(theCard()).getByRole('button', { name: 'Trail' }));
    await userEvent.click(within(theCard()).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toMatchObject({
      tone: 'warn',
      title: 'An automatic update changed this lot a moment ago.',
    });
  });

  it('says any other refusal in the write path’s red toast', async () => {
    mocks.throwWith = new ConvexError('That lot is already off the map.');
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.click(within(theCard()).getByRole('button', { name: 'Remove lot' }));
    await userEvent.type(within(theCard()).getByRole('textbox'), 'Gated');
    await userEvent.click(within(theCard()).getByRole('button', { name: /Remove lot/ }));
    await waitFor(() => expect(toasts.some((t) => t.tone === 'bad')).toBe(true));
    expect(onLitChange).not.toHaveBeenCalled();
  });

  it('reads the card without Save or Remove for a viewer who can’t edit access', () => {
    mocks.can = new Set(['body.read']);
    render(<Host lit={`lot:${LOT_ID}`} />);
    expect(within(theCard()).queryByRole('button', { name: /Save/ })).toBeNull();
    expect(within(theCard()).getByText('A lot')).toBeTruthy();
  });

  it('goes back to the tab from its head', async () => {
    render(<Host lit={`lot:${LOT_ID}`} />);
    await userEvent.click(within(theCard()).getByRole('button', { name: /Back to access/ }));
    expect(onLitChange).toHaveBeenCalledWith(null);
  });
});
