import type { EntryRoute } from '@skating/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  push: vi.fn(),
  termsPage: vi.fn(),
}));

vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { push: m.push } }),
}));
// The Terms step has its own suite (`TermsFlow.test.tsx`); here, only which page `/terms` draws.
vi.mock('../components/skater/onboarding/EntryPages', () => ({
  TermsPage: (props: { onFinished?: (due: boolean) => void }) => {
    m.termsPage(props);
    return <p>the Terms step</p>;
  },
}));

import { DELETE_ACCOUNT, FOOTER, HOME, SUPPORT } from '../components/public/publicWords';
import { EntryRouteContext } from '../lib/entryRouteContext';
import { rememberReturnPath } from '../lib/returnPath';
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

const header = () => within(screen.getByRole('banner'));

/** The `onFinished` the route handed the Terms step. */
function finished(): (due: boolean) => void {
  const props = m.termsPage.mock.calls[0]?.[0] as
    | { onFinished?: (due: boolean) => void }
    | undefined;
  if (!props?.onFinished) throw new Error('the Terms step was drawn without onFinished');
  return props.onFinished;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe.each([
  ['/privacy', PrivacyRoute, 'Privacy notice'],
  ['/support', SupportRoute, SUPPORT.title],
  ['/delete-account', DeleteAccountRoute, DELETE_ACCOUNT.title],
  ['/terms', TermsRoute, 'Terms of Use'],
])('%s', (_, route, title) => {
  it('signed out: the page, with the way in in its header', () => {
    renderAt(route, 'auth');
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    fireEvent.click(header().getByRole('link', { name: HOME.signIn }));
    expect(m.push).toHaveBeenCalledWith('/sign-in');
  });

  it('signed in: the page, with the map in its header', () => {
    renderAt(route, 'app');
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    fireEvent.click(header().getByRole('link', { name: FOOTER.openMap }));
    expect(m.push).toHaveBeenCalledWith('/');
  });

  it('while the session loads: the page whole, and no way in offered yet', () => {
    renderAt(route, 'loading');
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(header().queryByRole('link', { name: HOME.signIn })).toBeNull();
    expect(header().queryByRole('link', { name: FOOTER.openMap })).toBeNull();
  });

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

describe('/terms on the way in', () => {
  it.each(['terms', 'receipt'] as const)('is the Terms step for %s', (entry) => {
    renderAt(TermsRoute, entry);
    expect(screen.getByText('the Terms step')).toBeInTheDocument();
    expect(screen.queryByRole('banner')).toBeNull();
  });

  it('sends a skater who’s through on to the page they were going to, or the map', () => {
    renderAt(TermsRoute, 'receipt');
    const onFinished = finished();
    rememberReturnPath('/report/r1');
    onFinished(false);
    expect(m.push).toHaveBeenLastCalledWith('/report/r1');
    onFinished(false);
    expect(m.push).toHaveBeenLastCalledWith('/');
  });

  it('leaves a skater with the questions due to the gate', () => {
    renderAt(TermsRoute, 'receipt');
    const onFinished = finished();
    onFinished(true);
    expect(m.push).not.toHaveBeenCalled();
  });
});
