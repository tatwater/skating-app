import {
  CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN as AFTER_TRY_AGAIN,
  type ConvexSignIn,
  type EntryRoute,
  resolveEntryRoute,
  CONVEX_SILENT_DROPS_BEFORE_REFUSED as SILENT,
} from '@skating/core';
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
 * load, a refusal (and its quiet retry), a refusal the server answers only by dropping the socket,
 * a token refresh mid-session, a "no" heard offline, a sign-out, and *Try again*. Each records every state the gate read, so a single frame of a wrong
 * answer fails it, not only the last one.
 */

type Auth = {
  isLoaded: boolean;
  isSignedIn: boolean | undefined;
  sessionId: string | null;
  orgId: string | null;
  orgRole: null;
  sessionClaims: null;
  getToken: () => Promise<string | null>;
};

const m = vi.hoisted(() => ({
  clerk: undefined as unknown as Auth,
  /** What `profiles.current` has answered, for the route the gate would draw. */
  profile: undefined as null | undefined,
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
  /** Convex's `connectionCount`: the socket starts up, so it has opened once. */
  opens = 1;
  connectionState() {
    return { isWebSocketConnected: this.connected, connectionCount: this.opens };
  }
  subscribeToConnectionState(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  setConnected(on: boolean) {
    if (on && !this.connected) this.opens += 1;
    this.connected = on;
    for (const cb of this.listeners) cb();
  }
  /** Starts with the socket down and never yet opened: a fresh load, or no network at all. */
  neverOpened() {
    this.connected = false;
    this.opens = 0;
  }
  /** A reconnect attempt that doesn't get through: the client tells its listeners, nothing changes. */
  failToConnect() {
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
let reads: {
  read: ConvexSignIn;
  route: EntryRoute;
  isLoading: boolean;
  isAuthenticated: boolean;
}[];

function Probe() {
  const read = useConvexSignIn();
  const raw = useConvexAuth();
  const route = resolveEntryRoute({
    isLoaded: m.clerk.isLoaded,
    isSignedIn: m.clerk.isSignedIn,
    profile: m.profile,
    watch: null,
    convex: read,
    now: 0,
  });
  reads.push({ read, route, isLoading: raw.isLoading, isAuthenticated: raw.isAuthenticated });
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
  m.profile = undefined;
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

/**
 * What dev did with a token it wouldn't take (recorded 2026-12-16): the socket opens, the token goes
 * out, and the backend closes it (1006, no message) within 200 ms — on every reconnect, with no
 * answer ever. Convex stays "loading" throughout. `drops` closes, with a reopen between each.
 */
function replayRefusal(drops: number) {
  for (let i = 0; i < drops; i += 1) {
    if (!client.connected) act(() => client.setConnected(true));
    act(() => client.setConnected(false));
  }
}

/** A step of a recorded refusal: the socket opening or dropping, `at` seconds in. */
type Step = readonly [at: number, kind: 'open' | 'drop'];

/**
 * Dev's recorded gaps, as the socket saw them. A sign-in on an open socket: dropped 0.2 s after the
 * token, then reconnects after about 1.3, 1.7 and 5.4 s, each dropped 0.2 s after it opens.
 */
const DEV_FIRST_ATTEMPT: Step[] = [
  [0.2, 'drop'],
  [1.5, 'open'],
  [1.7, 'drop'],
  [3.4, 'open'],
  [3.6, 'drop'],
  [9.0, 'open'],
  [9.2, 'drop'],
  [20.0, 'open'],
  [20.2, 'drop'],
];

/** After a press of Try again with the socket down: the backoff isn't reset, so 8, 16, 16, 16 s. */
const DEV_AFTER_TRY_AGAIN: Step[] = [
  [8.0, 'open'],
  [8.2, 'drop'],
  [24.0, 'open'],
  [24.2, 'drop'],
  [40.0, 'open'],
  [40.2, 'drop'],
  [56.0, 'open'],
  [56.2, 'drop'],
];

/** Plays `steps` and says when the read first became `refused`, in the recording's seconds. */
function replayTimeline(steps: Step[]): number | undefined {
  for (const [at, kind] of steps) {
    act(() => client.setConnected(kind === 'open'));
    if (reads.at(-1)?.read === 'refused') return at;
  }
  return undefined;
}

describe('a refusal the server answers only by dropping the socket', () => {
  it('ends on the failure screen at the fourth drop, with no quiet retry doubling the wait', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    const before = reads.length;
    replayRefusal(SILENT - 1);
    act(() => client.setConnected(true));
    expect(since(before).every((r) => r === 'settling')).toBe(true);
    replayRefusal(1);
    expect(last()?.read).toBe('refused');
    expect(reads.at(-1)?.isLoading).toBe(true);
    // The drops were the retries: one token, never a second round of them.
    expect(client.setAuths).toHaveLength(1);
  });

  it('leaves the screen by itself the moment Convex confirms', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT);
    expect(reads.at(-1)?.read).toBe('refused');
    act(() => client.setConnected(true));
    act(() => client.answer(true));
    expect(reads.at(-1)?.read).toBe('confirmed');
  });

  it('never reaches it offline from the start, however long the client keeps trying', () => {
    client.neverOpened();
    m.clerk = { ...SIGNED_OUT, isLoaded: false, isSignedIn: undefined };
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    for (let i = 0; i < SILENT * 5; i += 1) act(() => client.failToConnect());
    expect(reads.every((r) => r.read === 'settling')).toBe(true);
    // The network comes back, and Convex confirms.
    act(() => client.setConnected(true));
    act(() => client.answer(true));
    expect(reads.at(-1)?.read).toBe('confirmed');
  });

  it('never reaches it on a slow single connection', () => {
    client.neverOpened();
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.setConnected(true));
    for (let i = 0; i < SILENT * 5; i += 1) act(() => client.failToConnect());
    expect(reads.every((r) => r.read === 'settling')).toBe(true);
    act(() => client.answer(true));
    expect(reads.at(-1)?.read).toBe('confirmed');
  });

  it('counts a fresh load from its first open', () => {
    client.neverOpened();
    m.clerk = { ...SIGNED_OUT, isLoaded: false, isSignedIn: undefined };
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT - 1);
    expect(reads.every((r) => r.read === 'settling')).toBe(true);
    replayRefusal(1);
    expect(reads.at(-1)?.read).toBe('refused');
  });

  it('shows the screen about 9 s in on dev’s recorded gaps, and 8 s after a pressed Try again', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    expect(replayTimeline(DEV_FIRST_ATTEMPT)).toBe(9.2);
    // Pressed while the socket waits on its backoff: one drop is enough, not four more (56 s).
    const before = reads.length;
    act(() => retryConvexSignIn());
    expect(client.setAuths).toHaveLength(2);
    expect(replayTimeline(DEV_AFTER_TRY_AGAIN)).toBe(8.2);
    expect(since(before)).toContain('settling');
  });

  it('starts a new count on Try again, never reading the old one for a frame', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT);
    expect(reads.at(-1)?.read).toBe('refused');
    act(() => client.setConnected(true));
    const before = reads.length;
    act(() => retryConvexSignIn());
    // Every frame from the press until the next drop, the first one included, is "settling".
    expect(since(before).length).toBeGreaterThan(0);
    expect(since(before).every((r) => r === 'settling')).toBe(true);
    expect(client.setAuths).toHaveLength(2);
    replayRefusal(AFTER_TRY_AGAIN);
    expect(reads.at(-1)?.read).toBe('refused');
  });

  it('gives the quiet retry the first attempt’s full count', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    expect(client.setAuths).toHaveLength(2);
    replayRefusal(SILENT - 1);
    expect(reads.at(-1)?.read).toBe('settling');
    replayRefusal(1);
    expect(reads.at(-1)?.read).toBe('refused');
  });

  it('counts only while Convex hasn’t confirmed: drops in a healthy session never add up', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(true));
    replayRefusal(SILENT * 3);
    act(() => client.setConnected(true));
    expect(reads.at(-1)?.read).toBe('confirmed');
    // Convex starts the session over (the token's inputs changed) and gets no answer: a new count.
    const before = reads.length;
    app.clerk({ ...signedIn('sess_1'), orgId: 'org_1' });
    expect(client.setAuths).toHaveLength(2);
    expect(since(before)).not.toContain('refused');
    expect(reads.at(-1)?.read).toBe('settling');
    replayRefusal(SILENT - 1);
    expect(reads.at(-1)?.read).toBe('settling');
    replayRefusal(1);
    expect(reads.at(-1)?.read).toBe('refused');
  });

  it('forgets a press once Convex confirms, so a later silence gets the full count', () => {
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT);
    act(() => client.setConnected(true));
    act(() => retryConvexSignIn());
    act(() => client.answer(true));
    expect(reads.at(-1)?.read).toBe('confirmed');
    app.clerk({ ...signedIn('sess_1'), orgId: 'org_1' });
    replayRefusal(AFTER_TRY_AGAIN);
    expect(reads.at(-1)?.read).toBe('settling');
  });

  it('never shows Create your account for the anonymous null answered before the token, and ends on the screen', () => {
    // The query subscribed on the open socket before the token went out: the server answered it as
    // nobody, and that `null` stays, since the drops leave no answer to replace it.
    m.profile = null;
    const app = mount(useAuthForConvex);
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT);
    expect(reads.map((r) => r.route)).not.toContain('account');
    expect(reads.at(-1)?.route).toBe('signInFailed');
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
