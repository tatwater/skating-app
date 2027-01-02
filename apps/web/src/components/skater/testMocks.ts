import { getFunctionName } from 'convex/server';
import { useRef } from 'react';
import { vi } from 'vitest';

/**
 * Shared state for the connected compositions' tests. Each test file still calls `vi.mock` itself
 * (mocks are hoisted per file); this only holds the fakes those mocks hand back, so every file
 * drives Convex, the router and analytics the same way.
 */
export const fakes = {
  /** Answers per Convex function name ("waterBodies:searchByName"); a function gets the args. */
  queries: new Map<string, unknown | ((args: unknown) => unknown)>(),
  /** Every `useQuery` call that wasn't skipped, by function name. */
  calls: [] as Array<{ name: string; args: unknown }>,
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
  paginated: { results: [] as unknown[], status: 'LoadingFirstPage', loadMore: vi.fn() },
  paginatedArgs: [] as unknown[],
  isAuthenticated: true,
  /** Whether the socket to the server is up. */
  connected: true,
  push: vi.fn(),
  /** `history.replace` and `history.back`, for whoever navigates from over an overlay. */
  replace: vi.fn(),
  back: vi.fn(),
  location: { pathname: '/', searchStr: '' },
  capture: vi.fn(),
  auth: { isLoaded: true, isSignedIn: true, userId: 'user_1' as string | null | undefined },
  /**
   * How many times a `useQueries` caller handed over a **new object for the same queries**.
   *
   * The real hook memoizes its subscription on that object's identity, so an unmemoized one
   * re-subscribes on every render, sets state, and renders again — React stops it at "Too many
   * re-renders" and the page becomes the crash screen. A mock that merely answers the queries
   * cannot show that, which is how `/u/<your own handle>` shipped crashing with a green suite.
   * Assert this is `0` wherever a component calls `useQueries`.
   */
  unstableQueries: 0,
};

export function resetFakes(): void {
  fakes.queries.clear();
  fakes.calls = [];
  fakes.mutations.clear();
  fakes.paginated = { results: [], status: 'LoadingFirstPage', loadMore: vi.fn() };
  fakes.paginatedArgs = [];
  fakes.isAuthenticated = true;
  fakes.connected = true;
  fakes.push = vi.fn();
  fakes.replace = vi.fn();
  fakes.back = vi.fn();
  fakes.location = { pathname: '/', searchStr: '' };
  fakes.capture = vi.fn();
  fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1' };
  fakes.unstableQueries = 0;
}

/**
 * One stable fake per action name, for the whole file: a component that calls `useAction` on every
 * render gets the same function back, so an effect keyed on it doesn't refire.
 */
const actions = new Map<string, ReturnType<typeof vi.fn>>();

function answer(ref: unknown, args: unknown): unknown {
  const name = getFunctionName(ref as never);
  fakes.calls.push({ name, args });
  const a = fakes.queries.get(name);
  return typeof a === 'function' ? (a as (x: unknown) => unknown)(args) : a;
}

export const convexReact = {
  // An `Error` is thrown, as the real one does with a read that failed; `useQueries` hands it back.
  useQuery: (ref: unknown, args: unknown) => {
    const got = args === 'skip' ? undefined : answer(ref, args);
    if (got instanceof Error) throw got;
    return got;
  },
  useQueries: (spec: Record<string, { query: unknown; args: unknown }>) => {
    // The one property of the real hook a fake has to carry: it is keyed on the object's identity.
    const last = useRef<{ spec: unknown; key: string } | null>(null);
    const key = JSON.stringify(
      Object.entries(spec).map(([k, q]) => [k, getFunctionName(q.query as never), q.args]),
    );
    if (last.current !== null && last.current.spec !== spec && last.current.key === key) {
      fakes.unstableQueries += 1;
    }
    last.current = { spec, key };
    return Object.fromEntries(Object.entries(spec).map(([k, q]) => [k, answer(q.query, q.args)]));
  },
  useMutation: (ref: unknown) => {
    const name = getFunctionName(ref as never);
    let fn = fakes.mutations.get(name);
    if (!fn) {
      fn = vi.fn().mockResolvedValue(null);
      fakes.mutations.set(name, fn);
    }
    return fn;
  },
  useAction: (ref: unknown) => {
    const name = getFunctionName(ref as never);
    let fn = actions.get(name);
    if (!fn) {
      fn = vi.fn().mockResolvedValue(null);
      actions.set(name, fn);
    }
    return fn;
  },
  usePaginatedQuery: (_ref: unknown, args: unknown) => {
    fakes.paginatedArgs.push(args);
    return args === 'skip'
      ? { results: [], status: 'LoadingFirstPage', loadMore: fakes.paginated.loadMore }
      : fakes.paginated;
  },
  /** What the console's Undo calls, behind a moderator's receipt; nothing here presses it. */
  useConvex: () => ({ query: async () => null, mutation: async () => null }),
  useConvexConnectionState: () => ({
    isWebSocketConnected: fakes.connected,
    hasEverConnected: true,
    connectionRetries: 0,
  }),
  useConvexAuth: () => ({ isAuthenticated: fakes.isAuthenticated, isLoading: false }),
};

/** The history a composition gets: its location carries a state, and nothing ever notifies. */
const history = {
  push: (...args: unknown[]) => fakes.push(...args),
  replace: (...args: unknown[]) => fakes.replace(...args),
  back: (...args: unknown[]) => fakes.back(...args),
  get location() {
    return { href: `${fakes.location.pathname}${fakes.location.searchStr}`, state: {} };
  },
  subscribe: () => () => {},
};

export const router = {
  useRouter: () => ({ history }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: fakes.location, matches: [{ pathname: fakes.location.pathname }] }),
};
