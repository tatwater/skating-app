import { MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { cleanup, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { runPage } from '../corpus/runListFixtures';
import { afterwardsView } from '../runs/afterwardsFixtures';
import {
  BOARD_ROWS,
  depthSteps,
  enrichmentView,
  FAILED_LOAD_ID,
  failedLoadDoc,
  HEAD_COUNTING,
  HEAD_WHOLE,
} from './enrichmentFixtures';

/**
 * **Machinery › Enrichment's route and view together**: the real layout's sidebar, the real
 * `EnrichmentRoute`, `RunsView` and run page, with only the router, the role, the read layer and the
 * toasts stood in. Every read is recorded by name with its arguments and answered from `h.answers`,
 * so the reads' shapes and clocks are what the page asks the server for.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  search: {} as Record<string, unknown>,
  navigated: [] as { to?: string; search: Record<string, unknown>; replace?: boolean }[],
  can: (_c: string) => true,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  toasts: [] as string[],
  tier: 'dev' as 'production' | 'dev' | 'unknown',
};

vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useLoaderData: () => ({ tier: h.tier, origin: '' }),
  useNavigate:
    () => (opts: { to?: string; search: Record<string, unknown>; replace?: boolean }) => {
      h.navigated.push(opts);
    },
  Link: ({
    children,
    to,
    search: _s,
    ...p
  }: {
    children?: ReactNode;
    to?: string;
    search?: unknown;
  }) => (
    <a {...p} href={to}>
      {children}
    </a>
  ),
  Outlet: () => null,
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
vi.doMock('../../said', async (orig) => ({
  ...(await orig<typeof import('../../said')>()),
  sayRefusal: ({ title }: { title: string }) => {
    h.toasts.push(title);
  },
}));
const writes = { markFailed: vi.fn(), wait: vi.fn(), stop: vi.fn() };
vi.doMock('../actions/useRunWrites', async (orig) => ({
  ...(await orig<typeof import('../actions/useRunWrites')>()),
  useLiveRunWrites: () => writes,
}));
vi.doMock('../runs/RunTail', async (orig) => ({
  ...(await orig<typeof import('../runs/RunTail')>()),
  LiveRunTail: ({ runId: id }: { runId: string }) => <div data-slot="live-tail" data-run={id} />,
}));

const { EnrichmentRoute } = await import('./EnrichmentRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');

const mount = () =>
  render(
    <MachinerySidebarProvider>
      <EnrichmentRoute />
    </MachinerySidebarProvider>,
    { wrapper: KeysProvider },
  );
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const last = (name: string) => asked(name).at(-1)?.args;
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string) =>
  must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);
const onClock = (name: string) =>
  expect((last(name) as { now: number }).now % MACHINERY_READ_CLOCK_MS).toBe(0);

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  for (const f of Object.values(writes)) f.mockReset().mockResolvedValue(true);
  h.search = {};
  h.navigated = [];
  h.can = () => true;
  h.asked = [];
  h.toasts = [];
  h.tier = 'dev';
  h.answers = {
    'machineryRuns:lanes': () => ({
      corpus: { state: 'ok', at: 1 },
      enrichment: { state: 'failed', at: 1 },
    }),
    'machineryRuns:listPage': () => runPage(BOARD_ROWS),
    'machineryEnrichment:head': () => HEAD_WHOLE,
    'machineryEnrichment:afterwards': () => afterwardsView(),
  };
});

describe('the page', () => {
  it('reads the head and the enrichment lane on the ten-minute clock', () => {
    mount();
    expect(last('machineryEnrichment:head')).toEqual({ now: expect.any(Number) });
    onClock('machineryEnrichment:head');
    expect(last('machineryRuns:listPage')).toMatchObject({
      lane: 'enrichment',
      paginationOpts: { numItems: 25, cursor: null },
    });
    onClock('machineryRuns:listPage');
    expect(screen.getAllByRole('option')).toHaveLength(BOARD_ROWS.length);
    expect(slot('enrichment-head')).toHaveAttribute('data-state', 'whole');
    expect(slot('stat-elevation')).toHaveTextContent('99.5');
  });

  it('draws the Enrichment lane after Corpus, its tail from the lanes read', () => {
    mount();
    const nav = screen.getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('link', { name: /^Enrichment/ });
    expect(lane).toHaveTextContent('Local');
    expect(lane).toHaveTextContent('failed');
    expect(lane).toHaveAttribute('aria-current', 'page');
  });

  it('reads an open run of a kind with no set pace as open in the lane, never running', () => {
    h.answers['machineryRuns:lanes'] = () => ({
      corpus: { state: 'ok', at: 1 },
      enrichment: {
        state: 'running',
        at: 1,
        kind: 'pass',
        livenessInputs: {
          self: { kind: 'elevation', status: 'running', progressAt: Date.now() - 40 * 60_000 },
          passes: [],
        },
      },
    });
    mount();
    const nav = screen.getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('link', { name: /^Enrichment/ });
    expect(lane).toHaveTextContent('open');
    expect(lane).not.toHaveTextContent('running');
  });

  it('says a failed list read in a toast with Try again, never in the page', () => {
    h.answers['machineryRuns:listPage'] = () => FAILED_READ;
    mount();
    expect(h.toasts).toContain('The runs didn’t load.');
    expect(screen.queryByText('The runs didn’t load.')).toBeNull();
  });

  it('says a failed run read in a toast, the pane left empty', () => {
    h.search = { run: FAILED_LOAD_ID };
    h.answers['machineryRuns:run'] = () => FAILED_READ;
    mount();
    expect(h.toasts).toContain('The run didn’t load.');
    expect(slot('run-detail-error')).toBeEmptyDOMElement();
  });

  it('holds the coverage figures back while the counts fill', () => {
    h.answers['machineryEnrichment:head'] = () => HEAD_COUNTING;
    mount();
    expect(slot('enrichment-head')).toHaveAttribute('data-state', 'counting');
    expect(slot('enrichment-counting')).toHaveTextContent('12,400 of 24,953');
    expect(slot('stat-depth')).not.toHaveTextContent('%');
  });

  it('says a failed head read in a toast, never as a count', () => {
    h.answers['machineryEnrichment:head'] = () => FAILED_READ;
    mount();
    expect(h.toasts).toContain('The coverage counts didn’t load');
    expect(slot('enrichment-head')).toHaveAttribute('data-state', 'unread');
  });

  it('reads nothing without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(h.asked).toEqual([]);
  });
});

describe('an open run', () => {
  beforeEach(() => {
    h.search = { run: FAILED_LOAD_ID };
    h.answers['machineryRuns:run'] = () => enrichmentView(failedLoadDoc());
    h.answers['machineryEnrichment:steps'] = () => depthSteps();
  });

  it('reads the run on the clock and its steps with no clock', () => {
    mount();
    expect(last('machineryRuns:run')).toMatchObject({ runId: FAILED_LOAD_ID });
    onClock('machineryRuns:run');
    expect(last('machineryEnrichment:steps')).toEqual({ runId: FAILED_LOAD_ID });
    expect(slot('run-title')).toHaveTextContent('Depth load');
    expect(document.querySelectorAll('[data-slot="step-row"]')).toHaveLength(8);
    expect(slot('live-tail')).toHaveAttribute('data-run', FAILED_LOAD_ID);
  });

  it('offers Run it again on the console’s own tier, from the root route’s answer', () => {
    mount();
    expect(slot('run-again')).toHaveTextContent('pnpm --filter @skating/lake-depth load ');
    expect(slot('run-again')).not.toHaveTextContent('--prod');
  });

  it('on production’s console, a dev run says where to run it again; one that can’t tell offers none', () => {
    h.tier = 'production';
    mount();
    expect(slot('run-again-none')).toHaveTextContent(
      'This step ran on dev, so you’ll run it again from dev’s console.',
    );
    cleanup();
    h.tier = 'unknown';
    mount();
    expect(slot('run-again-none')).toHaveTextContent('can’t tell which deployment');
  });

  it('opens a run that lists on Corpus there, replacing the entry', () => {
    h.answers['machineryRuns:run'] = () =>
      enrichmentView(failedLoadDoc({ kind: 'canonical_water', listedIn: 'corpus' }));
    mount();
    expect(h.navigated).toContainEqual({
      to: '/admin/machinery/corpus',
      search: { run: FAILED_LOAD_ID },
      replace: true,
    });
    expect(asked('machineryEnrichment:steps')).toEqual([]);
  });

  it('opens a summer aerial stage row on Summer aerial, which opens its build', () => {
    h.answers['machineryRuns:run'] = () =>
      enrichmentView(
        failedLoadDoc({ kind: 'aerial_tiles', label: 'tiles naip-20261201', listedIn: 'aerial' }),
      );
    mount();
    expect(h.navigated).toContainEqual({
      to: '/admin/machinery/aerial',
      search: { run: FAILED_LOAD_ID },
      replace: true,
    });
    expect(asked('machineryEnrichment:steps')).toEqual([]);
  });

  it('says a failed steps read in a toast', () => {
    h.answers['machineryEnrichment:steps'] = () => FAILED_READ;
    mount();
    expect(h.toasts).toContain('The other steps didn’t load');
    expect(slot('steps-unread')).toBeInTheDocument();
  });

  it('draws the bar only for machinery.enrichment', async () => {
    // A region-stats run quiet for an hour: stalled by core's own rule, so Mark failed is offered.
    const quiet = () =>
      enrichmentView(
        failedLoadDoc({
          kind: 'region_stats',
          label: 'region stats',
          status: 'running',
          finishedAt: undefined,
          progressAt: Date.now() - 60 * 60_000,
          error: undefined,
        }),
        Date.now(),
      );
    h.answers['machineryRuns:run'] = quiet;
    const first = mount();
    expect(await screen.findByRole('button', { name: /Mark failed/ })).toBeInTheDocument();
    first.unmount();
    h.can = (c) => c !== 'machinery.enrichment';
    mount();
    expect(screen.queryByRole('button', { name: /Mark failed/ })).toBeNull();
  });

  it('says a run that isn’t there', () => {
    h.answers['machineryRuns:run'] = () => null;
    mount();
    expect(slot('run-detail-missing')).toBeInTheDocument();
  });
});
