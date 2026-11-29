import { beforeEach, describe, expect, it, vi } from 'vitest';

const said = vi.hoisted(() => [] as { title: string; description?: string }[]);
vi.mock('@/components/admin/said', () => ({
  sayRefusal: (words: { title: string; description?: string }) => said.push(words),
}));

import { arrivalRole } from './arrivalRole';

const WORDS = { title: 'Nothing to draw', description: 'Your role can’t draw a bay.' };

describe('an arrival’s role check', () => {
  beforeEach(() => {
    said.length = 0;
  });

  it('waits, saying nothing, while the role is read', () => {
    expect(arrivalRole(undefined, WORDS)).toBe('wait');
    expect(said).toEqual([]);
  });

  it('takes the arrival when the viewer may, saying nothing', () => {
    expect(arrivalRole(true, WORDS)).toBe('take');
    expect(said).toEqual([]);
  });

  it('refuses it with the toast’s words when the viewer may not', () => {
    expect(arrivalRole(false, WORDS)).toBe('refused');
    expect(said).toEqual([WORDS]);
  });
});
