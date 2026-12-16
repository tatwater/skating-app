/**
 * **What `cleanImage` answers for each way a cleaner or its verifier can fail**, and what it does
 * when one fails in a way no file should make it: a bug, or a runtime limit (a `RangeError` from an
 * allocation). Its own file, because it replaces the JPEG cleaner and verifier with ones that
 * misbehave on purpose.
 */

import { describe, expect, it, vi } from 'vitest';
import { CroppedContent, DataFault, Malformed, type Refusal, TooLarge, Unsupported } from './bytes';
import { MAX_CLEAN_GROWTH } from './index';
import { tinyJpeg } from './testing/attacks';

const behave = vi.hoisted(() => ({
  mode: 'throw' as 'throw' | 'grow' | 'retype' | 'refuse' | 'check' | 'pass',
  refusal: null as Refusal | null,
}));

vi.mock('./jpeg', async (real) => {
  const mod = await real<typeof import('./jpeg')>();
  return {
    ...mod,
    cleanJpeg: (b: Uint8Array) => {
      if (behave.mode === 'throw') throw new RangeError('Array buffer allocation failed');
      if (behave.mode === 'refuse') throw behave.refusal;
      const out = mod.cleanJpeg(b);
      if (behave.mode === 'grow') {
        return { ...out, bytes: new Uint8Array(b.length + MAX_CLEAN_GROWTH + 1) };
      }
      if (behave.mode === 'retype') return { ...out, bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47) };
      return out;
    },
    checkJpeg: (b: Uint8Array) => {
      if (behave.mode === 'check') throw behave.refusal;
      mod.checkJpeg(b);
    },
  };
});

const { cleanImage } = await import('./index');

describe('cleanImage when a cleaner misbehaves', () => {
  it('a throw that is not a refusal proves nothing', () => {
    behave.mode = 'throw';
    expect(cleanImage(tinyJpeg())).toEqual({
      ok: false,
      why: 'notProven',
      detail: 'image.internal',
    });
  });

  it('output much larger than its input proves nothing', () => {
    behave.mode = 'grow';
    expect(cleanImage(tinyJpeg())).toEqual({
      ok: false,
      why: 'notProven',
      detail: 'image.outputTooLarge',
    });
  });

  it('output of another type proves nothing', () => {
    behave.mode = 'retype';
    expect(cleanImage(tinyJpeg())).toEqual({
      ok: false,
      why: 'notProven',
      detail: 'image.typeChanged',
    });
  });
});

describe('cleanImage answers each refusal by who raised it', () => {
  const answer = (mode: 'refuse' | 'check', refusal: Refusal) => {
    behave.mode = mode;
    behave.refusal = refusal;
    return cleanImage(tinyJpeg());
  };

  // Each with the code of the rule it named.
  const no = (why: string, detail: string) => ({ ok: false, why, detail });

  it('from the cleaner: the kind of file, or its fault, or its size, or its crop', () => {
    expect(answer('refuse', new Unsupported('an animated PNG'))).toEqual(
      no('unsupported', 'png.animatedPng'),
    );
    expect(answer('refuse', new Malformed('truncated'))).toEqual(
      no('malformed', 'image.truncated'),
    );
    expect(answer('refuse', new DataFault('scan runs past the file'))).toEqual(
      no('malformed', 'jpeg.scanRunsPastTheFile'),
    );
    expect(answer('refuse', new TooLarge('past the work budget'))).toEqual(
      no('tooLarge', 'image.pastTheWorkBudget'),
    );
    expect(answer('refuse', new CroppedContent('a crop that hides picture'))).toEqual(
      no('croppedContent', 'heif.cropThatHidesPicture'),
    );
  });

  it('from the verifier: a fault in the bytes is malformed, a budget tooLarge, any other rule notProven', () => {
    expect(answer('check', new DataFault('deflate ran out'))).toEqual(
      no('malformed', 'zlib.deflateRanOut'),
    );
    expect(answer('check', new TooLarge('past the memory budget'))).toEqual(
      no('tooLarge', 'image.pastTheMemoryBudget'),
    );
    expect(answer('check', new Malformed('bytes after EOI'))).toEqual(
      no('notProven', 'jpeg.bytesAfterEoi'),
    );
    expect(answer('check', new Unsupported('not 8-bit'))).toEqual(no('notProven', 'jpeg.not8Bit'));
  });

  it('with neither failing, the file is kept', () => {
    behave.mode = 'pass';
    expect(cleanImage(tinyJpeg()).ok).toBe(true);
  });
});
