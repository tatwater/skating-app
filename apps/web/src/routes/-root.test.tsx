import type { ComponentType, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The root route's dev marking by tier (B07 §5): the banner and `<html>`'s mark over a page of any
 * deployment that isn't production, and neither on production; `noindex` in the head the same way.
 * The router's root is stood in for, so the loader's answer is the test's; the providers, the gate
 * and the head's own tags are other suites'.
 */

const m = vi.hoisted(() => ({
  facts: undefined as { tier: 'production' | 'dev' | 'unknown'; origin: string } | undefined,
  loadSiteFacts: vi.fn(async () => ({ tier: 'production', origin: 'https://skate.report' })),
}));

vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  createRootRoute: (options: unknown) => ({ options, useLoaderData: () => m.facts }),
  HeadContent: () => null,
  Scripts: () => null,
}));
vi.mock('../lib/siteFacts', () => ({ loadSiteFacts: m.loadSiteFacts }));
vi.mock('../lib/skaterChunks', () => ({}));
vi.mock('../components/AppProviders', () => ({
  AppProviders: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../components/AuthGate', () => ({
  AuthGate: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('../components/BackClosesOverlays', () => ({
  BackClosesOverlays: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../components/RouteAnalytics', () => ({ RouteAnalytics: () => null }));
vi.mock('../components/RoutePrefetch', () => ({ RoutePrefetch: () => null }));
vi.mock('../components/AppToaster', () => ({ AppToaster: () => <aside>dock</aside> }));
vi.mock('../components/skater/SkaterShell', () => ({ NotFoundRoute: () => null }));

import { DEV_BANNER } from '../components/public/publicWords';
import { Route } from './__root';

type RootOptions = {
  shellComponent: ComponentType<{ children: ReactNode }>;
  loader: () => Promise<unknown>;
  head: (ctx: { loaderData: typeof m.facts; matches: Array<{ pathname: string }> }) => {
    meta: Array<Record<string, string>>;
    links: Array<Record<string, string>>;
  };
};
const options = (Route as unknown as { options: RootOptions }).options;

function page(facts: typeof m.facts): string {
  m.facts = facts;
  const Shell = options.shellComponent;
  return renderToStaticMarkup(
    <Shell>
      <p>the page</p>
    </Shell>,
  );
}

const robots = (facts: typeof m.facts) =>
  options.head({ loaderData: facts, matches: [] }).meta.find((tag) => tag.name === 'robots');

describe('the toast dock', () => {
  it('is mounted before the gate, whose first effect can have a toast to queue', () => {
    const html = page({ tier: 'production', origin: 'https://skate.report' });
    expect(html).toMatch(/<aside>dock<\/aside><main>/);
  });
});

describe('the root’s dev marking', () => {
  it('draws no banner over production, and marks nothing', () => {
    const html = page({ tier: 'production', origin: 'https://skate.report' });
    expect(html).toContain('the page');
    expect(html).not.toContain(DEV_BANNER.text);
    expect(html).not.toContain('data-dev-banner');
    expect(robots({ tier: 'production', origin: 'https://skate.report' })).toBeUndefined();
  });

  it.each([
    ['dev', { tier: 'dev', origin: 'https://dev.skate.report' }],
    ['a tier it can’t trust', { tier: 'unknown', origin: 'https://dev.skate.report' }],
    ['no loader answer yet', undefined],
  ] as const)('draws the banner and marks the page on %s', (_, facts) => {
    const html = page(facts);
    expect(html).toContain(DEV_BANNER.text);
    expect(html).toMatch(/<html[^>]*data-dev-banner=""/);
    // The banner comes first in the body, above the page.
    expect(html.indexOf(DEV_BANNER.text)).toBeLessThan(html.indexOf('the page'));
    expect(robots(facts)).toEqual({ name: 'robots', content: 'noindex, nofollow' });
  });

  it('asks the server for its facts once, in the loader', async () => {
    await options.loader();
    expect(m.loadSiteFacts).toHaveBeenCalledOnce();
  });
});

describe('the signed-out picture', () => {
  afterEach(() => vi.unstubAllGlobals());

  const pictures = (pathname: string, cookie = '') => {
    vi.stubGlobal('document', { cookie });
    const { links } = options.head({
      loaderData: undefined,
      matches: [{ pathname: '/' }, { pathname }],
    });
    return links.filter((link) => link.rel === 'preload' && link.as === 'image');
  };

  it('is asked for in the head on a visitor’s pages, by the page’s own address', () => {
    expect(pictures('/')).toHaveLength(2);
    expect(pictures('/support')).toHaveLength(2);
    expect(pictures('/water/abc')).toEqual([]);
  });

  it.each([
    ['the zone it settled in last', 'gli-boot=app'],
    ['Clerk', '__client_uat=1765000000'],
    ['Clerk, over a last zone gone stale', 'gli-boot=auth; __client_uat=1765000000'],
  ])('is never asked for on the app’s own pages for someone signed in, told by %s', (_, cookie) => {
    for (const path of ['/', '/water/abc', '/about', '/terms', '/admin'])
      expect(pictures(path, cookie), path).toEqual([]);
    // A page the stage draws for everyone has it all the same.
    expect(pictures('/privacy', cookie)).toHaveLength(2);
  });

  it('asks for nothing before there’s a page', () => {
    const { links } = options.head({ loaderData: undefined, matches: [] });
    expect(links.filter((link) => link.as === 'image')).toEqual([]);
  });
});
