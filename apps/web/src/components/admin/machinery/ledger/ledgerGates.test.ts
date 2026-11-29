import { can, type UserRole } from '@skating/core';
import { describe, expect, test } from 'vitest';

import { ledgerAccessOf, seesDollars, writesLedger } from './ledgerGates';

const as = (role: UserRole | undefined, canEditLedger = false) =>
  ledgerAccessOf((capability) => can(role, capability, { canEditLedger }));

describe('ledgerAccessOf', () => {
  test('a moderator, a member and nobody see no dollar, even holding the grant', () => {
    for (const role of [undefined, 'member', 'moderator'] as const) {
      expect(as(role)).toBe('withheld');
      expect(as(role, true)).toBe('withheld');
    }
    expect(seesDollars('withheld')).toBe(false);
    expect(writesLedger('withheld')).toBe(false);
  });

  test('an admin reads; only one given ledger editing writes', () => {
    expect(as('admin')).toBe('read');
    expect(as('admin', true)).toBe('write');
    expect(seesDollars('read')).toBe(true);
    expect(writesLedger('read')).toBe(false);
    expect(writesLedger('write')).toBe(true);
  });
});
