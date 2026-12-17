/**
 * The phone's read of the sign-in, against **Convex's real provider** (`ConvexProviderWithClerk`, the
 * installed 1.50) and a stand-in client that answers `setAuth` when the test says so. The web runs
 * the same moments in full (`apps/web/src/lib/convexSignIn.test.tsx`); this pins the phone's copy on
 * the ones that decide the screen: an in-app sign-in never reads as a refusal, a refusal gets one
 * quiet retry, a "no" heard offline isn't believed, and *Try again* asks again.
 */

import type { ConvexSignIn } from '@skating/core';
import { useConvexAuth } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { type ComponentType, createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Auth = {
  isLoaded: boolean;
  isSignedIn: boolean | undefined;
  sessionId: string | null;
  orgId: null;
  orgRole: null;
  sessionClaims: null;
  getToken: () => Promise<string | null>;
};

const m = vi.hoisted(() => ({
  clerk: undefined as unknown as Auth,
  sentry: false,
  capture: vi.fn(),
}));

vi.mock('@clerk/expo', () => ({ useAuth: () => m.clerk }));
vi.mock('@sentry/react-native', () => ({ captureException: m.capture }));
vi.mock('./env', () => ({
  isConfigured: {
    get sentry() {
      return m.sentry;
    },
  },
}));

const { reportSignInRefused, retryConvexSignIn, useAuthForConvex, useConvexSignIn } = await import(
  './convexSignIn'
);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeClient {
  setAuths: ((ok: boolean) => void)[] = [];
  connected = true;
  private listeners = new Set<() => void>();
  setAuth(_fetch: unknown, onChange: (ok: boolean) => void) {
    this.setAuths.push(onChange);
  }
  clearAuth() {}
  connectionState() {
    return { isWebSocketConnected: this.connected };
  }
  subscribeToConnectionState(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  setConnected(on: boolean) {
    this.connected = on;
    for (const cb of this.listeners) cb();
  }
  answer(ok: boolean) {
    this.setAuths.at(-1)?.(ok);
  }
}

const SIGNED_OUT: Auth = {
  isLoaded: true,
  isSignedIn: false,
  sessionId: null,
  orgId: null,
  orgRole: null,
  sessionClaims: null,
  getToken: async () => 'header.payload.signature',
};
const signedIn = (sessionId: string): Auth => ({ ...SIGNED_OUT, isSignedIn: true, sessionId });

let client: FakeClient;
let reads: { read: ConvexSignIn; isLoading: boolean; isAuthenticated: boolean }[];

function Probe() {
  const read = useConvexSignIn(m.clerk.isSignedIn);
  const raw = useConvexAuth();
  reads.push({ read, isLoading: raw.isLoading, isAuthenticated: raw.isAuthenticated });
  return null;
}

/** The real provider, typed loosely enough to take the stand-in client. */
const Provider = ConvexProviderWithClerk as unknown as ComponentType<{
  client: unknown;
  useAuth: unknown;
  children?: ReactNode;
}>;

function mount() {
  const tree = () =>
    createElement(Provider, { client, useAuth: useAuthForConvex }, createElement(Probe));
  let view: ReactTestRenderer | undefined;
  act(() => {
    view = create(tree());
  });
  return {
    clerk(auth: Auth) {
      m.clerk = auth;
      act(() => view?.update(tree()));
    },
    unmount() {
      act(() => view?.unmount());
    },
  };
}

const last = () => reads.at(-1)?.read;

beforeEach(() => {
  client = new FakeClient();
  reads = [];
  m.clerk = SIGNED_OUT;
  m.sentry = false;
  m.capture.mockReset();
});

describe('useAuthForConvex + useConvexSignIn on the phone', () => {
  it('holds an in-app sign-in on "loading" until the server confirms', () => {
    const app = mount();
    const before = reads.length;
    app.clerk(signedIn('sess_1'));
    for (const r of reads.slice(before)) expect(r.isLoading).toBe(true);
    expect(client.setAuths).toHaveLength(1);
    act(() => client.answer(true));
    expect(last()).toBe('confirmed');
  });

  it('retries a first refusal quietly, and calls the second one refused', () => {
    const app = mount();
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    expect(last()).toBe('settling');
    expect(client.setAuths).toHaveLength(2);
    act(() => client.answer(false));
    expect(last()).toBe('refused');
  });

  it('doesn’t believe a "no" heard offline', () => {
    const app = mount();
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(true));
    act(() => client.setConnected(false));
    act(() => client.answer(false));
    expect(last()).toBe('settling');
    expect(client.setAuths).toHaveLength(1);
  });

  it('asks again on Try again', () => {
    const app = mount();
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    act(() => client.answer(false));
    act(() => retryConvexSignIn());
    expect(last()).toBe('settling');
    expect(client.setAuths).toHaveLength(3);
    act(() => client.answer(true));
    expect(last()).toBe('confirmed');
    // Gone from the tree, it stops listening: a later retry reaches nothing.
    app.unmount();
    const before = reads.length;
    act(() => retryConvexSignIn());
    expect(reads).toHaveLength(before);
  });
});

describe('reportSignInRefused on the phone', () => {
  it('sends Sentry one event that names nobody, only with a DSN', () => {
    reportSignInRefused();
    expect(m.capture).not.toHaveBeenCalled();
    m.sentry = true;
    reportSignInRefused();
    expect(m.capture).toHaveBeenCalledTimes(1);
    expect(m.capture.mock.calls[0]?.[1]).toEqual({ tags: { gate: 'sign-in-refused' } });
  });
});
