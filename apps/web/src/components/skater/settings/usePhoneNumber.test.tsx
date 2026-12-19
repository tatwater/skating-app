import { ClerkRuntimeError } from '@clerk/shared/error';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ user: null as unknown, toast: vi.fn() }));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  useReverification: <T,>(fetcher: T) => fetcher,
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

import { phoneFailureWords, usePhoneNumber } from './usePhoneNumber';

const NUMBER = '+16125550123';
const cancelled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });
const refused = (code: string) =>
  Object.assign(new Error(`${code}: ${NUMBER}`), { errors: [{ code, message: NUMBER }] });

function phone(status: 'verified' | 'unverified' = 'unverified', phoneNumber = NUMBER) {
  return {
    id: `ph_${status}`,
    phoneNumber,
    verification: { status },
    prepareVerification: vi.fn(async () => ({})),
    attemptVerification: vi.fn(async () => ({})),
    destroy: vi.fn(async () => undefined),
  };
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
      title: 'That code doesn’t match. Check the newest text from Gli, or send a new code.',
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
      title: 'Too many tries. Wait a minute, then try again.',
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

describe('phoneFailureWords', () => {
  it('reads every known code, and falls back for the rest', () => {
    expect(phoneFailureWords(refused('verification_expired'), 'x')).toBe(
      'That code has expired. Send a new code.',
    );
    expect(phoneFailureWords(refused('verification_failed'), 'x')).toBe(
      'Too many tries with that code. Send a new code.',
    );
    expect(phoneFailureWords(refused('form_param_format_invalid'), 'x')).toMatch(/doesn’t look/);
    expect(phoneFailureWords(refused('something_new'), 'fallback')).toBe('fallback');
    expect(phoneFailureWords(null, 'fallback')).toBe('fallback');
  });
});
