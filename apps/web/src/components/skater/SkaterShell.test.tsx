import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes, router } from './testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => router);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('@skating/core', async (load) => ({
  ...(await load<typeof import('@skating/core')>()),
  deviceTimeZone: () => 'America/New_York',
}));
vi.mock('./GlobalSearch', () => ({ useSearchOwnerBinding: vi.fn() }));
// Each skin's stub asks the shell's Feedback host to open, as the real menus' rows do.
vi.mock('./SkaterTopBar', async () => {
  const { useFeedbackHost } = await import('./feedback/FeedbackHost');
  return {
    SkaterTopBar: () => {
      const feedback = useFeedbackHost();
      return (
        <header>
          top bar
          <button type="button" onClick={feedback.request}>
            Desktop feedback
          </button>
        </header>
      );
    },
  };
});
vi.mock('./OfflineBoundary', () => ({ OfflineOverPage: () => <div>offline plate</div> }));
vi.mock('./analytics/AnalyticsAskCard', () => ({
  AnalyticsAskCard: () => <section aria-label="analytics ask">ask</section>,
}));
vi.mock('./NotFoundScreen', () => ({ NotFoundScreen: () => <p>not found</p> }));
vi.mock('./phone/PhoneChrome', async () => {
  const { useFeedbackHost } = await import('./feedback/FeedbackHost');
  return {
    PhoneChrome: ({ live }: { live: boolean }) => {
      const feedback = useFeedbackHost();
      return (
        <nav>
          phone chrome{live ? ' live' : ''}
          {live && (
            <button type="button" onClick={feedback.request}>
              Phone feedback
            </button>
          )}
        </nav>
      );
    },
  };
});
const phone = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/usePhoneLayout', () => ({ useIsPhone: () => phone.value }));

import { useUnits } from '@/lib/units';
import { useChromeStore } from '@/stores/chromeStore';
import { NotFoundRoute, SkaterShell, useAppOpenSync } from './SkaterShell';

beforeEach(() => {
  resetFakes();
  phone.value = false;
  useChromeStore.setState({ overlay: null });
  document.documentElement.removeAttribute('data-surface');
});

describe('SkaterShell', () => {
  it('hands the page the units its reader picked, and US until they have', () => {
    const Units = () => <p>{useUnits()}</p>;
    fakes.queries.set('profiles:current', { _id: 'p1' });
    const { rerender } = render(
      <SkaterShell>
        <Units />
      </SkaterShell>,
    );
    expect(screen.getByText('us')).toBeInTheDocument();
    fakes.queries.set('profiles:current', { _id: 'p1', units: 'metric' });
    rerender(
      <SkaterShell>
        <Units />
      </SkaterShell>,
    );
    expect(screen.getByText('metric')).toBeInTheDocument();
  });

  it('frames the page under the top bar on the skater surface, and hands the surface back', () => {
    document.documentElement.setAttribute('data-surface', 'admin');
    const { unmount } = render(
      <SkaterShell>
        <p>page</p>
      </SkaterShell>,
    );
    expect(document.documentElement).toHaveAttribute('data-surface', 'skater');
    const shell = screen.getByText('page').closest('[data-slot="skater-shell"]');
    expect(shell).toHaveAttribute('data-surface', 'skater');
    expect(screen.getByText('top bar')).toBeInTheDocument();
    expect(screen.getByText('offline plate')).toBeInTheDocument();
    unmount();
    expect(document.documentElement).toHaveAttribute('data-surface', 'admin');
  });

  it('names the page’s scroller for the page drawn in it, so a new page starts at its top', () => {
    fakes.location = { ...fakes.location, pathname: '/latest' };
    const { rerender } = render(<SkaterShell>page</SkaterShell>);
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('data-scroll-restoration-id', 'page:/latest');
    main.scrollTop = 118;
    rerender(<SkaterShell>the same page</SkaterShell>);
    expect(main.scrollTop).toBe(118);
    fakes.location = { ...fakes.location, pathname: '/about' };
    rerender(<SkaterShell>another</SkaterShell>);
    expect(main).toHaveAttribute('data-scroll-restoration-id', 'page:/about');
    expect(main.scrollTop).toBe(0);
  });

  it('docks the analytics ask below the page, never over it: the page gives it its own room', () => {
    render(
      <SkaterShell>
        <p>page</p>
      </SkaterShell>,
    );
    const ask = screen.getByRole('region', { name: 'analytics ask' });
    const page = screen.getByText('page').closest('main');
    expect(page).not.toBeNull();
    expect(page?.contains(ask)).toBe(false);
    // Next in the page area's column after the page's own box, not an overlay laid on it.
    const box = page?.parentElement;
    expect(box?.nextElementSibling?.contains(ask)).toBe(true);
    expect(box?.nextElementSibling?.className).toBe('contents');
    expect(box?.parentElement?.className).toMatch(/\bflex-col\b/);
    for (const el of [box, page]) expect(el?.className).toMatch(/\bflex-1\b/);
  });

  it('below md, mounts the phone chrome live and leaves the desktop bar out (row 9)', () => {
    render(<SkaterShell>page</SkaterShell>);
    expect(screen.getByText('phone chrome')).toBeInTheDocument();
    expect(screen.getByText('top bar')).toBeInTheDocument();
    phone.value = true;
    render(<SkaterShell>page</SkaterShell>, {
      container: document.body.appendChild(document.createElement('div')),
    });
    expect(screen.getByText('phone chrome live')).toBeInTheDocument();
    expect(screen.getAllByText('top bar')).toHaveLength(1);
  });

  it('holds Send feedback above both skins: crossing the breakpoint keeps the dialog and its words, both ways', async () => {
    const { rerender } = render(<SkaterShell>page</SkaterShell>);
    fireEvent.click(screen.getByRole('button', { name: 'Desktop feedback' }));
    const field = () => screen.getByRole('textbox', { name: 'Your feedback' });
    await screen.findByRole('dialog', { name: 'Tell us what you think' });
    fireEvent.change(field(), { target: { value: 'Half a thought' } });
    // The window narrows past the phone's edge: the desktop bar goes, the phone chrome goes live.
    phone.value = true;
    rerender(<SkaterShell>page</SkaterShell>);
    // (The modal dialog hides the page from the accessibility tree: query past that.)
    expect(screen.queryByRole('button', { name: 'Desktop feedback', hidden: true })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Phone feedback', hidden: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Tell us what you think' })).toBeInTheDocument();
    expect(field()).toHaveValue('Half a thought');
    // And back.
    phone.value = false;
    rerender(<SkaterShell>page</SkaterShell>);
    expect(screen.getByRole('dialog', { name: 'Tell us what you think' })).toBeInTheDocument();
    expect(field()).toHaveValue('Half a thought');
    // One dialog, whichever skin is up.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('removes the attribute it added when there was none before', () => {
    const { unmount } = render(<SkaterShell>x</SkaterShell>);
    unmount();
    expect(document.documentElement).not.toHaveAttribute('data-surface');
  });
});

describe('useAppOpenSync', () => {
  it('syncs the zone when it differs and the Clerk mirrors once the profile exists', () => {
    const { rerender } = renderHook(() => useAppOpenSync());
    expect(fakes.mutations.get('profiles:setTimezone')).not.toHaveBeenCalled();
    fakes.queries.set('profiles:current', { _id: 'p1', timezone: 'America/Chicago' });
    rerender();
    expect(fakes.mutations.get('profiles:setTimezone')).toHaveBeenCalledWith({
      timezone: 'America/New_York',
    });
    expect(fakes.mutations.get('profiles:syncFromClerk')).toHaveBeenCalledWith({});
  });

  it('writes nothing when the zone already matches, and swallows a failure', () => {
    fakes.mutations.set('profiles:syncFromClerk', vi.fn().mockRejectedValue(new Error('offline')));
    fakes.queries.set('profiles:current', { _id: 'p1', timezone: 'America/New_York' });
    renderHook(() => useAppOpenSync());
    expect(fakes.mutations.get('profiles:setTimezone')).not.toHaveBeenCalled();
  });
});

describe('NotFoundRoute', () => {
  it('sits under the top bar when signed in, bare when not', () => {
    const { unmount } = render(<NotFoundRoute />);
    expect(screen.getByText('top bar')).toBeInTheDocument();
    unmount();
    fakes.auth = { isLoaded: true, isSignedIn: false, userId: null };
    render(<NotFoundRoute />);
    expect(screen.getByText('not found')).toBeInTheDocument();
    expect(screen.queryByText('top bar')).toBeNull();
  });

  it('signed in, is one shell: one top bar, and the app-open sync once', () => {
    fakes.queries.set('profiles:current', { _id: 'p1', timezone: 'America/Chicago' });
    render(<NotFoundRoute />);
    expect(screen.getAllByText('top bar')).toHaveLength(1);
    expect(document.querySelectorAll('[data-slot="skater-shell"]')).toHaveLength(1);
    expect(fakes.mutations.get('profiles:syncFromClerk')).toHaveBeenCalledTimes(1);
    expect(fakes.mutations.get('profiles:setTimezone')).toHaveBeenCalledTimes(1);
  });
});
