import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearHandedFailure,
  HANDOFF_TTL_MS,
  handOffFailure,
  peekHandedFailure,
} from './authHandoff';
import { cardFromSearch, cardPath, ssoCallbackUrl } from './ssoPaths';

const T = 1_000_000;

beforeEach(clearHandedFailure);

describe('authHandoff', () => {
  it('holds one word for its card until it is cleared, and peeking leaves it', () => {
    expect(peekHandedFailure('sign-in', T)).toBeNull();
    handOffFailure('sign_ups_closed', 'sign-in', T);
    expect(peekHandedFailure('sign-in', T)).toBe('sign_ups_closed');
    expect(peekHandedFailure('sign-in', T + 1)).toBe('sign_ups_closed');
    handOffFailure('sso_failed', 'sign-in', T);
    expect(peekHandedFailure('sign-in', T)).toBe('sso_failed');
    clearHandedFailure();
    expect(peekHandedFailure('sign-in', T)).toBeNull();
  });

  it('is never shown on a card it was not for', () => {
    handOffFailure('sign_ups_closed', 'sign-up', T);
    expect(peekHandedFailure('sign-in', T)).toBeNull();
    expect(peekHandedFailure('sign-up', T)).toBe('sign_ups_closed');
  });

  it('waits for a card that takes half a minute to draw on a slow network', () => {
    handOffFailure('sso_failed', 'sign-in', T);
    expect(peekHandedFailure('sign-in', T + 30_000)).toBe('sso_failed');
  });

  it('is dropped once its trip is over, so a later card never shows it', () => {
    handOffFailure('sso_failed', 'sign-in', T);
    expect(peekHandedFailure('sign-in', T + HANDOFF_TTL_MS + 1)).toBeNull();
    expect(peekHandedFailure('sign-in', T)).toBeNull();
    handOffFailure('sso_failed', 'sign-in', T);
    expect(peekHandedFailure('sign-in', T - 1)).toBeNull();
  });
});

describe('ssoPaths', () => {
  it('names the card a trip started from, and nothing else', () => {
    expect(ssoCallbackUrl('sign-in')).toBe('/sso-callback');
    expect(ssoCallbackUrl('sign-up')).toBe('/sso-callback?from=sign-up');
    expect(cardFromSearch('sign-up')).toBe('sign-up');
    expect(cardFromSearch(undefined)).toBe('sign-in');
    expect(cardFromSearch('elsewhere')).toBe('sign-in');
    expect(cardPath('sign-up')).toBe('/sign-up');
    expect(cardPath('sign-in')).toBe('/sign-in');
  });
});
