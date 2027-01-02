import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';

import { convexReact, fakes, resetFakes, router } from './testMocks';

const theme = vi.hoisted(() => ({ value: 'system' as string, setTheme: vi.fn() }));
const signOut = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
// A written sheet, as the report sheet's store holds it; `null` is no sheet open.
const sheet = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => router);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@/lib/sheetOwner', () => ({ useSignOut: () => signOut }));
vi.mock('@/lib/sheetStore', () => ({
  useSheet: () => sheet.value,
  useSheetAttempt: () => null,
  readStoredSheet: () => null,
}));
vi.mock('../theme-provider', () => ({
  useTheme: () => ({ theme: theme.value, setTheme: theme.setTheme, resolvedTheme: 'dark' }),
}));

import {
  answerUnsavedAsks,
  NO_OTHER_TABS,
  setUnsavedChannelForTests,
} from '@/lib/unsavedElsewhere';
import { tabsHub } from '@/test/tabsHub';
import { useThemeChoice } from '../useThemeChoice';
import { AvatarMenu } from './AvatarMenu';
import { SheetHostContext } from './chrome';
import { FeedbackHost } from './feedback/FeedbackHost';

beforeEach(() => {
  resetFakes();
  theme.value = 'system';
  theme.setTheme.mockClear();
  signOut.mockClear();
  sheet.value = null;
  // Sign out asks the other tabs: none here, and an answer inside the test.
  setUnsavedChannelForTests(NO_OTHER_TABS, 0);
  useChromeStore.setState({ overlay: null });
  fakes.queries.set('profiles:current', {
    _id: 'p1',
    displayName: 'Kate Donovan',
    username: 'kdonovan',
    role: 'member',
  });
});
afterEach(() => {
  setUnsavedChannelForTests(undefined);
  useChromeStore.setState({ overlay: null });
});

describe('useThemeChoice', () => {
  it('writes the theme and records a real change, never a re-press', () => {
    const { result } = renderHook(() => useThemeChoice());
    act(() => result.current.onThemeChange('system'));
    expect(theme.setTheme).not.toHaveBeenCalled();
    act(() => result.current.onThemeChange('dark'));
    expect(theme.setTheme).toHaveBeenCalledWith('dark');
    expect(fakes.capture).toHaveBeenCalledWith('theme_changed', { mode: 'dark' });
  });
});

describe('AvatarMenu', () => {
  it('shows who you are and goes where its rows say', () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    expect(screen.getByText('@kdonovan')).toBeInTheDocument();
    expect(screen.queryByText('Moderation')).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Your profile' }));
    expect(fakes.push).toHaveBeenCalledWith('/u/kdonovan');
  });

  it('has Send feedback right after About', () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    const rows = screen.getAllByRole('menuitem').map((r) => r.textContent);
    expect(rows).toEqual(['Your profile', 'Settings', 'About Gli', 'Send feedback', 'Sign out']);
  });

  it('offers Moderation to a moderator, in a new tab', () => {
    fakes.queries.set('profiles:current', {
      _id: 'p1',
      displayName: 'Kate Donovan',
      username: 'kd',
      role: 'moderator',
      profileImageUrl: 'https://x/k.png',
    });
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    const item = screen.getByRole('menuitem', { name: /Moderation/ });
    expect(item).toHaveAttribute('href', '/admin');
    expect(item).toHaveAttribute('target', '_blank');
  });

  it('switches the theme from the menu and signs out', async () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(theme.setTheme).toHaveBeenCalledWith('light');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  });

  it('asks before signing out over a report another tab holds unsent, and Cancel keeps it', async () => {
    const hub = tabsHub();
    setUnsavedChannelForTests(hub.make, 0);
    const stop = answerUnsavedAsks(() => true, 'the-other-tab');
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(
      await screen.findByText(
        'A report open in another tab of this browser has changes that aren’t posted yet. Signing out discards them.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open the draft' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Sign out and discard your draft?')).toBeNull());
    expect(signOut).not.toHaveBeenCalled();
    expect(hub.open.size).toBe(1);
    stop();
  });

  it('asks before signing out over a written sheet, and can reopen it over this page', async () => {
    sheet.value = {
      draftId: 'd',
      idempotencyKey: 'k',
      title: '',
      body: 'Black ice off the point',
      reports: [{ bodyName: 'Mascoma Lake' }],
      mode: { kind: 'create' },
      door: 'body',
      openedAtMs: Date.now(),
      dirty: true,
    };
    fakes.location = { pathname: '/water/w1', searchStr: '?tab=weather' };
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(signOut).not.toHaveBeenCalled();
    expect(await screen.findByText('Sign out and discard your draft?')).toBeInTheDocument();
    expect(screen.getByText(/unsent report on Mascoma Lake/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the draft' }));
    expect(fakes.push).toHaveBeenCalledWith('/water/w1?tab=weather&post=new', {
      reportSheetOverPage: true,
    });
    await waitFor(() => expect(screen.queryByText('Sign out and discard your draft?')).toBeNull());
    expect(signOut).not.toHaveBeenCalled();
  });

  // About and a page that isn't there draw this menu with no report sheet under them.
  it.each([
    ['a new report', { kind: 'create' }, '/?post=new'],
    ['an edit, which only this page holds', { kind: 'edit', reportId: 'r1' }, '/?post=r1'],
  ])('opens the draft over Explore from a page that can’t show it: %s', async (_, mode, href) => {
    sheet.value = {
      draftId: 'd',
      idempotencyKey: 'k',
      title: '',
      body: 'Black ice off the point',
      reports: [{ bodyName: 'Mascoma Lake' }],
      mode,
      door: 'body',
      openedAtMs: Date.now(),
      dirty: true,
    };
    fakes.location = { pathname: '/about', searchStr: '?ref=x' };
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(
      <SheetHostContext.Provider value={false}>
        <AvatarMenu />
      </SheetHostContext.Provider>,
      { wrapper: FeedbackHost },
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open the draft' }));
    // In the app, not a fresh load: an edit is only in this page's memory.
    expect(fakes.push).toHaveBeenCalledExactlyOnceWith(href, {});
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(signOut).not.toHaveBeenCalled();
  });

  it('opens from its trigger through the chrome store', () => {
    fakes.queries.delete('profiles:current');
    render(<AvatarMenu />, { wrapper: FeedbackHost });
    fireEvent.click(screen.getByRole('button', { name: 'Your account' }));
    expect(useChromeStore.getState().overlay).toBe('avatar');
  });
});
