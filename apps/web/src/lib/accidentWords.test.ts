import { ACCIDENT_MARK } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { ACCIDENT_WEB_WORDS, accidentMarkOf } from './accidentWords';

describe('the website’s own accident words', () => {
  it('marks a report someone went through on, and says nothing on any other', () => {
    expect(accidentMarkOf({ _id: 'r1', wentThrough: true })).toBe(ACCIDENT_MARK);
    expect(accidentMarkOf({ _id: 'r1' })).toBeNull();
  });

  it('never says ice is fine, never scolds and never counts', () => {
    const said = Object.values(ACCIDENT_WEB_WORDS).join(' ');
    expect(said).not.toMatch(/\bsafe\b|skateable|good to go|all clear|no accidents|!/i);
    expect(said).not.toMatch(/\bD\d{2,}\b|§/);
  });
});
