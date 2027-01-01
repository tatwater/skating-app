import { act, cleanup, render } from '@testing-library/react';
import { ConvexReactClient } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { makeFunctionReference } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What a write sent with no signal does when the signal is back, with **Convex's real client** and real
 * provider: only the socket, the network and Clerk are stand-ins. `StillWaiting` promises that it's sent,
 * and a token lasts a minute, so the signal is usually gone for longer than the sign-in.
 */

const m = vi.hoisted(() => ({
  online: true,
  /** What Clerk throws with no signal: what it knew, or what it ran into. */
  code: 'clerk_offline',
  /** What the server does with a token that's run out: says so, or only hangs up. */
  hangsUp: false,
}));
const auth = {
  isLoaded: true,
  isSignedIn: true,
  sessionId: 'sess_1',
  orgId: null,
  orgRole: null,
  sessionClaims: null,
  /** Clerk's own: a token of a minute, and offline it gives up after its few tries. */
  getToken: async () => {
    if (!m.online) throw Object.assign(new Error('no network'), { code: m.code });
    return token();
  },
};
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => auth }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureException: vi.fn() }));
vi.mock('./env', () => ({ isConfigured: { sentry: false } }));

const { useAuthForConvex } = await import('./convexSignIn');

let minted = 0;
function token(): string {
  minted += 1;
  const iat = Math.floor(Date.now() / 1000);
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part({ iat, exp: iat + 60, n: minted })}.sig`;
}
/** When a token runs out, in ms. */
const runsOut = (value: string) => JSON.parse(atob(value.split('.')[1] as string)).exp * 1000;

type Message = { type: string; baseVersion?: number; tokenType?: string; value?: string };

/** Convex's server as far as the sign-in goes: it takes a token that's still good, and no other. */
class Socket {
  static last: Socket;
  static opened: Socket[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number; reason: string }) => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  readyState = 0;
  signedIn = false;
  /** Every write it got, and whether it came from somebody signed in. */
  writes: { signedIn: boolean }[] = [];
  private version = { querySet: 0, identity: 0, ts: 'AAAAAAAAAAA=' };
  constructor() {
    Socket.last = this;
    Socket.opened.push(this);
    setTimeout(() => (m.online ? this.open() : this.drop()), 10);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: '' });
  }
  close() {
    this.drop();
  }
  send(data: string) {
    if (this.readyState !== 1) return;
    const message = JSON.parse(data) as Message;
    if (message.type === 'Authenticate') this.authenticate(message);
    if (message.type === 'Mutation') this.writes.push({ signedIn: this.signedIn });
  }
  private authenticate({ value, baseVersion = 0 }: Message) {
    this.signedIn = value !== undefined && runsOut(value) > Date.now();
    if (value !== undefined && !this.signedIn) {
      // Either way it reads nothing that came behind it, as Convex's own does (tried against one).
      this.readyState = 2;
      if (m.hangsUp) {
        setTimeout(() => this.drop(), 5);
        return;
      }
      this.say({
        type: 'AuthError',
        error: 'Token expired',
        baseVersion,
        authUpdateAttempted: true,
      });
      return;
    }
    const startVersion = this.version;
    this.version = { ...startVersion, identity: baseVersion + 1 };
    this.say({ type: 'Transition', startVersion, endVersion: this.version, modifications: [] });
  }
  private say(message: object) {
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(message) }), 5);
  }
}

const write = makeFunctionReference<'mutation', { body: string }>('comments:create');

/** `known`: the browser knows. A phone with one bar and nothing getting through says it's online. */
function signal(on: boolean, known = true) {
  m.online = on;
  if (known) Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on });
  if (!on) Socket.last.drop();
  if (known) window.dispatchEvent(new Event(on ? 'online' : 'offline'));
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

let client: ConvexReactClient;
beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(m, { online: true, code: 'clerk_offline', hangsUp: false });
  Socket.opened = [];
  client = new ConvexReactClient('https://example.convex.cloud', {
    webSocketConstructor: Socket as unknown as typeof WebSocket,
    logger: false,
  });
  render(
    <ConvexProviderWithClerk client={client} useAuth={useAuthForConvex as never}>
      {null}
    </ConvexProviderWithClerk>,
  );
  await pass(1000);
});
afterEach(async () => {
  cleanup();
  await client.close();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'onLine');
});

describe('a write sent with no signal', () => {
  it.each([
    { gone: 10_000, known: true, hangsUp: false },
    { gone: 300_000, known: true, hangsUp: false },
    { gone: 300_000, known: true, hangsUp: true },
    { gone: 300_000, known: false, hangsUp: true },
  ])(
    'goes out as the person who sent it: $gone ms, browser knows $known, server hangs up $hangsUp',
    async ({ gone, known, hangsUp }) => {
      expect(Socket.last.signedIn).toBe(true);
      Object.assign(m, { hangsUp, code: known ? 'clerk_offline' : 'network_error' });
      signal(false, known);
      void client.mutation(write, { body: 'Nice.' }).catch(() => {});
      await pass(gone);
      signal(true, known);
      await pass(60_000);
      expect(Socket.opened.flatMap((socket) => socket.writes)).toContainEqual({ signedIn: true });
      expect(Socket.opened.flatMap((socket) => socket.writes)).not.toContainEqual({
        signedIn: false,
      });
    },
  );
});
