import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { failedRead } from '../../reads/readFailureFixtures';
import {
  APPEND,
  APPEND_RUNS,
  CLOSED,
  chainLines,
  FAILED_HEAD,
  KILLED,
  LONG,
  RUNNING,
} from './cronChainFixtures';
import { NOW, ZONE } from './cronFixtures';
import type { WeatherRunView } from './cronViews';

/**
 * **The runs in place, wired to the crons' reads**: the real pane, list and log, with only the read
 * layer and the toast queue stood in. Every read is recorded by name with its arguments and answered
 * from `h.answers` in the shape the server sends once every run view carries its chain and causes
 * (`WeatherRunView`, typed from `api`).
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};
const toasts = vi.fn();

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
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { CronRunsPane } = await import('./CronRunsPane');
const { CronRunsDrawer } = await import('./CronRunsDrawer');

const page = <T,>(rows: T[], isDone = true) => ({ page: rows, isDone, continueCursor: 'c1' });
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const last = (name: string) => asked(name).at(-1)?.args;
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-slot="cron-run"]')];
const row = (id: string) =>
  document.querySelector<HTMLElement>(`[data-slot="cron-run"][data-run="${id}"]`) as HTMLElement;
const outcome = (id: string) =>
  row(id).querySelector('[data-slot="cron-run-outcome"]')?.textContent ?? null;

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  h.asked = [];
  toasts.mockReset();
  h.answers = {
    'machineryCrons:runsPage': (args) =>
      page(
        (APPEND_RUNS as WeatherRunView[]).filter((r) =>
          args.filter === 'failed' ? r.outcome === 'failed' : true,
        ),
      ),
    'machineryCrons:runLog': (args) => {
      const run = APPEND_RUNS.find((r) => r.id === args.runId) as WeatherRunView;
      return page([...chainLines(run)].reverse());
    },
  };
});

describe('the pane', () => {
  it('reads its cron’s runs only — 25 from the newest, every run — and no tabs or strip', () => {
    render(<CronRunsPane job={APPEND} timeZone={ZONE} />);
    expect(last('machineryCrons:runsPage')).toEqual({
      job: APPEND,
      filter: 'all',
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(asked('machineryCrons:jobs')).toEqual([]);
    expect(asked('machineryCrons:strip')).toEqual([]);
    expect(document.querySelector('[data-slot="cron-tabs"]')).toBeNull();
    expect(document.querySelector('[data-slot="cron-tick-marks"]')).toBeNull();
    expect(rows().map((r) => r.dataset.run)).toEqual(APPEND_RUNS.map((r) => r.id));
    expect(screen.getByRole('heading', { name: 'Runs' })).toBeTruthy();
  });

  it('draws an open chain running, with no end and no duration, on the viewer’s clock', () => {
    render(<CronRunsPane job={APPEND} timeZone={ZONE} />);
    expect(row(RUNNING.id).dataset.chain).toBe('open');
    expect(outcome(RUNNING.id)).toBe('Running · step 9');
    expect(row(RUNNING.id).querySelector('[data-slot="cron-run-took"]')?.textContent).toBe('—');
  });

  it('reads the same open chain quiet twenty minutes after its last step', () => {
    vi.setSystemTime((RUNNING.chain?.progressAt ?? 0) + 20 * 60_000);
    render(<CronRunsPane job={APPEND} timeZone={ZONE} />);
    expect(outcome(RUNNING.id)).toBe('Step 9 · no word since 14:11');
    expect(row(RUNNING.id).dataset.tone).toBe('warn');
  });

  it('draws a closed chain’s steps and failures, and the page’s columns and words', () => {
    render(
      <CronRunsPane
        job={APPEND}
        timeZone={ZONE}
        columnsOf={(j) => (j === APPEND ? [{ key: 'cellsStored', label: 'Cells' }] : [])}
        countLabels={{ cellsStored: 'Cells kept', steps: 'Batches' }}
        headlineOf={(r) => (r.id === LONG.id ? 'all 3,043 stored' : null)}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Cells' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Batches' })).toBeTruthy();
    expect(outcome(CLOSED.id)).toBe('Done · 18 failed');
    expect(outcome(LONG.id)).toBe('all 3,043 stored');
    expect(outcome(KILLED.id)).toBe('Cut off before it finished');
    fireEvent.click(within(row(CLOSED.id)).getByRole('button', { name: /^Log · / }));
    const detail = document.querySelector('[data-slot="cron-run-detail"]') as HTMLElement;
    expect(within(detail).getByText('Cells kept')).toBeTruthy();
    expect(
      [...detail.querySelectorAll<HTMLElement>('[data-slot="cron-cause"]')].map(
        (c) => c.dataset.cause,
      ),
    ).toEqual(['timeout', 'rateLimit', 'serverError', 'unreachable', 'emptyAnswer']);
  });

  it('opens a failed or cut-off run’s log by itself, and reads each log 200 lines a page', () => {
    render(<CronRunsPane job={APPEND} timeZone={ZONE} />);
    const logs = asked('machineryCrons:runLog').map((a) => a.args.runId);
    expect(new Set(logs)).toEqual(new Set([FAILED_HEAD.id, KILLED.id]));
    for (const a of asked('machineryCrons:runLog')) {
      expect(a.args.paginationOpts).toEqual({ numItems: 200, cursor: null });
    }
  });

  it('opens the run a link names (`?run=`) beside the rule’s, and nothing else more', () => {
    const { unmount } = render(<CronRunsPane job={APPEND} openRun={CLOSED.id} timeZone={ZONE} />);
    const logs = new Set(asked('machineryCrons:runLog').map((a) => a.args.runId));
    expect(logs).toEqual(new Set([CLOSED.id, FAILED_HEAD.id, KILLED.id]));
    expect(row(CLOSED.id).dataset.open).toBe('');
    unmount();
    // A run the list doesn't hold opens nothing.
    h.asked = [];
    render(<CronRunsPane job={APPEND} openRun="not-a-listed-run" timeZone={ZONE} />);
    expect(new Set(asked('machineryCrons:runLog').map((a) => a.args.runId))).toEqual(
      new Set([FAILED_HEAD.id, KILLED.id]),
    );
  });

  it('draws an open chain’s log live, and a long run’s left-out middle where it was dropped', () => {
    render(<CronRunsPane job={APPEND} timeZone={ZONE} />);
    fireEvent.click(within(row(RUNNING.id)).getByRole('button', { name: /^Log · / }));
    fireEvent.click(within(row(LONG.id)).getByRole('button', { name: /^Log · / }));
    expect(asked('machineryCrons:runLog').map((a) => a.args.runId)).toEqual(
      expect.arrayContaining([RUNNING.id, LONG.id]),
    );
    expect(document.body.textContent).toContain('40 lines left out');
  });

  it('starts on the page’s filter, says what Failed leaves out, and draws the toggle when asked', () => {
    const { rerender } = render(<CronRunsPane job={APPEND} runs="failed" timeZone={ZONE} />);
    expect(last('machineryCrons:runsPage')?.filter).toBe('failed');
    expect(rows().map((r) => r.dataset.run)).toEqual([FAILED_HEAD.id]);
    expect(document.querySelector('[data-slot="cron-runs-killed-note"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull();
    rerender(<CronRunsPane job={APPEND} runs="failed" filters timeZone={ZONE} />);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(last('machineryCrons:runsPage')?.filter).toBe('all');
    // The page's choice moving starts the list over on it.
    rerender(<CronRunsPane job={APPEND} runs="all" filters timeZone={ZONE} />);
    expect(last('machineryCrons:runsPage')?.filter).toBe('all');
  });

  it('draws the page’s foot under the list, and its own title', () => {
    render(
      <CronRunsPane
        job={APPEND}
        title="History"
        footOf={(j) => (j === APPEND ? <button type="button">Run now</button> : null)}
      />,
    );
    expect(screen.getByRole('heading', { name: 'History' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy();
  });

  it('says a job with no runs has none', () => {
    h.answers['machineryCrons:runsPage'] = () => page([]);
    render(<CronRunsPane job={APPEND} />);
    expect(document.body.textContent).toContain('No runs yet');
  });

  it('toasts a failed runs read once, with Try again, never inline', () => {
    const retry = vi.fn();
    h.answers['machineryCrons:runsPage'] = () => failedRead(retry);
    const { rerender } = render(<CronRunsPane job={APPEND} />);
    rerender(<CronRunsPane job={APPEND} />);
    expect(toasts).toHaveBeenCalledTimes(1);
    const t = toasts.mock.calls[0]?.[0] as { title: string; action: { onAction: () => void } };
    expect(t.title).toBe('The runs didn’t load.');
    act(() => t.action.onAction());
    expect(retry).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('didn’t load');
  });
});

describe('the drawer', () => {
  it('draws chained runs as the pane does, with the page’s count labels', () => {
    h.answers['machineryCrons:jobs'] = () => [];
    h.answers['machineryCrons:strip'] = () => ({ ticks: [], truncated: false });
    render(
      <CronRunsDrawer
        job={APPEND}
        open
        onClose={() => {}}
        countLabels={{ steps: 'Batches' }}
        timeZone={ZONE}
      />,
    );
    expect(outcome(RUNNING.id)).toBe('Running · step 9');
    expect(outcome(CLOSED.id)).toBe('Done · 18 failed');
    expect(screen.getByRole('columnheader', { name: 'Batches' })).toBeTruthy();
  });
});
