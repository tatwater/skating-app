import { describe, expect, it } from 'vitest';
import { GLYPHS_URL } from './mapFonts';
import {
  clerkFrontendApiHost,
  contentSecurityPolicy,
  DEMO_BASEMAP_ORIGIN,
  GLYPHS_ORIGIN,
  pageResponseHeaders,
  SECURITY_HEADERS,
} from './securityHeaders';
import { DEMO_PMTILES_URL } from './waterMap';

/** A publishable key the way Clerk mints one: the host, a `$`, base64. */
const key = (kind: 'test' | 'live', host: string) => `pk_${kind}_${btoa(`${host}$`)}`;

const HOSTS = {
  clerkPublishableKey: key('test', 'polite-lemming-64.clerk.accounts.dev'),
  convexUrl: 'https://dev-deployment-123.convex.cloud',
  sentryDsn: 'https://abc@o1.ingest.us.sentry.io/2',
  posthogHost: 'https://us.i.posthog.com',
  tileUrls: [
    'https://tiles.example.dev/base.pmtiles',
    '',
    'https://tiles.example.dev/bands.pmtiles',
  ],
};

/** The policy as `{ directive: values }`. */
function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split('; ').map((part) => {
      const [name, ...values] = part.split(' ');
      return [name, values];
    }),
  );
}

describe('SECURITY_HEADERS', () => {
  it('keeps the location and camera the app uses, and nothing else', () => {
    const policy = SECURITY_HEADERS['Permissions-Policy'] ?? '';
    expect(policy).toContain('geolocation=(self)');
    expect(policy).toContain('camera=(self)');
    expect(policy).toContain('microphone=()');
    expect(SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
    expect(SECURITY_HEADERS['X-Frame-Options']).toBe('DENY');
    expect(SECURITY_HEADERS['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    // Vercel sends HSTS itself.
    expect(Object.keys(SECURITY_HEADERS)).not.toContain('Strict-Transport-Security');
  });
});

describe('clerkFrontendApiHost', () => {
  it('reads the host out of a test or live key', () => {
    expect(clerkFrontendApiHost(key('test', 'polite-lemming-64.clerk.accounts.dev'))).toBe(
      'polite-lemming-64.clerk.accounts.dev',
    );
    expect(clerkFrontendApiHost(key('live', 'clerk.skate.report'))).toBe('clerk.skate.report');
  });

  it.each([
    undefined,
    '',
    'sk_test_abc',
    'pk_test_',
    'pk_test_!!!',
    `pk_test_${btoa('not a host$')}`,
  ])('is null for %j', (value) => expect(clerkFrontendApiHost(value)).toBeNull());
});

describe('contentSecurityPolicy', () => {
  const policy = directives(contentSecurityPolicy(HOSTS));

  it('lets in Clerk’s sign-up challenge', () => {
    expect(policy['script-src']).toEqual(
      expect.arrayContaining([
        'https://polite-lemming-64.clerk.accounts.dev',
        'https://challenges.cloudflare.com',
        'https://*.protect.clerk.com',
      ]),
    );
    expect(policy['frame-src']).toEqual([
      'https://challenges.cloudflare.com',
      'https://*.protect.clerk.com',
      'https://www.youtube-nocookie.com',
    ]);
  });

  it('lets YouTube’s player in as a frame and nothing else of YouTube’s', () => {
    for (const [name, hosts] of Object.entries(policy)) {
      const youTube = hosts.filter((host) => /youtube|ytimg|googlevideo/u.test(host));
      expect(youTube).toEqual(name === 'frame-src' ? ['https://www.youtube-nocookie.com'] : []);
    }
  });

  it('shows the pictures Convex keeps, a lake cam’s among them', () => {
    expect(policy['img-src']).toContain('https://dev-deployment-123.convex.cloud');
  });

  it('lets the app reach Convex over HTTP and its socket, Sentry, PostHog and the map', () => {
    expect(policy['connect-src']).toEqual(
      expect.arrayContaining([
        'https://dev-deployment-123.convex.cloud',
        'wss://dev-deployment-123.convex.cloud',
        'https://dev-deployment-123.convex.site',
        'https://clerk-telemetry.com',
        'https://o1.ingest.us.sentry.io',
        'https://us.i.posthog.com',
        'https://us-assets.i.posthog.com',
        'https://tiles.example.dev',
        GLYPHS_ORIGIN,
        'https://protomaps.github.io',
      ]),
    );
    expect(policy['img-src']).toEqual(
      expect.arrayContaining([
        'blob:',
        'data:',
        'https://img.clerk.com',
        'https://tiles.example.dev',
      ]),
    );
  });

  it('names each origin once, and leaves out what isn’t configured', () => {
    expect(policy['connect-src']?.filter((v) => v === 'https://tiles.example.dev')).toHaveLength(1);
    const bare = directives(
      contentSecurityPolicy({
        clerkPublishableKey: undefined,
        convexUrl: '',
        sentryDsn: '',
        posthogHost: 'nope',
        tileUrls: [],
      }),
    );
    expect(bare['connect-src']).toEqual([
      "'self'",
      'https://*.protect.clerk.com:*',
      'https://clerk-telemetry.com',
      DEMO_BASEMAP_ORIGIN,
      GLYPHS_ORIGIN,
      'https://protomaps.github.io',
    ]);
    expect(bare['script-src']).not.toContain('');
  });

  it('lets in the map’s label fonts on every deployment, wherever its archives are', () => {
    expect(GLYPHS_ORIGIN).toBe(new URL(GLYPHS_URL).origin);
    // Dev reads its archives from the bucket's `r2.dev` address, production from ours: the fonts'
    // host is in both policies, and once.
    for (const tileUrls of [
      ['https://pub-0123.r2.dev/dev/base.pmtiles'],
      ['https://tiles.gliapp.co/dev/base.pmtiles'],
    ]) {
      const connect = directives(contentSecurityPolicy({ ...HOSTS, tileUrls }))['connect-src'];
      expect(connect?.filter((v) => v === GLYPHS_ORIGIN)).toHaveLength(1);
    }
  });

  it('lets in the demo basemap the map falls back to when no basemap is configured', () => {
    expect(DEMO_BASEMAP_ORIGIN).toBe(new URL(DEMO_PMTILES_URL).origin);
    expect(policy['connect-src']).not.toContain(DEMO_BASEMAP_ORIGIN);
    const fallback = directives(
      contentSecurityPolicy({ ...HOSTS, tileUrls: ['', ...HOSTS.tileUrls.slice(1)] }),
    );
    expect(fallback['connect-src']).toContain(DEMO_BASEMAP_ORIGIN);
  });

  it('is never framed and runs no plugins', () => {
    expect(policy['frame-ancestors']).toEqual(["'none'"]);
    expect(policy['object-src']).toEqual(["'none'"]);
  });
});

describe('pageResponseHeaders', () => {
  it('keeps search engines off anything but production, an unknown tier included', () => {
    expect(pageResponseHeaders('production', HOSTS)).not.toHaveProperty('X-Robots-Tag');
    expect(pageResponseHeaders('dev', HOSTS)['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(pageResponseHeaders('unknown', HOSTS)['X-Robots-Tag']).toBe('noindex, nofollow');
  });

  it('reports, never enforces, the policy', () => {
    const headers = pageResponseHeaders('production', HOSTS);
    expect(headers['Content-Security-Policy-Report-Only']).toBe(contentSecurityPolicy(HOSTS));
    expect(headers).not.toHaveProperty('Content-Security-Policy');
  });
});
