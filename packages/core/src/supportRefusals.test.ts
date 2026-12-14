import { describe, expect, it } from 'vitest';
import { SUPPORT_REFUSAL_CODES, SUPPORT_REFUSAL_MESSAGES } from './supportRefusals';

describe('what support says when it refuses a ticket (B06)', () => {
  it('has words for every code, and no words without a code', () => {
    expect(Object.keys(SUPPORT_REFUSAL_MESSAGES).sort()).toEqual([...SUPPORT_REFUSAL_CODES].sort());
    for (const code of SUPPORT_REFUSAL_CODES) {
      expect(SUPPORT_REFUSAL_MESSAGES[code].length).toBeGreaterThan(10);
    }
  });

  it('says the plan’s words over the hourly cap', () => {
    expect(SUPPORT_REFUSAL_MESSAGES.support_rate_limited).toBe(
      'You’ve sent a few already — give us a bit to catch up.',
    );
  });

  it('names each cap the way a person writes a number', () => {
    expect(SUPPORT_REFUSAL_MESSAGES.feedback_too_long).toContain('2,000 characters');
    expect(SUPPORT_REFUSAL_MESSAGES.support_too_long).toBe(
      'That’s a bit long — could you trim it to 5,000 characters?',
    );
  });

  it('never says anything about the ice', () => {
    for (const words of Object.values(SUPPORT_REFUSAL_MESSAGES)) {
      expect(words).not.toMatch(/\b(ice|safe|skate)/i);
    }
  });
});
