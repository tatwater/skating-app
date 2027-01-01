import { act, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useEffect } from 'react';
import { expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  made: 0,
  clients: [] as unknown[],
  crash: false,
  /** How many were held by the time of the page's own first effect. */
  heldAtFirst: [] as number[],
  only: ({ children }: { children?: ReactNode }) => children ?? null,
}));
// Node gets the server's build of Sentry, whose boundary only passes its children through.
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
vi.mock('@clerk/tanstack-react-start', () => ({ ClerkProvider: m.only }));
vi.mock('convex/react', () => ({
  ConvexReactClient: class {
    constructor() {
      m.made += 1;
    }
  },
}));
vi.mock('convex/react-clerk', () => ({
  ConvexProviderWithClerk: ({ client, children }: { client: unknown; children: ReactNode }) => {
    m.clients.push(client);
    return children;
  },
}));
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

import { heldClient, heldClients } from '../lib/convexClient';
import { AppProviders } from './AppProviders';

function Page() {
  if (m.crash) throw new Error('a page that broke');
  useEffect(() => void m.heldAtFirst.push(heldClients().length), []);
  return <p>the page</p>;
}

it('a crash’s Try again connects anew, and the client with what’s waiting to be sent is still held', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const view = () => (
    <AppProviders>
      <Page />
    </AppProviders>
  );
  const { rerender } = render(view());
  expect(screen.getByText('the page')).toBeInTheDocument();
  m.crash = true;
  rerender(view());
  m.crash = false;
  act(() => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
  expect(screen.getByText('the page')).toBeInTheDocument();
  const [first, second] = new Set(m.clients);
  expect(m.made).toBe(2);
  expect(heldClients()).toEqual([first, second]);
  expect(heldClients()[0]).toBe(first);
  expect(heldClient()).toBe(second);
  // Nobody leaving closes the last one and misses this one.
  expect(m.heldAtFirst).toEqual([1, 2]);
  quiet.mockRestore();
});
