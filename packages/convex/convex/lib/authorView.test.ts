import { describe, expect, test } from 'vitest';
import { photoOf } from './authorView';

const URL = 'https://img.clerk.com/kate';

describe('photoOf', () => {
  test('a live account’s photo, and no field at all without one', () => {
    expect(photoOf({ status: 'active', profileImageUrl: URL })).toEqual({ profileImageUrl: URL });
    expect(Object.keys(photoOf({ status: 'active' }))).toEqual([]);
  });

  test('never for an account that is deleted or has asked to be, even while the row holds one', () => {
    expect(photoOf({ status: 'deleted', profileImageUrl: URL })).toEqual({});
    expect(photoOf({ status: 'active', deletionRequestedAt: 1, profileImageUrl: URL })).toEqual({});
  });
});
