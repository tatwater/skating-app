/**
 * Enum vocabularies that live only in the backend data model (06-data-model.md).
 *
 * The shared, cross-surface vocabulary (ice types, surface tags, hazard types,
 * visibility, roles, statuses, water-body types, skate qualities) is single-sourced
 * in `@skating/core` and imported directly into the schema — NOT redefined here.
 * These are the backend-centric enums the apps rarely need to enumerate.
 */

import {
  type CameraFlagReason,
  ACCESS_ALERT_KINDS as CORE_ACCESS_ALERT_KINDS,
  ACCESS_ALERT_REASONS as CORE_ACCESS_ALERT_REASONS,
  ACCESS_ALERT_STATUSES as CORE_ACCESS_ALERT_STATUSES,
  ACCESS_ALERT_TARGETS as CORE_ACCESS_ALERT_TARGETS,
  ACCESS_ALERT_VERDICTS as CORE_ACCESS_ALERT_VERDICTS,
  ACCESS_CONDITION_REASONS as CORE_ACCESS_CONDITION_REASONS,
  ACCESS_REASONS as CORE_ACCESS_REASONS,
  ACCESS_REPORT_REASONS as CORE_ACCESS_REPORT_REASONS,
  ACCOUNT_BOUND_TRACK_PROVIDERS as CORE_ACCOUNT_BOUND_TRACK_PROVIDERS,
  ACTIVITY_PROVIDERS as CORE_ACTIVITY_PROVIDERS,
  APPROACH_KINDS as CORE_APPROACH_KINDS,
  BODY_FEATURE_TYPES as CORE_BODY_FEATURE_TYPES,
  CRON_FAILURE_CAUSES as CORE_CRON_FAILURE_CAUSES,
  DORMANCY_REASONS as CORE_DORMANCY_REASONS,
  EMAIL_AUTH_RESULTS as CORE_EMAIL_AUTH_RESULTS,
  INBOUND_AUTOMATED as CORE_INBOUND_AUTOMATED,
  INBOUND_VIAS as CORE_INBOUND_VIAS,
  NOTIFICATION_PREF_DEFAULTS as CORE_NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_PREF_KEYS as CORE_NOTIFICATION_PREF_KEYS,
  NOTIFICATION_TYPES as CORE_NOTIFICATION_TYPES,
  PUBLIC_ACCESS_VERDICTS as CORE_PUBLIC_ACCESS_VERDICTS,
  REMOVAL_REASONS as CORE_REMOVAL_REASONS,
  SATELLITE_IMAGERY_MODES as CORE_SATELLITE_IMAGERY_MODES,
  SUPPORT_INBOUND_DROP_REASONS as CORE_SUPPORT_INBOUND_DROP_REASONS,
  SUPPORT_INBOUND_OUTCOMES as CORE_SUPPORT_INBOUND_OUTCOMES,
  TICKET_ORIGINS as CORE_TICKET_ORIGINS,
  HAZARD_VERDICTS,
} from '@skating/core';

/**
 * Where a GPS activity came *in* from (D24). Single-sourced in `@skating/core`
 * (`activityProviders.ts`), beside the providers whose tracks go with the account (D485).
 */
export const ACTIVITY_PROVIDERS = CORE_ACTIVITY_PROVIDERS;
/** The watch makers whose delivered tracks go with the account (D485, B09). */
export const ACCOUNT_BOUND_TRACK_PROVIDERS = CORE_ACCOUNT_BOUND_TRACK_PROVIDERS;

/**
 * Who an OAuth connect nonce (`oauthStates`) is for: every activity provider (Phase 08), plus
 * `google_photos` — the web's *From Google Photos* (A10-8, D207), which is a one-hour picker
 * session and never an activity, so it widens this list rather than `ACTIVITY_PROVIDERS`.
 */
export const OAUTH_PROVIDERS = [...ACTIVITY_PROVIDERS, 'google_photos'] as const;

/** Lifecycle of a detected GPS skate → report prompt (D24). */
export const ACTIVITY_PROMPT_STATES = ['pending', 'prompted', 'converted', 'dismissed'] as const;

/**
 * Where a water body came from (D14).
 *
 * **`3dhp` is here for completeness rather than for traffic.** The merge's last run produced zero
 * 3DHP-sourced bodies — 3DHP re-publishes NHD across the whole Northeast, so every 3DHP feature that
 * survives the filter has an NHD counterpart that outranks it as identity (D92). But a 3DHP feature
 * matching nothing is a lake neither other catalog draws, and refusing to store it would mean the
 * import silently dropping exactly the kind of body this phase exists to find.
 */
export const WATER_BODY_SOURCES = ['osm', 'nhd', '3dhp', 'user'] as const;

/** Canonical (non-user) sources — the external feeds `importCanonical` upserts (D14). */
export const CANONICAL_SOURCES = ['osm', 'nhd', '3dhp'] as const;

/**
 * Whose polygon a body actually draws — a superset of `WATER_BODY_SOURCES` (A07a / D92).
 *
 * **`3dhp` appears here and not in `WATER_BODY_SOURCES`**, and the asymmetry is the design. D92
 * settled that 3DHP cannot be the identity spine — it carries no `Permanent_Identifier`, so it can
 * hold neither the MIDAS bathymetry linkage nor the OSM duplicate collapse — but *geometry* is a
 * separate question that `geometrySource` exists to answer per lake. A 3DHP-drawn body still has an
 * OSM or NHD identity.
 *
 * It is empty in practice today: the merge's last run drew 19,455 bodies from OSM and 6,002 from NHD
 * and **zero** from 3DHP, because 3DHP re-publishes NHD across the whole Northeast and every 3DHP
 * feature that survives the filter has an NHD counterpart that outranks it. The value exists so that
 * the day elevation-derived hydrography lands here, storing it is a field write rather than a
 * migration — which is the entire argument for `geometrySource` being a field at all.
 */
export const GEOMETRY_SOURCES = ['osm', 'nhd', '3dhp', 'user'] as const;

/**
 * Moderation review lifecycle for user-created water bodies (D37). `merged` (B01-5d): a skater's
 * drawing merged into a known body — no longer pending, so nothing counts it as waiting for review.
 */
export const REVIEW_STATUSES = ['pending', 'approved', 'rejected', 'merged'] as const;

/** Administrative-boundary granularity for point→place labels (Phase 05). */
export const ADMIN_AREA_LEVELS = ['state', 'county', 'town'] as const;

/** Dedup state for user-created water bodies (D36). */
/**
 * Dedup lifecycle (D36). `near_certain` is the top match-on-create tier — kept distinct from
 * `suspected_duplicate` so the moderator queue can put the obvious ones first, and because the two
 * mean genuinely different things ("these might be the same water" vs "these are almost certainly
 * the same water"). Adding a member to the union is migration-free: no stored row carries it yet.
 *
 * A `near_certain` body is still **listed** (`isListed`) — it is auto-visible then reviewed (D37).
 * Hiding it would take any reports and hazards filed against it off the map on a machine's guess,
 * which is exactly the never-hide line we don't cross (D3).
 */
export const DEDUP_STATUSES = ['clean', 'suspected_duplicate', 'near_certain', 'merged'] as const;

/**
 * A moderator's ruling on whether a body can be lawfully reached (A06f). Re-exported from
 * `@skating/core` so the schema, both clients and the mutation share one vocabulary.
 */
export const PUBLIC_ACCESS_VERDICTS = CORE_PUBLIC_ACCESS_VERDICTS;

/**
 * Why an admin soft-delisted a water body — reversible, never a hard delete (D48). Re-exported from
 * `@skating/core` since A07b, where `describeStanding` turns each reason into the drawer's sentence;
 * the schema, the mutation and the copy share one list.
 */
export const REMOVAL_REASONS = CORE_REMOVAL_REASONS;

/**
 * Why a body carries a `dormant` field (A07b) — see `standing.ts` in `@skating/core`. Only the
 * reasons no other field expresses: a `none` ruling is read from `publicAccess`, a removal from
 * `removedAt`.
 */
export const DORMANCY_REASONS = CORE_DORMANCY_REASONS;

/** How a report entered the system. */
/**
 * Where a `weatherDays` row's numbers came from (A06h / D153).
 *
 * `forecast` is Open-Meteo's forecast endpoint with `past_days`, which reaches back 92 days and is
 * what fills the archive in normal operation. `archive` is the ERA5-backed historical API — banned
 * outright by Phase 10 because its ~5-day lag made it wrong for recent windows, and un-banned by
 * D153 for exactly the range past 92 days where the forecast endpoint has no data at all and a
 * five-day lag is meaningless. `borrowed` is a `browse` row filled from its coarser `filter` parent
 * (D161's recovery ladder, step 2), recorded so a reader can tell that a row is honestly
 * lower-resolution than its tier implies.
 */
export const WEATHER_DAY_SOURCES = ['forecast', 'archive', 'borrowed'] as const;

export const REPORT_SOURCES = ['native', 'activity', 'imported'] as const;

// THICKNESS_METHODS moved to `@skating/core` (shared report vocab — the report form + the
// `validateReportInput` contract both need it), alongside ICE_TYPES / SURFACE_TAGS.

// SKY_CONDITIONS / PRECIP_TYPES / CONDITION_SOURCES moved to `@skating/core` (shared report vocab —
// the report form + `validateReportInput` need them), alongside ICE_TYPES / SURFACE_TAGS.

/** Content moderation state shared by reports/comments (D32). */
export const MODERATION_STATUSES = ['visible', 'hidden', 'removed'] as const;

/** Where a comment came from (native app vs. forum/email ingestion, Q8). */
export const COMMENT_SOURCES = ['native', 'imported'] as const;

/**
 * Hazard **lifecycle** status (archived, never hard-deleted, D15).
 *
 * Deliberately a different axis from `MODERATION_STATUSES`, which hazards *also* carry (Phase 09a).
 * Archiving means the community voted a hazard healed; hiding means a moderator judged the pin bad.
 * Collapsing them would make abuse indistinguishable from a safety verdict (D3).
 */
export const HAZARD_STATUSES = ['active', 'archived'] as const;

/**
 * The hazard confirmation vote — **re-exported from `@skating/core`, not redefined here.**
 *
 * Three tiers of "is it still there" (D52), replacing the old binary `still_there | gone`: "gone"
 * conflated *healed* with *safe*, but a refrozen lead is thin ice and a healed ridge is a line of
 * refrozen blocks. Plus `never_existed` (D65), which is a claim about the *report* rather than the
 * ice — it pools with `fully_healed` toward the same 2-vote archive and additionally files a
 * moderation flag, because two people calling a pin bogus is a pattern somebody should see.
 *
 * It used to be a second hand-written copy of core's union, which is how D65's addition reached the
 * validator and the schema while a test that iterated "every verdict" went on iterating three. The
 * file header already says shared vocabulary is single-sourced in core; this one now is.
 */
export const HAZARD_CONFIRM_VERDICTS = HAZARD_VERDICTS;
/**
 * What triggered a confirmation (D12). Kept distinct because the trigger is evidence about the
 * confirmation's quality: `proximity_alert` means the skater was standing within alert range of the
 * hazard when they answered, which is a much stronger observation than confirming from a list — and
 * conflating the two would throw that signal away before we ever get to weigh it (D50).
 */
export const HAZARD_CONFIRM_VIA = [
  'app_open_nearby',
  'proximity_alert',
  'report_flow',
  'strava_path',
  // The draw-time duplicate nudge (A05c / D80): a skater about to mark a hazard was shown the pin
  // already there and confirmed that one instead. Distinct from the others because it is the *only*
  // trigger that also tells us a duplicate was prevented, which is how the nudge's conversion rate
  // becomes measurable rather than assumed.
  'duplicate_nudge',
] as const;

/** The authoring primitive a hazard was drawn with (D51). */
export const HAZARD_GEOMETRY_KINDS = ['point_radius', 'line', 'polygon'] as const;

/**
 * The annotation on a hazard, derived from its votes (D52) — plus `disputed` (D64), which is
 * **passage markers only**: one skater reporting a crossing closed is one vote short of retiring it,
 * and until D64 that first vote changed nothing on screen. On a danger the same disclosure would
 * invite skaters to discount a live warning, which is why it is not allowed to reach one.
 */
export const HAZARD_HEALING_STATES = ['none', 'healing_unsafe', 'disputed'] as const;

/**
 * Persistent, non-decaying known features of a water body (D53) — **re-exported from `@skating/core`,
 * not redefined here**, for the same reason `HAZARD_CONFIRM_VERDICTS` is: a second hand-written copy
 * is how D65's new verdict reached the validator while a test iterating "every verdict" went on
 * iterating three. D79's authoring form made this the third reader of the list.
 */
export const BODY_FEATURE_TYPES = CORE_BODY_FEATURE_TYPES;

/** What a camera's owner can ask for: its picture down with the link left up, or nothing left at all (B10). */
export const CAMERA_OWNER_WANTS = ['link_only', 'nothing'] as const;

/**
 * Abuse/safety flag targets, reasons, and lifecycle (D32/D37). `hazard` added Phase 09a (D51);
 * `accessAlert` added A06d (D73).
 *
 * The A06d kickoff found this list one short of the claim its own plan made. Access **photos** ride
 * `photo` exactly as Workstream 3 assumes, but an access **alert** is user-supplied free text on a
 * public surface with no target type to flag it by — so *"moderation rides the existing
 * `contentFlags`"* was true of half of it.
 */
export const FLAG_TARGET_TYPES = [
  'report',
  'comment',
  'photo',
  'user',
  'hazard',
  'accessAlert',
  // A06f — the first flag target that is a *place* rather than something somebody wrote. It rides this
  // table because the machinery it needs already exists here and nowhere else: one open flag per
  // (flagger, target, reason), which is exactly "one claim per person", so the open-row count *is* the
  // corroboration count and a votes table would only have re-implemented the dedup.
  //
  // ⚠ Adding a target type takes THREE edits, not one: this list, `TARGET_TABLE` in
  // `contentFlags.ts`, and a `case` in `resolveFlagTarget` in `moderation.ts`. Skipping the third
  // renders every such flag as "(deleted)" in the queue.
  'waterbody',
  // A10 (D186): the narrative and the photo set over one or more Reports. Flagging the prose is
  // flagging the Post; flagging one body's data is still flagging the Report.
  'post',
  // B10: a lake cam. A place somebody else owns, so like a body it's nobody's content here. Its reasons
  // are its own (`CAMERA_REASONS` below), and no other target takes them.
  'lakeCam',
] as const;
/**
 * What a flag on a camera may say (B10): core's `CAMERA_FLAG_REASONS`, less `my_camera`, which is never a
 * flag. An owner's ask is a support ticket (`lakeCamsAsks.itsMyCamera`). `lakeCamsAsks.test.ts` holds
 * the two lists together.
 */
export const CAMERA_REASONS = [
  'its_back',
  'wrong_place',
  'points_another_way',
  'not_this_lake',
  'shows_a_home',
] as const satisfies readonly Exclude<CameraFlagReason, 'my_camera'>[];
export const FLAG_REASONS = [
  'unsafe_false_report',
  'spam',
  'harassment',
  'inappropriate',
  // Auto-routed to the mod queue when a target crosses the net-unhelpful threshold (D50, Phase 06).
  // Written by `ratings.ts`; NEVER hides the target (visibility of safety content isn't score-gated, D3).
  'auto_low_quality',
  // "There is no lawful way onto this water" (A06f) — a claim about a *place*, not about content, and
  // the only reason in this list many people can independently make about the same target. That is
  // why it is the one reason the queue groups by target and ranks by how many said it.
  'no_public_access',
  // A picture that is somebody else's (D670): for a photo only, refused on anything else.
  'not_their_photo',
  'other',
  // For a camera only.
  ...CAMERA_REASONS,
] as const;
// `retracted` is the filer's own withdrawal before a moderator decided it (D248): out of the queue,
// holding nothing from erasure, and erased 30 days on. Not a resolution — it never reaches the
// dispositions metric or the flagger's verdict notification.
// `reviewing` was narrowed out at the Inbox wave's close (D283): nothing had written it since D251.
export const FLAG_STATUSES = ['open', 'actioned', 'dismissed', 'retracted'] as const;
/**
 * Who filed a flag (A08 §2.3): a person who pressed "report", or the system crossing a threshold.
 *
 * Needed because a system flag still names a **real person** in `flaggerId` — the rater whose thumb
 * crossed the line, the corroborated opponent, the Nth "never existed" voter — and until this field
 * existed the only way to tell the two apart was the `reason`/`note` convention. The one reader that
 * cares is `content_flag_resolved`: it notifies the flagger of a verdict, and that person must be one
 * who actually filed something. Absent (rows from before the field) reads as `auto`, i.e. silence.
 */
export const FLAG_ORIGINS = ['user', 'auto'] as const;

/** Moderator/admin audit-log actions and their targets (D37). */
export const MODERATION_ACTIONS = [
  'hide',
  'remove',
  'restore',
  // An author taking down their own Post, Report or Comment (A10-3): the same `removed` status, the
  // same cascade, audited here with the author as actor so a moderator can see what left and when.
  // Final: nothing restores it (founder ruling, 2026-11-13).
  'author_delete',
  // A moderator clearing a verdict on content its author has since deleted (D248): the verdict leaves
  // the person's record, the content stays withdrawn.
  'overturn_verdict',
  // Withdrawn content, or a retracted request or flag, erased 30 days on (D248). Written by the
  // sweep with no actor and no content — the row says only that the item is gone, and when.
  'erase',
  'ban',
  'suspend',
  'unban',
  'merge_waterbody',
  // The merge's inverse (B01-5d, D291): put back from the change set the merge recorded.
  'unmerge_waterbody',
  'approve_waterbody',
  'reject_waterbody',
  'set_curated_boost', // adjust a body's D49 display prominence (admin, Phase 02a)
  // B01-3d: a moderator's own aliases for a body, and its class (each its own fact, never a claim).
  'set_aliases',
  'set_class',
  // B01-3g: a moderator pins a body into region, in the towns they name (D266).
  'set_moderator_towns',
  // B01-3d: a moderator's choice of the source a body's mean or max depth reads from.
  'choose_depth_source',
  // B01-3d: a known feature redrawn (its geometry, box and bay; never the body's outline).
  'update_body_feature_shape',
  // B01-3d: an admin's call on one satellite pass over a body (show anyway, hide, or clear).
  'set_imagery_override',
  // Operator-entered reference links — a lake association's URL (A06c §2.7). The only *stored* link in
  // the phase; every other one in the drawer is derived from the row at render time (P2/D71), so
  // this is the only link surface with a writer to audit at all.
  'set_reference_links',
  // Keep a body the admission rules refuse, or stop keeping one (A07b's primitive, seeded in A07a).
  // Distinct from `set_curated_boost` because it is a statement about **membership** rather than
  // prominence — it overrides `belongsInCorpus` and both prunes, where a boost only moves a body up
  // and down the zoom ladder.
  'set_included_by_request',
  // Corpus standing (A07b). `set_standing` is a person — a moderator setting a body dormant with a
  // note, or bringing one back. `activate_body` and `demote_body` are the machine: evidence
  // (a report, a track, a put-in) re-activating a dormant body, the season cron or a prune demoting
  // one. Both are audited with no actor, like `merge_hazards`, because a corpus that changes shape
  // without a row saying so is one nobody can check.
  'set_standing',
  'activate_body',
  'demote_body',
  // A corpus request answered (A07b PR 2 / D107). The body-side effect writes its own row
  // (`activate_body`, `restore`, `remove`, `set_public_access`); this one is the decision on the ask.
  'approve_request',
  'decline_request',
  'set_put_in', // admin placed an official put-in marker (Phase 04, decision #7)
  'resolve_flag',
  'dismiss_flag',
  'grant_role',
  'revoke_role',
  // Gave or took ledger editing in the cost ledger (D227): a per-person grant on an admin, given only
  // by an admin who holds it. A demotion out of admin writes its own `revoke_ledger_editor` first.
  'grant_ledger_editor',
  'revoke_ledger_editor',
  // Gave or took the expensive-runs grant (D426), by the ledger grant's rules: given only by an admin
  // who holds it; a demotion out of admin writes its own `revoke_expensive_runs` first.
  'grant_expensive_runs',
  'revoke_expensive_runs',
  // The Strava gate (D481): an admin invited a person to connect Strava, or withdrew it. These two
  // stay when the gate goes, so the rows already written still read (the undo becomes `none`).
  'invite_to_strava',
  'withdraw_strava_invite',
  // A watch maker's invitation list (B09 §9): an admin invited a person to connect a maker that is
  // by invitation, or withdrew it; the maker is in the row's metadata. These stay when the gate goes.
  'invite_to_watch',
  'withdraw_watch_invite',
  // A person's name changed by staff on the person's request to support (D476): never self-serve.
  // The row names neither the old name nor the new one.
  'change_name',
  'set_posting_permission', // restrict/restore a canPost* right — finer than ban/suspend (D57, Phase 07)
  'promote_body_feature', // a recurring hazard graduated to a persistent body feature (D53, Phase 09a)
  'demote_body_feature', // reversible: flips `active` off, never hard-deletes (D53)
  // Named sub-areas (A02/D60). Drawing one is a content lever with real reach — it renames what a
  // skater sees on their own report — so each write is attributed. Delisting and restoring reuse the
  // generic `remove` / `restore` verbs, disambiguated by the `waterBodySubArea` target type, exactly
  // as `hide` / `remove` are already shared across content kinds.
  // Duplicate hazards folded into one (A05c / D80). `merge_hazards` is written by the **machine** as
  // well as by a moderator — deliberately, because an automatic merge that leaves no audit row is a
  // mechanism nobody can check, and this one is meant to be watched before it is trusted.
  'merge_hazards',
  'unmerge_hazards',
  // A flagged duplicate group a moderator judged to be distinct bodies (D36, A07a review queue). The
  // counterpart to `merge_waterbody`, and the reason the queue has an outcome other than "yes": a
  // `same-source-duplicate` group can be two real lakes our matching chained together, and without a
  // recorded "no" the only way to clear the card was to merge them.
  'dismiss_duplicate',
  // Its undo (B01-7b): both bodies flagged again as they stood before the dismissal (`prev`).
  'redup_bodies',
  // A cross-season pattern a moderator judged not to be one (A05c / §7.3) — three pins in one cove
  // across three winters that are three people misreading the same shadow. Never a delete: the
  // cluster stops being suggested and stops being publicly advisable, and the reason stays readable.
  'suppress_recurrence',
  'unsuppress_recurrence',
  // A cluster graduated into a permanent feature (D53 + §8.2). Distinct from `promote_body_feature`,
  // which records a *single hazard* graduating: this one is a claim about several winters, and an
  // audit that could not tell them apart would lose the difference between "somebody saw this once
  // and thought it permanent" and "this came back four times".
  'promote_recurrence',
  'set_weather_sample_points', // placed the multi-cell weather sampling grid on a giant (D56 §5)
  'set_lake_depth', // typed a surveyed depth in, the top rung of the D68 ladder (A06a)
  'create_sub_area',
  'redraw_sub_area', // geometry changed — schedules a re-stamp of the parent's reports + hazards
  'rename_sub_area', // name or aliases changed — also a re-stamp, since the name is denormalized
  // Chose which publisher's name a body displays (A07a). Audited because it **overrides the import**:
  // `NAME_SOURCE_RANK` would otherwise re-impose `gnis > nhd > 3dhp > osm` on the next campaign, and
  // the stored `user` claim is the only thing standing between a moderator's decision and that.
  'set_water_body_name',
  // ── A06d, the access layer (D72/D73/D144) ────────────────────────────────────────────────────────
  // An operator placed or edited a parking area. Audited for the reason the D72 amendment gives:
  // association distance is uncapped for humans, so a lot a mile from the ice is a legitimate write
  // *and* the one write in this phase that can send a stranger to the wrong trailhead in the dark.
  // Attribution is what makes that reversible.
  'set_parking_area',
  // Overrode a derived `approachKind` (D144). Distinct from `set_parking_area` because it contradicts
  // a routed measurement rather than adding a fact, and "the number said 2 km and a human said
  // drive-up" is exactly the claim someone will want to see the basis for later.
  'set_approach_kind',
  // Pinned a community access alert as `official` — the founder's 2026-08-10 exemption from both the
  // TTL and the seasonal reset. The only way an access claim outlives its season, so it is the one
  // that most needs a name on it.
  'pin_access_alert',
  'unpin_access_alert',
  // "This never existed" (D65's verdict, applied to access). Not `remove`: retraction says the claim
  // was never true, where removal says it is no longer wanted on screen, and a mistaken alert deserves
  // the first rather than the second.
  'retract_access_alert',
  // The alert's own author said "it's open" (founder ruling, 2026-11-13): it resolved, and a pin on it
  // was released. Written with the author as actor, so the moderator who pinned it sees why.
  'author_resolve_access_alert',
  // ── A06e ─────────────────────────────────────────────────────────────────────────────────────────
  // Typed in what a posted sign says — the seasonal window, the daily hours, the permit. One verb for
  // all three targets (body, put-in, lot) because it is one claim wearing three hats, and the target
  // type already distinguishes them.
  //
  // Distinct from `pin_access_alert` even though both make a durable access statement: an official
  // alert says *"this is shut right now, until a moderator says otherwise"*, while this says *"this is
  // the rule every year"*. Auditing them under one verb would lose which of those a moderator meant,
  // which is the first thing anyone reviewing a wrong closure would want to know.
  'set_posted_access',
  // Overrode whether a body offers the Copernicus satellite link (D70/D75). Audited because it is a
  // human contradicting `SATELLITE_MIN_AREA_SQM` — the row records that a 10 m pixel was judged
  // adequate (or inadequate) for *this* water, which is a claim about the lake and not about the
  // threshold, and the next operator to wonder why one small pond has the link needs to see who said
  // so. `auto` is a reversal rather than a third value, and it clears the field.
  'set_satellite_imagery',
  // ── A06f ─────────────────────────────────────────────────────────────────────────────────────────
  // Ruled on whether a body can be lawfully reached. Distinct from `remove` even though both take a
  // lake off the browse path: `remove` says it should not be on the map at all, this says it is real
  // and you cannot get to it. Auditing them together would lose which the moderator meant, and they
  // reverse differently.
  'set_public_access',
  // ── Named landmarks (D202) ───────────────────────────────────────────────────────────────────────
  // A moderator dropped, renamed, moved or re-kinded a label on a lake. Removal and restore reuse the
  // generic verbs, disambiguated by the `bodyLandmark` target type, as sub-areas do. `promote_landmark`
  // records a landmark retired because it was drawn as a bay (D202: skaters started to skate it).
  'create_landmark',
  'edit_landmark',
  'promote_landmark',
  // ── The Inbox (B01-5) ────────────────────────────────────────────────────────────────────────────
  // The inverses the Inbox's decisions owe (B01 §11): a decided flag back to open, a decided request
  // (and every sibling its decision closed) back to open, a reviewed drawn body back to pending, and a
  // moderator's retraction of an access alert put back to the status it recorded.
  'reopen_flag',
  'reopen_request',
  'return_to_review',
  'unretract_access_alert',
  // B01-5f, support (D284): a staffer's note on a ticket and its removal, an email reply and its
  // cancel inside the settle window, and a ticket resolved or reopened.
  'support_note',
  'remove_support_note',
  'support_reply',
  'cancel_support_reply',
  'resolve_ticket',
  'reopen_ticket',
  // B06-6: an emailed image a staffer deleted from a ticket. Permanent: its file is gone.
  'delete_support_image',
  // B06: an admin erased a support conversation for good (and, asked to, every conversation from a
  // confirmed sender's address). Permanent: the row's target names a ticket that no longer exists.
  'erase_support_conversation',
  // B06 (D458): an admin kept a support conversation for a legal reason, and lifted that hold. The
  // rows carry who and when for good, with a fixed reason: never the hold's note.
  'hold_support_conversation',
  'lift_support_hold',
  // B10: staff said which lake cam an emailed conversation is about, or that it's about none.
  'set_ticket_camera',
  // An accident report's staff levers (D503): the words about who helped cleared, for someone named
  // there who asked to be left out; the report taken out of the strip above Latest without hiding it;
  // and how everyone is let onto the report where that helps the community, or taken off it again. The
  // first row never carries the words, nor the last two the answer.
  'clear_rescue_words',
  'hide_from_strip',
  'show_accident_outcome',
  'hide_accident_outcome',
  // B01-5e, photos (D222): a removed photo's bytes deleted 30 days on, by the sweep with no actor.
  // Permanent; a photo's hide and removal reuse `hide` / `remove` / `restore` on the `photo` target.
  'purge_photo',
  // ── The Corpus tasks (B01-7a) ────────────────────────────────────────────────────────────────────
  // An intake question settled without changing the body (the shown name kept, the class kept) —
  // its target the body, its evidence recorded so the next campaign honors it (D306) — and its undo,
  // which puts the question back. A decision that changes the body writes that change's own verb.
  'settle_review_reason',
  'unsettle_review_reason',
  // B01-7c (D324, D325): a chord bay's re-fit settled (the re-fit taken, the drawing kept, the
  // re-clip kept — its target the bay, its snapshot the bay as it stood), and a place name's own
  // verbs: dismissed and reopened (each the other's undo), its lake set, its spellings changed.
  'settle_refit',
  'dismiss_place_name',
  'reopen_place_name',
  'set_place_name_lake',
  'set_place_name_spellings',
  // B01-7d (GR45–GR46): a pin left hidden from the Pre-Season Pass (its target the task: nothing on the
  // pin changes) and its undo, the task reopened; a demoted known feature put back on the map (the
  // demote's inverse); a lake's patterns recomputed by a person (*Recompute this lake*, no undo).
  'leave_hidden',
  'reopen_corpus_task',
  'reactivate_body_feature',
  'recompute_recurrence',
  // ── Machinery (B01-8a, D342) ─────────────────────────────────────────────────────────────────────
  // A corpus run the console marked failed (who, when, why; a late close from the laptop is kept
  // beside the mark, never over it) and its undo; *Wait 30 minutes* on a stalled run and its undo;
  // a request to stop (built, not drawn) and its withdrawal. Each on the `importRun` target.
  'mark_run_failed',
  'reopen_run',
  'wait_on_run',
  'stop_waiting_on_run',
  'request_run_stop',
  'withdraw_run_stop',
  // ── Machinery › Imagery (B01-8b, D344, D348) ─────────────────────────────────────────────────────
  // The season's imagery started and paused (each the other's undo), and three audited triggers with
  // no inverse: a catalog check now, the failed cuts sent back, the backoff lifted. Each on the
  // `imagerySeason` target (its id the season, `2026-27`).
  'start_imagery',
  'pause_imagery',
  'poll_imagery',
  'retry_failed_cuts',
  'retry_imagery_now',
  // ── Machinery › Weather (B01-8c, D350) ───────────────────────────────────────────────────────────
  // A cron run now by a person (*Run now*, *Repair gaps now*): an audited trigger with no inverse, on
  // the `cronJob` target (its id the registry name). Generic, so Health's *Run now* reuses it.
  'run_cron',
  // ── Machinery › Notifications (B01-8g-2, N5) ─────────────────────────────────────────────────────
  // *Send a test to me*: a push to the presser's own live phones and an email to their own address,
  // an audited trigger with no inverse, on the `user` target (its id the presser's own profile).
  'send_test_notification',
  // ── Machinery › Notifications › Groups (B08-3a, D452) ────────────────────────────────────────────
  // A skating group added or changed (its name, address, states, test and active flags), on the
  // `skatingGroup` target; the group archive's messages from one address deleted on request (D447),
  // on the presser's own `user` record, naming no address. Neither has an inverse.
  'save_skating_group',
  'delete_group_mail',
  // ── Machinery › Rollovers (B01-8h-2, V1 (a), V4 (a)) ────────────────────────────────────────────
  // *Dry run now* (a preview of next July's standing pass: it writes only its own record) and
  // *Resume the pass* (this season's stopped Pre-Season Pass, the July path outside its window):
  // audited triggers with no inverse, on the `cronJob` target (its id the registry name).
  'dry_run_rollover',
  'resume_rollover_pass',
  // ── Machinery › Cost ledger (B01-8f, D227, D360–D363) ───────────────────────────────────────────
  // An invoice added, changed, deleted (soft) and put back, on the `ledgerInvoice` target; a price
  // or a free-tier limit set from an effective day, and its undo, which withdraws that version, on
  // the `ledgerRate` target; a version's note changed in place (`note_rate`, Ma139), the one field
  // of a version that is. Every one names its author to every admin who reads the ledger (D227,
  // amended 2026-11-29).
  'add_invoice',
  'change_invoice',
  'delete_invoice',
  'restore_invoice',
  'set_rate',
  'withdraw_rate',
  'note_rate',
  // ── Lake cams (B10, D730–D739) ───────────────────────────────────────────────────────────────────
  // Each on the `lakeCam` target, its row's metadata holding what it replaced (`prev`). A takedown is an
  // owner's "no"; `put_back_lake_cam` is only ever the undo of a mistaken one, and `restore_lake_cam`
  // the owner's recorded yes. Nothing else brings a picture back.
  'add_lake_cam',
  'edit_lake_cam',
  'place_lake_cam',
  'confirm_lake_cam',
  'take_down_lake_cam',
  'put_back_lake_cam',
  'restore_lake_cam',
  'hide_lake_cam',
  'unhide_lake_cam',
  'say_lake_cam_off',
  'say_lake_cam_on',
  'remove_lake_cam',
] as const;
export const MODERATION_TARGET_TYPES = [
  'report',
  'post', // A10 (D186): hidden ⇒ every member Report hidden; restored ⇒ the ones it hid come back
  'comment',
  'photo',
  'user',
  'waterbody',
  'contentFlag',
  'hazard', // Phase 09a (D51): mods can hide a bad pin; admins promote/demote body features
  'bodyFeature',
  'waterBodySubArea', // A02 (D60): a named region inside one body
  'hazardRecurrence', // A05c (D78): a cross-season pattern a moderator suppressed or restored
  // A06d (D72/D73): the access layer. `putIn` was already moderatable through the Phase 04 `hide`
  // mutation with nothing auditing it; giving it a target type is that gap closed alongside the two
  // new surfaces rather than after them.
  'putIn',
  'parkingArea',
  'accessAlert',
  // A07b PR 2: a corpus request, so a moderator's approve/decline is a row on the request as well as
  // on the body it changed.
  'waterBodyRequest',
  'bodyLandmark', // D202: a named point on a lake — an island, a point, a bridge
  'corpusPlaceName', // D202: a name the corpus uses that no landmark took — placed or dismissed
  'supportTicket', // B01-5f (D284): a ticket's notes, replies, resolve and reopen
  'importRun', // B01-8a (D342): a run marked failed, waited on, or asked to stop, in Machinery
  'imagerySeason', // B01-8b (D344): a season's live imagery started, paused, polled or retried
  'cronJob', // B01-8c (D350): a cron run now by a person; its id the registry name
  'corpusTask', // B01-7d (GR45): a pass task decided with nothing written on its subject (*Leave hidden*)
  'ledgerInvoice', // B01-8f (D227): an invoice in the cost ledger; its id the `ledgerInvoices` row
  'ledgerRate', // B01-8f (D227, D362): a price or limit version; its id the `ledgerRates` row
  'lakeCam', // B10 (D730): a public webcam on a lake; its id the `lakeCams` row
  'skatingGroup', // B08-3a (D452): a skating group added or changed; its id the `skatingGroups` row
] as const;

/**
 * In-app support inbox (D37). The first four are the Settings form's topics; `feedback` is the
 * Feedback button's (B06), its own door into the same lane, never a fifth topic on the form. Each is
 * the ticket's Inbox facet (`lib/inboxItems.ticketFacts`), so core's `INBOX_FACETS.support` lists
 * every one, and Keeping up's support depth counts every one (`metrics.SUPPORT_KEYS`).
 */
export const SUPPORT_CATEGORIES = ['bug', 'account', 'safety', 'other', 'feedback'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export const SUPPORT_STATUSES = ['open', 'in_progress', 'resolved'] as const;

/**
 * **The email lane's vocabulary** (B06, D428, D431) — re-exported from `@skating/core`, not defined
 * here, so the console that shows them and the schema that stores them hold one list. All but one:
 *
 * - `TICKET_ORIGINS` — a ticket's door; absent on a stored ticket means `app` (read through
 *   `lib/supportLookups.ticketOrigin`, never raw).
 * - `EMAIL_AUTH_RESULTS` — the provider's DMARC result on the email that opened a ticket.
 * - `SUPPORT_MESSAGE_KINDS` — **defined here**, not in core: a staffer's `note` or `reply`, or an
 *   `inbound` answer the person emailed into the ticket (which never has an author).
 * - `INBOUND_VIAS`, `INBOUND_AUTOMATED` — how an inbound message was matched, and what an automated
 *   one was.
 * - `SUPPORT_INBOUND_OUTCOMES`, `SUPPORT_INBOUND_DROP_REASONS` — the ledger's (`supportInbound`).
 */
export const TICKET_ORIGINS = CORE_TICKET_ORIGINS;
export const EMAIL_AUTH_RESULTS = CORE_EMAIL_AUTH_RESULTS;
export const SUPPORT_MESSAGE_KINDS = ['note', 'reply', 'inbound'] as const;
export type SupportMessageKind = (typeof SUPPORT_MESSAGE_KINDS)[number];
export const INBOUND_VIAS = CORE_INBOUND_VIAS;
export const INBOUND_AUTOMATED = CORE_INBOUND_AUTOMATED;
export const SUPPORT_INBOUND_OUTCOMES = CORE_SUPPORT_INBOUND_OUTCOMES;
export const SUPPORT_INBOUND_DROP_REASONS = CORE_SUPPORT_INBOUND_DROP_REASONS;

/**
 * **The email inboxes that keep images** (B06-6; `lib/emailImageLanes`), one line a lane: its name,
 * its message table and that message's parent table. Each `emailImages` and `emailImageTotals` row
 * names its lane, and a row's `messageId` and `parentId` are typed ids of one of these tables
 * (`lib/validators`' `emailImageMessageId`, `emailImageParentId`). Support is the first; a lane is a
 * line here and its binding there, and nothing in the mechanism changes.
 */
export const EMAIL_IMAGE_LANE_TABLES = [
  { lane: 'support', message: 'supportMessages', parent: 'supportTickets' },
] as const;
export type EmailImageLane = (typeof EMAIL_IMAGE_LANE_TABLES)[number]['lane'];
/** A lane's message table, by lane. */
export type EmailImageMessageTable<L extends EmailImageLane = EmailImageLane> = Extract<
  (typeof EMAIL_IMAGE_LANE_TABLES)[number],
  { lane: L }
>['message'];
/** A lane's parent table, by lane. */
export type EmailImageParentTable<L extends EmailImageLane = EmailImageLane> = Extract<
  (typeof EMAIL_IMAGE_LANE_TABLES)[number],
  { lane: L }
>['parent'];

/**
 * Data-export bundle lifecycle (D33/D62, A03). `building` is a real state rather than an
 * implementation detail: assembling a bundle is an action that can take a while and can fail, and a
 * user who clicked "export my data" and sees nothing has no way to tell "still working" from
 * "broken". `failed` carries a reason for the same reason.
 */
export const DATA_EXPORT_STATUSES = ['building', 'ready', 'failed'] as const;

/** Bounty lifecycle (D17). */
export const BOUNTY_STATUSES = ['open', 'fulfilled', 'expired', 'canceled'] as const;

/**
 * What the bounty-create gate decided (Phase 07-2 analytics). One row per *attempt* — including the two
 * rejections, which is the whole point: a gate you only observe when it passes tells you nothing about
 * whether it's set right. `suppressed` = a recent report still counted as fresh eyes (decision 8);
 * `capped` = the requester already holds MAX_OPEN_BOUNTIES_PER_DAY (decision 7).
 */
export const BOUNTY_GATE_DECISIONS = ['allowed', 'suppressed', 'capped'] as const;

/** Helpful/unhelpful thumb on a report (D17). */
export const RATING_VERDICTS = ['helpful', 'unhelpful'] as const;

/**
 * Notification types, their `notificationPrefs` keys, and the per-key defaults — **re-exported from
 * `@skating/core`, not defined here** (A08). Both settings pages iterate the list, so it has to live
 * where a client can import it; the D16 1:1 mirror between types and keys is enforced in core, and
 * a new profile's defaults (`lib/profileIdentity`) and `backfillNotificationPrefs`'s missing-key
 * fill both read the same `NOTIFICATION_PREF_DEFAULTS`.
 */
export const NOTIFICATION_TYPES = CORE_NOTIFICATION_TYPES;
export const NOTIFICATION_PREF_KEYS = CORE_NOTIFICATION_PREF_KEYS;
export const NOTIFICATION_PREF_DEFAULTS = CORE_NOTIFICATION_PREF_DEFAULTS;

/**
 * Put-in marker provenance (Phase 04, decision #7; `osm` added A06d / D143).
 *
 * **In ladder order, weakest first** — `official` beats `osm` beats `derived`, and a re-import never
 * overwrites a rung above its own. The same precedence discipline as the A06a depth ladder, and for the
 * same reason: an operator's correction has to survive the next ETL run or it is not worth making.
 *
 * - `derived` — clustered from visible reports' points. Approximate, recomputed on read.
 * - `osm` — a named slipway, beach, pier or fishing access from the Geofabrik extract (A06d §2.1).
 * - `official` — an operator pinned it. Accurate, priority styling.
 *
 * ⚠ **`osm` scores as `derived` in A06c §4.2's richness ladder, not as `official`** (D143). It is stored like
 * an official row and approximate like a derived one, so the resemblance to check is provenance rather
 * than storage: `display.ts` calls the official term *"the strongest static signal we have"* on the
 * grounds that a **human** confirmed you can get on the ice here, and an ETL cannot confirm that.
 */
export const PUTIN_SOURCES = ['derived', 'osm', 'official'] as const;

/** Put-in marker visibility — a moderator `hide` suppresses a coord regardless of re-clustering. */
export const PUTIN_STATUSES = ['visible', 'hidden'] as const;

/**
 * Where a parking area came from (A06d / D72). Same two-rung ladder as put-ins minus the derived one:
 * nothing clusters a parking lot out of report points, so there is no approximate rung to have.
 */
export const PARKING_SOURCES = ['osm', 'official'] as const;

/** Parking-area visibility — mirrors `PUTIN_STATUSES` so a moderator's `hide` means one thing. */
export const PARKING_STATUSES = ['visible', 'hidden'] as const;

/**
 * What an access point offers, beyond existing (A06d §1.2, founder calls).
 *
 * Toilets, trails and parking all change whether a trip works. **Boat ramp is kept** for the
 * ice-fishing crossover and because it costs nothing — it is the same `leisure=slipway` tag we already
 * read to *find* put-ins, so excluding it would be extra work. **Food is excluded**: everyone has a
 * maps app for restaurants, and it is the amenity most likely to be wrong.
 *
 * ⚠ `trail` is **derived from a successful ORS `foot-hiking` route**, not extracted (A06d correction 9).
 * ORS routes over the same `highway=path` / `route=hiking` ways a second extract would have pulled, so
 * a routed leg *is* the evidence a trail exists — which removed the line-geometry export entirely.
 *
 * `plowed_in_winter` (B01, the lot card's board) is the **lot** kept plowed through the winter, set
 * by a moderator only — no catalog tag is read for it. It says where a car can park, never a word
 * about the ice (D3): its words always name the lot.
 */
export const ACCESS_AMENITIES = ['toilets', 'trail', 'boat_ramp', 'plowed_in_winter'] as const;

/**
 * How you get from the car to the ice (A06d / D144) — **re-exported from `@skating/core`, not
 * redefined**, the `BODY_FEATURE_TYPES` discipline. The clients derive this from a distance and the
 * backend stores an operator's override of it, so a second hand-written copy would be two lists that
 * agree until one of them doesn't.
 */
export const APPROACH_KINDS = CORE_APPROACH_KINDS;

/** Satellite-link override modes (A06e Workstream 4 / D70), from core for the same reason. */
export const SATELLITE_IMAGERY_MODES = CORE_SATELLITE_IMAGERY_MODES;

/** Access-alert vocabulary (A06d / D73) — all four re-exported from `@skating/core` for the same reason. */
export const ACCESS_ALERT_REASONS = CORE_ACCESS_ALERT_REASONS;
/** The blockers plus the D197 conditions — what the row stores (A10-2 §7.2). */
export const ACCESS_REASONS = CORE_ACCESS_REASONS;
export const ACCESS_CONDITION_REASONS = CORE_ACCESS_CONDITION_REASONS;
/** What a report may file: its chips, and a line by itself. */
export const ACCESS_REPORT_REASONS = CORE_ACCESS_REPORT_REASONS;
export const ACCESS_ALERT_STATUSES = CORE_ACCESS_ALERT_STATUSES;
export const ACCESS_ALERT_VERDICTS = CORE_ACCESS_ALERT_VERDICTS;
export const ACCESS_ALERT_TARGETS = CORE_ACCESS_ALERT_TARGETS;
/** Blocker or condition, stored on the row so the live reads can range on it (A10-3). */
export const ACCESS_ALERT_KINDS = CORE_ACCESS_ALERT_KINDS;

/**
 * Coalescing-queue bucket (Phase 04, decision #4; widened in A08 / D169). The first four are the
 * report-audience buckets: `digest` = the once-daily 8pm "all within X₁" roll-up; `favorite` /
 * `great` / `thin` fire after a short per-`(user, body)` debounce. The rest are the **actor-triggered** kinds
 * that used to insert `notifications` directly and now settle in the queue first, so a misclick can
 * be undone before it rings anyone's phone — each carries a `trigger` the flush re-reads. The bucket
 * picks the `flushAfter` when a row is enqueued; one cron drains everything whose `flushAfter` has
 * passed.
 */
export const NOTIFICATION_QUEUE_KINDS = [
  'digest',
  'favorite',
  'great',
  'thin', // `thin_ice_report` — thin throughout, within the drive of someone who asked (D502)
  'accident', // `accident_report` — someone went through, on a favorite or within the drive (D503)
  'thumb', // `report_rated` — helpful thumbs on your report or hazard
  'corroboration', // `report_rated` — later reports agreeing with yours
  'comment', // `report_commented` — comments on your report
  'reply', // `report_commented` — replies to your comment
  'hazard_lifecycle', // `hazard_confirmation` — your hazard's phase changed
  'flag_resolved', // `content_flag_resolved`
  'bounty_request', // `bounty_request` — a bounty opened where you reported
  'bounty_answered', // `bounty_answered` — a report landed on your bounty
  'activity', // `activity_detected` — an unreported skate (A08 §2.4)
  'request_decided', // `moderator_decision` — an ask you filed or a body you drew, decided (D285)
  'alert_retracted', // `moderator_decision` — your live access alert, retracted by a moderator (D285)
  'content_moderated', // `moderator_decision` — your report or comment, hidden, removed or brought back (D689)
] as const;

/** Reputation/trust ledger reasons (D17/D50). Boost-only in practice; no public penalties. */
export const POINT_EVENT_REASONS = [
  'report_submitted',
  'photo_evidence',
  'measured_thickness', // report carries ≥1 measured (not estimated) reading; once per report (D50)
  'helpful_thumb',
  'report_corroborated', // independent same-body report agreed within the window (D50)
  'hazard_confirmed',
  'hazard_corroborated', // your hazard confirmed by ≥2 peers — author-side boost (D50, Phase 06)
  'bounty_fulfilled',
] as const;

/**
 * Which loader an `importRuns` row describes (A06c §6.2). One member per manual ETL under `scripts/`,
 * because "how did the last import go" is a question about a *pipeline*, and the coverage of the
 * depth join is not comparable to the coverage of the wind-rose fetch.
 */
export const IMPORT_RUN_KINDS = [
  'canonical_water', // scripts/etl — OSM extract → waterBodies
  // scripts/etl merge — the three archives reconciled offline into one master list (A07a). Distinct
  // from `canonical_water`, which is the *load*: this pass writes nothing to Convex and is where
  // every admission decision is actually made, so "how many bodies did the corpus lose and why" is
  // a question only this row can answer.
  'corpus_merge',
  // scripts/etl load-sub-areas — the bays the merge found a parent for (A07a second audit). A bay
  // with a parent is an arm of it, not a lake beside it, so it lands in `waterBodySubAreas` and not
  // in the corpus. Its own kind because it fails differently: a bay that cannot find its parent is
  // an ordering error in the campaign, not a body that failed a rule.
  'sub_area_seed',
  // Deletes rather than adds — see the note on `ImportRunKind` in `@skating/run-log`.
  'dedup_resolve',
  'osm_depths', // scripts/etl load-depths — the A06a rung-7 tag stream
  'admin_areas', // scripts/admin-areas
  'lake_depth', // scripts/lake-depth — HydroLAKES/GLOBathy/LAGOS-US join
  'elevation', // scripts/lake-depth load-elevation — Open-Meteo
  'wind_climate', // scripts/wind-climate — NREL WIND Toolkit winter roses
  'bathymetry_coverage', // scripts/bathymetry coverage — A06c §4.2's hasContours
  // scripts/seed-destinations — the curated shortlist → `curatedBoost` (A06c §2.3a/§4). A pass rather
  // than a one-off because the shortlist grows and the interesting output is what it *declined* to
  // match: an ambiguous name, or a well-known lake absent from the corpus entirely.
  'seed_destinations',
  'region_stats', // convex regionStats:recompute — derived, but it is a pass and it can fail
  // The steps *before* a loader — where the third-party data is actually acquired, and where a
  // source most often turns out to have moved, changed schema, or quietly returned less than
  // last time. Logging only the load answers "how many rows landed" and never "landed from what".
  'raw_archive', // a `.raw/` archive populated from third parties (OSM extracts, agency services)
  'r2_mirror', // scripts/lib/mirror-r2.sh — pushing an archive to its private R2 bucket
  'bathymetry_join', // scripts/bathymetry join — archived lakes matched to corpus bodies
  // Corpus standing (A07b). The seed partitions the stored corpus into active / dormant once (and
  // again after any campaign); the rollover is the season cron's pass over the active set, recorded
  // as a run so "did this season's rollover finish" is a row rather than a guess.
  'standing_seed',
  'standing_rollover',
  'bathymetry_build', // scripts/bathymetry build-contours — soundings/contours → drawable isobaths
  'bathymetry_tiles', // scripts/bathymetry tile — contours → PMTiles
  // scripts/etl load-access — the A06d access pass. **Two kinds rather than one**, because they fail
  // differently and in a fixed order: the parking stage failing leaves put-ins with lots they cannot
  // resolve (`parkingMissing`), which is a *sequencing* error and reads as a data error if the two
  // share a row. The put-in stage failing leaves lots nothing points at, which is merely incomplete.
  'access_parking',
  'access_put_ins',
  // scripts/etl load-landmarks — the named islands, points, bays and shore places a body is steered
  // by (D202). Its own kind because it writes its own table and fails in its own way: a landmark with
  // no body is a scope boundary (the ocean, a pond below the floor), never a fault.
  'landmark_seed',
  // convex waterBodies:sweepAllBodySummaries — the full walk over every map summary card, which fills
  // `bodySummaryRefreshes`. Its `succeeded` row is what tells the hourly sweep the table is complete
  // and it may read only the due rows from then on.
  'body_summary_backfill',
  // The corpus campaign's passes that left no row before B01-7a, so Machinery can draw a campaign
  // whole from what it stored (D218). `region_masks` is `scripts/admin-areas build-region` (the
  // TIGER masks the merge clips against; writes no Convex row but its own). `landmark_match` is
  // `scripts/etl landmarks`, the offline match `load-landmarks` loads. `floor_prune` is
  // `scripts/etl prune-floor`, which demotes to dormant.
  'region_masks',
  'landmark_match',
  'floor_prune',
  // `scripts/etl retire-absorbed` (D136) — it logged as `canonical_water` until B01-7a, so it read
  // as a campaign's load (the Overview's last campaign). Its own kind because it folds rows away
  // rather than loading them, the same reason `dedup_resolve` is not the load.
  'absorbed_retire',
  // `scripts/etl backfill-cells` (B01-7b, D332) — every body's prominence (the richness term the load
  // resets) and its map cells re-derived by `waterBodies:backfillCells`: `run-corpus.sh`'s last pass.
  // Its own kind because it loads nothing and folds nothing; it changes no standing, so it
  // invalidates no weather cell.
  'prominence_backfill',
  // `scripts/etl/run-corpus.sh`'s own row (D341, B01-8a), opened before its first pass and closed
  // with its exit status: the flags, the planned passes (a skipped one says why), and a heartbeat
  // between passes. Each pass's row points at it (`parentRunId`). Never a load: it is in no list that
  // groups a campaign's loads (`CAMPAIGN_RUN_KINDS`) and invalidates no weather cell.
  'corpus_campaign',
  // scripts/aerial (B05) — the summer aerial's region-wide NAIP archive, a row per stage of a build,
  // grouped by its campaign (`naip-<YYYYMMDD>`): the frame rule and manifest, the work tiles cut on
  // Fly, and the archive's assembly with its date index and verify. None writes a body.
  'aerial_select',
  'aerial_tiles',
  'aerial_assemble',
  // `scripts/etl load-mentions` (B01-7c, GR29, D325): the community emails' mention counts by
  // spelling, parent, state and winter — counts only, never text (L5a). A derived run by hand
  // (`scope.pass: 'derived'`), never a campaign pass; it lists under Machinery › Corpus beside the
  // campaign's own rows, as `seed_destinations` does, and invalidates no weather cell.
  'mention_counts',
] as const;

/**
 * **What a run set out to cover** (D218): the run's `scope.pass`, so a full re-import and a gap-fill
 * read differently without inferring it from `kind` and `label`. D218's six, plus two the corpus
 * campaign's own passes need (B01-7a):
 *
 * - `derived` — computed from data already held, writing no third-party data into the model: the
 *   region masks, the offline landmark match, region stats.
 * - `cleanup` — brings the stored corpus into line with what a campaign decided: the floor prune and
 *   the absorbed-row retirement, both demoting or folding rather than loading.
 */
export const IMPORT_RUN_SCOPES = [
  'full-canonical',
  'single-source',
  'enrichment',
  'seed',
  'rollover',
  'archive',
  'derived',
  'cleanup',
] as const;

/**
 * The run kinds that can invalidate the **weather cell registry** (A06h / D152).
 *
 * A cell key is `bodyWeatherCell(body, tier)` — a function of the body's interior point, its
 * elevation band, and whether it exists at all. So only a pass that can change *those* leaves
 * `weatherCells` stale:
 *
 * - `canonical_water` — the load itself, which inserts and moves bodies.
 * - `dedup_resolve` — removes them.
 * - `elevation` — writes `elevationM`, which is **in** the `browse` key's 100 m band.
 *
 * Everything else writes fields the key does not read: depth, wind roses, contours, access points,
 * `curatedBoost`, admin areas. `corpus_merge` writes nothing to Convex at all, and `sub_area_seed`
 * writes `waterBodySubAreas`, which the registry does not cover.
 *
 * ⚠ **Err toward including a kind, not excluding one.** A missing trigger costs up to a week of a
 * body being absent from Tier-B discovery (the weekly reconcile cron is the net); a spurious one
 * costs a single ~170 MB corpus walk. The errors are not symmetric and the list should reflect it.
 */
export const WEATHER_CELL_INVALIDATING_KINDS: readonly (typeof IMPORT_RUN_KINDS)[number][] = [
  'canonical_water',
  'dedup_resolve',
  'elevation',
  // A standing pass moves thousands of bodies out of (or, rarely, into) the active set, and the
  // registry only counts active bodies now (A07b) — so the cells they vacated need a walk to prune.
  'standing_seed',
  'standing_rollover',
  // Folds absorbed rows into their survivors — bodies leave the corpus. It triggered the reconcile as
  // `canonical_water` before it had its own kind, and must keep doing so.
  'absorbed_retire',
  // Demotes sub-floor bodies to dormant, which the registry no longer counts — `standing_seed`'s case.
  'floor_prune',
];

/**
 * A run's terminal state. **`running` is not merely a transient** — a row left in it is the
 * signature of a loader whose process died without getting to write a summary, which is exactly
 * the failure mode a printed-to-stderr summary could never record.
 */
export const IMPORT_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;

/**
 * **A line of a run's log** (`runEvents.kind`, D341, B01-8a). The run logger's own: `start`,
 * `stage`, `flush` (the counts that changed), `beat` (a silent pass's progress), `warn`, `fail`
 * (failures summarized per flush) and `close`. The console's, written by the Machinery writes: `mark`
 * (marked failed, or reopened), `wait` (*Wait 30 minutes*, or its undo) and `stop` (a request to
 * stop, or its withdrawal). And `cap`: the one row counting the lines a run wrote past
 * `MAX_RUN_EVENTS`. `close`, `mark`, `wait` and `stop` are always kept, past the cap too.
 *
 * Since B01-8b (D343, D347) a cron run's log lives here too, under `cronRunId`: `line` is an ordinary
 * line from a cron's report, beside its `stage`, `warn` and `fail`. Never a logger kind.
 */
export const RUN_EVENT_KINDS = [
  'start',
  'stage',
  'flush',
  'beat',
  'warn',
  'fail',
  'close',
  'mark',
  'wait',
  'stop',
  'cap',
  'line',
] as const;

/**
 * **How a cron's tick ended** (`cronHeartbeats.lastOutcome`, D343, D347, B01-8b). `ok`: it ran and
 * reported no work (a quiet tick). `worked`: it ran and reported work (the tick has a run row).
 * `failed`: it threw, or reported failure. `killed`: an action that began and never finished
 * (Convex's action limit, or a deploy), found by the next tick's `begin`. Held in step with
 * core's `CRON_TICK_CODES`.
 */
export const CRON_OUTCOMES = ['ok', 'worked', 'failed', 'killed'] as const;

/**
 * **A cron run's outcome** (`cronRuns.outcome`, D343, D347): a tick that did work or failed. `ok`:
 * it did its work. `capped`: it stopped at a bound with work left (its next tick continues).
 * `refused`: an outside service turned it down (a Fly spawn refused). `failed`: it threw, or
 * reported failure. `killed`: it began and never finished.
 */
export const CRON_RUN_OUTCOMES = ['ok', 'capped', 'refused', 'failed', 'killed'] as const;

/** What started a cron run: its schedule, or a person's press (`cronRuns.byUserId`). */
export const CRON_TRIGGERS = ['cron', 'manual'] as const;

/**
 * **Why a cron's piece of work failed** (`cronRuns.causes`, D345, D349, B01-8c): `timeout`,
 * `rateLimit`, `serverError`, `refused`, `unreachable`, `badAnswer`, `emptyAnswer`, `writeFailed`,
 * `other`. Single-sourced in core (`fetchFailure.ts`, with each cause's meaning and the one rule
 * that sorts a failure into one).
 */
export const CRON_FAILURE_CAUSES = CORE_CRON_FAILURE_CAUSES;

/**
 * **How one cut attempt ended** (`imageryAttempts.verdict`, D344, D348, B01-8b). `cutting`: its
 * Machine was asked for and hasn't settled. `landed`: its frame's manifest is in the bucket. `empty`:
 * the cutter's marker says there was nothing to cut (its reason copied to the granule). `requeued`:
 * the first miss, sent back for another attempt. `failed`: the granule's attempts are spent.
 * `refused`: Fly turned the spawn down (no attempt spent). `unconfirmed`: the spawn's answer never
 * came, so the Machine was never known.
 */
export const IMAGERY_ATTEMPT_VERDICTS = [
  'cutting',
  'landed',
  'empty',
  'requeued',
  'failed',
  'refused',
  'unconfirmed',
] as const;

/**
 * **Where an attempt's log stands** (`imageryAttempts.log`, D348). `pending`: not yet copied into
 * Convex (the pump retries for an hour). `kept`: its lines are in `runEvents` under the attempt.
 * `none`: its cutter image keeps no log (an image from before B01-8b). `missing`: the copy never
 * succeeded.
 */
export const IMAGERY_ATTEMPT_LOG_STATES = ['pending', 'kept', 'none', 'missing'] as const;

/**
 * **Where an attempt's machine-minutes came from** (`imageryAttempts.machineMsFrom`, D346): Fly's
 * start and exit events, the cutter log's first and last stamps, or the settle less the spawn (coarse,
 * drawn as *about*).
 */
export const IMAGERY_MACHINE_MS_SOURCES = ['fly', 'cutter', 'settle'] as const;

/**
 * **Who wrote a cut attempt's log line** (`runEvents.origin`, D348): the cutter's own upload, Fly
 * (its runner, an OOM, the exit event, or the app's lines past the upload's last), or the pump's own
 * framing lines. Absent on every other line.
 */
export const RUN_EVENT_ORIGINS = ['cutter', 'fly', 'pump'] as const;

/** The kinds a run's logger may send through `runEvents.append`; the rest are the server's. */
export const RUN_EVENT_LOGGER_KINDS = [
  'start',
  'stage',
  'flush',
  'beat',
  'warn',
  'fail',
  'close',
] as const satisfies readonly (typeof RUN_EVENT_KINDS)[number][];

/**
 * The recurring jobs whose failing work lives in `jobFailures` (D258) — work with no row of its own
 * to carry its attempt state. Named for the cron each belongs to.
 *
 * - `orphanPhotos` — a photo the orphan walk could not examine (keyed by photo id).
 * - `weatherCells` — a page of the cell-registry reconcile that could not be written (keyed by its
 *   first cell key or body id).
 * - `weatherGaps` — a cell the gap repair could not finish (keyed by cell key).
 * - `standingRollover` — a body the rollover could not decide (keyed by body id, scoped by season).
 * - `hazardWeather` — a hazard whose weather refresh threw (keyed by hazard id).
 * - `nwsAlerts` — a state whose alerts could not be written (keyed by state code).
 * - `seasonWatch` — the season watch's daily tick (keyed by season label; all-or-nothing by design,
 *   so it is counted, never parked).
 * - `notifications`, `prompts`, `cards` — a small **mirror** of the state the queue-shaped jobs keep
 *   on their own rows (a queue row, a recording, a card's refresh row, keyed by its id or body id),
 *   so the Machinery read counts small rows and never loads the heavy documents themselves.
 * - `lapses` — a small **mirror** of the lapsed-suspension sweep's attempt state, which lives on the
 *   profile (its due range must leave a parked lapse out); keyed by profile id, so Machinery counts a
 *   parked lapse from a small row and never loads a profile.
 * - `finalizeDeletions` — an account more than a day past its deletion date (keyed by profile id,
 *   never parked); `expiredExports` — an expired bundle whose blob would not delete (keyed by id).
 * - `clerkMirror` — the daily Clerk ban-lock reconcile (B01-4k, D277): one row per lock it found
 *   out of step and repaired (`LockRepaired` / `UnlockRepaired`, keyed by the run and a sequence
 *   number — never a person), kept a week; and one row keyed `!run` (before every repair's key, so the
 *   Machinery read's capped count always sees it) while its last run could not finish (`Unfinished`,
 *   `Capped`, `OverRepairCap`). Never parked.
 */
export const FAILING_JOBS = [
  'orphanPhotos',
  'weatherCells',
  'weatherGaps',
  'standingRollover',
  'hazardWeather',
  'nwsAlerts',
  'seasonWatch',
  'notifications',
  'prompts',
  'cards',
  'finalizeDeletions',
  'expiredExports',
  // B01-3c: the geometry facts — the computation (mirrored from `bodyGeoFacts`, so Machinery counts
  // small rows), the drift repair's checks and the missing-row walk's probes.
  'bodyGeo',
  'geoDrift',
  'geoMissing',
  'lapses',
  'clerkMirror',
  // B01-5: the Inbox's stored items — a source the backfill could not reconcile (keyed by its table
  // and id, retried by the repair's passes), and an open item the drift repair could not (by item id).
  'inboxBackfill',
  'inboxRepair',
  // B01-5e: a removed photo whose purge failed or kept a blob (keyed by photo id, retried daily on its
  // clock, parked at the third), and a takedown's rotation the watch hasn't seen land (a mirror of the
  // attempts the watch carries, keyed by photo id) — so parked work shows on Machinery.
  'photoPurge',
  'photoRotation',
  // B01-7a: the Corpus tasks — a body the backfill could not file (keyed by body id, retried by the
  // repair's passes), and a body or a lane's counts the drift repair could not reconcile.
  'corpusTaskBackfill',
  'corpusTaskRepair',
  // B01-7c: a library row whose name keys the keys' backfill could not write (keyed by body id,
  // retried by restarting the backfill; while one is owed the namesake read says it can't tell).
  'nameKeysBackfill',
  // B01-7d (GR39): a body the yearly recurrence run stepped over (keyed by body id, scoped by season),
  // parked so the pass opens without it and the daily retry recomputes it.
  'recurrencePass',
  // B01-7d: a known feature's member pins linked or cleared in steps after its decision (keyed by the
  // feature, scoped by the decision's row), parked at the third failed page, retried daily.
  'featureMembers',
  // The neighbor index's walker hardening: a mark walk that failed at its smallest page (keyed by its
  // `bodyGeoMarkQueue` row), failing while it halves, parked at the third, retried daily.
  'geoMarks',
  // B01-8i (People): a People row whose refresh threw in the drift repair (keyed by profile id, never
  // parked: the row is stamped and comes round again in a day; cleared when it refreshes).
  'peopleDrift',
  // D514: a person's 30 and 60 minute drive-time zones that OpenRouteService didn't answer for (keyed
  // by profile id, a class and never a place), tried again twice shortly, parked at the third, daily
  // after that.
  'driveTimeZones',
] as const;
export type FailingJob = (typeof FAILING_JOBS)[number];

/**
 * The walks that lap a table from a durable position (`jobPositions`, D258), so an item that keeps
 * failing or keeps being kept is passed rather than re-read at the head for ever.
 */
export const LAPPING_JOBS = [
  'orphanPhotos',
  'finalizeDeletions',
  'redactGhosts',
  'expiredExports',
  // The daily check of the parked-lapse mirrors (B01-4b): it laps the mirrors, so ones it keeps
  // never hold a stale one behind them.
  'lapseMirrors',
] as const;
export type LappingJob = (typeof LAPPING_JOBS)[number];
