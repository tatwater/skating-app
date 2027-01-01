import { act, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route as WatchCallbackRoute } from './$maker.callback';
import { Route as CallbackRoute } from './google-photos.callback';
import { Route as SignInRoute } from './sign-in';
import { Route as SignUpRoute } from './sign-up';
import { Route as SsoCallbackRoute } from './sso-callback';

/** The row-8 routes' own wiring: which mutation each calls, with what, and what it does with a no. */
const m = vi.hoisted(() => ({
  mutation: vi.fn(),
  signOut: vi.fn(async () => undefined),
  capture: vi.fn(),
  user: { primaryEmailAddress: { emailAddress: 'kate.donovan@gmail.com' } } as unknown,
  navigate: vi.fn(),
  ssoProps: null as null | { navigateToSignIn: () => void },
}));

vi.mock('convex/react', () => ({
  useMutation: () => m.mutation,
  useAction: () => vi.fn(),
  useConvex: () => undefined,
  useConvexAuth: () => ({ isLoading: true, isAuthenticated: false }),
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  useSignIn: () => ({
    signIn: { id: 'sia_1', firstFactorVerification: {}, protectCheck: null },
    errors: { raw: null },
  }),
  useSignUp: () => ({
    signUp: { verifications: { externalAccount: {} }, protectCheck: null },
    errors: { raw: null },
  }),
  useClerk: () => ({ loaded: true }),
  HandleSSOCallback: (props: { navigateToSignIn: () => void }) => {
    m.ssoProps = props;
    return null;
  },
}));
vi.mock('../lib/sheetOwner', () => ({ useSignOut: () => m.signOut }));
vi.mock('../lib/analytics', () => ({ useAnalytics: () => ({ capture: m.capture }) }));
vi.mock('@tanstack/react-router', async (actual) => ({
  ...(await actual<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: m.navigate }),
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const page = (route: { options: { component?: unknown } }) => {
  const Page = route.options.component as ComponentType;
  return render(<Page />);
};

beforeEach(() => {
  vi.clearAllMocks();
  m.user = { primaryEmailAddress: { emailAddress: 'kate.donovan@gmail.com' } };
});

describe('/sign-in and /sign-up', () => {
  it('link to each other', () => {
    const { unmount } = page(SignInRoute);
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/sign-up',
    );
    unmount();
    page(SignUpRoute);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
    expect(screen.getByText('Join Gli')).toBeInTheDocument();
  });

  it('draw the form alone: the picture, the way home and About are the signed-out stage’s', () => {
    for (const route of [SignInRoute, SignUpRoute]) {
      const { container, unmount } = page(route);
      expect(container.querySelector('[data-slot="stage-auth"]')).not.toBeNull();
      expect(container.querySelector('main, header, footer, img')).toBeNull();
      expect(screen.getAllByRole('link')).toHaveLength(1);
      unmount();
    }
  });
});

describe('/google-photos/callback', () => {
  it('renders the pop-up', () => {
    page(CallbackRoute);
    expect(screen.getByRole('status')).toHaveTextContent('Opening Google Photos…');
  });
});

describe('/$maker/callback', () => {
  const parse = WatchCallbackRoute.options.params?.parse as (p: { maker: string }) => unknown;

  it('is a watch maker’s alone: any other segment is the 404', () => {
    expect(parse({ maker: 'garmin' })).toEqual({ maker: 'garmin' });
    for (const maker of ['strava', 'google-photos', 'GARMIN', '']) {
      expect(() => parse({ maker })).toThrow();
    }
  });

  it('waits on the loader for the maker while Gli’s sign-in loads', () => {
    vi.spyOn(WatchCallbackRoute, 'useParams').mockReturnValue({ maker: 'garmin' } as never);
    page(WatchCallbackRoute);
    expect(
      screen.getByRole('progressbar', { name: 'Connecting Garmin Connect' }),
    ).toBeInTheDocument();
  });
});

describe('/sso-callback', () => {
  it('waits on the stage, and goes back by the router when Clerk gives up', () => {
    vi.spyOn(SsoCallbackRoute, 'useSearch').mockReturnValue({} as never);
    page(SsoCallbackRoute);
    expect(screen.getByRole('progressbar', { name: 'Signing in' })).toBeInTheDocument();
    act(() => m.ssoProps?.navigateToSignIn());
    expect(m.navigate).toHaveBeenCalledWith({ to: '/sign-in', replace: true });
  });

  it('goes back to the sign-up card when the trip started there', () => {
    vi.spyOn(SsoCallbackRoute, 'useSearch').mockReturnValue({ from: 'sign-up' } as never);
    page(SsoCallbackRoute);
    act(() => m.ssoProps?.navigateToSignIn());
    expect(m.navigate).toHaveBeenCalledWith({ to: '/sign-up', replace: true });
  });

  it('reads only which card from its search, and nothing else', () => {
    const validate = SsoCallbackRoute.options.validateSearch as (s: object) => object;
    expect(validate({ from: 'sign-up', email: 'kate@example.org' })).toEqual({ from: 'sign-up' });
    expect(validate({ from: 'elsewhere' })).toEqual({});
    expect(validate({})).toEqual({});
  });
});
