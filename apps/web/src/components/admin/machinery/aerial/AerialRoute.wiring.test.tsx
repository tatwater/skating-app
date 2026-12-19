import { MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createToastManager, Toaster } from '@/components/kit/toast';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { UndoProvider } from '../../shell/undo';
import type { RunServer } from '../actions/useRunWrites';
import {
  buildRow,
  CAMPAIGN,
  NOW,
  SEVERAL,
  STALLED_NOW,
  tilesRunning,
  tilesStalled,
} from './aerialFixtures';
import * as W from './aerialWords';

/**
 * **Machinery › Summer aerial's route and page together**: the real layout's sidebar, the real
 * `AerialRoute`, `AerialPage` and build page, with only the router, the role, the read layer, the
 * tail's paginated read and the write server stood in. Every read is recorded by name with its
 * arguments and answered from `h.answers`; the writes go through the real write path and the
 * console's undo, so a receipt's *Undo* runs its inverse, and a refusal is a toast.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  search: {} as Record<string, unknown>,
  navigated: [] as { to?: string; search: Record<string, unknown>; replace?: boolean }[],
  can: (_c: string) => true,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  toasts: [] as string[],
  marks: [] as { runId: string; reason: string }[],
  waits: [] as { runId: string }[],
  undone: [] as string[],
  refuse: false,
  tier: 'dev' as 'production' | 'dev' | 'unknown',
};

vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useLoaderData: () => ({ tier: h.tier }),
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
// The read failures' toasts (`useFailureToast` calls the module's `sayRefusal`).
vi.doMock('../../said', async (orig) => ({
  ...(await orig<typeof import('../../said')>()),
  sayRefusal: ({ title }: { title: string }) => {
    h.toasts.push(title);
  },
}));

const REFUSED = new ConvexError('That run has already finished, so it can’t be marked failed.');
const server: RunServer = {
  markRunFailed: async (args) => {
    h.marks.push({ runId: args.runId, reason: args.reason });
    if (h.refuse) throw REFUSED;
    return { actionId: 'act_mark' as never, cellSync: false };
  },
  waitOnRun: async (args) => {
    h.waits.push({ runId: args.runId });
    if (h.refuse) throw REFUSED;
    return { actionId: 'act_wait' as never, until: args.now + 30 * 60_000 };
  },
  requestRunStop: async () => ({ actionId: 'act_stop' as never }),
};
const manager = createToastManager();
// The writes through the real write path, against the fake server, into the console's undo.
vi.doMock('../actions/useRunWrites', async (orig) => {
  const actual = await orig<typeof import('../actions/useRunWrites')>();
  const { useUndo } = await import('../../shell/undo');
  return {
    ...actual,
    useLiveRunWrites: () => actual.useRunWrites({ server, announce: useUndo().announce, manager }),
  };
});
vi.doMock('../runs/RunTail', async (orig) => ({
  ...(await orig<typeof import('../runs/RunTail')>()),
  LiveRunTail: ({ runId: id }: { runId: string }) => <div data-slot="live-tail" data-run={id} />,
}));

const { AerialRoute } = await import('./AerialRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');

const mount = () =>
  render(
    <UndoProvider
      manager={manager}
      server={{
        latestOwn: async () => null,
        run: async ({ actionId }) => {
          h.undone.push(actionId);
        },
      }}
    >
      <MachinerySidebarProvider>
        <AerialRoute />
      </MachinerySidebarProvider>
      <Toaster manager={manager} />
    </UndoProvider>,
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

const STALLED = tilesStalled();
const STALLED_RUN = must(STALLED.currentRunId, 'the stalled run');

beforeAll(() => {
  // A receipt's toast runs its countdown on Web Animations, which jsdom lacks: a stand-in that plays.
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      cancel: () => {},
      play: () => {},
      pause: () => {},
      finished: Promise.resolve(),
    }),
  });
  stubJsdomAnimations();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(STALLED_NOW);
  h.search = {};
  h.navigated = [];
  h.can = () => true;
  h.asked = [];
  h.toasts = [];
  h.marks = [];
  h.waits = [];
  h.undone = [];
  h.refuse = false;
  h.tier = 'dev';
  h.answers = {
    'machineryRuns:lanes': () => ({
      corpus: { state: 'ok', at: 1 },
      enrichment: { state: 'ok', at: 1 },
      aerial: { state: 'stalled', at: 1 },
    }),
    'machineryAerial:builds': () => ({ builds: [buildRow(STALLED)], more: false }),
    'machineryAerial:build': () => STALLED,
  };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the entry', () => {
  it('reads the builds on the ten-minute clock and draws the lane beside Imagery, its tail stalled', () => {
    mount();
    expect(last('machineryAerial:builds')).toEqual({ now: expect.any(Number) });
    onClock('machineryAerial:builds');
    expect(asked('machineryAerial:build')).toEqual([]);
    expect(screen.getAllByRole('option')).toHaveLength(1);
    const nav = screen.getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('link', { name: /^Summer aerial/ });
    expect(lane).toHaveAttribute('href', '/admin/machinery/aerial');
    expect(lane).toHaveTextContent('Local');
    expect(lane).toHaveTextContent('stalled');
    expect(lane).toHaveAttribute('aria-current', 'page');
  });

  it('opens a build from its row by its campaign id', () => {
    mount();
    fireEvent.click(screen.getAllByRole('option')[0] as HTMLElement);
    expect(h.navigated).toEqual([{ to: '/admin/machinery/aerial', search: { build: CAMPAIGN } }]);
  });

  it('says a failed builds read in a toast, never in the page', () => {
    h.answers['machineryAerial:builds'] = () => FAILED_READ;
    mount();
    expect(h.toasts).toContain('The builds didn’t load.');
    expect(screen.queryByText('The builds didn’t load.')).toBeNull();
  });

  it('keeps the rows it had when a later builds read fails, and says so in a toast', () => {
    const view = mount();
    expect(screen.getAllByRole('option')).toHaveLength(1);
    h.answers['machineryAerial:builds'] = () => FAILED_READ;
    view.rerender(
      <UndoProvider manager={manager} server={{ latestOwn: async () => null, run: async () => {} }}>
        <MachinerySidebarProvider>
          <AerialRoute />
        </MachinerySidebarProvider>
        <Toaster manager={manager} />
      </UndoProvider>,
    );
    expect(h.toasts).toContain('The builds didn’t load.');
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('says what the entry is for when no build has ever reported', () => {
    h.answers['machineryAerial:builds'] = () => ({ builds: [], more: false });
    mount();
    expect(slot('aerial-no-builds')).toHaveTextContent('listed here as they run');
    expect(document.querySelector('[data-slot="aerial-detail-none"]')).toBeNull();
  });

  it('lists every build the server sends, newest first, more said at the end', () => {
    h.answers['machineryAerial:builds'] = () => ({ ...SEVERAL(), more: true });
    mount();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(slot('aerial-builds-end')).toHaveTextContent('The newest 3');
  });

  it('reads nothing without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(h.asked).toEqual([]);
  });
});

describe('an open build', () => {
  it('opens by ?build=, read by its campaign id on the clock', () => {
    h.search = { build: CAMPAIGN };
    mount();
    expect(last('machineryAerial:build')).toEqual({
      campaignId: CAMPAIGN,
      now: expect.any(Number),
    });
    onClock('machineryAerial:build');
    expect(slot('run-title')).toHaveTextContent(CAMPAIGN);
    expect(slot('run-state')).toHaveTextContent('Stalled');
    expect(slot('live-tail')).toHaveAttribute('data-run', STALLED_RUN);
    expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true');
  });

  it('opens by ?run=, the build that stage row belongs to', () => {
    h.search = { run: STALLED_RUN };
    mount();
    expect(last('machineryAerial:build')).toEqual({ runId: STALLED_RUN, now: expect.any(Number) });
    expect(slot('run-title')).toHaveTextContent(CAMPAIGN);
    expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true');
  });

  it('says nothing has reported for a campaign id with no row yet', () => {
    h.search = { build: 'naip-20261231' };
    h.answers['machineryAerial:build'] = () => null;
    mount();
    expect(slot('aerial-nothing')).toHaveTextContent(
      'Nothing has reported under naip-20261231 yet',
    );
  });

  it('says a ?run= that isn’t a stage row', () => {
    h.search = { run: STALLED_RUN };
    h.answers['machineryAerial:build'] = () => null;
    mount();
    expect(slot('aerial-detail-missing')).toBeInTheDocument();
  });

  it('says a failed build read in a toast, the pane left empty', () => {
    h.search = { build: CAMPAIGN };
    h.answers['machineryAerial:build'] = () => FAILED_READ;
    mount();
    expect(h.toasts).toContain('The build didn’t load.');
    expect(slot('aerial-detail-error')).toBeEmptyDOMElement();
  });

  it('offers a build’s run lines on its own deployment’s console alone, from the root’s tier', () => {
    h.search = { build: CAMPAIGN };
    const own = mount();
    expect(slot('aerial-your-machine').textContent).toContain('run-aerial.sh');
    expect(document.querySelector('[data-slot="aerial-elsewhere"]')).toBeNull();
    own.unmount();
    h.tier = 'production';
    mount();
    expect(slot('aerial-elsewhere')).toHaveTextContent(
      'This build recorded on dev, so you’ll carry it on from dev’s console.',
    );
    expect(slot('aerial-your-machine').textContent).not.toContain('run-aerial.sh');
    // Nor a Fly line: production's console knows its own app, not the one dev's build cut on.
    expect(slot('aerial-your-machine').textContent).not.toContain('fly machine');
    expect(slot('aerial-your-machine').textContent).toContain('tail -f');
  });

  it('draws no bar on a build running on time', () => {
    vi.setSystemTime(NOW);
    h.search = { build: CAMPAIGN };
    h.answers['machineryAerial:build'] = () => tilesRunning().view;
    mount();
    expect(slot('run-state')).toHaveTextContent('Running');
    expect(screen.queryByRole('button', { name: /Mark failed/ })).toBeNull();
  });
});

describe('the writes', () => {
  beforeEach(() => {
    h.search = { build: CAMPAIGN };
  });

  it('Wait sends the stalled stage’s row; its receipt’s Undo runs the inverse', async () => {
    mount();
    const wait = await screen.findAllByRole('button', { name: /Wait 30 minutes/ });
    await act(async () => {
      fireEvent.click(wait[0] as HTMLElement);
    });
    await waitFor(() => expect(h.waits).toEqual([{ runId: STALLED_RUN }]));
    const undo = await screen.findByRole('button', { name: /Undo/ });
    await act(async () => {
      fireEvent.click(undo);
    });
    await waitFor(() => expect(h.undone).toEqual(['act_wait']));
  });

  it('Mark failed asks why, sends the stalled stage’s row; its receipt’s Undo reopens it', async () => {
    mount();
    const mark = await screen.findAllByRole('button', { name: /Mark failed/ });
    // Its tooltip says what it does here: nothing on Fly stops.
    act(() => (mark[0] as HTMLElement).focus());
    expect(await screen.findByText(W.MARK_FAILED_WHAT)).toBeTruthy();
    await act(async () => {
      fireEvent.click(mark[0] as HTMLElement);
    });
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Laptop slept' } });
    const confirm = must(
      dialog.querySelector<HTMLElement>('[data-slot="alert-dialog-action"]'),
      'confirm',
    );
    await act(async () => {
      fireEvent.click(confirm);
    });
    await waitFor(() => expect(h.marks).toEqual([{ runId: STALLED_RUN, reason: 'Laptop slept' }]));
    const undo = await screen.findByRole('button', { name: /Undo/ });
    await act(async () => {
      fireEvent.click(undo);
    });
    await waitFor(() => expect(h.undone).toEqual(['act_mark']));
  });

  it('a refused write is a toast naming the stage, the button never disabled', async () => {
    h.refuse = true;
    mount();
    const [wait] = await screen.findAllByRole('button', { name: /Wait 30 minutes/ });
    expect(wait).toBeEnabled();
    await act(async () => {
      fireEvent.click(wait as HTMLElement);
    });
    expect(
      (await screen.findAllByText(`Not waited on · tiles ${CAMPAIGN}`)).length,
    ).toBeGreaterThan(0);
    expect(h.undone).toEqual([]);
  });

  it('draws the bar only for machinery.enrichment', () => {
    h.can = (c) => c !== 'machinery.enrichment';
    mount();
    expect(slot('run-state')).toHaveTextContent('Stalled');
    expect(screen.queryByRole('button', { name: /Mark failed/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Wait 30 minutes/ })).toBeNull();
  });
});
