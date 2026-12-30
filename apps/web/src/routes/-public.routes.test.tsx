import type { EntryRoute } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { push: m.push } }),
}));
// The Terms step has its own suite (`TermsFlow.test.tsx`); here, only which page `/terms` draws.
vi.mock('../components/skater/onboarding/EntryPages', () => ({
  TermsPage: () => <p>the Terms step</p>,
}));

import { DELETE_ACCOUNT, SUPPORT } from '../components/public/publicWords';
import { readingTitle } from '../components/public/stage/stageState';
import { EntryRouteContext } from '../lib/entryRouteContext';
import { Route as DeleteAccountRoute } from './delete-account';
import { Route as PrivacyRoute } from './privacy';
import { Route as SupportRoute } from './support';
import { Route as TermsRoute } from './terms';

const component = (route: { options: { component?: unknown } }) =>
  route.options.component as ComponentType;

function renderAt(route: { options: { component?: unknown } }, entry: EntryRoute) {
  const Page = component(route);
  return render(
    <EntryRouteContext value={entry}>
      <Page />
    </EntryRouteContext>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe.each([
  ['/privacy', PrivacyRoute, 'Privacy notice', /^This app helps ice skaters/],
  ['/support', SupportRoute, SUPPORT.title, SUPPORT.signedIn],
  ['/delete-account', DeleteAccountRoute, DELETE_ACCOUNT.title, DELETE_ACCOUNT.how],
  ['/terms', TermsRoute, 'Terms of Use', /Gli is not a safety authority/i],
])('%s', (path, route, title, words) => {
  it.each(['auth', 'app', 'loading'] as const)(
    'is the same words for anyone (%s), with the frame and the title left to the stage',
    (entry) => {
      renderAt(route, entry);
      expect(screen.getByText(words)).toBeInTheDocument();
      expect(screen.queryByRole('banner')).toBeNull();
      expect(screen.queryByRole('main')).toBeNull();
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
      expect(readingTitle(path)?.join(' ')).toBe(title);
    },
  );

  it('sets its own title and description over the site’s', () => {
    const head = route.options.head as (ctx: { matches: unknown[] }) => {
      meta: Array<Record<string, string>>;
    };
    const meta = head({
      matches: [{ loaderData: { tier: 'production', origin: 'https://skate.report' } }],
    }).meta;
    expect(meta[0]).toEqual({ title: `${title === SUPPORT.title ? 'Support' : title} · Gli` });
    const dev = head({ matches: [{ loaderData: { tier: 'dev', origin: '' } }] }).meta;
    expect(dev[0]?.title).toMatch(/^\[Dev\] /);
  });
});

describe('the links inside a page', () => {
  it.each([
    [SupportRoute, SUPPORT.data.link, '/delete-account'],
    [DeleteAccountRoute, DELETE_ACCOUNT.more, '/privacy#retention-deletion-and-export'],
  ])('go by the router, so the stage can move', (route, name, href) => {
    renderAt(route, 'auth');
    fireEvent.click(screen.getByRole('link', { name }));
    expect(m.push).toHaveBeenCalledWith(href);
  });
});

describe('/terms on the way in', () => {
  it.each(['terms', 'receipt'] as const)('is the Terms step for %s', (entry) => {
    renderAt(TermsRoute, entry);
    expect(screen.getByText('the Terms step')).toBeInTheDocument();
    expect(screen.queryByText(/Gli is not a safety authority/i)).toBeNull();
  });
});
