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
  /** What each request carried, as sent (decoded by {@link sentText}). */
  bodies: unknown[];
}

let watched: Watched;
let observer: MutationObserver;

function watch() {
  watched = { requests: [], scripts: [], bodies: [] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      watched.requests.push(String(input instanceof Request ? input.url : input));
      watched.bodies.push(init?.body);
      return new Response('{"status":1}', { status: 200 });
    }),
  );
  class WatchedXhr {
    open(_method: string, url: string) {
      watched.requests.push(`xhr ${url}`);
    }
    setRequestHeader() {}
    send(body?: unknown) {
      watched.bodies.push(body);
    }
    abort() {}
  }
  vi.stubGlobal('XMLHttpRequest', WatchedXhr);
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string, body?: unknown) => {
      watched.requests.push(`beacon ${url}`);
      watched.bodies.push(body);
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
    const { posthog } = client;
    await client.startAnalytics('person_one');
    posthog.capture('report_posted', { report_count: 1 });
    await settle();
    const deviceOne = posthog.get_property('$device_id');
    expect(deviceOne).toBeTruthy();
    await client.startAnalytics('person_two');
    posthog.capture('report_posted', { report_count: 2 });
    await settle();
    expect(posthog.get_distinct_id()).toBe('person_two');
    expect(posthog.has_opted_in_capturing()).toBe(true);

    // What PostHog was told, event by event. A merge is an alias, a "merge dangerously", or an
    // identify that names the earlier person as the anonymous one it absorbs: none of them.
    const events = await sentEvents();
    const names = events.map((e) => e.event);
    expect(names).toContain('$identify');
    expect(names).not.toContain('$create_alias');
    expect(names).not.toContain('$merge_dangerously');
    const asB = events.filter((e) => e.properties?.distinct_id === 'person_two');
    expect(asB.length).toBeGreaterThan(0);
    for (const event of asB) {
      // Nothing sent as person_two carries person_one, in any property, nor person_one's device id:
      // the reset gives the browser a new one, so the two people aren't tied to one device either.
      expect(JSON.stringify(event)).not.toContain('person_one');
      expect(event.properties?.$device_id).not.toBe(deviceOne);
    }
    const identifyB = events.find(
      (e) => e.event === '$identify' && e.properties?.distinct_id === 'person_two',
    );
    expect(identifyB).toBeDefined();
    expect(identifyB?.properties?.$anon_distinct_id).not.toBe('person_one');
  });

  it('a load that fails is not kept: the next start loads afresh, and nothing rejects unhandled', async () => {
    vi.resetModules();
    vi.doMock('posthog-js', () => {
      throw new Error('blocked');
    });
    const client = await import('./analyticsClient');
    await expect(client.startAnalytics('user_offline')).resolves.toBeUndefined();
    expect(client.analyticsSdkRequested()).toBe(false);
    expect(client.analyticsStartedFor()).toBeNull();
    client.stopAnalytics();
    vi.doUnmock('posthog-js');
    await client.startAnalytics('user_offline');
    const { default: posthog } = await import('posthog-js');
    current = { posthog };
    expect(client.analyticsSdkRequested()).toBe(true);
    expect(posthog.get_distinct_id()).toBe('user_offline');
  });

  it('a withdrawn no holds: nothing starts again on this page until a yes is asked for', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_held');
    client.withdrawAnalytics();
    await settle();
    expect(stored()).toEqual(EMPTY);
    // The stored answer still reads yes (the save failed): starting is refused.
    await client.startAnalytics('user_held');
    expect(client.posthog.has_opted_in_capturing()).toBe(false);
    expect(client.analyticsStartedFor()).toBeNull();
    client.allowAnalytics();
    await client.startAnalytics('user_held');
    expect(client.posthog.has_opted_in_capturing()).toBe(true);
  });

  it('a no holds only the account that gave it: another account signed in on the page starts', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_said_no');
    client.withdrawAnalytics();
    // Signed out, then someone else signs in on the same page with a yes of their own.
    client.stopAnalytics();
    await settle();
    await client.startAnalytics('user_said_yes');
    expect(client.analyticsStartedFor()).toBe('user_said_yes');
    expect(client.posthog.has_opted_in_capturing()).toBe(true);
    expect(client.posthog.get_distinct_id()).toBe('user_said_yes');
    // The first account back, its no still unsaved: still held.
    client.stopAnalytics();
    await settle();
    await client.startAnalytics('user_said_no');
    expect(client.analyticsStartedFor()).toBeNull();
    expect(client.posthog.has_opted_in_capturing()).toBe(false);
  });

  it('each account keeps its own unsaved no: a second account’s no or yes never frees the first', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_a');
    client.withdrawAnalytics();
    client.noteAnalyticsAccount(null);
    await settle();
    client.noteAnalyticsAccount('user_b');
    await client.startAnalytics('user_b');
    client.withdrawAnalytics();
    client.noteAnalyticsAccount(null);
    await settle();
    // A back on the page, its stored yes unchanged: still held.
    client.noteAnalyticsAccount('user_a');
    await client.startAnalytics('user_a');
    expect(client.analyticsStartedFor()).toBeNull();
    // B asks for a yes: B starts, and A stays held.
    client.noteAnalyticsAccount('user_b');
    client.allowAnalytics();
    await client.startAnalytics('user_b');
    expect(client.analyticsStartedFor()).toBe('user_b');
    client.stopAnalytics();
    await settle();
    client.noteAnalyticsAccount('user_a');
    await client.startAnalytics('user_a');
    expect(client.analyticsStartedFor()).toBeNull();
    expect(client.posthog.has_opted_in_capturing()).toBe(false);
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

  it('a browser that blocks storage and cookies outright: nothing throws', async () => {
    const client = await freshModules();
    const blocked = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    const local = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const session = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    Object.defineProperty(window, 'localStorage', { configurable: true, get: blocked });
    Object.defineProperty(window, 'sessionStorage', { configurable: true, get: blocked });
    Object.defineProperty(document, 'cookie', { configurable: true, get: blocked, set: blocked });
    try {
      expect(() => client.sweepAnalyticsStorage()).not.toThrow();
      expect(() => client.stopAnalytics()).not.toThrow();
    } finally {
      if (local) Object.defineProperty(window, 'localStorage', local);
      if (session) Object.defineProperty(window, 'sessionStorage', session);
      // The own property shadowed the prototype's cookie; removing it gives the real one back.
      delete (document as unknown as Record<string, unknown>).cookie;
      expect(cookie).toBeDefined();
      expect(Object.getOwnPropertyDescriptor(document, 'cookie')).toBeUndefined();
    }
  });
});

/** Everything sent, as text: gzip undone, a `data=` form decoded, whatever shape the SDK chose. */
async function sentText(): Promise<string> {
  const { gunzipSync } = await import('node:zlib');
  const parts: string[] = [];
  for (const body of watched.bodies) {
    let bytes: Buffer | null = null;
    if (typeof body === 'string') bytes = Buffer.from(body, 'utf8');
    else if (body instanceof Blob) bytes = Buffer.from(await body.arrayBuffer());
    else if (body instanceof ArrayBuffer) bytes = Buffer.from(body);
    else if (ArrayBuffer.isView(body))
      bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    if (bytes === null) continue;
    let text =
      bytes[0] === 0x1f && bytes[1] === 0x8b
        ? gunzipSync(bytes).toString('utf8')
        : bytes.toString('utf8');
    if (text.startsWith('data=')) {
      text = Buffer.from(decodeURIComponent(text.slice(5).split('&')[0] ?? ''), 'base64').toString(
        'utf8',
      );
    }
    parts.push(text);
  }
  return parts.join('\n');
}

/** Every event sent, decoded: a batch's events, or a single one. */
async function sentEvents(): Promise<
  { event: string; properties?: Record<string, unknown> & { distinct_id?: string } }[]
> {
  const text = await sentText();
  const out: { event: string; properties?: Record<string, unknown> }[] = [];
  for (const part of text.split('\n')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(part);
    } catch {
      continue;
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && 'batch' in parsed
        ? (parsed as { batch: unknown[] }).batch
        : [parsed];
    for (const e of list) {
      if (e && typeof e === 'object' && 'event' in e) out.push(e as (typeof out)[number]);
    }
  }
  return out;
}

/**
 * **What a tap sends: the element's shape, never its words (B07-4).** A page built of the places a
 * person's writing turns up on a clickable thing — a card's text and title, a label naming a post,
 * a picture's caption, a person's handle in a link, a link someone pasted, a bay's name in a data
 * attribute or an id — tapped with the real SDK and the real options; then every byte sent is
 * decoded and searched. "Secret" marks each written word, so one search covers them all.
 */
describe('what a tap sends', () => {
  it('sends which element was tapped, and none of the words on or about it', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_taps');
    document.body.innerHTML = `
      <main>
        <article id="post-Secret-Title" title="Secret title" aria-label="Open Secret title" data-name="Secret Bay">
          <button type="button" data-slot="button" aria-label="Reply to Secret comment" title="Secret comment" data-to="Secret Bay"><span>Secret comment words</span></button>
          <a href="/u/secret_handle" data-slot="link">Secret Person</a>
          <a href="/lakes/abc123?q=secret+search">Secret lake name</a>
          <a href="https://secret-link.example/secret-path">Secret pasted link</a>
          <button type="button"><img alt="Secret caption" src="/x.png" /></button>
          <div role="button" tabindex="0" data-slot="card" data-value="Secret bounty">Secret bounty words</div>
          <input type="search" value="Secret search term" placeholder="Secret placeholder" />
          <label><input type="checkbox" value="Secret value" /> Secret note</label>
        </article>
      </main>`;
    const taps = [
      'button[data-slot="button"] span',
      'a[href^="/u/"]',
      'a[href^="/lakes/"]',
      'a[href^="https:"]',
      'button img',
      'div[role="button"]',
      'input[type="search"]',
      'input[type="checkbox"]',
    ];
    for (const selector of taps) {
      const el = document.querySelector(selector);
      expect(el).not.toBeNull();
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    document
      .querySelector('input[type="search"]')
      ?.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();

    const sent = await sentText();
    // The instruments see the taps: autocaptured, with their shape.
    expect(sent).toContain('"$autocapture"');
    expect(sent).toContain('tag_name');
    expect(sent).toContain('/u/:username');
    // And nothing anyone wrote, in any property, in any request.
    expect(sent.toLowerCase()).not.toContain('secret');
  });

  it('a tap inside a ph-no-capture block (the analytics switch) is not recorded at all', async () => {
    const client = await freshModules();
    await client.startAnalytics('user_switch');
    document.body.innerHTML = `
      <main>
        <div class="ph-no-capture"><button type="button" role="switch" data-attr="settings-analytics">Share usage analytics</button></div>
        <button type="button" data-attr="elsewhere">Elsewhere</button>
      </main>`;
    document
      .querySelector('[data-attr="settings-analytics"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    document
      .querySelector('[data-attr="elsewhere"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    const taps = (await sentEvents()).filter((e) => e.event === '$autocapture');
    // The instruments see the other tap; the switch's is never sent.
    expect(taps.length).toBe(1);
    const elements = (taps[0]?.properties?.$elements ?? []) as {
      tag_name: string;
      nth_child: number;
    }[];
    const tapped = elements[0];
    // The second of main's children: the other button, not the switch's block.
    expect(tapped).toMatchObject({ tag_name: 'button', nth_child: 2 });
  });
});
