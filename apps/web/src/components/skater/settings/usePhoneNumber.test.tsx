import { ClerkRuntimeError } from '@clerk/shared/error';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ user: null as unknown, toast: vi.fn() }));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  // Clerk's live user: the same fake here, so a change the fake makes is what it reads after.
  useClerk: () => ({
    get user() {
      return m.user;
    },
  }),
  useReverification: <T,>(fetcher: T) => fetcher,
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

import { PhoneSection } from './PhoneSection';
import { phoneFailureWords, usePhoneNumber } from './usePhoneNumber';

const NUMBER = '+16125550123';
const cancelled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });
const refused = (code: string) =>
  Object.assign(new Error(`${code}: ${NUMBER}`), { errors: [{ code, message: NUMBER }] });

let sends = 0;
function phone(status: 'verified' | 'unverified' = 'unverified', phoneNumber = NUMBER) {
  const made = {
    id: `ph_${status}`,
    phoneNumber,
    verification: { status, expireAt: null as Date | null },
    // Each call lands on the fake, as Clerk's answer lands on its resource and user: a send gives
    // the code a fresh expiry, a right code verifies the number, a removal takes it off.
    prepareVerification: vi.fn(async () => {
      sends += 1;
      made.verification.expireAt = new Date(Date.UTC(2026, 11, 19) + sends * 1000);
      return {};
    }),
    attemptVerification: vi.fn(async () => {
      made.verification.status = 'verified';
      return {};
    }),
    destroy: vi.fn(async () => {
      user.phoneNumbers = user.phoneNumbers.filter((p) => p !== made);
    }),
  };
  return made;
}

let created: ReturnType<typeof phone>;
let user: {
  phoneNumbers: ReturnType<typeof phone>[];
  createPhoneNumber: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();
  created = phone();
  user = {
    phoneNumbers: [],
    createPhoneNumber: vi.fn(async () => created),
    reload: vi.fn(async () => ({})),
  };
  m.user = user;
});
afterEach(() => vi.useRealTimers());

const flush = () => act(async () => {});

describe('usePhoneNumber', () => {
  it('adds a number: creates it, texts its code, and confirms it', async () => {
    const { result } = renderHook(() => usePhoneNumber());
    expect(result.current.number).toBeNull();
    act(() => result.current.onStart());
    expect(result.current.step).toBe('enter');
    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(user.createPhoneNumber).toHaveBeenCalledWith({ phoneNumber: NUMBER });
    expect(created.prepareVerification).toHaveBeenCalled();
    expect(result.current.step).toBe('code');
    expect(result.current.pending).toBe(NUMBER);
    expect(result.current.cooldown).toBe(30);

    act(() => result.current.onVerify('419207'));
    await flush();
    expect(created.attemptVerification).toHaveBeenCalledWith({ code: '419207' });
    expect(user.reload).toHaveBeenCalled();
    expect(result.current.step).toBe('idle');
    expect(result.current.pending).toBeNull();
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Number added. You can sign in with a code sent to it.',
    });
  });

  it('picks up a number left unconfirmed instead of making it again', async () => {
    const leftover = phone('unverified');
    user.phoneNumbers = [leftover];
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(user.createPhoneNumber).not.toHaveBeenCalled();
    expect(leftover.prepareVerification).toHaveBeenCalled();
  });

  it('shows a number left unconfirmed, confirms it with a new code, or removes it', async () => {
    const leftover = phone('unverified');
    user.phoneNumbers = [leftover];
    const { result } = renderHook(() => usePhoneNumber());
    expect(result.current.number).toBeNull();
    expect(result.current.unconfirmed).toBe(NUMBER);
    act(() => result.current.onConfirm());
    await flush();
    expect(leftover.prepareVerification).toHaveBeenCalled();
    expect(user.createPhoneNumber).not.toHaveBeenCalled();
    expect(result.current.step).toBe('code');
    expect(result.current.pending).toBe(NUMBER);
    act(() => result.current.onVerify('419207'));
    await flush();
    expect(leftover.attemptVerification).toHaveBeenCalledWith({ code: '419207' });

    const again = renderHook(() => usePhoneNumber());
    await act(async () => {
      await again.result.current.onRemove();
    });
    expect(leftover.destroy).toHaveBeenCalled();
  });

  it('leaves a number that was already there on cancel, after Confirm or after typing it again', async () => {
    const leftover = phone('unverified');
    user.phoneNumbers = [leftover];
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onConfirm());
    await flush();
    act(() => result.current.onCancel());
    await flush();
    act(() => result.current.onSend(NUMBER));
    await flush();
    act(() => result.current.onCancel());
    await flush();
    expect(leftover.destroy).not.toHaveBeenCalled();
    expect(result.current.step).toBe('idle');
    expect(result.current.unconfirmed).toBe(NUMBER);
  });

  it('confirms nothing when there is nothing unconfirmed', () => {
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onConfirm());
    expect(result.current.step).toBe('idle');
  });

  it('shows the confirmed number, offers no second one, and removes it', async () => {
    const mine = phone('verified');
    user.phoneNumbers = [mine];
    const { result } = renderHook(() => usePhoneNumber());
    expect(result.current.number).toBe(NUMBER);
    act(() => result.current.onStart());
    expect(result.current.step).toBe('idle');
    let done = false;
    await act(async () => {
      done = await result.current.onRemove();
    });
    expect(done).toBe(true);
    expect(mine.destroy).toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledWith({ title: 'Number removed.' });
  });

  it('removes nothing when there is no number', async () => {
    const { result } = renderHook(() => usePhoneNumber());
    await expect(result.current.onRemove()).resolves.toBe(false);
  });

  it('toasts a refusal in our words, never Clerk’s, and stays on the step', async () => {
    user.createPhoneNumber.mockRejectedValue(refused('form_identifier_exists'));
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onStart());
    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(m.toast).toHaveBeenCalledWith({
      title: 'That number is already on another Gli account.',
      tone: 'bad',
    });
    expect(JSON.stringify(m.toast.mock.calls)).not.toContain('612');
    expect(result.current.step).toBe('enter');
  });

  it('says a wrong code, and a remove that failed', async () => {
    const mine = phone('verified');
    const { result, rerender } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    created.attemptVerification.mockRejectedValue(refused('form_code_incorrect'));
    act(() => result.current.onVerify('000000'));
    await flush();
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'That code doesn’t match. Check it and try again, or send a new code.',
      tone: 'bad',
    });
    expect(result.current.step).toBe('code');

    user.phoneNumbers = [mine];
    mine.destroy.mockRejectedValue(new Error('down'));
    rerender();
    await act(async () => {
      await result.current.onRemove();
    });
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'We couldn’t remove that number. Try again.',
      tone: 'bad',
    });
  });

  it('says nothing when the person steps back from Clerk’s confirm-it’s-you', async () => {
    user.createPhoneNumber.mockRejectedValue(cancelled());
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('resends after the clock, and not before', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    act(() => result.current.onResend());
    expect(created.prepareVerification).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(30_000));
    expect(result.current.cooldown).toBe(0);
    act(() => result.current.onResend());
    await flush();
    expect(created.prepareVerification).toHaveBeenCalledTimes(2);
    expect(result.current.cooldown).toBe(30);

    created.prepareVerification.mockRejectedValue(refused('too_many_requests'));
    act(() => vi.advanceTimersByTime(30_000));
    act(() => result.current.onResend());
    await flush();
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'Too many tries. Wait a few minutes, then try again.',
      tone: 'bad',
    });
  });

  it('takes an unconfirmed number off on cancel, quietly', async () => {
    created.destroy.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    act(() => result.current.onCancel());
    await flush();
    expect(created.destroy).toHaveBeenCalled();
    expect(result.current.step).toBe('idle');
    expect(m.toast).not.toHaveBeenCalled();
    // Nothing pending, so a stray resend or verify does nothing.
    act(() => result.current.onResend());
    act(() => result.current.onVerify('419207'));
    expect(created.attemptVerification).not.toHaveBeenCalled();
  });

  it('ignores a second call while one is under way', async () => {
    let release: () => void = () => {};
    created.prepareVerification.mockReturnValue(
      new Promise<object>((r) => (release = () => r({}))),
    );
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    act(() => result.current.onSend(NUMBER));
    expect(user.createPhoneNumber).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  it('refuses with no user to add to', async () => {
    m.user = null;
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t text a code to that number. Try again in a moment.',
      tone: 'bad',
    });
  });
});

describe('Cancel holds the block until the number it made is off', () => {
  /** The block as Settings draws it, bound to the hook. */
  function Wired() {
    return <PhoneSection {...usePhoneNumber()} />;
  }

  /** A number this flow made, on the account as Clerk adds it, whose removal waits to be let go. */
  function slowRemoval() {
    user.createPhoneNumber.mockImplementation(async () => {
      user.phoneNumbers.push(created);
      return created;
    });
    let land: () => void = () => {};
    let fail: (e: Error) => void = () => {};
    created.destroy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          land = () => {
            user.phoneNumbers = user.phoneNumbers.filter((p) => p !== created);
            resolve();
          };
          fail = reject;
        }),
    );
    return { land: () => land(), fail: (e: Error) => fail(e) };
  }

  it('reads busy with every control held until the removal lands, then is idle with the number gone', async () => {
    const removal = slowRemoval();
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    act(() => result.current.onCancel());
    await flush();
    expect(result.current.busy).toBe('cancelling');
    expect(result.current.step).toBe('code');
    // A second Cancel, a resend or a code while it's under way does nothing.
    act(() => result.current.onCancel());
    act(() => result.current.onResend());
    act(() => result.current.onVerify('419207'));
    expect(created.destroy).toHaveBeenCalledTimes(1);
    expect(created.attemptVerification).not.toHaveBeenCalled();
    await act(async () => removal.land());
    expect(result.current.busy).toBeNull();
    expect(result.current.step).toBe('idle');
    expect(result.current.unconfirmed).toBeNull();
    expect(m.toast).not.toHaveBeenCalled();
  });

  /** Puts the wired block on its code step through its own buttons, then presses Cancel. */
  async function cancelFromTheCodeStep() {
    const person = userEvent.setup();
    render(<Wired />);
    await person.click(screen.getByRole('button', { name: 'Add a phone number' }));
    await person.type(screen.getByRole('textbox', { name: 'Your mobile number' }), '612 555-0123');
    await person.click(screen.getByRole('button', { name: 'Text me a code' }));
    await person.click(await screen.findByRole('button', { name: 'Cancel' }));
  }

  it('draws the held block: every control disabled and Cancel loading, with no Confirm to press', async () => {
    const removal = slowRemoval();
    await cancelFromTheCodeStep();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('aria-busy', 'true');
    // A loading button stays focusable, held by aria-disabled; the rest are disabled outright.
    for (const button of screen.getAllByRole('button')) {
      expect(button.matches(':disabled, [aria-disabled="true"]'), button.textContent ?? '').toBe(
        true,
      );
    }
    // The number's row, with its Confirm and Remove, isn't drawn until the removal has settled.
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove phone number' })).toBeNull();
    await act(async () => removal.land());
    expect(await screen.findByRole('button', { name: 'Add a phone number' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });

  it('draws a removal that failed as the number not confirmed yet, with Remove, and no toast', async () => {
    const removal = slowRemoval();
    await cancelFromTheCodeStep();
    await act(async () => removal.fail(new Error('down')));
    expect(
      await screen.findByText('Not confirmed yet, so it can’t be used to sign in'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove phone number' })).toBeEnabled();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('Confirm pressed during a slow cancel does nothing, and no code step opens once it lands', async () => {
    const removal = slowRemoval();
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    const sent = created.prepareVerification.mock.calls.length;
    act(() => result.current.onCancel());
    await flush();
    act(() => result.current.onConfirm());
    await flush();
    expect(created.prepareVerification).toHaveBeenCalledTimes(sent);
    await act(async () => removal.land());
    await flush();
    expect(created.prepareVerification).toHaveBeenCalledTimes(sent);
    expect(result.current.step).toBe('idle');
    expect(result.current.pending).toBeNull();
    expect(user.phoneNumbers).toEqual([]);
  });

  it('a removal that fails says nothing and leaves the number shown with Remove', async () => {
    const removal = slowRemoval();
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    act(() => result.current.onCancel());
    await flush();
    await act(async () => removal.fail(new Error('down')));
    expect(result.current.busy).toBeNull();
    expect(result.current.step).toBe('idle');
    expect(result.current.unconfirmed).toBe(NUMBER);
    expect(m.toast).not.toHaveBeenCalled();
  });
});

describe('judged by the account, not by the call resolving', () => {
  it('offline, says a new number’s send, a resend, a code and a removal didn’t go through', async () => {
    // clerk-js answers an offline request with nothing: an empty number, and calls that change none.
    vi.useFakeTimers();
    user.createPhoneNumber.mockResolvedValueOnce({ ...phone(), id: undefined });
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(result.current.step).not.toBe('code');

    act(() => result.current.onSend(NUMBER));
    await flush();
    expect(result.current.step).toBe('code');
    created.prepareVerification.mockResolvedValueOnce({});
    act(() => vi.advanceTimersByTime(30_000));
    act(() => result.current.onResend());
    await flush();
    created.attemptVerification.mockResolvedValueOnce({});
    act(() => result.current.onVerify('419207'));
    await flush();
    expect(result.current.step).toBe('code');

    const kept = phone('verified');
    kept.destroy.mockResolvedValueOnce(undefined);
    user.phoneNumbers = [kept];
    const removing = renderHook(() => usePhoneNumber());
    let done = true;
    await act(async () => {
      done = await removing.result.current.onRemove();
    });
    expect(done).toBe(false);
    expect(m.toast.mock.calls.map(([t]) => t)).toEqual([
      { title: 'We couldn’t text a code to that number. Try again in a moment.', tone: 'bad' },
      { title: 'We couldn’t send a new code. Try again in a moment.', tone: 'bad' },
      { title: 'We couldn’t confirm that number. Try again.', tone: 'bad' },
      { title: 'We couldn’t remove that number. Try again.', tone: 'bad' },
    ]);
  });

  it('says a confirm and a removal worked when they did, even if the reload after throws', async () => {
    user.reload.mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = renderHook(() => usePhoneNumber());
    act(() => result.current.onSend(NUMBER));
    await flush();
    act(() => result.current.onVerify('419207'));
    await flush();
    const kept = phone('verified');
    user.phoneNumbers = [kept];
    const removing = renderHook(() => usePhoneNumber());
    let done = false;
    await act(async () => {
      done = await removing.result.current.onRemove();
    });
    expect(done).toBe(true);
    expect(m.toast.mock.calls.map(([t]) => t.title)).toEqual([
      'Number added. You can sign in with a code sent to it.',
      'Number removed.',
    ]);
  });
});

describe('phoneFailureWords', () => {
  it('reads every known code, and falls back for the rest', () => {
    expect(phoneFailureWords(refused('verification_expired'), 'x')).toBe(
      'That code has expired. Send a new code.',
    );
    expect(phoneFailureWords(refused('verification_failed'), 'x')).toBe(
      'Too many tries with that code. Send a new code.',
    );
    expect(phoneFailureWords(refused('verification_not_sent'), 'x')).toBe(
      'That code doesn’t match. Check it and try again, or send a new code.',
    );
    expect(phoneFailureWords(refused('too_many_requests'), 'x')).toBe(
      'Too many tries. Wait a few minutes, then try again.',
    );
    expect(phoneFailureWords(refused('form_param_format_invalid'), 'x')).toMatch(/doesn’t look/);
    expect(phoneFailureWords(refused('something_new'), 'fallback')).toBe('fallback');
    expect(phoneFailureWords(null, 'fallback')).toBe('fallback');
  });
});
