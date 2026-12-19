import { describe, expect, it } from 'vitest';
import { SOCIAL_PROVIDERS, strategyOf } from './socialProviders';

/** The closed list of social sign-ins: each its own strategy and words, nothing doubled. */
describe('SOCIAL_PROVIDERS', () => {
  it('holds Google and Apple, each once, with its own Clerk strategy', () => {
    expect(SOCIAL_PROVIDERS.map((p) => p.id)).toEqual(['google', 'apple']);
    expect(strategyOf('google')).toBe('oauth_google');
    expect(strategyOf('apple')).toBe('oauth_apple');
    expect(new Set(SOCIAL_PROVIDERS.map((p) => p.strategy)).size).toBe(SOCIAL_PROVIDERS.length);
  });

  it('words each button the same on both cards, as both providers’ branding rules allow', () => {
    const words = Object.fromEntries(SOCIAL_PROVIDERS.map((p) => [p.id, p.words]));
    expect(words.google).toEqual({
      'sign-in': 'Continue with Google',
      'sign-up': 'Continue with Google',
    });
    expect(words.apple).toEqual({
      'sign-in': 'Continue with Apple',
      'sign-up': 'Continue with Apple',
    });
  });

  it('falls back to Google for an id the list has lost', () => {
    expect(strategyOf('gone' as 'google')).toBe('oauth_google');
  });
});
