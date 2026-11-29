import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The console's one summary read: asked only of a viewer holding `machinery.read`, with the
 * Overview's arguments on the read clock, and handed to every surface through the context.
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
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      args === 'skip' ? undefined : mocks.results.get(getFunctionName(ref)),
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

const {
  HEALTH_SUMMARY_PACE_MS,
  HealthSummaryFixture,
  sameHealthSummary,
  useHealthSummary,
  useHealthSummaryRead,
} = await import('./healthSummary');
const { healthSummaryFixture } = await import('./health/healthFixtures');

const SUMMARY = healthSummaryFixture();

beforeEach(() => {
  mocks.results.clear();
  mocks.asked.length = 0;
});

describe('the console’s summary read', () => {
  it('asks nothing of a viewer without machinery.read, and holds nothing', () => {
    mocks.results.set('machineryHealth:summary', SUMMARY);
    const { result } = renderHook(() => useHealthSummaryRead(false));
    expect(result.current.summary).toBeUndefined();
    expect(result.current.failed).toBeUndefined();
    expect(mocks.asked.filter((a) => a.name === 'machineryHealth:summary')).toEqual([]);
  });

  it('hands down one value per answer, not one per render (the layout re-renders each minute)', () => {
    mocks.results.set('machineryHealth:summary', SUMMARY);
    const { result, rerender } = renderHook(() => useHealthSummaryRead(true));
    const first = result.current;
    expect(first.failed).toBeUndefined();
    rerender();
    expect(result.current).toBe(first);
  });

  it('asks the Overview’s arguments on the read clock, and holds the answer', () => {
    mocks.results.set('machineryHealth:summary', SUMMARY);
    const { result } = renderHook(() => useHealthSummaryRead(true));
    expect(result.current.summary).toEqual(SUMMARY);
    const asked = mocks.asked.find((a) => a.name === 'machineryHealth:summary');
    if (asked === undefined) throw new Error('the summary was never asked');
    expect(asked.args).toMatchObject({ corpus: true });
    expect((asked.args as { now: number }).now % HEALTH_SUMMARY_PACE_MS).toBe(0);
  });

  it('hands a fixture’s summary to every surface below it', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <HealthSummaryFixture summary={SUMMARY}>{children}</HealthSummaryFixture>
    );
    expect(renderHook(() => useHealthSummary(), { wrapper }).result.current.summary).toBe(SUMMARY);
    expect(renderHook(() => useHealthSummary()).result.current.summary).toBeUndefined();
  });

  it('calls two answers the same only when nothing moved', () => {
    expect(sameHealthSummary(SUMMARY, structuredClone(SUMMARY))).toBe(true);
    expect(sameHealthSummary(SUMMARY, { ...SUMMARY, answeredAt: SUMMARY.answeredAt + 1 })).toBe(
      false,
    );
  });
});

describe('its pace and its failure', () => {
  it('lets the read go for ten minutes after an answer that moved, then asks once', () => {
    vi.useFakeTimers();
    try {
      const name = 'machineryHealth:summary';
      mocks.results.set(name, SUMMARY);
      const { result, rerender } = renderHook(() => useHealthSummaryRead(true));
      expect(result.current.summary).toEqual(SUMMARY);
      // A heartbeat moves: the new answer is drawn, and the read rests.
      const moved = { ...SUMMARY, counts: { needsHand: 2, retrying: 0 } };
      mocks.results.set(name, moved);
      rerender();
      expect(result.current.summary).toEqual(moved);
      mocks.asked.length = 0;
      rerender();
      expect(mocks.asked.filter((a) => a.name === name)).toEqual([]);
      expect(HEALTH_SUMMARY_PACE_MS).toBe(10 * 60_000);
      act(() => {
        vi.advanceTimersByTime(HEALTH_SUMMARY_PACE_MS - 1);
      });
      mocks.asked.length = 0;
      rerender();
      expect(mocks.asked.filter((a) => a.name === name)).toEqual([]);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(mocks.asked.some((a) => a.name === name)).toBe(true);
      // While resting, what was drawn stays drawn.
      expect(result.current.summary).toEqual(moved);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says a failure in one toast with Try again, and draws nothing in its place', () => {
    toasts.mockReset();
    mocks.results.set('machineryHealth:summary', new Error('refused'));
    const { result } = renderHook(() => useHealthSummaryRead(true));
    expect(result.current.summary).toBeUndefined();
    // Failed with nothing held: said so, so a page draws its place empty, never as loading.
    expect(result.current.failed).toBe(true);
    const said = toasts.mock.calls.map(
      (c) => c[0] as { title: string; action?: { label: string } },
    );
    expect(said).toEqual([
      expect.objectContaining({
        title: 'The crons didn’t load.',
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    ]);
  });
});

describe('nobody else asks it', () => {
  it('is named in one source file only: this one read, never a second subscription', () => {
    // Every source file of the app (tests and stories aside), as text.
    const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.{test,stories}.{ts,tsx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const askers = Object.entries(sources)
      // A type (`typeof api.machineryHealth.summary`) reads nothing; a reference to the function does.
      .filter(([, text]) =>
        /(?<!typeof )api\.machineryHealth\.summary\b/.test(
          text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''),
        ),
      )
      .map(([path]) => path);
    expect(askers).toEqual(['/src/components/admin/machinery/healthSummary.tsx']);
  });
});
