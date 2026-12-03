/**
 * **The season so far, counted once each** (B01, Overview › Metrics) — the figures a day's rollup
 * can't add up to: how many *people* signed in or contributed this season (a person on ten days is
 * one person), how many *posts* the reports were in, how many *bodies* had hazards; the season's
 * reports by vantage; the most-reported bodies; and the same activity by state.
 *
 * ## A walk, one page per transaction
 *
 * A season's rows are far past what one transaction may read, and a distinct count can't be summed
 * from the days. So this walks the season's rows source by source — reports, comments, kudos,
 * photos, hazards, the other kinds of contribution (D253), sign-ins — one page per transaction,
 * carrying its tallies and id sets forward through its own arguments (the `sweepCorpus` pattern),
 * and writes `season_reach` and `most_reported` once, at the end, stamped on the window's last day.
 * Nothing partial is ever written: a chart never shows a half-walked season as if it were the
 * whole one.
 *
 * **The tally is bounded as a whole**, because it travels as a scheduled function's arguments and
 * those are stored as one document (1 MiB). All its ids together stop at {@link TOTAL_ID_CAP}, any one
 * set at {@link SET_ID_CAP} (Convex refuses an array past 8,192 values) and its bodies at
 * {@link BODY_CAP} (nor an object past 1,024 entries, and the bodies are keyed by id); a figure that
 * would have needed one more is named in `capped`, which the reads return as `null` — a floor is
 * never shown as the count. That is thousands of people a season; past it, moving the id sets into a
 * scratch table is the fix.
 *
 * ## Which season
 *
 * The window is `seasonRecordWindow` (1 October through today, or the whole of a past season): the
 * same rule the charts use. The 6-hourly rollup walks the current season; a past season is walked
 * by hand (`start` with its `season`). Between 1 July and 30 September the window is empty and
 * nothing is walked or written.
 */

import {
  contributionStands,
  metricDay,
  POSITIVE_REACTION_KINDS,
  positiveReactionOf,
  type RollupLinkTally,
  resolveSeason,
  type Season,
  seasonOf,
  seasonRecordSpan,
  seasonRecordWindow,
  signInRetentionFrom,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { firstContributionAt } from './lib/contributions';
import { latestMetricIn } from './lib/metricReads';
import { writeMetricSnapshot } from './lib/metrics';
import { isCountedComment } from './lib/pulse';
import { wireOutcome } from './lib/rollupLinks';

/** Rows read per transaction. Comments, kudos and photos each read their report too. */
const PAGE = 300;

/**
 * Contributors whose first contribution one page looks up: each is six short reads of their first
 * rows (`firstContributionAt`, at most `FIRST_PROBE` rows a kind), so a page reads a few hundred.
 */
export const FIRST_TIMER_PAGE = 25;

/**
 * **A first-timer's day** (B01-2b): a contributor is new on the day their first-ever contribution
 * fell — first ever, across every season, by the one rule (`firstContributionAt`, D253's kinds), on
 * the metric day (UTC) the day strips count by. Folded into `byDay` (and `newPeople`) only when that
 * day is in the season's window; an earlier first is a returning contributor. Pure, for the tests.
 */
export function foldFirstTimer(
  byDay: Record<string, number>,
  first: number,
  window: { firstDay: string; lastDay: string },
): boolean {
  const day = metricDay(first);
  if (day < window.firstDay || day > window.lastDay) return false;
  byDay[day] = (byDay[day] ?? 0) + 1;
  return true;
}

/**
 * The most ids the whole tally carries — every set, every state's and every body's people together.
 * About 35 bytes each as an argument, so this keeps the tally near half a megabyte.
 */
export const TOTAL_ID_CAP = 15_000;

/**
 * The most ids any one set carries: each set travels as one array, and Convex refuses an array past
 * 8,192 values — the scheduled step would fail and the walk end without writing.
 */
export const SET_ID_CAP = 8_192;

/**
 * The most bodies the most-reported tally carries. The tally keys them by id, and Convex refuses an
 * object past 1,024 entries. Past it, the ranking is capped.
 */
export const BODY_CAP = 1_000;

/** How many bodies the most-reported ranking keeps. */
export const MOST_REPORTED_ROWS = 20;

/** The sources, in walk order. */
export const STAGES = [
  'reports',
  'comments',
  'kudos',
  'photos',
  'hazards',
  'alerts',
  'publicAccess',
  'putIns',
  'requests',
  'signIns',
  'firstTimers',
] as const;
type Stage = (typeof STAGES)[number];

/** One state's season: counts, and its contributors as an id set while walking. */
type StateTally = {
  reports: number;
  comments: number;
  photos: number;
  kudos: number;
  people: string[];
};

/** What the walk carries from page to page. Plain data — it travels as a function argument. */
export type Tally = {
  counts: { reports: number; comments: number; kudos: number; photos: number; hazards: number };
  vantage: Record<string, number>;
  sets: {
    posts: string[];
    commented: string[];
    kudosPeople: string[];
    photographed: string[];
    hazardBodies: string[];
    signedIn: string[];
    contributors: string[];
  };
  states: Record<string, StateTally>;
  bodies: Record<string, { reports: number; photos: number; people: string[]; last: number }>;
  capped: string[];
  /** The season's sign-in rows were erased by retention (D254): signed-in can't be counted now. */
  signInsGone?: boolean;
  /**
   * The season's first-timers (B01-2b): how many contributors' first-ever contribution fell on each
   * day of it, and how many in all. Counted last, over the contributors set; `'firstTimers'` in
   * `capped` when anyone's first contribution can't be told.
   */
  firstTimers?: Record<string, number>;
  newPeople?: number;
};

export function emptyTally(): Tally {
  return {
    counts: { reports: 0, comments: 0, kudos: 0, photos: 0, hazards: 0 },
    vantage: {},
    sets: {
      posts: [],
      commented: [],
      kudosPeople: [],
      photographed: [],
      hazardBodies: [],
      signedIn: [],
      contributors: [],
    },
    states: {},
    bodies: {},
    capped: [],
  };
}

/** The state a report was filed from (its point-derived place), or `unknown`. */
const stateOf = (report: Doc<'reports'> | null): string => report?.place?.state ?? 'unknown';

/**
 * A page's working copy of the tally: the id arrays as sets, written back by `pack`. The caps are
 * the module's unless a test asks for smaller ones.
 */
export function unpack(
  t: Tally,
  caps: { ids: number; bodies: number; perSet?: number } = { ids: TOTAL_ID_CAP, bodies: BODY_CAP },
) {
  const perSet = caps.perSet ?? SET_ID_CAP;
  const sets = Object.fromEntries(
    Object.entries(t.sets).map(([k, ids]) => [k, new Set(ids)]),
  ) as Record<keyof Tally['sets'], Set<string>>;
  const statePeople = new Map(
    Object.entries(t.states).map(([state, s]) => [state, new Set(s.people)]),
  );
  const bodyPeople = new Map(Object.entries(t.bodies).map(([id, b]) => [id, new Set(b.people)]));
  const capped = new Set(t.capped);
  let total =
    [...Object.values(sets)].reduce((n, set) => n + set.size, 0) +
    [...statePeople.values()].reduce((n, set) => n + set.size, 0) +
    [...bodyPeople.values()].reduce((n, set) => n + set.size, 0);

  let bodyCount = Object.keys(t.bodies).length;

  /**
   * Add to a set while the tally — and the set itself — has room; past it, the figure that needed
   * the id is capped.
   */
  const addTo = (set: Set<string>, id: string, name: string) => {
    if (set.has(id)) return;
    if (total >= caps.ids || set.size >= perSet) {
      capped.add(name);
      return;
    }
    set.add(id);
    total++;
  };
  const state = (code: string): StateTally => {
    const s = t.states[code] ?? { reports: 0, comments: 0, photos: 0, kudos: 0, people: [] };
    t.states[code] = s;
    if (!statePeople.has(code)) statePeople.set(code, new Set());
    return s;
  };
  const statePerson = (code: string, id: string) => {
    state(code);
    addTo(statePeople.get(code) as Set<string>, id, `states.${code}.contributors`);
  };
  const contributor = (id: string) => addTo(sets.contributors, id, 'contributors');
  /** A body's running tally, made on its first report; `undefined` once the ranking is full. */
  const body = (id: string) => {
    const known = t.bodies[id];
    if (known !== undefined) return known;
    if (bodyCount >= caps.bodies) {
      capped.add('mostReported');
      return undefined;
    }
    const made = { reports: 0, photos: 0, people: [] as string[], last: 0 };
    t.bodies[id] = made;
    bodyCount++;
    bodyPeople.set(id, new Set());
    return made;
  };

  const pack = (): Tally => ({
    ...t,
    sets: Object.fromEntries(Object.entries(sets).map(([k, s]) => [k, [...s]])) as Tally['sets'],
    states: Object.fromEntries(
      Object.entries(t.states).map(([code, s]) => [
        code,
        { ...s, people: [...(statePeople.get(code) ?? [])] },
      ]),
    ),
    bodies: Object.fromEntries(
      Object.entries(t.bodies).map(([id, b]) => [
        id,
        { ...b, people: [...(bodyPeople.get(id) ?? [])] },
      ]),
    ),
    capped: [...capped],
  });

  return { sets, addTo, state, statePerson, contributor, body, bodyPeople, capped, pack };
}

/** A report this page needs, read once per page. */
async function reportsById(
  ctx: MutationCtx,
  ids: ReadonlyArray<Id<'reports'> | undefined>,
): Promise<Map<string, Doc<'reports'> | null>> {
  const out = new Map<string, Doc<'reports'> | null>();
  for (const id of ids) {
    if (id === undefined || out.has(id)) continue;
    out.set(id, await ctx.db.get(id));
  }
  return out;
}

/** One page of one stage: the rows it read, folded into the tally. */
async function walkPage(
  ctx: MutationCtx,
  stage: Stage,
  span: { from: number; to: number; firstDay: string; lastDay: string },
  cursor: string | null,
  tally: Tally,
): Promise<{ tally: Tally; isDone: boolean; continueCursor: string }> {
  const w = unpack(tally);
  const t = tally;
  const opts = { cursor, numItems: PAGE };

  switch (stage) {
    case 'reports': {
      const page = await ctx.db
        .query('reports')
        .withIndex('by_moderation_and_skate_end_time', (q) =>
          q
            .eq('moderationStatus', 'visible')
            .gte('skateEndTime', span.from)
            .lt('skateEndTime', span.to),
        )
        .paginate(opts);
      for (const r of page.page) {
        t.counts.reports++;
        if (r.postId !== undefined) w.addTo(w.sets.posts, r.postId, 'posts');
        const vantage = r.observedFrom ?? 'unstated';
        t.vantage[vantage] = (t.vantage[vantage] ?? 0) + 1;
        const code = stateOf(r);
        w.state(code).reports++;
        // A report its author withdrew is counted nowhere as a contribution (D253).
        if (contributionStands.report(r)) {
          w.contributor(r.authorId);
          w.statePerson(code, r.authorId);
        }
        const body = w.body(r.waterBodyId);
        if (body !== undefined) {
          body.reports++;
          body.photos += r.photoIds.length;
          body.last = Math.max(body.last, r.skateEndTime);
          w.addTo(w.bodyPeople.get(r.waterBodyId) as Set<string>, r.authorId, 'mostReported');
        }
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'comments': {
      const page = await ctx.db
        .query('comments')
        .withIndex('by_created_at', (q) => q.gte('createdAt', span.from).lt('createdAt', span.to))
        .paginate(opts);
      const counted = page.page.filter(isCountedComment);
      const reports = await reportsById(
        ctx,
        counted.map((c) => c.reportId),
      );
      for (const c of counted) {
        t.counts.comments++;
        w.addTo(w.sets.commented, c.reportId, 'commented');
        // A comment is chatter on a report, not a contribution (D253): counted, never a contributor.
        w.state(stateOf(reports.get(c.reportId) ?? null)).comments++;
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'kudos': {
      const page = await ctx.db
        .query('reportRatings')
        .withIndex('by_created_at', (q) => q.gte('createdAt', span.from).lt('createdAt', span.to))
        .paginate(opts);
      const positive = page.page.filter((r) => positiveReactionOf(r.verdict) !== null);
      const reports = await reportsById(
        ctx,
        positive.map((r) =>
          r.targetType === 'report'
            ? (ctx.db.normalizeId('reports', r.targetId) ?? undefined)
            : undefined,
        ),
      );
      for (const r of positive) {
        t.counts.kudos++;
        w.addTo(w.sets.kudosPeople, r.raterId, 'kudosPeople');
        // Kudos on a hazard count in the season's total; only a report says which state it is in.
        if (r.targetType === 'report') w.state(stateOf(reports.get(r.targetId) ?? null)).kudos++;
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'photos': {
      const page = await ctx.db
        .query('photos')
        .withIndex('by_created_at', (q) => q.gte('createdAt', span.from).lt('createdAt', span.to))
        .paginate(opts);
      const attached = page.page.filter((p) => p.reportId !== undefined);
      const reports = await reportsById(
        ctx,
        attached.map((p) => p.reportId),
      );
      for (const p of attached) {
        const reportId = p.reportId as Id<'reports'>;
        t.counts.photos++;
        w.addTo(w.sets.photographed, reportId, 'photographed');
        w.state(stateOf(reports.get(reportId) ?? null)).photos++;
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'hazards': {
      const page = await ctx.db
        .query('hazards')
        .withIndex('by_created_at', (q) => q.gte('createdAt', span.from).lt('createdAt', span.to))
        .paginate(opts);
      for (const h of page.page) {
        t.counts.hazards++;
        w.addTo(w.sets.hazardBodies, h.waterBodyId, 'hazardBodies');
        if (contributionStands.hazard(h)) w.contributor(h.createdByUserId);
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    // The other kinds of contribution (D253): each adds its standing authors, nothing else. They
    // sit on bodies, put-ins and lots, which can span states, so only reports are counted by state.
    case 'alerts': {
      const page = await ctx.db
        .query('accessAlerts')
        .withIndex('by_created_at', (q) => q.gte('createdAt', span.from).lt('createdAt', span.to))
        .paginate(opts);
      for (const a of page.page) {
        if (contributionStands.accessAlert(a)) w.contributor(a.createdByUserId);
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'publicAccess': {
      const page = await ctx.db
        .query('contentFlags')
        .withIndex('by_reason_created', (q) =>
          q.eq('reason', 'no_public_access').gte('createdAt', span.from).lt('createdAt', span.to),
        )
        .paginate(opts);
      for (const f of page.page) {
        if (contributionStands.noPublicAccess(f)) w.contributor(f.flaggerId);
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'putIns': {
      const page = await ctx.db
        .query('putIns')
        .withIndex('by_source_created', (q) =>
          q.eq('source', 'official').gte('createdAt', span.from).lt('createdAt', span.to),
        )
        .paginate(opts);
      for (const p of page.page) {
        if (contributionStands.putIn(p) && p.createdByUserId !== undefined) {
          w.contributor(p.createdByUserId);
        }
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'requests': {
      const page = await ctx.db
        .query('waterBodyRequests')
        .withIndex('by_created_at', (q) => q.gte('createdAt', span.from).lt('createdAt', span.to))
        .paginate(opts);
      for (const r of page.page) {
        if (contributionStands.corpusRequest(r)) w.contributor(r.requesterId);
      }
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
    case 'firstTimers': {
      // The contributors set is whole once every kind of contribution has been walked; a set that
      // ran past its cap can't say who is new.
      if (w.capped.has('contributors')) {
        w.capped.add('firstTimers');
        return { tally: w.pack(), isDone: true, continueCursor: cursor ?? '' };
      }
      const people = t.sets.contributors;
      const offset = cursor === null ? 0 : Number(cursor);
      const byDay = { ...(t.firstTimers ?? {}) };
      let newPeople = t.newPeople ?? 0;
      // The page's lookups together (each already reads its six kinds side by side), folded in order.
      const firsts = await Promise.all(
        people
          .slice(offset, offset + FIRST_TIMER_PAGE)
          .map((id) => firstContributionAt(ctx, id as Id<'profiles'>)),
      );
      for (const first of firsts) {
        if (first === 'unknown') w.capped.add('firstTimers');
        else if (first !== null && foldFirstTimer(byDay, first, span)) newPeople++;
      }
      const next = offset + FIRST_TIMER_PAGE;
      return {
        tally: { ...w.pack(), firstTimers: byDay, newPeople },
        isDone: next >= people.length,
        continueCursor: String(next),
      };
    }
    case 'signIns': {
      // A season older than the sign-in record keeps (D254) has had its rows erased: what is left
      // can't be counted. The final write keeps what an earlier walk recorded, or says not recorded.
      if (span.firstDay < signInRetentionFrom(Date.now())) {
        return {
          tally: { ...w.pack(), signInsGone: true },
          isDone: true,
          continueCursor: cursor ?? '',
        };
      }
      // A season the record never reached — it began after the season's last day, or has no row at
      // all — has nothing to count: not recorded, never a measured zero.
      if (cursor === null) {
        const began = await ctx.db.query('signInDays').withIndex('by_day').first();
        if (began === null || began.day > span.lastDay) {
          w.capped.add('signedIn');
          return { tally: w.pack(), isDone: true, continueCursor: '' };
        }
      }
      const page = await ctx.db
        .query('signInDays')
        .withIndex('by_day', (q) => q.gte('day', span.firstDay).lte('day', span.lastDay))
        .paginate(opts);
      for (const s of page.page) w.addTo(w.sets.signedIn, s.userId, 'signedIn');
      return { tally: w.pack(), isDone: page.isDone, continueCursor: page.continueCursor };
    }
  }
}

/** The ranking: most reports first, then the most recently reported. */
export function mostReported(
  bodies: Tally['bodies'],
  limit = MOST_REPORTED_ROWS,
): Array<{
  bodyId: string;
  reports: number;
  photos: number;
  people: number;
  lastReportAt: number;
}> {
  return Object.entries(bodies)
    .map(([bodyId, b]) => ({
      bodyId,
      reports: b.reports,
      photos: b.photos,
      people: b.people.length,
      lastReportAt: b.last,
    }))
    .sort(
      (a, b) =>
        b.reports - a.reports ||
        b.lastReportAt - a.lastReportAt ||
        a.bodyId.localeCompare(b.bodyId),
    )
    .slice(0, limit);
}

/** What `season_reach` stores: the tally with its id sets counted. */
export function reachMeta(season: Season, through: string, t: Tally) {
  return {
    season,
    through,
    counts: t.counts,
    over: {
      reports: t.sets.posts.length,
      comments: t.sets.commented.length,
      kudos: t.sets.kudosPeople.length,
      photos: t.sets.photographed.length,
      hazards: t.sets.hazardBodies.length,
    },
    people: { signedIn: t.sets.signedIn.length, contributors: t.sets.contributors.length },
    vantage: t.vantage,
    states: Object.fromEntries(
      Object.entries(t.states).map(([code, s]) => [
        code,
        {
          reports: s.reports,
          comments: s.comments,
          photos: s.photos,
          kudos: s.kudos,
          contributors: s.people.length,
        },
      ]),
    ),
    kinds: [...POSITIVE_REACTION_KINDS],
    // Each day's new contributors and the season's, through `through`; `null` when the walk couldn't
    // tell who is new (a capped set, a first contribution it can't date).
    firstTimers: t.capped.includes('firstTimers')
      ? null
      : { byDay: t.firstTimers ?? {}, newPeople: t.newPeople ?? 0 },
    capped: t.capped,
  };
}

/**
 * A re-walk never replaces a recorded figure with *not recorded*: walking a season whose sign-in
 * rows retention erased (D254) keeps the signed-in figure an earlier walk stored for it — counted
 * then, from rows that were whole — and only says *not recorded* when none was. (Every other figure
 * is read in full from rows still kept, so the walk may correct it.)
 *
 * The earlier figure is the one the reads show: the newest `season_reach` row in the season's
 * window (`latestMetricIn`, as `metrics.seasonRow` reads it), not only a row stamped on the
 * window's last day. The row this walk writes becomes the newest, so it carries what they showed.
 */
async function keepRecordedSignIns(
  ctx: MutationCtx,
  season: Season,
  span: { firstDay: string; lastDay: string },
  meta: ReturnType<typeof reachMeta>,
  tally: Tally,
): Promise<ReturnType<typeof reachMeta>> {
  if (tally.signInsGone !== true) return meta;
  const earlier = await latestMetricIn(ctx, 'season_reach', [span.firstDay, span.lastDay]);
  const was = earlier?.meta as ReturnType<typeof reachMeta> | undefined;
  if (was !== undefined && was.season === season && !was.capped.includes('signedIn')) {
    return { ...meta, people: { ...meta.people, signedIn: was.people.signedIn } };
  }
  return { ...meta, capped: [...meta.capped, 'signedIn'] };
}

const stageValidator = v.union(...STAGES.map((s) => v.literal(s)));

/**
 * Walk a season (default: the one now falls in). Nothing happens while its window is empty.
 * `pnpm --filter @skating/convex exec convex run seasonReach:start '{"season":2025}'` walks a past one.
 */
export const start = internalMutation({
  args: {
    season: v.optional(v.number()),
    /**
     * The metrics rollup's tick (B01-8h-1, provisional D411): the walk is that rollup's `seasonReach`
     * link, carried page to page, and its last page records the link. Absent (by hand, the
     * backfill), nothing is recorded.
     */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const season = resolveSeason(args.season, seasonOf(now));
    const span = seasonRecordSpan(season, now);
    const { days } = seasonRecordWindow(season, now);
    const firstDay = days[0];
    const lastDay = days[days.length - 1];
    if (span === null || firstDay === undefined || lastDay === undefined) {
      return { season, walking: false };
    }
    // The span is fixed here and carried: a page re-deriving it after midnight would change the
    // query under its cursor.
    await ctx.scheduler.runAfter(0, internal.seasonReach.step, {
      season,
      span: { ...span, firstDay, lastDay },
      stage: STAGES[0],
      cursor: null,
      tally: emptyTally(),
      ...(args.tickAt !== undefined ? { tickAt: args.tickAt } : {}),
    });
    return { season, walking: true };
  },
});

/** One page of the walk; the last page of the last stage writes the two snapshots. */
export const step = internalMutation({
  args: {
    season: v.number(),
    span: v.object({ from: v.number(), to: v.number(), firstDay: v.string(), lastDay: v.string() }),
    stage: stageValidator,
    cursor: v.union(v.string(), v.null()),
    // The tally is plain data the walk itself built; its shape is `Tally`.
    tally: v.any(),
    /**
     * The metrics rollup's tick, when the walk is its link (optional, so a step scheduled before
     * the record still runs, recording nothing).
     */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, { season, span, stage, cursor, tally, tickAt }) => {
    const page = await walkPage(ctx, stage, span, cursor, tally as Tally);
    const carry = tickAt !== undefined ? { tickAt } : {};
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.seasonReach.step, {
        season,
        span,
        stage,
        cursor: page.continueCursor,
        tally: page.tally,
        ...carry,
      });
      return { done: false };
    }
    const next = STAGES[STAGES.indexOf(stage) + 1];
    if (next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.seasonReach.step, {
        season,
        span,
        stage: next,
        cursor: null,
        tally: page.tally,
        ...carry,
      });
      return { done: false };
    }

    await writeMetricSnapshot(ctx, 'season_reach', span.lastDay, {
      meta: await keepRecordedSignIns(
        ctx,
        season,
        span,
        reachMeta(season, span.lastDay, page.tally),
        page.tally,
      ),
    });
    await writeMetricSnapshot(ctx, 'most_reported', span.lastDay, {
      meta: {
        season,
        through: span.lastDay,
        rows: mostReported(page.tally.bodies),
        capped: page.tally.capped.includes('mostReported'),
      },
    });
    // The rollup's link, recorded as the walk ends (B01-8h-1): its own small transaction, so this
    // page never writes the run row.
    if (tickAt !== undefined) {
      await ctx.scheduler.runAfter(0, internal.analyticsRollup.recordLink, {
        tickAt,
        link: 'seasonReach',
        startedAt: tickAt,
        outcome: wireOutcome({ ok: true, tally: walkTally(page.tally) }),
      });
    }
    return { done: true };
  },
});

/**
 * **The walk as its rollup link's tally** (B01-8h-1): two metrics written; one capped scan, the
 * walk itself (`seasonWalk`), at its cap when its tally or a set or the ranking filled, and as full as the nearer of
 * its two caps (all its ids against {@link TOTAL_ID_CAP}, its bodies against {@link BODY_CAP}). A
 * capped ranking is `most_reported` written from a partial walk; a capped figure of `season_reach`
 * is saved as no number (the reads return `null`), so it is not listed.
 */
export function walkTally(t: Tally): RollupLinkTally {
  const ids =
    Object.values(t.sets).reduce((n, set) => n + set.length, 0) +
    Object.values(t.states).reduce((n, s) => n + s.people.length, 0) +
    Object.values(t.bodies).reduce((n, b) => n + b.people.length, 0);
  const bodies = Object.keys(t.bodies).length;
  const byIds = {
    scan: 'seasonWalk' as const,
    rows: Math.min(ids, TOTAL_ID_CAP),
    cap: TOTAL_ID_CAP,
  };
  const byBodies = { scan: 'seasonWalk' as const, rows: Math.min(bodies, BODY_CAP), cap: BODY_CAP };
  const fuller = byBodies.rows / byBodies.cap > byIds.rows / byIds.cap ? byBodies : byIds;
  // At its cap: the whole tally, one set, or the ranking full (`capped` also names figures the walk
  // couldn't count for other reasons — a sign-in record that never reached the season — which aren't).
  const full =
    ids >= TOTAL_ID_CAP ||
    bodies >= BODY_CAP ||
    Object.values(t.sets).some((set) => set.length >= SET_ID_CAP) ||
    t.capped.includes('mostReported');
  return {
    metrics: 2,
    scans: 1,
    capsHit: full ? 1 : 0,
    fullest: fuller.rows > 0 ? fuller : null,
    partial: t.capped.includes('mostReported') ? ['most_reported'] : [],
  };
}
