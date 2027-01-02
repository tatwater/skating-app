/**
 * "Temporarily inaccessible" as a decaying community claim, not a note (A06d Workstream 3 / D73).
 *
 * ## Why this isn't a text field
 *
 * *"Road closed south of the gate until repairs are done"* is the most useful sentence on a lake page
 * and the one most certain to be wrong. It is correct the day it's written and wrong by spring, and
 * nothing in the system knows the difference — because nothing in the system is *asked*. So an access
 * blocker is modeled the way a hazard is: somebody asserts it, other people confirm or deny it, and
 * absent either it goes away on its own.
 *
 * ## The one thing this must not borrow from hazards
 *
 * **A locked gate does not thaw.** The D56 weather multiplier makes an ice hazard fade faster through
 * a warm week, which is right for ice and catastrophic here: a February thaw would silently expire
 * every road closure in the corpus, and the failure would be invisible because expiring is what alerts
 * are *supposed* to do. So the decay here is a plain TTL extended by confirmation, and this module
 * imports nothing from `hazardWeatherDecay`. The temptation to reuse `HAZARD_DECAY` wholesale is real,
 * which is why the absence is stated rather than merely arranged.
 *
 * ## The seasonal rule, and the exception the founder took
 *
 * Community alerts hard-expire at the A05a season boundary: the map starts each winter clean and the
 * community re-establishes what is actually true, which is also the cheapest possible re-survey.
 * **A moderator-pinned `official` alert is exempt** (founder call, 2026-08-10) — it is the analogue of
 * an `official` put-in, it carries a name and an audit row, and it stays until a moderator clears it.
 * That exemption is why `official` is a *status* rather than a flag: it keeps pinned rows out of the
 * expiry sweep's index range entirely (see `ACCESS_ALERT_STATUSES`).
 */

/** Why a launch or lot is unreachable. `other` carries free text; the rest are the common cases. */
export const ACCESS_ALERT_REASONS = [
  'road_closed',
  'gate_locked',
  'not_plowed',
  'lot_full',
  'private_no_access',
  'other',
] as const;
export type AccessAlertReason = (typeof ACCESS_ALERT_REASONS)[number];

/**
 * What a skater found *at* a launch or lot that did not stop them (A10 / D197) — "plank needed at
 * the boat launch", "pull-off is sheer ice, park on the road". These ride the same `accessAlerts`
 * row as the blockers above, so they decay, corroborate and carry a Report as provenance for free.
 *
 * **A separate set from `ACCESS_ALERT_REASONS`, and the separation is load-bearing.** `accessPoints.ts`
 * puts the target of *every* live alert into `blockedIds`, and directions demote a blocked launch. A
 * plank is not a blocker; a muddy launch is not a locked gate. Keeping the two sets disjoint is what
 * lets the reader tell "you can't get in" from "bring a plank" without a flag on the row, and what
 * keeps a condition out of the blocker demotion by construction. The row's `reason` is the union
 * (`ACCESS_REASONS`, A10-2 §7.2); `blockedIds` is built from the blockers alone.
 */
export const ACCESS_CONDITION_REASONS = [
  'icy_lot',
  'mud_at_launch',
  'plank_needed',
  'walk_in',
  'plowed_trail',
  'lot_plowed',
  'snowed_in',
  'other_condition',
] as const;
export type AccessConditionReason = (typeof ACCESS_CONDITION_REASONS)[number];

/**
 * The conditions a skater taps (D620). `other_condition` isn't one: it's what a line written with nothing
 * tapped is filed as, so the words alone are enough.
 */
export const ACCESS_CONDITION_CHOICES = ACCESS_CONDITION_REASONS.filter(
  (reason) => reason !== 'other_condition',
);
export type AccessConditionChoice = Exclude<AccessConditionReason, 'other_condition'>;

/**
 * The ones a reader of prose may suggest. Not every choice: it offers what its prompt was measured on, and
 * *Lot plowed* came later. Adding it here changes what the model is asked, so it waits for that measuring.
 */
export const ACCESS_READ_CHOICES = ACCESS_CONDITION_CHOICES.filter(
  (reason) => reason !== 'lot_plowed',
);

/**
 * The problems a report can name as well (D743). Each works just as it does from the lake's page: it lowers
 * that launch in directions until two people say it's open. Only the ones somebody standing at the lot or
 * the gate that day can see for themselves; a closed road or a private launch is the lake page's to say.
 */
export const ACCESS_REPORT_PROBLEMS = [
  'gate_locked',
  'not_plowed',
  'lot_full',
] as const satisfies readonly AccessAlertReason[];
export type AccessReportProblem = (typeof ACCESS_REPORT_PROBLEMS)[number];

/** Every chip under *What did you find there?*, in the order it's shown, on both apps. */
export const ACCESS_REPORT_CHOICES = [
  'icy_lot',
  'mud_at_launch',
  'plank_needed',
  'walk_in',
  'plowed_trail',
  'lot_plowed',
  'not_plowed',
  'snowed_in',
  'lot_full',
  'gate_locked',
] as const satisfies readonly (AccessConditionChoice | AccessReportProblem)[];
export type AccessReportChoice = (typeof ACCESS_REPORT_CHOICES)[number];

/** Is this something a report has a chip for? */
export function isAccessReportChoice(reason: string): reason is AccessReportChoice {
  return (ACCESS_REPORT_CHOICES as readonly string[]).includes(reason);
}

/** What a report may file, and so what an edit of it may take off: its chips, and a line by itself. */
export const ACCESS_REPORT_REASONS = [...ACCESS_REPORT_CHOICES, 'other_condition'] as const;
export type AccessReportReason = (typeof ACCESS_REPORT_REASONS)[number];

export function isAccessReportReason(reason: string): reason is AccessReportReason {
  return (ACCESS_REPORT_REASONS as readonly string[]).includes(reason);
}

/**
 * The chip that can't be true of the same lot on the same day, so picking one lets go of the other. Only
 * inside one report: on the lake's page *Lot plowed* and *Not plowed* stand side by side, each with its own
 * day and its own votes, and neither speaks for the other (D743).
 */
const ACCESS_OPPOSITE: Partial<Record<AccessReportChoice, AccessReportChoice>> = {
  lot_plowed: 'not_plowed',
  not_plowed: 'lot_plowed',
};

export const accessOppositeOf = (reason: string): AccessReportChoice | undefined =>
  isAccessReportChoice(reason) ? ACCESS_OPPOSITE[reason] : undefined;

/**
 * The two reasons that say nothing by themselves (D620): what they mean is all in the note, so one without
 * a note is refused.
 */
export function accessReasonNeedsNote(reason: string): boolean {
  return reason === 'other' || reason === 'other_condition';
}

/** What the server says to one that came without. */
export const ACCESS_NOTE_NEEDED = 'Say what it is in the note.';

/** Under Access while the launch or lot a new report's line was about is no longer picked. */
export const ACCESS_LINE_NEEDS_PLACE =
  'Pick your put-in or lot, or the line you wrote about it won’t go up.';

/** What a note filed with a report is about: the spot its author placed by hand, or the launch or lot it's filed at. */
export const ACCESS_NOTE_ABOUT = ['spot', 'place'] as const;
export type AccessNoteAbout = (typeof ACCESS_NOTE_ABOUT)[number];

/** Are both lines the same words, however they're spaced? Nothing written is the same as nothing. */
export function sameLine(a: string | undefined, b: string | undefined): boolean {
  const words = (line: string | undefined) => line?.replace(/\s+/g, ' ').trim() || undefined;
  return words(a) !== undefined && words(a) === words(b);
}

/**
 * Is a note the line about a spot its author placed by hand (D746)? It is when it's one of `lines`, the report's
 * own, or when the sheet says so. A sheet from before they said can't tell, and `unsaid` is the answer then.
 */
export function noteIsOfSpot(
  note: string | undefined,
  about: AccessNoteAbout | undefined,
  { lines, unsaid }: { lines: readonly (string | undefined)[]; unsaid: boolean },
): boolean {
  if (!note?.trim()) return false;
  if (lines.some((line) => sameLine(line, note))) return true;
  return about === undefined ? unsaid : about === 'spot';
}

/**
 * What an edit found at a launch or lot, less a line that's one of `lines`: what its author wrote of a spot
 * they placed by hand, which can't be said there while the launch is hidden, or once the spot is off (D746).
 * A condition that's nothing without its line goes with it.
 */
export function withoutSpotLine(
  access: ReportAccess,
  lines: readonly (string | undefined)[],
): ReportAccess {
  if (!lines.some((line) => sameLine(line, access.note))) return access;
  const { note: _spots, noteAbout: _about, ...rest } = access;
  return { ...rest, conditions: access.conditions.filter((c) => !accessReasonNeedsNote(c)) };
}

/** What an edit says its author found at the launch and lot, as it's sent (`reports.update`). */
export interface ReportAccess {
  conditions: AccessReportReason[];
  note?: string;
  noteAbout?: AccessNoteAbout;
  offers?: AccessReportReason[];
}

/** The reasons that are the lot's own: they file against it even when a put-in is chosen too (D197). */
const LOT_SHAPED_REASONS: ReadonlySet<string> = new Set([
  'icy_lot',
  'snowed_in',
  'plowed_trail',
  'lot_plowed',
  'not_plowed',
  'lot_full',
]);

/** Under the line for a spot they placed themselves: it's the report's own, and goes nowhere else. */
export const GETTING_ON_NOTE_HINT =
  'This goes on your report only. To tell skaters on the lake’s page, pick a launch or lot it has.';

/** The same while they keep their put-in to themselves: the line says where it is as plainly as a pin. */
export const GETTING_ON_NOTE_KEPT_BACK =
  'With your put-in off the map, this is kept back too. Only you and our moderators see it.';

/** What an author reads on a report that keeps its put-in back (`showPutIn`). Moderators still see it. */
export const ACCESS_KEPT_BACK =
  'Other skaters aren’t shown where you got on or parked. You kept it off this report.';

/** The same once they've written a line about it, which is kept off with the rest. */
export const ACCESS_KEPT_BACK_WITH_LINE =
  'Other skaters aren’t shown where you got on or parked, or what you wrote about it. You kept it all off this report.';

/** And staff, who still see it. */
export const ACCESS_KEPT_BACK_STAFF = 'The skater keeps this off their report. Only staff see it.';

/** Under what they found at a launch or lot a moderator has hidden since. */
export const ACCESS_AT_HIDDEN_SPOT =
  'A moderator has hidden this spot. Only you and our moderators see what you found there.';

/** The same, to staff. */
export const ACCESS_AT_HIDDEN_SPOT_STAFF =
  'A moderator has hidden this spot. Only the skater who found this and staff see it.';

/** Beside the line for a spot they placed, in an edit: what was filed elsewhere isn't touched by it. */
export const ACCESS_FILED_STAYS =
  'Anything you said about a launch or lot when you posted stays as it is, here and on the lake’s page.';

/** And once they've tapped something before marking a spot by hand, since nothing holds it there. */
export const ACCESS_FINDINGS_NEED_PLACE =
  'What you tapped needs a launch or lot from the list, so it won’t go up for a spot you placed.';

/** What an access condition is about: the put-in, or the lot. */
export type AccessConditionTarget =
  | { targetType: 'put_in'; putInId: string }
  | { targetType: 'parking_area'; parkingAreaId: string };

/**
 * Which of a report's two places a condition is about (D197). Lot-shaped ones go to the lot when one is
 * chosen, everything else to the put-in; with only one chosen, everything goes there. `null` with neither:
 * a condition needs a thing to be a condition of. The sheet files by this, and so does an edit.
 */
export function accessConditionTarget(
  reason: string,
  { putInId, parkingAreaId }: { putInId?: string; parkingAreaId?: string },
): AccessConditionTarget | null {
  if (parkingAreaId !== undefined && (putInId === undefined || LOT_SHAPED_REASONS.has(reason)))
    return { targetType: 'parking_area', parkingAreaId };
  return putInId === undefined ? null : { targetType: 'put_in', putInId };
}

/** Is this reason a condition (rides along) rather than a blocker (demotes the launch)? */
export function isAccessCondition(reason: string): reason is AccessConditionReason {
  return (ACCESS_CONDITION_REASONS as readonly string[]).includes(reason);
}

/**
 * The two kinds a reason falls in — stored on the row (`accessAlerts.kind`, A10-3) so the live reads
 * can cap each kind in the index range itself rather than filtering a shared range by reason set.
 */
export const ACCESS_ALERT_KINDS = ['blocker', 'condition'] as const;
export type AccessAlertKind = (typeof ACCESS_ALERT_KINDS)[number];

/** The kind a reason is: a condition rides along, anything else blocks the way in. */
export function accessAlertKindOf(reason: string): AccessAlertKind {
  return isAccessCondition(reason) ? 'condition' : 'blocker';
}

/** Every reason an `accessAlerts` row may carry: the blockers, then the conditions (A10-2 §7.2). */
export const ACCESS_REASONS = [...ACCESS_ALERT_REASONS, ...ACCESS_CONDITION_REASONS] as const;
export type AccessReason = (typeof ACCESS_REASONS)[number];

/**
 * How each reason reads to a skater — short, because it sits beside a launch name. One map for
 * both surfaces so a plank never renders as an "Access problem" on one of them.
 */
export const ACCESS_REASON_LABELS: Record<AccessReason, string> = {
  road_closed: 'Road closed',
  gate_locked: 'Gate locked',
  not_plowed: 'Not plowed',
  lot_full: 'Lot full',
  private_no_access: 'Private — no access',
  other: 'Access problem',
  icy_lot: 'Icy lot',
  mud_at_launch: 'Mud at the launch',
  plank_needed: 'Plank needed',
  walk_in: 'Walk in',
  plowed_trail: 'Plowed trail',
  lot_plowed: 'Lot plowed',
  snowed_in: 'Snowed in',
  other_condition: 'Worth knowing',
};

/**
 * What the picker calls each blocker. `other` is posted as "Access problem", which picks nothing out of a
 * list that is all access problems, so there it's "Something else" (D620).
 */
export const ACCESS_PROBLEM_CHOICE_LABELS: Record<AccessAlertReason, string> = {
  road_closed: ACCESS_REASON_LABELS.road_closed,
  gate_locked: ACCESS_REASON_LABELS.gate_locked,
  not_plowed: ACCESS_REASON_LABELS.not_plowed,
  lot_full: ACCESS_REASON_LABELS.lot_full,
  private_no_access: ACCESS_REASON_LABELS.private_no_access,
  other: 'Something else',
};

/**
 * How a finding stands on a lake's page (D609). `blocked` keeps you off the lake, or as good as:
 * a warning. `caution` gets you there and is worth slowing down for: a warning that never says
 * "blocked". `note` is how you get there, and nobody's bad news.
 */
export const ACCESS_FINDING_CLASSES = ['blocked', 'caution', 'note'] as const;
export type AccessFindingClass = (typeof ACCESS_FINDING_CLASSES)[number];

/** Every finding has a class. A `Record`, so a new reason doesn't compile until it's given one. */
const ACCESS_FINDING_CLASS: Record<AccessReason, AccessFindingClass> = {
  road_closed: 'blocked',
  gate_locked: 'blocked',
  not_plowed: 'blocked',
  lot_full: 'blocked',
  private_no_access: 'blocked',
  other: 'blocked',
  mud_at_launch: 'blocked',
  snowed_in: 'blocked',
  icy_lot: 'caution',
  plank_needed: 'caution',
  walk_in: 'note',
  plowed_trail: 'note',
  // A fact about a lot on a day, never good news about the ice (D3): gray, like the trail.
  lot_plowed: 'note',
  other_condition: 'note',
};

/** The class a stored reason is; one this version doesn't know is a problem until it says otherwise. */
export function accessFindingClass(reason: string): AccessFindingClass {
  return Object.hasOwn(ACCESS_FINDING_CLASS, reason)
    ? ACCESS_FINDING_CLASS[reason as AccessReason]
    : 'blocked';
}

/** The two answers a finding offers the next skater, as its buttons read. */
export interface AccessAnswers {
  holds: string;
  over: string;
}

const STILL_BLOCKED: AccessAnswers = { holds: 'Still blocked', over: 'It’s open' };
const STILL_TRUE: AccessAnswers = { holds: 'Still true', over: 'Not any more' };

/**
 * Every finding's two answers (D609, amended by D757). Apart from its class, because three that are
 * warnings don't *shut* anything: mud, an unplowed lot and a full one read oddly as "Still blocked" and
 * "It's open". Only the words are apart; what each does to a launch, and what a press does, is as it was. A
 * `Record`, so a new reason doesn't compile until it's given its words as well as its class.
 */
const ACCESS_ANSWERS: Record<AccessReason, AccessAnswers> = {
  road_closed: STILL_BLOCKED,
  gate_locked: STILL_BLOCKED,
  private_no_access: STILL_BLOCKED,
  other: STILL_BLOCKED,
  snowed_in: STILL_BLOCKED,
  not_plowed: STILL_TRUE,
  lot_full: STILL_TRUE,
  mud_at_launch: STILL_TRUE,
  icy_lot: STILL_TRUE,
  plank_needed: STILL_TRUE,
  walk_in: STILL_TRUE,
  plowed_trail: STILL_TRUE,
  lot_plowed: STILL_TRUE,
  other_condition: STILL_TRUE,
};

/**
 * The two answers a finding offers, for web and phone alike: that it holds, and that it doesn't any
 * more. The verdicts underneath are the same two whatever the finding. One this version doesn't know is a
 * problem until it says otherwise, as its class is.
 */
export function accessAlertAnswers(reason: string): AccessAnswers {
  return Object.hasOwn(ACCESS_ANSWERS, reason)
    ? ACCESS_ANSWERS[reason as AccessReason]
    : STILL_BLOCKED;
}

/**
 * The lifecycle states, and the reason `official` is one of them rather than a boolean.
 *
 * A pinned alert never expires (founder call), so the expiry sweep must never see it. Convex indexes
 * on optional fields **are not sparse** — an absent `expiresAt` sorts *first*, so a bare
 * `lte('expiresAt', now)` range would match every pinned row rather than skipping it, which is a trap
 * this repo has already been bitten by once. Making `official` a distinct status puts it in a
 * different equality prefix of `by_status_expires_at`, so the sweep's range cannot reach it at all and
 * the correctness does not depend on anybody remembering the trap.
 *
 * - `active` — a community claim, decaying. **The only status the expiry sweep reads.**
 * - `official` — moderator-pinned. No TTL, no season boundary; cleared by a moderator or not at all.
 * - `expired` — its TTL ran out, or the season turned.
 * - `resolved` — enough people said it's open again.
 * - `retracted` — it never existed (D65). Different from `resolved`, which means it did and no longer does.
 *
 * **There is deliberately no `hidden`.** Every other moderatable thing in the app carries a
 * `moderationStatus` axis kept separate from its lifecycle, and this one does not need it: the
 * takedown a moderator actually performs on a bogus "gate locked" is **retraction** — the claim was
 * never true — which `retract` already gives them, audited, on anyone's alert. A `hidden` nothing
 * writes is worse than no status at all, because the next reader assumes there is a hide path and
 * builds against it.
 */
export const ACCESS_ALERT_STATUSES = [
  'active',
  'official',
  'expired',
  'resolved',
  'retracted',
] as const;
export type AccessAlertStatus = (typeof ACCESS_ALERT_STATUSES)[number];

/**
 * What a passer-by can say about an existing alert.
 *
 * Deliberately *not* hazards' three-tier vote. That one is shaped by a safety asymmetry — a wrong
 * "all clear" on ice can kill someone, so `fully_healed` needs two votes while `still_there` needs
 * one. A gate is not ice: being wrong in either direction costs a wasted drive, and pretending
 * otherwise would import a caution that has nothing to protect here (D3 is about ice, not access).
 */
export const ACCESS_ALERT_VERDICTS = ['still_blocked', 'open'] as const;
export type AccessAlertVerdict = (typeof ACCESS_ALERT_VERDICTS)[number];

/** What an alert hangs off. Both are access points; only the table differs. */
export const ACCESS_ALERT_TARGETS = ['put_in', 'parking_area'] as const;
export type AccessAlertTarget = (typeof ACCESS_ALERT_TARGETS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long an unconfirmed alert lives.
 *
 * Thirty days is the plan's figure and it is the right order of magnitude for the thing being
 * described: gates, plowing and road work change on a scale of weeks, not hours. Shorter would expire
 * true closures between visits to an out-of-the-way pond; longer would outlive a spring reopening,
 * which is the exact rot A06d §3.1 exists to prevent.
 */
export const ACCESS_ALERT_TTL_MS = 30 * DAY_MS;

/**
 * Distinct skaters who must say "it's open" before an alert resolves.
 *
 * Two rather than one, for the same reason the hazard removal threshold is two: a single passer-by can
 * be at the wrong gate, or find a lot plowed on the one day it was. Unlike hazards, this is not a
 * safety threshold — it is a noise threshold, and it is symmetric with the single confirmation that
 * extends the alert because neither direction is the dangerous one.
 */
export const ACCESS_ALERT_RESOLVE_VOTES = 2;

/** One skater's latest word on one alert. Distinct users, latest vote each — the hazard discipline. */
export interface AccessAlertVote {
  userId: string;
  verdict: AccessAlertVerdict;
  /** When they stood there, not when the row was written — an offline flush must not re-date it. */
  observedAt: number;
}

/** The subset of a stored alert the lifecycle math reads. */
export interface AccessAlertRecord {
  status: AccessAlertStatus;
  createdAt: number;
  /** Who posted it — their own "it's open" settles it (founder ruling, 2026-11-13). */
  createdByUserId?: string;
  /** Absent **only** for `official` pins, which have no TTL by founder call. */
  expiresAt?: number;
}

/** The recomputed lifecycle: what the row should say after a vote or a sweep. */
export interface AccessAlertLifecycle {
  status: AccessAlertStatus;
  expiresAt?: number;
  confirmCount: number;
  denyCount: number;
  lastConfirmedAt?: number;
}

/**
 * When an alert created (or confirmed) at `atMs` should lapse, given the season it belongs to.
 *
 * Two independent bounds, and the **earlier** wins: the plain TTL, and the season end. Expressed as a
 * `min` rather than as two code paths because the whole point of the seasonal rule is that it is not
 * negotiable — an alert must never outlive the evidence for it, and a closure asserted in March with
 * thirty days on the clock would otherwise reach into a season nobody has looked at yet.
 */
export function accessAlertExpiryFor(atMs: number, seasonEndMs: number): number {
  return Math.min(atMs + ACCESS_ALERT_TTL_MS, seasonEndMs);
}

/**
 * Is this alert currently saying anything?
 *
 * `official` is live regardless of the clock — it has no `expiresAt` at all — and that is the whole
 * content of the founder's exemption. An `active` row is live until its TTL passes, which is checked
 * here as well as by the sweep: a row whose expiry has passed but which the cron hasn't reached yet
 * must not annotate a put-in in the meantime, or the sweep's schedule would become a visible
 * behavior.
 */
export function accessAlertIsLive(alert: AccessAlertRecord, nowMs: number): boolean {
  if (alert.status === 'official') return true;
  if (alert.status !== 'active') return false;
  return alert.expiresAt === undefined || alert.expiresAt > nowMs;
}

/**
 * Recompute an alert from the full vote set — the single place the lifecycle turns.
 *
 * Mirrors `deriveHazardLifecycle`'s shape on purpose: counts come from **distinct users' latest
 * votes**, never from an incremented column, so a replayed offline confirmation updates one row and
 * re-derives the same numbers instead of double-counting.
 *
 * Four rules, in precedence order:
 *
 * 0. **The author's own "it's open" resolves it, pinned or not** (founder ruling, 2026-11-13: a
 *    skater reports an unplowed lot, a moderator pins it, the skater later sees it plowed). `resolved`
 *    — it was true and no longer is — never `retracted`, which would say it never existed. Only a
 *    retraction is beyond it: there is no claim left to close.
 * 1. **A pinned or already-closed alert is not moved by votes.** A moderator's pin outranks the crowd
 *    (that is what pinning means), and re-opening a `retracted` row by voting on it would let the
 *    crowd overturn a "this never existed" verdict the author or a moderator issued.
 * 2. **Enough denials resolve it.** `resolved`, not deleted — the row is the record that somebody
 *    checked, and the put-in's history is the only thing that makes the next alert legible.
 * 3. **Otherwise the newest confirmation resets the clock.** A confirmation is evidence gathered
 *    *now*, so the TTL runs from the observation rather than from the original assertion — which is
 *    what lets a genuinely long closure stay up through a winter without anybody re-authoring it.
 *    One older than the assertion itself resets nothing: a report corrected to a later day saw it
 *    after them (D538).
 */
export function deriveAccessAlertLifecycle(
  alert: AccessAlertRecord,
  votes: readonly AccessAlertVote[],
  seasonEndMs: number,
): AccessAlertLifecycle {
  const latestByUser = new Map<string, AccessAlertVote>();
  for (const vote of votes) {
    const held = latestByUser.get(vote.userId);
    if (!held || vote.observedAt > held.observedAt) latestByUser.set(vote.userId, vote);
  }
  const latest = [...latestByUser.values()];
  const confirms = latest.filter((v) => v.verdict === 'still_blocked');
  const denies = latest.filter((v) => v.verdict === 'open');
  const confirmCount = confirms.length;
  const denyCount = denies.length;
  const lastConfirmedAt = confirms.length
    ? Math.max(...confirms.map((v) => v.observedAt))
    : undefined;

  const authorsWord =
    alert.createdByUserId !== undefined ? latestByUser.get(alert.createdByUserId) : undefined;
  if (authorsWord?.verdict === 'open' && alert.status !== 'retracted') {
    return {
      status: 'resolved',
      // A pin carries no expiry; resolving it adds none. A community claim keeps the one it had.
      expiresAt: alert.expiresAt,
      confirmCount,
      denyCount,
      lastConfirmedAt,
    };
  }

  const settled: AccessAlertStatus[] = ['official', 'retracted'];
  if (settled.includes(alert.status)) {
    return {
      status: alert.status,
      expiresAt: alert.expiresAt,
      confirmCount,
      denyCount,
      lastConfirmedAt,
    };
  }

  if (denyCount >= ACCESS_ALERT_RESOLVE_VOTES) {
    return {
      status: 'resolved',
      expiresAt: alert.expiresAt,
      confirmCount,
      denyCount,
      lastConfirmedAt,
    };
  }

  const base = Math.max(lastConfirmedAt ?? alert.createdAt, alert.createdAt);
  return {
    status: alert.status === 'expired' && lastConfirmedAt === undefined ? 'expired' : 'active',
    expiresAt: accessAlertExpiryFor(base, seasonEndMs),
    confirmCount,
    denyCount,
    lastConfirmedAt,
  };
}

/**
 * Which vote buttons an alert offers its viewer — one rule for web and phone. A live community claim
 * takes both votes from anyone; a pinned one takes none, except its own author's "it's open", which
 * settles it pin or no pin (founder ruling, 2026-11-13).
 */
export function accessAlertVoteControls(alert: { official: boolean; isOwn?: boolean }): {
  stillBlocked: boolean;
  open: boolean;
} {
  return { stillBlocked: !alert.official, open: !alert.official || alert.isOwn === true };
}

/** What the grouping reads of a finding. */
interface GroupableFinding {
  note?: string | null | undefined;
  createdAt: number;
}

/**
 * The findings at one place, with the ones one report made together and its line said once (D742). A report
 * files its one line with every condition, so each box held the same words. They're one report's when they
 * carry the same line and were seen at the same moment. That's read off what everyone is shown already: a
 * report may keep its launch back, so nothing here says which report it was.
 *
 * A launch and its lot are shown together, and one report speaks of both, so what each is about doesn't part
 * them. A group stands where its first stood. Each finding is still its own, with its own votes. One with no
 * line is by itself.
 */
export function groupFindings<T extends GroupableFinding>(
  findings: readonly T[],
): { note: string | undefined; findings: T[] }[] {
  const groups = new Map<string, { note: string | undefined; findings: T[] }>();
  findings.forEach((finding, i) => {
    const note = finding.note?.trim() || undefined;
    const key = note === undefined ? `${i}` : JSON.stringify([finding.createdAt, note]);
    const group = groups.get(key);
    if (group) group.findings.push(finding);
    else groups.set(key, { note, findings: [finding] });
  });
  return [...groups.values()];
}
