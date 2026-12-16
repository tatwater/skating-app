/**
 * **The prompts for raising an image cap name only what exists** (B06-6). Every support email about
 * a cap on emailed images, near or full, ends with a prompt to paste into a coding assistant
 * (`SUPPORT_DAY_CAP_PROMPT`, `SUPPORT_ROOM_PROMPT`, in core's `supportEmail/images`). It names files
 * and constants by hand, so a rename would leave the prompt sending someone, months later, after a
 * name that's gone. This holds every path it gives to a file in the repo, and every constant it
 * names to an `export const` of one of those files (the settings file it names first, or another
 * it names, such as where the read budgets are worked out).
 *
 * In `@skating/guards`: it reads `plans/` and core's sources, which no Turbo input glob of core's own
 * test task would hash for this check (D236).
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SUPPORT_DAY_CAP_PROMPT, SUPPORT_ROOM_PROMPT } from '@skating/core';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

const PATH = /\b(?:apps|packages|plans)\/[\w./-]*\w\.\w+/g;
const CONSTANT = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;

describe.each([
  ['the day cap', SUPPORT_DAY_CAP_PROMPT],
  ['the room', SUPPORT_ROOM_PROMPT],
])('the prompt for raising %s', (_, prompt) => {
  const paths = [...prompt.matchAll(PATH)].map((m) => m[0]);
  const constants = [...new Set([...prompt.matchAll(CONSTANT)].map((m) => m[0]))];

  test('names a settings file and the decisions, each a file in the repo', () => {
    expect(paths).toContain('plans/01-decisions.md');
    expect(paths.length).toBeGreaterThanOrEqual(2);
    for (const path of paths) expect(existsSync(resolve(ROOT, path)), path).toBe(true);
  });

  test('names constants that a file it names exports, every one', () => {
    const sources = paths
      .filter((p) => p.endsWith('.ts'))
      .map((p) => readFileSync(resolve(ROOT, p), 'utf8'));
    expect(paths[0]).toBe('packages/core/src/supportEmail/images.ts');
    expect(constants.length).toBeGreaterThanOrEqual(3);
    for (const name of constants) {
      const exported = new RegExp(`^export const ${name}\\b`, 'm');
      expect(
        sources.some((text) => exported.test(text)),
        name,
      ).toBe(true);
    }
  });
});
