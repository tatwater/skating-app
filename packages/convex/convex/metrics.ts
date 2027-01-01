/**
 * The Overview's Metrics tab (B01 §5.1, board 1.4): three reads, one per section — *Keeping up*,
 * *Showing up*, *Coverage by state* — each shaped like the tab's props (`metricsModel.ts` in the web
 * app), so the page swaps a section's `null`s for its read.
 *
 * **`null` means not recorded, never zero.** A day no rollup wrote, a figure whose read stopped
 * short, a season total the walk hasn't produced, a record that began partway through the week —
 * each is `null`, which the tab draws as absent. A zero is a measured zero.
 *
 * **Every season-ranged figure takes the season** (`season`, the year it began; absent or
 * unnameable reads the season now falls in). Its window is `seasonRecordWindow`: 1 October through
 * today, or a past season whole; empty from 1 July to 30 September, when the tab says when the
 * record begins. The *now* and *this week* figures read the same whichever season is shown.
 *
 * **Moderators read it** (`metrics.read`). Support's half carries PII about the support queue: it
 * needs `inbox.support.read` as well, without which it is `null`, as the tab expects (every staff
 * member holds it since the founder's ruling of 2026-12-14, B06; the gate holds if the line moves).
 *
 * Everything is a bounded read: rollup rows over the window's days (at most a season of one metric
 * each), a few capped index ranges for *now* and *this week*, and point reads for names. Support's
 * *now* reads no ticket: its count and oldest are the Inbox's small rows (`lib/supportItems`).
 */

import {
  callerNow,
  type LengthTally,
  lastDays,
  type MetricKey,
  metricDigestOf,
  OBSERVED_FROM,
  type ObservedFrom,
  resolveSeason,
  type Season,
  type SignInCounts,
  seasonOf,
  seasonRecordWindow,
  signInCountsFrom,
  sumRecorded,
  sumTallies,
  TEXT_LENGTH_CAPS,
  TEXT_LENGTH_KINDS,
  type TextLengthKind,
  wholeTotal,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { hasCapability, requireCapability } from './lib/auth';
import { contributorsBetween, firstContributionAt } from './lib/contributions';
import { SUPPORT_CATEGORIES, type SupportCategory } from './lib/enums';
import { inboxPending } from './lib/inboxItems';
import { accountsTotal, latestMetric, latestMetricIn, metricOverDays } from './lib/metricReads';
import { flagBodyId, readOpenFlags } from './lib/openFlags';
import { waitingTicketCount, waitingTicketItems } from './lib/supportItems';

/** Past this many open flags, *Open flags* is not recorded rather than a floor. */
const OPEN_FLAG_CAP = 1_000;
/** The most rows one *this week* figure reads before it says *not recorded*. */
const WEEK_CAP = 2_000;
/** The most contributors *first-time* looks up (six short reads of their first rows each). */
const FIRST_TIME_CAP = 300;

/** How far the caller's clock may sit from the server's before it is pulled back to it. */
const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * `now` is the caller's clock — the page sends the start of its UTC day. A query is cached on the
 * rows it reads, and a new day is a change in the clock, not in any row: without it a read cached
 * before midnight keeps yesterday's window until some row it reads moves, and the page, which
 * draws a read only over its own days, shows the tab unread until then. Clamped to the server's
 * clock, so a skewed client can't read another day's window.
 */
const seasonArg = { season: v.optional(v.number()), now: v.optional(v.number()) };

/** The season asked for, its window, and the instant they're read at. */
function windowOf(season: number | undefined, asked?: number) {
  const now = callerNow(asked, Date.now(), CLOCK_SLACK_MS);
  const s: Season = resolveSeason(season, seasonOf(now));
  return { now, season: s, ...seasonRecordWindow(s, now) };
}

/** The scalars of a metric's rows over `days`, aligned; `null` for a day not recorded. */
async function scalarsOver(
  ctx: QueryCtx,
  metric: Parameters<typeof metricOverDays>[1],
  days: readonly string[],
): Promise<Array<number | null>> {
  return (await metricOverDays(ctx, metric, days)).map((r) => r?.scalar ?? null);
}

/** A season-stamped point-in-time row (`season_reach`, `most_reported`) for `season`, or `null`. */
async function seasonRow<T extends { season: number }>(
  ctx: QueryCtx,
  metric: 'season_reach' | 'most_reported',
  season: Season,
  days: readonly string[],
): Promise<T | null> {
  const row = await latestMetricIn(ctx, metric, days);
  const meta = row?.meta as T | undefined;
  return meta !== undefined && meta.season === season ? meta : null;
}

/** What `season_reach` stores (`seasonReach.reachMeta`). */
type Reach = {
  season: number;
  /** The last day the walk covered. */
  through?: string;
  /** Each day's new contributors and the season's (B01-2b); `null` when not told, absent before. */
  firstTimers?: { byDay: Record<string, number>; newPeople: number } | null;
  counts: { reports: number; comments: number; kudos: number; photos: number; hazards: number };
  over: { reports: number; comments: number; kudos: number; photos: number; hazards: number };
  people: { signedIn: number; contributors: number };
  vantage: Record<string, number>;
  states: Record<
    string,
    { reports: number; comments: number; photos: number; kudos: number; contributors: number }
  >;
  capped: string[];
};

/** A body's name for a row that names it; `null` if the body is gone. */
async function bodyName(ctx: QueryCtx, id: Id<'waterBodies'> | null): Promise<string | null> {
  if (id === null) return null;
  return (await ctx.db.get(id))?.name ?? null;
}

// ── Keeping up ──────────────────────────────────────────────────────────────────────────────────

/**
 * The categories a day's support depth is told by: every one (`SUPPORT_CATEGORIES`), never a copy —
 * the depth's rollup counts whatever category a ticket holds, and a key left out here would vanish
 * from the tab (a Feedback ticket would, B06).
 */
const SUPPORT_KEYS = SUPPORT_CATEGORIES;
type SupportKey = SupportCategory;

/** Support's half of Keeping up, as the tab's `SupportMetrics`. */
type SupportMetrics = {
  open: number | null;
  oldestOpenedAt: number | null;
  resolveSeason: number[] | null;
  depthByDay: Array<Partial<Record<SupportKey, number>> | null>;
};

export const keepingUp = query({
  args: seasonArg,
  handler: async (ctx, args) => {
    const viewer = await requireCapability(ctx, 'metrics.read');
    const { now, season, opensOn, days } = windowOf(args.season, args.now);
    const week = lastDays(now, 7);

    // Now: the queue as it stands (`lib/openFlags`).
    const open = await readOpenFlags(ctx, OPEN_FLAG_CAP, viewer._id);
    const oldest = open.flags[0];
    const openFlags = open.capped
      ? null
      : {
          total: open.flags.length,
          safety: open.flags.filter((f) => f.reason === 'unsafe_false_report').length,
        };
    const oldestOpenFlag =
      open.capped || oldest === undefined
        ? null
        : { openedAt: oldest.createdAt, where: await bodyName(ctx, await flagBodyId(ctx, oldest)) };

    // The season: the rollup's rows over the window, and the last seven days.
    const resolvedWeek = sumRecorded(
      (await metricOverDays(ctx, 'flag_time_to_resolution_h', week.days)).map((r) => r?.buckets),
    );
    const resolvedSeason = sumRecorded(
      (await metricOverDays(ctx, 'flag_time_to_resolution_h', days)).map((r) => r?.buckets),
    );
    const oldestHours = await scalarsOver(ctx, 'flag_oldest_open_age_h', days);
    const depth = await metricOverDays(ctx, 'flag_queue_depth', days);
    const queueByDay = days.map((_, i) => {
      const hours = oldestHours[i];
      const meta = depth[i]?.meta as { priority?: number; standard?: number } | undefined;
      if (hours == null || meta === undefined) return null;
      return { oldestHours: hours, standard: meta.standard ?? 0, safety: meta.priority ?? 0 };
    });

    let support: SupportMetrics | null = null;
    if (hasCapability(viewer, 'inbox.support.read')) {
      // The queue now from the Inbox's own count and its oldest item (`lib/supportItems`): two small
      // rows, never the tickets, whose bodies weigh tens of kilobytes each — so the count is exact
      // however long the queue grows. Until the Inbox has filed everything (its backfill done, none
      // of it parked) the count would leave tickets out, so both read as not recorded, never a
      // number short of the queue. The rollups follow the same rule (`inboxPending`): a day they
      // saved while the Inbox was filing has no number (`meta.notReady`), and reads as not recorded
      // here — its resolutions add nothing to the season, its depth is `null` — never as zero.
      const filed = !(await inboxPending(ctx));
      const [oldestWaiting] = filed ? await waitingTicketItems(ctx, 1) : [];
      const depthRows = await metricOverDays(ctx, 'support_queue_depth', days);
      support = {
        open: filed ? await waitingTicketCount(ctx) : null,
        oldestOpenedAt: oldestWaiting?.filedAt ?? null,
        resolveSeason: sumRecorded(
          (await metricOverDays(ctx, 'support_time_to_resolution_h', days)).map((r) => r?.buckets),
        ),
        depthByDay: depthRows.map((r) => {
          if (r === null || metricDigestOf(r).notRecorded) return null;
          const meta = (r.meta ?? {}) as Record<string, number>;
          return Object.fromEntries(
            SUPPORT_KEYS.filter((k) => (meta[k] ?? 0) > 0).map((k) => [k, meta[k] as number]),
          ) as Partial<Record<SupportKey, number>>;
        }),
      };
    }

    return {
      season,
      opensOn,
      days,
      keepingUp: {
        openFlags,
        oldestOpenFlag,
        resolvedWeek,
        resolveSeason: resolvedSeason,
        queueByDay,
        support,
      },
    };
  },
});

// ── Showing up ──────────────────────────────────────────────────────────────────────────────────

const PULSE_KEYS = [
  'reports',
  'comments',
  'kudos',
  'photos',
  'hazards',
  'accounts',
  'signedIn',
  'contributors',
] as const;
type PulseKey = (typeof PULSE_KEYS)[number];
type PulseSeries = {
  daily: Array<number | null>;
  total: number;
  over?: number;
  /**
   * Contributors only (B01-2b): each day's first-timers — whose first-ever contribution fell that
   * day — `null` on a day the walk hasn't told; and how many of the season's were new.
   */
  split?: { daily: Array<number | null>; newPeople: number | null };
};

/** Each strip's daily rollup. */
const PULSE_METRIC = {
  reports: 'reports_created',
  comments: 'comments_created',
  kudos: 'positive_reactions',
  photos: 'photos_added',
  hazards: 'hazards_created',
  accounts: 'signups',
  signedIn: 'signed_in',
  contributors: 'daily_contributors',
} as const satisfies Record<PulseKey, MetricKey>;

/** The `season_reach` id set each strip's *over* (or distinct total) is counted from. */
const OVER_SET = {
  reports: 'posts',
  comments: 'commented',
  kudos: 'kudosPeople',
  photos: 'photographed',
  hazards: 'hazardBodies',
} as const;

/**
 * The strips from their daily rows and the season's reach. A count strip's total and *over* come
 * from the reach (the whole season, exactly); a people strip's total is the reach's distinct count;
 * new accounts add up their days, so they are a total only when every day was recorded. Without
 * what a strip's total needs — the reach not yet walked, or its set capped — the strip is `null`,
 * never a zero beside real days.
 */
function pulseFrom(
  daily: Record<PulseKey, Array<number | null>>,
  reach: Reach | null,
  days: readonly string[],
): Record<PulseKey, PulseSeries | null> {
  const out = {} as Record<PulseKey, PulseSeries | null>;
  const uncapped = (name: string) => reach !== null && !reach.capped.includes(name);
  for (const key of PULSE_KEYS) {
    if (days.length === 0) {
      out[key] = null;
      continue;
    }
    if (key === 'accounts') {
      const total = wholeTotal(daily.accounts);
      out[key] = total === null ? null : { daily: daily.accounts, total };
    } else if (key === 'signedIn' || key === 'contributors') {
      out[key] =
        reach !== null && uncapped(key)
          ? {
              daily: daily[key],
              total: reach.people[key],
              ...(key === 'contributors' && { split: contributorSplit(reach, days) }),
            }
          : null;
    } else {
      out[key] =
        reach !== null && uncapped(OVER_SET[key])
          ? { daily: daily[key], total: reach.counts[key], over: reach.over[key] }
          : null;
    }
  }
  return out;
}

export const showingUp = query({
  args: seasonArg,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'metrics.read');
    const { now, season, opensOn, days } = windowOf(args.season, args.now);
    const week = lastDays(now, 7);

    // ── This week (not season-ranged) ────────────────────────────────────────────────────────
    const weekReports = await ctx.db
      .query('reports')
      .withIndex('by_moderation_and_skate_end_time', (q) =>
        q
          .eq('moderationStatus', 'visible')
          .gte('skateEndTime', week.from)
          .lt('skateEndTime', week.to),
      )
      .take(WEEK_CAP + 1);
    const reportsCapped = weekReports.length > WEEK_CAP;
    const reports = reportsCapped
      ? null
      : { count: weekReports.length, people: new Set(weekReports.map((r) => r.authorId)).size };

    const added = await ctx.db
      .query('profiles')
      .withIndex('by_created_at', (q) => q.gte('createdAt', week.from))
      .take(WEEK_CAP + 1);
    const total = await accountsTotal(ctx);
    const accounts =
      added.length > WEEK_CAP || total === null || total.capped
        ? null
        : { added: added.length, total: total.count };

    const signedIn = await weekSignIns(ctx, week.days);
    const contributors = await weekContributors(ctx, week, weekReports);

    // ── The season ───────────────────────────────────────────────────────────────────────────
    const daily = Object.fromEntries(
      await Promise.all(
        PULSE_KEYS.map(
          async (key) => [key, await scalarsOver(ctx, PULSE_METRIC[key], days)] as const,
        ),
      ),
    ) as Record<PulseKey, Array<number | null>>;
    const reach =
      days.length === 0 ? null : await seasonRow<Reach>(ctx, 'season_reach', season, days);

    const vantage =
      reach === null
        ? null
        : {
            ...(Object.fromEntries(OBSERVED_FROM.map((k) => [k, reach.vantage[k] ?? 0])) as Record<
              ObservedFrom,
              number
            >),
            unstated: reach.vantage.unstated ?? 0,
          };

    const bounties =
      days.length === 0
        ? null
        : bountyPulse(
            ...(await Promise.all([
              scalarsOver(ctx, 'bounties_posted', days),
              scalarsOver(ctx, 'bounties_fulfilled', days),
            ])),
          );

    return {
      season,
      opensOn,
      days,
      showingUp: {
        week: { reports, accounts, signedIn, contributors },
        pulse: pulseFrom(daily, reach, days),
        bounties,
        vantage,
        mostReported: days.length === 0 ? null : await mostReportedRows(ctx, season, days),
        signInMethods: await signInMethodsNow(ctx),
      },
    };
  },
});

/**
 * The contributors row's split (B01-2b): each day's first-timers from the season's walk, through the
 * last day it covered — a later day, or a walk that couldn't tell who is new, is `null`, never a zero
 * — and how many of the season's contributors were new.
 */
export function contributorSplit(
  reach: Pick<Reach, 'through' | 'firstTimers'>,
  days: readonly string[],
): { daily: Array<number | null>; newPeople: number | null } {
  const told = reach.firstTimers;
  const through = reach.through;
  if (told === undefined || told === null || through === undefined) {
    return { daily: days.map(() => null), newPeople: null };
  }
  return {
    daily: days.map((d) => (d <= through ? (told.byDay[d] ?? 0) : null)),
    newPeople: told.newPeople,
  };
}

/**
 * The *Each day* bounties row (B01-2b): posted and fulfilled per season day, each `null` on a day no
 * rollup recorded; each series' season total is its days' sum, and `null` unless every one of its days
 * is recorded (`wholeTotal`) — each by itself, so a posted day the cap withheld never withholds the
 * fulfilled total.
 */
export function bountyPulse(
  posted: ReadonlyArray<number | null>,
  fulfilled: ReadonlyArray<number | null>,
): {
  posted: Array<number | null>;
  fulfilled: Array<number | null>;
  totals: { posted: number | null; fulfilled: number | null };
} {
  return {
    posted: [...posted],
    fulfilled: [...fulfilled],
    totals: { posted: wholeTotal(posted), fulfilled: wholeTotal(fulfilled) },
  };
}

/**
 * *Signed in* this week, and *on two days or more* of it. `null` unless the sign-in record covers
 * the whole week (it began with B01-1, so its first week is partial) and the read was whole.
 */
async function weekSignIns(
  ctx: QueryCtx,
  days: readonly string[],
): Promise<{ people: number; twoDaysOrMore: number } | null> {
  const first = days[0] as string;
  const last = days[days.length - 1] as string;
  const began = await ctx.db.query('signInDays').withIndex('by_day').first();
  if (began === null || began.day > first) return null;
  const rows = await ctx.db
    .query('signInDays')
    .withIndex('by_day', (q) => q.gte('day', first).lte('day', last))
    .take(WEEK_CAP + 1);
  if (rows.length > WEEK_CAP) return null;
  const perPerson = new Map<string, number>();
  for (const r of rows) perPerson.set(r.userId, (perPerson.get(r.userId) ?? 0) + 1);
  return {
    people: perPerson.size,
    twoDaysOrMore: [...perPerson.values()].filter((n) => n >= 2).length,
  };
}

/**
 * *Contributors* this week — anyone with a standing contribution in it (`lib/contributions`, D253) —
 * and how many contributed for the first time: their earliest standing contribution of any kind is
 * in the week. `null` when a read stopped short; `firstTime` alone is `null` — the count stands —
 * past {@link FIRST_TIME_CAP} people, or when someone's first contribution can't be told.
 * `weekReports` are the week's visible reports, already read (`take(WEEK_CAP + 1)`), so they aren't
 * read twice.
 */
async function weekContributors(
  ctx: QueryCtx,
  week: { from: number; to: number },
  weekReports: readonly Doc<'reports'>[],
): Promise<{ people: number; firstTime: number | null } | null> {
  const { people, capped } = await contributorsBetween(
    ctx,
    week.from,
    week.to,
    WEEK_CAP,
    weekReports,
  );
  // The count is known whenever the reads were whole; who among them is new is a second question,
  // and not being able to answer it for one person never blanks the count.
  if (capped) return null;
  if (people.size > FIRST_TIME_CAP) return { people: people.size, firstTime: null };
  let firstTime = 0;
  for (const id of people) {
    const first = await firstContributionAt(ctx, id);
    if (first === 'unknown') return { people: people.size, firstTime: null };
    if (first !== null && first >= week.from) firstTime++;
  }
  return { people: people.size, firstTime };
}

/**
 * How many people have each way to sign in (D648), from the daily read of Clerk, and when it was read:
 * the newest there is, whichever season is shown. `null` before the first.
 */
async function signInMethodsNow(
  ctx: QueryCtx,
): Promise<{ counts: SignInCounts; readAt: number } | null> {
  const row = await latestMetric(ctx, 'sign_in_methods');
  const counts = signInCountsFrom(row?.meta);
  return row === null || counts === null ? null : { counts, readAt: row.updatedAt };
}

/** The season's most-reported bodies, named; `null` until the walk has ranked them whole. */
async function mostReportedRows(ctx: QueryCtx, season: Season, days: readonly string[]) {
  const ranked = await seasonRow<{
    season: number;
    capped: boolean;
    rows: Array<{
      bodyId: Id<'waterBodies'>;
      reports: number;
      photos: number;
      people: number;
      lastReportAt: number;
    }>;
  }>(ctx, 'most_reported', season, days);
  if (ranked === null || ranked.capped) return null;
  const out = [];
  for (const row of ranked.rows) {
    const name = await bodyName(ctx, row.bodyId);
    if (name !== null) out.push({ ...row, bodyId: row.bodyId as string, name });
  }
  return out;
}

// ── Coverage by state ───────────────────────────────────────────────────────────────────────────

/**
 * Listed bodies, each counted once, and per state: its listed bodies (from the weekly corpus sweep —
 * a property of the corpus, not of the season) and the season's reports, comments, photos, kudos
 * and contributors, by the state each report was filed from. `listedBodies` is `null`, with no rows,
 * until the sweep has run; a state's activity is `null` until the season's walk has.
 */
export const coverage = query({
  args: seasonArg,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'metrics.read');
    const { season, opensOn, days } = windowOf(args.season, args.now);
    const bands = await latestMetric(ctx, 'zoom_band_distribution');
    const states = await latestMetric(ctx, 'state_coverage');
    if (bands?.scalar === undefined || states === null) {
      return { season, opensOn, days, coverage: { listedBodies: null, states: [] } };
    }
    const reach =
      days.length === 0 ? null : await seasonRow<Reach>(ctx, 'season_reach', season, days);
    const bodies = Object.entries((states.meta ?? {}) as Record<string, number>)
      .filter(([key]) => key.endsWith(':bodies') && !key.startsWith('unknown:'))
      .map(([key, n]) => [key.slice(0, -':bodies'.length), n] as const)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return {
      season,
      opensOn,
      days,
      coverage: {
        listedBodies: bands.scalar,
        states: bodies.map(([state, n]) => {
          const s = reach?.states[state];
          const of = (k: 'reports' | 'comments' | 'photos' | 'kudos') =>
            reach === null ? null : (s?.[k] ?? 0);
          return {
            state,
            bodies: n,
            reports: of('reports'),
            comments: of('comments'),
            photos: of('photos'),
            kudos: of('kudos'),
            contributors:
              reach === null || reach.capped.includes(`states.${state}.contributors`)
                ? null
                : (s?.contributors ?? 0),
          };
        }),
      },
    };
  },
});

// ── Text lengths ────────────────────────────────────────────────────────────────────────────────

/** One kind's lengths over the season: its cap now, each day's tally, and the days added up. */
type TextLengthSeries = {
  cap: number;
  /** Aligned with `days`; `null` for a day not recorded (no rollup, or its read hit its cap). */
  daily: Array<(LengthTally & { cap: number }) | null>;
  /** The recorded days added up; `null` when none was. Partial whenever `notRecordedDays > 0`. */
  season: LengthTally | null;
  notRecordedDays: number;
};

/**
 * How long people's capped texts are over a season (the founder's ruling, 2026-11-14), for the screen
 * that will sit beside each cap: per kind, writes per length band against the cap in force, the
 * longest, and the cap. Gated like the rest of Metrics. Counts only. A day nothing recorded is `null`,
 * never zero, and the season's total says how many days it is missing rather than reading as whole.
 */
export const textLengths = query({
  args: seasonArg,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'metrics.read');
    const { season, opensOn, days } = windowOf(args.season, args.now);
    const rows = await metricOverDays(ctx, 'text_lengths', days);
    const kinds = {} as Record<TextLengthKind, TextLengthSeries>;
    for (const kind of TEXT_LENGTH_KINDS) {
      const daily = rows.map((row) => {
        const day = (row?.meta as Record<string, unknown> | undefined)?.[kind];
        return (day ?? null) as (LengthTally & { cap: number }) | null;
      });
      kinds[kind] = {
        cap: TEXT_LENGTH_CAPS[kind],
        daily,
        season: sumTallies(daily),
        notRecordedDays: daily.filter((d) => d === null).length,
      };
    }
    return { season, opensOn, days, kinds };
  },
});
