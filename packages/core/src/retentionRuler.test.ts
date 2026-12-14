import { describe, expect, test } from 'vitest';
import { ACCESS_ALERT_TTL_MS } from './accessAlert';
import { DATA_EXPORT_TTL_MS, DELETION_GRACE_MS } from './profile';
import { DEFAULT_BOUNTY_LIFETIME_MS } from './reputationConfig';
import { RETENTION_RULER, type RetentionKept, type RetentionRulerRow } from './retentionRuler';
import { INBOUND_LEDGER_KEEP_MS } from './supportEmail/inbound';

const rank = (k: RetentionKept) =>
  k.kind === 'duration' ? k.ms : k.kind === 'seasonEnd' ? Number.MAX_SAFE_INTEGER : Infinity;
const row = (id: string): RetentionRulerRow => {
  const r = RETENTION_RULER.find((x) => x.id === id);
  if (r === undefined) throw new Error(`no ruler row ${id}`);
  return r;
};

describe('the retention ruler', () => {
  test('each row once, shortest keep first, then the season’s end, then for good', () => {
    const ids = RETENTION_RULER.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const ranks = RETENTION_RULER.map((r) => rank(r.kept));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  test('core’s keeps are core’s constants', () => {
    expect(row('accountDeletions').kept).toEqual({ kind: 'duration', ms: DELETION_GRACE_MS });
    expect(row('dataExports').kept).toEqual({ kind: 'duration', ms: DATA_EXPORT_TTL_MS });
    expect(row('bounties').kept).toEqual({ kind: 'duration', ms: DEFAULT_BOUNTY_LIFETIME_MS });
    expect(row('accessAlerts').kept).toEqual({ kind: 'duration', ms: ACCESS_ALERT_TTL_MS });
    expect(row('supportEmailLedger')).toMatchObject({
      kept: { kind: 'duration', ms: INBOUND_LEDGER_KEEP_MS },
      fate: 'deletedForGood',
    });
  });

  test('only an account deletion erases a user; only the kept-for-good are never swept', () => {
    expect(RETENTION_RULER.filter((r) => r.fate === 'erasesUser').map((r) => r.id)).toEqual([
      'accountDeletions',
    ]);
    for (const r of RETENTION_RULER) {
      expect(r.fate === 'neverSwept').toBe(r.kept.kind === 'forGood');
    }
    expect(RETENTION_RULER.filter((r) => r.fate === 'markedExpired').map((r) => r.id)).toEqual([
      'bounties',
      'accessAlerts',
      'accessAlertsSeason',
    ]);
  });
});
