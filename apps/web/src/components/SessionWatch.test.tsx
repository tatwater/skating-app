import { render } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  clerk: { name: 'the live clerk' },
  sessionId: 'sess_1' as string | null,
  isAuthenticated: true,
  at: undefined as number | null | undefined,
  asked: vi.fn(async () => 'live'),
  queried: vi.fn(),
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => m.clerk,
  useAuth: () => ({ sessionId: m.sessionId }),
}));
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: m.isAuthenticated }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    m.queried(getFunctionName(ref), args);
    return args === 'skip' ? undefined : m.at;
  },
}));
vi.mock('../lib/askClerk', () => ({ askClerk: m.asked }));

import { JUST_NOW_MS, SessionWatch } from './SessionWatch';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { sessionId: 'sess_1', isAuthenticated: true, at: undefined });
});

/** Mount, then each step's changes in turn. */
function watch() {
  const view = render(<SessionWatch />);
  return (next: Partial<Pick<typeof m, 'at' | 'sessionId' | 'isAuthenticated'>>) => {
    Object.assign(m, next);
    view.rerender(<SessionWatch />);
  };
}

describe('SessionWatch', () => {
  it('takes the first time it sees as where it starts, and asks Clerk about each later one', () => {
    const then = watch();
    then({ at: 100 });
    expect(m.asked).not.toHaveBeenCalled();
    then({ at: 200 });
    expect(m.asked).toHaveBeenCalledExactlyOnceWith(m.clerk);
    then({});
    expect(m.asked).toHaveBeenCalledTimes(1);
    then({ at: 300 });
    expect(m.asked).toHaveBeenCalledTimes(2);
  });

  it('asks at a person’s first ever nudge, which has nothing before it', () => {
    const then = watch();
    then({ at: null });
    then({ at: 100 });
    expect(m.asked).toHaveBeenCalledTimes(1);
  });

  it('takes an earlier time, or none, for no news', () => {
    const then = watch();
    then({ at: 200 });
    then({ at: null });
    then({ at: 100 });
    then({ at: 200 });
    expect(m.asked).not.toHaveBeenCalled();
  });

  it('asks about a first time from just now: it may have come while the tab was loading', () => {
    const then = watch();
    then({ at: Date.now() - JUST_NOW_MS - 1 });
    expect(m.asked).not.toHaveBeenCalled();
    then({ sessionId: 'sess_2', at: Date.now() - 5_000 });
    expect(m.asked).toHaveBeenCalledTimes(1);
  });

  it('starts over with a new session, and keeps its place through a gap in Convex’s sign-in', () => {
    const then = watch();
    then({ at: 100 });
    then({ isAuthenticated: false });
    expect(m.queried).toHaveBeenLastCalledWith('sessionNudges:mine', 'skip');
    then({ isAuthenticated: true, at: 200 });
    expect(m.asked).toHaveBeenCalledTimes(1);
    then({ sessionId: 'sess_2', at: 300 });
    expect(m.asked).toHaveBeenCalledTimes(1);
    then({ at: 400 });
    expect(m.asked).toHaveBeenCalledTimes(2);
  });

  it('asks nothing while signed out', () => {
    m.sessionId = null;
    m.isAuthenticated = false;
    const then = watch();
    expect(m.queried).not.toHaveBeenCalledWith('sessionNudges:mine', {});
    then({ isAuthenticated: true, at: 100 });
    then({ at: 200 });
    expect(m.asked).not.toHaveBeenCalled();
  });
});
