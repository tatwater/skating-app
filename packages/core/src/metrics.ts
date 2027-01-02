/**
 * The in-house analytics vocabulary (Phase 07-2 / D37) — **one file**, the same way `reputationConfig.ts`
 * single-sources the tuning constants.
 *
 * Every number the operator surface charts is stored as a **`metricSnapshots` row**, never computed by
 * scanning the live corpus at read time. That's the `listInViewport` lesson (PRs #10/#11) generalized:
 * a read path whose cost scales with the corpus is a read-cap crash waiting for the corpus to grow. So
 * the charts read pre-aggregated rows, and there are exactly two ways a row gets written:
 *
 *   - **`counter`** — *maintain-on-write.* The event leaves no queryable trace behind (a
 *     weather-explained contradiction is a `continue`; a truncated viewport is a `console.warn`), so
 *     the event site bumps today's row as it happens. Forward-only by construction — these series
 *     start the day they ship and fill going forward.
 *   - **`rollup`** — *sweep-by-cron.* The data IS in the tables, so a once-a-day job computes a bounded
 *     aggregate. Backfillable, because the source rows are still there.
 *
 * This module holds the vocabulary + the pure bucketing math; the Convex layer owns the writes
 * (`lib/metrics.ts`), the cron owns the rollups (`analyticsRollup.ts`), and the web control-room owns
 * the pairing of each constant with the chart that tunes it.
 *
 * **Days are UTC.** A metric day is a `YYYY-MM-DD` UTC string — lexicographically sortable, so a date
 * range is an index range. Northeast-US local days would smear an hour or two of activity into the
 * neighboring bucket; at the granularity these charts are read (weeks of trend), that's noise, and a
 * timezone-aware day key would make the cron's idempotency depend on when it ran.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Day keys
// ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC `YYYY-MM-DD` day an epoch-ms timestamp falls in — a `metricSnapshots.date`. */
export function metricDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Start-of-day (UTC, epoch ms) for a `YYYY-MM-DD` key — the inverse of `metricDay`. */
export function metricDayStart(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`);
}

/**
 * The `count` most recent day keys ending at `endMs`'s day, oldest first — the x-axis of every time
 * series. Generated rather than read from the table so a day with no activity renders as a real zero
 * instead of silently collapsing the axis.
 */
export function metricDayRange(endMs: number, count: number): string[] {
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i--) days.push(metricDay(endMs - i * DAY_MS));
  return days;
}

/**
 * A once-per-UTC-day latch: the returned function answers `true` the first time it is asked on a
 * metric day and `false` for the rest of that day. The clients use it to re-send the app-open sync
 * when an app left open (backgrounded, a tab in the background) comes back on a new day, so the
 * per-day sign-in record (`signInDays`) sees a returning person without a call on every focus.
 */
export function onceADay(): (now: number) => boolean {
  let last: string | undefined;
  return (now) => {
    const day = metricDay(now);
    if (day === last) return false;
    last = day;
    return true;
  };
}

/**
 * Was something open — filed at `openedAt`, closed at `closedAt` (absent while still open) — at any
 * moment of `[from, to)`? Its open span is half-open, `[openedAt, closedAt)`, so it counts on the day
 * it was filed and on the day it closed, and an item closed in the same instant it was filed was
 * never open. The support queue's daily depth (`support_queue_depth`) counts tickets with this.
 */
export function wasOpenDuring(
  span: { openedAt: number; closedAt?: number },
  from: number,
  to: number,
): boolean {
  const closedAt = span.closedAt ?? Number.POSITIVE_INFINITY;
  return span.openedAt < closedAt && span.openedAt < to && closedAt > from;
}

// ─────────────────────────────────────────────────────────────────────────────
// Histograms
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Index of the bucket `value` falls in, given ascending **lower edges**. Edge `i` owns
 * `[edges[i], edges[i+1])`, and the last edge is an open-ended overflow bucket. A value below the
 * first edge lands in bucket 0 (the edges always start at the domain minimum), so nothing is dropped —
 * a histogram that silently discards its tails is worse than no histogram.
 */
export function bucketIndex(value: number, edges: readonly number[]): number {
  let i = 0;
  while (i + 1 < edges.length && value >= (edges[i + 1] as number)) i++;
  return i;
}

/** Bucket counts for `values` against ascending lower `edges` — `histogram(...).length === edges.length`. */
export function histogram(values: readonly number[], edges: readonly number[]): number[] {
  const counts = new Array<number>(edges.length).fill(0);
  for (const value of values) {
    const i = bucketIndex(value, edges);
    counts[i] = (counts[i] as number) + 1;
  }
  return counts;
}

/** Axis labels for a bucket-edge array — `"15–59"`, with the last rendered open-ended (`"250+"`). */
export function bucketLabels(edges: readonly number[]): string[] {
  return edges.map((lo, i) => {
    const next = edges[i + 1];
    if (next === undefined) return `${lo}+`;
    return next - lo === 1 ? `${lo}` : `${lo}–${next - 1}`;
  });
}

/**
 * Reputation-point histogram edges (D50). Deliberately **straddling the three
 * `TRUST_CLASS_THRESHOLDS` (15 / 60 / 150)** rather than being evenly spaced: the question this chart
 * answers is "do the class cutoffs bunch or spread people?", which you can only see if a cutoff is a
 * bucket boundary. Even spacing would hide a pile-up sitting just under `trusted`.
 */
export const REPUTATION_POINT_BUCKETS = [0, 5, 15, 30, 60, 100, 150, 250] as const;

/** Contradiction-count histogram edges — hinged on `CONTRADICTION_FLAG_THRESHOLD` (3). */
export const CONTRADICTION_COUNT_BUCKETS = [0, 1, 2, 3, 5, 10] as const;

/**
 * Hour-scale histogram edges, used for both **time-to-bounty-fulfillment** and **hazard age at
 * confirmation**. Log-ish, because both distributions are heavily front-loaded (most bounties that get
 * fulfilled are fulfilled fast) and a linear axis would put everything in bucket 0.
 */
export const HOUR_BUCKETS = [0, 6, 12, 24, 48, 72, 168, 336] as const;

// ─────────────────────────────────────────────────────────────────────────────
// The metric vocabulary
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How a metric's payload is shaped, so the chart layer knows what to render without special-casing
 * each key: a `scalar` is one number per day, `buckets` is a histogram, and `meta` is a small labeled
 * record (a funnel, a composition breakdown, a per-type table).
 */
export type MetricShape = 'scalar' | 'buckets' | 'meta';

export interface MetricSpec {
  /** Human label for the chart title / stat tile. */
  label: string;
  /** What the number means and what it tells you — rendered under the chart in the control-room. */
  description: string;
  /**
   * How a row gets written.
   *
   * - `counter` — bumped at the event site (forward-only).
   * - `rollup` — computed by the daily cron from our own tables.
   * - `external` — measured against a **third-party catalog** by an ETL pass, on that catalog's
   *   own release cadence. The cron must not try to compute these and will find nothing to sweep;
   *   the series is sparse by design (one row per release, not one per day) and is read through
   *   `analytics.catalogHistory` rather than the dense day-range `analytics.series`.
   */
  kind: 'counter' | 'rollup' | 'external';
  shape: MetricShape;
  /** Bucket edges, for `shape: 'buckets'` metrics. */
  edges?: readonly number[];
}

/**
 * Every metric key the app writes. Adding a key here is the *only* way a new number enters the
 * operator surface, so the control-room can enumerate what exists rather than hard-coding a list that
 * drifts from what the cron actually writes.
 */
export const METRICS = {
  // ── App health (tunes the operator, not a constant) ────────────────────────
  reports_created: {
    label: 'Reports',
    description: 'Visible reports whose skate ended this day — the app’s core activity signal.',
    kind: 'rollup',
    shape: 'scalar',
  },
  signups: {
    label: 'New accounts',
    description: 'Profiles created this day.',
    kind: 'rollup',
    shape: 'scalar',
  },
  active_contributors: {
    label: 'Active contributors',
    description:
      'Distinct people with a standing contribution in the trailing 7 days — a report, a hazard, an access alert, a not-publicly-accessible report, a put-in placed, a corpus request or a suggested lake camera we approved — the number that decides whether every other rate here is signal or noise.',
    kind: 'rollup',
    shape: 'scalar',
  },
  hazards_created: {
    label: 'Hazards',
    description: 'Hazards created this day.',
    kind: 'rollup',
    shape: 'scalar',
  },

  // ── Bounties (FRESH_REPORT_HOURS, BOUNTY_REOPEN_*, MAX_OPEN_BOUNTIES_PER_DAY, lifetime, reward) ──
  bounty_outcomes: {
    label: 'Bounty outcomes',
    description:
      'The lifetime outcome funnel: open / fulfilled / expired / canceled. A high expired-without-fulfillment share means the lifetime or the reward is wrong — people are asking and nobody is answering.',
    kind: 'rollup',
    shape: 'meta',
  },
  bounty_time_to_fulfillment_h: {
    label: 'Time to fulfillment',
    description:
      'Hours from bounty create to the fulfilling report, for bounties fulfilled in the trailing 30 days. Tunes how long a bounty stays open — a lifetime far beyond the tail is just clutter.',
    kind: 'rollup',
    shape: 'buckets',
    edges: HOUR_BUCKETS,
  },
  bounty_gate_decisions: {
    label: 'Gate decisions',
    description:
      'Every bounty-create attempt by verdict: allowed / suppressed by fresh eyes / capped by the daily limit. Mostly-suppressed means the fresh-report window is too long; mostly-capped means the daily limit on open bounties is too tight.',
    kind: 'rollup',
    shape: 'meta',
  },
  bounty_weather_reopen_rate: {
    label: 'Weather-reopen rate',
    description:
      'Share of attempts where a freeze/thaw since the suppressing report flipped a would-be block into an allow. Flat zero through a real thaw means the freezing and thawing degree-hour thresholds are set too high to ever fire.',
    kind: 'rollup',
    shape: 'scalar',
  },
  bounty_cap_hit_rate: {
    label: 'Daily-cap hit rate',
    description:
      'Share of attempts rejected by the rolling per-requester cap. The empirical case for (or against) the deferred limit on how many bounties one person can have open — if a handful of requesters account for all of it, the cap is doing its job and the lever is unnecessary.',
    kind: 'rollup',
    shape: 'scalar',
  },

  // ── Trust & points (TRUST_CLASS_THRESHOLDS, POINT_WEIGHTS) ─────────────────
  reputation_points_hist: {
    label: 'Reputation distribution',
    description:
      'Reputation points across active accounts, bucketed across the 15 / 60 / 150 class cutoffs. The single best view of whether the thresholds bunch or spread people.',
    kind: 'rollup',
    shape: 'buckets',
    edges: REPUTATION_POINT_BUCKETS,
  },
  point_source_composition: {
    label: 'Point sources',
    description:
      'Share of awarded points by reason over the trailing 30 days. Tunes the points each action earns: if submitted reports dominate, volume is masquerading as trust.',
    kind: 'rollup',
    shape: 'meta',
  },

  // ── Enforcement (CONTRADICTION_FLAG_THRESHOLD, the weather gate, AUTO_LOW_QUALITY_*) ──
  contradiction_detected: {
    label: 'Disagreements considered',
    description:
      'Disagreeing report PAIRS the settle loop weighed before the weather gate — counted per settle, so a report re-examined by a later neighbor is counted again. NOT a strict superset of the two stages below (those count reports, not pairs); read the three as "how the gate behaves", not "a ⊇ b ⊇ c".',
    kind: 'counter',
    shape: 'scalar',
  },
  contradiction_weather_explained: {
    label: 'Explained away by weather',
    description:
      'Disagreements the weather gate dismissed as an honest "the ice changed" (a fetch that FAILED is not counted here — an outage must not read as a permissive gate). If this explains away almost everything, the 48 FDH / 36 TDH gate is too permissive to catch anyone.',
    kind: 'counter',
    shape: 'scalar',
  },
  contradiction_escalated: {
    label: 'Reports escalated',
    description:
      'REPORTS newly flagged as a weather-unexplained, un-corroborated minority (counted once, when the flag is first raised — a re-settle or a self-correcting clear does not move it). The only stage that touches a contributor.',
    kind: 'counter',
    shape: 'scalar',
  },
  contradiction_count_hist: {
    label: 'Contradictions per contributor',
    description:
      'Distribution of each account’s private count of contradicted reports, hinged on the flag threshold of 3. A long tail past 3 means the threshold is filing more flags than a human can judge.',
    kind: 'rollup',
    shape: 'buckets',
    edges: CONTRADICTION_COUNT_BUCKETS,
  },
  flag_dispositions: {
    label: 'Flag dispositions',
    description:
      'How flags resolved this day, by reason and by upheld-vs-dismissed. Mostly-dismissed low-quality flags mean the unhelpful-vote threshold that files them is too low; mostly-dismissed false-report flags mean the contradiction threshold is.',
    kind: 'counter',
    shape: 'meta',
  },

  // ── Hazards (HAZARD_DECAY tiers, HAZARD_CORROBORATION_MIN_CONFIRMS) ────────
  hazard_confirm_outcomes: {
    label: 'Confirmation outcomes',
    description:
      'Per hazard type: still-here / healing-but-unsafe / fully-healed verdicts this day. A type that keeps getting "still here" past its stale line is decaying too fast — the empirical check on the whole hazard-decay research table.',
    kind: 'rollup',
    shape: 'meta',
  },
  hazard_age_at_confirm_h: {
    label: 'Age at confirmation',
    description:
      'Hours between a hazard’s first report and a confirmation, against each hazard type’s fresh and aging cutoffs. Confirmations clustering past the aging cutoff mean the tier is short.',
    kind: 'rollup',
    shape: 'buckets',
    edges: HOUR_BUCKETS,
  },

  recurrence_clusters_by_seasons: {
    label: 'Patterns by winters observed',
    description:
      'Stored cross-season clusters by how many distinct winters each was reported in. This is what turns "how many patterns go public if I raise the minimum seasons for a public pattern" from a guess into a number — the bar is the one constant a skater ever feels, and it should be moved against a distribution rather than a hunch. A pile at 1 is a young corpus, not a broken engine.',
    kind: 'rollup',
    shape: 'meta',
  },
  hazard_merges: {
    label: 'Merges and unmerges',
    description:
      'Pins folded into one row this day, against the ones a moderator pulled back apart. The app used to fold overlapping pins together by itself and doesn’t anymore, so an automatic merge is from before it stopped.',
    kind: 'rollup',
    shape: 'meta',
  },

  // ── Display / map (the minVisibleZoom curve, MAX_VIEWPORT_LIMIT) ───────────
  zoom_band_distribution: {
    label: 'Bodies by zoom band',
    description:
      'Listed water bodies by the zoom they first show at — how many bodies the display-score curve makes eligible at each zoom. Compare a band against the 256-row viewport cap: once a band holds far more than that, any dense viewport at that zoom is being truncated, and the curve (not the cap) is the thing to move.',
    kind: 'rollup',
    shape: 'meta',
  },

  // ── Operational health (tunes the operator) ────────────────────────────────
  flag_queue_depth: {
    label: 'Open flags',
    description:
      'Flags still open or under review at rollup time, split by the safety priority lane.',
    kind: 'rollup',
    shape: 'meta',
  },
  flag_oldest_open_age_h: {
    label: 'Oldest open flag',
    description:
      'Age in hours of the oldest unresolved flag — the queue’s worst case, not its average.',
    kind: 'rollup',
    shape: 'scalar',
  },
  flag_time_to_resolution_h: {
    label: 'Flag resolution time',
    description: 'Hours from flag to resolution, for flags resolved this day.',
    kind: 'rollup',
    shape: 'buckets',
    edges: HOUR_BUCKETS,
  },
  support_volume: {
    label: 'Support tickets',
    description: 'Tickets opened this day by category — the highest-signal channel in alpha.',
    kind: 'rollup',
    shape: 'meta',
  },
  /**
   * **Forward-only, though the rollup writes it** (B01, founder call 2026-11-10). A ticket is erased
   * with its submitter's account (D33), so the table can't say what last month's queue held; this
   * series is the only record of it, and it starts the day it ships. That is why it is computed for
   * today and yesterday only and the day backfill never touches it.
   */
  support_queue_depth: {
    label: 'Open support tickets',
    description:
      'Tickets open at any point this day, by category — the support queue’s daily depth. A ticket counts on every day from the one it was filed to the one it was resolved. Final once the day has closed.',
    kind: 'rollup',
    shape: 'meta',
  },
  support_time_to_resolution_h: {
    label: 'Support resolution time',
    description: 'Hours from ticket to resolution, for tickets resolved this day.',
    kind: 'rollup',
    shape: 'buckets',
    edges: HOUR_BUCKETS,
  },

  // ── The console's Overview › Metrics (B01) ──────────────────────────────────
  // Day-scoped and replayable: the day backfill writes them for any past day from rows still on disk.
  comments_created: {
    label: 'Comments',
    description:
      'Visible comments written this day, with how many reports they were on — the Metrics pulse’s comments strip.',
    kind: 'rollup',
    shape: 'scalar',
  },
  photos_added: {
    label: 'Photos',
    description:
      'Photos uploaded this day that belong to a report, with how many reports they were on. A photo never attached is not counted.',
    kind: 'rollup',
    shape: 'scalar',
  },
  /**
   * Kudos (the founder, 2026-11-13): **positive reactions**, by kind (`POSITIVE_REACTION_KINDS`).
   * Today the one kind is a helpful rating; a thumbs-down is never counted and never subtracts. A later
   * reaction kind is a new key in `meta`, not a new metric.
   */
  positive_reactions: {
    label: 'Kudos',
    description:
      'Positive reactions given this day, by kind — today the helpful ratings on reports and hazards. A thumbs-down is not a negative kudos and is never counted.',
    kind: 'rollup',
    shape: 'meta',
  },
  signed_in: {
    label: 'Signed in',
    description:
      'People who opened the app signed in this day, from the sign-in days record. Not written for days before that record began.',
    kind: 'rollup',
    shape: 'scalar',
  },
  daily_contributors: {
    label: 'Contributors',
    description:
      'Distinct people with a standing contribution this day: a report whose skate ended on it, or a hazard, an access alert, a not-publicly-accessible report, a put-in placed, a corpus request or a suggested lake camera (once approved) made on it. Comments are not contributions.',
    kind: 'rollup',
    shape: 'scalar',
  },
  /**
   * How long the capped texts written this day were (the founder, 2026-11-14): per kind, how many writes
   * fell in each band against the cap in force, the longest, and the cap — counts only, never the text.
   * A kind whose day's read hit its cap is `null` in `meta` (not recorded). Forward-only: a day before
   * the record began, or older than its events are kept, is never written.
   */
  text_lengths: {
    label: 'Text lengths',
    description:
      'Report notes, photo captions and flag notes written this day: writes per length band against the cap, the longest, and the cap in force. Counts only.',
    kind: 'rollup',
    shape: 'meta',
  },
  /**
   * Bounties, each on the day it happened (B01-2b): `bounties_posted` counts every bounty created this
   * day, whatever became of it; `bounties_fulfilled` every bounty whose requester's helpful thumb
   * fulfilled it this day, whenever it was posted. One rule for each (`bountyDays.ts`).
   */
  bounties_posted: {
    label: 'Bounties posted',
    description:
      'Bounties posted this day, whatever became of them — a bounty later fulfilled, canceled or expired still counts on the day it was posted.',
    kind: 'rollup',
    shape: 'scalar',
  },
  bounties_fulfilled: {
    label: 'Bounties fulfilled',
    description:
      'Bounties fulfilled this day (their requester thumbed a fulfilling report helpful), whenever they were posted. Canceled and expired bounties are never fulfilled; a bounty fulfilled before its time was stamped is not counted.',
    kind: 'rollup',
    shape: 'scalar',
  },
  // Point-in-time: stamped on the day they were measured and overwritten by the next tick.
  accounts_total: {
    label: 'Accounts',
    description:
      'Every account that exists, at rollup time. Marked short when the scan stopped at its cap, which makes the number a floor.',
    kind: 'rollup',
    shape: 'scalar',
  },
  sign_in_methods: {
    label: 'Ways to sign in',
    description:
      'Of everyone with an account, how many have only their email, and how many have Google, Apple, a passkey or a phone number connected. Somebody with two is counted in both. It says what is connected, not what was used.',
    kind: 'rollup',
    shape: 'meta',
  },
  season_reach: {
    label: 'Season reach',
    description:
      'The season so far, from 1 October: its reports, comments, report photos, kudos and hazards; what they were spread over (posts, reports, people, bodies) and the people signed in and contributing, each counted once; reports by vantage; and the same counts by state. A figure whose walk stopped short is marked as short.',
    kind: 'rollup',
    shape: 'meta',
  },
  most_reported: {
    label: 'Most-reported bodies',
    description:
      'The season’s most-reported bodies, from 1 October: visible reports, their photos, distinct people and the last report, top twenty.',
    kind: 'rollup',
    shape: 'meta',
  },

  // ── Additional tracked stats (numbers first, charts if they earn them) ─────
  photo_orphans: {
    label: 'Orphaned photos',
    description:
      'Photos referenced by no report or hazard. Feeds the deferred GC-cron decision — build it when this number starts growing, not before.',
    kind: 'rollup',
    shape: 'scalar',
  },
  weather_strip_coverage: {
    label: 'Weather-strip coverage',
    description:
      'Trailing-30-day reports classified by the strip state they’d render in right now — hidden (younger than 6 hours), strip, or aged (older than 14 days). Tunes that window directly: a corpus that is mostly aged means the strip expires before people stop reading the report.',
    kind: 'rollup',
    shape: 'meta',
  },
  report_rejected_future_skate: {
    label: 'Future-skate rejections',
    description:
      'Reports rejected for a skate time too far in the future. Persistent non-zero means real clock skew is costing people reports, not that people are lying.',
    kind: 'counter',
    shape: 'scalar',
  },
  state_coverage: {
    label: 'Coverage by state',
    description:
      'Listed water bodies and trailing-30-day reports per state — which of the regions we launched in actually took, and where expansion should go next.',
    kind: 'rollup',
    shape: 'meta',
  },

  // ── External catalogs (A07a) ───────────────────────────────────────────────
  /**
   * **This one is expected to read zero for a while, and that is the point.**
   *
   * USGS retired NHD in 2023 and replaced it with the 3D Hydrography Program, whose promise is
   * hydrography traced from LiDAR rather than compiled at 1:24,000. Where that elevation-derived
   * hydrography (EDH) does not exist yet, 3DHP simply republishes NHD — and it says so per feature in
   * `workunitid`, which reads the literal string `NHD` for a fallback and an EDH work-unit id
   * otherwise. So this is a first-party provenance label, not our inference.
   *
   * Measured 2026-08-03 against the FY26 staged release: **0 of 274,994** features in our five states
   * are elevation-derived. Nationally it is 14,024 of 7,158,943 — 0.196%. Watching this climb is
   * watching the base map under the whole product get re-surveyed.
   */
  catalog_edh_coverage: {
    label: 'Elevation-derived hydrography',
    description:
      'Share of 3DHP water bodies in our five states traced from LiDAR rather than inherited from the retired NHD. USGS labels each feature with the work unit it came from, so it is their claim, not our inference. Expected to sit near zero for years and then step up a work unit at a time.',
    kind: 'external',
    shape: 'scalar',
  },
} as const satisfies Record<string, MetricSpec>;

export type MetricKey = keyof typeof METRICS;

/**
 * `METRICS` widened to the common spec shape. The `satisfies` above keeps each entry's literal type
 * (so `METRICS.contradiction_count_hist.edges` is exact where it's known statically), but that same
 * precision means the union has no common `edges` member for code iterating the catalog generically.
 * This view is that code's entry point.
 */
export const METRIC_SPECS: Record<MetricKey, MetricSpec> = METRICS;

/** Every metric key — the cron's checklist and the control-room's index. */
export const METRIC_KEYS = Object.keys(METRICS) as MetricKey[];

/** The keys written at the event site (forward-only). */
export const COUNTER_METRIC_KEYS = METRIC_KEYS.filter((k) => METRICS[k].kind === 'counter');

/**
 * The keys measured against a third-party catalog by an ETL pass (A07a).
 *
 * Split out for the same reason `COUNTER_METRIC_KEYS` is: **every key must have exactly one writer**,
 * and the three families together have to account for the whole catalog. That invariant used to be
 * "counter or rollup" and is asserted in the tests — adding a third family without naming it would
 * have left these keys looking like rollups the cron simply forgot to compute.
 */
export const EXTERNAL_METRIC_KEYS = METRIC_KEYS.filter((k) => METRICS[k].kind === 'external');

/** The keys the daily cron sweeps from our own tables. */
export const ROLLUP_METRIC_KEYS = METRIC_KEYS.filter((k) => METRICS[k].kind === 'rollup');

// ─────────────────────────────────────────────────────────────────────────────
// Rollup helpers (pure — the cron does DB reads, this does the arithmetic)
// ─────────────────────────────────────────────────────────────────────────────

/** Tally occurrences of each key in `values` into a plain record — the `meta` shape's workhorse. */
export function countBy<T extends string>(values: readonly T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

/**
 * A share of a total, `0` when the total is zero. Rates are stored as fractions (not percents) so a
 * chart can format them; and a zero denominator is a real "no attempts", never `NaN` on an axis.
 */
export function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/** Hours between two epoch-ms timestamps, floored at 0 (clock skew must not produce a negative age). */
export function hoursBetween(from: number, to: number): number {
  return Math.max(0, (to - from) / (60 * 60 * 1000));
}
