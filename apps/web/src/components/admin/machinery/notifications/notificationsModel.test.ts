import {
  NOTIFICATION_DAY_KEYS,
  NOTIFICATION_TYPES,
  NOTIFICATIONS_COUNTS,
  NOTIFICATIONS_JOBS,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { healthCron, settled } from '../health/healthFixtures';
import {
  DAY_MS,
  DAYS,
  DAYS_NEW,
  DIGEST_TICK,
  DROPPED_TICK,
  flushRun,
  NOW,
  QUEUE,
  QUEUE_BEHIND,
  TICKS,
  TODAY,
  TODAY_EMPTY,
  UNREPORTED_TICK,
  WAITING_TICK,
  ZONE,
} from './notificationsFixtures';
import {
  countLabels,
  countWord,
  cronCardOf,
  cronNoteOf,
  FLUSH_BEHIND_MS,
  headTilesOf,
  kindsOf,
  monthOf,
  runHeadlineOf,
  selectedTickOf,
  tagsOf,
  tickBadgeOf,
  tickDaysOf,
  tickFlowOf,
  tickHeadOf,
  tickRowOf,
  tickStatsOf,
  tickSubOf,
  tickTitleOf,
} from './notificationsModel';
import * as N from './notificationsWords';

const tile = (tiles: ReturnType<typeof headTilesOf>, key: string) => {
  const t = tiles.find((x) => x.key === key);
  if (t === undefined) throw new Error(`no tile ${key}`);
  return t;
};
const subText = (t: ReturnType<typeof tile>) => t.sub.map((p) => p.text).join(' · ');

describe('every count has words', () => {
  const keys = new Set<string>([
    ...NOTIFICATIONS_JOBS.flatMap((job) => NOTIFICATIONS_COUNTS[job].keys),
    ...NOTIFICATION_DAY_KEYS,
  ]);

  it('each key core reports, emailSkipped and unreported among them, has its own words', () => {
    expect(keys.has('emailSkipped')).toBe(true);
    expect(keys.has('unreported')).toBe(true);
    for (const key of keys) {
      const word = countWord(key);
      expect(word, key).toBeDefined();
      expect(word, key).not.toBe(key);
      expect(countLabels()[key], key).toBe(word?.toLowerCase());
    }
  });

  it('every notification type has a kind’s words', () => {
    for (const type of NOTIFICATION_TYPES) {
      expect(N.TYPE_WORDS[type].title).not.toBe('');
      expect(countWord(`written_${type}`)).toBe(`${N.TYPE_WORDS[type].title} written`);
    }
    expect(countWord('nope')).toBeUndefined();
    expect(countWord('written_nope')).toBeUndefined();
  });
});

describe('a tick, as its row says it', () => {
  it('its kinds, most first, ties in core’s order', () => {
    expect(kindsOf(DIGEST_TICK.counts).map((k) => k.type)).toEqual([
      'nearby_report_digest',
      'report_rated',
      'report_commented',
    ]);
    expect(kindsOf(null)).toEqual([]);
  });

  it('its title from its kinds, or what it did instead', () => {
    expect(tickTitleOf(DIGEST_TICK.counts)).toBe('Digest, helpful, comment');
    expect(tickTitleOf(DROPPED_TICK.counts)).toBe('Comment, dropped');
    expect(tickTitleOf({ expired: 2 })).toBe(N.TITLE_EXPIRED);
    expect(tickTitleOf({})).toBe(N.TITLE_NOTHING);
  });

  it('push when tickets went out, email when mail did, dropped when it only dropped', () => {
    expect(tagsOf(DIGEST_TICK.counts)).toEqual(['push', 'email']);
    expect(tagsOf(WAITING_TICK.counts)).toEqual(['push']);
    expect(tagsOf(DROPPED_TICK.counts)).toEqual(['dropped']);
    expect(tagsOf({ expired: 1 })).toEqual(['dropped']);
    expect(tagsOf({ written: 1 })).toEqual([]);
  });

  it('its counts in kind words; what never reported back apart, in amber', () => {
    expect(tickSubOf(DIGEST_TICK.counts)).toBe('4 written · 1 dropped · 1 phone retired');
    expect(tickSubOf({ written: 3, written_nearby_report_digest: 3 })).toBe('3 digests');
    expect(tickSubOf({ written: 1, written_nearby_report_digest: 1 })).toBe('1 digest');
    expect(tickSubOf({ expired: 2 })).toBe('2 expired');
    const row = tickRowOf(UNREPORTED_TICK, ZONE);
    expect(row.sub).toBe('3 favorite reports');
    expect(row.amber).toBe('1 never reported back');
    expect(row.time).toBe('12:31');
    expect(tickRowOf(DROPPED_TICK, ZONE).quiet).toBe(true);
    expect(tickRowOf(WAITING_TICK, ZONE).waiting).toBe(true);
  });

  it('a failed or cut-off tick says so on its row; an owed or unreported one never does', () => {
    expect(tickRowOf({ ...DIGEST_TICK, outcome: 'failed', counts: null }, ZONE).trouble).toBe(
      N.BADGE_FAILED,
    );
    expect(tickRowOf({ ...DIGEST_TICK, outcome: 'killed' }, ZONE).trouble).toBe(N.BADGE_CUT_OFF);
    expect(tickRowOf(DIGEST_TICK, ZONE).trouble).toBeNull();
    expect(tickRowOf(WAITING_TICK, ZONE).trouble).toBeNull();
    expect(tickRowOf(UNREPORTED_TICK, ZONE).trouble).toBeNull();
  });

  it('the list in the viewer’s days, newest first', () => {
    const days = tickDaysOf(TICKS, NOW, ZONE);
    expect(days.map((d) => d.label)).toEqual(['Today', 'Tue 13 Oct', 'Mon 12 Oct']);
    expect(days[0]?.rows).toHaveLength(4);
    expect(tickDaysOf([], NOW, ZONE)).toEqual([]);
  });

  it('the tick shown: the URL’s when listed, else the newest', () => {
    expect(selectedTickOf(TICKS, DIGEST_TICK.id)).toBe(DIGEST_TICK.id);
    expect(selectedTickOf(TICKS, 'gone')).toBe(WAITING_TICK.id);
    expect(selectedTickOf(TICKS, undefined)).toBe(WAITING_TICK.id);
    expect(selectedTickOf([], undefined)).toBeNull();
  });
});

describe('a tick’s badge (D387)', () => {
  it('what it did, then what it waits on or never heard back from', () => {
    expect(tickBadgeOf(DIGEST_TICK)).toEqual({
      text: 'Written · 1 phone retired',
      tone: 'default',
    });
    expect(tickBadgeOf(WAITING_TICK)).toEqual({
      text: 'Written · Waiting on receipts',
      tone: 'default',
    });
    expect(tickBadgeOf(UNREPORTED_TICK)).toEqual({
      text: 'Written · 1 never reported back',
      tone: 'warn',
    });
    expect(tickBadgeOf(DROPPED_TICK)).toEqual({ text: 'Dropped', tone: 'dim' });
    expect(tickBadgeOf(flushRun(NOW, { expired: 1 })).text).toBe('Expired');
    expect(tickBadgeOf(flushRun(NOW, {})).text).toBe(N.BADGE_QUIET);
    expect(
      tickBadgeOf(flushRun(NOW, { written: 1, batches: 1 }, { owed: 1, owedUntil: NOW })).text,
    ).toBe('Written · Waiting on delivery');
  });

  it('only a failed or cut-off tick is red', () => {
    expect(tickBadgeOf(flushRun(NOW, {}, { outcome: 'failed' }))).toEqual({
      text: N.BADGE_FAILED,
      tone: 'bad',
    });
    expect(tickBadgeOf(flushRun(NOW, {}, { outcome: 'killed' })).tone).toBe('bad');
  });

  it('an unreported delivery never turns an OK tick red, and an owed one never reads cut off', () => {
    fc.assert(
      fc.property(
        fc.record({
          written: fc.nat(50),
          dropped: fc.nat(5),
          expired: fc.nat(5),
          unreported: fc.nat(5),
          deadTokens: fc.nat(5),
          pushMessages: fc.nat(50),
        }),
        fc.nat(3),
        (counts, owed) => {
          const run = flushRun(NOW, counts, owed > 0 ? { owed, owedUntil: NOW } : {});
          const badge = tickBadgeOf(run);
          expect(badge.tone).not.toBe('bad');
          expect(badge.text).not.toMatch(/cut off|failed/i);
          if (counts.unreported > 0) expect(badge.tone).toBe('warn');
          for (const col of tickFlowOf(run, ZONE)) {
            for (const plate of col.plates) expect(plate.tone).not.toBe('bad');
          }
        },
      ),
    );
  });
});

describe('a tick’s detail', () => {
  it('its head: title, day and time, badge', () => {
    expect(tickHeadOf(DIGEST_TICK, NOW, ZONE)).toMatchObject({
      title: 'Digest, helpful, comment',
      when: 'Tue 13 Oct · 20:00',
    });
    expect(tickHeadOf(WAITING_TICK, NOW, ZONE).when).toBe('Today · 14:05');
  });

  it('its stats: written, the passes, the flush’s reads of its budget, batches', () => {
    const stats = tickStatsOf(DIGEST_TICK);
    expect(stats.map((s) => s.key)).toEqual(['written', 'flush', 'reads', 'batches']);
    expect(stats[0]).toMatchObject({ value: '4', sub: 'From 7 queue rows' });
    expect(stats[1]).toMatchObject({ value: '1', unit: 'pass', sub: N.ONE_PASS });
    expect(stats[2]).toMatchObject({ value: '41', unit: 'of 3,000' });
    const chained = tickStatsOf(flushRun(NOW, { written: 1, passes: 2 }));
    expect(chained.map((s) => s.key)).toEqual(['written', 'flush', 'batches']);
    expect(chained[1]).toMatchObject({ value: '3', unit: 'passes', sub: N.morePasses(2) });
    expect(tickStatsOf(flushRun(NOW, {}, { durationMs: 38 }))[1]?.sub).toBe('38 ms');
  });

  it('a run of several passes reads its total across them, the budget each pass’s', () => {
    const many = tickStatsOf(flushRun(NOW, { written: 900, reads: 6_000, passes: 2 }));
    expect(many.find((s) => s.key === 'reads')).toMatchObject({
      value: '6,000',
      unit: N.readsAcross(3),
      sub: N.perPassBudget(3_000),
    });
  });

  it('the re-check: the flush’s settled rows less what dropped; the retry’s tried less its failures', () => {
    const still = (counts: Record<string, number>) =>
      tickFlowOf(flushRun(NOW, counts), ZONE)[1]?.plates.find((p) => p.key === 'true')?.value;
    // The flush's fallback wrote one row and failed another: `rows` holds only the one it settled.
    expect(still({ rows: 1, written: 1, failed: 1 })).toBe('1');
    expect(still({ rows: 7, written: 4, dropped: 1 })).toBe('6');
    // The retry tried three, one failed again and one dropped.
    expect(still({ tried: 3, written: 1, dropped: 1, failed: 1 })).toBe('1');
  });

  it('end to end: due, re-check, inboxes, sent on, after 15 min', () => {
    const flow = tickFlowOf(DIGEST_TICK, ZONE);
    expect(flow.map((c) => c.label)).toEqual([
      'Due at 20:00',
      N.FLOW_RECHECK,
      N.FLOW_INBOXES,
      N.FLOW_SENT,
      N.FLOW_AFTER,
    ]);
    const plate = (col: number, key: string) => flow[col]?.plates.find((p) => p.key === key);
    expect(plate(0, 'due')?.lines?.at(-1)).toEqual({
      label: N.QUEUE_ROWS,
      value: '7',
      total: true,
    });
    expect(plate(1, 'true')?.value).toBe('6');
    expect(plate(1, 'dropped')).toMatchObject({ value: '1', tone: 'off' });
    expect(plate(2, 'written')).toMatchObject({ value: '4', tone: 'lit', sub: N.foldedSub(6, 4) });
    expect(plate(3, 'push')).toMatchObject({ value: '5', unit: 'tickets ok', sub: 'Of 5 sent' });
    expect(plate(3, 'email')?.sub).toBe(N.skippedSub(1));
    expect(plate(4, 'receipts')).toMatchObject({ value: '4', unit: 'ok', sub: 'Of 5 checked' });
    expect(plate(4, 'retired')).toMatchObject({ value: '1', unit: 'phone' });
    expect(plate(4, 'unreported')).toBeUndefined();
  });

  it('a tick still owed says when its receipts or its delivery are due', () => {
    const owed = tickFlowOf(WAITING_TICK, ZONE);
    expect(owed[4]?.plates[0]?.sub).toBe('Receipts due by 14:51');
    const undelivered = tickFlowOf(
      flushRun(NOW, { written: 1, batches: 1 }, { owed: 1, owedUntil: NOW + 31 * 60_000 }),
      ZONE,
    );
    expect(undelivered[3]?.plates[0]?.sub).toBe('Delivery due by 14:43');
    expect(undelivered[3]?.plates[1]?.sub).toBe('Delivery due by 14:43');
  });

  it('what never reported back, failures and expiries get their own plates', () => {
    const flow = tickFlowOf(
      flushRun(NOW, {
        rows: 5,
        written: 1,
        expired: 1,
        failed: 2,
        parked: 1,
        unreported: 1,
        pushErrors: 1,
        pushMessages: 2,
        emailFailed: 1,
        receiptErrors: 1,
        receiptsChecked: 1,
      }),
      ZONE,
    );
    const keys = flow.flatMap((c) => c.plates.map((p) => `${p.key}:${p.tone}`));
    expect(keys).toEqual(expect.arrayContaining(['expired:off', 'failed:warn', 'unreported:warn']));
    expect(flow[1]?.plates.find((p) => p.key === 'failed')?.sub).toBe(N.failedSub(1));
    expect(flow[3]?.plates[0]?.sub).toBe('Of 2 sent · 1 error');
    expect(flow[3]?.plates[1]?.sub).toBe('1 failed');
    expect(flow[4]?.plates[0]?.sub).toBe('Of 1 checked · 1 error');
    const nothing = tickFlowOf(flushRun(NOW, { written: 1 }), ZONE);
    expect(nothing[3]?.plates[0]?.sub).toBe(N.NOTHING_SENT);
    expect(nothing[4]?.plates[0]?.sub).toBe(N.NO_RECEIPTS);
  });

  it('the drawer’s outcome words', () => {
    expect(runHeadlineOf(UNREPORTED_TICK)).toBe('3 favorite reports · 1 never reported back');
    expect(runHeadlineOf({ outcome: 'ok', counts: { prompted: 2, scanned: 4 } })).toBe(
      '2 prompted',
    );
    expect(runHeadlineOf({ outcome: 'ok', counts: { tried: 3 } })).toBe('3 tried');
    expect(runHeadlineOf({ outcome: 'failed', counts: { written: 1 } })).toBeNull();
    expect(runHeadlineOf({ outcome: 'ok', counts: null })).toBeNull();
  });
});

describe('the head (N3)', () => {
  it('five tiles from the queue read and the day counter', () => {
    const tiles = headTilesOf({ queue: QUEUE, today: TODAY, days: DAYS });
    expect(tiles.map((t) => t.label)).toEqual([
      N.TILE_QUEUE,
      N.TILE_INBOXES,
      N.TILE_PUSH,
      N.TILE_EMAIL,
      N.TILE_PARKED,
    ]);
    expect(subText(tile(tiles, 'queue'))).toBe('1 settling · 3 wait for 8 pm');
    expect(tile(tiles, 'inboxes')).toMatchObject({ value: '5', unit: 'rows' });
    expect(subText(tile(tiles, 'inboxes'))).toBe('1 dropped at the re-check · 0 expired');
    expect(tile(tiles, 'push')).toMatchObject({ value: '7', unit: 'of 7 tickets ok' });
    expect(tile(tiles, 'push').sub.find((p) => p.tone === 'warn')?.text).toBe(
      '1 never reported back',
    );
    expect(tile(tiles, 'email')).toMatchObject({ value: '1', unit: 'sent' });
    expect(tile(tiles, 'parked')).toMatchObject({ value: '0', healthLink: true });
    expect(tile(tiles, 'inboxes').month).toMatch(/^Last 30 days · \d/);
    // Nothing about how people behave (N3).
    const all = JSON.stringify(tiles);
    expect(all).not.toMatch(/\bread\b|live phones|take email/i);
  });

  it('a read not in is a dash, never a zero; nothing counted today is zeros', () => {
    const none = headTilesOf({ queue: undefined, today: undefined, days: undefined });
    for (const t of none) {
      expect(t.value).toBe(N.UNKNOWN);
      expect(t.tone).toBe('dim');
    }
    const empty = headTilesOf({ queue: QUEUE, today: TODAY_EMPTY, days: DAYS });
    expect(tile(empty, 'inboxes').value).toBe('0');
    expect(subText(tile(empty, 'inboxes'))).toBe(N.NOTHING_YET_TODAY);
    expect(tile(empty, 'push').value).toBe('0');
  });

  it('due rows are amber only when the flush is behind; the queue past its cap is *100+*', () => {
    const behind = headTilesOf({ queue: QUEUE_BEHIND, today: TODAY, days: DAYS });
    expect(tile(behind, 'queue')).toMatchObject({ value: '100+', tone: 'warn' });
    expect(tile(behind, 'queue').sub[0]).toEqual({ text: N.dueBehind(96), tone: 'warn' });
    expect(tile(behind, 'parked')).toMatchObject({ value: '2', tone: 'warn' });
    expect(subText(tile(behind, 'parked'))).toBe('1 skate prompt');
    const fresh = headTilesOf({
      queue: { ...QUEUE, due: 2, nextAt: NOW - FLUSH_BEHIND_MS },
      today: TODAY,
      days: DAYS,
    });
    expect(tile(fresh, 'queue').sub[0]).toEqual({ text: N.due(2) });
    expect(tile(fresh, 'queue').tone).toBeUndefined();
    const quiet = headTilesOf({
      queue: { ...QUEUE, waiting: { n: 1, capped: false }, settling: 0, forDigest: 0 },
      today: TODAY,
      days: DAYS,
    });
    expect(tile(quiet, 'queue')).toMatchObject({ unit: 'row' });
    expect(subText(tile(quiet, 'queue'))).toBe(N.NOTHING_WAITING);
  });

  it('the last 30 days: a floor when the counter doesn’t reach back that far', () => {
    expect(monthOf('written', DAYS, TODAY)).toMatchObject({ floor: false });
    expect(monthOf('written', DAYS_NEW, TODAY)).toMatchObject({ floor: true });
    expect(monthOf('written', { days: [] }, TODAY_EMPTY)).toEqual({ total: 0, floor: true });
    expect(monthOf('written', undefined, TODAY)).toBeNull();
    const sum = DAYS.days.reduce((n, d) => n + (d.counts.written ?? 0), 0) + 5;
    expect(monthOf('written', DAYS, TODAY)?.total).toBe(sum);
    expect(DAYS.days[0]?.day).toBe(DAY_MS - 29 * 86_400_000);
  });
});

describe('the cron strip', () => {
  const cron = settled(
    healthCron('flush notification queue', {
      schedule: { every: 60_000 },
      record: 'sparse',
      inputs: { lastTickAt: NOW - 30_000, lastOutcome: 'ok' },
      lastOkAt: NOW - 30_000,
    }),
    NOW,
  );

  it('the flush’s quiet ticks kept hourly, and its last tick’s counts', () => {
    const note = cronNoteOf('flush notification queue', {
      newest: DIGEST_TICK,
      queue: QUEUE,
      today: TODAY,
    });
    expect(note).toBe(`${N.QUIET_HOURLY} · 4 written · 1 dropped · 1 phone retired`);
    const card = cronCardOf('flush notification queue', cron, note, NOW, ZONE);
    expect(card).toMatchObject({ label: 'Flush the queue', tab: 'Flush', state: 'ok' });
    expect(card.sub).toBe(`Every minute · ${note}`);
    // Its last tick was quiet, so its time is the hour's kept tick: *Within the hour*, not a clock.
    expect(card.when.text).toBe('Within the hour');
    // A tick that was a run keeps its clock.
    const ran = { ...cron, lastRun: { startedAt: NOW - 30_000, outcome: 'ok' as const } };
    expect(cronCardOf('flush notification queue', ran, note, NOW, ZONE).when.text).not.toBe(
      'Within the hour',
    );
    expect(
      cronNoteOf('flush notification queue', { newest: undefined, queue: QUEUE, today: TODAY }),
    ).toBe(N.QUIET_HOURLY);
  });

  it('the retry’s parked rows, the prompt sweep’s prompts today', () => {
    const at = { newest: undefined, queue: QUEUE_BEHIND, today: TODAY };
    expect(cronNoteOf('retry parked notifications', at)).toBe('2 parked');
    expect(cronNoteOf('prompt unreported skates', at)).toBe('2 prompted today, UTC');
    const none = { newest: undefined, queue: undefined, today: undefined };
    expect(cronNoteOf('retry parked notifications', none)).toBeNull();
    expect(cronNoteOf('prompt unreported skates', none)).toBeNull();
  });
});
