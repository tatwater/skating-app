import { describeNotification, NOTIFICATION_TYPES, type NotificationView } from '@skating/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { loadPhotosAtOnce, photosIn } from '@/test/loadedPhotos';

import { convexReact, fakes, resetFakes, router } from './testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => router);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { resetWaterBodyOpenSource, takeWaterBodyOpenSource } from './lake/openSource';
import { NotificationsMenu } from './NotificationsMenu';

const now = Date.now();
const body = { id: 'w1', name: 'Mascoma Lake' };
const unreadHazard = {
  id: 'n1',
  createdAt: now - 60 * 60_000,
  type: 'hazard_confirmation',
  target: { id: 'h1', available: true },
  body,
  phase: 'confirmed',
};
const readFlag = {
  id: 'n2',
  createdAt: now - 3 * 86_400_000,
  readAt: now - 1000,
  type: 'content_flag_resolved',
  resolution: 'dismissed',
};

// jsdom has no Web Animations; the kit Skeleton's shimmer asks for one.
beforeAll(() => {
  Element.prototype.animate ??= (() => ({
    cancel: () => {},
    finished: Promise.resolve(),
  })) as never;
});

beforeEach(() => {
  resetFakes();
  useChromeStore.setState({ overlay: null });
});
afterEach(() => useChromeStore.setState({ overlay: null }));

describe('NotificationsMenu', () => {
  describe('with photos', () => {
    loadPhotosAtOnce();
    it('leads a row with the photo of whoever acted', async () => {
      const thumb = {
        id: 'n9',
        createdAt: now - 60_000,
        type: 'report_rated',
        kind: 'thumb',
        targetType: 'report',
        target: { id: 'r1', available: true },
        body,
        actors: { names: ['Sarah Berman'], imageUrl: 'https://img/s.jpg', count: 1 },
      };
      fakes.paginated = { results: [thumb], status: 'Exhausted', loadMore: vi.fn() };
      fakes.mutations.set('notifications:markRead', vi.fn().mockResolvedValue([]));
      act(() => useChromeStore.getState().setOverlay('notifications'));
      render(<NotificationsMenu />);
      const row = (await screen.findByText(/Sarah Berman/)).closest(
        '[data-slot="notification-row"]',
      );
      expect(photosIn(row)).toEqual(['https://img/s.jpg']);
    });
  });

  it('shows the dot for unread, and subscribes to the list only while open', () => {
    fakes.queries.set('notifications:unreadCount', 3);
    render(<NotificationsMenu />);
    expect(screen.getByRole('button', { name: 'Notifications, 3 unread' })).toBeInTheDocument();
    expect(fakes.paginatedArgs.every((a) => a === 'skip')).toBe(true);
  });

  it('records the opening with the unread bucket, then marks what’s there read once', async () => {
    fakes.queries.set('notifications:unreadCount', 1);
    fakes.paginated = { results: [unreadHazard, readFlag], status: 'Exhausted', loadMore: vi.fn() };
    const markRead = vi.fn().mockResolvedValue(['n1']);
    fakes.mutations.set('notifications:markRead', markRead);
    render(<NotificationsMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'Notifications, 1 unread' }));
    expect(fakes.capture).toHaveBeenCalledWith('notifications_opened', { unread_bucket: '1-3' });
    expect(useChromeStore.getState().overlay).toBe('notifications');
    await screen.findByText('New');
    expect(screen.getByText('Earlier')).toBeInTheDocument();
    await waitFor(() => expect(markRead).toHaveBeenCalledOnce());
    expect(markRead).toHaveBeenCalledWith({});
    // The stamped row keeps its wash for the rest of the visit.
    const row = screen.getByText(/still there/).closest('[data-slot="notification-row"]');
    expect(row).toHaveAttribute('data-unread');
  });

  it('waits for the token and the first page before marking', () => {
    fakes.isAuthenticated = false;
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
    const markRead = vi.fn().mockResolvedValue([]);
    fakes.mutations.set('notifications:markRead', markRead);
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    expect(markRead).not.toHaveBeenCalled();
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
  });

  it('asks for the list with every type this build words, and draws a moderator’s decision', async () => {
    const decision = {
      id: 'n3',
      createdAt: now - 5 * 60_000,
      type: 'moderator_decision',
      about: 'admit',
      outcome: 'approved',
      body,
    };
    fakes.paginated = { results: [decision], status: 'Exhausted', loadMore: vi.fn() };
    fakes.mutations.set('notifications:markRead', vi.fn().mockResolvedValue([]));
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    // Without `knows` the server would serve the new type as the unknown row.
    expect(fakes.paginatedArgs.at(-1)).toEqual({ knows: [...NOTIFICATION_TYPES] });
    expect(NOTIFICATION_TYPES).toContain('moderator_decision');
    const { title } = describeNotification(decision as NotificationView);
    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it('draws the support-email notice as a row that is not a link and opens nothing', async () => {
    const notice = { id: 'n4', createdAt: now - 60_000, type: 'support_email_received' };
    fakes.paginated = { results: [notice], status: 'Exhausted', loadMore: vi.fn() };
    fakes.mutations.set('notifications:markRead', vi.fn().mockResolvedValue([]));
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    const title = await screen.findByText('We got your email');
    expect(screen.getByText('It reached Gli support. We’ll answer by email.')).toBeInTheDocument();
    const row = title.closest('[data-slot="notification-row"]');
    expect(row?.tagName).toBe('DIV');
    expect(row).not.toHaveAttribute('href');
    expect(row?.closest('a')).toBeNull();
    fireEvent.click(title);
    expect(fakes.push).not.toHaveBeenCalled();
    expect(fakes.capture).not.toHaveBeenCalledWith('notification_opened', expect.anything());
  });

  it('opens a row, records its kind, and closes', async () => {
    fakes.paginated = { results: [unreadHazard], status: 'Exhausted', loadMore: vi.fn() };
    fakes.mutations.set('notifications:markRead', vi.fn().mockRejectedValue(new Error('offline')));
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    fireEvent.click(await screen.findByText(/still there/));
    expect(fakes.capture).toHaveBeenCalledWith('notification_opened', {
      kind: 'hazard_confirmation',
    });
    expect(fakes.push).toHaveBeenCalledWith('/hazard/h1', { panelSource: 'notification' });
    expect(useChromeStore.getState().overlay).toBeNull();
  });

  it('a row that opens a lake arrives counted as a notification; one that does not labels none', async () => {
    resetWaterBodyOpenSource();
    const activity = {
      id: 'n3',
      createdAt: now - 60_000,
      type: 'activity_detected',
      activityId: 'a1',
      body,
      startTime: now - 2 * 60 * 60_000,
    };
    fakes.paginated = { results: [activity, unreadHazard], status: 'Exhausted', loadMore: vi.fn() };
    fakes.mutations.set('notifications:markRead', vi.fn().mockResolvedValue([]));
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    await screen.findByText(/still there/);
    const lakeRow = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="notification-row"][href]'),
    ).find((row) => row.getAttribute('href')?.startsWith('/water/w1'));
    expect(lakeRow).toBeDefined();
    fireEvent.click(lakeRow as HTMLElement);
    expect(takeWaterBodyOpenSource('/water/w1', { entryPath: null })).toBe('notification');

    act(() => useChromeStore.getState().setOverlay('notifications'));
    fireEvent.click(await screen.findByText(/still there/));
    expect(takeWaterBodyOpenSource('/water/w1', { entryPath: null })).toBe('map');
  });

  it('loads more on request, and the gear goes to the notification settings', async () => {
    const loadMore = vi.fn();
    fakes.paginated = { results: [readFlag], status: 'CanLoadMore', loadMore };
    fakes.mutations.set('notifications:markRead', vi.fn().mockResolvedValue([]));
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(loadMore).toHaveBeenCalledWith(20);
    fireEvent.click(screen.getByRole('link', { name: 'Notification settings' }));
    expect(fakes.push).toHaveBeenCalledWith('/settings/notifications');
    expect(useChromeStore.getState().overlay).toBeNull();
  });

  it('shows the loading rows while the first page is on its way', () => {
    act(() => useChromeStore.getState().setOverlay('notifications'));
    render(<NotificationsMenu />);
    expect(screen.getByRole('status', { name: 'Loading notifications' })).toBeInTheDocument();
  });
});
