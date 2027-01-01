import { ClerkAPIResponseError, ClerkOfflineError } from '@clerk/shared/error';
import { retry } from '@clerk/shared/retry';
import { act, cleanup, render } from '@testing-library/react';
import { ConvexReactClient } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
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
  /** What the server does with a token that's run out: says so, or only hangs up. */
  hangsUp: false,
  /** Who Clerk has signed in. */
  person: 'kate' as string | null,
  /** What asking Clerk runs into, where that isn't whether the server can be reached. */
  clerk: null as 'up' | (() => Error) | null,
}));
const unreachable = () =>
  new Error(
    'ClerkJS: Network error at "https://clerk.example.com/tokens" - TypeError: Failed to fetch. Please try again.',
  );
const answers = (status: number, code: string) => () =>
  new ClerkAPIResponseError(code, { status, data: [{ code, message: code }] });
/**
 * A token of a minute, as clerk-js 6.44 fetches one: its own tries, with its own waits between them (162 s
 * of them while the browser says it has a network, 15 s when it doesn't), and its own errors at the end.
 */
async function getToken(): Promise<string | null> {
  const fetched = async () => {
    const trouble = m.clerk ?? (m.online ? 'up' : unreachable);
    if (trouble !== 'up') throw trouble();
    return m.person && token(m.person);
  };
  try {
    return await retry(fetched, {
      factor: 1.55,
      initialDelay: 3000,
      maxDelayBetweenRetries: 50_000,
      jitter: false,
      shouldRetry: (error, tries) => {
        const { status = 0 } = error as { status?: number };
        return (
          (status < 400 || status >= 500 || status === 429) && tries <= (navigator.onLine ? 8 : 3)
        );
      },
    });
  } catch (error) {
    if (!navigator.onLine && !(error instanceof ClerkAPIResponseError)) {
      throw new ClerkOfflineError('offline');
    }
    throw error;
  }
}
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

const { retryConvexSignIn, useAuthForConvex, useConvexSignIn } = await import('./convexSignIn');
const { anythingSending, sending } = await import('./sends');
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
    // Convex's client hangs up on a server it hasn't heard from in a minute.
    const ping = setInterval(() => {
      if (this.readyState === 1 && !this.deaf) this.say({ type: 'Ping' });
      else clearInterval(ping);
    }, 15_000);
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
  read = { signIn, connection, seen: [...(read?.seen ?? []), connection] };
  return null;
}

let client: ConvexReactClient;
async function open() {
  client = connect();
  render(
    <StrictMode>
      <ConvexProviderWithClerk client={client} useAuth={useAuthForConvex as never}>
        <Page />
      </ConvexProviderWithClerk>
    </StrictMode>,
  );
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
  Object.assign(m, { online: true, hangsUp: false, person: 'kate', clerk: null });
  Socket.ranAs = [];
  read = { signIn: '', connection: '', seen: [] };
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
      await open();
      expect(read.signIn).toBe('confirmed');
      m.hangsUp = hangsUp;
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
});

describe('Clerk can’t be reached, and everything else can', () => {
  it('a page just opened says the sign-in didn’t work, and trying again does', async () => {
    m.clerk = answers(403, 'user_banned');
    await open();
    await pass(5000);
    expect(read.signIn).toBe('refused');
    m.clerk = 'up';
    act(() => retryConvexSignIn());
    await pass(5000);
    expect(read.signIn).toBe('confirmed');
  });

  it('a page just opened says so too when it’s only out of reach, as long as Clerk takes over it', async () => {
    m.clerk = unreachable;
    await open();
    // Four asks of Convex's, at 162 s of Clerk's tries each.
    await pass(10 * 60_000);
    expect(read.signIn).toBe('settling');
    await pass(60_000);
    expect(read.signIn).toBe('refused');
  });

  it('somebody signed in goes on until their sign-in runs out, then is told, and loses nothing', async () => {
    m.hangsUp = true;
    await open();
    m.clerk = unreachable;
    send();
    await pass(1000);
    expect(Socket.ranAs).toEqual(['kate']);
    await pass(120_000);
    send();
    await pass(30_000);
    expect(read.connection).toBe('offline');
    // It stays said, though the server takes each call before it hangs up.
    const since = read.seen.indexOf('offline');
    await pass(300_000);
    expect(new Set(read.seen.slice(since))).toEqual(new Set(['offline']));
    expect(anythingSending()).toBe(true);
    m.clerk = 'up';
    await pass(80_000);
    expect(Socket.ranAs).toEqual(['kate', 'kate']);
    expect(read).toMatchObject({ connection: 'online', signIn: 'confirmed' });
  });

  it.each([
    ['it’s down', answers(503, 'service_unavailable')],
    ['it’s had too many', answers(429, 'too_many_requests')],
    ['a hotel’s page comes back instead', () => new SyntaxError('Unexpected token <')],
  ])('nothing goes out as nobody when %s', async (_, trouble) => {
    await open();
    m.clerk = trouble;
    await pass(50_000);
    signal(false, false);
    send();
    await pass(250_000);
    signal(true, false);
    await pass(5000);
    expect(Socket.ranAs).toEqual([]);
    m.clerk = 'up';
    await pass(80_000);
    expect(Socket.ranAs).toEqual(['kate']);
  });

  it.each([
    ['the session is over', answers(404, 'resource_not_found')],
    ['the person is refused', answers(403, 'user_banned')],
  ])('the page is told when %s', async (_, no) => {
    await open();
    expect(read.signIn).toBe('confirmed');
    m.clerk = no;
    await pass(70_000);
    expect(read.signIn).toBe('refused');
  });
});
