/**
 * **One summary per console tab** (B01-8e-2, Ma104): `machineryHealth.summary` is read once, in the
 * console's layout, and every surface — the rail's badge, the Overview's card, Machinery's Health
 * lane and lamp, the Health page — reads that one answer. This drives the real `ConsoleLayout`
 * through an hour on a fake Convex that counts what a deployment would bill (an execution when a
 * subscription opens, and one per open subscription each time its rows change), with a heartbeat
 * patched every three minutes, while the viewer moves from the Overview to Health to Weather. It
 * proves the count, that only one subscription is ever open, that the pages add nothing to it, and
 * that a failed read says so once.
 */

import { type Capability, canUse, MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { act, render, screen } from '@testing-library/react';
import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    /** Each heartbeat patch moves this: every open subscription re-runs. */
    version: 0,
    /** Open subscriptions, by function name and arguments, with how many hooks hold each. */
    open: new Map<string, number>(),
    /** Executions billed, by function name. */
    executions: new Map<string, number>(),
    /** The most summary subscriptions open at once. */
    mostSummaries: 0,
    /** Whether the summary read fails. */
    fail: false,
    listeners,
    bill(name: string) {
      this.executions.set(name, (this.executions.get(name) ?? 0) + 1);
    },
    patch() {
      this.version++;
      for (const [key, holders] of this.open) {
        if (holders > 0) this.bill(key.slice(0, key.indexOf('|')));
      }
      for (const l of listeners) l();
    },
    reset() {
      this.version = 0;
      this.open.clear();
      this.executions.clear();
      this.mostSummaries = 0;
      this.fail = false;
    },
  };
});

const route = vi.hoisted(() => ({
  pathname: '/admin',
  page: (() => null) as () => ReactNode,
  role: 'admin' as 'admin' | 'moderator',
  /** The router's own redraw of the outlet on a navigation (the layout memoizes its outlet). */
  listeners: new Set<() => void>(),
  turn: 0,
}));

const toasts = vi.hoisted(() => vi.fn());
vi.mock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const SUMMARY = 'machineryHealth:summary';
const LANES = 'machineryRuns:lanes';

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  const { healthSummaryFixture } = await import('../health/healthFixtures');
  const answer = (name: string, args: unknown) => {
    if (name === LANES) {
      // The sidebar's tails move with every heartbeat patch too (the weather and imagery crons').
      return {
        corpus: { state: 'ok', at: 1_000 + server.version },
        enrichment: { state: 'never', at: null },
        imagery: { state: 'paused', crons: null, ready: false, health: null },
        weather: { seasonOpen: false, crons: [], health: null },
      };
    }
    if (name !== SUMMARY) return undefined;
    if (server.fail) return new Error('the summary was refused');
    const now = (args as { now: number }).now;
    // Each patch moves the answer, as a heartbeat's tick moves a cron's facts.
    const red = server.version % 4;
    const crons = healthSummaryFixture().crons.map((c, i) =>
      i < red ? { ...c, verdict: { word: 'failed' as const, tone: 'red' as const } } : c,
    );
    return healthSummaryFixture({
      answeredAt: now,
      crons,
      counts: { needsHand: red, retrying: 0 },
    });
  };
  const subscribe = (l: () => void) => {
    server.listeners.add(l);
    return () => server.listeners.delete(l);
  };
  /** A subscription held while the hook is mounted with these arguments, as Convex's client does. */
  function useHeld(keys: string[]) {
    const joined = keys.join('\n');
    useEffect(() => {
      const held = joined === '' ? [] : joined.split('\n');
      for (const key of held) {
        const holders = server.open.get(key) ?? 0;
        // Convex's client shares one subscription between hooks asking the same query and arguments.
        if (holders === 0) server.bill(key.slice(0, key.indexOf('|')));
        server.open.set(key, holders + 1);
      }
      const summaries = [...server.open].filter(
        ([k, n]) => n > 0 && k.startsWith(`${SUMMARY}|`),
      ).length;
      server.mostSummaries = Math.max(server.mostSummaries, summaries);
      return () => {
        for (const key of held) {
          const holders = (server.open.get(key) ?? 1) - 1;
          if (holders === 0) server.open.delete(key);
          else server.open.set(key, holders);
        }
      };
    }, [joined]);
  }
  return {
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      const name = getFunctionName(ref);
      useSyncExternalStore(subscribe, () => server.version);
      useHeld(args === 'skip' ? [] : [`${name}|${JSON.stringify(args)}`]);
      if (args === 'skip') return undefined;
      if (name === 'profiles:current') return { _id: 'me', displayName: 'Teagan Atwater' };
      const a = answer(name, args);
      if (a instanceof Error) throw a;
      return a;
    },
    useQueries: (
      queries: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>,
    ) => {
      useSyncExternalStore(subscribe, () => server.version);
      const entries = Object.entries(queries).map(
        ([k, q]) => [k, getFunctionName(q.query), q.args] as const,
      );
      useHeld(entries.map(([, name, args]) => `${name}|${JSON.stringify(args)}`));
      return Object.fromEntries(entries.map(([k, name, args]) => [k, answer(name, args)]));
    },
    useMutation: () => () => Promise.resolve(null),
    useConvex: () => ({ query: vi.fn(), mutation: vi.fn() }),
  };
});
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: route.pathname } }),
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  Outlet: () => {
    useSyncExternalStore(
      (l) => {
        route.listeners.add(l);
        return () => route.listeners.delete(l);
      },
      () => route.turn,
    );
    return <>{route.page()}</>;
  },
}));
vi.mock('@/lib/useRole', () => ({
  useRole: () => ({
    role: route.role,
    userId: 'me',
    isModerator: true,
    isAdmin: route.role === 'admin',
    isLoading: false,
    can: (c: Capability) => canUse(route.role, false, c, {}),
  }),
}));
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('@/lib/useConnection', () => ({
  useConnection: () => ({ status: 'online', lastConnectedAt: 0 }),
}));
vi.mock('../../../Splash', () => ({ Splash: () => <p>splash</p> }));
vi.mock('../../shell/ConsolePalette', () => ({ ConsolePalette: () => null }));

const { ConsoleLayout } = await import('../../shell/ConsoleLayout');
const { OverviewRoute } = await import('../../overview/OverviewRoute');
const { MachinerySidebarProvider, useMachinerySidebar } = await import('../MachineryRoute');
const { MachineryStatus } = await import('./MachineryStatus');
const { useHealthSummary } = await import('../healthSummary');

/** A Machinery page as the frame mounts it: the sidebar (Health's lane), the lamp, its own body. */
function MachineryPage({ lane }: { lane: 'health' | 'weather' }) {
  const sidebar = useMachinerySidebar(lane);
  const { summary } = useHealthSummary();
  return (
    <>
      {sidebar}
      <p data-testid="page">{`${lane} ${summary === undefined ? 'unread' : 'read'}`}</p>
    </>
  );
}
const machinery = (lane: 'health' | 'weather') => () => (
  <MachinerySidebarProvider>
    <MachineryStatus />
    <MachineryPage lane={lane} />
  </MachinerySidebarProvider>
);
const PAGES = {
  overview: { pathname: '/admin', page: () => <OverviewRoute /> },
  health: { pathname: '/admin/machinery/health', page: machinery('health') },
  weather: { pathname: '/admin/machinery/weather', page: machinery('weather') },
  people: { pathname: '/admin/people', page: () => <p>people</p> },
} as const;

const MIN = 60_000;
/** A Wednesday morning, on a read-clock boundary plus a little. */
const START = Date.UTC(2026, 9, 14, 13, 0, 30);

/**
 * An open console tab for an hour, a heartbeat patched every three minutes, the viewer on `pages`
 * in turn (each for an equal share of the hour). Answers the summary's executions.
 */
function anHour(pages: readonly (keyof typeof PAGES)[]): number {
  const go = (p: keyof typeof PAGES) => {
    route.pathname = PAGES[p].pathname;
    route.page = PAGES[p].page;
  };
  go(pages[0] ?? 'people');
  const view = render(<ConsoleLayout />);
  const share = 60 / pages.length;
  for (let minute = 1; minute <= 60; minute++) {
    act(() => {
      vi.advanceTimersByTime(MIN);
    });
    if (minute % 3 === 0) act(() => server.patch());
    const next = pages[Math.floor(minute / share)];
    if (next !== undefined && minute % share === 0 && minute < 60) {
      go(next);
      act(() => {
        route.turn++;
        for (const l of route.listeners) l();
      });
      view.rerender(<ConsoleLayout />);
    }
  }
  const billed = server.executions.get(SUMMARY) ?? 0;
  view.unmount();
  return billed;
}

beforeAll(() => {
  // jsdom has no Web Animations; the kit's skeletons and list-end tabs ask for them.
  for (const [name, value] of [
    ['animate', () => ({ cancel: () => {}, finished: Promise.resolve() })],
    ['getAnimations', () => []],
  ] as const) {
    if (!(name in Element.prototype)) {
      Object.defineProperty(Element.prototype, name, { configurable: true, value });
    }
  }
  if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
  }
});

beforeEach(() => {
  server.reset();
  toasts.mockReset();
  route.role = 'admin';
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('one summary per console tab', () => {
  it('holds one subscription across Overview, Health and Weather, paced to the read clock', () => {
    const billed = anHour(['overview', 'health', 'weather']);
    // Never two summary subscriptions at once: the Overview, the frame, the lamp and the badge share one.
    expect(server.mostSummaries).toBe(1);
    // The figure: 7 executions in the hour of heartbeat churn every three minutes — one as each
    // ten-minute rest ends and the next patch moves it, never one per patch (20) or per minute (60).
    // At ~240 open hours a month that is ~1,700 executions, within the design's ≤ 6–7 an hour.
    expect(billed).toBeGreaterThan(0);
    expect(billed).toBeLessThanOrEqual(7);
    // The pages add nothing: the same hour on a page that draws no Machinery bills the same.
    server.reset();
    expect(anHour(['people'])).toBe(billed);
  });

  it('paces the sidebar’s lanes as it paces the summary: at most seven executions an open hour', () => {
    // Unpaced (before B01-8e-2), the lanes re-ran on every heartbeat patch: 27 in this hour (the
    // first ask, 20 patches, six clock turns) — ≈1.5 GB a month for an open tab on dev (Ma91).
    anHour(['health', 'weather']);
    const lanes = server.executions.get(LANES) ?? 0;
    expect(lanes).toBeGreaterThan(0);
    expect(lanes).toBeLessThanOrEqual(7);
    // Off Machinery the frame isn't mounted: no lanes at all.
    server.reset();
    anHour(['overview']);
    expect(server.executions.get(LANES) ?? 0).toBe(0);
  });

  it('asks only on the ten-minute read clock, never the minute', () => {
    const asked = new Set<number>();
    const spy = vi.spyOn(server, 'bill').mockImplementation(function (this: typeof server, name) {
      if (name === SUMMARY) {
        for (const key of server.open.keys()) {
          if (key.startsWith(`${SUMMARY}|`))
            asked.add(JSON.parse(key.slice(SUMMARY.length + 1)).now);
        }
      }
      this.executions.set(name, (this.executions.get(name) ?? 0) + 1);
    });
    try {
      anHour(['health']);
    } finally {
      spy.mockRestore();
    }
    for (const now of asked) expect(now % MACHINERY_READ_CLOCK_MS).toBe(0);
  });

  it('draws the rail badge and the Health lane from it as one number, on Health and off it', () => {
    route.pathname = PAGES.health.pathname;
    route.page = PAGES.health.page;
    server.version = 3; // the fixture's needs-a-hand count is the version, mod 4
    render(<ConsoleLayout />);
    const rail = screen.getByRole('navigation', { name: 'Modes' });
    const item = [...rail.querySelectorAll('[data-slot="rail-name"]')].find(
      (el) => el.textContent === 'Machinery',
    )?.parentElement;
    const badge = item?.querySelector('[data-slot="rail-count"]');
    const lanes = screen.getByRole('navigation', { name: 'Machinery' });
    const health = screen.getAllByText('Health').find((el) => lanes.contains(el))?.parentElement;
    expect(health?.querySelector('[data-slot="lane-count"]')?.textContent).toBe('3');
    expect(badge?.textContent).toBe('3');
    expect(badge).toHaveAttribute('data-tone', 'bad');
  });

  it('asks nothing, and draws no badge, for a viewer without machinery.read', () => {
    route.role = 'moderator';
    anHour(['overview']);
    expect(server.executions.get(SUMMARY) ?? 0).toBe(0);
  });

  it('says a failed read once, however many surfaces draw from it', () => {
    server.fail = true;
    route.pathname = PAGES.health.pathname;
    route.page = PAGES.health.page;
    render(<ConsoleLayout />);
    const said = toasts.mock.calls.filter(
      (c) => (c[0] as { title?: string }).title === 'The crons didn’t load.',
    );
    expect(said).toHaveLength(1);
  });
});
