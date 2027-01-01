import { describe, expect, it } from 'vitest';
import { ICE_TYPES, SIGHTINGS, SURFACE_TAGS } from './types';
import { thicknessWhereQuestion, whereQuestion } from './whereQuestion';

describe('the question each answer’s where asks', () => {
  it('reads as somebody would say it, for every word the form offers', () => {
    expect(SURFACE_TAGS.map((t) => whereQuestion('surfaceTags', t))).toEqual([
      'Where was it like glass?',
      'Where was it smooth?',
      'Where was it rough?',
      'Where was it bumpy?',
      'Where was the orange peel?',
      'Where was the rubble?',
      'Where was the surface cracked?',
      'Where was it snow-covered?',
      'Where was it drifted?',
      'Where was it slushy?',
      'Where was it wet?',
      'Where was the overflow?',
      'Where was the frozen chop?',
      'Where was it windswept?',
    ]);
    expect(ICE_TYPES.map((t) => whereQuestion('iceTypes', t))).toEqual([
      'Where was the black ice?',
      'Where was the snow ice?',
      'Where was the white ice?',
      'Where was the gray ice?',
      'Where was the shell ice?',
      'Where was the sandwich ice?',
      'Where was the crust ice?',
      'Where was the pack ice?',
      'Where was the plate ice?',
      'Where was the candled ice?',
    ]);
    expect(SIGHTINGS.map((t) => whereQuestion('sightings', t))).toEqual([
      'Where was the open water?',
      'Where was the skim ice?',
      'Where was it frozen over?',
      'Where was it snow-covered?',
    ]);
  });

  it('asks where else, of any place after the first', () => {
    expect(whereQuestion('surfaceTags', 'smooth', 2)).toBe('Where else was it smooth?');
    expect(whereQuestion('iceTypes', 'black_ice', 3)).toBe('Where else was the black ice?');
  });

  it('asks where they measured only of a number of their own', () => {
    const four = { method: 'measured', valueCm: 10 };
    expect(thicknessWhereQuestion(undefined, four)).toBe('Where did you measure?');
    expect(thicknessWhereQuestion('on_ice', four)).toBe('Where did you measure?');
    expect(thicknessWhereQuestion('shore', four)).toBe('Where did you measure?');
    for (const was of [
      thicknessWhereQuestion('secondhand', four),
      thicknessWhereQuestion('secondhand', { method: 'measured' }),
      thicknessWhereQuestion('on_ice', { ...four, method: 'told' }),
      thicknessWhereQuestion('on_ice', { method: 'estimated', supportable: false }),
      thicknessWhereQuestion('on_ice', { method: 'measured' }, true),
    ])
      expect(was).toBe('Where was that?');
  });
});
