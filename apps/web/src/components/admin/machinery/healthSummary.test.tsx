import { renderHook } from '@testing-library/react';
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
    expect(mocks.asked.filter((a) => a.name === 'machineryHealth:summary')).toEqual([]);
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
