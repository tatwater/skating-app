import { describe, expect, it } from 'vitest';
import { clerkNameParts, joinNameParts, NO_NAME } from './signInName';

/** The name a sign-in hands over, kept in its two parts until a form takes it. */
describe('clerkNameParts', () => {
  it('reads the given and family name Clerk holds, each trimmed', () => {
    expect(clerkNameParts({ firstName: ' Kate ', lastName: 'Donovan ' })).toEqual({
      given: 'Kate',
      family: 'Donovan',
    });
  });

  it('is empty where Clerk holds nothing', () => {
    expect(clerkNameParts({ firstName: 'Kate', lastName: null })).toEqual({
      given: 'Kate',
      family: '',
    });
    expect(clerkNameParts({})).toEqual(NO_NAME);
    expect(clerkNameParts(null)).toEqual(NO_NAME);
    expect(clerkNameParts(undefined)).toEqual(NO_NAME);
  });
});

describe('joinNameParts', () => {
  it('joins given then family, with no stray space for a missing part', () => {
    expect(joinNameParts({ given: 'Kate', family: 'Donovan' })).toBe('Kate Donovan');
    expect(joinNameParts({ given: 'Kate', family: '' })).toBe('Kate');
    expect(joinNameParts({ given: '', family: 'Donovan' })).toBe('Donovan');
    expect(joinNameParts(NO_NAME)).toBe('');
  });
});
