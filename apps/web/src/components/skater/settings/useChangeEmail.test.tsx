import { ClerkRuntimeError } from '@clerk/shared/error';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as unknown,
  begin: vi.fn(),
  complete: vi.fn(),
  remove: vi.fn(),
  toast: vi.fn(),
  confirmations: 0,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  // Clerk's reverification: a call refused for want of a fresh session opens "confirm it's you", and
  // once that's done runs the same call again with the same arguments. Here it confirms at once.
  useReverification:
    <A extends unknown[], R>(fetcher: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        return await fetcher(...args);
      } catch (error) {
        if (!isReverificationHint(error)) throw error;
        m.confirmations += 1;
        return fetcher(...args);
      }
    },
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));
vi.mock('@skating/core', async (load) => ({
  ...(await load<typeof import('@skating/core')>()),
  beginEmailChange: m.begin,
  completeEmailChange: m.complete,
  removeOldEmail: m.remove,
}));

import { ALREADY_YOURS, emailChangeRefusal, useChangeEmail } from './useChangeEmail';

/** The shape of Clerk's refusal for a session past the reverification window. */
const REVERIFY = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
function isReverificationHint(error: unknown): boolean {
  return (error as typeof REVERIFY | null)?.clerk_error?.reason === 'reverification-error';
}
const coded = (code: string) =>
  Object.assign(new Error(`${code}: k@example.com is taken`), { errors: [{ code }] });

const OLD = { id: 'e1', emailAddress: 'kate@example.org', verification: { status: 'verified' } };
const NEW = {
  id: 'e2',
  emailAddress: 'k@example.com',
  verification: { status: 'unverified' },
  prepareVerification: vi.fn().mockResolvedValue(null),
};

beforeEach(() => {
  vi.clearAllMocks();
  m.confirmations = 0;
  m.user = { primaryEmailAddress: OLD };
});

describe('useChangeEmail', () => {
  it('sends, verifies, and lands on done with what became of the old address', async () => {
    m.begin.mockResolvedValue(NEW);
    m.complete.mockResolvedValue({ email: NEW.emailAddress, old: { kind: 'removed' } });
    const { result } = renderHook(() => useChangeEmail());
    expect(result.current.currentEmail).toBe('kate@example.org');
    act(() => result.current.start());
    expect(result.current.step).toBe('enter');
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.step).toBe('code');
    expect(result.current.view.pendingEmail).toBe('k@example.com');
    await act(async () => result.current.view.onVerify('123456'));
    expect(m.complete).toHaveBeenCalledWith(m.user, NEW, '123456');
    expect(result.current.step).toBe('done');
    expect(result.current.view.old).toEqual({ kind: 'removed' });
    act(() => result.current.view.onCancel());
    expect(result.current.step).toBe('idle');
  });

  it('an address already verified skips the code', async () => {
    m.begin.mockResolvedValue({ ...NEW, verification: { status: 'verified' } });
    m.complete.mockResolvedValue({ email: NEW.emailAddress, old: { kind: 'none' } });
    const { result } = renderHook(() => useChangeEmail());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(m.complete).toHaveBeenCalledWith(m.user, expect.anything(), '');
    expect(result.current.step).toBe('done');
  });

  it('retries removing the old address, and says when a step fails', async () => {
    m.begin.mockResolvedValue(NEW);
    m.complete.mockResolvedValue({
      email: NEW.emailAddress,
      old: { kind: 'remove_failed', addressId: 'e1', message: 'x' },
    });
    m.remove.mockResolvedValue({ kind: 'removed' });
    const { result } = renderHook(() => useChangeEmail());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    await act(async () => result.current.view.onVerify('123456'));
    await act(async () => result.current.view.onRetryRemove());
    expect(m.remove).toHaveBeenCalledWith(OLD);
    expect(result.current.view.old).toEqual({ kind: 'removed' });

    m.complete.mockRejectedValueOnce(new Error('That code didn’t verify'));
    await act(async () => result.current.view.onVerify('000000'));
    expect(m.toast).toHaveBeenLastCalledWith({ title: 'That code didn’t work.', tone: 'bad' });
    m.remove.mockRejectedValueOnce('nope');
    await act(async () => result.current.view.onRetryRemove());
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'We couldn’t remove the old address.',
      tone: 'bad',
    });
    NEW.prepareVerification.mockRejectedValueOnce(coded('too_many_requests'));
    await act(async () => result.current.view.onResend());
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'Too many tries. Wait a minute, then try again.',
      tone: 'bad',
    });
    // None of those is the address field's to say.
    expect(result.current.view.error).toBeNull();
  });

  it('says a bad or taken address on its field in our words, and never Clerk’s text', async () => {
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    m.begin.mockRejectedValueOnce(coded('form_identifier_exists'));
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.view.error).toBe('That address is already on another Gli account.');
    m.begin.mockRejectedValueOnce(coded('form_param_format_invalid'));
    await act(async () => result.current.view.onSendCode('k@example'));
    expect(result.current.view.error).toBe('Enter a full email address, like you@example.com.');
    expect(m.toast).not.toHaveBeenCalled();
    m.begin.mockRejectedValueOnce(new Error('k@example.com: something else'));
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t send a code to that address.',
      tone: 'bad',
    });
    expect(JSON.stringify(m.toast.mock.calls)).not.toContain('k@example');
    expect(result.current.step).toBe('enter');
  });

  it('toasts an address refusal that arrives on the code step, where the field isn’t shown', async () => {
    m.begin.mockResolvedValue(NEW);
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.step).toBe('code');
    m.complete.mockRejectedValueOnce(coded('form_identifier_exists'));
    await act(async () => result.current.view.onVerify('123456'));
    expect(m.toast).toHaveBeenCalledWith({
      title: 'That address is already on another Gli account.',
      tone: 'bad',
    });
    expect(result.current.view.error).toBeNull();
  });

  it('says the address is already yours without asking Clerk', async () => {
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    await act(async () => result.current.view.onSendCode(' Kate@Example.org '));
    expect(result.current.view.error).toBe(ALREADY_YOURS);
    expect(m.begin).not.toHaveBeenCalled();
  });

  it('a wrong or expired code is a toast in our words', () => {
    expect(emailChangeRefusal(coded('form_code_incorrect'), 'x')).toEqual({
      place: 'toast',
      words: 'That code doesn’t match. Check the newest email from Gli, or send a new code.',
    });
    expect(emailChangeRefusal(coded('verification_expired'), 'x').words).toBe(
      'That code has expired. Send a new code.',
    );
    expect(emailChangeRefusal(coded('verification_failed'), 'x').words).toBe(
      'Too many tries with that code. Send a new code.',
    );
    expect(emailChangeRefusal(coded('form_param_nil'), 'x').place).toBe('field');
    expect(emailChangeRefusal(undefined, 'fallback')).toEqual({
      place: 'toast',
      words: 'fallback',
    });
  });

  it('runs a step again once the person confirms it’s them, and finishes the change', async () => {
    m.begin.mockRejectedValueOnce(REVERIFY).mockResolvedValueOnce(NEW);
    m.complete
      .mockRejectedValueOnce(REVERIFY)
      .mockResolvedValueOnce({ email: NEW.emailAddress, old: { kind: 'removed' } });
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(m.begin).toHaveBeenCalledTimes(2);
    expect(m.begin).toHaveBeenLastCalledWith(m.user, 'k@example.com');
    expect(result.current.step).toBe('code');
    await act(async () => result.current.view.onVerify('123456'));
    expect(m.complete).toHaveBeenCalledTimes(2);
    expect(m.complete).toHaveBeenLastCalledWith(m.user, NEW, '123456');
    expect(m.confirmations).toBe(2);
    expect(result.current.step).toBe('done');
    expect(result.current.view.old).toEqual({ kind: 'removed' });
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('says nothing when the person closes Clerk’s “confirm it’s you”', async () => {
    m.begin.mockRejectedValue(
      new ClerkRuntimeError('closed', { code: 'reverification_cancelled' }),
    );
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.view.error).toBeNull();
    expect(result.current.step).toBe('enter');
  });

  it('names the social sign-ins linked, in the cards’ order, and nothing it doesn’t offer', () => {
    const verified = { status: 'verified' };
    const linked = (externalAccounts?: { provider: string; verification?: unknown }[]) => {
      m.user = { primaryEmailAddress: OLD, externalAccounts };
      return renderHook(() => useChangeEmail()).result.current.socialSignIns;
    };
    expect(linked([{ provider: 'google', verification: verified }])).toEqual(['Google']);
    expect(
      linked([
        { provider: 'apple', verification: verified },
        { provider: 'google', verification: verified },
      ]),
    ).toEqual(['Google', 'Apple']);
    expect(linked([{ provider: 'microsoft', verification: verified }])).toEqual([]);
    expect(linked(undefined)).toEqual([]);
  });

  it('leaves out a link started and never finished', () => {
    m.user = {
      primaryEmailAddress: OLD,
      externalAccounts: [
        { provider: 'google', verification: { status: 'unverified' } },
        { provider: 'apple', verification: null },
        { provider: 'apple' },
      ],
    };
    expect(renderHook(() => useChangeEmail()).result.current.socialSignIns).toEqual([]);
  });

  it('does nothing without a Clerk user or a pending address', async () => {
    m.user = null;
    const { result } = renderHook(() => useChangeEmail());
    expect(result.current.currentEmail).toBeNull();
    await act(async () => result.current.view.onSendCode('k@example.com'));
    await act(async () => result.current.view.onVerify('1'));
    await act(async () => result.current.view.onRetryRemove());
    await act(async () => result.current.view.onResend());
    expect(m.begin).not.toHaveBeenCalled();
    expect(m.complete).not.toHaveBeenCalled();
  });

  it('a press while busy is ignored', async () => {
    let resolve: (v: unknown) => void = () => {};
    m.begin.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.view.onSendCode('a@b.c'));
    act(() => result.current.view.onSendCode('a@b.c'));
    expect(m.begin).toHaveBeenCalledTimes(1);
    await act(async () => resolve(NEW));
  });
});
