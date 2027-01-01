import {
  d3Banned,
  HEALTH_FAMILIES,
  HEALTH_FAMILY_OF,
  HEALTH_HEARTBEAT_CELLS,
  type HealthWord,
  healthCounts,
  healthFamilyOf,
  healthVerdict,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { at } from '../crons/cronFixtures';
import { machineryCounts } from '../frame/healthFrame';
import { validateHealthSearch } from '../healthSearch';
import {
  EMPTY_LEDGER,
  FILLED_LEDGER,
  FILLED_RECORD,
  LEDGER_COMPUTED_AT,
  ledgerInvoice,
  ledgerTotalsOf,
} from '../ledger/ledgerFixtures';
import {
  HEALTH_RUNNABLE_JOBS,
  type HealthCronView,
  type HealthSummaryView,
} from '../machineryTypes';
import {
  BUSY_METERS,
  BUSY_SUMMARY,
  BUSY_WEEK,
  CAPPED_SUMMARY,
  HEALTH_DAY,
  HEALTH_NOW,
  healthCron,
  healthSummaryFixture,
  healthWeekFixture,
  LEDGER_LIMITS_ONLY,
  LEDGER_PRICES_ONLY,
  NO_TIER_SUMMARY,
  OK_SUMMARY,
  OK_WEEK,
  OPEN_METEO_HISTORY,
  OPEN_METEO_TODAY,
  onTimeCron,
  settled,
  summaryOf,
} from './healthFixtures';
import {
  ageParts,
  barsOf,
  compareNeedsALook,
  dayWordOf,
  familiesOf,
  type HealthPageInputs,
  healthPageOf,
  heartbeatsOf,
  laptopRunsOf,
  lastRunWords,
  lastTickOf,
  type NeedsALookRow,
  NO_TIER_KEY,
  needsALookOf,
  owedRowsOf,
  quotaDollarsOf,
  RELIEVED_BY,
  readingOf,
  relievedOf,
  rowLinkOf,
  runNowGate,
  splitColumns,
} from './healthModel';
import * as H from './healthWords';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ZONE = 'America/New_York';
const ALL = Object.keys(HEALTH_FAMILY_OF);

const inputs = (over: Partial<HealthPageInputs> = {}): HealthPageInputs => ({
  summary: BUSY_SUMMARY,
  week: BUSY_WEEK,
  meters: BUSY_METERS,
  openMeteoToday: OPEN_METEO_TODAY,
  openMeteoHistory: OPEN_METEO_HISTORY,
  now: HEALTH_NOW,
  timeZone: ZONE,
  ...over,
});

// ── Arbitraries: any cron in any state the rule reads ─────────────────────────────────────────

const cronArb = fc
  .record({
    job: fc.constantFrom(...ALL),
    quietMin: fc.integer({ min: 0, max: 4 * 24 * 60 }),
    ticked: fc.boolean(),
    outcome: fc.constantFrom('ok', 'worked', 'failed', 'killed'),
    failStreak: fc.integer({ min: 0, max: 6 }),
    failedAgoMin: fc.option(fc.integer({ min: 0, max: 3 * 24 * 60 }), { nil: null }),
    parked: fc.integer({ min: 0, max: 25 }),
    failing: fc.integer({ min: 0, max: 25 }),
    capped: fc.boolean(),
  })
  .map((r): HealthCronView => {
    const tick = HEALTH_NOW - r.quietMin * MIN;
    return onTimeCron(r.job, {
      inputs: r.ticked ? { lastTickAt: tick, lastOutcome: r.outcome as never } : {},
      facts: {
        failStreak: r.failStreak,
        lastFailedAt: r.failedAgoMin === null ? null : HEALTH_NOW - r.failedAgoMin * MIN,
        parked: r.parked,
        failing: r.failing,
      },
      capped: r.capped,
    });
  });

/** A summary of distinct crons (the registry names each once). */
const summaryArb = fc
  .uniqueArray(cronArb, { selector: (c) => c.job, maxLength: 30 })
  .map((crons) => summaryOf(crons));

/** A laptop run as the summary answers it (core's `runHealth`'s words), or none listed. */
const laptopArb = fc.option(
  fc.constantFrom<HealthWord>('ok', 'failed', 'running', 'stalled', 'late'),
  { nil: null },
);

/** A summary with its newest corpus and enrichment runs. */
const withLaptop = (
  summary: HealthSummaryView,
  corpus: HealthWord | null,
  enrichment: HealthWord | null,
): HealthSummaryView => ({
  ...summary,
  corpus:
    corpus === null
      ? null
      : { runId: 'r' as never, label: 'a07a', verdict: healthVerdict(corpus), at: at(13, 31) },
  enrichment:
    enrichment === null
      ? null
      : { runId: 'e' as never, label: 'Depth', verdict: healthVerdict(enrichment), at: at(9, 0) },
});

const laptopSummaryArb = fc
  .tuple(summaryArb, laptopArb, laptopArb)
  .map(([summary, corpus, enrichment]) => withLaptop(summary, corpus, enrichment));

describe('the counts (one number: the callouts, the rows, the frame)', () => {
  it('Needs a hand is every red row and Retrying on its own every amber one, laptop runs included — the frame’s count', () => {
    fc.assert(
      fc.property(laptopSummaryArb, fc.integer({ min: 0, max: 3 * 60 }), (summary, laterMin) => {
        // The page's clock runs ahead of the summary's answer: the count stays the answer's.
        const page = healthPageOf(inputs({ summary, now: HEALTH_NOW + laterMin * MIN }));
        const red = page.needsALook.filter((r) => r.verdict.tone === 'red').length;
        const amber = page.needsALook.filter((r) => r.verdict.tone === 'amber').length;
        expect(page.counts).toEqual({ needsHand: red, retrying: amber });
        // The callouts split exactly those rows by word.
        expect(page.callouts.red.reduce((n, p) => n + p.count, 0)).toBe(red);
        expect(page.callouts.amber.reduce((n, p) => n + p.count, 0)).toBe(amber);
        // Every row of *Needs a look* is red or amber; none is lost.
        expect(red + amber).toBe(page.needsALook.length);
        // The one count the rail badge, the Health lane and the Overview card draw.
        expect(page.counts).toEqual(machineryCounts(summary));
      }),
    );
  });

  it('a failed or stalled enrichment run needs a hand, a late one retries — on the page and in the frame', () => {
    for (const [word, counts] of [
      ['failed', { needsHand: 1, retrying: 0 }],
      ['stalled', { needsHand: 1, retrying: 0 }],
      ['late', { needsHand: 0, retrying: 1 }],
      ['running', { needsHand: 0, retrying: 0 }],
      ['ok', { needsHand: 0, retrying: 0 }],
    ] as const) {
      const summary = withLaptop(OK_SUMMARY, null, word);
      expect(machineryCounts(summary)).toEqual(counts);
      expect(healthPageOf(inputs({ summary, week: OK_WEEK })).counts).toEqual(counts);
    }
  });

  it('a stalled summer aerial stage needs a hand, opening its build: a row, a heartbeat, a job', () => {
    const summary = {
      ...OK_SUMMARY,
      aerial: {
        runId: 'run_tiles' as never,
        label: 'tiles naip-20261201',
        verdict: healthVerdict('stalled'),
        at: at(16, 10),
      },
    };
    const page = healthPageOf(inputs({ summary, week: OK_WEEK }));
    expect(page.counts).toEqual({ needsHand: 1, retrying: 0 });
    expect(page.counts).toEqual(machineryCounts(summary));
    expect(page.needsALook.find((r) => r.key === 'aerial')).toMatchObject({
      title: 'Summer aerial · tiles naip-20261201',
      link: { kind: 'page', family: 'onYourMachine', to: '/admin/machinery/aerial?run=run_tiles' },
    });
    expect(laptopRunsOf({ summary }).map((r) => r.key)).toContain('aerial');
    expect(
      laptopRunsOf({ summary: { ...OK_SUMMARY, aerial: null } }).map((r) => r.key),
    ).not.toContain('aerial');
  });

  it('a refused summer aerial build needs a hand, and says refused, never failed or slow (D370)', () => {
    const summary = {
      ...OK_SUMMARY,
      aerial: {
        runId: 'run_assemble' as never,
        label: 'assemble naip-20261201',
        verdict: healthVerdict('refused'),
        at: at(16, 4),
      },
    };
    const page = healthPageOf(inputs({ summary, week: OK_WEEK }));
    expect(page.counts).toEqual({ needsHand: 1, retrying: 0 });
    const row = page.needsALook.find((r) => r.key === 'aerial');
    expect(row?.verdict).toEqual({ word: 'refused', tone: 'red' });
    expect(JSON.stringify(row)).toContain('Refused');
    expect(JSON.stringify(row)).not.toMatch(/slower|Failed/);
  });

  it('a summer aerial build whose checks failed needs a hand, says so, and points at the report (D370)', () => {
    const summary = {
      ...OK_SUMMARY,
      aerial: {
        runId: 'run_verify' as never,
        label: 'verify naip-20261201',
        verdict: healthVerdict('checksFailed'),
        at: at(16, 4),
      },
    };
    const page = healthPageOf(inputs({ summary, week: OK_WEEK }));
    expect(page.counts).toEqual({ needsHand: 1, retrying: 0 });
    const row = page.needsALook.find((r) => r.key === 'aerial');
    expect(row?.verdict).toEqual({ word: 'checksFailed', tone: 'red' });
    expect(row?.detail).toMatch(/^Checks failed .* · the report is on the build page$/);
    expect(d3Banned(row?.detail ?? '')).toBeNull();
    expect(JSON.stringify(row)).not.toMatch(/slower|Refused/);
  });

  it('with no laptop runs, the callouts are core’s counts over the crons at the summary’s instant', () => {
    fc.assert(
      fc.property(summaryArb, (summary) => {
        const page = healthPageOf(inputs({ summary }));
        expect(page.counts).toEqual(healthCounts(summary.crons.map((c) => c.verdict)));
        expect(page.counts).toEqual(
          healthCounts(summary.crons.map((c) => readingOf(c, summary.answeredAt).verdict)),
        );
      }),
    );
  });

  it('the busy day: 4 need a hand (stalled, two failed, parked) and 3 retry on their own', () => {
    const page = healthPageOf(inputs());
    expect(page.counts).toEqual({ needsHand: 4, retrying: 3 });
    expect(page.callouts.red).toEqual([
      { word: 'stalled', count: 1 },
      { word: 'failed', count: 2 },
      { word: 'parked', count: 1 },
    ]);
    expect(page.callouts.amber).toEqual([
      { word: 'late', count: 1 },
      { word: 'retrying', count: 1 },
      { word: 'retried', count: 1 },
    ]);
  });

  it('all on time: nothing needs a look, and both callouts are empty', () => {
    const page = healthPageOf(inputs({ summary: OK_SUMMARY, week: OK_WEEK }));
    expect(page.needsALook).toEqual([]);
    expect(page.counts).toEqual({ needsHand: 0, retrying: 0 });
    expect(page.callouts).toEqual({ red: [], amber: [] });
  });
});

describe('the ordering (red first, then oldest first)', () => {
  it('is red before amber, then by when the trouble began, undated last', () => {
    fc.assert(
      fc.property(laptopSummaryArb, (summary) => {
        const rows = needsALookOf(inputs({ summary }));
        for (let i = 1; i < rows.length; i++) {
          const a = rows[i - 1] as NeedsALookRow;
          const b = rows[i] as NeedsALookRow;
          if (a.verdict.tone !== b.verdict.tone) {
            expect(a.verdict.tone).toBe('red');
            expect(b.verdict.tone).toBe('amber');
          } else if (a.since === null) {
            expect(b.since).toBeNull();
          } else if (b.since !== null) {
            expect(a.since).toBeLessThanOrEqual(b.since);
          }
        }
      }),
    );
  });

  it('the comparator is a total order (antisymmetric, ties by title)', () => {
    const row = (tone: 'red' | 'amber', since: number | null, title: string): NeedsALookRow => ({
      key: title,
      title,
      verdict: { tone, word: tone === 'red' ? 'failed' : 'late' },
      since,
      detail: '',
      link: { kind: 'drawer', job: title },
      runNow: null,
    });
    const arb = fc.tuple(
      fc.constantFrom('red', 'amber') as fc.Arbitrary<'red' | 'amber'>,
      fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
      fc.constantFrom('a', 'b', 'c'),
    );
    fc.assert(
      fc.property(arb, arb, ([t1, s1, n1], [t2, s2, n2]) => {
        const a = row(t1, s1, n1);
        const b = row(t2, s2, n2);
        expect(Math.sign(compareNeedsALook(a, b)) + Math.sign(compareNeedsALook(b, a))).toBe(0);
      }),
    );
  });

  it('the busy day reads as the board: red rows oldest first, then amber', () => {
    const rows = needsALookOf(inputs());
    expect(rows.map((r) => r.key)).toEqual([
      'enrichment',
      'sweep orphan photos',
      'corpus',
      'flush notification queue',
      'append daily weather archive',
      'prune forecast cache',
      'refresh nws alerts',
    ]);
  });
});

describe('a row’s words and where it goes', () => {
  const byKey = (key: string) => {
    const row = needsALookOf(inputs()).find((r) => r.key === key);
    if (row === undefined) throw new Error(key);
    return row;
  };

  it('a third failure in a row says so, with its error, and opens its Retention page', () => {
    const row = byKey('sweep orphan photos');
    expect(row.verdict).toEqual({ tone: 'red', word: 'failed' });
    expect(row.detail).toBe('Failed 3 times in a row · needs a person · Storage timed out');
    expect(row.link).toEqual({
      kind: 'page',
      family: 'retention',
      to: '/admin/machinery/retention?job=sweep+orphan+photos',
    });
    expect(row.runNow).toBeNull();
  });

  it('parked work names its count and carries Run now on the retry that relieves it', () => {
    const row = byKey('flush notification queue');
    expect(row.verdict.word).toBe('parked');
    expect(row.detail).toBe('2 parked · out of tries, needs a person');
    expect(row.runNow).toBe('retry parked notifications');
  });

  it('a late fixed-time cron says when it last ticked, and links its built page', () => {
    const row = byKey('append daily weather archive');
    expect(row.detail).toBe('Last tick Tue 13 03:00 · later than its schedule');
    expect(row.link).toEqual({
      kind: 'page',
      family: 'weather',
      to: '/admin/machinery/weather?job=append+daily+weather+archive',
    });
  });

  it('retrying and retried read as the cards do', () => {
    expect(byKey('refresh nws alerts').detail).toBe(
      'Failed once · it’ll try again on its own · The NWS had a server error (503)',
    );
    expect(byKey('prune forecast cache').detail).toBe('Failed at 11:58, fine since');
  });

  it('laptop runs: a stall and a failure, each to its page', () => {
    expect(byKey('corpus')).toMatchObject({
      title: 'Corpus · a07a-20261012',
      verdict: { word: 'stalled', tone: 'red' },
      detail: 'No word since 13:31 · check on your machine',
      link: { kind: 'page', to: '/admin/machinery/corpus?run=run_corpus_a07a' },
    });
    expect(byKey('enrichment')).toMatchObject({
      title: 'Enrichment · Depth load',
      verdict: { word: 'failed' },
      detail: 'Failed Sat 10 22:14 · a laptop run doesn’t retry itself',
      link: { kind: 'page', to: '/admin/machinery/enrichment?run=run_depth_sat' },
    });
  });

  it('Run now rides only a parked row: the same cron failing in its walk retries on its own', () => {
    const failing = onTimeCron('flush notification queue', {
      facts: { failStreak: 0, lastFailedAt: at(14, 0), parked: 0, failing: 3 },
    });
    const [row] = needsALookOf(inputs({ summary: summaryOf([failing]) }));
    expect(row?.verdict.word).toBe('retrying');
    expect(row?.runNow).toBeNull();
  });

  it('a capped count reads 20+', () => {
    const row = needsALookOf(inputs({ summary: CAPPED_SUMMARY }))[0];
    expect(row?.detail).toBe('20+ parked · out of tries, needs a person');
    expect(row?.runNow).toBe('retry parked body geometry');
  });

  it('the pump’s stopped Machines, when a read carries them (Ma25)', () => {
    const pump = onTimeCron('pump live satellite imagery', {
      facts: { failStreak: 1, lastFailedAt: at(14, 0), parked: 0, failing: 0 },
      inputs: { lastTickAt: at(14, 0), lastOutcome: 'failed' },
    });
    const rows = needsALookOf(inputs({ summary: summaryOf([pump]), stoppedMachines: 2 }));
    expect(rows[0]?.detail).toContain('2 stopped Machines waiting');
    expect(rows[0]?.link).toEqual({
      kind: 'page',
      family: 'imagery',
      to: '/admin/machinery/imagery?runs=pump',
    });
  });

  it('every built family’s cron links its page; every other cron opens the drawer', () => {
    for (const job of ALL) {
      const link = rowLinkOf(job);
      const built = [
        'weather',
        'imagery',
        'notifications',
        'rollovers',
        'analytics',
        'retention',
        'privacy',
        'lists',
        'people',
        'geometry',
        'lakeCams',
      ].includes(healthFamilyOf(job) as string);
      expect(link.kind).toBe(built ? 'page' : 'drawer');
    }
  });

  it('a Rollovers cron links its page with its runs drawer open on that cron', () => {
    expect(rowLinkOf('demote inactive bodies at the rollover')).toEqual({
      kind: 'page',
      family: 'rollovers',
      to: '/admin/machinery/rollovers?job=demote+inactive+bodies+at+the+rollover',
    });
  });

  it('a Notifications cron links its page with its runs open on that cron', () => {
    expect(rowLinkOf('retry parked notifications')).toEqual({
      kind: 'page',
      family: 'notifications',
      to: '/admin/machinery/notifications?job=retry+parked+notifications',
    });
  });

  it('an Analytics cron links its page with the cron selected', () => {
    expect(rowLinkOf('sweep water-body coverage')).toEqual({
      kind: 'page',
      family: 'analytics',
      to: '/admin/machinery/analytics?job=sweep+water-body+coverage',
    });
  });

  it('a Retention cron links its page with the cron selected', () => {
    expect(rowLinkOf('sweep orphan photos')).toEqual({
      kind: 'page',
      family: 'retention',
      to: '/admin/machinery/retention?job=sweep+orphan+photos',
    });
  });

  it('a drawer link is always one Health’s search keeps, so no row opens a dead drawer', () => {
    for (const job of ALL) {
      const link = rowLinkOf(job);
      if (link.kind === 'drawer') expect(validateHealthSearch({ job: link.job })).toEqual({ job });
      else expect(validateHealthSearch({ job })).toEqual({});
    }
  });

  it('no corpus or enrichment run listed is no row', () => {
    expect(laptopRunsOf(inputs({ summary: healthSummaryFixture() }))).toEqual([]);
  });

  it('a row’s tone is the summary’s answer, never a tick ahead of the frame', () => {
    // Two hours on, the append is further behind, but the page keeps the answer the frame counts.
    const later = needsALookOf(inputs({ now: HEALTH_NOW + 2 * HOUR }));
    const now = needsALookOf(inputs());
    expect(later.map((r) => [r.key, r.verdict])).toEqual(now.map((r) => [r.key, r.verdict]));
  });
});

describe('the family grouping', () => {
  it('every cron appears once, under its own family, in core’s order; On your machine first', () => {
    fc.assert(
      fc.property(laptopSummaryArb, (summary) => {
        const families = familiesOf(inputs({ summary }), laptopRunsOf(inputs({ summary })));
        const seen = families.flatMap((f) =>
          f.rows.filter(() => f.family !== 'onYourMachine').map((r) => [f.family, r.key] as const),
        );
        expect(seen.map(([, k]) => k).sort()).toEqual(summary.crons.map((c) => c.job).sort());
        for (const [family, key] of seen) expect(HEALTH_FAMILY_OF[key]).toBe(family);
        const order = families.map((f) => f.family).filter((f) => f !== 'onYourMachine');
        expect(order).toEqual(HEALTH_FAMILIES.filter((f) => order.includes(f)));
        if (families.some((f) => f.family === 'onYourMachine')) {
          expect(families[0]?.family).toBe('onYourMachine');
        }
      }),
    );
  });

  it('all 62 crons in twelve families; every family but Health’s own upkeep and Lake cams links a page', () => {
    const families = familiesOf(inputs(), laptopRunsOf(inputs()));
    expect(families).toHaveLength(13);
    // 62 crons, the two laptop runs, and the three by-hand passes the campaign owes.
    expect(families.reduce((n, f) => n + f.rows.length, 0)).toBe(62 + 2 + 3);
    expect(families.filter((f) => f.to !== null).map((f) => [f.family, f.to])).toEqual([
      ['weather', '/admin/machinery/weather'],
      ['imagery', '/admin/machinery/imagery'],
      ['notifications', '/admin/machinery/notifications'],
      ['rollovers', '/admin/machinery/rollovers'],
      ['analytics', '/admin/machinery/analytics'],
      ['retention', '/admin/machinery/retention'],
      ['privacy', '/admin/machinery/privacy'],
      ['lists', '/admin/machinery/lists'],
      ['people', '/admin/machinery/people'],
      ['geometry', '/admin/machinery/geometry'],
      ['lakeCams', '/admin/machinery/lake-cams'],
    ]);
    const corpus = families[0]?.rows[0];
    expect(corpus).toMatchObject({ schedule: 'By hand', lastAt: at(13, 31) });
  });

  it('a cron the summary doesn’t carry isn’t drawn, and a family left empty is dropped', () => {
    const families = familiesOf(
      inputs({ summary: summaryOf([onTimeCron('refresh nws alerts')]) }),
      [],
    );
    expect(families.map((f) => f.family)).toEqual(['weather']);
    expect(families[0]?.rows.map((r) => r.key)).toEqual(['refresh nws alerts']);
  });

  it('two columns keep the families’ order and split near the middle', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 15 }), { maxLength: 14 }), (sizes) => {
        const families = sizes.map((n, i) => ({ id: i, rows: Array.from({ length: n }) }));
        const [left, right] = splitColumns(families);
        expect([...left, ...right]).toEqual(families);
        const weight = (fs: typeof families) => fs.reduce((s, f) => s + f.rows.length + 2, 0);
        const total = weight(families);
        if (right.length > 0) expect(weight(left)).toBeGreaterThanOrEqual(total / 2);
        if (left.length > 1) expect(weight(left.slice(0, -1))).toBeLessThan(total / 2);
      }),
    );
  });
});

describe('the by-hand passes a campaign owes (On your machine)', () => {
  const owed = (
    passes: NonNullable<HealthSummaryView['owed']>['passes'],
  ): HealthSummaryView['owed'] => ({ runId: 'run_c' as never, passes });

  it('quiet rows under On your machine, after its runs, each opening the campaign’s page', () => {
    const families = familiesOf(inputs(), laptopRunsOf(inputs()));
    const machine = families[0];
    expect(machine?.family).toBe('onYourMachine');
    expect(machine?.rows.map((r) => [r.title, r.schedule, r.verdict.word, r.lastAt])).toEqual([
      ['Corpus · a07a-20261012', 'By hand', 'stalled', at(13, 31)],
      ['Enrichment · Depth load', 'By hand', 'failed', at(22, 14, 0, 4)],
      ['Prune floor', 'After a campaign', 'waitingOnYou', Date.UTC(2026, 7, 10, 18, 4)],
      ['Seed standing', 'After a campaign', 'waitingOnYou', Date.UTC(2026, 8, 17, 15, 30)],
      ['Retire absorbed', 'After a campaign', 'waitingOnYou', null],
    ]);
    for (const row of machine?.rows.slice(2) ?? []) {
      expect(row.verdict.tone).toBe('quiet');
      expect(row.link).toEqual({
        kind: 'page',
        family: 'onYourMachine',
        to: '/admin/machinery/corpus?run=run_campaign_a07a',
      });
    }
  });

  it('in the server’s order; a name it doesn’t know reads as itself', () => {
    const rows = owedRowsOf({
      summary: {
        ...OK_SUMMARY,
        owed: owed([
          { pass: 'retire-absorbed', required: true, at: null },
          { pass: 'fold-the-bays', required: false, at: null },
        ]),
      },
    });
    expect(rows.map((r) => [r.key, r.title])).toEqual([
      ['owed:retire-absorbed', 'Retire absorbed'],
      ['owed:fold-the-bays', 'Fold the bays'],
    ]);
  });

  it('none from an answer without them, or an older one; the family stands on owed rows alone', () => {
    expect(owedRowsOf({ summary: { ...OK_SUMMARY, owed: null } })).toEqual([]);
    const { owed: _dropped, ...older } = BUSY_SUMMARY;
    expect(owedRowsOf({ summary: older as HealthSummaryView })).toEqual([]);
    const alone = { ...OK_SUMMARY, corpus: null, enrichment: null, owed: BUSY_SUMMARY.owed };
    const families = familiesOf(inputs({ summary: alone }), []);
    expect(families[0]).toMatchObject({ family: 'onYourMachine', to: null });
    expect(families[0]?.rows).toHaveLength(3);
  });

  it('over any summary, owed passes never move a count, a callout, a look row or a heartbeat', () => {
    fc.assert(
      fc.property(
        laptopSummaryArb,
        fc.subarray(['prune-floor', 'seed-standing', 'retire-absorbed']),
        (summary, passes) => {
          const without = inputs({ summary: { ...summary, owed: null } });
          const withOwed = inputs({
            summary: {
              ...summary,
              owed: owed(passes.map((pass) => ({ pass, required: false, at: at(9, 0, 0, 30) }))),
            },
          });
          const a = healthPageOf(without);
          const b = healthPageOf(withOwed);
          expect(b.counts).toEqual(a.counts);
          expect(b.callouts).toEqual(a.callouts);
          expect(b.needsALook).toEqual(a.needsALook);
          expect(heartbeatsOf(withOwed, laptopRunsOf(withOwed))).toEqual(
            heartbeatsOf(without, laptopRunsOf(without)),
          );
          expect(b.byHand - a.byHand).toBe(passes.length);
        },
      ),
    );
  });
});

describe('who writes the shared data (B07 §2.3)', () => {
  it('says each state, red only for no tier, and nothing for an older or newer server', () => {
    const of = (sharedData: unknown) =>
      healthPageOf(
        inputs({ summary: { ...healthSummaryFixture(), sharedData } as HealthSummaryView }),
      ).sharedData;
    expect(of('production')).toEqual({ text: H.SHARED_DATA.production, tone: 'default' });
    // The state dev answered until the cutover, from a server older than this tab: no note.
    expect(of('devUntilCutover')).toBeNull();
    expect(of('elsewhere')).toEqual({ text: H.SHARED_DATA.elsewhere, tone: 'default' });
    expect(of('noTier')).toEqual({ text: H.SHARED_DATA.noTier, tone: 'bad' });
    expect(of(undefined)).toBeNull();
    // A server newer than this open tab: no blank note, and nothing read off the prototype.
    expect(of('stagingOnly')).toBeNull();
    expect(of('toString')).toBeNull();
    for (const text of Object.values(H.SHARED_DATA)) expect(d3Banned(text)).toBeNull();
  });
});

describe('a deployment with no tier (B07 §2.3)', () => {
  it('is one red row opening Imagery, counted with the crons, as the frame counts it', () => {
    const page = healthPageOf(inputs({ summary: NO_TIER_SUMMARY, week: OK_WEEK }));
    const row = page.needsALook.find((r) => r.key === NO_TIER_KEY);
    expect(row).toMatchObject({
      title: H.NO_TIER_TITLE,
      detail: H.NO_TIER_DETAIL,
      runNow: null,
      link: { kind: 'page', family: 'imagery' },
    });
    expect(row?.verdict).toEqual(healthVerdict('noTier'));
    expect(page.counts).toEqual({ needsHand: 1, retrying: 0 });
    expect(page.counts).toEqual(machineryCounts(NO_TIER_SUMMARY));
    expect(page.callouts.red).toEqual([expect.objectContaining({ count: 1 })]);
    // Set, it's gone.
    const set = healthPageOf(inputs({ summary: { ...NO_TIER_SUMMARY, sharedData: 'elsewhere' } }));
    expect(set.needsALook.find((r) => r.key === NO_TIER_KEY)).toBeUndefined();
  });
});

describe('the zones', () => {
  it('names the viewer’s zone once in the head, by the instant (EDT in October, EST in January)', () => {
    expect(healthPageOf(inputs()).zone).toBe('Times in EDT');
    expect(healthPageOf(inputs({ now: Date.UTC(2027, 0, 16, 17) })).zone).toBe('Times in EST');
    expect(healthPageOf(inputs({ timeZone: 'Etc/GMT-14' })).zone).toBe('Times in GMT+14');
  });

  it('labels the bars as UTC days, each named by its UTC weekday wherever the viewer is', () => {
    expect(H.HEALTH_SECTIONS.failures).toBe('Failures · 7 UTC days');
    for (const timeZone of ['Etc/GMT-14', 'Etc/GMT+11', ZONE]) {
      const bars = barsOf(inputs({ timeZone }), []) ?? [];
      expect(bars.slice(0, 6).map((b) => b.label)).toEqual([
        'Thu',
        'Fri',
        'Sat',
        'Sun',
        'Mon',
        'Tue',
      ]);
    }
  });

  it('writes a schedule as the viewer’s clock at its next run, with the zone', () => {
    const view = healthPageOf(inputs());
    const rows = view.families.flatMap((f) => f.rows);
    expect(rows.find((r) => r.key === 'append daily weather archive')?.schedule).toBe(
      'Daily at 03:00 EDT',
    );
  });
});

describe('the bars', () => {
  it('seven bars, six days then today; a day with no row is no record, never a quiet day', () => {
    const bars = barsOf(inputs(), laptopRunsOf(inputs()));
    expect(bars).toHaveLength(7);
    expect(bars?.map((b) => b.day)).toEqual([6, 5, 4, 3, 2, 1, 0].map((d) => HEALTH_DAY - d * DAY));
    const [oldest, , , , quiet, , today] = bars ?? [];
    expect(oldest).toMatchObject({ recorded: false, red: 0, amber: 0 });
    expect(oldest?.tooltip).toBe('Thu · no record kept for this day');
    expect(quiet).toMatchObject({
      recorded: true,
      red: 0,
      amber: 0,
      tooltip: 'Mon · nothing failed or ran late',
    });
    expect(today).toMatchObject({ label: 'Today', today: true, recorded: true });
  });

  it('colors: a failure that stayed is red, one that recovered amber; the laptop’s failures red', () => {
    const bars = barsOf(inputs(), []) ?? [];
    // Sat: a late append, NWS failed and recovered — both amber.
    expect(bars[2]).toMatchObject({ red: 0, amber: 2 });
    expect(bars[2]?.tooltip).toBe(
      'Sat · Append the daily weather archive late · Refresh NWS alerts retried',
    );
    // Sun: a late repair (amber) and a laptop run that failed (red).
    expect(bars[3]).toMatchObject({ red: 1, amber: 1 });
    expect(bars[3]?.tooltip).toBe('Sun · Repair weather archive gaps late · 1 laptop run failed');
  });

  it('today is live: today’s failed runs and each cron’s tone now (stalled red, late amber)', () => {
    const bars = barsOf(inputs(), laptopRunsOf(inputs())) ?? [];
    const today = bars.at(-1);
    // Sweep orphan photos failed today; the append is late now; the corpus run stalled today.
    expect(today).toMatchObject({ red: 2, amber: 1 });
    expect(today?.tooltip).toBe(
      'Today · Sweep orphan photos failed · Append the daily weather archive late · 1 laptop run stalled',
    );
  });

  it('today’s laptop failures are the server’s count, never the newest run counted again', () => {
    // Two runs failed today (one a later retry followed); the newest enrichment run is one of them.
    const week = healthWeekFixture({
      today: { day: HEALTH_DAY, red: 2, amber: 0, jobs: [], local: { failed: 2, stalled: 0 } },
    });
    const summary = {
      ...OK_SUMMARY,
      enrichment: {
        runId: 'e' as never,
        label: 'Depth load',
        verdict: { word: 'failed' as const, tone: 'red' as const },
        at: HEALTH_DAY + HOUR,
      },
    };
    const today = (barsOf(inputs({ summary, week }), laptopRunsOf({ summary })) ?? []).at(-1);
    expect(today).toMatchObject({ red: 2 });
    expect(today?.tooltip).toBe('Today · 2 laptop runs failed');
  });

  it('a failure today that a later tick recovered is amber (retried), as the rollup will count it; the pump’s backoff is no recovery', () => {
    const failedToday = (job: string) =>
      healthWeekFixture({
        today: {
          day: HEALTH_DAY,
          red: 1,
          amber: 0,
          jobs: [
            {
              job,
              tone: 'red',
              failed: 1,
              killed: 0,
              recovered: 0,
              lateSpells: 0,
              stalledSpells: 0,
            },
          ],
          local: { failed: 0, stalled: 0 },
        },
      });
    const todayOf = (cron: HealthCronView) =>
      (barsOf(inputs({ summary: summaryOf([cron]), week: failedToday(cron.job) }), []) ?? []).at(
        -1,
      );
    // Expire bounties failed this morning and worked since: amber.
    const recovered = onTimeCron('expire bounties', {
      inputs: { lastTickAt: at(14, 0), lastOutcome: 'worked' },
    });
    expect(todayOf(recovered)).toMatchObject({ red: 0, amber: 1 });
    expect(todayOf(recovered)?.tooltip).toBe('Today · Expire bounties retried');
    // Still failing: red.
    const failing = onTimeCron('expire bounties', {
      inputs: { lastTickAt: at(14, 0), lastOutcome: 'failed' },
    });
    expect(todayOf(failing)).toMatchObject({ red: 1, amber: 0 });
    // The pump's quiet ticks are its backoff: still red; a tick that worked recovers it.
    const pump = (lastOutcome: 'ok' | 'worked') =>
      onTimeCron('pump live satellite imagery', { inputs: { lastTickAt: at(14, 9), lastOutcome } });
    expect(todayOf(pump('ok'))).toMatchObject({ red: 1 });
    expect(todayOf(pump('worked'))).toMatchObject({ red: 0, amber: 1 });
    // Recovered, then stalled since (no tick for over ten periods): red, stalled, never retried.
    const stalledSince = onTimeCron('pump live satellite imagery', {
      inputs: { lastTickAt: at(13, 0), lastOutcome: 'worked' },
    });
    expect(todayOf(stalledSince)).toMatchObject({ red: 1, amber: 0 });
    expect(todayOf(stalledSince)?.tooltip).toBe('Today · Pump live satellite imagery stalled');
  });

  it('no week read yet: no bars', () => {
    expect(barsOf(inputs({ week: undefined }), [])).toBeNull();
    expect(healthPageOf(inputs({ week: undefined, weekFailed: true })).barsFailed).toBe(true);
    expect(healthPageOf(inputs({ week: undefined })).barsFailed).toBe(false);
  });

  it('nothing rolled up yet: six days of no record and a quiet today', () => {
    const bars = barsOf(inputs({ summary: OK_SUMMARY, week: healthWeekFixture() }), []) ?? [];
    expect(bars.filter((b) => !b.recorded)).toHaveLength(6);
    expect(bars.at(-1)).toMatchObject({ recorded: true, red: 0, amber: 0 });
  });

  it('a rolled-up cron’s word for its day', () => {
    const j = {
      job: 'x',
      tone: 'red' as const,
      failed: 0,
      killed: 0,
      recovered: 0,
      lateSpells: 0,
      stalledSpells: 0,
    };
    expect(dayWordOf({ ...j, killed: 1 })).toBe('cutOff');
    expect(dayWordOf({ ...j, stalledSpells: 1 })).toBe('stalled');
    expect(dayWordOf({ ...j, failed: 2, recovered: 1 })).toBe('failed');
    expect(dayWordOf({ ...j, tone: 'amber', lateSpells: 1 })).toBe('late');
    expect(dayWordOf({ ...j, tone: 'amber', failed: 1, recovered: 1 })).toBe('retried');
  });
});

describe('the heartbeats', () => {
  it('thirteen cells, On your machine first, each by its family’s worst', () => {
    const cells = healthPageOf(inputs()).heartbeats;
    expect(cells.map((c) => c.cell)).toEqual([...HEALTH_HEARTBEAT_CELLS]);
    const by = (c: string) => cells.find((x) => x.cell === c);
    expect(by('onYourMachine')).toMatchObject({
      tone: 'red',
      trouble: '1 stalled · 1 failed',
      detail: 'Corpus · a07a-20261012',
      age: { value: '41', unit: 'min' },
    });
    expect(by('weather')).toMatchObject({ tone: 'amber', trouble: '1 late · 1 retrying' });
    expect(by('weather')?.detail).toBe('Every 15 minutes');
    expect(by('retention')).toMatchObject({ tone: 'red', trouble: '1 failed · 1 retried' });
    expect(by('imagery')).toMatchObject({ tone: 'live', trouble: null, detail: 'Every 3 minutes' });
    expect(by('analytics')).toMatchObject({ tone: 'ok', trouble: null });
  });

  it('an all-sparse family reads Within the hour; nothing recorded reads so, quiet', () => {
    const lists = ['drain the bodies library queue', 'repair bodies library drift'].map((j) =>
      onTimeCron(j),
    );
    const cells = healthPageOf(inputs({ summary: summaryOf(lists) })).heartbeats;
    expect(cells.find((c) => c.cell === 'lists')?.detail).toBe('Within the hour');
    expect(cells.find((c) => c.cell === 'weather')).toMatchObject({
      tone: 'quiet',
      lastAt: null,
      age: null,
      detail: 'Not recorded yet',
    });
    expect(cells.find((c) => c.cell === 'onYourMachine')).toMatchObject({
      detail: 'No run listed yet',
      age: null,
    });
  });

  it('ages split as the cell draws them, never negative', () => {
    expect(ageParts(41 * MIN)).toEqual({ value: '41', unit: 'min' });
    expect(ageParts(11 * HOUR)).toEqual({ value: '11', unit: 'h' });
    expect(ageParts(-5)).toEqual({ value: '0', unit: 'min' });
  });

  it('a tick under way counts as the newest', () => {
    expect(lastTickOf({ inputs: { lastTickAt: 1, runningSince: 5 } })).toBe(5);
    expect(lastTickOf({ inputs: { lastTickAt: 9, runningSince: 5 } })).toBe(9);
    expect(lastTickOf({ inputs: {} })).toBeNull();
  });
});

describe('the quotas', () => {
  it('no ledger held: Open-Meteo, ORS and Fly’s minutes; no limit said, no dollar', () => {
    const view = healthPageOf(inputs());
    expect(view.quotas).toEqual([
      expect.objectContaining({
        id: 'openMeteo',
        today: 1_940,
        meter: expect.objectContaining({ limit: { kind: 'unread' }, tone: 'default' }),
        dollars: null,
      }),
      { id: 'ors', today: 14, busiest: 31, limit: { kind: 'unread' }, dollars: null },
      {
        id: 'fly',
        machineMinutes: 38,
        season: '2026-27',
        read: true,
        monthMinutes: null,
        dollars: null,
      },
    ]);
    expect(JSON.stringify(view.quotas)).not.toMatch(/\$/);
    expect(view.quotasLedger).toEqual({ seesDollars: false, typesLimits: false, changedAt: null });
  });

  it('nothing read yet: no number, never a zero', () => {
    const quotas = healthPageOf(
      inputs({ meters: undefined, openMeteoToday: undefined, openMeteoHistory: undefined }),
    ).quotas;
    expect(quotas).toEqual([
      expect.objectContaining({ id: 'openMeteo', today: null }),
      { id: 'ors', today: null, busiest: null, limit: { kind: 'unread' }, dollars: null },
      {
        id: 'fly',
        machineMinutes: null,
        season: null,
        read: false,
        monthMinutes: null,
        dollars: null,
      },
    ]);
  });

  it('an editor with the filled ledger: typed limits drawn, this month’s dollars from the ledger’s cells', () => {
    const ledger = FILLED_LEDGER.totals;
    const view = healthPageOf(inputs({ ledger, ledgerAccess: 'write' }));
    const byId = Object.fromEntries(view.quotas.map((c) => [c.id, c]));
    // Resend has no price: no cell. R2 is priced and has readings: a cell.
    expect(view.quotas.map((c) => c.id)).toEqual(['openMeteo', 'ors', 'r2', 'fly']);
    expect(byId.openMeteo).toMatchObject({
      meter: { limit: { kind: 'bar', units: 10_000, period: 'day', value: 1_940 } },
      dollars: null,
    });
    expect(byId.ors).toMatchObject({
      limit: { kind: 'bar', units: 2_000, period: 'day', value: 14, tone: 'default' },
      dollars: null,
    });
    // The dollars are the ledger's cell, as the server counted it — never priced here.
    const fly = ledger.thisMonth.find((c) => c.column === 'fly');
    expect(byId.fly).toMatchObject({
      dollars: { cents: fly?.countedCents, counted: 'estimate', month: '2026-10' },
      monthMinutes: 21,
    });
    const r2 = ledger.thisMonth.find((c) => c.column === 'cloudflare');
    expect(byId.r2).toMatchObject({
      dollars: { cents: r2?.countedCents, counted: 'estimate' },
      limit: { kind: 'bar', period: 'stored', units: 10 },
    });
    expect(view.quotasLedger).toEqual({
      seesDollars: true,
      typesLimits: true,
      changedAt: LEDGER_COMPUTED_AT,
    });
  });

  it('an invoice for the month is counted as the invoice', () => {
    const ledger = ledgerTotalsOf({
      ...FILLED_RECORD,
      invoices: [
        ...FILLED_RECORD.invoices,
        ledgerInvoice({ provider: 'fly', month: '2026-10', amountCents: 125 }),
      ],
    });
    const fly = healthPageOf(inputs({ ledger, ledgerAccess: 'read' })).quotas.at(-1);
    expect(fly).toMatchObject({ dollars: { cents: 125, counted: 'invoice' } });
  });

  it('a moderator (no machinery.read) sees no dollar and no ledger link, whatever the totals hold', () => {
    const view = healthPageOf(inputs({ ledger: FILLED_LEDGER.totals, ledgerAccess: 'withheld' }));
    expect(view.quotas.every((c) => c.dollars === null)).toBe(true);
    expect(view.quotas.map((c) => c.id)).toEqual(['openMeteo', 'ors', 'fly']);
    expect(view.quotasLedger).toEqual({ seesDollars: false, typesLimits: false, changedAt: null });
    expect(quotaDollarsOf(FILLED_LEDGER.totals, 'withheld', 'fly')).toBeNull();
  });

  it('an admin without ledger editing: dollars, and no Enter one', () => {
    const view = healthPageOf(inputs({ ledger: FILLED_LEDGER.totals, ledgerAccess: 'read' }));
    expect(view.quotasLedger).toMatchObject({ seesDollars: true, typesLimits: false });
    expect(view.quotas.at(-1)?.dollars).not.toBeNull();
  });

  it('the empty ledger: no limit typed (said), no dollar, no $0, no extra cell', () => {
    const view = healthPageOf(inputs({ ledger: EMPTY_LEDGER.totals, ledgerAccess: 'write' }));
    expect(view.quotas.map((c) => c.id)).toEqual(['openMeteo', 'ors', 'fly']);
    expect(view.quotas[0]).toMatchObject({
      meter: { limit: { kind: 'none', meter: 'open-meteo' }, tone: 'default' },
    });
    expect(view.quotas[1]).toMatchObject({ limit: { kind: 'none', meter: 'ors' } });
    expect(view.quotas.every((c) => c.dollars === null)).toBe(true);
    expect(view.quotasLedger.changedAt).toBeNull();
  });

  it('limits typed and nothing priced; prices and no limit', () => {
    const limitsOnly = healthPageOf(inputs({ ledger: LEDGER_LIMITS_ONLY, ledgerAccess: 'write' }));
    expect(limitsOnly.quotas[1]).toMatchObject({ limit: { kind: 'bar', units: 2_000 } });
    expect(limitsOnly.quotas.every((c) => c.dollars === null)).toBe(true);
    const pricesOnly = healthPageOf(inputs({ ledger: LEDGER_PRICES_ONLY, ledgerAccess: 'write' }));
    expect(pricesOnly.quotas[0]).toMatchObject({ meter: { limit: { kind: 'none' } } });
    expect(pricesOnly.quotas.at(-1)?.dollars).not.toBeNull();
  });
});

describe('Run now (the gate)', () => {
  it('only one of the six, and only for a viewer who may run them', () => {
    for (const job of HEALTH_RUNNABLE_JOBS) {
      expect(runNowGate(job, BUSY_SUMMARY, false)).toBeNull();
      expect(runNowGate(job, BUSY_SUMMARY, true)).not.toBeNull();
    }
    expect(runNowGate('prune cron records', BUSY_SUMMARY, true)).toBeNull();
    expect(runNowGate('flush notification queue', BUSY_SUMMARY, true)).toBeNull();
  });

  it('drawn refused only when the summary knows nothing is parked or failing for it', () => {
    expect(runNowGate('retry parked notifications', BUSY_SUMMARY, true)).toEqual({
      job: 'retry parked notifications',
      refusal: null,
    });
    expect(runNowGate('retry parked notifications', OK_SUMMARY, true)).toEqual({
      job: 'retry parked notifications',
      refusal: 'Nothing is parked right now, so there’s nothing for it to retry.',
    });
    // The rollup relieves nothing: the server judges it (ran recently) at the press.
    expect(runNowGate('roll up operator metrics', OK_SUMMARY, true)?.refusal).toBeNull();
    // No summary, or one missing an owner: the server judges.
    expect(runNowGate('retry parked notifications', undefined, true)?.refusal).toBeNull();
    expect(
      runNowGate('retry parked notifications', summaryOf([onTimeCron('refresh nws alerts')]), true)
        ?.refusal,
    ).toBeNull();
  });

  it('the relief map names registry crons, each relieved by one of the six', () => {
    for (const [owner, retry] of Object.entries(RELIEVED_BY)) {
      expect(healthFamilyOf(owner)).not.toBeNull();
      expect(HEALTH_RUNNABLE_JOBS).toContain(retry);
    }
    expect(relievedOf('retry parked recurring work')).toHaveLength(7);
    // The Bodies library's parked bodies join the daily retry: its red row offers that Run now.
    expect(RELIEVED_BY['drain the bodies library queue']).toBe('retry parked recurring work');
    expect(relievedOf('roll up operator metrics')).toEqual([]);
  });
});

describe('the table’s words', () => {
  it('last run: minutes under an hour, the clock today, the day before', () => {
    expect(lastRunWords(null, HEALTH_NOW)).toBe('—');
    expect(lastRunWords(HEALTH_NOW - 41 * MIN, HEALTH_NOW, ZONE)).toBe('41 min');
    expect(lastRunWords(at(12, 6), HEALTH_NOW, ZONE)).toBe('12:06');
    expect(lastRunWords(at(22, 14, 0, 4), HEALTH_NOW, ZONE)).toBe('Sat 22:14');
    expect(lastRunWords(at(9, 0, 0, 65), HEALTH_NOW, ZONE)).toBe('10 Aug');
  });

  it('the head: 62 crons; by hand, the two runs and the three passes owed', () => {
    const page = healthPageOf(inputs());
    expect(page.cronCount).toBe(62);
    expect(page.byHand).toBe(5);
    expect(healthPageOf(inputs({ summary: { ...BUSY_SUMMARY, owed: null } })).byHand).toBe(2);
  });

  it('nothing on the page says anything about the ice (D3), nor dollars', () => {
    const text = JSON.stringify(healthPageOf(inputs()));
    expect(text).not.toMatch(/\b(ice|frozen|safe|skateable)\b/i);
    expect(text).not.toMatch(/\$/);
  });
});

describe('a cron never ticked since recording began (Ma157)', () => {
  const JOB = 'sweep water-body coverage';
  /** Saturday at 05:00 UTC, as the registry schedules it. */
  const WEEKLY_SAT = { weekly: { dayOfWeek: 6, hourUTC: 5, minuteUTC: 0 } };
  /** Recording began for it after the deploy (the records' daily stamp); first due Sat 5 Dec 05:00. */
  const WATCHED = Date.UTC(2026, 10, 30, 10, 50);
  const DUE = Date.UTC(2026, 11, 5, 5, 0);
  const pageAt = (now: number, timeZone: string) => {
    const cron = settled(
      healthCron(JOB, { schedule: WEEKLY_SAT, inputs: { watchedSince: WATCHED } }),
      now,
    );
    const summary = {
      ...summaryOf([]),
      answeredAt: now,
      crons: [cron],
      counts: healthCounts([cron.verdict]),
    };
    return { cron, rows: needsALookOf(inputs({ summary, now, timeZone })) };
  };

  it.each([ZONE, 'Pacific/Kiritimati', 'Etc/GMT+11'])(
    'quiet until its first due time and grace, then late with its own words (%s)',
    (timeZone) => {
      const before = pageAt(DUE + HOUR, timeZone);
      expect(before.cron.verdict).toEqual({ word: 'notRecorded', tone: 'quiet' });
      expect(before.rows).toEqual([]);
      const after = pageAt(DUE + HOUR + MIN, timeZone);
      expect(after.cron.verdict).toEqual({ word: 'late', tone: 'amber' });
      const [row] = after.rows;
      // Never ran: no last-run time to sort or show by (a dash elsewhere, never the stamp).
      expect(row?.since).toBeNull();
      expect(row?.detail).toBe('Hasn’t run since recording began');
      expect(d3Banned(row?.detail ?? '')).toBeNull();
      expect(row?.detail).not.toMatch(/D\d|§/);
    },
  );

  it('stalled past ten weeks: red, needing a person', () => {
    const { cron, rows } = pageAt(WATCHED + 70 * DAY + MIN, ZONE);
    expect(cron.verdict).toEqual({ word: 'stalled', tone: 'red' });
    expect(rows[0]?.detail).toBe('Hasn’t run since recording began · needs a person');
  });
});
