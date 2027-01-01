import { useAuth } from '@clerk/tanstack-react-start';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** A crash and its *Try again* under **Clerk's real provider**: only clerk-js itself is a stand-in. */

const m = vi.hoisted(() => ({
  crash: false,
  only: ({ children }: { children?: ReactNode }) => children ?? null,
}));
vi.mock('@sentry/tanstackstart-react', async () => {
  const { Component } = await import('react');
  type Props = { children: ReactNode; fallback: (at: { resetError: () => void }) => ReactNode };
  return {
    ErrorBoundary: class extends Component<Props, { crashed: boolean }> {
      override state = { crashed: false };
      static getDerivedStateFromError = () => ({ crashed: true });
      override render() {
        return this.state.crashed
          ? this.props.fallback({ resetError: () => this.setState({ crashed: false }) })
          : this.props.children;
      }
    },
  };
});
vi.mock('convex/react', () => ({ ConvexReactClient: class {} }));
vi.mock('convex/react-clerk', () => ({ ConvexProviderWithClerk: m.only }));
vi.mock('../lib/convexSignIn', () => ({ useAuthForConvex: vi.fn() }));
vi.mock('../lib/env', () => ({ env: { convexUrl: 'https://example.convex.cloud' } }));
vi.mock('../lib/featureFlags', () => ({ FeatureFlagsProvider: m.only }));
vi.mock('./Analytics', () => ({ AnalyticsBridge: () => null }));
vi.mock('./SessionWatch', () => ({ SessionWatch: () => null }));
vi.mock('./skater/auth/reverification', () => ({ ReverificationProvider: m.only }));
vi.mock('./skater/CrashScreen', () => ({
  CrashScreen: ({ onRetry }: { onRetry: () => void }) => (
    <button type="button" onClick={onRetry}>
      Try again
    </button>
  ),
}));

import { forgetClientsForTests } from '../lib/convexClient';
import { AppProviders } from './AppProviders';

/** clerk-js, already on the page and loaded. It goes on through a crash, as it's the window's. */
function clerkJs() {
  const listeners = new Set<(now: object) => void>();
  const js = {
    loaded: true,
    status: 'ready',
    load: async () => {},
    on: (_: 'status', listener: (status: string) => void, now?: { notify?: boolean }) => {
      if (now?.notify) listener('ready');
    },
    off: () => {},
    client: {},
    __internal_lastEmittedResources: { client: {}, session: null, user: null } as object,
    __internal_updateProps: () => {},
    addListener: (listener: (now: object) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    is(person: string | null) {
      const user = person && { id: person };
      const lastActiveToken = { jwt: { claims: { sub: person } } };
      const session = person && { id: `sess_${person}`, status: 'active', user, lastActiveToken };
      js.__internal_lastEmittedResources = { client: {}, session, user };
      for (const listener of listeners) listener(js.__internal_lastEmittedResources);
    },
  };
  return js;
}

/** Everyone the page was told was there, as it drew. */
let said: (string | null)[] = [];
function Page() {
  if (m.crash) throw new Error('a page that broke');
  const { isLoaded, userId } = useAuth();
  if (isLoaded) said.push(userId ?? null);
  return <p>{isLoaded ? (userId ?? 'nobody') : 'waiting'}</p>;
}
const set = (key: string, value: unknown) => Reflect.set(window, key, value);

let clerk: ReturnType<typeof clerkJs>;
async function open(server: string | null) {
  set('__clerk_init_state', {
    __internal_clerk_state: {
      __clerk_ssr_state: {
        userId: server,
        sessionId: server && `sess_${server}`,
        sessionClaims: server && { sub: server },
        sessionStatus: server && 'active',
      },
      __publishableKey: `pk_test_${btoa('clerk.example.com$')}`,
      __telemetryDisabled: true,
    },
  });
  const route = createRootRoute({
    component: () => (
      <AppProviders>
        <Page />
      </AppProviders>
    ),
  });
  const router = createRouter({ routeTree: route, history: createMemoryHistory() });
  render(<RouterProvider router={router as never} />);
  return async () => {
    m.crash = true;
    act(() => clerk.is(server === null ? 'kate' : null));
    const again = await screen.findByRole('button', { name: 'Try again' });
    m.crash = false;
    return () => act(() => void fireEvent.click(again));
  };
}

beforeEach(() => {
  forgetClientsForTests();
  m.crash = false;
  said = [];
  clerk = clerkJs();
  set('Clerk', clerk);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // Node gets the server's build of TanStack Start, which looks for the request it's answering.
  const requests = Reflect.get(globalThis, Symbol.for('tanstack-start:start-storage-context'));
  vi.spyOn(requests as { getStore: () => unknown }, 'getStore').mockReturnValue({
    contextAfterGlobalMiddlewares: {},
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'Clerk');
  Reflect.deleteProperty(window, '__clerk_init_state');
});

it('a page just loaded goes by the server’s word until Clerk answers', async () => {
  clerk.is('kate');
  await open('kate');
  expect(await screen.findByText('kate')).toBeInTheDocument();
  expect(new Set(said)).toEqual(new Set(['kate']));
});

it('somebody who signed in on this very page isn’t taken for gone by a crash’s Try again', async () => {
  const crash = await open(null);
  expect(await screen.findByText('nobody')).toBeInTheDocument();
  const press = await crash();
  said = [];
  press();
  await waitFor(() => expect(screen.getByText('kate')).toBeInTheDocument());
  expect(new Set(said)).toEqual(new Set(['kate']));
});

it('and somebody who was signed out while it was down is, at Clerk’s first word', async () => {
  clerk.is('kate');
  const crash = await open('kate');
  expect(await screen.findByText('kate')).toBeInTheDocument();
  const press = await crash();
  said = [];
  press();
  await waitFor(() => expect(screen.getByText('nobody')).toBeInTheDocument());
  expect(new Set(said)).toEqual(new Set([null]));
});
