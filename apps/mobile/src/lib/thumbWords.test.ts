import { describe, expect, it } from 'vitest';
import { thumbWords } from './thumbWords';

describe('a thumb’s words', () => {
  it('shows how many found it helpful, and reads it out', () => {
    expect(thumbWords('helpful', 128)).toEqual({ face: '👍 128', label: 'Helpful, 128' });
    expect(thumbWords('helpful', 0)).toEqual({ face: '👍 0', label: 'Helpful, 0' });
  });

  it('never gives Not helpful a number, on the screen or read out', () => {
    for (const helpful of [0, 1, 128]) {
      const { face, label } = thumbWords('unhelpful', helpful);
      expect(label).toBe('Not helpful');
      expect(`${face}${label}`).not.toMatch(/\d/);
    }
  });
});
