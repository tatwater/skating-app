import { describe, expect, it } from 'vitest';
import { clearHandedFailure, handOffFailure, peekHandedFailure } from './authHandoff';

describe('authHandoff', () => {
  it('holds one word until it is cleared, and peeking leaves it', () => {
    expect(peekHandedFailure()).toBeNull();
    handOffFailure('sign_ups_closed');
    expect(peekHandedFailure()).toBe('sign_ups_closed');
    expect(peekHandedFailure()).toBe('sign_ups_closed');
    handOffFailure('sso_failed');
    expect(peekHandedFailure()).toBe('sso_failed');
    clearHandedFailure();
    expect(peekHandedFailure()).toBeNull();
  });
});
