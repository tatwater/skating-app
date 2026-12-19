import { ClerkRuntimeError } from '@clerk/shared/error';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as unknown,
  toast: vi.fn(),
  supported: true,
  confirmations: 0,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  // Clerk's reverification: a call refused for want of a fresh session opens "confirm it's you", and
  // once that's done runs the same call again. Here it confirms at once.
  useReverification:
    <A extends unknown[], R>(fetcher: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        return await fetcher(...args);
      } catch (error) {
        if ((error as typeof REVERIFY | null)?.clerk_error?.reason !== 'reverification-error') {
          throw error;
        }
        m.confirmations += 1;
        return fetcher(...args);
      }
    },
}));
vi.mock('../auth/passkeySupport', () => ({ usePasskeySupport: () => m.supported }));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

import { addFailureWords, stepBack, usePasskeys } from './usePasskeys';

/** The shape of Clerk's refusal for a session past the reverification window. */
const REVERIFY = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
const cancelled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });
const coded = (code: string) => Object.assign(new Error(`${code}: kate@example.org`), { code });

function passkey(id: string) {
  return {
    id,
    name: 'iCloud Keychain',
    createdAt: new Date(Date.UTC(2026, 9, 14)),
    lastUsedAt: null as Date | null,
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  };
}

let pk: ReturnType<typeof passkey>;
let user: {
  passkeys: unknown[];
  createPasskey: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();
  m.confirmations = 0;
  m.supported = true;
  pk = passkey('pk_1');
  pk.lastUsedAt = new Date(Date.UTC(2026, 11, 2));
  user = {
    passkeys: [pk],
    createPasskey: vi.fn(async () => ({})),
    reload: vi.fn(async () => ({})),
  };
  m.user = user;
});

describe('usePasskeys', () => {
  it('lists the account’s passkeys as plain rows', () => {
    const { result } = renderHook(() => usePasskeys());
    expect(result.current.passkeys).toEqual([
      {
        id: 'pk_1',
        name: 'iCloud Keychain',
        createdAt: Date.UTC(2026, 9, 14),
        lastUsedAt: Date.UTC(2026, 11, 2),
      },
    ]);
    expect(result.current.supported).toBe(true);
  });

  it('adds one, reloads the account, and says so', async () => {
    const { result } = renderHook(() => usePasskeys());
    await act(async () => result.current.onAdd());
    expect(user.createPasskey).toHaveBeenCalled();
    expect(user.reload).toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledWith({ title: 'Passkey added.' });
    expect(result.current.busy).toBeNull();
  });

  it('adds one once the person confirms it’s them, with one toast for the add', async () => {
    user.createPasskey.mockRejectedValueOnce(REVERIFY);
    const { result } = renderHook(() => usePasskeys());
    await act(async () => result.current.onAdd());
    expect(m.confirmations).toBe(1);
    expect(user.createPasskey).toHaveBeenCalledTimes(2);
    expect(user.reload).toHaveBeenCalledTimes(1);
    expect(m.toast).toHaveBeenCalledTimes(1);
    expect(m.toast).toHaveBeenCalledWith({ title: 'Passkey added.' });
    expect(result.current.busy).toBeNull();
  });

  it('says nothing when the person closes the browser’s sheet or Clerk’s check', async () => {
    for (const error of [coded('passkey_registration_cancelled'), cancelled()]) {
      user.createPasskey.mockRejectedValueOnce(error);
      const { result } = renderHook(() => usePasskeys());
      await act(async () => result.current.onAdd());
    }
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('says a refused add in a toast, in our words', async () => {
    user.createPasskey.mockRejectedValueOnce(coded('passkey_already_exists'));
    const { result } = renderHook(() => usePasskeys());
    await act(async () => result.current.onAdd());
    expect(m.toast).toHaveBeenCalledWith({
      title: 'This device already has a passkey for Gli.',
      tone: 'bad',
    });
  });

  it('renames and removes one, and says a failure in a toast', async () => {
    const { result } = renderHook(() => usePasskeys());
    let saved = false;
    await act(async () => {
      saved = await result.current.onRename('pk_1', 'Laptop');
    });
    expect(saved).toBe(true);
    expect(pk.update).toHaveBeenCalledWith({ name: 'Laptop' });

    await act(async () => {
      saved = await result.current.onRemove('pk_1');
    });
    expect(saved).toBe(true);
    expect(pk.delete).toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledWith({ title: 'Passkey removed.' });

    pk.update.mockRejectedValueOnce(coded('form_param_invalid'));
    pk.delete.mockRejectedValueOnce(coded('x'));
    await act(async () => {
      saved = await result.current.onRename('pk_1', 'Laptop');
    });
    expect(saved).toBe(false);
    await act(async () => {
      saved = await result.current.onRemove('pk_1');
    });
    expect(saved).toBe(false);
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t rename that passkey. Try again.',
      tone: 'bad',
    });
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t remove that passkey. Try again.',
      tone: 'bad',
    });
  });

  it('closing Clerk’s check on a rename or a remove says nothing', async () => {
    pk.update.mockRejectedValueOnce(cancelled());
    pk.delete.mockRejectedValueOnce(cancelled());
    const { result } = renderHook(() => usePasskeys());
    await act(async () => {
      await result.current.onRename('pk_1', 'Laptop');
      await result.current.onRemove('pk_1');
    });
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('does nothing for a passkey it doesn’t hold, or with no account', async () => {
    const { result } = renderHook(() => usePasskeys());
    let saved = true;
    await act(async () => {
      saved = await result.current.onRename('pk_x', 'Laptop');
    });
    expect(saved).toBe(false);
    await act(async () => {
      saved = await result.current.onRemove('pk_x');
    });
    expect(saved).toBe(false);
    m.user = null;
    const empty = renderHook(() => usePasskeys());
    expect(empty.result.current.passkeys).toEqual([]);
    await act(async () => empty.result.current.onAdd());
    expect(user.createPasskey).not.toHaveBeenCalled();
  });

  it('ignores a second press while one is working', async () => {
    let release: () => void = () => {};
    user.createPasskey.mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    const { result } = renderHook(() => usePasskeys());
    act(() => result.current.onAdd());
    expect(result.current.busy).toEqual({ kind: 'adding' });
    act(() => result.current.onAdd());
    let saved = true;
    await act(async () => {
      saved = await result.current.onRemove('pk_1');
    });
    expect(saved).toBe(false);
    await act(async () => {
      saved = await result.current.onRename('pk_1', 'x');
    });
    expect(saved).toBe(false);
    await act(async () => release());
    expect(user.createPasskey).toHaveBeenCalledOnce();
  });
});

describe('the words', () => {
  it('reads stepping back, and says a failed add in ours', () => {
    expect(stepBack(cancelled())).toBe(true);
    expect(stepBack(coded('passkey_registration_cancelled'))).toBe(true);
    expect(stepBack(coded('passkey_already_exists'))).toBe(false);
    expect(addFailureWords({ errors: [{ code: 'passkey_already_exists' }] })).toBe(
      'This device already has a passkey for Gli.',
    );
    expect(addFailureWords(null)).toBe('We couldn’t add a passkey. Try again in a moment.');
    expect(addFailureWords(new Error('kate@example.org'))).not.toContain('kate');
  });
});
