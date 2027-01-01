/**
 * After Sign out, the browser's Back lands on console paths again — and the gate draws none of them:
 * signed out, every `/admin` path holds on the splash and goes to sign in, its page never drawn.
 */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pathname: '/admin', replace: vi.fn() }));

vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false }),
  useClerk: () => ({ loaded: true }),
}));
vi.mock('convex/react', () => ({ useQuery: () => undefined }));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { replace: mocks.replace } }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: mocks.pathname }, matches: [] }),
}));
// The skater app's on-demand code (`lib/skaterChunks`) is the router's; this suite has none.
vi.mock('@/lib/skaterChunks', () => ({ warmSkater: vi.fn() }));
vi.mock('@/lib/sheetOwner', () => ({ useSheetOwnerBinding: vi.fn() }));
// Convex accepted the sign-in (`AuthGate.test.tsx` holds the refusal).
vi.mock('@/lib/convexSignIn', () => ({ useConvexSignIn: () => 'confirmed' }));
vi.mock('@/components/skater/OfflineBoundary', () => ({
  FirstLoadSplash: () => <p>splash</p>,
  FirstLoadHold: ({ children }: { children: unknown }) => children,
}));

const { AuthGate } = await import('@/components/AuthGate');

beforeEach(() => {
  mocks.replace = vi.fn();
});

describe('signed out, Back into the console', () => {
  it.each(['/admin', '/admin/corpus', '/admin/body/b1', '/admin/people/p1', '/admin/flags'])(
    'draws nothing of %s and sends it to sign in',
    (path) => {
      mocks.pathname = path;
      render(<AuthGate>console page</AuthGate>);
      expect(screen.queryByText('console page')).toBeNull();
      expect(screen.getByText('splash')).toBeInTheDocument();
      expect(mocks.replace).toHaveBeenCalledWith('/sign-in');
    },
  );
});
