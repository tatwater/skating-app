/**
 * **Nothing before a yes, proven at the network and storage level** (B07-4) — with the real
 * `posthog-js`, not a mock of our own wrapper. Every way the SDK could reach out or write is
 * watched: `fetch`, `XMLHttpRequest`, `sendBeacon`, any `<script>` added to the page, cookies,
 * and local and session storage. The positive tests (a yes does send, and does store) are what
 * show the watching works: an instrument that never sees anything proves nothing.
 *
 * `fetch` answers locally; nothing here reaches PostHog.
 */
import { setTimeout as realPause } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'phc_test_token';

vi.mock('./env', () => ({
  env: {
    posthogKey: 'phc_test_token',
    posthogHost: 'https://us.i.posthog.com',
    deployEnvironment: 'development',
  },
  isConfigured: { posthog: true },
}));

/** Everything the page tried to send or load, since the last {@link watch}. */
interface Watched {
  requests: string[];
  scripts: string[];
}

let watched: Watched;
let observer: MutationObserver;

function watch() {
  watched = { requests: [], scripts: [] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      watched.requests.push(String(input instanceof Request ? input.url : input));
      return new Response('{"status":1}', { status: 200 });
    }),
  );
  class WatchedXhr {
    open(_method: string, url: string) {
      watched.requests.push(`xhr ${url}`);
    }
    setRequestHeader() {}
    send() {}
    abort() {}
  }
  vi.stubGlobal('XMLHttpRequest', WatchedXhr);
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string) => {
      watched.requests.push(`beacon ${url}`);
      return true;
    },
  });
  observer = new MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node instanceof HTMLScriptElement) watched.scripts.push(node.src || '(inline)');
      }
    }
  });
  observer.observe(document, { childList: true, subtree: true });
}

/** Every cookie name and storage key on the page. */
function stored() {
  const keys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i));
  return {
    cookies: document.cookie
      .split(';')
      .map((c) => c.split('=')[0]?.trim())
      .filter(Boolean),
    local: keys(localStorage),
    session: keys(sessionStorage),
  };
}

const EMPTY = { cookies: [], local: [], session: [] };

/**
 * Give the SDK every chance to send: its batch timer, its retries, any deferred work. The timers
 * are fake, but the SDK gzips a batch on real time (`CompressionStream`) between its flush timer
 * and the request, so each step also waits a little real time — without it, a batch flushed in one
 * step reaches the network in a later one, and an event sent before a no reads as sent after it.
 */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(2_000);
    await realPause(25);
  }
}

/**
 * A fresh module graph — our client and the real SDK both — so no test inherits another's SDK.
 * `sdk()` is the SDK instance this graph's client uses.
 */
let current: { posthog: import('posthog-js').PostHog } | null = null;
async function freshModules() {
  vi.resetModules();
  const client = await import('./analyticsClient');
  const { default: posthog } = await import('posthog-js');
  current = { posthog };
  return { ...client, posthog };
}

function clearPage() {
  localStorage.clear();
  sessionStorage.clear();
  // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API
  for (const name of stored().cookies) document.cookie = `${name}=; Max-Age=0; path=/`;
  for (const s of document.querySelectorAll('script')) s.remove();
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'],
  });
  // A desktop browser's agent: the SDK drops traffic from agents it reads as bots, and jsdom's
  // own would make the positive tests pass vacuously.
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  current = null;
  clearPage();
  watch();
});

afterEach(async () => {
  observer.disconnect();
  // Silence this test's SDK and let whatever it had queued go now, into this test's instruments,
  // never the next one's.
  current?.posthog.opt_out_capturing();
  await vi.advanceTimersByTimeAsync(60_000);
  await realPause(50);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  clearPage();
});

describe('before a yes', () => {
  it('signed out, a no, or a pending deletion: the SDK is never even downloaded', async () => {
    const client = await freshModules();
    // What the bridge does for each of those: stop.
    client.stopAnalytics();
    client.stopAnalytics();
    await settle();

    expect(client.analyticsSdkRequested()).toBe(false);
    expect(watched.requests).toEqual([]);
    expect(watched.scripts).toEqual([]);
    expect(stored()).toEqual(EMPTY);
  });

  it('even loaded, the SDK with our options sends, loads and stores nothing until opted in', async () => {
    const { posthog } = await freshModules();
    const { posthogOptions } = await import('./posthogOptions');
    posthog.init(KEY, posthogOptions);
    posthog.capture('report_posted', { report_count: 1 });
    posthog.identify('user_should_not_send');
    posthog.register({ route_id: '/' });
    await settle();

    expect(posthog.has_opted_out_capturing()).toBe(true);
    expect(watched.requests).toEqual([]);
    expect(watched.scripts).toEqual([]);
    expect(stored()).toEqual(EMPTY);
  });
});

describe('a yes', () => {
  it('loads the SDK, identifies the Clerk id, and sends to PostHog — no flags, no config, no scripts', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_yes');
    const { posthog } = client;
    posthog.capture('report_posted', { report_count: 1 });
    await settle();

    expect(client.analyticsSdkRequested()).toBe(true);
    expect(posthog.get_distinct_id()).toBe('user_yes');
    // The instruments do see traffic when there is some.
    expect(watched.requests.length).toBeGreaterThan(0);
    for (const url of watched.requests) {
      expect(url).toMatch(/^(xhr |beacon )?https:\/\/us\.i\.posthog\.com\//);
      // Neither feature flags nor the dashboard's remote config is ever asked for.
      expect(url).not.toMatch(/\/flags|\/decide|\/config/);
    }
    expect(watched.scripts).toEqual([]);
    // And the SDK now keeps its state in this browser — what a no has to clear.
    const after = stored();
    expect(
      [...after.cookies, ...after.local, ...after.session].some((k) => k?.startsWith('ph_')),
    ).toBe(true);
  });

  it('a second account in the same browser is never merged into the first', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_a');
    await client.startAnalytics('user_b');
    const { posthog } = client;
    expect(posthog.get_distinct_id()).toBe('user_b');
    expect(posthog.has_opted_in_capturing()).toBe(true);
  });

  it('a no that lands while the SDK loads wins: nothing is opted in or sent', async () => {
    const client = await freshModules();
    const starting = client.startAnalytics('user_late');
    client.stopAnalytics();
    await starting;
    await settle();

    expect(watched.requests).toEqual([]);
    expect(stored()).toEqual(EMPTY);
  });
});

describe('a no after a yes', () => {
  it('stops at once, clears what the SDK kept, and sends nothing after', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_withdraws');
    client.posthog.capture('report_posted', { report_count: 1 });
    await settle();
    expect(watched.requests.length).toBeGreaterThan(0);

    client.stopAnalytics();
    await settle();
    expect(stored()).toEqual(EMPTY);

    watched.requests = [];
    client.posthog.capture('report_posted', { report_count: 1 });
    await settle();
    expect(watched.requests).toEqual([]);
    expect(stored()).toEqual(EMPTY);
  });

  it('a yes again starts afresh, under the same account', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_back');
    client.stopAnalytics();
    await settle();
    await client.startAnalytics('user_back');
    expect(client.posthog.has_opted_in_capturing()).toBe(true);
    expect(client.posthog.get_distinct_id()).toBe('user_back');
  });
});

describe('sweepAnalyticsStorage', () => {
  it('clears what an older build kept for everyone, and nothing that is not PostHog’s', async () => {
    localStorage.setItem(`ph_${KEY}_posthog`, '{"distinct_id":"anon"}');
    localStorage.setItem(`__ph_opt_in_out_${KEY}`, '1');
    sessionStorage.setItem(`ph_${KEY}_window_id`, 'w');
    localStorage.setItem('gli-theme', 'dark');
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API
    document.cookie = `ph_${KEY}_posthog=x; path=/`;
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API
    document.cookie = 'gli-theme=dark; path=/';

    const client = await freshModules();
    client.stopAnalytics();

    expect(stored()).toEqual({ cookies: ['gli-theme'], local: ['gli-theme'], session: [] });
    expect(client.analyticsSdkRequested()).toBe(false);
  });
});
