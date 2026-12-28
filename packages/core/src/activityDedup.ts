/**
 * One skate, several sources: which recording is *the* recording (A08 §2.4a; D68's precedence
 * discipline, second application).
 *
 * Someone can connect two things that both saw the same session — most plausibly a watch **and** an
 * aggregator, e.g. Garmin plus Apple HealthKit re-exporting the Garmin recording. One skate, two
 * rows, and — once the `activity_detected` sweep exists — two "add a report?" prompts for the same
 * afternoon, which is where the user notices a data problem we could have caught.
 *
 * **This is unreachable today.** `native` is the only provider producing rows and Strava is push-only
 * (we send to them, they send us nothing). It is settled here anyway, before the second source lands,
 * because the first symptom of not having it would be a double notification. The two constants below
 * want one round of eyeballing against real dual-source data before they're trusted; they are pinned
 * by tests, not by evidence.
 *
 * ## The match rule
 *
 * Same user, time intervals that **overlap**, starts within {@link ACTIVITY_DEDUP_START_WINDOW_MS},
 * and a compatible resolved body (equal, or one unresolved). Two recordings of one skate rarely share
 * timestamps — a watch trims differently, a phone starts in the parking lot — so a start-time equality
 * test would miss most real duplicates.
 *
 * ## The precedence ladder
 *
 * **A copy its author put on a report comes before any that isn't on one** (D512): they chose it, and
 * may have trimmed it on purpose, so it stays that report's track and stands for the skate, and every
 * copy on no report is set aside under it. The ladder below is for copies nobody has chosen between,
 * and for which of two reported copies the lake's map draws.
 *
 * Keep the best copy, and keep it *as* the best copy rather than merging geometries — a merge invents
 * a track nobody skated. The ladder sorts on two axes at once, **fidelity and displayability**, and
 * displayability is the one that can't be fixed by better hardware:
 *
 * 1. our native recorder — full fidelity, our own idempotency key, unambiguously ours to display;
 * 2. a direct watch connection — watch-grade GPS, ingested under that provider's own terms;
 * 3. an aggregator — usually carrying someone else's recording, often downsampled by the round trip;
 * 4. a Strava-sourced copy, last: D24 records that Strava's terms restrict showing one user's Strava
 *    data to other users, so a Strava copy may be one we can't draw on the public aggregate at all.
 *
 * The loser is never deleted — it is marked superseded (`supersededByActivityId`), the same posture as
 * water-body dedup: two devices genuinely saw this, the record is cheap, and a deletion is
 * unrecoverable if the ladder was wrong. A report's link never moves: a copy on a report loses only to
 * another copy on a report, and keeps its own.
 */

/** Starts more than this far apart are two skates, however much they overlap. Tunable; see above. */
export const ACTIVITY_DEDUP_START_WINDOW_MS = 10 * 60 * 1000;

/** The input shape — the fields of a `gpsActivities` row the rule reads. */
export interface DedupActivity {
  id: string;
  userId: string;
  provider: string;
  startTime: number;
  endTime?: number;
  waterBodyId?: string;
  /**
   * Every body the skate touched, when it spanned more than one (`gpsActivities.waterBodyIds`). Two
   * recordings of a lake-and-channel skate can disagree about which body was *primary* — the phone
   * sampled more points on the lake, the watch more in the channel — and comparing primaries alone
   * would call them two skates and prompt twice.
   */
  waterBodyIds?: readonly string[];
  /** On a report: its author's own choice of copy, so it stands before every one that isn't. */
  onReport?: boolean;
}

/** Lower is better. Unknown providers rank with `other`, below everything named. */
export const ACTIVITY_PROVIDER_RANK: Readonly<Record<string, number>> = {
  native: 0,
  garmin: 1,
  coros: 1,
  polar: 1,
  apple_health: 2,
  google_health_connect: 2,
  strava: 3,
  other: 4,
};

export function activityProviderRank(provider: string): number {
  return ACTIVITY_PROVIDER_RANK[provider] ?? ACTIVITY_PROVIDER_RANK.other ?? 4;
}

/**
 * Whether two rows are plausibly the same skate. Symmetric. An activity with no `endTime` is treated
 * as an instant at its start, so it overlaps another only if that one spans its start — which is what
 * a watch that reported "started 14:02" and nothing else can honestly claim.
 */
export function activitiesMatch(
  a: DedupActivity,
  b: DedupActivity,
  startWindowMs = ACTIVITY_DEDUP_START_WINDOW_MS,
): boolean {
  if (a.id === b.id || a.userId !== b.userId) return false;
  if (Math.abs(a.startTime - b.startTime) > startWindowMs) return false;
  const aEnd = a.endTime ?? a.startTime;
  const bEnd = b.endTime ?? b.startTime;
  if (a.startTime > bEnd || b.startTime > aEnd) return false;
  return bodiesCompatible(a, b);
}

/**
 * Equal primaries, one side unresolved, or any body in common across a spanning skate. Two resolved
 * recordings that share no body at all are two skates whatever their clocks say.
 */
function bodiesCompatible(a: DedupActivity, b: DedupActivity): boolean {
  if (a.waterBodyId === undefined || b.waterBodyId === undefined) return true;
  if (a.waterBodyId === b.waterBodyId) return true;
  const aAll = a.waterBodyIds ?? [a.waterBodyId];
  const bAll = b.waterBodyIds ?? [b.waterBodyId];
  return aAll.some((id) => bAll.includes(id));
}

/**
 * Sort key for the ladder: a copy on a report first, then the better provider, then the earlier start
 * (the longer recording of the same session, usually), then id for determinism.
 */
export function compareActivityPrecedence(a: DedupActivity, b: DedupActivity): number {
  const chosen = Number(b.onReport === true) - Number(a.onReport === true);
  if (chosen !== 0) return chosen;
  const rank = activityProviderRank(a.provider) - activityProviderRank(b.provider);
  if (rank !== 0) return rank;
  if (a.startTime !== b.startTime) return a.startTime - b.startTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface DedupResult {
  /** The best copy of each distinct skate, in precedence order. */
  winners: DedupActivity[];
  /**
   * Each loser and the copy that supersedes it: a winner, or, for a copy on no report, one on a report
   * that lost to another report's.
   */
  superseded: { loser: DedupActivity; winner: DedupActivity }[];
}

/**
 * Partition one user's activities into winners and superseded losers. Greedy in ladder order: each
 * activity either matches an already-chosen winner (and is superseded by it) or becomes a winner. A
 * loser is compared against winners only, never against other losers, so a chain A~B~C where A≁C
 * still resolves to one winner (A) — two devices that both saw B's skate saw the same skate. Except
 * that a copy on a report stands for its skate whether or not it won, so one on no report that matches
 * it is never a winner beside it.
 */
export function dedupActivities(
  activities: readonly DedupActivity[],
  startWindowMs = ACTIVITY_DEDUP_START_WINDOW_MS,
): DedupResult {
  const ordered = [...activities].sort(compareActivityPrecedence);
  const winners: DedupActivity[] = [];
  const superseded: DedupResult['superseded'] = [];
  for (const candidate of ordered) {
    const same = (w: DedupActivity) => activitiesMatch(w, candidate, startWindowMs);
    const winner =
      winners.find(same) ??
      (candidate.onReport === true
        ? undefined
        : superseded.map((s) => s.loser).find((l) => l.onReport === true && same(l)));
    if (winner) superseded.push({ loser: candidate, winner });
    else winners.push(candidate);
  }
  return { winners, superseded };
}
