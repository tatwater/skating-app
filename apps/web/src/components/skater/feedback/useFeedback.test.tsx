import { MAX_FEEDBACK_LENGTH, SUPPORT_REFUSAL_MESSAGES } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';

import { convexReact, fakes, resetFakes, router } from '../testMocks';

const m = vi.hoisted(() => ({
  toast: vi.fn(),
  sentryId: undefined as string | undefined,
}));

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => router);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@/lib/sheetOwner', () => ({ useSignOut: () => vi.fn() }));
vi.mock('@/lib/sheetStore', () => ({
  useSheet: () => null,
  useSheetAttempt: () => null,
  readStoredSheet: () => null,
}));
vi.mock('../../theme-provider', () => ({
  useTheme: () => ({ theme: 'system', setTheme: vi.fn(), resolvedTheme: 'dark' }),
}));
vi.mock('../../kit/toast', async (original) => ({
  ...(await original<typeof import('../../kit/toast')>()),
  toast: m.toast,
}));
vi.mock('@sentry/tanstackstart-react', async (original) => ({
  ...(await original<typeof import('@sentry/tanstackstart-react')>()),
  lastEventId: () => m.sentryId,
}));

import { AvatarMenu } from '../AvatarMenu';
import { PhoneMenuSheet } from '../phone/PhoneMenuSheet';
import { charactersLeftWords } from './CharactersLeft';
import { waterIdOf } from './useFeedback';

const THANKS = 'Got it — thanks. If we have a question we’ll email you.';
const NOT_SENT = 'That didn’t send. Try again in a minute.';

beforeEach(() => {
  resetFakes();
  m.toast.mockClear();
  m.sentryId = undefined;
  useChromeStore.setState({ overlay: null });
  fakes.queries.set('profiles:current', {
    _id: 'p1',
    displayName: 'Kate Donovan',
    username: 'kdonovan',
    role: 'member',
  });
});
afterEach(() => useChromeStore.setState({ overlay: null }));

const create = () => {
  const fn = vi.fn().mockResolvedValue('t1');
  fakes.mutations.set('support:create', fn);
  return fn;
};

/** The desktop menu, opened, and its Send feedback pressed. */
async function openDialog() {
  act(() => useChromeStore.getState().setOverlay('avatar'));
  render(<AvatarMenu />);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
  return screen.findByRole('dialog', { name: 'Tell us what you think' });
}

const field = () => screen.getByRole('textbox', { name: 'Your feedback' });
const send = () => screen.getByRole('button', { name: 'Send' });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });

describe('waterIdOf', () => {
  it('reads a lake’s own page, and only that', () => {
    expect(waterIdOf('/water/w1')).toBe('w1');
    expect(waterIdOf('/water/w1/')).toBe('w1');
    expect(waterIdOf('/water/a%20b')).toBe('a b');
    expect(waterIdOf('/water/%E0%A4%A')).toBeNull();
    expect(waterIdOf('/water')).toBeNull();
    expect(waterIdOf('/water/w1/edit')).toBeNull();
    expect(waterIdOf('/latest')).toBeNull();
    expect(waterIdOf('/hazard/h1')).toBeNull();
    expect(waterIdOf('/admin/water/w1')).toBeNull();
  });
});

describe('the Feedback dialog', () => {
  it('opens from the avatar menu with its words, Send waiting for some', async () => {
    const dialog = await openDialog();
    expect(within(dialog).getByText('Tell us what you think')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Something broken, confusing, or missing? We read all of it.'),
    ).toBeInTheDocument();
    expect(field()).toHaveAttribute('placeholder', 'What’s on your mind?');
    expect(field()).toHaveAttribute('maxLength', String(MAX_FEEDBACK_LENGTH));
    // The words are the person's: never autocaptured.
    expect(field().closest('.ph-no-capture')).not.toBeNull();
    expect(field()).toHaveClass('ph-no-capture');
    expect(send()).toBeDisabled();
    type('   ');
    expect(send()).toBeDisabled();
    type('The map is slow');
    expect(send()).toBeEnabled();
    // Off a lake's page there is no hazard line.
    expect(within(dialog).queryByText(/Seen something dangerous/)).toBeNull();
  });

  it('counts down only near the end of the cap', async () => {
    await openDialog();
    type('a'.repeat(MAX_FEEDBACK_LENGTH - 201));
    expect(screen.queryByText(/characters? left/)).toBeNull();
    type('a'.repeat(MAX_FEEDBACK_LENGTH - 200));
    expect(screen.getByText('200 characters left')).toBeInTheDocument();
    type('a'.repeat(MAX_FEEDBACK_LENGTH - 1));
    expect(screen.getByText('1 character left')).toBeInTheDocument();
    type('a'.repeat(MAX_FEEDBACK_LENGTH));
    expect(screen.getByText('0 characters left')).toBeInTheDocument();
    expect(charactersLeftWords(1200)).toBe('1,200 characters left');
  });

  it('counts what the server counts: the trimmed words, in UTF-16 units', async () => {
    const write = create();
    await openDialog();
    // Trailing (and leading) space is no part of the words: 1,800 of them leave 200.
    type(`  ${'a'.repeat(MAX_FEEDBACK_LENGTH - 200)}${' '.repeat(150)}`);
    expect(screen.getByText('200 characters left')).toBeInTheDocument();
    // An emoji is two UTF-16 units, as the server's `.length` counts it.
    type(`${'a'.repeat(MAX_FEEDBACK_LENGTH - 2)}😀`);
    expect(screen.getByText('0 characters left')).toBeInTheDocument();
    expect(send()).toBeEnabled();
    type(`${'a'.repeat(MAX_FEEDBACK_LENGTH - 1)}😀`);
    expect(send()).toBeDisabled();
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(write).not.toHaveBeenCalled();
    // Past the cap only by its trailing space, the words still fit, and go trimmed.
    type(`${'a'.repeat(MAX_FEEDBACK_LENGTH)}   `);
    expect(send()).toBeEnabled();
    await act(async () => fireEvent.click(send()));
    expect(write.mock.calls[0]?.[0].body).toHaveLength(MAX_FEEDBACK_LENGTH);
  });

  it('sends the trimmed words as feedback with the page, the window and the build — no query string', async () => {
    const write = create();
    m.sentryId = 'f'.repeat(32);
    fakes.location = { pathname: '/latest', searchStr: '?report=r1&sort=new' };
    await openDialog();
    type('  The filter forgets me.  ');
    await act(async () => fireEvent.click(send()));
    expect(write).toHaveBeenCalledExactlyOnceWith({
      category: 'feedback',
      body: 'The filter forgets me.',
      context: {
        platform: 'web',
        appVersion: expect.any(String),
        route: '/latest',
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        sentryEventId: 'f'.repeat(32),
      },
    });
  });

  it('leaves out what wouldn’t fit — a path past the cap, no Sentry event — rather than refuse the words', async () => {
    const write = create();
    fakes.location = { pathname: `/u/${'x'.repeat(300)}`, searchStr: '' };
    await openDialog();
    type('Hello');
    await act(async () => fireEvent.click(send()));
    const context = write.mock.calls[0]?.[0].context;
    expect(context).not.toHaveProperty('route');
    expect(context).not.toHaveProperty('sentryEventId');
    expect(context).toMatchObject({ platform: 'web' });
  });

  it.each(['/u/k donovan', '//evil.example/x', '/water\\w1'])(
    'a path the server would refuse (%j) is left out, and the words still send',
    async (pathname) => {
      const write = create();
      fakes.location = { pathname, searchStr: '' };
      await openDialog();
      type('Hello');
      await act(async () => fireEvent.click(send()));
      expect(write).toHaveBeenCalledOnce();
      expect(write.mock.calls[0]?.[0]).toMatchObject({ category: 'feedback', body: 'Hello' });
      expect(write.mock.calls[0]?.[0].context).not.toHaveProperty('route');
      expect(m.toast).toHaveBeenCalledWith({ title: THANKS });
    },
  );

  it('is busy while it sends, then closes, says thanks, and counts it by size alone', async () => {
    let answer: (id: string) => void = () => {};
    const write = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    fakes.mutations.set('support:create', write);
    await openDialog();
    type('x'.repeat(60));
    fireEvent.click(send());
    await waitFor(() => expect(send()).toHaveAttribute('aria-busy', 'true'));
    // Busy is disabled but still focusable (the kit's Button).
    expect(send()).toHaveAttribute('aria-disabled', 'true');
    // A second press while it sends sends nothing more.
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => answer('t1'));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: THANKS });
    expect(fakes.capture).toHaveBeenCalledExactlyOnceWith('feedback_sent', {
      length_bucket: '50-199',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Gone through: the words don't come back next time.
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
    await screen.findByRole('dialog');
    expect(field()).toHaveValue('');
  });

  it('over the hourly cap: a toast in the server’s words, the dialog open, the words kept', async () => {
    const write = create().mockRejectedValue(
      new ConvexError({
        code: 'support_rate_limited',
        message: SUPPORT_REFUSAL_MESSAGES.support_rate_limited,
      }),
    );
    await openDialog();
    type('One more thing');
    await act(async () => fireEvent.click(send()));
    expect(write).toHaveBeenCalledOnce();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'You’ve sent a few already — give us a bit to catch up.',
      tone: 'bad',
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(field()).toHaveValue('One more thing');
    expect(send()).toBeEnabled();
    expect(fakes.capture).not.toHaveBeenCalled();
    // Never a line inside the dialog (D268).
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('any other failure: the plain line, the dialog open, the words kept', async () => {
    create().mockRejectedValue(new Error('offline'));
    await openDialog();
    type('Hello');
    await act(async () => fireEvent.click(send()));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: NOT_SENT, tone: 'bad' });
    expect(field()).toHaveValue('Hello');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closed by hand, keeps the words for next time', async () => {
    await openDialog();
    type('Half a thought');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
    await screen.findByRole('dialog');
    expect(field()).toHaveValue('Half a thought');
  });

  it('on a lake’s page, and only there, points at that page’s hazard flow — and the link closes the dialog', async () => {
    fakes.location = { pathname: '/water/w1', searchStr: '?tab=weather' };
    const dialog = await openDialog();
    expect(within(dialog).getByText(/Seen something dangerous on the ice\?/).textContent).toBe(
      'Seen something dangerous on the ice? Report a hazard so other skaters see it too.',
    );
    const link = within(dialog).getByRole('link', { name: 'Report a hazard' });
    expect(link).toHaveAttribute('href', '/water/w1?tab=weather&act=hazard');
    // The words come first: focus skips the link.
    await waitFor(() => expect(field()).toHaveFocus());
    fireEvent.click(link);
    expect(fakes.push).toHaveBeenCalledWith('/water/w1?tab=weather&act=hazard');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('draws no hazard line on a report, a hazard, Latest or a profile', async () => {
    for (const pathname of ['/report/r1', '/hazard/h1', '/latest', '/u/kdonovan', '/']) {
      fakes.location = { pathname, searchStr: '' };
      const { unmount } = render(<AvatarMenu />);
      act(() => useChromeStore.getState().setOverlay('avatar'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText(/Seen something dangerous/)).toBeNull();
      unmount();
    }
  });
});

describe('Send feedback on a phone', () => {
  it('closes the sheet first, then opens the dialog once it has gone', async () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<PhoneMenuSheet />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(useChromeStore.getState().overlay).toBeNull();
    const dialog = await screen.findByRole('dialog', { name: 'Tell us what you think' });
    expect(document.querySelector('[data-slot="phone-menu-sheet"]')).toBeNull();
    expect(within(dialog).getByRole('textbox', { name: 'Your feedback' })).toBeInTheDocument();
  });

  it('a sheet closed any other way opens no dialog', async () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<PhoneMenuSheet />);
    act(() => useChromeStore.getState().setOverlay(null));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="phone-menu-sheet"]')).toBeNull(),
    );
    expect(screen.queryByRole('dialog', { name: 'Tell us what you think' })).toBeNull();
  });
});
