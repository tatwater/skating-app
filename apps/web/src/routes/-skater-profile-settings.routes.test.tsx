import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useChromeStore } from '../stores/chromeStore';

const m = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  navigate: vi.fn(),
  canGoBack: false,
  state: {} as Record<string, unknown>,
  phone: false,
  signedIn: true,
  stats: undefined as unknown,
  settings: vi.fn(),
  profile: vi.fn(),
  // How many times the skater layout's module was loaded (it loads on demand, `lib/skaterChunks`).
  layoutLoads: 0,
}));

vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { push: m.push, replace: m.replace, back: m.back } }),
  useNavigate: () => m.navigate,
  useCanGoBack: () => m.canGoBack,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: '/', state: m.state } }),
  Outlet: () => <span data-testid="outlet" />,
}));
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => ({ isSignedIn: m.signedIn }) }));
vi.mock('convex/react', () => ({ useQuery: () => m.stats }));
vi.mock('../components/skater/SkaterLayout', async (actual) => {
  m.layoutLoads++;
  return actual();
});
vi.mock('../components/skater/SkaterShell', () => ({
  SkaterShell: ({ children }: { children: ReactNode }) => <div data-testid="shell">{children}</div>,
}));
// The sheet's host reads the router; its own suite (`ReportSheetHost.test.tsx`) mounts it in one.
vi.mock('../components/skater/sheet/ReportSheetHost', () => ({
  ReportSheetHost: () => <span data-testid="report-sheet-host" />,
}));
vi.mock('../components/skater/settings/SettingsPage', () => ({
  SettingsPage: (props: Record<string, unknown>) => {
    m.settings(props);
    return null;
  },
}));
vi.mock('../components/skater/profile/ProfilePage', () => ({
  ProfilePage: (props: Record<string, unknown>) => {
    m.profile(props);
    return null;
  },
}));

import { HOME } from '../components/public/publicWords';
import { EntryRouteContext } from '../lib/entryRouteContext';
import { SkaterLayout } from '../lib/skaterChunks';
import { PHONE_QUERY } from '../lib/usePhoneLayout';
import { Route as SkaterRoute } from './_skater';
import { Route as SettingsSectionRoute } from './_skater.settings.$section';
import { Route as SettingsIndexRoute } from './_skater.settings.index';
import { Route as ProfileRoute } from './_skater.u.$username';
import { Route as AboutRoute } from './about';
import { Route as NotificationsRoute } from './notifications';

const component = (route: { options: { component?: unknown } }) =>
  route.options.component as ComponentType;

beforeEach(() => {
  vi.clearAllMocks();
  m.signedIn = true;
  m.stats = undefined;
  m.canGoBack = false;
  m.state = {};
  m.phone = false;
  window.matchMedia = ((query: string) => ({
    matches: query === PHONE_QUERY && m.phone,
  })) as unknown as typeof window.matchMedia;
  useChromeStore.setState({ overlay: null });
});

describe('/settings', () => {
  it('lands on Account where the list has room beside it', () => {
    const before = SettingsIndexRoute.options.beforeLoad as () => void;
    let thrown: unknown;
    try {
      before();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({
      options: {
        to: '/settings/$section',
        params: { section: 'account' },
        // The query rides along: a Strava callback's `?strava=failed` is said on the section.
        search: true,
        replace: true,
      },
    });
  });

  it('stays on a phone, as the list; a section opened from it says so', () => {
    m.phone = true;
    const arrive = SettingsIndexRoute.options.beforeLoad as () => void;
    expect(arrive()).toBeUndefined();
    const Page = component(SettingsIndexRoute);
    render(<Page />);
    expect(m.navigate).not.toHaveBeenCalled();
    const { section, onNavigate } = (m.settings.mock.lastCall ?? [])[0] as {
      section: string | null;
      onNavigate: (h: string, o?: { replace?: boolean }) => void;
    };
    expect(section).toBeNull();
    onNavigate('/settings/home');
    expect(m.push).toHaveBeenCalledWith('/settings/home', { fromSettingsList: true });
    onNavigate('/settings/home', { replace: true });
    expect(m.replace).toHaveBeenCalledWith('/settings/home');
  });

  it('moves on to Account once a page the server drew wakes up on a wide window', () => {
    const Page = component(SettingsIndexRoute);
    render(<Page />);
    expect(m.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: { section: 'account' }, search: true, replace: true }),
    );
  });

  it('goes back to the list by one step when it came from there, else puts the list in its place', () => {
    vi.spyOn(SettingsSectionRoute, 'useParams').mockReturnValue({ section: 'home' } as never);
    vi.spyOn(SettingsSectionRoute, 'useSearch').mockReturnValue({} as never);
    const Page = component(SettingsSectionRoute);
    const back = () => ((m.settings.mock.lastCall ?? [])[0] as { onBack: () => void }).onBack();
    m.state = { fromSettingsList: true };
    m.canGoBack = true;
    const { unmount } = render(<Page />);
    back();
    expect(m.back).toHaveBeenCalledOnce();
    expect(m.replace).not.toHaveBeenCalled();
    unmount();
    // An email's link: there's history (or none), but not the list.
    m.state = {};
    render(<Page />);
    back();
    expect(m.back).toHaveBeenCalledOnce();
    expect(m.replace).toHaveBeenCalledWith('/settings');
  });

  it('validates the section in the path: a real one parses, anything else is the 404', () => {
    const params = SettingsSectionRoute.options.params as {
      parse: (raw: Record<string, string>) => unknown;
      stringify: (p: { section: string }) => unknown;
    };
    expect(params.parse({ section: 'home' })).toEqual({ section: 'home' });
    expect(params.stringify({ section: 'home' })).toEqual({ section: 'home' });
    let thrown: unknown;
    try {
      params.parse({ section: 'billing' });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ isNotFound: true });
  });

  it('reads the home view from the search, and navigates through the router', () => {
    const Page = component(SettingsSectionRoute);
    const params = vi.spyOn(SettingsSectionRoute, 'useParams');
    const search = vi.spyOn(SettingsSectionRoute, 'useSearch');
    const cases: [string, Record<string, boolean>, string][] = [
      ['home', { edit: true }, 'edit'],
      ['home', { travel: true }, 'travel'],
      ['home', {}, 'summary'],
      ['account', { edit: true }, 'summary'],
    ];
    for (const [section, s, view] of cases) {
      params.mockReturnValue({ section } as never);
      search.mockReturnValue(s as never);
      const { unmount } = render(<Page />);
      expect(m.settings).toHaveBeenLastCalledWith(
        expect.objectContaining({ section, homeView: view }),
      );
      unmount();
    }
    const { onNavigate } = (m.settings.mock.lastCall ?? [])[0] as {
      onNavigate: (h: string, o?: { replace?: boolean }) => void;
    };
    onNavigate('/settings/data');
    onNavigate('/settings/home', { replace: true });
    expect(m.push).toHaveBeenCalledWith('/settings/data');
    expect(m.replace).toHaveBeenCalledWith('/settings/home');
  });
});

describe('/u/$username', () => {
  it('hands the handle to the profile page and navigates through the router', () => {
    vi.spyOn(ProfileRoute, 'useParams').mockReturnValue({ username: 'placasse' } as never);
    const Page = component(ProfileRoute);
    render(<Page />);
    const props = m.profile.mock.lastCall?.[0] as {
      username: string;
      onNavigate: (h: string, state?: unknown) => void;
    };
    expect(props.username).toBe('placasse');
    props.onNavigate('/latest');
    expect(m.push).toHaveBeenCalledWith('/latest');
    props.onNavigate('/report/rep1', { panelSource: 'profile' });
    expect(m.push).toHaveBeenLastCalledWith('/report/rep1', { panelSource: 'profile' });
  });
});

describe('the skater layout', () => {
  it('is the public home page for a signed-out visitor, with none of the skater app', async () => {
    const Layout = component(SkaterRoute);
    render(
      <EntryRouteContext value="auth">
        <Layout />
      </EntryRouteContext>,
    );
    expect(screen.getByRole('heading', { level: 1, name: HOME.title })).toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
    expect(screen.queryByTestId('outlet')).not.toBeInTheDocument();
    // Not drawn, and not downloaded either: once every import the render started has settled, the
    // layout's module was never loaded. (This test runs before the signed-in one below, which is
    // the first to load it.)
    await vi.dynamicImportSettled();
    expect(m.layoutLoads).toBe(0);
    fireEvent.click(screen.getAllByRole('link', { name: 'Sign in' })[0] as HTMLElement);
    expect(m.push).toHaveBeenCalledWith('/sign-in');
  });

  it('validates the root search and mounts the shell', async () => {
    expect(SkaterRoute.options.validateSearch).toBeDefined();
    const Layout = component(SkaterRoute);
    // The layout's code arrives on demand (`lib/skaterChunks`); here it's loaded first, as the gate
    // warms it for a signed-in skater, so the layout draws in one pass.
    await SkaterLayout.preload?.();
    expect(m.layoutLoads).toBe(1);
    render(
      <EntryRouteContext value="app">
        <Layout />
      </EntryRouteContext>,
    );
    const shell = await screen.findByTestId('shell');
    expect(shell).toContainElement(screen.getByTestId('outlet'));
    expect(shell).toContainElement(screen.getByTestId('report-sheet-host'));
  });
});

describe('/notifications', () => {
  it('lands on the map with the bell open', () => {
    const Page = component(NotificationsRoute);
    act(() => {
      render(<Page />);
    });
    expect(useChromeStore.getState().overlay).toBe('notifications');
    expect(m.replace).toHaveBeenCalledWith('/');
  });
});

describe('/about', () => {
  it('signed in: under the shell, the counts once they load, and Contact support', () => {
    m.stats = [
      { state: 'NH', bodiesScanned: 2614, bodiesActive: 412 },
      { state: 'VT', bodiesScanned: 1873 },
    ];
    const Page = component(AboutRoute);
    render(<Page />);
    expect(screen.getByTestId('shell')).toBeInTheDocument();
    expect(screen.getByText('New Hampshire')).toBeInTheDocument();
    expect(screen.getByText('2,614')).toBeInTheDocument();
    expect(screen.getByText('412')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', { name: /opens in a new tab/ })) {
      expect(link).toHaveAttribute('target', '_blank');
    }
    fireEvent.click(screen.getByRole('link', { name: 'Contact support' }));
    expect(m.push).toHaveBeenCalledWith('/settings/support');
    expect(screen.getByRole('link', { name: 'support@skate.report' })).toHaveAttribute(
      'href',
      'mailto:support@skate.report',
    );
  });

  it('signed out: bare, the way in, no help block, no counts until they load', () => {
    m.signedIn = false;
    const Page = component(AboutRoute);
    render(<Page />);
    expect(screen.queryByTestId('shell')).toBeNull();
    expect(screen.queryByText('The map')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Contact support' })).toBeNull();
    // Signed out there is no account menu, so no Send feedback: the email door is everyone's.
    expect(screen.queryByText('Send feedback')).toBeNull();
    expect(screen.getByText(/Questions or ideas\? Email/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'support@skate.report' })).toHaveAttribute(
      'href',
      'mailto:support@skate.report',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(m.push).toHaveBeenCalledWith('/sign-in');
    // In the header, and in the page for a phone, whose header has no room for it: one shows at a time.
    const ways = screen.getAllByRole('link', { name: 'Create an account' });
    expect(ways).toHaveLength(2);
    for (const way of ways) {
      m.push.mockClear();
      fireEvent.click(way);
      expect(m.push).toHaveBeenCalledWith('/sign-up');
    }
    expect(screen.getByRole('link', { name: 'Gli' })).toHaveAttribute('href', '/');
  });
});

describe('the settings layout', () => {
  it('only passes its sections through', async () => {
    const { Route } = await import('./_skater.settings');
    const Layout = component(Route);
    render(<Layout />);
    expect(screen.getByTestId('outlet')).toBeInTheDocument();
  });
});
