import { LEDGER_PROVIDER_KEYS, ledgerGroupOf } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { PASS_STATES } from '../corpus/pass/passFixtures';
import { healthLaneTail, machineryRailCount } from '../machinery/frame/healthFrame';
import { centsWords } from '../machinery/frame/ledgerFrame';
import { LEDGER_LIMITS_ONLY } from '../machinery/health/healthFixtures';
import {
  EMPTY_LEDGER,
  FILLED_LEDGER,
  FILLED_RECORD,
  LEDGER_COMPUTED_AT,
  LEDGER_NOW,
  ledgerInvoice,
  ledgerTotalsOf,
} from '../machinery/ledger/ledgerFixtures';

import {
  type ActionRow,
  actionWords,
  CARD_ROWS,
  type ConsoleOverview,
  corpusExtrasFrom,
  corpusFromReviewCounts,
  costFromTotals,
  costGroupOf,
  costOf,
  feedFromActions,
  type HealthCorpus,
  inboxFootAges,
  inboxFromOverview,
  inboxHeadCount,
  inboxTotal,
  jobWhen,
  machineryFromSummary,
  machineryNeedsHand,
  peopleFromOverview,
  preIcePassOf,
  suspensionDetail,
  verbWords,
} from './overviewData';
import {
  HEALTH_SUMMARY,
  HEALTH_SUMMARY_CAMPAIGN,
  HEALTH_SUMMARY_QUIET,
  HOME_COST,
  MACHINERY,
  NOW,
} from './overviewFixtures';
import { dayMonth } from './overviewModel';

const c = (count: number, capped = false) => ({ count, capped });

const OVERVIEW: ConsoleOverview = {
  inbox: {
    safety: c(1),
    accessReports: c(3),
    requests: c(6),
    placesAsked: c(4),
    drawnBodies: c(1),
    contentFlags: c(2),
    support: null,
    oldestOpenAt: 1_000,
    medianOpenedAt: 2_500,
    pending: false,
  },
  people: {
    moderators: c(1),
    admins: c(2),
    newThisWeek: c(2),
    suspended: c(1),
    nextSuspensionEnds: 5_000,
    banned: c(0),
    flaggedPeople: c(1),
    appealsOpen: null,
    leaving: c(0),
    totalUsers: null,
    pending: [],
  },
};

describe('the Inbox card', () => {
  it('takes every lane from the server, a hidden lane as null', () => {
    const inbox = inboxFromOverview(OVERVIEW.inbox);
    expect(inbox.lanes.support).toBeNull();
    expect(inbox.lanes.safety).toEqual(c(1));
    expect(inbox.oldestOpenAt).toBe(1_000);
    expect(inboxTotal(inbox)).toEqual(c(17));
    expect(inboxHeadCount(inbox)).toEqual(c(17));
    expect(inboxHeadCount({ ...inbox, pending: true })).toBe('pending');
    expect(inboxHeadCount(undefined)).toEqual(c(0));
  });

  it('ages the oldest and the median item from now, never below zero', () => {
    const inbox = inboxFromOverview(OVERVIEW.inbox);
    expect(inboxFootAges(inbox, 4_000)).toEqual({ oldestMs: 3_000, medianMs: 1_500 });
    expect(inboxFootAges(inbox, 0)).toEqual({ oldestMs: 0, medianMs: 0 });
    expect(inboxFootAges({ ...inbox, oldestOpenAt: null }, 4_000)).toBeNull();
    expect(inboxFootAges({ ...inbox, medianOpenedAt: null }, 4_000)?.medianMs).toBeNull();
  });

  it('keeps aging the median between reads: the same read, a later clock, an older foot', () => {
    const inbox = inboxFromOverview(OVERVIEW.inbox);
    const DAY = 86_400_000;
    const first = inboxFootAges(inbox, 2_500 + DAY);
    const later = inboxFootAges(inbox, 2_500 + 3 * DAY);
    expect(first?.medianMs).toBe(DAY);
    expect(later?.medianMs).toBe(3 * DAY);
  });
});

describe('the Corpus card', () => {
  it('folds the intake reasons into the Corpus tasks; the dissent bodies have no row (B01-7b)', () => {
    const corpus = corpusFromReviewCounts({
      'duplicate-candidate': { count: 200, capped: false, advisory: false },
      'same-source-duplicate': { count: 83, capped: false, advisory: false },
      'name-conflict': { count: 412, capped: false, advisory: true },
      'class-conflict': { count: 100, capped: false, advisory: false },
      'class-dissent': { count: 40, capped: true, advisory: false },
      'bay-without-parent': { count: 61, capped: false, advisory: false },
    });
    expect(corpus.duplicates).toEqual(c(283));
    expect(corpus.nameConflicts).toEqual(c(412));
    // Class conflicts are `class-conflict` alone, as their lane is; the dissent counts nowhere.
    expect(corpus.classConflicts).toEqual(c(100));
    expect(corpus).not.toHaveProperty('contested');
    expect(corpus.orphanBays).toEqual(c(61));
    // What no read carries yet stays out until the route passes it.
    expect(corpus.chordRefits).toBeNull();
    expect(corpus.preIcePass).toBeNull();
  });

  it('takes what else console.corpusCounts counts, never its old dedup, re-fit or name counts', () => {
    const corpus = corpusFromReviewCounts(
      { 'duplicate-candidate': { count: 200, capped: false, advisory: false } },
      corpusExtrasFrom({
        chordRefits: c(3),
        placeNames: c(9),
        preIcePass: null,
        enrichment: c(58),
        campaignAt: 11,
      } as Parameters<typeof corpusExtrasFrom>[0]),
    );
    // Before the lanes are read, the duplicate reasons' rows; re-fits and names wait for the lanes.
    expect(corpus.duplicates).toEqual(c(200));
    expect(corpus.chordRefits).toBeNull();
    expect(corpus.placeNames).toBeNull();
    expect(corpus.campaignAt).toBe(11);
    // `console.corpusCounts` carries no pass: its row reads the lanes' pass (B01-7d), never "not run".
    expect(corpus.preIcePass).toBeNull();
    // Awaiting enrichment is the library's stored count (B01-8d-2).
    expect(corpus.enrichment).toEqual(c(58));
  });

  it('counts a built lane from its tasks — the figures the lanes read gives — over the reason’s rows', () => {
    const counts = {
      'name-conflict': { count: 50, capped: true, advisory: true },
      'class-conflict': { count: 9, capped: false, advisory: false },
      'class-dissent': { count: 7, capped: false, advisory: false },
    };
    const corpus = corpusFromReviewCounts(
      {
        ...counts,
        'duplicate-candidate': { count: 590, capped: false, advisory: false },
        'bay-without-parent': { count: 14, capped: false, advisory: false },
      },
      {},
      {
        duplicates: 295,
        nameConflicts: 412,
        classConflicts: 0,
        orphanBays: 14,
        chordRefits: 7,
        placeNames: 237,
      },
    );
    expect(corpus.nameConflicts).toEqual(c(412));
    expect(corpus.classConflicts).toEqual(c(0));
    // Duplicates counts pairs (B01-7b), not the bodies the reason flags; Orphan bays its tasks.
    expect(corpus.duplicates).toEqual(c(295));
    expect(corpus.orphanBays).toEqual(c(14));
    // B01-7c's two count from their lanes alone (B01-7c).
    expect(corpus.chordRefits).toEqual(c(7));
    expect(corpus.placeNames).toEqual(c(237));
  });

  it('counts a reason the server left out as zero, and takes the extras it is given', () => {
    const corpus = corpusFromReviewCounts({}, { chordRefits: c(2), campaignAt: 9 });
    expect(corpus.duplicates).toEqual(c(0));
    expect(corpus.chordRefits).toEqual(c(2));
    expect(corpus.campaignAt).toBe(9);
  });
});

describe('the People card', () => {
  it('passes the server’s counts through, the total as read', () => {
    expect(peopleFromOverview(OVERVIEW.people).totalUsers).toBeNull();
    expect(peopleFromOverview({ ...OVERVIEW.people, totalUsers: c(38) }).totalUsers).toEqual(c(38));
  });

  it('names one suspension’s end, or the soonest of several', () => {
    const at = new Date(2027, 0, 19).getTime();
    expect(suspensionDetail(c(1), at, dayMonth)).toBe('until 19 Jan');
    expect(suspensionDetail(c(3), at, dayMonth)).toBe('next ends 19 Jan');
    expect(suspensionDetail(c(1, true), at, dayMonth)).toBe('next ends 19 Jan');
    expect(suspensionDetail(c(0), at, dayMonth)).toBeNull();
    expect(suspensionDetail(c(2), null, dayMonth)).toBeNull();
  });
});

describe('machinery and cost', () => {
  it('counts the jobs that need a hand for the heads row: every red one', () => {
    // Stalled, failed three times running and parked work: three need a hand.
    expect(machineryNeedsHand(MACHINERY)).toBe(3);
    // Unread, withheld or loading: no run is said to be in trouble.
    for (const unread of [null, undefined, 'withheld'] as const) {
      expect(machineryNeedsHand(unread)).toBe(0);
    }
  });

  it('draws the newest enrichment run as a row too, opening Enrichment, its tone in the counts', () => {
    const card = machineryFromSummary({
      ...HEALTH_SUMMARY_QUIET,
      enrichment: {
        runId: 'depth-1' as HealthCorpus['runId'],
        label: 'Depth load',
        verdict: { word: 'failed', tone: 'red' },
        at: NOW - 60_000,
      },
    });
    expect(card?.jobs[0]).toEqual({
      id: 'enrichment',
      name: 'Depth load',
      state: 'failed',
      at: NOW - 60_000,
      runId: 'depth-1',
      listedIn: 'enrichment',
    });
    expect(card?.counts).toEqual({ needsHand: 1, retrying: 0 });
  });

  it('draws the laptop corpus campaign as a row beside the crons, its tone in the counts', () => {
    const card = machineryFromSummary(HEALTH_SUMMARY_CAMPAIGN);
    // Running leads the crons on time, and opens its run in Machinery.
    expect(card?.jobs[0]).toEqual({
      id: 'corpus',
      name: 'Corpus campaign a07a-20261127',
      state: 'running',
      at: HEALTH_SUMMARY_CAMPAIGN.corpus?.at,
      runId: HEALTH_SUMMARY_CAMPAIGN.corpus?.runId,
    });
    expect(card?.more).toBe(55);
    expect(card?.counts).toEqual({ needsHand: 0, retrying: 0 });
    const with_ = (word: 'stalled' | 'late') =>
      machineryFromSummary({
        ...HEALTH_SUMMARY_CAMPAIGN,
        corpus: {
          ...(HEALTH_SUMMARY_CAMPAIGN.corpus as HealthCorpus),
          verdict: { word, tone: word === 'stalled' ? 'red' : 'amber' },
        },
      });
    // A laptop never retries itself: stalled needs a hand; late is amber.
    expect(with_('stalled')?.counts).toEqual({ needsHand: 1, retrying: 0 });
    expect(machineryNeedsHand(with_('stalled'))).toBe(1);
    expect(with_('late')?.counts).toEqual({ needsHand: 0, retrying: 1 });
    // Not asked, or nothing listed: no row.
    expect(machineryFromSummary(HEALTH_SUMMARY_QUIET)?.jobs.some((j) => j.id === 'corpus')).toBe(
      false,
    );
  });

  it('names each cron row’s job, so it opens where that cron is looked after (Ma96)', () => {
    for (const row of MACHINERY.jobs) expect(row.job).toBe(row.id);
    const corpus = machineryFromSummary(HEALTH_SUMMARY_CAMPAIGN)?.jobs[0];
    expect(corpus?.job).toBeUndefined();
  });

  it('counts as the rail badge and the Health lane do: one number in every place', () => {
    for (const summary of [HEALTH_SUMMARY, HEALTH_SUMMARY_QUIET, HEALTH_SUMMARY_CAMPAIGN]) {
      const card = machineryFromSummary(summary);
      expect(card?.counts).toEqual(healthLaneTail(summary));
      const rail = machineryRailCount(summary);
      expect(rail.count ?? 0).toBe(card?.counts.needsHand);
    }
  });

  it('writes when a job last ran: minutes within the hour, then the clock, the weekday, the date', () => {
    // Friday 13 November 2026, 15:00 in the reader's zone.
    const now = new Date(2026, 10, 13, 15, 0).getTime();
    const MIN = 60_000;
    expect(jobWhen(null, now)).toBe('—');
    expect(jobWhen(now - 41 * MIN, now)).toBe('41 min');
    // A run the page's minute clock hasn't caught up to reads as just now, never a negative age.
    expect(jobWhen(now + 30_000, now)).toBe('0 min');
    expect(jobWhen(new Date(2026, 10, 13, 4, 12).getTime(), now)).toBe('04:12');
    expect(jobWhen(new Date(2026, 10, 12, 22, 14).getTime(), now)).toBe('Thu 22:14');
    expect(jobWhen(new Date(2026, 10, 3, 9, 0).getTime(), now)).toBe('3 Nov');
  });

  it('draws every cron worst first, five rows, the rest counted, the counts as the summary says', () => {
    expect(HEALTH_SUMMARY.crons).toHaveLength(59);
    expect(MACHINERY.jobs.map((j) => [j.name, j.state])).toEqual([
      ['Sweep photo files', 'stalled'],
      ['Compute body geometry facts', 'failed'],
      ['Flush the notification queue', 'parked'],
      ['Append the daily weather archive', 'late'],
      ['Refresh hazard weather', 'retrying'],
    ]);
    expect(MACHINERY.jobs).toHaveLength(CARD_ROWS);
    // A retried cron is among the 54 left out, so they aren't all ok.
    expect(MACHINERY.more).toBe(54);
    expect(MACHINERY.moreAllOk).toBe(false);
    expect(MACHINERY.counts).toEqual({ needsHand: 3, retrying: 3 });
    const quiet = machineryFromSummary(HEALTH_SUMMARY_QUIET);
    expect(quiet?.moreAllOk).toBe(true);
    expect(quiet?.jobs.map((j) => j.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(machineryNeedsHand(quiet)).toBe(0);
    // A running cron is on time for the foot's *all ok*.
    const running = machineryFromSummary({
      ...HEALTH_SUMMARY_QUIET,
      crons: HEALTH_SUMMARY_QUIET.crons.map((c, i) =>
        i === 50 ? { ...c, verdict: { word: 'running', tone: 'live' } } : c,
      ),
    });
    expect(running?.moreAllOk).toBe(true);
    // A job this deployment doesn't run (B07 §2.3) is no trouble: never late or failed, drawn last
    // as *not run here*, and it doesn't spoil *all ok*.
    const away = machineryFromSummary({
      ...HEALTH_SUMMARY_QUIET,
      crons: HEALTH_SUMMARY_QUIET.crons.map((c, i) =>
        i < 10
          ? {
              ...c,
              inputs: { notRunHere: true },
              verdict: { word: 'notRunHere', tone: 'quiet' },
            }
          : c,
      ),
    });
    expect(away?.moreAllOk).toBe(true);
    expect(away?.jobs.map((j) => j.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(machineryNeedsHand(away)).toBe(0);
  });

  it('dates each row as the cron cards do, at the summary’s instant', () => {
    const at = (name: string) => MACHINERY.jobs.find((j) => j.name === name)?.at;
    // Stalled: when it last ticked. Failed and retrying: the last failure. Late: the last tick.
    expect(at('Sweep photo files')).toBe(
      HEALTH_SUMMARY.crons.find((c) => c.job === 'sweep photo files')?.inputs.lastTickAt,
    );
    expect(at('Compute body geometry facts')).toBe(
      HEALTH_SUMMARY.crons.find((c) => c.job === 'compute body geometry facts')?.facts.lastFailedAt,
    );
    expect(at('Refresh hazard weather')).toBe(
      HEALTH_SUMMARY.crons.find((c) => c.job === 'refresh hazard weather')?.facts.lastFailedAt,
    );
    expect(MACHINERY.jobs.every((j) => j.at !== null && j.at <= NOW)).toBe(true);
  });

  it('reads a summary with no cron as nothing recorded yet, never “every job is listed”', () => {
    expect(
      machineryFromSummary({
        answeredAt: NOW,
        crons: [],
        running: [],
        counts: { needsHand: 0, retrying: 0 },
        corpus: null,
        enrichment: null,
      }),
    ).toBeNull();
  });

  it('the home fixture draws four months', () => {
    expect(HOME_COST?.months).toHaveLength(4);
  });
});

const must = <T>(x: T | null | undefined): T => {
  if (x == null) throw new Error('missing');
  return x;
};

describe('the cost block (from the Cost ledger’s totals)', () => {
  it('an empty ledger is null — Not recorded yet, never a zero', () => {
    expect(costFromTotals(EMPTY_LEDGER.totals, LEDGER_NOW)).toBeNull();
  });

  it('the filled season: its total and split, the groups by core’s map, this month under each', () => {
    const t = FILLED_LEDGER.totals;
    const cost = must(costFromTotals(t, LEDGER_NOW));
    const totals = must(t.totals);
    expect(cost.total).toBe(centsWords(totals.countedCents));
    expect(cost.totalSub).toBe(
      `${centsWords(totals.invoicedCents)} invoiced · ${centsWords(totals.estimatedCents)} estimated`,
    );
    const groups = cost.services.filter((s) => s.amount !== null);
    // Every group with spend, in the block's order — tooling included (Apple's annual bill). AI has
    // none: its only provider left, TypeSafe, has no bill this season (Anthropic is tooling now).
    expect(groups.map((g) => g.id)).toEqual(['hosting', 'compute', 'tooling']);
    // Each group's season equals the server's own by-group total (no dollar computed here).
    for (const g of groups) {
      expect(g.amount).toBe(centsWords(totals.byGroup[g.id as keyof typeof totals.byGroup]));
    }
    // Anthropic's bill counts with the founder's tooling: only his laptop's harness calls it.
    expect(groups.find((g) => g.id === 'tooling')?.label).toBe('Apple Developer · Anthropic');
    expect(groups.find((g) => g.id === 'compute')?.label).toBe('Fly');
    expect(groups.find((g) => g.id === 'hosting')?.label).toMatch(/Convex/);
    expect(cost.changedAt).toBe(LEDGER_COMPUTED_AT);
  });

  it('a TypeSafe bill is the AI group alone; a group with nothing in October says so, never "$0.00"', () => {
    const totals = ledgerTotalsOf({
      ...FILLED_RECORD,
      invoices: [
        ...FILLED_RECORD.invoices,
        ledgerInvoice({ provider: 'typesafe', month: '2026-09', amountCents: 500 }),
      ],
    });
    const cost = must(costFromTotals(totals, LEDGER_NOW));
    const groups = cost.services.filter((s) => s.amount !== null);
    expect(groups.map((g) => g.id)).toEqual(['hosting', 'ai', 'compute', 'tooling']);
    const ai = must(groups.find((g) => g.id === 'ai'));
    expect(ai).toMatchObject({ label: 'TypeSafe', amount: '$5.00', sub: 'Nothing this month' });
    expect(groups.find((g) => g.id === 'tooling')?.label).toBe('Apple Developer · Anthropic');
  });

  it('a meter with a typed limit it can measure: a month’s or stored limit against the rollup; a day’s left to Health', () => {
    const cost = must(costFromTotals(FILLED_LEDGER.totals, LEDGER_NOW));
    const meters = cost.services.filter((s) => s.amount === null);
    // Open-Meteo, ORS and Resend are typed per day: the Overview reads no day's count.
    expect(meters.map((m) => m.id)).toEqual(['r2']);
    const r2 = must(meters[0]);
    expect(r2.meter).toMatchObject({ max: 10 });
    expect(r2.sub).toMatch(/ of 10 GB free$/);
    const monthly = must(
      costFromTotals(
        {
          ...FILLED_LEDGER.totals,
          limits: [{ meter: 'open-meteo', limitBase: 3_000_000, period: 'month' }],
        },
        LEDGER_NOW,
      ),
    );
    expect(monthly.services.find((s) => s.id === 'open-meteo')?.sub).toMatch(
      /^This month [\d,]+ of 300,000 free$/,
    );
  });

  it('a limit is measured by its meter’s own figure: no month for a level meter, no level for a sum', () => {
    // R2 typed per month and ORS typed as stored: neither has that figure, so neither draws a bar
    // here — as the ledger's Free tiers and Health say them in words.
    const cost = must(
      costFromTotals(
        {
          ...FILLED_LEDGER.totals,
          limits: [
            { meter: 'ors', limitBase: 2_000, period: 'stored' },
            { meter: 'r2', limitBase: 10_000_000_000, period: 'month' },
          ],
        },
        LEDGER_NOW,
      ),
    );
    expect(cost.services.filter((s) => s.amount === null)).toEqual([]);
  });

  it('limits typed and nothing spent: the meters, no total, no month bars — still no zero', () => {
    const cost = must(costFromTotals(LEDGER_LIMITS_ONLY, LEDGER_NOW));
    expect(cost.services.map((s) => s.id)).toEqual([]);
    expect(cost.total).toBeNull();
    expect(cost.months).toBeNull();
    expect(cost.services.every((s) => s.amount === null)).toBe(true);
    expect(JSON.stringify(cost)).not.toContain('$0.00');
  });

  it('by month: the last three full months of the season and this one, oldest first', () => {
    const cost = must(costFromTotals(FILLED_LEDGER.totals, LEDGER_NOW));
    expect(cost.months?.map((m) => new Date(m.at).toISOString().slice(0, 7))).toEqual([
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
    ]);
    const byMonth = must(FILLED_LEDGER.totals.totals).byMonth;
    for (const m of cost.months ?? []) {
      const iso = new Date(m.at).toISOString().slice(0, 7);
      expect(m.cents).toBe(byMonth.find((b) => b.month === iso)?.cents);
      // Stacked by group: the parts add to the month, each from the server's split.
      expect(m.hosting + m.ai + m.compute + m.tooling).toBe(m.cents);
      const split = must(FILLED_LEDGER.totals.totals).byMonthGroup.filter((g) => g.month === iso);
      for (const g of split) expect(m[g.group]).toBe(g.cents);
    }
    expect(cost.months?.some((m) => m.tooling > 0)).toBe(true);
  });

  it('a truncated season says its figures may be short', () => {
    const cost = must(
      costFromTotals({ ...FILLED_LEDGER.totals, invoicesTruncated: true }, LEDGER_NOW),
    );
    expect(cost.totalSub).toMatch(/· may be short$/);
  });

  it('the group map is core’s: every provider, and an Other bill by its use', () => {
    for (const provider of LEDGER_PROVIDER_KEYS) {
      if (provider === 'other') continue;
      expect(costGroupOf(provider)).toBe(ledgerGroupOf(provider));
    }
    expect(costGroupOf('other:running:domain')).toBe('hosting');
    expect(costGroupOf('other:tooling:domain')).toBe('tooling');
    expect(costGroupOf('fly')).toBe('compute');
    expect(costGroupOf('anthropic')).toBe('tooling');
    expect(costGroupOf('typesafe')).toBe('ai');
    expect(costGroupOf('cloudflare')).toBe('hosting');
    expect(costGroupOf('apple')).toBe('tooling');
  });

  it('its state: withheld without the capability (never read), failed with nothing held, loading', () => {
    expect(costOf({ totals: undefined, withheld: true }, LEDGER_NOW)).toBe('withheld');
    expect(costOf({ totals: FILLED_LEDGER.totals, withheld: true }, LEDGER_NOW)).toBe('withheld');
    expect(costOf({ totals: undefined, failed: true }, LEDGER_NOW)).toBe('failed');
    expect(costOf({ totals: undefined }, LEDGER_NOW)).toBeUndefined();
    expect(costOf({ totals: EMPTY_LEDGER.totals }, LEDGER_NOW)).toBeNull();
  });
});

describe('the audit feed', () => {
  const row = (over: Partial<ActionRow>): ActionRow =>
    ({
      id: 'a',
      action: 'decline_request',
      targetType: 'waterBodyRequest',
      targetId: 'r1',
      reason: '',
      createdAt: 10,
      actor: { userId: 'u', username: 'sarah', displayName: 'Sarah Berman' },
      undo: { kind: 'none' },
      ...over,
    }) as unknown as ActionRow;

  it('names staff by first name, the machine as null, an author in full', () => {
    const [staff, machine, author] = feedFromActions([
      row({}),
      row({ id: 'b', actor: null, action: 'activate_body', targetType: 'waterbody' }),
      row({
        id: 'c',
        action: 'author_delete',
        targetType: 'report',
        actor: { userId: 'r', username: 'rtremblay', displayName: 'Rob Tremblay' },
      }),
    ]);
    expect(staff).toEqual({
      id: 'a',
      at: 10,
      actor: 'Sarah',
      action: 'Declined request',
      target: { type: 'waterBodyRequest', id: 'r1', label: 'Request' },
    });
    expect(machine?.actor).toBeNull();
    expect(machine?.action).toBe('Activated body');
    expect(machine?.target.label).toBe('Body');
    expect(author?.actor).toBe('Rob Tremblay');
  });

  it('says the reopen an emailed answer made by itself in its own words, by the machine', () => {
    const meta = { prev: 'resolved', reasonDefaulted: true, via: 'inboundEmail' };
    const [inbound, staff] = feedFromActions([
      row({ action: 'reopen_ticket', targetType: 'supportTicket', actor: null, metadata: meta }),
      row({ id: 'b', action: 'reopen_ticket', targetType: 'supportTicket' }),
    ]);
    expect(inbound?.actor).toBeNull();
    expect(inbound?.action).toBe('Reopened when an email came in');
    expect(staff?.action).toBe('Reopened ticket');
  });

  it('says a resolve of the staff member’s own conversation as theirs', () => {
    const [own, plain] = feedFromActions([
      row({
        action: 'resolve_ticket',
        targetType: 'supportTicket',
        metadata: { prev: { status: 'open' }, reasonDefaulted: true, ownConversation: true },
      }),
      row({ id: 'b', action: 'resolve_ticket', targetType: 'supportTicket' }),
    ]);
    expect(own?.action).toBe('Resolved their own support ticket');
    expect(plain?.action).toBe('Resolved ticket');
  });

  it('says what an Erase took, keeping the feed’s own words for a plain one', () => {
    const [plain, held] = feedFromActions([
      row({ action: 'erase_support_conversation', targetType: 'supportTicket' }),
      row({
        id: 'b',
        action: 'erase_support_conversation',
        targetType: 'supportTicket',
        metadata: {
          scope: 'address',
          conversations: 3,
          pressedOpen: false,
          pressedHeldAppeal: true,
          othersOpen: 1,
          othersHeldAppeals: 0,
        },
      }),
    ]);
    expect(plain?.action).toBe('Erased support conversation');
    expect(held?.action).toBe(
      'Erased an appeal that was being kept, and 2 others from the address (1 open)',
    );
  });

  it('says what an Erase of the address left kept for a legal reason, the one pressed alone too', () => {
    const erase = (id: string, metadata: Record<string, unknown>) =>
      row({ id, action: 'erase_support_conversation', targetType: 'supportTicket', metadata });
    const base = { scope: 'address', pressedOpen: false, pressedHeldAppeal: false };
    const [one, several, capped] = feedFromActions([
      erase('a', { ...base, conversations: 1, othersKept: 1 }),
      erase('b', { ...base, conversations: 1, othersKept: 4 }),
      erase('c', { ...base, conversations: 1, othersKept: 50, othersKeptCapped: true }),
    ]);
    expect(one?.action).toBe('Erased support conversation; 1 kept for a legal reason was left');
    expect(several?.action).toBe(
      'Erased support conversation; 4 kept for a legal reason were left',
    );
    expect(capped?.action).toBe(
      'Erased support conversation; 50+ kept for a legal reason were left',
    );
  });

  it('carries what a person made the write through, and nothing on a row without it', () => {
    const [scripted, plain] = feedFromActions([
      row({ via: 'seed-destinations' } as Partial<ActionRow>),
      row({ id: 'b' }),
    ]);
    expect(scripted?.via).toBe('seed-destinations');
    expect(plain).not.toHaveProperty('via');
  });

  it('carries the body a target hangs on when the read names it, and nothing otherwise', () => {
    const [named, unnamed, blank] = feedFromActions([
      row({ targetType: 'bodyLandmark', bodyId: 'k1body' }),
      row({ id: 'b', targetType: 'bodyLandmark' }),
      row({ id: 'c', targetType: 'putIn', bodyId: '' }),
    ]);
    expect(named?.target.bodyId).toBe('k1body');
    expect(unnamed?.target).not.toHaveProperty('bodyId');
    expect(blank?.target).not.toHaveProperty('bodyId');
  });

  it('names a skater saying “It’s open” on their own alert in full, and the erasure as the machine', () => {
    const [resolved, erased] = feedFromActions([
      row({
        id: 'd',
        action: 'author_resolve_access_alert',
        targetType: 'accessAlert',
        actor: { userId: 'r', username: 'rtremblay', displayName: 'Rob Tremblay' },
      }),
      row({ id: 'e', actor: null, action: 'erase', targetType: 'comment' }),
    ]);
    expect(resolved?.actor).toBe('Rob Tremblay');
    expect(resolved?.action).toBe('Said “It’s open” on their pinned alert');
    expect(erased?.actor).toBeNull();
    expect(erased?.action).toBe('Erased');
  });

  it('falls back to the username, and — for a verb this build has no words for — the verb in words', () => {
    const [r] = feedFromActions([
      row({
        action: 'set_ice_color' as ActionRow['action'],
        targetType: 'someNewThing' as ActionRow['targetType'],
        actor: { userId: 'u', username: 'matt', displayName: '  ' },
      }),
    ]);
    expect(r?.actor).toBe('matt');
    expect(r?.action).toBe('Set ice color');
    expect(r?.target.label).toBe('SomeNewThing');
    expect(verbWords('set_ice_color')).toBe('Set ice color');
  });

  it('writes every verb the table holds in the past tense, never its code name', () => {
    expect(actionWords('dismiss_flag')).toBe('Dismissed flag');
    expect(actionWords('grant_ledger_editor')).toBe('Gave ledger editing');
    expect(actionWords('promote_landmark')).toBe('Promoted landmark');
    expect(actionWords('create_sub_area')).toBe('Drew sub-area');
    expect(actionWords('set_lake_depth')).toBe('Set depth');
    expect(actionWords('overturn_verdict')).toBe('Overturned verdict');
  });
});

describe('the Pre-Season Pass’s row (B01-7d, GR38, GR43)', () => {
  const OCT_2 = Date.UTC(2026, 9, 2);
  const SEP_2 = Date.UTC(2026, 8, 2);
  const none = { recurrence: 0, promotion: 0 };

  it('has no row for a pass not served, unread or hidden', () => {
    expect(preIcePassOf(null, none, OCT_2)).toBeNull();
    expect(preIcePassOf(undefined, none, OCT_2)).toBeNull();
    expect(preIcePassOf(PASS_STATES.hidden, none, OCT_2)).toBeNull();
  });

  it('opens its first lane with an open task, amber, the status bar naming it from 1 October', () => {
    expect(preIcePassOf(PASS_STATES.open, { recurrence: 0, promotion: 3 }, OCT_2)).toEqual({
      value: '3 of 10 decided',
      tone: 'warn',
      lane: 'promotion',
      tab: null,
      overdue: true,
    });
    expect(preIcePassOf(PASS_STATES.open, none, SEP_2)?.overdue).toBe(false);
  });

  it('is red where the run stopped', () => {
    expect(preIcePassOf(PASS_STATES.notComputed, none, OCT_2)).toMatchObject({
      value: 'Not computed — see Machinery',
      tone: 'bad',
      overdue: true,
    });
  });

  it('says the long forms once done, and opens Recurrence’s decisions', () => {
    expect(preIcePassOf(PASS_STATES.done, none, OCT_2, 'America/New_York')).toEqual({
      value: 'Done 14 Sep',
      tone: 'default',
      lane: 'recurrence',
      tab: 'promoted',
      overdue: false,
    });
    expect(preIcePassOf(PASS_STATES.nothingToDecide, none, OCT_2)?.value).toBe('Nothing to decide');
    expect(preIcePassOf(PASS_STATES.ended, none, OCT_2)?.value).toBe('Ended with 3 undecided');
  });
});
