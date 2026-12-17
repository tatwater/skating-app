/**
 * The phone's read of the sign-in, against **Convex's real provider** (`ConvexProviderWithClerk`, the
 * installed 1.50) and a stand-in client that answers `setAuth` when the test says so. The web runs
 * the same moments in full (`apps/web/src/lib/convexSignIn.test.tsx`); this pins the phone's copy on
 * the ones that decide the screen: an in-app sign-in never reads as a refusal, a refusal gets one
 * quiet retry, a "no" heard offline isn't believed, *Try again* asks again, and a refusal the
 * server answers only by dropping the socket ends on the failure screen.
 */

import {
  CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN as AFTER_TRY_AGAIN,
  type ConvexSignIn,
  type EntryRoute,
  resolveEntryRoute,
  CONVEX_SILENT_DROPS_BEFORE_REFUSED as SILENT,
} from '@skating/core';
import { useConvexAuth } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { type ComponentType, createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

/** The real provider, typed loosely enough to take the stand-in client. */
const Provider = ConvexProviderWithClerk as unknown as ComponentType<{
  client: unknown;
  useAuth: unknown;
  children?: ReactNode;
}>;

/** Every tree a test mounted, so the next test's *Try again* reaches only its own. */
const mounted: (() => void)[] = [];

function mount() {
  const tree = () =>
    createElement(Provider, { client, useAuth: useAuthForConvex }, createElement(Probe));
  let view: ReactTestRenderer | undefined;
  act(() => {
    view = create(tree());
  });
  mounted.push(() => act(() => view?.unmount()));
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
  for (const unmount of mounted.splice(0)) unmount();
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

  it('earns a later refusal its own quiet retry once Convex has confirmed', () => {
    const app = mount();
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    act(() => client.answer(true));
    expect(last()).toBe('confirmed');
    act(() => client.answer(false));
    expect(last()).toBe('settling');
    expect(client.setAuths).toHaveLength(3);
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

describe('a refusal the server answers only by dropping the socket (phone)', () => {
  it('ends on the failure screen at the fourth drop, with no quiet retry doubling the wait', () => {
    const app = mount();
    app.clerk(signedIn('sess_1'));
    const before = reads.length;
    replayRefusal(SILENT - 1);
    act(() => client.setConnected(true));
    expect(since(before).every((r) => r === 'settling')).toBe(true);
    replayRefusal(1);
    expect(last()).toBe('refused');
    expect(reads.at(-1)?.isLoading).toBe(true);
    // The drops were the retries: one token, never a second round of them.
    expect(client.setAuths).toHaveLength(1);
  });

  it('leaves the screen by itself the moment Convex confirms', () => {
    const app = mount();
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
    const app = mount();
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
    const app = mount();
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
    const app = mount();
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT - 1);
    expect(reads.every((r) => r.read === 'settling')).toBe(true);
    replayRefusal(1);
    expect(reads.at(-1)?.read).toBe('refused');
  });

  it('shows the screen about 9 s in on dev’s recorded gaps, and 8 s after a pressed Try again', () => {
    const app = mount();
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
    const app = mount();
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
    const app = mount();
    app.clerk(signedIn('sess_1'));
    act(() => client.answer(false));
    expect(client.setAuths).toHaveLength(2);
    replayRefusal(SILENT - 1);
    expect(reads.at(-1)?.read).toBe('settling');
    replayRefusal(1);
    expect(reads.at(-1)?.read).toBe('refused');
  });

  it('counts only while Convex hasn’t confirmed: drops in a healthy session never add up', () => {
    const app = mount();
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
    const app = mount();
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
    const app = mount();
    app.clerk(signedIn('sess_1'));
    replayRefusal(SILENT);
    expect(reads.map((r) => r.route)).not.toContain('account');
    expect(reads.at(-1)?.route).toBe('signInFailed');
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
