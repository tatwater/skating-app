import { describe, expect, test } from 'vitest';
import { R2_METER_ENV, R2_STORAGE_QUERY, r2MeterConfig, r2StoredBytesOf } from './r2Meter';

describe('the R2 meter is inert without its token', () => {
  test('both set', () => {
    expect(
      r2MeterConfig({ [R2_METER_ENV.accountId]: ' acct ', [R2_METER_ENV.token]: 'tok' }),
    ).toEqual({ accountId: 'acct', token: 'tok' });
  });

  test.each([
    {},
    { [R2_METER_ENV.accountId]: 'acct' },
    { [R2_METER_ENV.token]: 'tok' },
    { [R2_METER_ENV.accountId]: '  ', [R2_METER_ENV.token]: 'tok' },
  ])('missing or blank reads as off: %o', (env) => {
    expect(r2MeterConfig(env)).toBeNull();
  });
});

/** Cloudflare's documented shape: `data.viewer.accounts[].r2StorageAdaptiveGroups[]`. */
const answerOf = (groups: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: groups }] } },
  errors: null,
  ...extra,
});
const g = (
  bucketName: unknown,
  datetime: unknown,
  payloadSize: unknown,
  metadataSize: unknown,
) => ({
  max: { payloadSize, metadataSize },
  dimensions: { bucketName, datetime },
});

describe('r2StoredBytesOf', () => {
  test("each bucket's newest sample, payload plus metadata, summed across buckets", () => {
    expect(
      r2StoredBytesOf(
        answerOf([
          g('a', '2026-11-20T06:00:00Z', 100, 1),
          g('a', '2026-11-20T12:00:00Z', 200, 2), // newest of a
          g('b', '2026-11-20T09:00:00Z', 30, 0),
          g('a', '2026-11-20T03:00:00Z', 900, 9),
        ]),
      ),
    ).toBe(202 + 30);
  });

  test('a decimal-string size (a GraphQL uint64) reads as its number; an empty errors list is no error', () => {
    expect(
      r2StoredBytesOf(answerOf([g('a', '2026-11-20T00:00:00Z', '4096', '0')], { errors: [] })),
    ).toBe(4096);
  });

  test.each([
    ['not an object', 'nope'],
    ['null', null],
    [
      'an errors entry',
      answerOf([g('a', '2026-11-20T00:00:00Z', 1, 1)], { errors: [{ message: 'x' }] }),
    ],
    ['errors not a list', answerOf([g('a', '2026-11-20T00:00:00Z', 1, 1)], { errors: 'x' })],
    ['no data', { errors: null }],
    ['no accounts', { data: { viewer: { accounts: [] } } }],
    ['two accounts', { data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: [] }, {}] } } }],
    ['groups not a list', { data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: {} }] } } }],
    ['no groups', answerOf([])],
    ['a negative size', answerOf([g('a', '2026-11-20T00:00:00Z', -1, 0)])],
    ['a fractional size', answerOf([g('a', '2026-11-20T00:00:00Z', 1.5, 0)])],
    ['a missing size', answerOf([g('a', '2026-11-20T00:00:00Z', 1, undefined)])],
    ['a non-numeric string size', answerOf([g('a', '2026-11-20T00:00:00Z', '1e3', 0)])],
    ['no bucket', answerOf([g('', '2026-11-20T00:00:00Z', 1, 0)])],
    ['a bucket not a string', answerOf([g(7, '2026-11-20T00:00:00Z', 1, 0)])],
    ['a bad datetime', answerOf([g('a', 'yesterday-ish', 1, 0)])],
    ['a datetime not a string', answerOf([g('a', 1, 1, 0)])],
    ['a group not an object', answerOf([g('a', '2026-11-20T00:00:00Z', 1, 0), 'x'])],
    [
      'a sum past the safe range',
      answerOf([
        g('a', '2026-11-20T00:00:00Z', Number.MAX_SAFE_INTEGER, 0),
        g('b', '2026-11-20T00:00:00Z', 2, 0),
      ]),
    ],
    [
      "the query's limit reached (may be cut short)",
      answerOf(Array.from({ length: 1000 }, (_, i) => g(`b${i}`, '2026-11-20T00:00:00Z', 1, 0))),
    ],
  ])('%s: nothing (all or nothing, never an undercount)', (_name, answer) => {
    expect(r2StoredBytesOf(answer)).toBeNull();
  });

  test("one under the query's limit still reads, and the query asks that limit", () => {
    expect(R2_STORAGE_QUERY).toContain('limit: 1000');
    expect(
      r2StoredBytesOf(
        answerOf(Array.from({ length: 999 }, (_, i) => g(`b${i}`, '2026-11-20T00:00:00Z', 1, 1))),
      ),
    ).toBe(1998);
  });
});
