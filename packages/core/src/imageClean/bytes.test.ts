/**
 * **One call's accounts** (`bytes.ts`): what `charge`, `release`, `spend` and `metered` count, and
 * the small readers whose edge cases no format's tests reach.
 */

import { describe, expect, it } from 'vitest';
import {
  account,
  alloc,
  charge,
  latin1,
  MEMORY_BUDGET,
  malformed,
  metered,
  release,
  sameBytes,
  sameFolded,
  spend,
  startsWith,
  startsWithFolded,
  TooLarge,
  verdict,
  WORK_BUDGET,
} from './bytes';
import { rebuildIcc } from './icc';
import { makeIcc, makeToken } from './testing/plant';

const refusalOf = (f: () => void): string | null => {
  try {
    f();
    return null;
  } catch (err) {
    return err instanceof TooLarge ? err.where : 'not a TooLarge';
  }
};

describe('the memory account', () => {
  it('counts what a call holds, from its input, and its peak', () => {
    metered(100, () => {
      expect(account.live).toBe(100);
      alloc(50);
      release(30);
      alloc(10);
    });
    expect(account).toMatchObject({ live: 130, peak: 150, charged: 60, depth: 0 });
  });

  it('refuses the byte past the budget, and holds the budget itself', () => {
    expect(refusalOf(() => metered(0, () => charge(MEMORY_BUDGET)))).toBeNull();
    expect(refusalOf(() => metered(1, () => charge(MEMORY_BUDGET)))).toBe('past the memory budget');
    expect(account.live).toBe(1);
  });

  it('counts nothing outside a call, and a call inside a call is the same call', () => {
    metered(0, () => undefined);
    charge(MEMORY_BUDGET * 2);
    release(5);
    spend(WORK_BUDGET * 2);
    expect(account).toMatchObject({ live: 0, charged: 0, work: 0 });
    metered(10, () => {
      alloc(5);
      metered(1000, () => alloc(5));
      expect(account.live).toBe(20);
      expect(account.depth).toBe(1);
    });
  });
});

describe('the work account', () => {
  it('refuses past the budget, over every spend of the call', () => {
    expect(refusalOf(() => metered(0, () => spend(WORK_BUDGET)))).toBeNull();
    expect(
      refusalOf(() =>
        metered(0, () => {
          spend(WORK_BUDGET - 1);
          spend(2);
        }),
      ),
    ).toBe('past the work budget');
  });

  it('counts every byte of a profile a rebuild reads, and a rebuild past it is refused, not dropped', () => {
    const icc = makeIcc({ token: makeToken(7) });
    metered(0, () => rebuildIcc(icc));
    expect(account.work).toBe(icc.length);
    expect(
      refusalOf(() =>
        metered(0, () => {
          spend(WORK_BUDGET - icc.length + 1);
          rebuildIcc(icc);
        }),
      ),
    ).toBe('past the work budget');
  });

  it('starts over with each call', () => {
    metered(0, () => spend(WORK_BUDGET));
    expect(refusalOf(() => metered(0, () => spend(WORK_BUDGET)))).toBeNull();
  });
});

describe('a verdict', () => {
  it('is null on a pass, the rule on a refusal, and never a message from anything else', () => {
    expect(verdict(new Uint8Array(1), () => undefined)).toBeNull();
    expect(verdict(new Uint8Array(1), () => malformed('truncated'))).toBe('truncated');
    expect(
      verdict(new Uint8Array(1), () => {
        throw new RangeError('a message that could hold anything');
      }),
    ).toBe('unreadable');
  });
});

describe('the small readers', () => {
  it('startsWith is false before the start and past the end', () => {
    const b = Uint8Array.of(0x61, 0x62);
    expect(startsWith(b, -1, 'a')).toBe(false);
    expect(startsWith(b, 1, 'bc')).toBe(false);
    expect(startsWith(b, 0, 'ab')).toBe(true);
  });

  it('startsWithFolded folds ASCII letters only, and is false before the start and past the end', () => {
    const b = latin1('eXiF@[`{');
    expect(startsWithFolded(b, 0, 'Exif')).toBe(true);
    expect(startsWithFolded(b, 0, 'EXIF@[`{')).toBe(true);
    // `@` `[` `` ` `` `{` sit one bit from `` ` `` `{` `@` `[`: only letters fold.
    expect(startsWithFolded(b, 4, '`{@[')).toBe(false);
    expect(startsWithFolded(b, 4, '@[`{')).toBe(true);
    expect(startsWithFolded(b, -1, 'e')).toBe(false);
    expect(startsWithFolded(b, 6, 'abc')).toBe(false);
    expect(sameFolded('iCCP', 'ICCP')).toBe(true);
    // Every letter folds, A and Z included.
    expect(sameFolded('AZaz', 'azAZ')).toBe(true);
    expect(sameFolded('iCCP', 'ICC')).toBe(false);
    expect(sameFolded('ICC ', 'ICC\0')).toBe(false);
  });

  it('sameBytes compares lengths first', () => {
    expect(sameBytes(Uint8Array.of(1), Uint8Array.of(1, 2))).toBe(false);
    expect(sameBytes(Uint8Array.of(1, 2), Uint8Array.of(1, 3))).toBe(false);
    expect(sameBytes(Uint8Array.of(1, 2), Uint8Array.of(1, 2))).toBe(true);
  });
});
