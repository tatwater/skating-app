import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_CLAIM,
  CODE_STEP_WORDS,
  type CodeStep,
  codeStepSentence,
  NOTHING_CAME,
  settingsCodeOnItsWay,
} from './codeStepWords';

const STEPS = Object.keys(CODE_STEP_WORDS) as CodeStep[];

describe('the code steps’ words (D475)', () => {
  it('reads each sentence whole, around the address or number', () => {
    expect(codeStepSentence('sign-in', 'kate@example.com')).toBe(
      'If kate@example.com has a Gli account, a code is on its way.',
    );
    expect(codeStepSentence('sign-up', 'kate@example.com')).toBe(
      'If kate@example.com is new to Gli, a code is on its way.',
    );
    expect(codeStepSentence('sign-in-text', '0123')).toBe(
      'If the number ending in 0123 is on a Gli account, we’ve texted it a code.',
    );
  });

  it('says a code went out only on a condition, never as a fact', () => {
    for (const step of STEPS) {
      expect(codeStepSentence(step, 'x'), step).toMatch(/^If /);
      expect(NOTHING_CAME[step], step).not.toMatch(ACCOUNT_CLAIM);
    }
    const settings = settingsCodeOnItsWay('kate@example.com');
    expect(settings).toBe(
      'A code is on its way to kate@example.com, unless it’s already on another Gli account. It can take a minute.',
    );
    expect(settings).toMatch(/, unless /);
  });

  it.each([
    'That address belongs to another account.',
    'That email is already in use.',
    'That number is already registered.',
    'That username is taken.',
    'We sent a six-digit code to kate@example.com.',
    'We texted a code to the number ending in 0123.',
    'Enter the code we emailed to kate@example.com.',
    'Check the newest email from Gli.',
    'There’s no Gli account for that email.',
  ])('knows an account claim when it sees one: %s', (line) => {
    expect(line).toMatch(ACCOUNT_CLAIM);
  });
});
