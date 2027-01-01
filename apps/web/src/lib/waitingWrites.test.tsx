import { ClerkAPIResponseError, ClerkOfflineError } from '@clerk/shared/error';
import { retry } from '@clerk/shared/retry';
import { act, cleanup, render } from '@testing-library/react';
import { ConvexReactClient } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { makeFunctionReference } from 'convex/server';
import { StrictMode, useEffect, useSyncExternalStore } from 'react';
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
  /** Who Clerk has signed in. `undefined`: it's signing somebody out, and says nothing meanwhile. */
  person: 'kate' as string | null | undefined,
  /** What its provider goes by until clerk-js has answered: nothing once that's `null`. */
  until: null as { word: string | null | undefined } | null,
  /** What asking Clerk runs into, where that isn't whether the server can be reached. */
  clerk: null as 'up' | (() => Error) | null,
  /** How often Clerk itself has said no. */
  noes: 0,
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
  if (!m.person) return null;
  const fetched = async () => {
    const trouble = m.clerk ?? (m.online ? 'up' : unreachable);
    if (trouble !== 'up') {
      const error = trouble();
      if (error instanceof ClerkAPIResponseError) m.noes += 1;
      throw error;
    }
    return m.person ? token(m.person) : null;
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
const tellClerks = () => {
  for (const onChange of clerk) onChange();
};
/** Nothing at first, then its own request, then nobody: tried against clerk-js 6.44. */
async function signOut() {
  m.person = undefined;
  tellClerks();
  await new Promise((resolve) => setTimeout(resolve, 400));
  m.person = null;
  tellClerks();
}
function useAuth() {
  const person = useSyncExternalStore(
    (onChange) => {
      clerk.add(onChange);
      return () => void clerk.delete(onChange);
    },
    () => (m.until ? m.until.word : m.person),
  );
  return {
    isLoaded: person !== undefined,
    isSignedIn: person === undefined ? undefined : person !== null,
    userId: person,
    sessionId: person && `sess_${person}`,
    signOut,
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
const { heldClients, holdClient, providersWereUp } = await import('./convexClient');
const { useSignOut } = await import('./sheetOwner');
const afresh = await import('./startAfresh');
const { retryConnection, useConnection } = await import('./useConnection');

let minted = 0;
function token(sub: string): string {
  minted += 1;
  const iat = Math.floor(Date.now() / 1000);
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part({ sub, iat, exp: iat + 60, n: minted })}.sig`;
}
const claimsOf = (value: string): { sub: string; exp: number } =>
  JSON.parse(atob(value.split('.')[1] as string));

type Message = {
  type: string;
  sessionId?: string;
  baseVersion?: number;
  requestId?: number;
  value?: string;
};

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
  /** Every write it has run: one sent again, its answer lost with the line, isn't run again. */
  private static ran = new Set<string>();
  static forget() {
    Socket.ranAs = [];
    Socket.ran.clear();
  }
  private session = '';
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
    if (message.type === 'Connect') this.session = message.sessionId ?? '';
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
    const which = `${this.session}#${requestId}`;
    if (!Socket.ran.has(which)) Socket.ranAs.push(this.identity?.sub ?? null);
    Socket.ran.add(which);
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
async function pass(ms: number, step = 500) {
  for (let gone = 0; gone < ms; gone += step) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(step, ms - gone)));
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
  pressSignOut = useSignOut();
  // As the gate does.
  const { isLoaded, userId } = useAuth();
  const left = isLoaded && afresh.hasLeft(userId ?? null);
  useEffect(() => {
    if (left) afresh.startAfresh();
  }, [left]);
  return null;
}

let client: ConvexReactClient;
let pressSignOut: () => Promise<void>;
/** The page loading again. Here it only counts: what the last one leaves must be safe without it. */
const reload = vi.spyOn(afresh.page, 'reload').mockImplementation(() => {});
vi.spyOn(afresh.page, 'answers').mockImplementation(async () => m.online);
/** The providers, on a client of their own, as `AppProviders` has them: a *Try again* too. */
function mount() {
  // The server's word as the page loads, and nobody's after a crash: with Clerk's own provider, that's
  // `AppProviders.clerk.test.tsx`.
  const until = { word: providersWereUp() ? undefined : m.person };
  m.until = until;
  setTimeout(() => {
    if (m.until !== until) return;
    m.until = null;
    act(tellClerks);
  }, 30);
  client = connect();
  holdClient(client);
  render(
    <StrictMode>
      <ConvexProviderWithClerk client={client} useAuth={useAuthForConvex as never}>
        <Page />
      </ConvexProviderWithClerk>
    </StrictMode>,
  );
}
/** What a crash does: all of the page goes, and the providers with it. Its client stays. */
const crash = cleanup;
async function open() {
  mount();
  await pass(1000);
}
async function close() {
  cleanup();
  for (const one of heldClients()) await one.close();
}
/** Clerk has somebody else signed in, or nobody. */
async function person(who: string | null | undefined) {
  m.person = who;
  act(tellClerks);
  await pass(100);
}
const send = () =>
  void sending('comment', client.mutation(write, { body: 'Nice.' })).catch(() => {});

/** The same jitter in Convex's waits every time. */
function seeded(seed: number) {
  let n = seed;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    n = (n * 1_103_515_245 + 12_345) % 2_147_483_648;
    return n / 2_147_483_648;
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  seeded(1);
  reload.mockClear();
  window.sessionStorage.clear();
  afresh.resetAfreshForTests();
  Object.assign(m, {
    online: true,
    hangsUp: false,
    person: 'kate',
    clerk: null,
    noes: 0,
    until: null,
  });
  Socket.forget();
  read = { signIn: '', connection: '', seen: [] };
});
afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.mocked(Math.random).mockRestore();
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

  it.each([
    { tries: 'at once, still with no signal', wait: 0 },
    { tries: 'minutes later, still with no signal', wait: 150_000 },
    { tries: 'once the signal is back', wait: -1 },
  ])(
    'goes out as the person who sent it though the page crashed meanwhile, and they press Try again $tries',
    async ({ wait }) => {
      await open();
      signal(false);
      send();
      await pass(30_000);
      crash();
      if (wait < 0) signal(true);
      await pass(wait < 0 ? 20_000 : wait);
      mount();
      await pass(20_000);
      if (wait >= 0) signal(true);
      await pass(90_000);
      expect(Socket.ranAs).toEqual(['kate']);
      expect(read).toMatchObject({ signIn: 'confirmed', connection: 'online' });
      expect(reload).not.toHaveBeenCalled();
    },
  );

  /** The server has the page back and won't take its old sign-in, and there's no new one yet. */
  const untilRefused = async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    m.clerk = unreachable;
    signal(true);
    while (Socket.last.identity !== null || Socket.last.readyState !== 3) await pass(500);
  };

  it.each([0, 1000, 30_000])(
    'goes out, and the page is back, though it crashed just as its sign-in was refused and Try again is pressed %d ms later',
    async (wait) => {
      await untilRefused();
      crash();
      await pass(wait);
      mount();
      await pass(5000);
      m.clerk = 'up';
      await pass(120_000);
      expect(read).toMatchObject({ signIn: 'confirmed', connection: 'online' });
      expect(Socket.ranAs).toEqual(['kate']);
      send();
      await pass(1000);
      expect(Socket.ranAs).toEqual(['kate', 'kate']);
      expect(reload).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    'Try again on the offline notice or screen sends it at once, and loads nothing, after a crash: %s',
    async (crashed) => {
      await open();
      signal(false, false);
      send();
      if (crashed) {
        crash();
        mount();
      }
      await pass(40_000);
      expect(read.connection).toBe('offline');
      // Back, and the browser never knew that it was gone: Convex would wait out its own time.
      signal(true, false);
      const pressed = vi.fn();
      act(() => void retryConnection(navigator.onLine, pressed));
      await pass(200, 50);
      expect(Socket.ranAs).toEqual(['kate']);
      expect(anythingSending()).toBe(false);
      expect(pressed).not.toHaveBeenCalled();
      await pass(5000);
      expect(read.connection).toBe('online');
    },
  );

  it('never goes out as nobody while the page after a crash waits for Clerk and the line comes and goes', async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    m.clerk = unreachable;
    crash();
    mount();
    for (let n = 0; n < 12; n++) {
      signal(n % 2 === 0, n % 3 > 0);
      if (n === 6) act(() => retryConvexSignIn());
      await pass(9000);
      expect(Socket.ranAs).toEqual([]);
    }
    m.clerk = 'up';
    signal(true);
    await pass(120_000);
    expect(Socket.ranAs).toEqual(['kate']);
    expect(read).toMatchObject({ signIn: 'confirmed', connection: 'online' });
  });

  it('nor when the page after the crash starts its sign-in over before the one from before it asks again', async () => {
    await open();
    signal(false);
    send();
    m.clerk = unreachable;
    crash();
    mount();
    act(() => retryConvexSignIn());
    await pass(250_000);
    signal(true);
    await pass(5000);
    expect(Socket.ranAs).toEqual([]);
    m.clerk = 'up';
    await pass(120_000);
    expect(Socket.ranAs).toEqual(['kate']);
    expect(read.signIn).toBe('confirmed');
  });

  it.each([
    ['was there as the page loaded', 'kate'],
    ['signed in on it', null],
  ])(
    'stays hers whatever order it all happens in, and is sent in the end if she stays: she %s',
    {
      timeout: 60_000,
    },
    async (_, atFirst) => {
      for (let seed = 1; seed <= 40; seed++) {
        seeded(seed);
        afresh.resetAfreshForTests();
        window.sessionStorage.clear();
        reload.mockClear();
        Object.assign(m, { online: true, hangsUp: seed % 2 === 0, person: atFirst, clerk: null });
        Socket.forget();
        // Its own, so that Convex's waits don't move it.
        let n = seed * 7919;
        const any = (upTo: number) => {
          n = (n * 48_271) % 2_147_483_647;
          return n % upTo;
        };
        await open();
        await person('kate');
        await pass(1000);
        signal(false);
        send();
        let up = true;
        const leaves = seed % 3 === 0;
        for (let step = 0; step < 14; step++) {
          const what = any(5);
          if (what === 0) signal(!m.online, any(2) === 0);
          if (what === 1) m.clerk = m.clerk === null ? unreachable : null;
          if (what === 2 && up) {
            crash();
            up = false;
          } else if (what > 1 && !up) {
            mount();
            up = true;
          }
          await pass([300, 5000, 30_000, 70_000][any(4)] as number, 2000);
        }
        if (!up) mount();
        if (leaves) await person('bo');
        m.clerk = null;
        signal(true);
        await pass(200_000, 2000);
        const as = Socket.ranAs;
        if (leaves) expect([seed, as.filter((who) => who !== 'kate')]).toEqual([seed, []]);
        else expect([seed, as, read.signIn]).toEqual([seed, ['kate'], 'confirmed']);
        expect([seed, reload.mock.calls.length]).toEqual([seed, leaves ? 1 : 0]);
        await close();
      }
    },
  );

  it('doesn’t go out on the next person’s token in the moment before the page knows of them', async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    m.person = 'bo';
    signal(true);
    await pass(30_000);
    expect(Socket.ranAs).not.toContain('bo');
  });
});

const THIRTY = Array.from({ length: 30 }, (_, i) => i + 1);

describe('somebody leaves with something unsent, and somebody else signs in', () => {
  const leaves = {
    'signs out': () => act(() => void pressSignOut()),
    'is signed out from elsewhere': () => person(null),
    'is simply not the one there any more': () => person('bo'),
  };

  it.each(
    Object.keys(leaves).flatMap((how) =>
      [
        { back: 20_000, next: 5_000 },
        { back: 5_000, next: 5_000 },
        { back: 0, next: 1_000 },
        // Before the signal is back.
        { back: -1, next: 5_000 },
      ].map((when) => ({ how: how as keyof typeof leaves, ...when })),
    ),
  )(
    'never goes out as them, nor as nobody, 30 times of 30: she $how $back ms after the signal is back, and he’s there $next ms later',
    { timeout: 60_000 },
    async ({ how, back, next }) => {
      for (const seed of THIRTY) {
        seeded(seed);
        afresh.resetAfreshForTests();
        window.sessionStorage.clear();
        reload.mockClear();
        Object.assign(m, { online: true, hangsUp: true, person: 'kate', clerk: null });
        Socket.forget();
        await open();
        signal(false);
        send();
        await pass(300_000, 10_000);
        // Signing anybody out, or in, takes Clerk.
        if (back < 0) {
          m.clerk = 'up';
          // With no network, by the browser's own word, Sign out doesn't begin: here it thinks it's back.
          // The others can come with the browser knowing that there's none.
          const thinks = how === 'signs out';
          Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => thinks });
        } else {
          signal(true);
          await pass(back);
        }
        await leaves[how]();
        await pass(next);
        await person('bo');
        if (back < 0) {
          expect(reload).toHaveBeenCalledTimes(0);
          signal(true);
        }
        // The page never loads again here: the worst of it.
        await pass(120_000, 2_000);
        expect(Socket.ranAs.filter((who) => who !== 'kate')).toEqual([]);
        expect(reload).toHaveBeenCalledOnce();
        await close();
      }
    },
  );

  it('a Sign out pressed with no signal doesn’t begin, and what she sent still goes out as her', async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    await act(() => pressSignOut());
    expect(m.person).toBe('kate');
    expect(anythingSending()).toBe(true);
    signal(true);
    await pass(60_000);
    expect(Socket.ranAs).toEqual(['kate']);
    expect(read).toMatchObject({ signIn: 'confirmed', connection: 'online' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('and the page that loads next is wholly his', async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    signal(true);
    await act(() => void pressSignOut());
    await pass(1000);
    expect(reload).toHaveBeenCalledOnce();
    cleanup();
    afresh.resetAfreshForTests();
    m.person = null;
    await open();
    await person('bo');
    await pass(1000);
    expect(read.signIn).toBe('confirmed');
    send();
    await pass(1000);
    expect(Socket.ranAs).toEqual(['bo']);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('a moment of Clerk saying nothing isn’t a leaving: nothing is loaded, asked again or sent as nobody', async () => {
    await open();
    signal(false);
    send();
    await pass(120_000);
    await person(undefined);
    signal(true);
    await pass(45_000);
    expect(Socket.ranAs).toEqual([]);
    const sockets = Socket.opened.length;
    await person('kate');
    await pass(60_000);
    expect(Socket.ranAs).toEqual(['kate']);
    expect(read).toMatchObject({ signIn: 'confirmed', connection: 'online' });
    expect(Socket.opened.length - sockets).toBeLessThan(5);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a long evening, its signal coming and going, loads nothing', async () => {
    await open();
    for (let n = 0; n < 20; n++) {
      signal(n % 2 === 1, n % 3 > 0);
      await person(n % 4 === 0 ? undefined : 'kate');
      await pass(70_000);
      await person('kate');
    }
    signal(true);
    await pass(120_000);
    expect(read.signIn).toBe('confirmed');
    expect(reload).not.toHaveBeenCalled();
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
  ])('the page starts afresh when %s, and nothing goes out as nobody', async (_, no) => {
    await open();
    expect(read.signIn).toBe('confirmed');
    m.clerk = no;
    signal(false, false);
    send();
    await pass(70_000);
    signal(true, false);
    await pass(70_000);
    expect(reload).toHaveBeenCalledOnce();
    expect(Socket.ranAs).toEqual([]);
  });

  it('one no of Clerk’s, and a yes after it, loads nothing', async () => {
    await open();
    m.clerk = answers(403, 'user_banned');
    signal(false, false);
    send();
    await pass(52_000);
    // Asked again ten seconds after the first no.
    while (m.noes === 0) await pass(500);
    m.clerk = 'up';
    signal(true, false);
    await pass(70_000);
    expect(m.noes).toBe(1);
    expect(reload).not.toHaveBeenCalled();
    expect(Socket.ranAs).toEqual(['kate']);
  });

  it('somebody the server turns away with word of it is told too, though its client hangs up unsaid', async () => {
    await open();
    m.clerk = unreachable;
    await pass(120_000);
    send();
    await pass(30_000);
    expect(read.connection).toBe('offline');
    m.clerk = 'up';
    await pass(80_000);
    expect(Socket.ranAs).toEqual(['kate']);
    expect(read).toMatchObject({ connection: 'online', signIn: 'confirmed' });
  });
});
