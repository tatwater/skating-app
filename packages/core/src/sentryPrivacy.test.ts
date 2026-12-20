import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isSensitiveFieldName,
  REDACTION_PLACEHOLDER,
  redactDomPath,
  redactSensitiveData,
  redactUrlQuery,
  type SentryBreadcrumbLike,
  type SentrySpanLike,
  sentryPrivacyHooks,
} from './sentryPrivacy';

describe('isSensitiveFieldName', () => {
  it.each([
    // Coordinates, in the spellings the schema and GeoJSON actually use.
    'lat',
    'lng',
    'longitude',
    'coordinates',
    'coords',
    // The private home location and everything derived from it.
    'homeCoord',
    'home_coord',
    'cachedIsochrones',
    'cachedIsochronesAt',
    'homeTownLabel',
    // Identity.
    'bio',
    'dateOfBirth',
    'dob',
    'isMinor',
    'username',
    'displayName',
    'email',
    'phoneNumber',
    // The consent record's evidence (D297): the IP and the client-reported user agent.
    'ip',
    'ip_address',
    'userAgent',
    'user_agent',
    'User-Agent',
    'fullName',
    'givenName',
    'familyName',
    // Credentials. `accessToken`/`refreshToken` are the activityConnections rows the
    // schema calls the worst in the app to leak.
    'accessToken',
    'refreshToken',
    'authorization',
    'apiKey',
    '__clerk_db_jwt',
    'sessionId',
    // Moderator notes and the private tally beside them.
    'statusReason',
    'contradictionCount',
  ])('treats %s as sensitive', (fieldName) => {
    expect(isSensitiveFieldName(fieldName)).toBe(true);
  });

  it.each([
    // The near misses the exact-match entries exist to protect. Each of these is a
    // diagnostic field a fragment match would have blanked out.
    'latency',
    'translateX',
    'relatedReports',
    'latestReport',
    'longPress',
    'belongsTo',
    // Deliberately not redacted, with the reasoning recorded in sentryPrivacy.ts.
    'path',
    'geometry',
    'state',
    // Ordinary diagnostics.
    'waterBodyId',
    'reportId',
    'provider',
    'statusCode',
    'method',
    'url',
    'appVersion',
    'deviceModel',
    // `ip` is matched whole, never as a fragment.
    'zip',
    'description',
    'tooltip',
    'ipStatus',
  ])('leaves %s alone', (fieldName) => {
    expect(isSensitiveFieldName(fieldName)).toBe(false);
  });
});

describe('redactSensitiveData', () => {
  it('withholds a value but keeps the field, so a report still shows the shape', () => {
    const redacted = redactSensitiveData({ homeCoord: { lat: 44.4, lng: -73.2 }, reportId: 'r1' });

    expect(redacted).toEqual({ homeCoord: REDACTION_PLACEHOLDER, reportId: 'r1' });
  });

  it("redacts a GPS track's points through the GeoJSON coordinates key, not through `path`", () => {
    // `path` is left alone on purpose so routing diagnostics survive. This is the assertion
    // that the track is nonetheless covered, one level down.
    const redacted = redactSensitiveData({
      path: { type: 'LineString', coordinates: [[-73.2, 44.4]] },
    });

    expect(redacted).toEqual({ path: { type: 'LineString', coordinates: REDACTION_PLACEHOLDER } });
  });

  it("keeps the consent functions' arguments and the record's evidence out at any depth", () => {
    // `acceptTerms`' arguments as a breadcrumb or an error's context would carry them: the
    // account object nests the date of birth (B03 §9.10).
    expect(
      redactSensitiveData({
        args: {
          termsVersion: '2026-11-24',
          surface: 'web',
          userAgent: 'Mozilla/5.0',
          clientSessionId: 'sess_abc',
          account: { displayName: 'Ada Lovelace', username: 'ada', dateOfBirth: 645408000000 },
        },
      }),
    ).toEqual({
      args: {
        termsVersion: '2026-11-24',
        surface: 'web',
        userAgent: REDACTION_PLACEHOLDER,
        clientSessionId: REDACTION_PLACEHOLDER,
        account: {
          displayName: REDACTION_PLACEHOLDER,
          username: REDACTION_PLACEHOLDER,
          dateOfBirth: REDACTION_PLACEHOLDER,
        },
      },
    });
    // A record, as a CLI lookup or a failed write would carry it.
    expect(
      redactSensitiveData({
        record: {
          kind: 'terms',
          identity: { fullName: 'Ada', email: 'ada@example.test', dateOfBirth: 1 },
          userAgent: { value: 'Mozilla/5.0', source: 'client_reported' },
          ip: { address: '203.0.113.7', match: 'client_session' },
          ipStatus: 'captured',
        },
      }),
    ).toEqual({
      record: {
        kind: 'terms',
        identity: {
          fullName: REDACTION_PLACEHOLDER,
          email: REDACTION_PLACEHOLDER,
          dateOfBirth: REDACTION_PLACEHOLDER,
        },
        userAgent: REDACTION_PLACEHOLDER,
        ip: REDACTION_PLACEHOLDER,
        ipStatus: 'captured',
      },
    });
  });

  it('reaches into arrays and nested objects', () => {
    const redacted = redactSensitiveData({
      activities: [{ provider: 'strava', accessToken: 'abc' }],
    });

    expect(redacted).toEqual({
      activities: [{ provider: 'strava', accessToken: REDACTION_PLACEHOLDER }],
    });
  });

  it('survives a cycle instead of recursing forever', () => {
    const cyclic: Record<string, unknown> = { reportId: 'r1' };
    cyclic.self = cyclic;

    expect(redactSensitiveData(cyclic)).toEqual({
      reportId: 'r1',
      self: '[redacted: circular reference]',
    });
  });

  it('does not treat the same object reached twice by different paths as a cycle', () => {
    const lake = { waterBodyId: 'w1' };

    expect(redactSensitiveData({ nearest: lake, selected: lake })).toEqual({
      nearest: { waterBodyId: 'w1' },
      selected: { waterBodyId: 'w1' },
    });
  });

  it('leaves values that are neither arrays nor plain objects intact', () => {
    const date = new Date(0);

    expect(redactSensitiveData({ detectedAt: date })).toEqual({ detectedAt: date });
  });

  it('stops at the depth limit rather than walking a pathological structure forever', () => {
    // Deeper than MAXIMUM_DEPTH, built without a cycle so it is the depth guard being
    // exercised and not the ancestor check.
    let nested: Record<string, unknown> = { reportId: 'r1' };
    for (let i = 0; i < 15; i += 1) {
      nested = { nested };
    }

    expect(JSON.stringify(redactSensitiveData(nested))).toContain(
      '[redacted: maximum depth exceeded]',
    );
  });
});

describe('redactUrlQuery', () => {
  it('keeps the path and drops the query, which is where identifiers and tokens live', () => {
    expect(redactUrlQuery('https://skating.app/water/abc?token=secret')).toBe(
      'https://skating.app/water/abc',
    );
  });

  it('drops the fragment, which is where implicit OAuth flows put tokens', () => {
    expect(redactUrlQuery('/feed#access_token=secret')).toBe('/feed');
  });

  it('leaves prose alone rather than truncating a diagnostic message at its question mark', () => {
    expect(redactUrlQuery('Could not resolve the lake. Was it deleted?')).toBe(
      'Could not resolve the lake. Was it deleted?',
    );
  });

  it('cuts at whichever of the query and the fragment comes first', () => {
    // A URL carrying both. The fragment leads here, so cutting at the `?` would leave the
    // fragment's contents attached — which is the half that carries implicit-flow tokens.
    expect(redactUrlQuery('/feed#access_token=secret?report=r1')).toBe('/feed');
    expect(redactUrlQuery('/feed?report=r1#access_token=secret')).toBe('/feed');
  });

  it('leaves a URL with neither a query nor a fragment exactly as it is', () => {
    expect(redactUrlQuery('https://skating.app/water/abc')).toBe('https://skating.app/water/abc');
  });
});

describe('sentryPrivacyHooks', () => {
  it('redacts every event field whose contents the application chooses', () => {
    const event = sentryPrivacyHooks.beforeSend({
      extra: { homeCoord: { lat: 44.4 } },
      contexts: { profile: { dateOfBirth: 1 } },
      request: { url: 'https://skating.app/feed?report=r1' },
      tags: { username: 'teagan' },
      user: { email: 'someone@example.com', id: 'clerk_abc' },
    });

    expect(event).toEqual({
      extra: { homeCoord: REDACTION_PLACEHOLDER },
      contexts: { profile: { dateOfBirth: REDACTION_PLACEHOLDER } },
      request: { url: 'https://skating.app/feed' },
      tags: { username: REDACTION_PLACEHOLDER },
      user: { email: REDACTION_PLACEHOLDER, id: 'clerk_abc' },
    });
  });

  it('leaves an event with none of those fields untouched', () => {
    expect(sentryPrivacyHooks.beforeSend({})).toEqual({});
  });

  it('strips the query from a fetch breadcrumb, which no field name could have caught', () => {
    const breadcrumb = sentryPrivacyHooks.beforeBreadcrumb({
      data: {
        method: 'GET',
        status_code: 500,
        url: 'https://skating.app/api?__clerk_db_jwt=dvb_x',
      },
    });

    expect(breadcrumb.data).toEqual({
      method: 'GET',
      status_code: 500,
      url: 'https://skating.app/api',
    });
  });

  it('strips the query from both ends of a navigation breadcrumb', () => {
    const breadcrumb = sentryPrivacyHooks.beforeBreadcrumb({
      data: { from: '/feed?report=r1', to: '/water/w1?sub=s1' },
    });

    expect(breadcrumb.data).toEqual({ from: '/feed', to: '/water/w1' });
  });

  it('passes a breadcrumb with no data through unchanged', () => {
    // Annotated rather than inferred: `SentryBreadcrumbLike` has one optional property, so
    // a bare `{ category }` literal shares nothing with it and TypeScript rejects it as a
    // weak type. A real SDK breadcrumb always declares `data`, so this is an artifact of
    // the test literal, not of the hook's signature.
    const breadcrumb: SentryBreadcrumbLike & { category: string } = { category: 'ui.click' };

    expect(sentryPrivacyHooks.beforeBreadcrumb(breadcrumb)).toBe(breadcrumb);
  });

  it('cuts a UI breadcrumb’s element path at its first free-text attribute, keeping what’s before', () => {
    const breadcrumb = sentryPrivacyHooks.beforeBreadcrumb({
      category: 'ui.click',
      message:
        'div.row > button.kit[aria-label="Remove Kate\\"s Pixel"][type="button"] > img[alt="Kate Donovan"][title="Kate"]',
    });
    expect(breadcrumb.message).toBe('div.row > button.kit[aria-label="[redacted]"]');
    expect(breadcrumb.message).not.toContain('Kate');
  });

  it('leaves a non-UI breadcrumb’s message as it is', () => {
    const breadcrumb = { category: 'console', message: 'button[aria-label="x"]' };
    expect(sentryPrivacyHooks.beforeBreadcrumb(breadcrumb)).toBe(breadcrumb);
    expect(redactDomPath('input[name="email"]#field')).toBe('input[name="email"]#field');
  });

  it('strips URLs from span attributes and descriptions, which beforeSend never sees', () => {
    const transaction = sentryPrivacyHooks.beforeSendTransaction({
      spans: [
        {
          description: 'GET https://skating.app/api/water?__clerk_db_jwt=dvb_x',
          data: { 'http.url': 'https://skating.app/api/water?report=r1', 'http.method': 'GET' },
        },
      ],
    });

    expect(transaction.spans).toEqual([
      {
        description: 'GET https://skating.app/api/water',
        data: { 'http.url': 'https://skating.app/api/water', 'http.method': 'GET' },
      },
    ]);
  });

  it('redacts a transaction the same way it redacts an event', () => {
    const transaction = sentryPrivacyHooks.beforeSendTransaction({
      tags: { homeTownLabel: 'Burlington' },
    });

    expect(transaction.tags).toEqual({ homeTownLabel: REDACTION_PLACEHOLDER });
  });

  it('leaves a transaction with no spans alone rather than inventing an empty list', () => {
    expect(sentryPrivacyHooks.beforeSendTransaction({ tags: { reportId: 'r1' } })).toEqual({
      tags: { reportId: 'r1' },
    });
  });

  it('handles a span carrying only one of data and description', () => {
    const transaction = sentryPrivacyHooks.beforeSendTransaction({
      spans: [
        { data: { 'http.url': 'https://skating.app/a?x=1' } },
        // A bare URL with no verb in front of it, which is the single-token path through
        // `redactUrlQueryInText`.
        { description: 'https://skating.app/b?y=2' },
        // Annotated for the same weak-type reason as the breadcrumb above: a literal with
        // neither `data` nor `description` shares nothing with `SentrySpanLike`.
        { op: 'ui.render' } as SentrySpanLike & { op: string },
      ],
    });

    expect(transaction.spans).toEqual([
      { data: { 'http.url': 'https://skating.app/a' } },
      { description: 'https://skating.app/b' },
      { op: 'ui.render' },
    ]);
  });

  it('redacts a streamed span — attributes and name — which is all SDK v11 hands the web', () => {
    const span = sentryPrivacyHooks.beforeSendSpan({
      name: 'GET https://skating.app/api/water?report=r1',
      attributes: {
        'url.full': 'https://skating.app/api/water?__clerk_db_jwt=dvb_x',
        'sentry.op': 'http.client',
        'user.email': 'skater@example.com',
        homeCoord: { lat: 44.5, lng: -72.9 },
      },
      is_segment: false,
      status: 'ok',
    });

    expect(span).toEqual({
      name: 'GET https://skating.app/api/water',
      attributes: {
        'url.full': 'https://skating.app/api/water',
        'sentry.op': 'http.client',
        'user.email': REDACTION_PLACEHOLDER,
        homeCoord: REDACTION_PLACEHOLDER,
      },
      is_segment: false,
      status: 'ok',
    });
  });

  it('redacts the query and fragment attributes, which hold no URL to recognize', () => {
    // What the SDKs split out of a fetch URL: v11 on the web (`url.*`), v10 on mobile (`http.*`).
    // A Convex upload URL carries its token in the query; an OAuth redirect, in the fragment.
    expect(
      sentryPrivacyHooks.beforeSendSpan({
        attributes: { 'url.query': 'token=abc', 'url.fragment': 'access_token=abc' },
        data: { 'http.query': '?token=abc', 'http.fragment': '#access_token=abc' },
      }),
    ).toEqual({
      attributes: { 'url.query': REDACTION_PLACEHOLDER, 'url.fragment': REDACTION_PLACEHOLDER },
      data: { 'http.query': REDACTION_PLACEHOLDER, 'http.fragment': REDACTION_PLACEHOLDER },
    });
  });

  it('redacts a static span the same way, so one hook serves both SDK versions', () => {
    expect(
      sentryPrivacyHooks.beforeSendSpan({
        description: 'GET https://skating.app/a?x=1',
        data: { 'http.url': 'https://skating.app/a?x=1' },
      }),
    ).toEqual({
      description: 'GET https://skating.app/a',
      data: { 'http.url': 'https://skating.app/a' },
    });
  });

  it('leaves a span with nothing to redact exactly as it came', () => {
    const span = { span_id: 's1', status: 'ok' } as SentrySpanLike & Record<string, string>;
    expect(sentryPrivacyHooks.beforeSendSpan(span)).toEqual({ span_id: 's1', status: 'ok' });
  });

  it('drops an event field that is not an object rather than passing a bare value on', () => {
    // Sentry's own types allow `extra` to be loosely shaped, and a caller can set it to a
    // string. Substituting an empty object keeps the event well-formed instead of shipping
    // something the wire format does not expect.
    expect(sentryPrivacyHooks.beforeSend({ extra: 'a bare string' })).toEqual({ extra: {} });
  });
});

describe('redactDomPath', () => {
  // Sentry writes each value between quotes with no escaping (`[${k}="${attr}"]`), elements
  // joined by ` > `, attributes in the order aria-label, type, name, title, alt.
  it.each([
    [
      'a double quote inside the value',
      'body > button[aria-label="Unblock Kate "Blade" Smith"][type="button"]',
      'body > button[aria-label="[redacted]"]',
    ],
    ['a trailing backslash', 'div > img[alt="a\\"]', 'div > img[alt="[redacted]"]'],
    [
      'a `]` inside the value',
      'li.row > a[title="Kate] Donovan"]',
      'li.row > a[title="[redacted]"]',
    ],
    [
      'a ` > ` and a whole attribute inside the value',
      'nav > button[aria-label="Kate"] > b[title="Smith"]',
      'nav > button[aria-label="[redacted]"]',
    ],
    [
      'several elements, the first text attribute on an ancestor',
      'main > section[aria-label="Passkeys"] > div.row > button[aria-label="Rename passkey"]',
      'main > section[aria-label="[redacted]"]',
    ],
    [
      'a nested selector with id, classes, type and name before the text',
      'form#settings.kit.row > input.field[type="text"][name="phone"][title="Kate’s number"]',
      'form#settings.kit.row > input.field[type="text"][name="phone"][title="[redacted]"]',
    ],
    [
      'nothing to cut',
      'body > div#map.canvas > button[type="button"]',
      'body > div#map.canvas > button[type="button"]',
    ],
    [
      'an `aria-labelledby` is not free text',
      'div[aria-labelledby="x"]',
      'div[aria-labelledby="x"]',
    ],
  ])('%s', (_, message, expected) => {
    expect(redactDomPath(message)).toBe(expected);
  });

  // The path's own vocabulary is lowercase here and the value's words are uppercase or digits, so
  // any of the value's words surviving shows as an uppercase letter or a digit in what's left.
  const tag = fc.constantFrom('div', 'button', 'img', 'section', 'li', 'a', 'span');
  const plainAttr = fc.constantFrom(
    '',
    '#map',
    '.row',
    '.kit.row',
    '[type="button"]',
    '[name="phone"]',
  );
  const element = fc.tuple(tag, plainAttr).map(([t, a]) => t + a);
  const valueChar = fc.constantFrom(
    ...'ABCKSZ019'.split(''),
    '"',
    ']',
    '[',
    '\\',
    ' > ',
    ' ',
    '=',
    '"]',
    '[title="',
  );
  const value = fc
    .array(valueChar, { minLength: 1, maxLength: 24 })
    .map((parts) => `K${parts.join('')}`);

  it('leaves none of a value’s words, whatever the value holds and wherever it sits', () => {
    fc.assert(
      fc.property(
        fc.array(element, { maxLength: 3 }),
        tag,
        fc.constantFrom('aria-label', 'title', 'alt'),
        value,
        fc.array(fc.oneof(element, fc.constant('img[alt="Z9"]')), { maxLength: 3 }),
        (before, target, attr, text, after) => {
          const head = [...before, target].join(' > ');
          const message = [`${head}[${attr}="${text}"]`, ...after].join(' > ');
          const out = redactDomPath(message);
          expect(out.replace(REDACTION_PLACEHOLDER, '')).not.toMatch(/[A-Z0-9]/);
          expect(out.startsWith(head)).toBe(true);
        },
      ),
    );
  });
});

describe('element paths in spans', () => {
  const PATH = 'main > button.kit[aria-label="Rename Kate’s Pixel"]';
  it('cuts them in a streamed span’s attributes and name (web vitals, interactions)', () => {
    const span = sentryPrivacyHooks.beforeSendSpan({
      name: PATH,
      attributes: {
        'browser.web_vital.lcp.element': PATH,
        'browser.web_vital.cls.source.1': PATH,
        'browser.web_vital.inp.target': PATH,
        'sentry.op': 'ui.interaction.click',
        'browser.web_vital.lcp.size': 1200,
      },
    });
    expect(span.name).toBe('main > button.kit[aria-label="[redacted]"]');
    expect(span.attributes).toEqual({
      'browser.web_vital.lcp.element': 'main > button.kit[aria-label="[redacted]"]',
      'browser.web_vital.cls.source.1': 'main > button.kit[aria-label="[redacted]"]',
      'browser.web_vital.inp.target': 'main > button.kit[aria-label="[redacted]"]',
      'sentry.op': 'ui.interaction.click',
      'browser.web_vital.lcp.size': 1200,
    });
  });

  it('cuts them in a static span’s data and description (a pageload span’s LCP and CLS)', () => {
    const span = sentryPrivacyHooks.beforeSendSpan({
      description: PATH,
      data: { 'lcp.element': PATH, 'cls.source.1': PATH },
    });
    expect(JSON.stringify(span)).not.toContain('Kate');
    expect(span.data).toEqual({
      'lcp.element': 'main > button.kit[aria-label="[redacted]"]',
      'cls.source.1': 'main > button.kit[aria-label="[redacted]"]',
    });
  });
});
