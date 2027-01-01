import { TERMS } from '@skating/core';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { type ReactNode, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * **The receipt's button, against the real router** (founder's test account, 2026-12-15): *Start
 * the questions* crashed the app with "Maximum update depth exceeded". The router moves its
 * `location` at once but keeps drawing the page being left until the next route has loaded; the
 * gate, reading only `location`, let that page draw again, the Account step remounted and set its
 * URL back to `/onboarding`, and the gate pushed again — round and round, until React gave up. The
 * questions route here loads slowly to open that window, as a code-split route does.
 */

const mocks = vi.hoisted(() => ({
  profile: undefined as unknown,
  mounts: 0,
}));

vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
  useClerk: () => ({ loaded: true }),
}));
vi.mock('convex/react', () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === 'consent:watchAnchor' ? null : mocks.profile,
}));
vi.mock('../lib/sheetOwner', () => ({ useSheetOwnerBinding: vi.fn() }));
// Convex accepted the sign-in (`AuthGate.test.tsx` holds the refusal).
vi.mock('../lib/convexSignIn', () => ({ useConvexSignIn: () => 'confirmed' }));
vi.mock('./AppShell', () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('./skater/OfflineBoundary', () => ({
  FirstLoadSplash: () => <p>splash</p>,
  FirstLoadHold: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('./skater/BootScreen', () => ({ BootScreen: () => <p>boot</p> }));

import { finishReceipt, forgetEntry, holdForReceipt, recordReceipt } from '../lib/entryHold';
import { AuthGate } from './AuthGate';

/** The Account step's own correction: drawn with no step in hand, it sets its URL to its first. */
function OnboardingStandIn() {
  const navigate = useNavigate();
  useEffect(() => {
    mocks.mounts++;
    // This test's own route tree, not the app's registered one: its types don't apply.
    void navigate({ to: '/onboarding', replace: true } as never);
  }, [navigate]);
  return <p>onboarding</p>;
}

function routerAt(path: string) {
  const root = createRootRoute({
    component: () => (
      <AuthGate>
        <Outlet />
      </AuthGate>
    ),
  });
  const tree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: 'onboarding', component: OnboardingStandIn }),
    createRoute({
      getParentRoute: () => root,
      path: 'know-before-you-go',
      loader: () => new Promise((resolve) => setTimeout(resolve, 20)),
      component: () => <p>the questions</p>,
    }),
  ]);
  return createRouter({
    routeTree: tree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
}

afterEach(() => {
  forgetEntry();
  mocks.mounts = 0;
});

describe('the receipt’s button, against the real router', () => {
  it('goes to the questions once, never back through the page it left', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Held on the receipt while the acceptance lands: the account exists, the questions are due.
    holdForReceipt();
    recordReceipt();
    mocks.profile = { displayName: 'Skater', termsVersion: TERMS.version };
    const router = routerAt('/onboarding');
    render(<RouterProvider router={router as never} />);
    await screen.findByText('onboarding');
    const before = mocks.mounts;

    act(() => finishReceipt(true));
    await screen.findByText('the questions');

    expect(router.state.location.pathname).toBe('/know-before-you-go');
    // The page being left is never drawn again on the way out.
    expect(mocks.mounts).toBe(before);
    expect(error).not.toHaveBeenCalledWith(expect.stringMatching(/Maximum update depth/));
    expect(error.mock.calls.flat().some((a) => /Maximum update depth/.test(String(a)))).toBe(false);
    error.mockRestore();
  });
});
