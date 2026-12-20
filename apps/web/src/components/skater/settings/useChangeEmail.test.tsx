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
  // Clerk's live user: the same fake here, so a change the fake makes is what it reads after.
  useClerk: () => ({
    get user() {
      return m.user;
    },
  }),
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
// Core's begin (mocked here) has sent a code: Clerk's answer gives it an expiry, and each send a
// fresh one.
let sends = 0;
const sent = () => new Date(Date.UTC(2026, 11, 19) + ++sends * 1000);
const NEW = {
  id: 'e2',
  emailAddress: 'k@example.com',
  verification: { status: 'unverified', expireAt: sent() as Date | null },
  prepareVerification: vi.fn(async () => {
    NEW.verification.expireAt = sent();
    return null;
  }),
};

type Account = {
  primaryEmailAddress: unknown;
  primaryEmailAddressId: string;
  emailAddresses: { id: string; emailAddress: string; verification?: unknown }[];
  reload: ReturnType<typeof vi.fn>;
};
const account = () => m.user as Account;

/**
 * Core's sequence as it lands on Clerk: the new address becomes primary, and an old one removed
 * comes off the account. The fakes of core's steps change the account the way Clerk would, so the
 * hook's reading of the account after each step sees what really happened.
 */
const landed =
  (old: { kind: string; addressId?: string; message?: string }) =>
  async (_user: unknown, address: { id: string; emailAddress: string }) => {
    account().primaryEmailAddressId = address.id;
    if (old.kind === 'removed') removeOld();
    return { email: address.emailAddress, old };
  };
function removeOld() {
  account().emailAddresses = account().emailAddresses.filter((a) => a.id !== OLD.id);
}
const removed = async () => {
  removeOld();
  return { kind: 'removed' };
};

beforeEach(() => {
  vi.clearAllMocks();
  m.confirmations = 0;
  m.user = {
    primaryEmailAddress: OLD,
    primaryEmailAddressId: OLD.id,
    emailAddresses: [OLD],
    reload: vi.fn(async () => ({})),
  };
});

describe('useChangeEmail', () => {
  it('sends, verifies, and lands on done with what became of the old address', async () => {
    m.begin.mockResolvedValue(NEW);
    m.complete.mockImplementation(landed({ kind: 'removed' }));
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
    m.complete.mockImplementation(landed({ kind: 'none' }));
    const { result } = renderHook(() => useChangeEmail());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(m.complete).toHaveBeenCalledWith(m.user, expect.anything(), '');
    expect(result.current.step).toBe('done');
  });

  it('retries removing the old address, and says when a step fails', async () => {
    m.begin.mockResolvedValue(NEW);
    m.complete.mockImplementation(landed({ kind: 'remove_failed', addressId: 'e1', message: 'x' }));
    m.remove.mockImplementation(removed);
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
      title: 'Too many tries. Wait a few minutes, then try again.',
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
      words: 'That code doesn’t match. Check it and try again, or send a new code.',
    });
    expect(emailChangeRefusal(coded('verification_expired'), 'x').words).toBe(
      'That code has expired. Send a new code.',
    );
    expect(emailChangeRefusal(coded('verification_failed'), 'x').words).toBe(
      'Too many tries with that code. Send a new code.',
    );
    expect(emailChangeRefusal(coded('verification_not_sent'), 'x')).toEqual({
      place: 'toast',
      words: 'That code doesn’t match. Check it and try again, or send a new code.',
    });
    expect(emailChangeRefusal(coded('form_param_nil'), 'x').place).toBe('field');
    expect(emailChangeRefusal(undefined, 'fallback')).toEqual({
      place: 'toast',
      words: 'fallback',
    });
  });

  it('runs a step again once the person confirms it’s them, and finishes the change', async () => {
    m.begin.mockRejectedValueOnce(REVERIFY).mockResolvedValueOnce(NEW);
    m.complete.mockRejectedValueOnce(REVERIFY).mockImplementationOnce(landed({ kind: 'removed' }));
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

describe('judged by the account, not by the call resolving', () => {
  const at = (ms: number) => new Date(Date.UTC(2026, 11, 19) + ms);

  it('offline, says no code went out, the change didn’t land, and the old address stayed', async () => {
    // clerk-js answers an offline request with nothing: a new address with no id, a send that
    // leaves the code's expiry where it was, and an update or removal that changes nothing.
    const held = {
      ...NEW,
      verification: { status: 'unverified', expireAt: at(0) },
      prepareVerification: vi.fn().mockResolvedValue(null),
    };
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    m.begin.mockResolvedValueOnce({ ...NEW, id: undefined });
    await act(async () => result.current.view.onSendCode('k@example.com'));
    account().emailAddresses.push(held);
    m.begin.mockResolvedValueOnce(held);
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.step).toBe('enter');

    held.verification.expireAt = at(1000);
    m.begin.mockImplementationOnce(async () => {
      held.verification.expireAt = at(2000);
      return held;
    });
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.step).toBe('code');
    await act(async () => result.current.view.onResend());
    m.complete.mockResolvedValueOnce({ email: held.emailAddress, old: { kind: 'removed' } });
    await act(async () => result.current.view.onVerify('123456'));
    expect(result.current.step).toBe('code');

    // The primary moved, but the removal answered with nothing: the old address is still there.
    m.complete.mockImplementationOnce(async (_user: unknown, address: { id: string }) => {
      account().primaryEmailAddressId = address.id;
      return { email: held.emailAddress, old: { kind: 'removed' } };
    });
    await act(async () => result.current.view.onVerify('123456'));
    expect(result.current.step).toBe('done');
    expect(result.current.view.old).toMatchObject({ kind: 'remove_failed', addressId: OLD.id });
    m.remove.mockResolvedValueOnce({ kind: 'removed' });
    await act(async () => result.current.view.onRetryRemove());
    expect(result.current.view.old).toMatchObject({ kind: 'remove_failed', addressId: OLD.id });

    expect(m.toast.mock.calls.map(([t]) => t)).toEqual([
      { title: 'We couldn’t send a code to that address.', tone: 'bad' },
      { title: 'We couldn’t send a code to that address.', tone: 'bad' },
      { title: 'We couldn’t send a new code.', tone: 'bad' },
      // The code was right; what failed is the check that the change landed. The next try lands it.
      {
        title: 'We couldn’t check that went through. Check your connection and try again.',
        tone: 'bad',
      },
    ]);
  });

  it('a new address whose send answered nothing (offline) gets no code step', async () => {
    // Core's begin resolved: the address was created, but the send came back empty, no expiry.
    m.begin.mockResolvedValueOnce({
      ...NEW,
      verification: { status: 'unverified', expireAt: null },
    });
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.step).toBe('enter');
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t send a code to that address.',
      tone: 'bad',
    });
  });

  it('an address already verified whose change didn’t land says so, not that a code failed, and a retry lands it', async () => {
    const verifiedNew = { ...NEW, verification: { status: 'verified' } };
    m.begin.mockResolvedValue(verifiedNew);
    m.complete.mockResolvedValueOnce({ email: NEW.emailAddress, old: { kind: 'none' } });
    const { result } = renderHook(() => useChangeEmail());
    act(() => result.current.start());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'We couldn’t check that went through. Check your connection and try again.',
      tone: 'bad',
    });
    expect(result.current.step).toBe('enter');
    m.complete.mockImplementationOnce(landed({ kind: 'removed' }));
    await act(async () => result.current.view.onSendCode('k@example.com'));
    expect(result.current.step).toBe('done');
  });

  it('says the change worked when it did, even if the reload after throws', async () => {
    account().reload.mockRejectedValue(new TypeError('Failed to fetch'));
    m.begin.mockResolvedValue(NEW);
    m.complete.mockImplementation(landed({ kind: 'remove_failed', addressId: 'e1', message: 'x' }));
    m.remove.mockImplementation(removed);
    const { result } = renderHook(() => useChangeEmail());
    await act(async () => result.current.view.onSendCode('k@example.com'));
    await act(async () => result.current.view.onVerify('123456'));
    expect(result.current.step).toBe('done');
    await act(async () => result.current.view.onRetryRemove());
    expect(result.current.view.old).toEqual({ kind: 'removed' });
    expect(m.toast).not.toHaveBeenCalled();
  });
});
