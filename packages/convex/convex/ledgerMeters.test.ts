/**
 * The Cost Ledger's meters' registered functions (B01-8f): the Resend count, R2's reading (inert
 * without its token; one level a day; nothing recorded and no secret logged on any failure), the Fly
 * meter at the pump's real flush (and a repeated flush), and the one-time Fly backfill (dry run, chain,
 * re-run refusal, `beforeMs` boundary, its worst page under the harness's limits).
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  FLY_BACKFILL_AFTER_LIVE,
  FLY_BACKFILL_DONE,
  FLY_BACKFILL_FUTURE,
  FLY_BACKFILL_PAGE,
  R2_READ_MAX_BYTES,
  R2_READ_TIMEOUT_MS,
  readR2StoredBytes,
} from './ledgerMeters';
import { FLY_PROVIDER, R2_PROVIDER, RESEND_PROVIDER } from './lib/apiMeter';
import { R2_GRAPHQL_URL, R2_METER_ENV } from './lib/r2Meter';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const D0 = Date.UTC(2026, 10, 20);
const SEASON = '2026-27';

const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

async function rows(t: T, provider: string) {
  return t.run(async (ctx) =>
    (
      await ctx.db
        .query('externalApiCalls')
        .withIndex('by_provider_day', (q) => q.eq('provider', provider))
        .collect()
    ).map(({ dayMs, calls, quantity, backfilled }) => ({ dayMs, calls, quantity, backfilled })),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recordResendSend', () => {
  test("one per call on the UTC day's resend row", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: D0 + 1 });
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: D0 + DAY - 1 });
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: D0 + DAY });
    expect(await rows(t, RESEND_PROVIDER)).toEqual([
      { dayMs: D0, calls: 2, quantity: undefined, backfilled: undefined },
      { dayMs: D0 + DAY, calls: 1, quantity: undefined, backfilled: undefined },
    ]);
  });
});

describe('recordResendSend: Resend’s own count', () => {
  const counts = (t: ReturnType<typeof convexTest>) =>
    t.run(async (ctx) =>
      (await ctx.db.query('externalApiCalls').collect()).map((r) => [
        r.calls,
        r.providerCount,
        r.providerCountAt,
      ]),
    );
  test('the newest reading of the day is kept, never an older one; a bad one is no reading', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.ledgerMeters.recordResendSend, {
      nowMs: D0 + 10,
      providerCount: 900,
    });
    // The billing period restarted: the newer, lower count wins.
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: D0 + 20, providerCount: 3 });
    // An answer read out of order is older: kept out.
    await t.mutation(internal.ledgerMeters.recordResendSend, {
      nowMs: D0 + 15,
      providerCount: 950,
    });
    for (const providerCount of [-1, 2.5]) {
      await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: D0 + 30, providerCount });
    }
    expect(await counts(t)).toEqual([[5, 3, D0 + 20]]);
  });
});

describe('recordR2Storage', () => {
  test('sets the day (a level), and a value that is not a byte count records nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const t = convexTest(schema, modules);
    await t.mutation(internal.ledgerMeters.recordR2Storage, { bytes: 10, nowMs: D0 + 1 });
    await t.mutation(internal.ledgerMeters.recordR2Storage, { bytes: 7, nowMs: D0 + 2 });
    for (const bytes of [-1, 2.5, Number.NaN]) {
      await t.mutation(internal.ledgerMeters.recordR2Storage, { bytes, nowMs: D0 + 3 });
    }
    expect(await rows(t, R2_PROVIDER)).toEqual([
      { dayMs: D0, calls: 2, quantity: 7, backfilled: undefined },
    ]);
  });
});

// ─── R2 ────────────────────────────────────────────────────────────────────────────────────────

const ACCOUNT = 'acct-0123456789abcdef';
const TOKEN = 'cf-token-SECRET-do-not-log';

/** An answer in Cloudflare's documented shape (`data.viewer.accounts[].r2StorageAdaptiveGroups[]`). */
function answer(groups: unknown[]): unknown {
  return { data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: groups }] } }, errors: null };
}
const group = (
  bucketName: string,
  datetime: string,
  payloadSize: number,
  metadataSize: number,
) => ({
  max: { payloadSize, metadataSize },
  dimensions: { bucketName, datetime },
});
const GOOD = answer([
  group('imagery', '2026-11-20T12:00:00Z', 5_000, 50),
  group('imagery', '2026-11-20T06:00:00Z', 4_000, 40),
  group('basemap', '2026-11-20T11:00:00Z', 900, 10),
]);

function jsonReply(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Every console line written, flattened to text, to prove no secret reaches one. */
function consoleText(): () => string {
  const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => undefined),
  );
  return () =>
    spies
      .flatMap((s) => s.mock.calls.flat())
      .map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a)))
      .join('\n');
}

describe('readR2Storage: inert without its token', () => {
  test.each([
    {},
    { [R2_METER_ENV.accountId]: ACCOUNT },
    { [R2_METER_ENV.token]: TOKEN },
    { [R2_METER_ENV.accountId]: ' ', [R2_METER_ENV.token]: TOKEN },
    { [R2_METER_ENV.accountId]: ACCOUNT, [R2_METER_ENV.token]: '' },
  ])('%o: no request, no row, no error, no log line', async (env) => {
    vi.stubEnv(R2_METER_ENV.accountId, undefined as unknown as string);
    vi.stubEnv(R2_METER_ENV.token, undefined as unknown as string);
    for (const [k, val] of Object.entries(env)) vi.stubEnv(k, val);
    const text = consoleText();
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    const t = convexTest(schema, modules);
    expect(await t.action(internal.ledgerMeters.readR2Storage, {})).toEqual({ recorded: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await rows(t, R2_PROVIDER)).toEqual([]);
    expect(text()).toBe('');
  });

  test("the metrics tick's fan-out schedules no read without it, and one with it", async () => {
    vi.stubEnv(R2_METER_ENV.accountId, undefined as unknown as string);
    vi.stubEnv(R2_METER_ENV.token, undefined as unknown as string);
    const t = convexTest(schema, modules);
    const pending = async () =>
      (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
        .filter((f) => f.state.kind === 'pending')
        .map((f) => f.name);
    await t.mutation(internal.analyticsRollup.runRollup, {});
    expect((await pending()).filter((n) => n.includes('readR2Storage'))).toEqual([]);
    vi.stubEnv(R2_METER_ENV.accountId, ACCOUNT);
    vi.stubEnv(R2_METER_ENV.token, TOKEN);
    await t.mutation(internal.analyticsRollup.runRollup, {});
    expect((await pending()).filter((n) => n.includes('readR2Storage'))).toHaveLength(1);
  });
});

describe('readR2Storage: with its token', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: D0 + DAY / 2 }); // a reading is its UTC day's
    vi.stubEnv(R2_METER_ENV.accountId, ACCOUNT);
    vi.stubEnv(R2_METER_ENV.token, TOKEN);
  });

  test("one request to Cloudflare's GraphQL with the token as a bearer; the newest level per bucket, summed, set for the day", async () => {
    const text = consoleText();
    const fetchImpl = vi.fn().mockImplementation(async () => jsonReply(GOOD));
    vi.stubGlobal('fetch', fetchImpl);
    const t = convexTest(schema, modules);
    expect(await t.action(internal.ledgerMeters.readR2Storage, {})).toEqual({ recorded: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(R2_GRAPHQL_URL);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    const sent = JSON.parse(String(init.body));
    expect(sent.variables.accountTag).toBe(ACCOUNT);
    expect(Date.parse(sent.variables.endDate) - Date.parse(sent.variables.startDate)).toBe(DAY);
    const day = Math.floor(Date.now() / DAY) * DAY;
    expect(await rows(t, R2_PROVIDER)).toEqual([
      { dayMs: day, calls: 1, quantity: 5_050 + 910, backfilled: undefined },
    ]);

    // A second reading the same day replaces the first: a level, never a sum.
    fetchImpl.mockImplementation(async () =>
      jsonReply(answer([group('imagery', '2026-11-20T18:00:00Z', 6_000, 0)])),
    );
    expect(await t.action(internal.ledgerMeters.readR2Storage, {})).toEqual({ recorded: true });
    expect((await rows(t, R2_PROVIDER))[0]).toMatchObject({ calls: 2, quantity: 6_000 });
    expect(text()).toBe('');
  });

  const failures: [string, () => Promise<Response>, string][] = [
    [
      'a refusal',
      async () => jsonReply({ errors: [{ message: `bad token for ${ACCOUNT}` }] }, 403),
      'refused (HTTP 403)',
    ],
    ['a server error', async () => jsonReply('oops', 502), 'refused (HTTP 502)'],
    ['garbage', async () => jsonReply('<html>not json</html>'), 'the answer was not JSON'],
    [
      'GraphQL errors',
      async () =>
        jsonReply({
          data: null,
          errors: [{ message: `not authorized for account ${ACCOUNT} ${TOKEN}` }],
        }),
      'Cloudflare answered with errors',
    ],
    [
      'a partial group',
      async () =>
        jsonReply(
          answer([
            {
              max: { payloadSize: 1 },
              dimensions: { bucketName: 'a', datetime: '2026-11-20T00:00:00Z' },
            },
          ]),
        ),
      'the answer was malformed or partial',
    ],
    ['no groups', async () => jsonReply(answer([])), 'the answer was malformed or partial'],
    [
      'a thrown fetch',
      async () => {
        throw new Error(`connect failed ${R2_GRAPHQL_URL} ${TOKEN}`);
      },
      'the request failed',
    ],
    [
      'an oversized answer',
      async () => jsonReply('x'.repeat(R2_READ_MAX_BYTES + 1)),
      'the answer was too large',
    ],
  ];

  test.each(failures)(
    '%s records nothing, throws nothing, and logs no secret',
    async (_n, reply, cause) => {
      const text = consoleText();
      vi.stubGlobal('fetch', vi.fn().mockImplementation(reply));
      const t = convexTest(schema, modules);
      const result = await t.action(internal.ledgerMeters.readR2Storage, {});
      expect(result).toEqual({ recorded: false, cause });
      expect(await rows(t, R2_PROVIDER)).toEqual([]);
      const logged = text();
      expect(logged).toContain(cause);
      expect(logged).not.toContain(TOKEN);
      expect(logged).not.toContain(ACCOUNT);
      expect(JSON.stringify(result)).not.toContain(TOKEN);
    },
  );
});

describe('readR2StoredBytes (the request itself)', () => {
  const config = { accountId: ACCOUNT, token: TOKEN };

  test('a request that hangs is given up at the timeout, once, with no retry', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        }),
    );
    const pending = readR2StoredBytes(config, D0, fetchImpl as unknown as typeof fetch);
    await vi.advanceTimersByTimeAsync(R2_READ_TIMEOUT_MS);
    expect(await pending).toEqual({ kind: 'failed', cause: 'timed out' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('a declared length past the cap is refused before the body is read', async () => {
    const res = new Response('{}', {
      headers: { 'content-length': String(R2_READ_MAX_BYTES + 1) },
    });
    const reading = await readR2StoredBytes(
      config,
      D0,
      (async () => res) as unknown as typeof fetch,
    );
    expect(reading).toEqual({ kind: 'failed', cause: 'the answer was too large' });
  });

  test('a body without a stream is read as text, and capped the same', async () => {
    const bodyless = (text: string) =>
      ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: null,
        text: async () => text,
      }) as unknown as Response;
    expect(
      await readR2StoredBytes(config, D0, (async () =>
        bodyless(JSON.stringify(GOOD))) as unknown as typeof fetch),
    ).toEqual({ kind: 'ok', bytes: 5_960 });
    expect(
      await readR2StoredBytes(config, D0, (async () =>
        bodyless('x'.repeat(R2_READ_MAX_BYTES + 1))) as unknown as typeof fetch),
    ).toEqual({ kind: 'failed', cause: 'the answer was too large' });
  });

  test('a body that breaks mid-read is a failed reading, not a throw', async () => {
    const broken = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        getReader: () => ({
          read: async () => {
            throw new Error('reset');
          },
          cancel: async () => undefined,
        }),
      },
    } as unknown as Response;
    expect(
      await readR2StoredBytes(config, D0, (async () => broken) as unknown as typeof fetch),
    ).toEqual({
      kind: 'failed',
      cause: 'the answer could not be read',
    });
  });
});

// ─── Fly ───────────────────────────────────────────────────────────────────────────────────────

async function granule(
  t: T,
  status: 'spawned' | 'landed' = 'spawned',
): Promise<Id<'imageryGranules'>> {
  return t.run((ctx) =>
    ctx.db.insert('imageryGranules', {
      granuleId: `g-${Math.random()}`,
      slot: 'slot',
      mission: 's2' as const,
      season: SEASON,
      capturedAt: '2026-10-05T15:30:00Z',
      status,
      attempts: 1,
      queuedAt: D0,
    }),
  );
}

type AttemptSeed = { settledAt?: number; machineMs?: number; verdict?: 'cutting' | 'landed' };

async function attempts(
  t: T,
  granuleRowId: Id<'imageryGranules'>,
  seeds: AttemptSeed[],
  error = '',
) {
  return t.run(async (ctx) => {
    const ids: Id<'imageryAttempts'>[] = [];
    for (const [i, s] of seeds.entries()) {
      ids.push(
        await ctx.db.insert('imageryAttempts', {
          granuleRowId,
          granuleId: 'g',
          season: SEASON,
          attempt: i + 1,
          machineName: `cut-g-r${i + 1}`,
          spawnedAt: (s.settledAt ?? D0) - 60_000,
          verdict: s.verdict ?? 'landed',
          log: 'none' as const,
          ...(error ? { error } : {}),
          ...(s.settledAt !== undefined ? { settledAt: s.settledAt } : {}),
          ...(s.machineMs !== undefined ? { machineMs: s.machineMs } : {}),
        }),
      );
    }
    return ids;
  });
}

describe("the Fly meter at the pump's flush", () => {
  test("a settle adds exactly its settled ms to today's fly row; a repeated settle adds nothing; a flush with none writes nothing", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(D0 + 3_600_000);
    const t = convexTest(schema, modules);
    const g1 = await granule(t);
    const g2 = await granule(t);
    const [a1] = await attempts(t, g1, [{ verdict: 'cutting' }]);
    const [a2] = await attempts(t, g2, [{ verdict: 'cutting' }]);
    const settle = {
      settled: [
        {
          id: g1,
          status: 'landed' as const,
          attempt: {
            id: a1 as Id<'imageryAttempts'>,
            verdict: 'landed' as const,
            machineMs: 61_000,
            machineMsFrom: 'fly' as const,
            log: 'none' as const,
          },
        },
        {
          id: g2,
          status: 'empty' as const,
          attempt: {
            id: a2 as Id<'imageryAttempts'>,
            verdict: 'empty' as const,
            machineMs: 4_000,
            machineMsFrom: 'cutter' as const,
            log: 'none' as const,
          },
        },
      ],
    };
    await t.mutation(internal.imageryLive.settleMany, settle);
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0, calls: 1, quantity: 65_000, backfilled: undefined },
    ]);
    // The pump retries the same settle: its rows are no longer spawned, so nothing more is counted.
    await t.mutation(internal.imageryLive.settleMany, settle);
    // A settle that closes no machine time (a requeue) touches no fly row.
    const g3 = await granule(t);
    await t.mutation(internal.imageryLive.settleMany, {
      settled: [{ id: g3, status: 'queued' as const }],
    });
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0, calls: 1, quantity: 65_000, backfilled: undefined },
    ]);
    const season = await t.run((ctx) =>
      ctx.db
        .query('imageryCounts')
        .withIndex('by_season', (q) => q.eq('season', SEASON))
        .unique(),
    );
    expect(season?.machineMs).toBe(65_000);
  });
});

describe('backfillFly', () => {
  const NOW = D0 + 10 * DAY;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  test("counts only time settled before beforeMs, on each settle day; dry writes nothing; a re-run is refused; the live meter's rows keep their own", async () => {
    const t = convexTest(schema, modules);
    const g = await granule(t, 'landed');
    const BEFORE = D0 + 5 * DAY + 1_000;
    await attempts(t, g, [
      { settledAt: D0 + 100, machineMs: 1_000.4 },
      { settledAt: D0 + DAY - 1, machineMs: 2_000 },
      { settledAt: D0 + DAY, machineMs: 3_000 },
      { settledAt: BEFORE - 1, machineMs: 4_000 }, // just inside
      { settledAt: BEFORE, machineMs: 50_000 }, // the live meter's: not counted here
      { settledAt: BEFORE + DAY, machineMs: 60_000 },
      { settledAt: D0 + 2 * DAY, machineMs: 0 }, // no time
      { settledAt: D0 + 2 * DAY }, // never measured
      { verdict: 'cutting', machineMs: 9_000 }, // not settled
    ]);
    // The live meter already counted the deploy day's flushes after BEFORE.
    await t.run((ctx) =>
      ctx.db.insert('externalApiCalls', {
        provider: FLY_PROVIDER,
        dayMs: D0 + 5 * DAY,
        calls: 3,
        weightedCalls: 0,
        quantity: 50_000,
        updatedAt: BEFORE,
      }),
    );

    const dry = await t.mutation(internal.ledgerMeters.backfillFly, {
      beforeMs: BEFORE,
      dryRun: true,
    });
    expect(dry).toEqual({
      read: 9,
      counted: 4,
      ms: 10_000,
      days: 3,
      done: true,
      refused: null,
      cursor: null,
    });
    expect((await rows(t, FLY_PROVIDER)).map((r) => r.backfilled)).toEqual([undefined]);

    const real = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: BEFORE });
    expect(real).toEqual(dry);
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0, calls: 0, quantity: 3_000, backfilled: 3_000 },
      { dayMs: D0 + DAY, calls: 0, quantity: 3_000, backfilled: 3_000 },
      { dayMs: D0 + 5 * DAY, calls: 3, quantity: 54_000, backfilled: 4_000 },
    ]);

    const before = await rows(t, FLY_PROVIDER);
    for (const dryRun of [false, true]) {
      expect(
        await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: BEFORE, dryRun }),
      ).toEqual({
        read: 0,
        counted: 0,
        ms: 0,
        days: 0,
        done: true,
        refused: FLY_BACKFILL_DONE,
        cursor: null,
      });
    }
    expect(await rows(t, FLY_PROVIDER)).toEqual(before);
  });

  test('a first pass that counts nothing still marks the run, so a second fresh run is refused', async () => {
    const t = convexTest(schema, modules);
    const g = await granule(t, 'landed');
    const BEFORE = D0 + 5 * DAY + 1_000;
    // Nothing countable before BEFORE: only the live meter's time and an unsettled cut.
    await attempts(t, g, [
      { settledAt: BEFORE + 1, machineMs: 7_000 },
      { verdict: 'cutting', machineMs: 9_000 },
    ]);
    const dry = await t.mutation(internal.ledgerMeters.backfillFly, {
      beforeMs: BEFORE,
      dryRun: true,
    });
    expect(dry.counted).toBe(0);
    expect(await rows(t, FLY_PROVIDER)).toEqual([]);
    const real = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: BEFORE });
    expect(real).toMatchObject({ counted: 0, ms: 0, refused: null, done: true });
    // The marker: a share of 0 on BEFORE's day, adding no time.
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0 + 5 * DAY, calls: 0, quantity: 0, backfilled: 0 },
    ]);
    const again = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: BEFORE });
    expect(again.refused).toBe(FLY_BACKFILL_DONE);
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0 + 5 * DAY, calls: 0, quantity: 0, backfilled: 0 },
    ]);
  });

  test('a beforeMs past now is refused: it would count what the live meter counts', async () => {
    const t = convexTest(schema, modules);
    const g = await granule(t, 'landed');
    await attempts(t, g, [{ settledAt: NOW - 1, machineMs: 1_000 }]);
    const pass = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: NOW + 60_000 });
    expect(pass.refused).toBe(FLY_BACKFILL_FUTURE);
    expect(await rows(t, FLY_PROVIDER)).toEqual([]);
  });

  test("a beforeMs on a later day than the live meter's first flush is refused: the time between would count twice", async () => {
    const t = convexTest(schema, modules);
    const g = await granule(t, 'landed');
    const DEPLOY = D0 + 5 * DAY + 1_000;
    await attempts(t, g, [
      { settledAt: DEPLOY - 1, machineMs: 1_000 }, // before the deploy: the backfill's
      { settledAt: DEPLOY + DAY, machineMs: 2_000 }, // after it: the live meter's
    ]);
    // The live meter flushed on the deploy's day and the next.
    await t.run(async (ctx) => {
      for (const [dayMs, quantity] of [
        [D0 + 5 * DAY, 500],
        [D0 + 6 * DAY, 2_000],
      ] as const) {
        await ctx.db.insert('externalApiCalls', {
          provider: FLY_PROVIDER,
          dayMs,
          calls: 1,
          weightedCalls: 0,
          quantity,
          updatedAt: dayMs + 1,
        });
      }
    });
    const before = await rows(t, FLY_PROVIDER);
    for (const dryRun of [false, true]) {
      expect(
        await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: NOW - 1, dryRun }),
      ).toMatchObject({ refused: FLY_BACKFILL_AFTER_LIVE, read: 0, counted: 0, done: true });
    }
    expect(await rows(t, FLY_PROVIDER)).toEqual(before);
    // The deploy's own time, on the live meter's first day, still runs: only the first attempt counts.
    const real = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs: DEPLOY });
    expect(real).toMatchObject({ refused: null, counted: 1, ms: 1_000 });
  });

  test('its worst page fits the transaction as a chained pass, the chain runs to the end, and a dry walk resumes by its cursor', async () => {
    vi.useRealTimers();
    const t = convexTest(schema, modules);
    const g = await granule(t, 'landed');
    // Pass 1 (fresh, behind the guard's read): a page all on one day. Pass 2 (chained, so no guard
    // read covers its day rows): the worst page — every attempt on its own day, each carrying a
    // full-length error. Pass 3: five more.
    const start = Date.UTC(2010, 0, 1);
    const seeds = [
      ...Array.from({ length: FLY_BACKFILL_PAGE }, () => ({ settledAt: start + 1, machineMs: 1 })),
      ...Array.from({ length: FLY_BACKFILL_PAGE + 5 }, (_, i) => ({
        settledAt: start + (i + 1) * DAY + 1,
        machineMs: 1_000,
      })),
    ];
    for (let i = 0; i < seeds.length; i += 1_000) {
      await attempts(t, g, seeds.slice(i, i + 1_000), 'e'.repeat(500));
    }
    const beforeMs = Date.now();

    const dry = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs, dryRun: true });
    expect(dry).toMatchObject({
      read: FLY_BACKFILL_PAGE,
      counted: FLY_BACKFILL_PAGE,
      days: 1,
      done: false,
    });
    const dry2 = await t.mutation(internal.ledgerMeters.backfillFly, {
      beforeMs,
      dryRun: true,
      cursor: dry.cursor,
    });
    expect(dry2).toMatchObject({ read: FLY_BACKFILL_PAGE, days: FLY_BACKFILL_PAGE, done: false });
    const dry3 = await t.mutation(internal.ledgerMeters.backfillFly, {
      beforeMs,
      dryRun: true,
      cursor: dry2.cursor,
    });
    expect(dry3).toMatchObject({ read: 5, counted: 5, done: true, cursor: null });
    expect(await rows(t, FLY_PROVIDER)).toEqual([]);

    const first = await t.mutation(internal.ledgerMeters.backfillFly, { beforeMs });
    expect(first).toMatchObject({ counted: FLY_BACKFILL_PAGE, days: 1, done: false });
    await t.finishAllScheduledFunctions(() => undefined);
    const failed = (
      await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
    ).filter((f) => f.state.kind !== 'success');
    expect(failed).toEqual([]);
    const all = await rows(t, FLY_PROVIDER);
    expect(all).toHaveLength(FLY_BACKFILL_PAGE + 6);
    expect(all[0]).toMatchObject({ quantity: FLY_BACKFILL_PAGE, backfilled: FLY_BACKFILL_PAGE });
    expect(all.slice(1).every((r) => r.quantity === 1_000 && r.backfilled === 1_000)).toBe(true);
  }, 240_000);
});
