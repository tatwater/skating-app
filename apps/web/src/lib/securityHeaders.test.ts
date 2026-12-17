import { describe, expect, it } from 'vitest';
import { clerkFrontendApiHost, contentSecurityPolicy, SECURITY_HEADERS } from './securityHeaders';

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
    ]);
  });

  it('lets the app reach Convex over HTTP and its socket, Sentry, PostHog and the map', () => {
    expect(policy['connect-src']).toEqual(
      expect.arrayContaining([
        'https://dev-deployment-123.convex.cloud',
        'wss://dev-deployment-123.convex.cloud',
        'https://o1.ingest.us.sentry.io',
        'https://us.i.posthog.com',
        'https://us-assets.i.posthog.com',
        'https://tiles.example.dev',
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
      'https://protomaps.github.io',
    ]);
    expect(bare['script-src']).not.toContain('');
  });

  it('is never framed and runs no plugins', () => {
    expect(policy['frame-ancestors']).toEqual(["'none'"]);
    expect(policy['object-src']).toEqual(["'none'"]);
  });
});
