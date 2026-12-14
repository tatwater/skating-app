import { describe, expect, test } from 'vitest';
import {
  EMAIL_AUTH_RESULTS,
  INBOUND_AUTOMATED,
  INBOUND_VIAS,
  SUPPORT_INBOUND_DROP_REASONS,
  SUPPORT_INBOUND_OUTCOMES,
  TICKET_ORIGINS,
} from './supportVocabulary';

describe('the email lane’s stored words', () => {
  const sets = {
    TICKET_ORIGINS,
    EMAIL_AUTH_RESULTS,
    INBOUND_VIAS,
    INBOUND_AUTOMATED,
    SUPPORT_INBOUND_OUTCOMES,
    SUPPORT_INBOUND_DROP_REASONS,
  };

  test.each(Object.entries(sets))('%s holds each value once, in ASCII', (_name, values) => {
    expect(new Set(values).size).toBe(values.length);
    for (const value of values) expect(value).toMatch(/^[A-Za-z]+$/);
  });

  test('an absent origin is read as the app, so the app is a stored origin', () => {
    expect(TICKET_ORIGINS).toContain('app');
  });

  test('every drop the ingest makes has a reason the ledger can store', () => {
    expect([...SUPPORT_INBOUND_DROP_REASONS].sort()).toEqual(
      [
        'automated',
        'badSender',
        'bulk',
        'empty',
        'fetchFailed',
        'globalCap',
        'ownDomain',
        'senderCap',
        'threadFull',
      ].sort(),
    );
    expect(SUPPORT_INBOUND_OUTCOMES).toEqual(['pending', 'ticket', 'threaded', 'dropped']);
  });
});
