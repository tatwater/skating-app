import { act, cleanup, render } from '@testing-library/react';
import { ConvexReactClient, useConvex } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { StrictMode, useSyncExternalStore } from 'react';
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
  /** Who Clerk has signed in. */
  person: 'kate' as string | null,
  /** Whether Clerk can be reached, where that isn't whether the server can. */
  clerkUp: null as boolean | null,
}));
/** Clerk's own: a token of a minute, and with no way to it, it gives up after its few tries. */
const getToken = async () => {
  if (!(m.clerkUp ?? m.online)) throw Object.assign(new Error('no network'), { code: m.code });
  return m.person && token(m.person);
};
const clerk = new Set<() => void>();
function useAuth() {
  const person = useSyncExternalStore(
    (onChange) => {
      clerk.add(onChange);
      return () => void clerk.delete(onChange);
    },
    () => m.person,
  );
  return {
    isLoaded: true,
    isSignedIn: person !== null,
    userId: person,
    sessionId: person && `sess_${person}`,
    orgId: null,
    orgRole: null,
    sessionClaims: null,
    getToken,
  };
}
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureException: vi.fn() }));
vi.mock('./env', () => ({ isConfigured: { sentry: false } }));

const { retryConvexSignIn, useConvexSignIn } = await import('./convexSignIn');
const { ConvexForPerson } = await import('../components/ConvexForPerson');
const { anythingSending, forgetSending, sending } = await import('./sends');
const { useConnection } = await import('./useConnection');

let minted = 0;
function token(sub: string): string {
  minted += 1;
  const iat = Math.floor(Date.now() / 1000);
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part({ sub, iat, exp: iat + 60, n: minted })}.sig`;
}
const claimsOf = (value: string): { sub: string; exp: number } =>
  JSON.parse(atob(value.split('.')[1] as string));

type Message = { type: string; baseVersion?: number; requestId?: number; value?: string };

/** A moment in the server's clock, as it's written on the wire. */
const at = (n: number) => btoa(String.fromCharCode(n, 0, 0, 0, 0, 0, 0, 0));

/** Convex's server as far as the sign-in goes: it takes a token that's still good, and no other. */
class Socket {
  static last: Socket;
  static opened: Socket[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number; reason: string }) => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  readyState = 0;
  identity: { sub: string; exp: number } | null = null;
  /** Everyone it ran a write as. */
  static ranAs: (string | null)[] = [];
  /** It reads no more: it's about to go. */
  private deaf = false;
  private version = { querySet: 0, identity: 0, ts: at(0) };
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
    if (this.readyState !== 1 || this.deaf) return;
    const message = JSON.parse(data) as Message;
    if (message.type === 'Authenticate') this.authenticate(message);
    if (message.type === 'Mutation') this.write(message);
  }
  private authenticate({ value, baseVersion = 0 }: Message) {
    const claims = value === undefined ? null : claimsOf(value);
    if (claims && claims.exp * 1000 <= Date.now()) {
      // Either way it reads nothing that came behind it, as Convex's own does (tried against one).
      this.deaf = true;
      if (m.hangsUp) setTimeout(() => this.drop(), 5);
      else
        this.say({
          type: 'AuthError',
          error: 'Token expired',
          baseVersion,
          authUpdateAttempted: true,
        });
      return;
    }
    this.identity = claims;
    this.moveOn({ identity: baseVersion + 1 });
  }
  private write({ requestId }: Message) {
    if (this.identity && this.identity.exp * 1000 <= Date.now()) {
      this.deaf = true;
      setTimeout(() => this.drop(), 5);
      return;
    }
    Socket.ranAs.push(this.identity?.sub ?? null);
    const ts = at(Socket.ranAs.length);
    this.say({
      type: 'MutationResponse',
      requestId,
      success: true,
      result: null,
      ts,
      logLines: [],
    });
    this.moveOn({ ts });
  }
  private moveOn(to: Partial<typeof this.version>) {
    const startVersion = this.version;
    this.version = { ...startVersion, ...to };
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
/** In steps, so that the page draws along the way. */
async function pass(ms: number) {
  for (let gone = 0; gone < ms; gone += 500) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(500, ms - gone)));
  }
}

const connect = () =>
  new ConvexReactClient('https://example.convex.cloud', {
    webSocketConstructor: Socket as unknown as typeof WebSocket,
    logger: false,
  });
/** What the gate and the notice would read. */
let read: { signIn: string; connection: string; seen: string[] };
function Page() {
  const signIn = useConvexSignIn();
  const connection = useConnection().status;
  client = useConvex();
  read = { signIn, connection, seen: [...(read?.seen ?? []), connection] };
  return null;
}
const app = (
  <StrictMode>
    <ConvexForPerson connect={connect}>
      <Page />
    </ConvexForPerson>
  </StrictMode>
);

let client: ConvexReactClient;
async function open() {
  render(app);
  await pass(1000);
}
/** Clerk has somebody else signed in, or nobody. */
async function person(who: string | null) {
  m.person = who;
  act(() => {
    for (const onChange of clerk) onChange();
  });
  await pass(100);
}
const send = () =>
  void sending('comment', client.mutation(write, { body: 'Nice.' })).catch(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(m, {
    online: true,
    code: 'clerk_offline',
    hangsUp: false,
    person: 'kate',
    clerkUp: null,
  });
  Socket.ranAs = [];
  read = { signIn: '', connection: '', seen: [] };
});
afterEach(async () => {
  cleanup();
  await client.close();
  forgetSending();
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
      await open();
      expect(read.signIn).toBe('confirmed');
      Object.assign(m, { hangsUp, code: known ? 'clerk_offline' : 'network_error' });
      signal(false, known);
      send();
      await pass(gone);
      expect(anythingSending()).toBe(true);
      signal(true, known);
      await pass(60_000);
      expect(Socket.ranAs).toEqual(['kate']);
      expect(anythingSending()).toBe(false);
    },
  );

  it.each([
    ['signs out first', ['', 'bo']],
    ['is simply there next', ['bo']],
  ])('never goes out as somebody else, nor waits for them, who %s', async (_how, then) => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    // Signing in takes Clerk, so it's back before the server is.
    m.clerkUp = true;
    for (const who of then) await person(who || null);
    expect(anythingSending()).toBe(false);
    signal(true);
    await pass(60_000);
    expect(read.signIn).toBe('confirmed');
    expect(Socket.ranAs).toEqual([]);
    // And theirs goes out as them.
    send();
    await pass(1000);
    expect(Socket.ranAs).toEqual(['bo']);
  });

  it('doesn’t go out on the next person’s sign-in in the moment before the page knows of them', async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    m.person = 'bo';
    signal(true);
    await pass(30_000);
    expect(Socket.ranAs).not.toContain('bo');
    await person('bo');
    await pass(5000);
    expect(read.signIn).toBe('confirmed');
  });

  it('isn’t given up when nothing was waiting as somebody left', async () => {
    await open();
    const was = client;
    await person(null);
    await person('bo');
    expect(client).toBe(was);
    expect(read.signIn).toBe('confirmed');
  });
});

describe('Clerk can’t be reached, and everything else can', () => {
  beforeEach(() => {
    m.code = 'network_error';
  });

  it('a page just opened says the sign-in didn’t work, and trying again does', async () => {
    m.clerkUp = false;
    await open();
    await pass(5000);
    expect(read.signIn).toBe('refused');
    m.clerkUp = true;
    act(() => retryConvexSignIn());
    await pass(5000);
    expect(read.signIn).toBe('confirmed');
  });

  it('somebody signed in goes on until their sign-in runs out, then is told, and loses nothing', async () => {
    m.hangsUp = true;
    await open();
    m.clerkUp = false;
    send();
    await pass(1000);
    expect(Socket.ranAs).toEqual(['kate']);
    await pass(120_000);
    send();
    await pass(30_000);
    expect(read.connection).toBe('offline');
    // It stays said, though the server takes each call before it hangs up.
    const since = read.seen.indexOf('offline');
    await pass(60_000);
    expect(new Set(read.seen.slice(since))).toEqual(new Set(['offline']));
    expect(anythingSending()).toBe(true);
    m.clerkUp = true;
    await pass(60_000);
    expect(Socket.ranAs).toEqual(['kate', 'kate']);
    expect(read).toMatchObject({ connection: 'online', signIn: 'confirmed' });
  });
});
