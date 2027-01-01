import { TERMS } from '@skating/core';
import { createMemoryHistory, type RouterHistory } from '@tanstack/react-router';
import { act, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { type ReactNode, useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Back, past the gate, on a real history. The gate used to push where it sent people, so the page
 * they had been turned away from sat behind sign-in, and Back returned to it only to be sent on
 * again: four Backs, four times `/sign-in` (2026-12-25).
 */
const m = vi.hoisted(() => ({
  history: null as unknown,
  auth: { isLoaded: true, isSignedIn: false } as { isLoaded: boolean; isSignedIn: boolean },
  profile: undefined as unknown,
}));
const history = () => m.history as RouterHistory;

vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => m.auth,
  useClerk: () => ({ loaded: true }),
}));
vi.mock('convex/react', () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined;
    return getFunctionName(ref) === 'consent:watchAnchor' ? null : m.profile;
  },
}));
vi.mock('../lib/convexSignIn', () => ({ useConvexSignIn: () => 'confirmed' }));
vi.mock('../lib/sheetOwner', () => ({ useSheetOwnerBinding: vi.fn() }));
vi.mock('./skater/OfflineBoundary', () => ({
  FirstLoadSplash: () => <p>splash</p>,
  FirstLoadHold: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./skater/BootScreen', () => ({ BootScreen: () => <p>boot</p> }));
vi.mock('../lib/skaterChunks', () => ({ warmSkater: vi.fn() }));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: m.history }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) => {
    const { pathname, href } = useSyncExternalStore(
      (changed) => history().subscribe(changed),
      () => history().location,
    );
    return select({
      location: { pathname, href },
      resolvedLocation: { pathname },
      matches: [{}],
    });
  },
}));

import { AuthGate } from './AuthGate';

const at = () => history().location.pathname;

beforeEach(() => {
  sessionStorage.clear();
  m.auth = { isLoaded: true, isSignedIn: false };
  m.history = createMemoryHistory({ initialEntries: ['/about'] });
});

describe('Back, after the gate sent someone on', () => {
  it('goes to the page before the one they were turned away from', () => {
    render(<AuthGate>page</AuthGate>);
    act(() => history().push('/report/r1'));
    expect(at()).toBe('/sign-in');
    act(() => history().back());
    expect(at()).toBe('/about');
    // In the page itself: the one being left is still sliding away beside it, out of reach.
    expect(within(screen.getByRole('main')).getByText('page')).toBeInTheDocument();
  });

  it('never lands on sign-in once signed in', () => {
    const view = render(<AuthGate>page</AuthGate>);
    act(() => history().push('/report/r1'));
    m.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1', sessionId: 's1' } as never;
    m.profile = { displayName: 'Kate', termsVersion: TERMS.version, knowBeforeYouGoAt: Date.now() };
    act(() => view.rerender(<AuthGate>page</AuthGate>));
    expect(at()).toBe('/report/r1');
    act(() => history().back());
    expect(at()).toBe('/about');
  });
});
