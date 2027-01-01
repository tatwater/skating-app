/**
 * The operator capability map (D217, Phase B01).
 *
 * One table says who may do each operator thing. The server gates a function by naming a
 * capability (`requireCapability(ctx, 'people.role')` in `packages/convex/convex/lib/auth.ts`); the
 * console asks the same table before it draws a control, and the rail hides a mode the caller can't
 * use. To move the line, change a row here.
 *
 * **A control the server would refuse is never drawn — with one exception.** An admin without the
 * expensive-runs grant (`machinery.expensive`, below) still sees each expensive press, drawn disabled
 * with a tooltip that says what it needs and where it is given, so they know the run exists and who
 * can start it (the founder, 7 Dec 2026). That is the only control the console draws for a viewer the
 * server would refuse by capability; every other row hides its controls from a viewer who lacks it.
 *
 * Each row is the minimum role and whether the capability **writes**. The flag picks the server's
 * gate: a read stays open to an operator who has asked to delete their account (they keep their
 * reads through the 30-day window, D62), a write does not (`requireContributorRole`). A query must
 * name a read capability and a mutation a write one; `capabilities.test.ts` in the Convex package
 * holds every gated function to that.
 *
 * Role model unchanged (D37): `member < moderator < admin`.
 *
 * **Per-person grants (D227).** A few rows need more than a role: the role is necessary, not
 * sufficient, and the person must also hold a named grant stored on their profile. The cost ledger
 * (its invoices and rates) is the first — being an admin does not let you edit it; an admin who
 * holds `canEditLedger` can. Such a row names its `grant`, and every check below (and the server's
 * `requireCapability` / `hasCapability`) reads it, so a grant row is still one row in one map. The
 * second is `canRunExpensive` (`machinery.expensive`): the presses that start a run whose reads or
 * calls cost real money, which an admin needs on top of the press's own capability. Both grants are
 * held, given and taken by the same rules (`lib/grantHolders` on the server).
 */

import type { UserRole } from './types';

/** Role precedence: admin ⊇ moderator ⊇ member (D37). */
export const ROLE_RANK: Readonly<Record<UserRole, number>> = { member: 0, moderator: 1, admin: 2 };

/** Whether `role` is at least `minRole`. */
export function roleMeets(role: UserRole, minRole: UserRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

/** The per-person grants a capability can require, each a boolean field on the profile (D227). */
export const GRANTS = ['canEditLedger', 'canRunExpensive'] as const;
export type Grant = (typeof GRANTS)[number];

/**
 * What an admin without expensive runs is told, in one sentence for both places it is read: the
 * disabled press's tooltip, and the toast when the server refuses a press anyway (the grant taken
 * while the page was open, D426).
 */
export const EXPENSIVE_RUN_REFUSAL =
  'This run is expensive, so it needs the expensive-runs permission. Someone who has it can give it to you on People.';

/** The grants a person holds, read straight off their profile: absent means not held. */
export type HeldGrants = Partial<Record<Grant, boolean>>;

export interface CapabilityRule {
  /** The lowest role that holds it. */
  readonly role: Exclude<UserRole, 'member'>;
  /** Writes are refused to an operator on their way out; reads are not. */
  readonly write: boolean;
  /** Why the line is where it is — the sentence to read before moving it. */
  readonly why: string;
  /** A per-person grant the holder must also carry (D227); the role alone is not enough. */
  readonly grant?: Grant;
}

const read = <R extends CapabilityRule['role']>(role: R, why: string) => ({
  role,
  write: false as const,
  why,
});
const write = <R extends CapabilityRule['role']>(role: R, why: string) => ({
  role,
  write: true as const,
  why,
});
/** A write that also needs a per-person grant (D227). */
const granted = <R extends CapabilityRule['role']>(role: R, grant: Grant, why: string) => ({
  role,
  write: true as const,
  grant,
  why,
});

export const CAPABILITIES = {
  // ── Overview and the audit log ────────────────────────────────────────────────────────────────
  'audit.read': read('moderator', 'The audit feed and every History panel: who did what, and why.'),
  'metrics.read': read(
    'moderator',
    "The Overview's Metrics: counts and rollups, never a person. Support's half also needs inbox.support.read (PII).",
  ),
  'console.colleagues': read(
    'moderator',
    'Who else on staff is in the console now: names and faces.',
  ),
  'console.presence': write(
    'moderator',
    'Be seen in the console by colleagues while on a console page; staff only, nothing about skaters.',
  ),

  // ── Inbox: what a person filed ────────────────────────────────────────────────────────────────
  'inbox.read': read(
    'moderator',
    'Flags, requests, place asks and drawn bodies, with their counts.',
  ),
  'inbox.flag': write('moderator', 'Action or dismiss a flag; the flagger hears the verdict.'),
  'inbox.request': write(
    'moderator',
    'Decide a corpus request. Restore and takedown also need body.remove (D48).',
  ),
  'inbox.drawnBody': write('moderator', "Approve or reject a skater's drawn body."),
  // Every staff member reads and answers support (the founder, 2026-12-14, B06): D37's admin line
  // no longer holds for the Support lane. What rides on the read moves with it: People's Appeals
  // lane, the appeal text on a person's record, the Overview's support count, Metrics' support half.
  'inbox.support.read': read(
    'moderator',
    'Support tickets carry PII: the submitter, their device, their words. Staff only.',
  ),
  'inbox.support': write(
    'moderator',
    'Note, reply to, resolve and reopen a support ticket (PII, staff only).',
  ),
  // Erasing a conversation for good is an admin's, done when the person asks: every message on it,
  // every kept image, and, when asked for on an emailed one whose sender check passed, every
  // conversation from that address. An open one or a kept appeal needs the admin's yes (D453).
  'inbox.support.erase': write(
    'admin',
    'Erase a support conversation for good, with its messages and kept images, when the person asks.',
  ),
  // Keeping a conversation for a legal reason, and lifting that, is an admin's (D458): while it's
  // kept, nothing clears or erases it, its images stay, and the person's account deletion leaves it.
  'inbox.support.hold': write(
    'admin',
    'Keep a support conversation for a legal reason, with a note saying why, and lift that hold.',
  ),

  // ── Reports and other content ─────────────────────────────────────────────────────────────────
  'content.read': read('moderator', 'Edit history and hidden content, read in full (D205, D225).'),
  'content.moderate': write(
    'moderator',
    'Hide, remove and restore reports, posts, comments, hazards and photos.',
  ),

  // ── Access ────────────────────────────────────────────────────────────────────────────────────
  'access.rule': write('moderator', 'Rule a body open or without public access (A06f).'),
  'access.alert': write('moderator', 'Pin, unpin or retract an access alert (A06d).'),

  // ── Corpus: what a machine found ──────────────────────────────────────────────────────────────
  'corpus.read': read(
    'moderator',
    'The intake queue, duplicates, standing lanes, place names, the Pre-Season Pass.',
  ),
  'corpus.duplicates': write('moderator', 'Merge two bodies or say they are distinct (D36).'),
  // B01-7a: keeping a body as it is changes nothing but the queue; a decision that changes the body
  // needs that change's own capability (D217).
  'corpus.intake': write('moderator', 'Settle an intake question without changing the body.'),
  'corpus.placeNames': write(
    'moderator',
    'Set, file, dismiss or reopen a place name from the emails (D202).',
  ),
  'corpus.preIce': write(
    'moderator',
    'Suppress, promote and recompute recurrence; promote, demote and unmerge hazards.',
  ),

  // ── Body console: one body, every lever ───────────────────────────────────────────────────────
  'body.read': read(
    'moderator',
    "A body's operator view: landmarks with removed ones, asks, stats, candidates.",
  ),
  'body.identity': write('moderator', 'Name, aliases, class, curated boost and reference links.'),
  'body.shape': write(
    'moderator',
    'Draw, redraw, rename, delist and restore sub-areas (D60, D201).',
  ),
  'body.places': write('moderator', 'Create, edit, move, remove and restore landmarks (D202).'),
  'body.access': write('moderator', 'Put-ins, parking, approaches and posted rules (A06d, A06e).'),
  'body.water': write('moderator', 'Depth, weather sample points and the satellite link.'),
  'body.cameras': write(
    'moderator',
    'Add, edit, place, check, take down, bring back, hide and remove lake cams (D730, D731).',
  ),
  'body.standing': write('moderator', 'Set a body dormant or bring it back (A07b).'),
  'body.remove': write('admin', 'Take a body off the map or put it back (D48).'),

  // ── People ────────────────────────────────────────────────────────────────────────────────────
  'people.read': read('moderator', 'Find any account and read its operator view and trend (D37).'),
  'people.discipline': write(
    'moderator',
    'Restrict posting, set the bounty limit, suspend, ban and lift (D57).',
  ),
  'people.trustScore': read('admin', 'The raw trust number (D50); moderators see the trust class.'),
  'people.role': write('admin', 'Grant and revoke moderator and admin (D37).'),
  'people.name': write(
    'moderator',
    'Be the staffer who took a person’s request to change their name, named on the change (D476).',
  ),
  // The Strava gate (D481): goes when the gate does (`plans/backlog/partnerships.md`).
  'people.strava': write(
    'admin',
    'Invite a person to connect Strava, or withdraw it, while Strava caps Gli at ten athletes (D481).',
  ),

  // The watch makers' invitation lists (B09 §9): goes when no maker is by invitation.
  'people.watch': write(
    'admin',
    'Invite a person to connect a watch maker, or withdraw it, while that maker is by invitation.',
  ),

  // ── Machinery ─────────────────────────────────────────────────────────────────────────────────
  'machinery.read': read(
    'admin',
    'Import runs name deployments, source URLs and checksums (A06c §6.2).',
  ),
  'machinery.imagery': write(
    'admin',
    'Start, pause, retry and poll the live imagery pipeline (A06i).',
  ),
  'machinery.weather': write(
    'admin',
    "Run the weather crons now and repair the archive's gaps (B01-8c).",
  ),
  'machinery.corpus': write(
    'admin',
    'Mark a corpus run failed, wait on a stalled one, and ask one to stop (D342).',
  ),
  'machinery.enrichment': write(
    'admin',
    'Mark an enrichment run failed, or wait on a stalled one (D351).',
  ),
  'machinery.crons': write(
    'admin',
    'Run the parked-work retries and the metrics rollup now, from Health (D356).',
  ),
  'machinery.notifications': write(
    'admin',
    "Send a test push and email to your own phones and address, from Notifications (B01-8g-2): a real send, so only the presser's own devices. Add and change the skating groups, and delete the group archive's messages from one address (B08-3a).",
  ),
  'machinery.rollovers': write(
    'admin',
    "Preview next July's standing pass with a dry run, and resume this season's Pre-Season Pass when its run has stopped, from Rollovers (B01-8h-2).",
  ),
  'machinery.ledger': granted(
    'admin',
    'canEditLedger',
    'Edit the cost ledger (invoices and rates), and give or take that right from another admin (D227).',
  ),
  'machinery.expensive': granted(
    'admin',
    'canRunExpensive',
    "Start an expensive run (Rollovers' dry run and resume, Season's history fill, Weather's gap repair, Imagery's retry of failed cuts), on top of that press's own capability, and give or take that right from another admin (D426).",
  ),

  // ── Season ────────────────────────────────────────────────────────────────────────────────────
  'season.read': read('admin', 'The season watch, its settings and the replay (A06i, D213).'),
  'season.summary': read(
    'moderator',
    "The season's state at a glance — the watch, winter region-wide, imagery, the first skate — for the shell's tape and the Overview; and the sentinels' overnight lows this season, night by night, with the two lines the Overview draws over them (the watch's freezing line and the imagery line) (D275). No other settings and no other stored series: of the ordinary sites, nothing.",
  ),
  'season.settings': write(
    'admin',
    'Save threshold versions, reset a watch, field dates, history fill (D213).',
  ),

  // ── Dev's copy of production (B07 §5) ─────────────────────────────────────────────────────────
  // Every staff member may refresh dev from production: it overwrites only dev's copy, which is
  // theirs to test on, and the server refuses it anywhere but dev.
  'refresh.read': read(
    'moderator',
    "Dev's last refresh from production: when, who started it, how it went, each table's count.",
  ),
  'refresh.start': write(
    'moderator',
    "Start a refresh of dev from production. Dev only; it overwrites dev's curation, never a person's content.",
  ),

  // ── Instruments ───────────────────────────────────────────────────────────────────────────────
  'instruments.calibration': read(
    'moderator',
    "D160's dark instrument has to be reachable; it is read-only.",
  ),
  'instruments.tuning': read(
    'admin',
    'The metric rollups behind the tuning constants (Phase 07-2).',
  ),
} as const satisfies Record<string, CapabilityRule>;

export type Capability = keyof typeof CAPABILITIES;

/** Capabilities a query may name. */
export type ReadCapability = {
  [K in Capability]: (typeof CAPABILITIES)[K]['write'] extends false ? K : never;
}[Capability];

/** Capabilities a mutation may name. */
export type WriteCapability = Exclude<Capability, ReadCapability>;

/**
 * **Who reads the sentinels' overnight lows** (D275) — the one name the server's read and the
 * Overview's Home both ask. Moderators, through `season.summary`: public weather at three named
 * sites. Should the founder keep them to admins, this line becomes `'season.read'` and nothing else
 * moves — the server refuses a moderator, the Home tab never asks, and the row is simply absent.
 */
export const SENTINEL_LOWS_CAPABILITY: ReadCapability = 'season.summary';

/** The per-person grant `capability` needs on top of its role, if any (D227). */
export function grantFor(capability: Capability): Grant | undefined {
  return (CAPABILITIES[capability] as CapabilityRule).grant;
}

/**
 * Whether `role` (with the grants this person holds) has `capability`. The client's question before
 * drawing a control. A grant row needs both: the role, and the grant set to `true`.
 */
export function can(
  role: UserRole | undefined,
  capability: Capability,
  grants: HeldGrants = {},
): boolean {
  if (role === undefined || !roleMeets(role, CAPABILITIES[capability].role)) return false;
  const grant = grantFor(capability);
  return grant === undefined || grants[grant] === true;
}

/**
 * The client's whole question before drawing a control: the role holds the capability, and — for a
 * write — the operator is not on their way out. The same split the server draws (`requireCapability`
 * picks `requireContributorRole` for a write), so a control is drawn exactly when the server would
 * accept it.
 */
export function canUse(
  role: UserRole | undefined,
  leaving: boolean,
  capability: Capability,
  grants: HeldGrants = {},
): boolean {
  return can(role, capability, grants) && !(CAPABILITIES[capability].write && leaving);
}
