import type { ConvexSignIn } from '@skating/core';
import { act, render } from '@testing-library/react';
import { useConvexAuth } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The gate's read of the sign-in, against **Convex's real provider** (`ConvexProviderWithClerk`, the
 * installed 1.50) and a stand-in client that answers `setAuth` when the test says so — the server's
 * side of the handshake. Clerk is the stand-in here, its `useAuth` a value the test moves.
 *
 * Every moment the gate has to get right is a test: a sign-in or sign-up inside the app, a fresh
 * load, a refusal (and its quiet retry), a token refresh mid-session, a "no" heard offline, a
 * sign-out, and *Try again*. Each records every state the gate read, so a single frame of a wrong
 * answer fails it, not only the last one.
 */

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

vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => m.clerk }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureException: m.capture }));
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

/** The server's half: records each `setAuth`, and answers the latest when told. */
class FakeClient {
  setAuths: { onChange: (ok: boolean) => void; onRefresh?: (on: boolean) => void }[] = [];
  clears = 0;
  connected = true;
  private listeners = new Set<() => void>();
  setAuth(
    _fetch: unknown,
    onChange: (ok: boolean) => void,
    onRefresh?: (refreshing: boolean) => void,
  ) {
    this.setAuths.push({ onChange, onRefresh });
  }
  clearAuth() {
    this.clears += 1;
  }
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
  /** The server answers the latest token. */
  answer(ok: boolean) {
    const last = this.setAuths.at(-1);
    if (!last) throw new Error('no setAuth to answer');
    last.onChange(ok);
  }
}

const token = async () => 'header.payload.signature';
const SIGNED_OUT: Auth = {
  isLoaded: true,
  isSignedIn: false,
  sessionId: null,
  orgId: null,
  orgRole: null,
  sessionClaims: null,
  getToken: token,
};
const signedIn = (sessionId: string): Auth => ({ ...SIGNED_OUT, isSignedIn: true, sessionId });

/** Clerk's own `useAuth`, unwrapped: what the app passed before. Module-level, so its identity holds. */
const useClerkAsIs = () => m.clerk;

let client: FakeClient;
let reads: { read: ConvexSignIn; isLoading: boolean; isAuthenticated: boolean }[];

function Probe() {
  const read = useConvexSignIn(m.clerk.isSignedIn);
  const raw = useConvexAuth();
  reads.push({ read, isLoading: raw.isLoading, isAuthenticated: raw.isAuthenticated });
  return null;
}

function mount(useAuth: typeof useAuthForConvex | typeof useClerkAsIs) {
  const tree = () => (
    <ConvexProviderWithClerk client={client as never} useAuth={useAuth as never}>
      <Probe />
    </ConvexProviderWithClerk>
  );
  const view = render(tree());
  return {
    /** Clerk moves to `auth`, and the tree re-renders as it would. */
    clerk(auth: Auth) {
      m.clerk = auth;
      view.rerender(tree());
    },
    unmount() {
      view.unmount();
    },
  };
}

const last = () => reads.at(-1);
const since = (n: number) => reads.slice(n).map((r) => r.read);

beforeEach(() => {
  client = new FakeClient();
  reads = [];
  m.clerk = SIGNED_OUT;
  m.sentry = false;
  m.capture.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Convex 1.50 on its own', () => {
  it('reads an in-app sign-in as a refusal until the server answers — why the gate wraps it', () => {
    const app = mount(useClerkAsIs);
    app.clerk(signedIn('sess_1'));
    expect(client.setAuths).toHaveLength(1);
    // Not yet answered, and already "settled and not authenticated": a refusal's exact shape.
    expect(last()).toMatchObject({ isLoading: false, isAuthenticated: false });
  });
});

describe('useAuthForConvex + useConvexSignIn', () => {
  it('holds a sign-in or sign-up inside the app on "loading" until the server confirms', () => {
    const app = mount(useAuthForConvex);
    const before = reads.length;
    app.clerk(signedIn('sess_1'));
    // Every frame between the sign-in and the answer is "loading", never a settled "no".
    for (const r of reads.slice(before)) {
      expect(r.isLoading || r.isAuthenticated).toBe(true);
      expect(r.read).toBe('settling');
    }
    // One token asked for, not one per render.
    expect(client.setAuths).toHaveLength(1);
    act(() => client.answer(true));
    expect(last()).toMatchObject({ read: 'confirmed', isAuthenticated: true });
  });

  it('holds a fresh load on "loading" from Clerk loading to the server’s confirmation', () => {
    m.clerk = { ...SIGNED_OUT, isLoaded: false, isSignedIn: undefined };
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    expect(reads.every((r) => r.isLoading && r.read === 'settling')).toBe(true);
    expect(client.setAuths).toHaveLength(1);
    act(() => client.answer(true));
    expect(last()?.read).toBe('confirmed');
  });

  it('retries a first refusal quietly, and calls the second one refused', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    const before = reads.length;
    act(() => client.answer(false));
    // The quiet retry: a second token asked for, and nothing but "settling" read meanwhile.
    expect(client.setAuths).toHaveLength(2);
    expect(client.clears).toBeGreaterThanOrEqual(1);
    expect(since(before).every((r) => r === 'settling')).toBe(true);
    act(() => client.answer(false));
    expect(last()?.read).toBe('refused');
    // And no third: the retry is spent until Convex confirms or Clerk signs out.
    expect(client.setAuths).toHaveLength(2);
  });

  it('keeps a loaded session confirmed through a token refresh', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(true));
    const before = reads.length;
    // Convex re-asking for a token: `isRefreshing` on, `isAuthenticated` held.
    act(() => client.setAuths.at(-1)?.onRefresh?.(true));
    act(() => client.setAuths.at(-1)?.onRefresh?.(false));
    expect(since(before).every((r) => r === 'confirmed')).toBe(true);
    expect(client.setAuths).toHaveLength(1);
  });

  it('doesn’t believe a "no" heard offline, and recovers on reconnect without a failure', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(true));
    const before = reads.length;
    act(() => client.setConnected(false));
    // Offline, Clerk has no token to give: Convex reports the session failed.
    act(() => client.answer(false));
    expect(last()?.read).toBe('settling');
    expect(client.setAuths).toHaveLength(1);
    // Back online: the quiet retry asks again, and the session comes back.
    act(() => client.setConnected(true));
    expect(client.setAuths).toHaveLength(2);
    act(() => client.answer(true));
    expect(last()?.read).toBe('confirmed');
    expect(since(before)).not.toContain('refused');
  });

  it('earns a later refusal its own quiet retry once Convex has confirmed', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    act(() => client.answer(true));
    expect(last()?.read).toBe('confirmed');
    act(() => client.answer(false));
    expect(last()?.read).toBe('settling');
    expect(client.setAuths).toHaveLength(3);
  });

  it('asks again on Try again, and settles on the new answer', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    act(() => client.answer(false));
    expect(last()?.read).toBe('refused');
    act(() => retryConvexSignIn());
    expect(last()?.read).toBe('settling');
    expect(client.setAuths).toHaveLength(3);
    act(() => client.answer(true));
    expect(last()?.read).toBe('confirmed');
    // Gone from the tree, it stops listening: a later retry reaches nothing.
    app.unmount();
    const before = reads.length;
    act(() => retryConvexSignIn());
    expect(reads).toHaveLength(before);
  });

  it('reads the socket as down on the server, without asking the client for it', () => {
    // The server has no socket, and asking for one would open it: the read must not touch it.
    const ask = vi.spyOn(client, 'connectionState').mockImplementation(() => {
      throw new Error('asked on the server');
    });
    m.clerk = signedIn('sess_1');
    renderToString(
      <ConvexProviderWithClerk client={client as never} useAuth={useAuthForConvex as never}>
        <Probe />
      </ConvexProviderWithClerk>,
    );
    expect(ask).not.toHaveBeenCalled();
    expect(last()?.read).toBe('settling');
  });

  it('settles nothing after a sign-out, and starts the next sign-in afresh', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    act(() => client.answer(false));
    expect(last()?.read).toBe('refused');
    app.clerk(SIGNED_OUT);
    // The gate answers `auth` first; the read itself drops its refusal.
    expect(last()).toMatchObject({ read: 'settling', isAuthenticated: false });
    const before = reads.length;
    app.clerk(signedIn('sess_2'));
    expect(since(before).every((r) => r === 'settling')).toBe(true);
    act(() => client.answer(true));
    expect(last()?.read).toBe('confirmed');
  });
});

describe('reportSignInRefused', () => {
  it('sends Sentry one event that names nobody and carries no token', () => {
    m.sentry = true;
    reportSignInRefused();
    expect(m.capture).toHaveBeenCalledTimes(1);
    const [error, context] = m.capture.mock.calls[0] ?? [];
    expect((error as Error).message).toBe('Convex refused a signed-in session');
    expect(context).toEqual({ tags: { gate: 'sign-in-refused' } });
  });

  it('stays quiet with no DSN', () => {
    reportSignInRefused();
    expect(m.capture).not.toHaveBeenCalled();
  });
});
