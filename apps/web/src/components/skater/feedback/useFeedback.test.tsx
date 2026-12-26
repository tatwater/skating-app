import { MAX_FEEDBACK_LENGTH, SUPPORT_REFUSAL_MESSAGES } from '@skating/core';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetAccountScoped } from '@/lib/accountScoped';
import { PHONE_QUERY, useIsPhone } from '@/lib/usePhoneLayout';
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
import { FeedbackHost } from './FeedbackHost';
import { useFeedback, waterIdOf } from './useFeedback';

const THANKS = 'Got it — thanks. If we have a question we’ll email you.';
const NOT_SENT = 'That didn’t send. Try again in a minute.';

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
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
  render(<AvatarMenu />, { wrapper: FeedbackHost });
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

  it('counts what the field holds — the raw text, spaces and all, in UTF-16 units — as its maxLength does', async () => {
    const write = create();
    await openDialog();
    // Leading and trailing space take room in the field, so the line counts them too.
    type(`  ${'a'.repeat(MAX_FEEDBACK_LENGTH - 202)}`);
    expect(screen.getByText('200 characters left')).toBeInTheDocument();
    // An emoji is two UTF-16 units, as both `maxLength` and the server's `.length` count it.
    type(`${'a'.repeat(MAX_FEEDBACK_LENGTH - 2)}😀`);
    expect(screen.getByText('0 characters left')).toBeInTheDocument();
    expect(send()).toBeEnabled();
    // Full to the cap with space at the end: nothing left, and the words go trimmed — well inside
    // the server's check, which counts them trimmed.
    type(`${'a'.repeat(MAX_FEEDBACK_LENGTH - 3)}   `);
    expect(screen.getByText('0 characters left')).toBeInTheDocument();
    expect(send()).toBeEnabled();
    await act(async () => fireEvent.click(send()));
    expect(write.mock.calls[0]?.[0].body).toHaveLength(MAX_FEEDBACK_LENGTH - 3);
  });

  it('past the cap — only a script can get there; a browser’s maxLength stops typing and paste — Send stays off', async () => {
    const write = create();
    await openDialog();
    type(`${'a'.repeat(MAX_FEEDBACK_LENGTH - 1)}😀`);
    expect(screen.getByText('0 characters left')).toBeInTheDocument();
    expect(send()).toBeDisabled();
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(write).not.toHaveBeenCalled();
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

  /** A send that answers when the test says: `answer` resolves it, `refuse` rejects it. */
  const pending = () => {
    const ctl = { answer: (_: string) => {}, refuse: (_: unknown) => {} };
    const write = vi.fn(
      () =>
        new Promise<string>((resolve, reject) => {
          ctl.answer = resolve;
          ctl.refuse = reject;
        }),
    );
    fakes.mutations.set('support:create', write);
    return { write, ctl };
  };
  const reopen = async () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
    return screen.findByRole('dialog', { name: 'Tell us what you think' });
  };
  const closeByHand = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it('while it sends, the words are read-only and typing changes nothing', async () => {
    const { ctl } = pending();
    await openDialog();
    type('The map is slow');
    expect(field()).not.toHaveAttribute('readonly');
    fireEvent.click(send());
    await waitFor(() => expect(field()).toHaveAttribute('readonly'));
    type('The map is slow and so is search');
    expect(field()).toHaveValue('The map is slow');
    await act(async () => ctl.refuse(new Error('offline')));
    expect(field()).not.toHaveAttribute('readonly');
    type('The map is slow and so is search');
    expect(field()).toHaveValue('The map is slow and so is search');
  });

  it('two presses in one moment, before a render can draw Send busy, send once', async () => {
    const { write, ctl } = pending();
    const { result } = renderHook(() => useFeedback());
    act(() => result.current.dialog.onTextChange('Hello'));
    act(() => {
      result.current.dialog.onSend();
      result.current.dialog.onSend();
    });
    expect(write).toHaveBeenCalledOnce();
    await act(async () => ctl.answer('t1'));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: THANKS });
  });

  it('opened again before a sent dialog’s close has finished: the words that went are still cleared', async () => {
    create();
    const { result } = renderHook(() => useFeedback());
    act(() => result.current.request());
    act(() => result.current.dialog.onTextChange('Hello'));
    await act(async () => result.current.dialog.onSend());
    expect(result.current.dialog.open).toBe(false);
    // Fading: the words stay on the closing dialog until it has gone…
    expect(result.current.dialog.text).toBe('Hello');
    // …but an opening before that starts empty.
    act(() => result.current.request());
    expect(result.current.dialog.text).toBe('');
    // A close that does finish later clears nothing new.
    act(() => result.current.dialog.onTextChange('Next'));
    act(() => result.current.dialog.onOpenChange(false));
    act(() => result.current.dialog.onOpenChangeComplete?.(false));
    expect(result.current.dialog.text).toBe('Next');
  });

  it('closed mid-send, then it goes through: one thanks, and the next opening starts empty', async () => {
    const { write, ctl } = pending();
    await openDialog();
    type('Search misses bays');
    fireEvent.click(send());
    await waitFor(() => expect(send()).toHaveAttribute('aria-busy', 'true'));
    await closeByHand();
    await act(async () => ctl.answer('t1'));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: THANKS });
    await reopen();
    expect(field()).toHaveValue('');
    expect(send()).toBeDisabled();
    expect(write).toHaveBeenCalledOnce();
  });

  it('closed and opened again mid-send: the answer leaves that opening open, read-only till then, and clears the words that went', async () => {
    const { write, ctl } = pending();
    await openDialog();
    type('Search misses bays');
    fireEvent.click(send());
    await waitFor(() => expect(send()).toHaveAttribute('aria-busy', 'true'));
    await closeByHand();
    await reopen();
    // Still sending: the same words, read-only, and Send can't go twice.
    expect(field()).toHaveValue('Search misses bays');
    expect(field()).toHaveAttribute('readonly');
    expect(send()).toHaveAttribute('aria-busy', 'true');
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(write).toHaveBeenCalledOnce();
    await act(async () => ctl.answer('t1'));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: THANKS });
    // Not the opening that sent: it stays, empty and writable.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(field()).toHaveValue('');
    expect(field()).not.toHaveAttribute('readonly');
    type('And one more');
    expect(field()).toHaveValue('And one more');
  });

  it('closed mid-send, then refused: the words wait for next time', async () => {
    const { ctl } = pending();
    await openDialog();
    type('Search misses bays');
    fireEvent.click(send());
    await waitFor(() => expect(send()).toHaveAttribute('aria-busy', 'true'));
    await closeByHand();
    await act(async () => ctl.refuse(new Error('offline')));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: NOT_SENT, tone: 'bad' });
    await reopen();
    expect(field()).toHaveValue('Search misses bays');
    expect(send()).toBeEnabled();
  });

  it('the hazard link mid-send: the dialog goes, and the answer still clears the words that went', async () => {
    const { ctl } = pending();
    fakes.location = { pathname: '/water/w1', searchStr: '' };
    const dialog = await openDialog();
    type('The hazard flow is hard to find');
    fireEvent.click(send());
    await waitFor(() => expect(send()).toHaveAttribute('aria-busy', 'true'));
    fireEvent.click(within(dialog).getByRole('link', { name: 'Report a hazard' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => ctl.answer('t1'));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: THANKS });
    await reopen();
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
      const { unmount } = render(<AvatarMenu />, { wrapper: FeedbackHost });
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
    render(<PhoneMenuSheet />, { wrapper: FeedbackHost });
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(useChromeStore.getState().overlay).toBeNull();
    const dialog = await screen.findByRole('dialog', { name: 'Tell us what you think' });
    expect(document.querySelector('[data-slot="phone-menu-sheet"]')).toBeNull();
    expect(within(dialog).getByRole('textbox', { name: 'Your feedback' })).toBeInTheDocument();
  });

  it('a sheet closed any other way opens no dialog', async () => {
    act(() => useChromeStore.getState().setOverlay('avatar'));
    render(<PhoneMenuSheet />, { wrapper: FeedbackHost });
    act(() => useChromeStore.getState().setOverlay(null));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="phone-menu-sheet"]')).toBeNull(),
    );
    expect(screen.queryByRole('dialog', { name: 'Tell us what you think' })).toBeNull();
  });
});

describe('Send feedback across the phone breakpoint', () => {
  /** A `matchMedia` whose phone query answers `media.phone`, and can say it changed. */
  const media = { phone: false, listeners: new Set<() => void>() };
  const original = window.matchMedia;
  beforeEach(() => {
    media.phone = false;
    media.listeners.clear();
    window.matchMedia = ((query: string) => ({
      matches: query === PHONE_QUERY && media.phone,
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => media.listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => media.listeners.delete(fn),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = original;
  });
  /** The window crosses the edge (a resize, a tablet turned). */
  const cross = (phone: boolean) =>
    act(() => {
      media.phone = phone;
      for (const fn of media.listeners) fn();
    });

  /** The shell's seam, as `SkaterShell` draws it: one skin's menu or the other's, the host above. */
  function Layout() {
    return useIsPhone() ? <PhoneMenuSheet /> : <AvatarMenu />;
  }
  const mount = () =>
    render(
      <FeedbackHost>
        <Layout />
      </FeedbackHost>,
    );
  const dialog = () => screen.queryByRole('dialog', { name: 'Tell us what you think' });
  const avatar = () => screen.getByRole('button', { name: 'Your account', hidden: true });

  it('desktop to phone and back: the dialog stays open with its words, and focus returns to the avatar on screen', async () => {
    mount();
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
    await screen.findByRole('dialog', { name: 'Tell us what you think' });
    type('Half a thought');
    const desktopAvatar = avatar();
    cross(true);
    // The desktop menu is gone; the phone's sheet holds the avatar now.
    expect(desktopAvatar.isConnected).toBe(false);
    expect(dialog()).toBeInTheDocument();
    expect(field()).toHaveValue('Half a thought');
    cross(false);
    expect(dialog()).toBeInTheDocument();
    expect(field()).toHaveValue('Half a thought');
    cross(true);
    const phoneAvatar = avatar();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(dialog()).toBeNull());
    // Never the page: the opener in the layout on screen.
    await waitFor(() => expect(phoneAvatar).toHaveFocus());
    // A hand-closed dialog keeps its words, in either layout.
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(await screen.findByRole('button', { name: 'Send feedback' }));
    await screen.findByRole('dialog', { name: 'Tell us what you think' });
    expect(field()).toHaveValue('Half a thought');
  });

  it('phone to desktop: the dialog the sheet opened stays open with its words', async () => {
    media.phone = true;
    mount();
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await screen.findByRole('dialog', { name: 'Tell us what you think' });
    // One overlay at a time: the sheet had gone before the dialog came.
    expect(document.querySelector('[data-slot="phone-menu-sheet"]')).toBeNull();
    type('Rotated mid-sentence');
    cross(false);
    expect(dialog()).toBeInTheDocument();
    expect(field()).toHaveValue('Rotated mid-sentence');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a send in flight across the switch answers once: one write, one thanks, and the dialog that sent it closes', async () => {
    let answer: (id: string) => void = () => {};
    const write = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    fakes.mutations.set('support:create', write);
    mount();
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }));
    await screen.findByRole('dialog', { name: 'Tell us what you think' });
    type('Search misses bays');
    fireEvent.click(send());
    await waitFor(() => expect(send()).toHaveAttribute('aria-busy', 'true'));
    cross(true);
    // Still the same send: busy, read-only, one write.
    expect(send()).toHaveAttribute('aria-busy', 'true');
    expect(field()).toHaveAttribute('readonly');
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    await act(async () => answer('t1'));
    expect(write).toHaveBeenCalledOnce();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: THANKS });
    await waitFor(() => expect(dialog()).toBeNull());
    act(() => useChromeStore.getState().setOverlay('avatar'));
    fireEvent.click(await screen.findByRole('button', { name: 'Send feedback' }));
    await screen.findByRole('dialog', { name: 'Tell us what you think' });
    expect(field()).toHaveValue('');
  });

  it('keeps the words through a page with no host, for their writer alone', async () => {
    let answer: (id: string) => void = () => {};
    const write = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    fakes.mutations.set('support:create', write);
    const host = () => (
      <FeedbackHost>
        <AvatarMenu />
      </FeedbackHost>
    );
    const open = async () => {
      act(() => useChromeStore.getState().setOverlay('avatar'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Send feedback' }));
      await screen.findByRole('dialog', { name: 'Tell us what you think' });
    };
    const left = render(host());
    await open();
    type('The map is slow');
    left.unmount();
    const back = render(host());
    await open();
    expect(field()).toHaveValue('The map is slow');
    fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_2' };
    back.rerender(host());
    expect(field()).toHaveValue('');
    fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1' };
    back.rerender(host());
    // A send still out when the page goes: one write, and the words are gone once it lands.
    fireEvent.click(send());
    back.unmount();
    render(host());
    await open();
    expect(field()).toHaveAttribute('readonly');
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    await act(async () => answer('t1'));
    expect(write).toHaveBeenCalledOnce();
    expect(field()).toHaveValue('');
  });

  it('outside the skater shell there is no host, and a menu says so rather than drop the words', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<AvatarMenu />)).toThrow(/FeedbackHost/);
    quiet.mockRestore();
  });
});
