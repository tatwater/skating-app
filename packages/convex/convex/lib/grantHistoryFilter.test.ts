import { describe, expect, test } from 'vitest';
import { LEDGER_RECORD_ACTIONS, withoutHiddenGrantRows } from './grantHolders';

const rows = [
  { action: 'hide' },
  { action: 'grant_ledger_editor' },
  { action: 'add_invoice' },
  { action: 'set_rate' },
];
const moderator = { role: 'moderator', canEditLedger: undefined, deletionRequestedAt: undefined };
const admin = { role: 'admin', canEditLedger: undefined, deletionRequestedAt: undefined };
const holder = { role: 'admin', canEditLedger: true, deletionRequestedAt: undefined };
const leaving = { role: 'admin', canEditLedger: true, deletionRequestedAt: 1 };

describe("a history's grant and ledger rows", () => {
  test('a moderator sees neither the grants nor the record (dollars never reach a moderator)', () => {
    expect(withoutHiddenGrantRows(moderator as never, rows).map((r) => r.action)).toEqual(['hide']);
  });

  test('an admin without the grant sees the record and its authors, not the grants', () => {
    expect(withoutHiddenGrantRows(admin as never, rows).map((r) => r.action)).toEqual([
      'hide',
      'add_invoice',
      'set_rate',
    ]);
  });

  test('a holder sees everything; one on the way out loses only the grants', () => {
    expect(withoutHiddenGrantRows(holder as never, rows)).toEqual(rows);
    expect(withoutHiddenGrantRows(leaving as never, rows).map((r) => r.action)).toEqual([
      'hide',
      'add_invoice',
      'set_rate',
    ]);
  });

  test('each grant’s rows are its own holders’ to read: one grant never shows the other’s (D425)', () => {
    const grants = [
      { action: 'grant_ledger_editor' },
      { action: 'revoke_ledger_editor' },
      { action: 'grant_expensive_runs' },
      { action: 'revoke_expensive_runs' },
    ];
    const runner = { role: 'admin', canRunExpensive: true, deletionRequestedAt: undefined };
    const both = { ...runner, canEditLedger: true };
    expect(withoutHiddenGrantRows(runner as never, grants).map((r) => r.action)).toEqual([
      'grant_expensive_runs',
      'revoke_expensive_runs',
    ]);
    expect(withoutHiddenGrantRows(holder as never, grants).map((r) => r.action)).toEqual([
      'grant_ledger_editor',
      'revoke_ledger_editor',
    ]);
    expect(withoutHiddenGrantRows(both as never, grants)).toEqual(grants);
    expect(withoutHiddenGrantRows(admin as never, grants)).toEqual([]);
    expect(withoutHiddenGrantRows({ ...both, deletionRequestedAt: 1 } as never, grants)).toEqual(
      [],
    );
  });

  test('every ledger record verb is filtered', () => {
    expect([...LEDGER_RECORD_ACTIONS].sort()).toEqual(
      [
        'add_invoice',
        'change_invoice',
        'delete_invoice',
        'restore_invoice',
        'set_rate',
        'withdraw_rate',
        'note_rate',
      ].sort(),
    );
    const all = [...LEDGER_RECORD_ACTIONS].map((action) => ({ action }));
    expect(withoutHiddenGrantRows(moderator as never, all)).toEqual([]);
  });
});
