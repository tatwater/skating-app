import { describe, expect, it, vi } from 'vitest';
import {
  codeOf,
  codeWasSent,
  confirmByState,
  NotChanged,
  settle,
  UNCHECKED_WORDS,
  Unchecked,
} from './clerkState';

const at = (ms: number) => new Date(Date.UTC(2026, 11, 19) + ms);

describe('confirmByState', () => {
  it('passes when the change is on the account after the reload', async () => {
    let gone = false;
    const reload = vi.fn(async () => {
      gone = true;
    });
    await expect(confirmByState(reload, () => gone)).resolves.toBeUndefined();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('throws NotChanged when the call resolved and the account is as it was', async () => {
    const error = await confirmByState(
      async () => ({}),
      () => false,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotChanged);
    expect((error as Error).name).toBe('NotChanged');
  });

  it('a reload that throws, or no user to reload, judges by what the live user already holds', async () => {
    const down = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(confirmByState(down, () => true)).resolves.toBeUndefined();
    await expect(
      confirmByState(
        () => undefined,
        () => true,
      ),
    ).resolves.toBeUndefined();
    await expect(confirmByState(down, () => false)).rejects.toBeInstanceOf(NotChanged);
    await expect(settle(down)).resolves.toBeUndefined();
  });
});

describe('codeWasSent', () => {
  it('a fresh expiry is a send; the same or an older one is not', () => {
    expect(codeWasSent(at(0), { expireAt: at(1000) })).toBe(true);
    expect(codeWasSent(at(0), { expireAt: at(0) })).toBe(false);
    expect(codeWasSent(at(1000), { expireAt: at(0) })).toBe(false);
  });

  it('a first expiry is a send; one lost after a send is not', () => {
    expect(codeWasSent(null, { expireAt: at(0) })).toBe(true);
    expect(codeWasSent(undefined, { expireAt: at(0) })).toBe(true);
    expect(codeWasSent(at(0), { expireAt: null })).toBe(false);
    expect(codeWasSent(at(0), null)).toBe(false);
  });

  it('no expiry after the call, whatever was before, is no send: an offline prepare answers nothing', () => {
    expect(codeWasSent(null, { expireAt: null })).toBe(false);
    expect(codeWasSent(undefined, undefined)).toBe(false);
    expect(codeWasSent(null, null)).toBe(false);
    expect(codeWasSent(new Date(Number.NaN), { expireAt: new Date(Number.NaN) })).toBe(false);
  });

  it('an unreadable expiry before reads as none, so a real one after is a send', () => {
    expect(codeWasSent(new Date(Number.NaN), { expireAt: at(0) })).toBe(true);
  });
});

describe('codeOf', () => {
  it('reads the verification off a Clerk resource, and nothing off none', () => {
    const verification = { expireAt: at(0) };
    expect(codeOf({ verification })).toBe(verification);
    expect(codeOf({})).toBeUndefined();
    expect(codeOf(null)).toBeUndefined();
    expect(codeOf(undefined)).toBeUndefined();
  });
});

describe('Unchecked', () => {
  it('carries the after-a-right-code line, and is not a NotChanged', () => {
    const error = new Unchecked();
    expect(error.message).toBe(UNCHECKED_WORDS);
    expect(error.name).toBe('Unchecked');
    expect(error).not.toBeInstanceOf(NotChanged);
  });
});
