import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The tab's one `ledger.totals` read: asked with no clock, only of a viewer holding `machinery.read`
 * (a moderator is withheld — nothing asked, nothing toasted), and handed down through the context.
 */

const mocks = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  asked: [] as { name: string; args: unknown }[],
}));

const toasts = vi.hoisted(() => vi.fn());
vi.mock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    useQuery: () => undefined,
    useQueries: (
      queries: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>,
    ) =>
      Object.fromEntries(
        Object.entries(queries).map(([name, q]) => {
          mocks.asked.push({ name: getFunctionName(q.query), args: q.args });
          return [name, mocks.results.get(getFunctionName(q.query))];
        }),
      ),
  };
});

const { LedgerTotalsFixture, sameLedgerTotals, useLedgerTotals, useLedgerTotalsRead } =
  await import('./ledgerTotals');
const { EMPTY_LEDGER, FILLED_LEDGER } = await import('./ledger/ledgerFixtures');

beforeEach(() => {
  mocks.results.clear();
  mocks.asked.length = 0;
  toasts.mockReset();
});

const askedTotals = () => mocks.asked.filter((a) => a.name === 'ledger:totals');

describe('the ledger’s totals read', () => {
  it('a viewer without machinery.read is withheld: nothing asked, nothing toasted', () => {
    mocks.results.set('ledger:totals', FILLED_LEDGER.totals);
    const { result } = renderHook(() => useLedgerTotalsRead(false));
    expect(result.current).toEqual({ totals: undefined, withheld: true });
    expect(askedTotals()).toEqual([]);
    expect(toasts).not.toHaveBeenCalled();
  });

  it('an admin asks it with no clock, and holds the answer — one value per answer', () => {
    mocks.results.set('ledger:totals', FILLED_LEDGER.totals);
    const { result, rerender } = renderHook(() => useLedgerTotalsRead(true));
    expect(result.current.totals).toEqual(FILLED_LEDGER.totals);
    expect(askedTotals().every((a) => JSON.stringify(a.args) === '{}')).toBe(true);
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('while it loads, nothing is held and nothing is withheld', () => {
    const { result } = renderHook(() => useLedgerTotalsRead(true));
    expect(result.current).toEqual({ totals: undefined });
  });

  it('two answers that draw the same are the same', () => {
    expect(sameLedgerTotals(EMPTY_LEDGER.totals, structuredClone(EMPTY_LEDGER.totals))).toBe(true);
    expect(sameLedgerTotals(EMPTY_LEDGER.totals, FILLED_LEDGER.totals)).toBe(false);
  });

  it('a fixture hands its totals down, and a withheld one says so', () => {
    const wrap =
      (props: { withheld?: boolean }) =>
      ({ children }: { children: ReactNode }) => (
        <LedgerTotalsFixture totals={FILLED_LEDGER.totals} {...props}>
          {children}
        </LedgerTotalsFixture>
      );
    expect(renderHook(useLedgerTotals, { wrapper: wrap({}) }).result.current.totals).toBe(
      FILLED_LEDGER.totals,
    );
    expect(
      renderHook(useLedgerTotals, { wrapper: wrap({ withheld: true }) }).result.current,
    ).toEqual({ totals: undefined, withheld: true });
  });
});
