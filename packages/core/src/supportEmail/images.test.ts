import { describe, expect, it } from 'vitest';
import { IMAGE_DAY_MS } from '../emailImages';
import { MAX_IMAGE_BYTES } from '../imageClean';
import { MAX_DROPPED_ATTACHMENTS } from '../textCaps';
import {
  IMAGE_BYTES_PER_DAY,
  IMAGE_NEAR_SHARE,
  IMAGES_PER_DAY,
  IMAGES_PER_SENDER_DAY,
  MAX_KEPT_IMAGES,
  SUPPORT_DAY_CAP_PROMPT,
  SUPPORT_IMAGE_BYTES_MAX,
  SUPPORT_IMAGE_CAPS,
  SUPPORT_ROOM_PROMPT,
} from './images';

describe('SUPPORT_IMAGE_CAPS', () => {
  it('is support’s numbers by their role: five an email, the day’s brakes, the ceiling, ten described', () => {
    expect(SUPPORT_IMAGE_CAPS).toEqual({
      perMessage: MAX_KEPT_IMAGES,
      perSenderDay: IMAGES_PER_SENDER_DAY,
      perDay: IMAGES_PER_DAY,
      bytesPerDay: IMAGE_BYTES_PER_DAY,
      bytesMax: SUPPORT_IMAGE_BYTES_MAX,
      listed: MAX_DROPPED_ATTACHMENTS,
      nearShare: IMAGE_NEAR_SHARE,
    });
    expect(MAX_DROPPED_ATTACHMENTS).toBe(10);
    expect([MAX_KEPT_IMAGES, IMAGES_PER_SENDER_DAY, IMAGES_PER_DAY]).toEqual([5, 10, 50]);
    expect(IMAGE_BYTES_PER_DAY).toBe(100 * 1024 * 1024);
    expect(IMAGE_DAY_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('SUPPORT_IMAGE_BYTES_MAX', () => {
  it('is 5 GiB, sized for the Professional plan’s included file storage', () => {
    expect(SUPPORT_IMAGE_BYTES_MAX).toBe(5_368_709_120);
  });

  it('is past 2³², yet every sum against it is exact: a float, never 32-bit math', () => {
    expect(SUPPORT_IMAGE_BYTES_MAX).toBeGreaterThan(2 ** 32);
    // The total plus a file past the cap, and the day's bytes besides, all stay exact integers.
    const worst = SUPPORT_IMAGE_BYTES_MAX + MAX_IMAGE_BYTES + 100 * 1024 * 1024;
    expect(Number.isSafeInteger(worst)).toBe(true);
    expect(worst - MAX_IMAGE_BYTES).toBe(SUPPORT_IMAGE_BYTES_MAX + 100 * 1024 * 1024);
    // What 32-bit math would make of it: proof a `| 0` anywhere would break the check.
    expect(SUPPORT_IMAGE_BYTES_MAX | 0).not.toBe(SUPPORT_IMAGE_BYTES_MAX);
  });
});

describe('the prompts that end the cap emails', () => {
  it('say today’s numbers from the constants, leave the new ones blank, and name what moves', () => {
    expect(SUPPORT_DAY_CAP_PROMPT).toContain(
      'IMAGES_PER_DAY is 50 and IMAGE_BYTES_PER_DAY is 100 MiB',
    );
    expect(SUPPORT_DAY_CAP_PROMPT).toContain('to ___ images and ___ MiB');
    expect(SUPPORT_DAY_CAP_PROMPT).toContain('SUPPORT_IMAGE_BYTES_MAX (5 GiB) lasts');
    expect(SUPPORT_DAY_CAP_PROMPT).toContain(
      'CLAIM_READ_MAX and ATTACH_READ_MAX in packages/convex/convex/lib/supportEmailImages.ts',
    );
    expect(SUPPORT_DAY_CAP_PROMPT).toContain('the read-budget tests');
    expect(SUPPORT_ROOM_PROMPT).toContain('SUPPORT_IMAGE_BYTES_MAX is 5 GiB');
    expect(SUPPORT_ROOM_PROMPT).toContain('to ___ GiB');
    expect(SUPPORT_ROOM_PROMPT).toContain('IMAGE_BYTES_PER_DAY (100 MiB a day)');
    for (const prompt of [SUPPORT_DAY_CAP_PROMPT, SUPPORT_ROOM_PROMPT]) {
      expect(prompt).toContain('packages/core/src/supportEmail/images.ts');
      expect(prompt).toContain('the tests that pin');
      expect(prompt).toMatch(/the docs and comments that quote (them|it)/);
      expect(prompt).toContain('the decision in plans/01-decisions.md that records these caps');
      expect(prompt).toContain('IMAGE_NEAR_SHARE');
      expect(prompt).toContain('deploy to dev (never prod)');
      // An email never carries a decision number, a section mark or a phase token.
      expect(prompt).not.toMatch(/\bD\d+|§|\b[AB]\d{2}\b/);
    }
  });
});
