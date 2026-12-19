import { cleanup, fireEvent, render } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import {
  CATALOG_HISTORY,
  CATALOG_NONE,
  EVERY_STATE,
  NOW,
  QUIET_TRACKING,
  REPORTS_TREND,
} from './trackingFixtures';
import * as T from './trackingWords';

/**
 * ***What we track* and *By hand*, wired**: the real panes and views, with only the role, the read
 * layer and the toast stood in. Every read is recorded by name with its arguments and answered from
 * `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  /** The root route's tier: this console's own deployment. */
  tier: 'dev' as 'production' | 'dev' | 'unknown',
};

vi.doMock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  useLoaderData: () => ({ tier: h.tier }),
}));

vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(specs)) {
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});
const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { TrackingPane } = await import('./TrackingPane');
const { ByHandPane } = await import('./ByHandPane');

const DAY = 86_400_000;
const TREND = 'machineryAnalytics:trend';
const HISTORY = 'analytics:catalogHistory';
const onMetric = vi.fn();
const mount = (props: Partial<Parameters<typeof TrackingPane>[0]> = {}) =>
  render(
    <TrackingPane
      catalog={QUIET_TRACKING}
      now={NOW}
      metric={undefined}
      onMetric={onMetric}
      {...props}
    />,
    { wrapper: KeysProvider },
  );
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const slot = (name: string) => {
  const el = document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
  if (el === null) throw new Error(`missing: ${name}`);
  return el;
};
const all = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`)];
const rowOf = (metric: string) => {
  const el = document.querySelector<HTMLElement>(
    `[data-slot="metric-row"][data-metric="${metric}"]`,
  );
  if (el === null) throw new Error(`missing row: ${metric}`);
  return el;
};

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  toasts.mockReset();
  onMetric.mockReset();
  h.can = () => true;
  h.tier = 'dev';
  h.asked = [];
  h.answers = { [TREND]: () => REPORTS_TREND, [HISTORY]: () => CATALOG_HISTORY };
});
afterEach(() => vi.clearAllMocks());

describe('What we track', () => {
  it('asks nothing while no metric is open', () => {
    mount();
    expect(h.asked).toEqual([]);
    expect(all('metric-row')).toHaveLength(43);
  });

  it('reads the open metric’s 14 days for the read clock’s UTC day, and draws them', () => {
    mount({ metric: 'reports_created' });
    expect(asked(TREND).at(-1)?.args).toEqual({
      metric: 'reports_created',
      day: Math.floor(NOW / DAY) * DAY,
    });
    expect(all('metric-day')).toHaveLength(14);
    expect(all('metric-day').filter((d) => d.dataset.kind === 'notWritten')).toHaveLength(2);
    // A day with a number draws a bar and says it in the mono; a gap draws none and says why in prose.
    for (const d of all('metric-day')) {
      const written = d.dataset.kind === 'written';
      const figure = d.querySelector('[data-slot="day-figure"]');
      expect(figure?.classList.contains('text-mono-sm')).toBe(written);
      if (!written) expect(d.querySelector('[data-slot="day-bar"]')).toBeNull();
    }
    const bars = all('metric-day').map((d) =>
      d.querySelector<HTMLElement>('[data-slot="day-bar"]')?.style.getPropertyValue('--h'),
    );
    expect(bars).toContain('1');
    // The columns' two short lines are the day's words split: its weekday over its date.
    const last = all('metric-day').at(-1);
    expect(last?.querySelector('[aria-hidden="true"]')?.textContent).toBe(
      last?.querySelector('[data-slot="day-words"]')?.textContent?.split(' ').slice(0, 2).join(''),
    );
  });

  it('holds the days’ box while the read is on its way', () => {
    h.answers[TREND] = () => undefined;
    mount({ metric: 'reports_created' });
    expect(slot('metric-days-held')).toHaveAttribute('aria-busy', 'true');
    expect(document.body).not.toHaveTextContent(T.NOT_WRITTEN);
  });

  it('a failed trend is a toast with Try again; the days hold their box, never empty', () => {
    h.answers[TREND] = () => FAILED_READ;
    mount({ metric: 'reports_created' });
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: T.TREND_FAILED,
        tone: 'bad',
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(slot('metric-days-held')).toHaveAttribute('data-state', 'failed');
    expect(all('metric-day')).toHaveLength(0);
    expect(document.body).not.toHaveTextContent(T.TREND_FAILED);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    mount({ metric: 'reports_created' });
    expect(asked(TREND)).toEqual([]);
    expect(all('metric-day')).toHaveLength(0);
  });

  it('a row pressed opens its days; the open row pressed closes them', () => {
    const { rerender } = mount();
    fireEvent.click(rowOf('signups'));
    expect(onMetric).toHaveBeenLastCalledWith('signups');
    rerender(
      <TrackingPane catalog={QUIET_TRACKING} now={NOW} metric="signups" onMetric={onMetric} />,
    );
    fireEvent.click(rowOf('signups'));
    expect(onMetric).toHaveBeenLastCalledWith(undefined);
    fireEvent.keyDown(rowOf('reports_created'), { key: 'Enter' });
    expect(onMetric).toHaveBeenLastCalledWith('reports_created');
  });

  it('draws no row and no Never for a catalog not in (the route toasted its failure)', () => {
    mount({ catalog: undefined, metric: 'reports_created' });
    expect(slot('tracking-loading')).toHaveAttribute('aria-busy', 'true');
    expect(all('metric-row')).toHaveLength(0);
    expect(document.body).not.toHaveTextContent(/Never written|On time|stale/);
    expect(asked(TREND)).toEqual([]);
  });

  it('says every state’s count in the head, amber', () => {
    mount({ catalog: EVERY_STATE });
    expect(slot('tracking-head')).toHaveTextContent(
      '2 stale · 2 partial · 1 not recorded · 2 failed · 1 never written',
    );
    expect(slot('tracking-head').querySelectorAll('.text-warn')).toHaveLength(4);
  });
});

describe('By hand', () => {
  const byHand = (which: 'backfill' | 'catalog') =>
    render(<ByHandPane which={which} />, { wrapper: KeysProvider });

  it('the backfill reads nothing and offers the command, never a button to run it', () => {
    byHand('backfill');
    expect(h.asked).toEqual([]);
    expect(slot('command-line')).toHaveTextContent(T.BACKFILL_COMMAND);
    expect(document.body).not.toHaveTextContent(/Backfill 30 days|Last backfill/);
  });

  it('each command reaches this console’s own deployment: --prod on production’s, none when unknown', () => {
    const commands = () => all('command-line').map((c) => c.textContent);
    byHand('backfill');
    byHand('catalog');
    expect(commands()).toEqual([
      `pnpm --filter @skating/run-log call analyticsRollup:backfill '{"days":30}'`,
      'pnpm --filter @skating/etl measure-3dhp',
    ]);
    cleanup();
    h.tier = 'production';
    byHand('backfill');
    byHand('catalog');
    expect(commands()).toEqual([
      `pnpm --filter @skating/run-log call --prod analyticsRollup:backfill '{"days":30}'`,
      'pnpm --filter @skating/etl measure-3dhp --prod',
    ]);
    cleanup();
    h.tier = 'unknown';
    byHand('backfill');
    byHand('catalog');
    expect(commands()).toEqual([]);
    expect(all('by-hand-no-command').map((n) => n.textContent)).toEqual([
      T.BY_HAND_CONSOLE_UNKNOWN,
      T.BY_HAND_CONSOLE_UNKNOWN,
    ]);
  });

  it('the catalog reads its history for the one catalog metric, and draws its releases', () => {
    byHand('catalog');
    expect(asked(HISTORY)).toEqual([{ name: HISTORY, args: { metric: 'catalog_edh_coverage' } }]);
    expect(all('catalog-release')).toHaveLength(2);
  });

  it('a failed history is a toast; the detail holds its box, never Not measured yet', () => {
    h.answers[HISTORY] = () => FAILED_READ;
    byHand('catalog');
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: T.CATALOG_FAILED }));
    expect(slot('catalog-held')).toHaveAttribute('data-state', 'failed');
    expect(document.body).not.toHaveTextContent(T.CATALOG_NEVER);
  });

  it('says when nothing was measured yet, only from a settled empty answer', () => {
    h.answers[HISTORY] = () => CATALOG_NONE;
    byHand('catalog');
    expect(slot('catalog-never')).toHaveTextContent(T.CATALOG_NEVER);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    byHand('catalog');
    expect(asked(HISTORY)).toEqual([]);
  });
});
