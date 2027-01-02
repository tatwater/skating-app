/**
 * Convex schema — the app's core entities, mirroring `plans/06-data-model.md`.
 *
 * Shared vocabulary comes from `@skating/core` (single source of truth); backend-only
 * enums come from `./lib/enums`. Point/bbox/GeoJSON fields are defined here, but the
 * spatial *indexes* are the `*Cells` ladder-grid tables below (D5/A01) — see README.
 *
 * Identity split (D26): **Clerk owns the auth user**; we own a `profiles` row per
 * user holding all domain data (display, prefs, role, status, reputation). The two
 * are tied by `profiles.clerkUserId` (= Clerk `identity.subject`), and every other
 * entity references a user by their **`profiles._id`** (`authorId`, `userId`, …).
 * This renames the doc's `users` table to `profiles`; update 06-data-model.md to match.
 */

// ── B01-3: the Bodies library ──
import {
  ACCIDENT_STAFF_NEWS,
  ANALYTICS_ANSWERS,
  AUTH_EMAIL_KINDS,
  CAMERA_TROUBLES,
  CLAIM_SOURCES,
  COLD_CHAIN_THRESHOLDS_F,
  COMPLETE_OPTIONS,
  COMPLETENESS_FIELDS,
  CONDITION_SOURCES,
  CONFIDENCE_LEVELS,
  CORPUS_NAME_DISMISS_REASONS,
  CORPUS_NAME_STATUSES,
  CORPUS_TASK_DECISIONS,
  CORPUS_TASK_KINDS,
  CORPUS_TASK_LEFT_REASONS,
  CORPUS_TASK_ROW_LANES,
  CORPUS_TASK_STATUSES,
  DEDUP_REASONS,
  DELETION_STAGES,
  DEPTH_SOURCES,
  DEV_REFRESH_SEED,
  DEV_REFRESH_STATES,
  DEV_REFRESH_STEPS,
  ELEVATION_SOURCES,
  FEATURE_FLAGS,
  GROUP_SHARE_FAILED_WHYS,
  GROUP_SHARE_STATUSES,
  HAZARD_TYPES,
  ICE_TYPES,
  IMAGE_NOT_KEPT_REASONS,
  INBOX_DECISIONS,
  INBOX_ITEM_KINDS,
  INBOX_ITEM_STATUSES,
  INBOX_LANES,
  INBOX_MEMBER_STATUSES,
  INBOX_SOURCE_TABLES,
  LANDMARK_KINDS,
  LANDMARK_SOURCES,
  LEDGER_LIMIT_PERIODS,
  LEDGER_METER_KEYS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_RATE_KINDS,
  LEDGER_USES,
  LEGAL_HOLD_STATES,
  LENGTH_BANDS,
  LIBRARY_LANES,
  LIBRARY_STANDINGS,
  MAP_STANDINGS,
  NOTIFICATION_DAY_WRITERS,
  OBSERVED_FROM,
  OUTLINE_LODS,
  OUTLINE_OPTIONS,
  PRECIP_TYPES,
  PROFILE_VISIBILITIES,
  RATING_TARGET_TYPES,
  RECURRENCE_FAMILIES,
  REFIT_CAUSES,
  REFIT_OUTCOMES,
  REQUEST_KINDS,
  REQUEST_ORIGINS,
  REQUEST_STATUSES,
  RESTRICTIONS,
  REVIEW_REASONS,
  ROLLUP_LINK_KINDS,
  SENT_EMAIL_KINDS,
  SENT_EMAIL_OUTCOMES,
  SIGHTINGS,
  SIZE_OPTIONS,
  SKATE_END_PRECISIONS,
  SKATE_QUALITIES,
  SKY_CONDITIONS,
  STAFF_EMAIL_KINDS,
  STAFF_EMAIL_SENT_TO,
  SUITABILITIES,
  SURFACE_TAGS,
  TEXT_LENGTH_KINDS,
  UNITS,
  USER_ROLES,
  USER_STATUSES,
  WATER_BODY_CLASSES,
  WEATHER_TIERS,
  WIND_ROSE_SOURCES,
} from '@skating/core';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import {
  consentRecordFields,
  consentSurface,
  termsReaderVia,
  welcomeStep,
} from './lib/consentValidators';
import { cronCauseTally, cronChain, cronReportLine } from './lib/cronValidators';
import {
  ACCESS_ALERT_KINDS,
  ACCESS_ALERT_STATUSES,
  ACCESS_ALERT_TARGETS,
  ACCESS_ALERT_VERDICTS,
  ACCESS_AMENITIES,
  ACCESS_REASONS,
  ACCOUNT_BOUND_TRACK_PROVIDERS,
  ACTIVITY_PROMPT_STATES,
  ACTIVITY_PROVIDERS,
  ADMIN_AREA_LEVELS,
  APPROACH_KINDS,
  BODY_FEATURE_TYPES,
  BOUNTY_GATE_DECISIONS,
  BOUNTY_STATUSES,
  CAMERA_OWNER_WANTS,
  CANONICAL_SOURCES,
  COMMENT_SOURCES,
  CRON_OUTCOMES,
  CRON_RUN_OUTCOMES,
  CRON_TRIGGERS,
  DATA_EXPORT_STATUSES,
  DEDUP_STATUSES,
  DORMANCY_REASONS,
  EMAIL_AUTH_RESULTS,
  FAILING_JOBS,
  FLAG_ORIGINS,
  FLAG_REASONS,
  FLAG_STATUSES,
  FLAG_TARGET_TYPES,
  GEOMETRY_SOURCES,
  HAZARD_CONFIRM_VERDICTS,
  HAZARD_CONFIRM_VIA,
  HAZARD_GEOMETRY_KINDS,
  HAZARD_HEALING_STATES,
  HAZARD_STATUSES,
  IMAGERY_ATTEMPT_LOG_STATES,
  IMAGERY_ATTEMPT_VERDICTS,
  IMAGERY_MACHINE_MS_SOURCES,
  IMPORT_RUN_KINDS,
  IMPORT_RUN_SCOPES,
  IMPORT_RUN_STATUSES,
  INBOUND_AUTOMATED,
  INBOUND_VIAS,
  LAPPING_JOBS,
  MODERATION_ACTIONS,
  MODERATION_STATUSES,
  MODERATION_TARGET_TYPES,
  NOTIFICATION_PREF_KEYS,
  NOTIFICATION_QUEUE_KINDS,
  NOTIFICATION_TYPES,
  OAUTH_PROVIDERS,
  PARKING_SOURCES,
  PARKING_STATUSES,
  POINT_EVENT_REASONS,
  PUBLIC_ACCESS_VERDICTS,
  PUTIN_SOURCES,
  PUTIN_STATUSES,
  RATING_VERDICTS,
  REMOVAL_REASONS,
  REPORT_SOURCES,
  REVIEW_STATUSES,
  RUN_EVENT_KINDS,
  RUN_EVENT_ORIGINS,
  SATELLITE_IMAGERY_MODES,
  SUPPORT_CATEGORIES,
  SUPPORT_INBOUND_DROP_REASONS,
  SUPPORT_INBOUND_OUTCOMES,
  SUPPORT_MESSAGE_KINDS,
  SUPPORT_STATUSES,
  TICKET_ORIGINS,
  WATER_BODY_SOURCES,
  WEATHER_DAY_SOURCES,
} from './lib/enums';
import { markBoxV, namesakeV } from './lib/geoMarkValidators';
import {
  cameraCheck,
  cameraFields,
  cameraHidden,
  cameraPlacement,
  cameraVideo,
  channelRead,
  ownerNo,
  suggestedCamera,
} from './lib/lakeCams/validators';
import {
  rosterSite,
  seasonRecordFields,
  seasonWatchSettings as seasonWatchSettingsValidator,
} from './lib/seasonWatchValidators';
import { signInMethodsValidator } from './lib/signInMethods';
import {
  accident,
  bbox,
  boolFlags,
  decileBlock,
  droppedAttachment,
  emailImageLane,
  emailImageMessageId,
  emailImageParentId,
  forecastHour,
  geoJson,
  iceThickness,
  keptImage,
  latLng,
  literals,
  locatedChip,
  notificationTrigger,
  outlineGeometry,
  postedAccess,
  snow,
  subAreaMouth,
  supportContext,
  thinIceContext,
  weatherSinceSummary,
} from './lib/validators';

/** Per-type notification toggles; keys single-sourced to mirror `notifications.type` 1:1 (D16). */
const notificationPrefs = v.object({
  ...boolFlags(NOTIFICATION_PREF_KEYS).fields,
  // Off by default (D502), and a profile from before it reads as off: absent is never a claim of
  // experience, so there is nothing to backfill.
  thinIceReport: v.optional(v.boolean()),
  // On by default (D503), and a profile from before it reads as on (`recipientWants`), so there is
  // nothing to backfill here either.
  accidentReport: v.optional(v.boolean()),
});

/** A People chained job (`lib/peopleRuns.PEOPLE_JOBS`): its run row and its progress row alike. */
const peopleJob = v.union(
  v.literal('rows'),
  v.literal('flagSubjects'),
  v.literal('undoChains'),
  // The content record (B01-4d): the verdict replay and the erasure clocks after it.
  v.literal('verdicts'),
  // The withdrawal rows the record sheet's Deleted list and count read (B01-4m).
  v.literal('withdrawals'),
  v.literal('lapseSweep'),
  v.literal('lapseRetry'),
);

export default defineSchema({
  profiles: defineTable({
    clerkUserId: v.string(), // ties this profile to its Clerk auth user (identity.subject)
    /**
     * The name every reader shows: for a profile onboarded with the two parts, always the two below
     * joined by the server, given first (D476, core's `storedName`, written through
     * `lib/profileName`); for one from before, its name as it was given; "Deleted skater" on a
     * profile being deleted or gone.
     */
    displayName: v.string(),
    /**
     * The name's two parts (D476), asked at onboarding. **Optional for good, never narrowed:** a
     * tombstone holds neither (a deletion clears both with the name), and a one-word name from before
     * holds only a given name (`profileNameBackfill:backfill` cuts an old name at its last space; those
     * parts are legacy, not held to the rule). That a new profile has both is its one writer's
     * promise, which `packages/guards`' `profileNameWriters` holds. Not indexed: an index on an
     * optional field is not sparse.
     */
    givenName: v.optional(v.string()),
    familyName: v.optional(v.string()),
    username: v.string(), // unique, for search (searchable by name, D13)
    /**
     * When the skater last renamed themselves (`changeUsername`, B03 §11) — the start of the 30-day
     * cooldown. Absent until the first rename: the handle picked at onboarding never starts one. Not
     * indexed, and must not be without a lower bound (an index on an optional field is not sparse).
     */
    usernameChangedAt: v.optional(v.number()),
    homeCoord: v.optional(latLng), // PRIVATE — filter input only (D11); set at onboarding
    homeTownLabel: v.optional(v.string()), // optional PUBLIC label (D11)
    bio: v.optional(v.string()), // optional PUBLIC blurb, shown only on a public profile (D13)
    // Avatar mirrored from Clerk's `imageUrl` — written at onboarding (`consent.acceptTerms`; Phase 03
    // decision #2) and refreshed on every app open by `syncFromClerk` — no upload pipeline; users
    // manage it via Clerk's own UI. Optional ⇒ migration-free; scrubbed on deletion.
    profileImageUrl: v.optional(v.string()),
    driveTimePrefMinutes: v.number(), // legacy single pref (D18); superseded by the bands + notif radii below
    // Drive-time bands derived from the PRIVATE `homeCoord` (Phase 04, decision #2). 30/60 are hosted-ORS
    // isochrone polygons (the API caps at 60 min); the 90 band is the crow-flies `outerRadiusMeters`
    // fallback. Recomputed on home/pref change (D18), stamping `cachedIsochronesAt`. All optional ⇒
    // migration-free; a viewer with no home has none and every lake reads band `null`.
    cachedIsochrones: v.optional(
      v.object({ band30: v.optional(geoJson), band60: v.optional(geoJson) }),
    ),
    outerRadiusMeters: v.optional(v.number()),
    cachedIsochronesAt: v.optional(v.number()),
    /**
     * Where the cached polygons were drawn from (B03 §11) — home, or the travel base below. Stamped
     * by the recompute so a read can tell polygons for the other place apart (`viewerDriveTime`):
     * setting, clearing or outliving a base leaves the old polygons stored until ORS answers. PRIVATE
     * like `homeCoord`. Absent on bands computed before travel bases, which were drawn from home.
     */
    cachedIsochronesOrigin: v.optional(latLng),
    /**
     * A temporary stand-in for home (B03 §11, board 7.19): drive time is measured from `coord` until
     * `until`, then from home again (`driveOrigin`). PRIVATE like `homeCoord` (D11) and scrubbed with
     * it. `expiryJobId` is the scheduled recompute at `until`, kept so a re-set or a clear can cancel
     * it rather than leave a stray ORS call queued. Optional ⇒ migration-free; not indexed.
     */
    travelBase: v.optional(
      v.object({
        coord: latLng,
        until: v.number(),
        expiryJobId: v.optional(v.id('_scheduled_functions')),
      }),
    ),
    // Server-sync copy of the newsfeed filter row (Phase 04, decision #3/#6); local storage is the
    // working copy, this is the durable/LWW copy. All fields optional (all-absent = show everything).
    feedFilterPrefs: v.optional(
      v.object({
        radiusMinutes: v.optional(v.number()),
        qualityFloor: v.optional(literals(SKATE_QUALITIES)),
        thicknessFloorCm: v.optional(v.number()),
        noSnow: v.optional(v.boolean()),
        iceTypes: v.optional(v.array(literals(ICE_TYPES))),
        surfaceTags: v.optional(v.array(literals(SURFACE_TAGS))),
        recencyHours: v.optional(v.number()),
        // Weather-first discovery (A06h / D166): the same row the map reads. Persisted like the rest
        // because the founder wanted it to survive a session (call 26).
        weather: v.optional(
          v.object({
            thresholdF: literals(COLD_CHAIN_THRESHOLDS_F),
            minNights: v.number(),
            noSnowSince: v.optional(v.boolean()),
          }),
        ),
        onlyReports: v.optional(v.boolean()),
      }),
    ),
    // Two independent notification radii (Phase 04, decision #4): X₁ for the "all nearby" digest, X₂
    // for "great nearby" (X₂ ≥ X₁, enforced in `setNotificationPrefs`). Optional ⇒ migration-free.
    allRadiusMinutes: v.optional(v.number()),
    greatRadiusMinutes: v.optional(v.number()),
    profileVisibility: literals(PROFILE_VISIBILITIES), // public=searchable/browsable; minors forced private (D13/D41)
    /**
     * Global opt-out from the aggregate tracks layer (D58, Phase 08). Person-level rather than
     * per-activity **on purpose**: a preference about being in a crowd map is about the person, and
     * putting it here means flipping it retroactively drops every track they've ever contributed
     * rather than only future ones. Recording and Strava push are unaffected — this only governs
     * whether their path draws on a lake's community map. Optional ⇒ migration-free.
     */
    excludeTracksFromAggregate: v.optional(v.boolean()),
    /**
     * The remembered starting position of the report form's "show where I got on the ice" switch
     * (Phase 04 decision #7's `reports.showPutIn`, which had no client control until 2026-09-20).
     * Per profile because the choice is about the person's launch, not one report; per *report* on
     * the row, because each report keeps what was chosen when it was posted — changing this never
     * rewrites history. Unset ⇒ shown, the same default the report field has. Optional ⇒ migration-free.
     */
    showPutInDefault: v.optional(v.boolean()),
    /**
     * The units they read and type in (D558). Ours to keep, not Clerk's: a session claim is a copy of
     * something Clerk owns, and this is a setting of ours that the server reads for somebody else's push.
     * Absent ⇒ US.
     */
    units: v.optional(literals(UNITS)),
    notificationPrefs, // every type toggleable (D16)
    /**
     * The device's IANA timezone, refreshed on app open (A08 §3). Only the 8pm digest reads it: the
     * hour is 20:00 for everyone, the *zone* is per person. The device's zone rather than one
     * derived from `homeCoord`, because the digest is a "when will this person look at their phone"
     * question, and someone traveling is exactly the case where the device is right. Coarse enough
     * to carry no new exposure next to `homeCoord`; never on a public profile. Absent ⇒ the pilot
     * default (`America/New_York`).
     */
    timezone: v.optional(v.string()),
    /**
     * The primary email, mirrored from the Clerk identity's `email` claim — written at
     * onboarding (`consent.acceptTerms`; A08 PR 3 / D174) and refreshed on every app open by
     * `syncFromClerk` — the same
     * posture as `profileImageUrl`: Clerk owns it, we hold a copy so a send is not a Clerk API call per
     * recipient (`lib/clerkEmail` says why that doesn't scale). PRIVATE:
     * never on a public profile, scrubbed at the deletion request and again at the tombstone. Absent
     * when the JWT template carries no email; the sender then falls back to one Clerk lookup and
     * caches the answer here.
     */
    email: v.optional(v.string()),
    /**
     * `email` in core's `emailKeyOf` form (trimmed, lowercased; B06, D430): what an emailed ticket's
     * sender is matched against, regardless of case, at read time — a hint to staff, never an
     * identity. Written beside `email` by its every writer and scrubbed with it; absent wherever
     * `email` is. Read only through `by_email_key` with `eq` on a concrete address
     * (`lib/supportLookups.profilesByEmailKey`): the index is not sparse, and every profile without
     * an address sits in it under `undefined`. PRIVATE, as `email` is.
     */
    emailKey: v.optional(v.string()),
    /**
     * **The mirrored address's key at the moment deletion was requested** (B06, D430), in
     * `profileEmailKeyOf` form; absent when there was no plausible address. The request scrubs
     * `email` and `emailKey` on day 0, so this is how the account erase still reaches the email sent
     * from an address the person moved to after their newest consent record
     * (`accountDeletion.accountAddresses`). Written only in the request's own patch
     * (`lib/profileEmail.deletionRequestEmailFields`), cleared by a cancel and at the tombstone, and
     * read by the erase alone: never matched on (no index), never a notice or a hint, in no export
     * and in no query result a client is served. PRIVATE.
     */
    deletionEmailKey: v.optional(v.string()),
    // When Clerk last changed the account, per the source that wrote the mirrors last (the token's
    // `updated_at` claim or the webhook's `data.updated_at`, ms). Two writers race — an unordered
    // webhook retry, a still-cached pre-change token on a remount — and this is what keeps the
    // later change from being overwritten by the earlier one. Absent ⇒ no ordering, apply.
    clerkUpdatedAt: v.optional(v.number()),
    /**
     * Which ways to sign in the account has, mirrored from Clerk for the console (D648): Google and
     * Apple connected or not, how many passkeys, a confirmed phone number or not. Never an address, a
     * passkey's name or the number (D475). Written only by `lib/signInMethods.writeSignInMethods`;
     * cleared at the deletion request and the tombstone. Absent until Clerk has been read whole for
     * them, which is "not known", never "none". Staff only, and in the person's own export.
     */
    signInMethods: v.optional(signInMethodsValidator),
    /** When Clerk last changed the account `signInMethods` was read from (ms): older news is refused. */
    signInMethodsAt: v.optional(v.number()),
    /**
     * The two transports over the inbox (D174): a phone push, and an email for the types in
     * `NOTIFICATION_EMAIL_ELIGIBLE`. Not a per-type matrix — the per-type toggles decide *what*, these
     * decide *how far*. Absent ⇒ both on (`CHANNEL_PREF_DEFAULTS`).
     */
    channelPrefs: v.optional(v.object({ push: v.boolean(), email: v.boolean() })),
    /**
     * The secret behind the one-click unsubscribe link in every email (D174). Minted the first time
     * a mail goes out; rotated to nothing at deletion. Knowing it lets the holder turn this person's
     * email channel **off** — and nothing else — which is the one thing a link in an email must be
     * able to do without a sign-in.
     */
    emailUnsubscribeSecret: v.optional(v.string()),
    dateOfBirth: v.number(), // UTC-midnight epoch ms; age gate (≥16) + minor status (<18) DERIVED (D41)
    riskAckVersion: v.optional(v.string()), // assumption-of-risk accepted (D45); retiring, unread (D295)
    riskAckAt: v.optional(v.number()),
    /**
     * **The way in's routing state** (D295, D296, D298; B03 §9.4): a denormalization of the newest
     * `consentRecords` rows, so `resolveEntryRoute` reads one profile rather than the records.
     * Written only by `consent.ts`; cleared by the tombstone. None is indexed. `termsVersion` and
     * `termsAcceptedAt` are the latest terms acceptance; `knowBeforeYouGoAt` and
     * `knowBeforeYouGoVersion` the latest Know Before You Go completion; `welcomeStep` is set only
     * when an acceptance creates or re-introduces an account (Home, then Profile) and cleared by the
     * Profile step. All optional ⇒ migration-free: a row without them is routed to the terms.
     */
    termsVersion: v.optional(v.string()),
    termsAcceptedAt: v.optional(v.number()),
    knowBeforeYouGoAt: v.optional(v.number()),
    knowBeforeYouGoVersion: v.optional(v.string()),
    welcomeStep: v.optional(welcomeStep),
    /**
     * **Whether the website may record how this person uses it** (B07-4, D468): their answer, when
     * they gave it, and which wording it answered (core's `ANALYTICS_CONSENT_VERSION`). Absent ⇒ never
     * asked, which is off: PostHog starts only on a `yes` to the current wording (core's
     * `analyticsAllowed`). Set only by `analyticsConsent.set`; cleared by `requestDeletion` (so a
     * cancel asks again) and by the tombstone; in the export with the rest of the profile. Not
     * indexed.
     */
    analyticsConsent: v.optional(
      v.object({
        answer: literals(ANALYTICS_ANSWERS),
        at: v.number(),
        version: v.string(),
      }),
    ),
    reputationPoints: v.number(), // cosmetic/reputational only (D17); aggregated from `pointEvents` (D50, Phase 06)
    // Separate achievement currency for fulfilling bounties (D17 decision 11) — kept OUT of
    // `reputationPoints` so trust stays purely about report/hazard accuracy. Optional ⇒ migration-free;
    // treated as 0 when absent. Bumped by `bounty_fulfilled` point events; the rest bump reputation.
    bountyPoints: v.optional(v.number()),
    // Denormalized lifetime contribution counts — the true #reports/#comments a public profile shows
    // (D13). Maintained incrementally on the create / author-remove / moderation paths so the profile
    // read never `.collect()`s an author's full history just to count it (the earlier windowed count
    // capped at PROFILE_HISTORY_LIMIT). Count only currently-**visible** content. Optional ⇒
    // migration-free; new profiles start at 0 and `backfillContributionCounts` seeds existing rows.
    reportCount: v.optional(v.number()),
    commentCount: v.optional(v.number()),
    badges: v.optional(v.array(v.string())),
    // Granular posting permissions (Phase 10 / D57): a moderation lever FINER than a whole-app ban —
    // a user who abuses one surface loses that surface, appealably and reversibly, not the whole app.
    // Optional booleans, **absent ⇒ allowed** (fail-open in the safe direction; default-on for adults —
    // minors are already read-only, D41). Restricted/restored from the Phase 07 admin surface; fed by the
    // contradiction signal (D56). `contradictionCount` is a PRIVATE, non-scoring tally of weather-
    // unexplained, never-corroborated contradictions — NOT trust (D50 stays boost-only), a moderation
    // input the Phase 07 panel charts tenure-aware. Absent ⇒ 0.
    canPostReports: v.optional(v.boolean()),
    canPostHazards: v.optional(v.boolean()),
    // `canPostComments` (D57 extension, Phase 07): comments are free-text content — the classic
    // harassment/spam surface — so a boolean revocation fits, exactly like reports/hazards. Its point
    // is muting a toxic commenter *without* silencing their safety reports. Absent ⇒ allowed.
    canPostComments: v.optional(v.boolean()),
    /**
     * Per-user open-bounty cap (D57's deferred bounty lever, built in A02). Absent ⇒ the global
     * `MAX_OPEN_BOUNTIES_PER_DAY`; `0` ⇒ can't post bounties at all. A *number* rather than a boolean
     * on purpose: bounties aren't content, they're requests, so the proportionate lever for someone
     * spamming them is fewer — not none, and certainly not a ban.
     */
    activeBountyPostLimit: v.optional(v.number()),
    contradictionCount: v.optional(v.number()),
    role: literals(USER_ROLES), // mod=content; admin ⊇ mod (D37)
    /**
     * May edit the cost ledger (add, change and delete invoices; set rates) and give or take this
     * from another admin (D227) — a per-person grant, not a role: being an admin does not confer
     * it, and it means nothing without the admin role (`machinery.ledger` needs both). Absent ⇒ not
     * held. Cleared in the same mutation that takes the admin role away, so a later re-promotion
     * never restores it.
     */
    canEditLedger: v.optional(v.boolean()),
    /**
     * May start the expensive runs (Rollovers' dry run and resume, Season's history fill, Weather's
     * gap repair, Imagery's retry of failed cuts) and give or take this from another admin (D426) — a
     * per-person grant like `canEditLedger`, held, given and taken by the same rules
     * (`lib/grantHolders`): opt-in, so absent ⇒ not held; `machinery.expensive` needs the admin role
     * too; cleared with the admin role.
     */
    canRunExpensive: v.optional(v.boolean()),
    status: literals(USER_STATUSES), // suspend/ban (D37); deleted (D33)
    statusReason: v.optional(v.string()),
    suspendedUntil: v.optional(v.number()), // temp suspension; null on ban = indefinite (D37)
    moderatedByUserId: v.optional(v.id('profiles')),
    /**
     * When the user asked to be deleted (D62). Distinct from `deletedAt`, which is stamped 30 days
     * later when the tombstone is actually written — this field is the *pending* state, and while
     * it's set the account is **read-only**: it can sign in, read, and cancel, but not contribute
     * (`requireContributor`, D62 amendment). Deliberately not a status value, because `status` is the
     * security gate `requireProfile` applies to **queries** as well, and someone in their grace window
     * has to be able to read the app to change their mind. Absent ⇒ no pending request.
     *
     * The consequence downstream is load-bearing: because nothing new can be posted, a departed user's
     * newest `skateEndTime` can never postdate this stamp, so A05a's erasure sweep is a stage of the
     * finalize chain rather than a deferred per-row schedule.
     */
    deletionRequestedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    /**
     * The season through which this tombstoned account's photos have been expired (D66/A05a) — a
     * **completion marker**, and the thing that makes `sweepDepartedPhotos` terminate.
     *
     * Without it the cron re-paginated every tombstone's whole photo table every day forever, and the
     * cost grew with every departure the app ever had. A tombstone can't gain photos (posting closed
     * at the request), so once a sweep has run for season *S* there is nothing further to do until the
     * boundary turns over — one pass per account per season, not one per account per day.
     *
     * Absent on every account that has never been swept, which is exactly the set the sweep wants
     * first; see the index for why that falls out for free rather than needing a backfill.
     */
    photosExpiredForSeason: v.optional(v.number()),
    /**
     * **A lease on `photoReconcile` for this uploader** — when the current staged run started, absent
     * when none is running.
     *
     * Two jobs need it. It stops a completion marker being written before the work is done: the
     * escalating cron claims the lease, and only the run's *final phase* stamps
     * `photosExpiredForSeason` and releases. A run that dies leaves a lease that goes stale after
     * `PHOTO_RECONCILE_LEASE_MS`, and the next daily tick re-escalates — so a failure costs a day, not
     * a season, and never permanent retention.
     *
     * And it serializes the two reconcile *modes* against each other, which is the sharper reason.
     * Both mutate the same photo rows through a mark → clear → sweep cycle, and both are escalated by
     * daily crons that had no idea whether a previous run was still going. Overlap could interleave
     * one run's `sweep` with another's `mark` and delete a photo the second run had marked but not yet
     * cleared — a *referenced* photo, which is the one mistake this whole area exists to prevent.
     */
    photoReconcileStartedAt: v.optional(v.number()),
    /**
     * Whether this person may flag (D222): absent ⇒ allowed, like the posting rights. Switched off
     * from People with a reason so one person can't flood the queue; staff are exempt, and switching
     * it off on a staffer is refused (`lib/peopleCan`).
     */
    canFlag: v.optional(v.boolean()),
    /**
     * Whether this person may share their posts to the skating groups (B08-3b, D451): absent ⇒
     * allowed, like the posting rights. Switched off from People with a reason (`setPostingPermission`,
     * `groups`); a posting bar (`canPostReports`) bars sharing too.
     */
    canShareToGroups: v.optional(v.boolean()),
    /**
     * **Where replies to this person's group posts go** (D442, D451), once they changed it: an address
     * on their Clerk account that they confirmed with a code and the server saw verified there
     * (`groupReply.confirm`). Absent ⇒ their sign-in address, read at each send, so a change of sign-in
     * address never breaks it. PRIVATE, like `email`: never on a public profile, scrubbed at the
     * deletion request.
     */
    groupReplyEmail: v.optional(v.string()),
    /**
     * The address this person is confirming as their group reply address, and when they asked
     * (`groupReply.begin`): what tells the code email Clerk asks us to send for it from a change of
     * sign-in address, so it reads "Confirm your group reply address". Cleared by the confirm, and
     * ignored after `GROUP_REPLY_PENDING_MS`. PRIVATE, scrubbed with `email`.
     */
    groupReplyPendingEmail: v.optional(v.string()),
    groupReplyPendingAt: v.optional(v.number()),
    /**
     * The lapsed-suspension sweep's attempts on this person (B01, `peopleJobs.sweepLapsedSuspensions`,
     * `lib/attempts`): failures in a row, the last one's error class (never its message), and when it
     * was parked after three — or last tried, once parked — and when the daily retry last tried it. A
     * new suspension, ban or lift clears them. A parked person is out of `by_suspension_due`.
     */
    lapseAttempts: v.optional(v.number()),
    lapseErrorClass: v.optional(v.string()),
    lapseParkedAt: v.optional(v.number()),
    lapseRetriedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_clerk_user_id', ['clerkUserId'])
    // An emailed ticket's sender, matched to an account (B06, D430). Optional field, not sparse:
    // `eq` on a concrete address only (`lib/supportLookups.profilesByEmailKey`).
    .index('by_email_key', ['emailKey'])
    .index('by_username', ['username'])
    .index('by_status', ['status'])
    // Staff fan-out: who to email when an operator-facing event fires (D38). Indexed rather than
    // filtered because the callers are crons — a scan that is free at 20 profiles is the shape that
    // stops being free without anything changing except success.
    .index('by_role', ['role'])
    /**
     * The departed-photo sweep's work queue (D66/A05a): tombstones that haven't been swept for the
     * current season yet.
     *
     * **This is the one place the non-sparse-index behavior above is what we want**, and it's worth
     * saying so beside the warning that it's usually a trap. `photosExpiredForSeason` is absent on
     * every account that has never been swept, `undefined` sorts before every number, so a
     * `lt('photosExpiredForSeason', currentSeason)` range returns the never-swept accounts *first* and
     * then the ones last swept in an earlier season. That is precisely the queue, with no backfill and
     * no migration. The sibling index two lines down is the same shape being wrong; the difference is
     * that there the missing rows are ones the sweep must not touch, and here they're the ones it
     * exists to find.
     */
    .index('by_status_photos_expired', ['status', 'photosExpiredForSeason'])
    // The finalize cron's window sweep (D62).
    //
    // **This index is NOT sparse**, and assuming it was nearly deleted every account on dev. A Convex
    // index on an optional field contains the rows that don't have it, with `undefined` sorting
    // *before every number* — so a bare `lte(cutoff)` range matches every profile that never requested
    // deletion. `finalizeDueDeletions` bounds the range from below for exactly this reason; read its
    // comment before touching that query.
    .index('by_deletion_requested_at', ['deletionRequestedAt'])
    // Signups-per-day for the analytics rollup (Phase 07-2). The implicit creation order can't be
    // range-scanned to "just this UTC day", so the daily job reads a bounded slice off this instead.
    .index('by_created_at', ['createdAt'])
    // The lapsed-suspension sweep's work list: suspended, not parked, not in the deletion window
    // (`eq(undefined)` on both optional fields), ranged on `suspendedUntil` with a lower bound — an
    // optional field's index is not sparse.
    .index('by_suspension_due', [
      'status',
      'lapseParkedAt',
      'deletionRequestedAt',
      'suspendedUntil',
    ])
    // Parked by the sweep, for its daily retry: `gt(0)` on the optional field.
    .index('by_suspension_parked', ['status', 'lapseParkedAt'])
    // Name search for public profiles (D13). The filter field lets the query exclude private
    // profiles in-index (they're not searchable); exact `@handle` lookups keep using `by_username`.
    .searchIndex('search_profile', {
      searchField: 'displayName',
      filterFields: ['profileVisibility'],
    }),

  /**
   * **A reading of the terms before it is accepted** (D295, B03 §9.4): when the reader opened and when
   * its end was on screen, server-stamped, so the acceptance's record is written once and whole.
   * Keyed by the Clerk subject because a new account has no profile yet. Deleted by the acceptance
   * that consumes it, by the finalize `erase` stage, and by `consent.pruneReadings` 30 days after it
   * opened. Written only by `consent.ts` (`packages/guards` `consentWriters.test.ts`).
   */
  termsReadings: defineTable({
    clerkUserId: v.string(),
    termsVersion: v.string(),
    openedAt: v.number(),
    reachedEndAt: v.optional(v.number()),
    reachedEndVia: v.optional(termsReaderVia),
    /** Client-reported. */
    surface: consentSurface,
  })
    .index('by_clerk_version', ['clerkUserId', 'termsVersion'])
    .index('by_opened', ['openedAt']),

  /**
   * **The consent record** (D297, B03 §9.4): one sealed, append-only row per terms acceptance and per
   * Know Before You Go completion. After the insert only named fill-once fields change — the IP, the
   * copy's outcome, an email the token lacked — and the finalize sever; the purge is the only delete
   * (`packages/guards` `consentWriters.test.ts`). Wrong picks have no field anywhere.
   *
   * ⚠ `by_purge` is an index on an optional field, so it is not sparse: every live record sits in it
   * with `undefined`, which sorts first. Every range on it starts `gte('purgeAt', 1)`.
   */
  consentRecords: defineTable(consentRecordFields)
    .index('by_profile', ['profileId', 'kind', 'recordedAt'])
    .index('by_email', ['identity.email'])
    .index('by_purge', ['purgeAt']),

  /**
   * **One light row per person, for the People lists** (B01 §5.7) — exactly what a list shows, sorts
   * by and narrows on, because a `profiles` row can weigh up to the document limit (its cached drive
   * isochrones are polygons) and a page of them can't be read safely. Written only by
   * `lib/peopleRows.refreshPersonRow`, from the profile, at every write that moves one of these facts;
   * that writer also moves `peopleCounts` in the same transaction, so a stored lane count is the
   * tally of these rows by construction. Every sort key is a required value (no index ranges over an
   * optional field); an unknown time is stored as 0 and read back as `null`.
   */
  peopleRows: defineTable({
    userId: v.id('profiles'),
    displayName: v.string(),
    username: v.string(),
    profileImageUrl: v.optional(v.string()),
    /** Lowercased name, the list's order within a lane. */
    nameKey: v.string(),
    /** Name and handle, for the search index. */
    searchText: v.string(),
    role: literals(USER_ROLES),
    /** 0 admin, 1 moderator, 2 anyone else (a deleted account included): Staff is `lt(2)`. */
    staffRank: v.number(),
    status: literals(USER_STATUSES),
    /** When the stored status began, as this writer saw it change; 0 when not recorded. */
    statusSince: v.number(),
    /** The suspension's end while suspended (the largest safe number for an open-ended one); else 0. */
    suspendedUntil: v.number(),
    /** The reason on file for a suspension or ban, cut to a list line; absent otherwise. */
    statusReason: v.optional(v.string()),
    restricted: v.boolean(),
    restrictions: v.array(literals(RESTRICTIONS)),
    /** When the person became restricted, as this writer saw it; 0 when not recorded or not restricted. */
    restrictedSince: v.number(),
    /** When the deletion window ends, while in it; else 0. */
    leavingUntil: v.number(),
    /** Not a tombstone: Everyone and Newest read `eq(true)`. */
    live: v.boolean(),
    deletedAt: v.number(),
    /**
     * An admin who holds ledger editing (D227) — never sent to a client; it lets "is anyone else an
     * editor" read light rows instead of every admin's profile (`lib/grantHolders`).
     */
    ledgerEditor: v.boolean(),
    /**
     * An admin who holds the expensive-runs grant (D426), as `ledgerEditor` is for the ledger: never
     * sent to a client. Written only when true, so a row from before the grant reads as not holding
     * it — which is right, since no one held it then.
     */
    expensiveRunner: v.optional(v.boolean()),
    /** Raw trust points, so the list can derive the trust class without reading the profile. */
    reputationPoints: v.number(),
    createdAt: v.number(),
    refreshedAt: v.number(),
    /**
     * A staffer's tenure (`lib/staffTenure`, the rule `people.staffStats` reads live), stamped at each
     * role write: when they took the role they hold and when they became staff — absent when no row on
     * record says so. `tenureAt` is when it was stamped (absent: never, or not staff); `tenureCapped`
     * when the read stopped before it could say.
     */
    roleSince: v.optional(v.number()),
    staffSince: v.optional(v.number()),
    tenureCapped: v.optional(v.boolean()),
    tenureAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_live_name', ['live', 'nameKey'])
    .index('by_live_created', ['live', 'createdAt'])
    .index('by_staff', ['staffRank', 'nameKey'])
    .index('by_status_since', ['status', 'statusSince'])
    .index('by_suspended_until', ['suspendedUntil'])
    .index('by_restricted', ['restricted', 'restrictedSince'])
    .index('by_leaving', ['leavingUntil'])
    .index('by_refreshed_at', ['refreshedAt'])
    .searchIndex('search_people', { searchField: 'searchText' }),

  /**
   * **The People lanes' stored counts** (B01 §5.7): one row per key — `everyone`, `admins`,
   * `moderators`, `banned`, `restricted`, `leaving`, `deleted` — moved only by the writer of
   * `peopleRows`, in the transaction that moves a row, so each is the tally of rows in its lane.
   * Whether a backfill has finished is not here: it is `peopleJobRuns`.
   */
  peopleCounts: defineTable({
    key: v.string(),
    count: v.number(),
  }).index('by_key', ['key']),

  /**
   * **The People chained jobs' runs** (B01 §5.7, `lib/peopleRuns` the only reader and writer): one
   * row per job — the three backfills, the lapsed-suspension sweep, its daily retry — holding its
   * current run. Starting a job mints the next `run` and makes it current; a pass of any other run
   * does nothing. For a backfill, `ready` is the conclusion of the last run to reach the end of its
   * range, and the one source of what is finished: `peopleJobs.preparation` (the operator's check)
   * and every read's `pending` are computed from these rows. **Written only when a run starts or
   * ends** (or a run finds a gap, which takes back `ready`), never by a pass: a running run's progress
   * is its row in `peopleJobProgress`, so a backfill in flight re-runs no People read (B01-4j).
   */
  peopleJobRuns: defineTable({
    job: peopleJob,
    /** The current run's number: the only run whose passes may write. */
    run: v.number(),
    /**
     * A backfill: the last run to reach the end of its range had no failures, and none since found a
     * gap. Absent on a sweep's record — a sweep is never "ready", only run.
     */
    ready: v.optional(v.boolean()),
    /** The current run has a pass scheduled or under way. */
    running: v.boolean(),
    /**
     * Where the run's first pass resumes (`null`: the start, or the run ended). A running run's
     * progress is `peopleJobProgress`'s; a run started before B01-4j keeps it here until its next pass.
     */
    cursor: v.union(v.string(), v.null()),
    /** The run's failures as it started (0) or ended — while it runs, `peopleJobProgress`'s. */
    failed: v.number(),
    /** The current run starts the backfills after it when it ends (not an `alone` run). */
    chains: v.boolean(),
    /**
     * The current run began part-way (a new run given a `cursor`), so it can't conclude a backfill
     * `ready` on its own. Absent: it began at the start.
     */
    partial: v.optional(v.boolean()),
    /**
     * The run's pass token as it started (0) — while it runs, `peopleJobProgress`'s (a run started
     * before B01-4j keeps it here until its next pass). The next scheduled pass must carry the token,
     * and each pass moves it on, so a run is one chain — a pass's arguments replayed by hand find the
     * token gone and do nothing.
     */
    pass: v.number(),
    /** When the run started or ended. */
    updatedAt: v.number(),
  }).index('by_job', ['job']),

  /**
   * **A People chained job's progress** (B01-4j, `lib/peopleRuns` the only reader and writer): one row
   * per job, rewritten by every pass of its current run — where the next pass resumes, the failures so
   * far, the pass token, the heartbeat. Kept apart from `peopleJobRuns` so a pass writes nothing a
   * People read depends on: only the operator's check (`peopleJobs.preparation`, for `stalled` and the
   * cursor) and the passes themselves read it. A row whose `run` isn't the job's current run is a past
   * run's, and is read as absent.
   */
  peopleJobProgress: defineTable({
    job: peopleJob,
    /** The run this progress belongs to. */
    run: v.number(),
    /** The pass token the run's next pass must carry. */
    pass: v.number(),
    /** Where the run's next pass resumes. */
    cursor: v.union(v.string(), v.null()),
    /** The run's failures so far. */
    failed: v.number(),
    /** When a pass last recorded — `stalled` is ten minutes without one. */
    updatedAt: v.number(),
  }).index('by_job', ['job']),

  /**
   * Short-lived OAuth `state` nonces (Phase 08, Strava).
   *
   * The OAuth callback arrives at an **unauthenticated** HTTP endpoint — there is no Clerk identity on
   * a redirect from Strava — so without this table there would be no way to know *whose* account is
   * being connected, and anyone could bind a Strava account to someone else's profile by replaying a
   * callback URL. So an authenticated mutation mints a single-use nonce bound to the user, and the
   * callback exchanges it. Rows are deleted on use and swept on expiry; nothing here outlives a
   * connect flow by more than a few minutes.
   */
  oauthStates: defineTable({
    state: v.string(), // the opaque nonce echoed back by the provider
    userId: v.id('profiles'),
    provider: literals(OAUTH_PROVIDERS),
    /** Where to send the browser afterwards — the app deep link (mobile) or a web route. */
    redirectTo: v.optional(v.string()),
    /**
     * A Google Photos nonce (A10-8) is marked, not deleted, when its callback consumes it: the page
     * is polling on it, and between the consume and the session's row it is *still going*, not gone.
     * The session's write deletes it; a failed callback deletes it. Strava's are deleted on consume.
     */
    consumedAt: v.optional(v.number()),
    /**
     * A watch maker's sign-in that uses PKCE (RFC 7636, B09 §4.6): the verifier `connections.begin`
     * minted, sent with the code when the sign-in completes. Absent for every other flow.
     */
    codeVerifier: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index('by_state', ['state'])
    .index('by_expires_at', ['expiresAt']),

  /**
   * A web *From Google Photos* in flight (A10-8 §8.6, D207): one Photos Picker session and the
   * **one-hour access token** it runs on, keyed by the flow's `state`. There is no refresh token and
   * no connection: each use is its own consent, and this row is deleted when the add is done or
   * abandoned, swept once past its hour, and erased with a departing account. `items` is what the
   * person picked, written when the page lists it, so a fetch can only ever name a picked photo.
   * Server-only: no query returns a row.
   */
  photoPickerSessions: defineTable({
    userId: v.id('profiles'),
    state: v.string(),
    sessionId: v.string(),
    accessToken: v.string(),
    pickerUri: v.string(),
    pollIntervalMs: v.number(),
    /** The earlier of the token's expiry and the session's. */
    expiresAt: v.number(),
    items: v.optional(
      v.array(v.object({ id: v.string(), baseUrl: v.string(), mimeType: v.string() })),
    ),
    createdAt: v.number(),
  })
    .index('by_state', ['state'])
    .index('by_user', ['userId'])
    .index('by_expires_at', ['expiresAt']),

  /**
   * A user's link to a third-party activity provider, tokens included.
   *
   * **Write these through `lib/activityConnections`, never with a bare `db.insert` here.** The table is
   * provider-generic, so the temptation for each new integration is to write it from its own file next
   * to its own OAuth flow — which is how the deletion gate got lost the first time (PR #29 review). A
   * connection write is always reached from an action holding a bare `userId` (the user is off at the
   * provider's consent screen, or the write is on the far side of a token refresh), so `requireProfile`
   * never sees it, and D62's erase pass over this table happens exactly once with no later rescan. A
   * redirect landing a second after finalization starts leaves live OAuth credentials for an account
   * that no longer exists — the worst row in the app to leak, since it grants continuing access to
   * someone else's service.
   */
  activityConnections: defineTable({
    userId: v.id('profiles'),
    provider: literals(ACTIVITY_PROVIDERS),
    externalUserId: v.string(), // e.g. Strava athleteId
    /**
     * The account's own name at the provider, as the token exchange returned it (B03 §11) — "Connected
     * as Ada Lovelace". Shown to its owner only (Strava's terms allow an athlete's data to its own
     * athlete). From the `read` scope we already hold, never a wider one. Absent on connections made
     * before it was captured, until the next connect.
     */
    externalDisplayName: v.optional(v.string()),
    accessToken: v.optional(v.string()), // SERVER-ONLY
    refreshToken: v.optional(v.string()), // SERVER-ONLY
    scopes: v.array(v.string()),
    tokenExpiresAt: v.optional(v.number()),
    connectedAt: v.number(),
    /**
     * When a maker's word that this person let go last started a check there (Strava's webhook, D487;
     * a watch maker's notice, B09 §10): a second event inside the window starts none, so a repeated or
     * forged event can't spend the app's Strava quota. Absent until the first event; cleared by a
     * Strava connect, and as a watch maker's check ends.
     */
    deauthCheckAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    // The webhook names an athlete, never a person (D487).
    .index('by_provider_external', ['provider', 'externalUserId']),

  /**
   * **The Strava gate** (D481): who an admin has invited to connect Strava. Strava caps Gli at ten
   * athletes until it reviews the app, so only an invited person may start or finish a connect
   * (`lib/stravaGate`); everyone else reads Strava as coming soon. A table of its own, apart from
   * `profiles`, so the gate comes out by emptying and dropping this table, with nothing to narrow.
   * Erased with a departing account; never copied between deployments. Server-only rows: what a
   * read returns of one is a yes or no and a date.
   */
  stravaInvites: defineTable({
    userId: v.id('profiles'),
    invitedAt: v.number(),
    /** The admin who invited them (the audit row names them too). */
    invitedBy: v.id('profiles'),
  }).index('by_user', ['userId']),

  /**
   * **The watch makers' invitation lists** (B09 §9): who an admin has invited to connect a maker
   * whose entry in core's `WATCH_MAKERS` says `byInvitation`. Only an invited person may start or
   * finish that maker's connect (`lib/watchGate`); everyone else reads it as coming soon. One row per
   * person per maker, apart from `profiles`, so the gate comes out with nothing to narrow. Erased
   * with a departing account; never copied between deployments. Server-only rows.
   */
  watchInvites: defineTable({
    userId: v.id('profiles'),
    provider: literals(ACCOUNT_BOUND_TRACK_PROVIDERS),
    invitedAt: v.number(),
    /** The admin who invited them (the audit row names them too). */
    invitedBy: v.id('profiles'),
  }).index('by_user_provider', ['userId', 'provider']),

  /**
   * **A held watch skate's times** (B09 §4.2): one row per delivered skate kept with its track, an
   * epoch-ms time for each of the track's points, in order, one-to-one with `path.coordinates`.
   * Held only so the owner's photos can be placed along the track while they write the report;
   * deleted when the report is posted (the report keeps when the skate started and ended), and with
   * the skate on every other way it goes. Apart from `gpsActivities` so the lists and layers that
   * read those rows whole don't read these. Owner-only; erased with the account; never copied
   * between deployments.
   */
  heldTrackTimes: defineTable({
    activityId: v.id('gpsActivities'),
    userId: v.id('profiles'),
    times: v.array(v.number()),
  })
    .index('by_activity', ['activityId'])
    .index('by_user', ['userId']),

  /**
   * A recorded skate — ours (`native`) or, one day, a watch adapter's.
   *
   * Today's only writer is `gpsActivities.record`, which resolves its user through `requireProfile`
   * and is therefore covered by the finalization lock for free. **A provider-ingest writer would not
   * be**, for the same reason `activityConnections` needed its own gate: an ingest holds a bare
   * `userId` handed to it by a webhook or a poll, so nothing in the request path notices that the
   * account is mid-deletion, and the tracks stage passes over this table exactly once. An activity
   * ingested a moment later is an *unpublished* recording — the bucket D62 erases — that would
   * outlive the deletion. If you add one, gate it (`lib/activityConnections.canConnectAccount`).
   */
  gpsActivities: defineTable({
    userId: v.id('profiles'),
    provider: literals(ACTIVITY_PROVIDERS),
    providerActivityId: v.string(), // unique per provider — dedup webhook re-deliveries
    sportType: v.string(),
    startTime: v.number(), // GPS start → report.skateStartTime on convert (D44)
    // Phase 05 prep (wired Phase 08): GPS end → report.skateEndTime. `elapsedSeconds` is the
    // provider's moving/elapsed time — NON-redundant with (end − start) because it excludes
    // pauses/stops. Both optional ⇒ migration-free; no behavior now (GPS ingest is Phase 08).
    endTime: v.optional(v.number()),
    elapsedSeconds: v.optional(v.number()),
    path: v.optional(geoJson), // TRUSTED GPS track = skated extent
    waterBodyId: v.optional(v.id('waterBodies')), // resolved at ingest (D44)
    waterBodyIds: v.optional(v.array(v.id('waterBodies'))), // when a skate spans bodies
    /**
     * The named bay this skate was mostly in (A09 / D175) — the bay holding the **majority of the
     * sampled points**, the same rule `resolveTrackToBodies` uses for the body. Absent on a body with
     * no bays, or a skate that stayed in open water. Re-stamped by `subAreas.restampParent`.
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    /** Every bay the track touched, primary first — stored only when more than one (the `waterBodyIds` convention). */
    subAreaIds: v.optional(v.array(v.id('waterBodySubAreas'))),
    /**
     * Samples fell on the parent **outside every bay** — the mouth-line evidence (A09 kickoff Q4).
     * Nothing acts on it; the admin card counts it beside the redraw control, because a bay's seaward
     * edge is a judgment a skater can prove wrong by skating past it, and this is where that shows.
     */
    leftSubArea: v.optional(v.literal(true)),
    photoUrls: v.optional(v.array(v.string())),
    /**
     * The device a watch maker says recorded it (B09 §4.2), cleaned (`cleanDeviceModel`): the credit
     * every display of the skate carries (`deviceCredit`). Absent on our own recordings, imports, and
     * a delivery that named no device (credited as the brand alone).
     */
    deviceModel: v.optional(v.string()),
    promptState: literals(ACTIVITY_PROMPT_STATES),
    linkedReportId: v.optional(v.id('reports')),
    detectedAt: v.number(),
    /**
     * Another row that is the better copy of this same skate (A08 §2.4a) — a watch and an aggregator
     * both saw one session, and the ladder in core's `activityDedup.ts` picked the other one. Never
     * deleted: the record that two devices saw it is cheap, and a deletion is unrecoverable if the
     * ladder was wrong. A superseded row is skipped by the prompt sweep and the unreported-skates
     * list. A copy on a report stands before every copy that isn't, and no link ever moves (D513): a
     * report filed from a row already set aside puts that row back on its own feet, and its old winner
     * under it (`gpsActivities.standOnReport`). So a superseded row has a link only when its winner is
     * on a report too, and it draws on the aggregate-tracks layer only when that winner cannot (no
     * path, or a hidden report) — each skate once, from the copy that can. Unreachable today (one provider), stored so the rule exists
     * before the second source does.
     */
    supersededByActivityId: v.optional(v.id('gpsActivities')),
    /**
     * The prompt sweep's attempt state (D258, `lib/attempts`): failed attempts in a row at this
     * row's prompt, the last failure's class (never its message), when it was parked (or, once the
     * daily retry has tried it, last tried), when the daily retry last tried it, and the run cutoff of
     * the last failure — so a run never tries it twice. All absent on a healthy row.
     */
    promptAttempts: v.optional(v.number()),
    promptErrorClass: v.optional(v.string()),
    promptParkedAt: v.optional(v.number()),
    promptRetriedAt: v.optional(v.number()),
    promptFailedRun: v.optional(v.number()),
    /**
     * A watch maker's skate's invitation and its one evening reminder (B09 §5.1): when the reminder
     * is due (set as the invitation goes, cleared as the reminder goes or is let go), when it went
     * (never twice), and when the owner opened the report sheet from the skate (no reminder after).
     */
    reminderDueAt: v.optional(v.number()),
    remindedAt: v.optional(v.number()),
    sheetOpenedAt: v.optional(v.number()),
    /**
     * The invitation email's map of a watch skate's track (B09 §5.2), a PNG in file storage: drawn
     * when the skate is kept with its track, deleted with the skate or at its posting.
     */
    inviteMapStorageId: v.optional(v.id('_storage')),
  })
    .index('by_user', ['userId'])
    .index('by_provider_activity', ['provider', 'providerActivityId']) // unique dedup (D24)
    // The evening reminders due (B09 §5.1): `gte(reminderDueAt, now − late).lte(now)`. The field is
    // optional and the index not sparse, so the range always takes its lower bound.
    .index('by_reminder_due', ['reminderDueAt'])
    .index('by_water_body', ['waterBodyId']) // per-lake skate history + bounty eligibility (D44)
    // The `activity_detected` sweep (A08 §2.4): `eq('pending').lte(detectedAt, now − settle)`. Both
    // fields are required, so no sparse-index trap — and the sweep flips the row to `prompted`, so a
    // row leaves this range the moment it's been asked about.
    .index('by_prompt_state_detected', ['promptState', 'detectedAt'])
    // The sweep's due range, parked rows left out (D258): `eq('pending').eq(promptParkedAt,
    // undefined)` is the work, `eq('pending').gt(promptParkedAt, 0)` the parked — the field is
    // optional and the index not sparse, so the parked range always takes a lower bound.
    .index('by_prompt_parked_detected', ['promptState', 'promptParkedAt', 'detectedAt'])
    // The sweep's dedup candidates (A08 §2.4a, PR #53 review): a same-skate copy starts within
    // `ACTIVITY_DEDUP_START_WINDOW_MS` of the due row, so the read is a start-time window per due
    // row. `by_user` orders by *insertion*, and "the 50 most recently inserted" is the wrong set —
    // an already-prompted copy behind fifty later syncs fell out of it and the skate was asked
    // about twice.
    .index('by_user_start_time', ['userId', 'startTime'])
    // A watch maker's held skates by how long they have been held (B09 §4.3): the hourly expiry's
    // `eq(provider).eq(promptState).lt(detectedAt, now − 14 days)`. Every field is required, so the
    // range is honest.
    .index('by_provider_prompt_detected', ['provider', 'promptState', 'detectedAt'])
    // A watch maker's invitations due (B09 §5.1), the five-minute sweep's range: `eq(provider)
    // .eq('pending').eq(promptParkedAt, undefined).lte(detectedAt, now − settle)`. The optional field
    // is an equality, never a range bound, so the parked rows stay out.
    .index('by_provider_prompt_parked_detected', [
      'provider',
      'promptState',
      'promptParkedAt',
      'detectedAt',
    ])
    // One person's skates from one provider, newest last (B09 §4.3, §7.3): a disconnect's drop and
    // *New report*'s list read a maker's rows alone, never the person's own long recordings.
    .index('by_user_provider_start', ['userId', 'provider', 'startTime'])
    /**
     * The aggregate-tracks layer, season-scoped (A05a/D63).
     *
     * `by_water_body` orders by creation, so bounding the season after a `.take()` would be a filter
     * over the newest 200 *rows* rather than the newest 200 in-season ones: on a lake with more than
     * that in lifetime tracks, last season's would fill the window and this season's would silently
     * not draw. That is the shape of bug A01 spent a phase removing, and the fix is the same one —
     * bound it in the index.
     *
     * `startTime` rather than the linked report's `skateEndTime`, which is what the design says the
     * season is measured by. They differ by the length of one skate, and the boundary is July 1 — the
     * one week of the year no skate spans. Reading the report's field instead would mean fetching
     * every report in the window before knowing which to keep, which is the read this index exists to
     * avoid.
     */
    .index('by_water_body_start_time', ['waterBodyId', 'startTime'])
    // The admin card's mouth-line count (A09): this season's skates in one bay, take-bounded, filtered
    // to `leftSubArea` in memory. Not sparse — a bare range on `subAreaId` would match every
    // un-stamped track — so it is only ever read with an `eq()` on the bay.
    .index('by_sub_area_start_time', ['subAreaId', 'startTime']),

  waterBodies: defineTable({
    name: v.string(),
    /**
     * **Every name a publisher gave this water, including the ones that lost** (A07a).
     *
     * `name` is chosen by authority — `gnis > nhd > 3dhp > osm` — and that rule costs **463 bodies**
     * their local name. Auburn, Maine's water supply is stored as `The Basin` because that is NHD's
     * `gnis_name`, while OSM calls it `Lake Auburn`; with a search index over `name` alone, typing
     * "Lake Auburn" found nothing. The losing name was in the merge the whole time.
     *
     * **Claims, not strings, because the source is the content of the decision.** A moderator
     * choosing between the two needs to know one is a gazetteer entry and the other a mapper's free
     * text — `/admin/water/$id`'s name picker reads exactly this. A moderator's own alias is a claim
     * with `source: 'user'`, which is why there is one field here and not two.
     */
    nameClaims: v.optional(
      v.array(
        v.object({
          /** The top-ranked catalog publishing this spelling (`NAME_SOURCE_RANK`). */
          source: literals(CLAIM_SOURCES),
          value: v.string(),
          /**
           * Every catalog publishing this spelling, in rank order, `source` first (B01-7a): the merge
           * folds identical spellings, and kept only the winner's source before. Absent on a body
           * loaded before the first campaign that carries it, and on a moderator's own claim: the
           * catalog run then shows `source` alone, and nothing says the catalogs agree.
           */
          sources: v.optional(v.array(literals(CLAIM_SOURCES))),
        }),
      ),
    ),
    /**
     * **Each catalog's class for this water** (B01-3d), one per source, at most eight — stored by the
     * import from the merge's claims, which were thrown away before it: a body imported before reads
     * *not recorded* for the per-catalog lines until its next campaign, and no backfill can recover
     * them. A moderator's choice is never a claim here; it is `moderatorClass`.
     */
    classClaims: v.optional(
      v.array(
        v.object({
          source: literals(CLAIM_SOURCES),
          value: literals(WATER_BODY_CLASSES),
          /**
           * The catalog's own class token (`nhd:fcode=46600`, `osm:water=pond`), B01-7a; absent
           * before the first campaign that carries it.
           */
          token: v.optional(v.string()),
          /** That catalog's feature's area, B01-7a; absent as `token` is. */
          areaSqM: v.optional(v.number()),
        }),
      ),
    ),
    /**
     * **A moderator's class for this water** (B01-3d, `setClass`) — its own fact, outranking the
     * catalogs': `type` is set from it, and a re-import keeps it (a clear puts back `baseClass`).
     * Absent when no moderator chose.
     */
    moderatorClass: v.optional(literals(WATER_BODY_CLASSES)),
    /**
     * **The class without a moderator's** (B01-3d) — the import's ranking, written on every touch
     * even while `moderatorClass` holds `type`; on a body no import touched (a drawn one), the class
     * a moderator's first override displaced. What `type` returns to when `moderatorClass` is
     * cleared. Never the first class claim: the merge ranks the claims by its own order.
     */
    baseClass: v.optional(literals(WATER_BODY_CLASSES)),
    /**
     * **A moderator's own aliases** (B01-3d, `setAliases`) — at most 20, each at most 120 characters,
     * trimmed, de-duplicated case-insensitively against the display name and each other. Never name
     * claims (a `user` claim means a moderator picked the display name); the library row's aliases
     * and search text fold them in.
     */
    moderatorAliases: v.optional(v.array(v.string())),
    /**
     * **The towns a moderator holds this body in** (B01-3g, D266) — stable boundary keys
     * (`tiger/<GEOID>`, so a boundary reload never orphans them), at most eight. The founder's
     * determination outranks the region rule: the facts list these towns whatever the shoreline
     * measure says, and an import adds their states and never reads the body as out of region.
     * Written only by `setModeratorTowns`, its undo, and a merge (which moves them to the survivor);
     * an import, the facts computation and the drift repair never touch it.
     */
    moderatorTownKeys: v.optional(v.array(v.string())),
    /**
     * **The region rule's states, kept apart from the pins** (B01-3g) — the import's answer, so
     * `states` (the one every reader uses) is always rebuilt from the two ingredients
     * (`regionStatesFields`): clearing a pin removes exactly the state it added and nothing the rule
     * found. Written by every import and pin write; absent only on a row neither has touched since,
     * whose `states` are then wholly the rule's (`ruleStatesOf`).
     */
    regionStates: v.optional(v.array(v.string())),
    /**
     * `[name, ...aliases]` joined — **the field the search index actually covers.**
     *
     * Denormalized on every name write, never set by a client, same shape and same
     * `@skating/core`'s `searchTextFor` as `waterBodySubAreas` — **and required, like that one.**
     *
     * It shipped optional for one campaign because Convex validates existing documents on push and
     * 25,136 rows predated it; `backfillSearchText` filled them (25,049 already correct from the
     * loader, 3 written for the prune-protected rows it cannot reach) and the index then moved off
     * `name`. Required is the last step, and it is the one that matters: an optional search field is
     * a field a row can lack, and a row lacking it is **a lake search cannot reach, silently**.
     */
    searchText: v.string(),
    /**
     * What kind of water this is — **`WATER_BODY_CLASSES`, and the D109 migration is finished**.
     *
     * This was `v.union(WATER_BODY_CLASSES, LEGACY_WATER_BODY_TYPES)` for one campaign, because
     * **Convex validates existing documents on push**: narrowing before the backfill would not have
     * produced a migration, it would have produced a failed deploy on a table of 25,136 rows with the
     * new code already written and no way to run it. The order was widen → deploy → backfill →
     * narrow, and this is the last step.
     *
     * `backfillWaterBodyClasses` rewrote the final 53 rows — the prune-protected ones, which the
     * loader cannot reach by construction — and reports `unmappable: 0`. Measured on dev before
     * narrowing: every one of the 25,136 rows carries a class value.
     *
     * ⚠ **`backfillWaterBodyClasses` was deleted with this change, not left in place.** Narrowing the
     * validator makes it unreachable by construction — no row can hold a legacy value, and none can
     * be written to test it or to restore one — so keeping it would keep a migration that cannot
     * run. `LEGACY_TYPE_TO_CLASS` stays in `@skating/core`, where `isWetlandClass` still accepts
     * both spellings; a restore from a pre-D109 export would need the union widened again first,
     * which is the same four-step order this field just came through.
     */
    type: literals(WATER_BODY_CLASSES),
    source: literals(WATER_BODY_SOURCES),
    externalId: v.optional(v.string()), // OSM/NHD id when source != user
    /**
     * **Who this lake is, in each catalog that knows it** — as against `externalId`, which is who
     * we happened to import it from.
     *
     * The two are the same string today, and the split exists because that is a coincidence rather
     * than a fact. `externalId` is a *key*: `importCanonical` upserts on it and contour tiles are
     * stamped with it, so it must not move. These are *claims about identity*, and a lake can hold
     * both — most do, once reconciled.
     *
     * **`nhdId` earns its place before any NHD geometry is ever imported.** OSM carries the same lake
     * twice more often than it looks (Long Pond is `way/150404999` at 2,552 acres and
     * `relation/2602300` at 2,532; Lovell Lake, Duncan Lake, Meadow Lake and Bolster Pond are the
     * same shape), and OSM cannot see its own duplicates. NHD can: all five pairs collapse onto a
     * single `Permanent_Identifier`. So this is a reconciliation key first and an import key second.
     *
     * **Reconcile by `polygonIoU`, never by point containment.** Measured, not assumed: North Bay's
     * interior point sits inside NHD's *Moosehead Lake*, so a containment join would give a bay its
     * parent's id and make the two look like duplicates of each other — while Moosehead itself
     * matched nothing at all, because `centroid` is `pointOnFeature` and lands on the shoreline of a
     * large irregular lake (D85 amendment). Both failures are silent.
     */
    /**
     * **Our own id for this lake, minted once and never changed** (A07a / D93).
     *
     * `externalId` is doing three unrelated jobs — upsert key, tile stamp, and identity — which is
     * why changing a lake's geometry source is currently impossible without re-tiling five states.
     * This takes the identity job.
     *
     * **Opaque, and that is the point.** Not derived from `osmId`, because a key that encodes its
     * origin reads as a claim about provenance the moment the origin changes; not derived from the
     * geometry, because D92's whole purpose is to possibly change which catalog draws a lake, and
     * a bbox-derived key would move at exactly the moment identity must not. (The useful half of
     * that idea — a cheap spatial blocking key for dedup — is what `waterBodyCells` already is.)
     *
     * **Why it exists at all, given `_id` never moves.** The re-import patches in place and never
     * delete-recreates, so the Convex `_id` is stable in practice. The narrower reason is the **tile
     * stamp**: contour tiles are built offline and reference bodies by id, so a restore-from-export
     * would mint fresh `_id`s and break every tile in the basemap bucket with no error — just blank
     * lakes. Portability off Convex is the second-order version of the same thing.
     *
     * **Not the upsert key.** A minted id cannot be derived from an incoming feature, so a re-import
     * finds its row through the catalog ids below — see `resolveUpsert` in `@skating/core`, which
     * also defines what happens when two of them point at different rows.
     */
    waterBodyKey: v.optional(v.string()),
    osmId: v.optional(v.string()), // `way/<id>` / `relation/<id>`
    nhdId: v.optional(v.string()), // NHD `Permanent_Identifier`
    /**
     * 3DHP's `id3dhp` — **the third upsert key, and the one D93 named but nothing created.**
     *
     * `resolveUpsert`'s `CATALOG_ID_FIELDS` has always been `['osmId', 'nhdId', 'threeDhpId']`, so
     * without this field a third of the upsert lookup could not be performed and a 3DHP-only feature
     * had no way to find the row it already was.
     *
     * **It is a monitor's key, not a geometry one.** D92 measured 3DHP against NHD over 7,878 lakes
     * and found the same data — 68% byte-identical, the rest float round-trip through Albers — so
     * 3DHP earns its place as the tripwire for the year elevation-derived hydrography actually
     * reaches the Northeast, and that tripwire cannot ask "did this feature change" without an id.
     */
    threeDhpId: v.optional(v.string()),
    /**
     * GNIS Feature ID — **deliberately not an upsert key**, and the comment matters more than the
     * field.
     *
     * It is the one identifier all three catalogs share, which makes it the cheapest exact-match
     * bridge between them and an excellent *candidate generator* for reconciliation. It is a terrible
     * identity: GNIS names **places**, and a catalog may split one place into several features.
     * Measured against the archives, **92 GNIS ids resolve to more than one NHD body** (0.8% of
     * 10,984). Upserting on it would merge those lakes.
     *
     * So it is stored to propose, never to decide — see `GNIS_IS_NOT_AN_UPSERT_KEY` in
     * `@skating/core/bodyIdentity.ts`, which exists to make that refusal greppable.
     */
    gnisId: v.optional(v.string()),
    /**
     * Whose polygon `polygon` actually is — which `source` conflates with where the row came from.
     *
     * Separate so the two can diverge per lake without a migration: a body imported from OSM whose
     * geometry we later take from NHD (Beau Lake, absent from OSM's Maine extract because Geofabrik
     * clips the Québec half) keeps its OSM identity and access layer while drawing from NHD.
     * Absent means "the same as `source`", which is true of every row imported so far.
     */
    geometrySource: v.optional(literals(GEOMETRY_SOURCES)),
    /**
     * The area the **admission decision** was made on, before simplification (A07a audit).
     *
     * `surfaceAreaSqM` is measured from the polygon we store, because that is what we draw. The D91
     * floor is applied to the *source* geometry, because that is the more accurate measure. The two
     * differ by well under a percent — and that was enough to be a live defect: `pruneBelowAreaFloor`
     * reads the stored number, so a body admitted at 1.0001 acres and stored at 0.9999 was **added by
     * every import and deleted by every prune, forever**, with nothing to show for it but a row count
     * that never settled.
     *
     * The rule that osm.ts's floor comment states — *"two copies would drift into a prune that
     * deletes what the next import re-adds"* — was being broken not by two copies of the rule but by
     * two copies of the *input*. This is the one the rule was decided on; the prune prefers it and
     * falls back to `surfaceAreaSqM` for rows written before it existed.
     */
    sourceAreaSqM: v.optional(v.number()),
    /**
     * What share of this body's outline lies inside our five states, in `[0, 1]` (A07a audit).
     *
     * The region clip is deliberately generous: **one** in-region vertex admits the whole polygon,
     * which is what keeps Beau Lake — 1,875 acres, most of them in Québec, and the fixture this phase
     * is named for. The cost of that generosity is that the corpus also holds bodies that are mostly
     * somewhere else, at their full area, feeding the D85 deciles and every "lakes in Vermont" count,
     * with nothing on the row saying so.
     *
     * **Recorded, not acted on.** It is the number a future rule would be set against, and measuring
     * before deciding is the same discipline D96's wetland call used.
     */
    inRegionFraction: v.optional(v.number()),
    /**
     * How well corroborated each attribute is (D110): `high` · `medium` · `low` · `none`.
     *
     * `high` means two **independent** catalogs agree (NHD and 3DHP count as one — 3DHP
     * re-publishes NHD, zero area disagreements ≥ 0.1% over 7,878 lakes). `medium` is one
     * uncontested claim. `low` is a genuine conflict a precedence rule broke. `none` is silence.
     *
     * **Stored because it was computed and thrown away.** `@skating/core`'s `confidence.ts` is a
     * fully tested module whose entire output existed as three lines of terminal text in a merge run
     * that had already ended — so a 1,388-body review queue could never be opened by anyone, and the
     * per-attribute design that makes the queue workable had no consumer at all.
     */
    confidence: v.optional(
      v.object({
        name: literals(CONFIDENCE_LEVELS),
        polygon: literals(CONFIDENCE_LEVELS),
        cls: literals(CONFIDENCE_LEVELS),
      }),
    ),
    /**
     * Why this body wants a human before it ships (D110).
     *
     * Distinct from `confidence` because two of the four are **structural rather than evidential**:
     * `bay-without-parent` is a bay with nothing to be an arm of (Half Moon Cove: 330 acres, named
     * "Cove", and a wetland), and `same-source-duplicate` is one merge group holding two features
     * from one catalog — which means our matching chained two lakes, or OSM carries a duplicate it
     * cannot see. Neither is a confidence score and neither may merge unattended.
     *
     * Absent is the normal case: a low-confidence *polygon* deliberately does not queue anyone, since
     * nobody can adjudicate "these outlines differ by 20%" by eye — that is D92's job, not a person's.
     */
    reviewReasons: v.optional(v.array(literals(REVIEW_REASONS))),
    /**
     * The one reason this body is filed under — **stored because an array cannot be indexed** (A07a).
     *
     * `reviewReasons` is what a moderator reads; this is what `reviewQueueCounts` ranges over.
     * Convex has no index over array membership, and the alternative is scanning 25,136 rows to find
     * ~2,000 — the read-cap failure A01 exists to have ended. Derived by `primaryReviewReason`, so a
     * body that is both a duplicate and a name conflict is filed as the duplicate: the one a skater
     * can see going wrong.
     *
     * Absent for a body with nothing to review, which is most of them, and which is what keeps the
     * index small enough to page prominence-first.
     */
    reviewReason: v.optional(literals(REVIEW_REASONS)),
    /**
     * The intake questions a moderator settled (B01-7a), each with the evidence it was settled on
     * (core's `reviewEvidence`): the import drops an incoming reason whose evidence is unchanged and
     * asks again when it changed (D306). At most one entry per reason.
     *
     * `keptName`: a name conflict settled by *Keep* records the spelling it kept, since a Keep writes
     * no `user` claim. While the settle holds, the import leaves that spelling shown even when the
     * catalogs' ranking now prefers another of the same spellings; an undo of the Keep, or the
     * question asked again, drops the entry and the protection with it. Absent on every other entry.
     * `keptClass`: its twin for a class conflict settled by *Keep* (a Keep writes no moderator's
     * class), so a campaign whose ranking moves while the claims stay the same leaves the kept class
     * shown (`honorSettled`). Absent on every entry before it, and on every other.
     */
    reviewSettled: v.optional(
      v.array(
        v.object({
          reason: literals(REVIEW_REASONS),
          evidence: v.string(),
          at: v.number(),
          actionId: v.id('moderationActions'),
          keptName: v.optional(v.string()),
          keptClass: v.optional(literals(WATER_BODY_CLASSES)),
        }),
      ),
    ),
    /**
     * The catalogs that refused this water outright while another classed it (B01-7a): the
     * catalog's own token (`osm:natural=water`, `nhd:fcode=39004`) and that feature's area. Stored
     * by the import from the merge, which kept them only in its run stats before. Absent on every
     * body loaded before the first campaign that carries them: *not recorded*, never *none*.
     * At most eight, as the class claims. Stored from 7a so the next campaign records them; 7b's
     * Contested lane reads them (D307).
     */
    classRefusals: v.optional(
      v.array(
        v.object({
          source: literals(CLAIM_SOURCES),
          token: v.string(),
          areaSqM: v.optional(v.number()),
          // Why it was refused (B01-7b, D330): `catalog`, the catalog's own class; `name`, our name
          // rule refused the catalog's copy for `word` (`pit`, `brook`, at most 32 characters) while
          // the catalog was silent, so `token` is its plain tag. Absent: stored before B01-7b.
          basis: v.optional(v.union(v.literal('catalog'), v.literal('name'))),
          word: v.optional(v.string()),
        }),
      ),
    ),
    /**
     * The catalog features the merge folded into this body as one catalog's duplicates (D136's
     * same-source lane): each one's catalog, id and area, so a `same-source-duplicate` row can say
     * what was folded in — the absorbed feature leaves no other trace on the row. Written by the
     * import from the first campaign that carries it (B01-7a stores the field; 7b's Duplicates lane
     * reads it). `[]` is *none*, recorded — the merge emits the list for every body it keeps, so a
     * body that stops absorbing loses its stale list. Absent on every body loaded before: *not
     * recorded*, never *none*. Bounded by the producer, as the class claims are.
     */
    absorbedFeatures: v.optional(
      v.array(
        v.object({
          source: literals(CLAIM_SOURCES),
          externalId: v.string(),
          areaSqM: v.number(),
        }),
      ),
    ),
    /**
     * The merge's overlap partners, as catalog ids (B01-7b, D320): each other kept body whose outline
     * the merge's sweep found over this one, by the ids that body carries, so the half that loads
     * second finds the first (`lookupByCatalogIds`). Written by the import from the first campaign
     * that carries it, and once by the partner backfill from the last campaign's own merge output.
     * `[]` is *none*, recorded; absent: *not recorded* (a body loaded before). Bounded by the merge's
     * group cap.
     */
    duplicateOf: v.optional(
      v.array(
        v.object({
          osmId: v.optional(v.string()),
          nhdId: v.optional(v.string()),
          threeDhpId: v.optional(v.string()),
        }),
      ),
    ),
    /**
     * An orphan bay's best holders by share of its area (B01-7b, D322): at most three, measured in
     * Convex by a job (`corpusTaskJobs:measureBay`) with core's `coveredFraction`, never inside an
     * import batch; `offMeters` where a holder only touches it. Absent: not measured yet (the task
     * reads `notRecorded`). Written only through `lib/corpusTasks`.
     */
    bayHolders: v.optional(
      v.array(
        v.object({
          waterBodyId: v.id('waterBodies'),
          share: v.number(),
          offMeters: v.optional(v.number()),
        }),
      ),
    ),
    /**
     * The outline fingerprint `bayHolders` was measured against (its bbox and area, rounded); a
     * different fingerprint means the outline moved, and the job measures again.
     */
    bayHoldersFor: v.optional(v.string()),
    /**
     * The last import campaign that **re-affirmed** this body — campaign membership (A07a step 6).
     *
     * `importCanonical` upserts and never deletes, so after a re-import the corpus is the *union* of
     * the new master list and whatever was there before. Neither set contains the other (18,383
     * stored against 27,074 merged), and every stored body the current rules now refuse — a vetoed
     * Great Lake, an out-of-region row, an unnamed wetland under the 50-acre bar that was imported
     * before D96 settled — survives forever, because `pruneBelowAreaFloor` can only see area and
     * `pruneOutsideCoverage` only sees polygons handed to it.
     *
     * A stamp makes "was this body in the list?" a fact on the row rather than a rule re-derived by a
     * second pass — and a second copy of the rules is precisely how a prune and an import come to
     * disagree at the edges. See `pruneNotInCampaign`.
     */
    lastCampaignId: v.optional(v.string()),
    /**
     * **This body is in the corpus because somebody asked for it** — not because it cleared the D91
     * area floor (A07b).
     *
     * A statement about **membership**, and deliberately nothing else. Not `curatedBoost`, which is a
     * A06c §4.2 *display* lever that gets tuned — the moment someone re-weighted prominence they would be
     * silently changing what survives a prune, which is `externalId` doing three jobs all over again.
     * And not "has this been skated?", even though that signal is durable (D62's second amendment
     * keeps published observations forever, redacting only what a person typed) and is already
     * honored by the prune's attachment check.
     *
     * **Use cannot protect the moment that matters.** At the instant a body is admitted there is no
     * report and no track, because the whole point is that someone is asking for a lake they *want*
     * to skate. Protect it only by use and the next prune deletes it before anyone can use it — the
     * feature would eat its own output.
     *
     * Read through `belongsInCorpus` (`@skating/core`), never directly, so the prune and the
     * enrichment passes cannot drift apart again. Clearing it back to `false`/absent is a moderator
     * reversing the decision, and must work.
     */
    includedByRequest: v.optional(v.boolean()),
    // Admin regions (2-letter US state codes) the body falls in, unioned from the per-state ETL
    // extracts at import — a border-spanning body (Lake Champlain) appears in multiple state
    // extracts and accumulates e.g. ["NY","VT"]. Powers the search-result location label +
    // curatedBoost disambiguation (Phase 02b). Optional ⇒ migration-free.
    states: v.optional(v.array(v.string())),
    polygon: geoJson, // Polygon / MultiPolygon (rivers: the reach/segment)
    bbox, // prefilter index
    /**
     * The on-water **representative point** (D48) — display, distance and the town stamp.
     *
     * **Renamed from `centroid`, because it never was one** (founder call, 2026-08-02). It comes
     * from Turf's `pointOnFeature`, which returns the bbox center when that lands inside the polygon
     * and a point on the **boundary** when it does not — so on a curved or narrow lake it sits on
     * the shoreline. Lake Willoughby's is ring vertex 199.
     *
     * **That behavior is correct and must not be "fixed" into a true centroid.** The area centroid
     * of a crescent lake is on the headland in the middle, i.e. on land — which breaks the on-water
     * guarantee every consumer here relies on. A06b already paid for this lesson: a hand-rolled
     * centroid join missed 4 of 6 real Maine lakes (`scripts/bathymetry/src/join.ts`). The name was
     * the bug, not the maths.
     *
     * Need a point genuinely *inside* the water — ray casting, DEM or weather sampling? Use
     * `interiorPoint`.
     */
    representativePoint: v.optional(latLng),
    /**
     * @deprecated Renamed to `representativePoint`. **Stage 2 of that rename is deferred, not
     * forgotten — see `07-roadmap.md` → "N8b — Finish the `centroid` → `representativePoint`
     * rename".**
     *
     * ✅ **The data half is done** (2026-08-10): `backfillRepresentativePoint` ran across all three
     * tables — `waterBodies` 24,961, `adminAreas` 2,546, `waterBodySubAreas` 126 with nine filled —
     * so every row carries `representativePoint` and nothing is blocked on a pass. What remains is a
     * code sweep: migrate the ~100 read sites, make `representativePoint` required, drop this field,
     * remove the double-write.
     *
     * ⚠️ **Until then, three field names describe two points, and that is a live trap rather than
     * cosmetic debt.** `representativePoint` *is* this field (byte-identical); `interiorPoint` is the
     * genuinely different, strictly-interior one. A06c's Workstream 2 was written against `centroid`
     * and would have opened Windy 30 km off Lake Champlain — a shoreline coordinate is a perfectly
     * valid coordinate, so nothing downstream catches it. **If you want a point in the water, you
     * want `interiorPoint`.**
     */
    centroid: latLng, // on-water representative point (D48); display + distance, not lookup
    // Weather sampling escape hatch (Phase 10 / D56 §5). Weather doesn't vary below Open-Meteo's grid
    // (~2–25 km), so **every body samples at its centroid by default** — town/county is the wrong
    // abstraction. Only the few genuinely multi-cell giants (Champlain ~200 km) need more: an admin sets
    // a handful of points spaced at grid resolution here, and a hazard/report picks its nearest. Absent /
    // empty ⇒ `[centroid]`. Populated via the Phase 07 admin surface; no auto-population in v1.
    weatherSamplePoints: v.optional(v.array(latLng)),
    /**
     * A point genuinely **inside** the water (A06c / `@skating/core`'s `fetchOrigin`), computed at
     * canonical import from the source geometry.
     *
     * **It exists because `centroid` above is not a centroid.** That field is Turf's
     * `pointOnFeature`, which returns the bbox center when it lands inside the polygon and a point
     * on the **boundary** when it doesn't — true of any curved or narrow lake. Lake Willoughby's
     * `centroid` is ring vertex 199; Lake Champlain's sits **30.7 km** from mid-lake.
     *
     * **`centroid` is deliberately left as it is**, because a shoreline-ish point is right or
     * better for every consumer it has: drive-time bands (`notifications.ts`, `reports.ts` — you
     * drive to a shore, not to mid-lake) and the town/state stamp a pin-less report inherits. The
     * one consumer it hurt is **weather sampling**, where Open-Meteo's 2–25 km grid makes
     * Champlain's offset one to several cells wrong on an input to the D56 decay math — so
     * `lib/sampling.ts` prefers this field and falls back to `centroid`.
     *
     * Optional ⇒ migration-free; absent on any body not yet re-imported, which is the fallback's
     * whole job.
     */
    interiorPoint: v.optional(latLng),
    surfaceAreaSqM: v.optional(v.number()),
    // ── Derived shape stats (A06c Workstream 1 / D85) ───────────────────────────────────────────
    // Measured in the ETL transform on the **full-resolution OSM geometry, before `simplify()`** —
    // never on the polygon stored above. Perimeter is resolution-dependent (the coastline paradox),
    // our stored copy is simplified to ~5 m and Champlain is coarsened past that to fit the D48
    // array cap, so measuring what we store under-reports systematically and worst on exactly the
    // big crenellated lakes where the number is most interesting. The stored polygon exists for
    // drawing; these exist for describing. All computed by `@skating/core`'s `lakeGeometry.ts`.
    //
    // No index on any of them: like depth, they are only ever read with a body already in hand.
    // All optional ⇒ migration-free, and `importCanonical` patches an explicit field list.
    /** Total shoreline in meters, **including island rings** — the conventional definition, and
     *  what HydroLAKES' `Shore_len` measures, so D85's free cross-check compares like with like.
     *  Never authoritative (D3): OSM's shoreline is a tracing by many hands. */
    shorelineM: v.optional(v.number()),
    /** Longer side of the minimum-area bounding rectangle, in meters. NOT the hull diameter — see
     *  `lakeAxes`, which documents why the plan's stated method reported 2× the true width. */
    longAxisM: v.optional(v.number()),
    /** The long axis's bearing in `[0, 180)`, clockwise from north. Undirected: an axis has no head. */
    longAxisBearingDeg: v.optional(v.number()),
    /** Shorter side of the same rectangle. With `longAxisM` this is the "about 5 × 1 miles" line. */
    shortAxisM: v.optional(v.number()),
    /** Wind fetch in meters at 16 compass bearings, **indexed by the direction wind blows FROM** —
     *  so the drawer reads `fetchProfileM[fetchBucketFor(windDirection)]` with no arithmetic.
     *  Precomputed because the read-time alternative is geometry on every drawer open. */
    fetchProfileM: v.optional(v.array(v.number())),
    /**
     * Winter (Dec–Mar) wind-frequency rose, 16 sectors summing to 1, indexed by the direction wind
     * blows **from** — the same sectors as `fetchProfileM`, so the two multiply elementwise.
     *
     * **Fetch alone names the wrong direction, which is why this exists.** A direction with five
     * miles of open water that wind never blows from is not an exposed shore. Measured for Lake
     * Willoughby (NREL WTK 2 km, Dec–Mar): a strongly bimodal rose along its NNW–SSE trough — 19.4%
     * SE, 16.1% SSE, 18.6% NW — with the E/NE quadrant blocked by the ridges. That is terrain
     * channeling, and it is invisible to the geometry.
     *
     * Consumed as `frequency × fetch` (`@skating/core`'s `mostExposedSector`). Absent ⇒ the caption
     * says nothing about wind at all, deliberately: falling back to longest-fetch is the claim this
     * field was added to stop making.
     */
    windRose: v.optional(v.array(v.number())),
    /**
     * `v.literal` rather than `literals(WIND_ROSE_SOURCES)` because the helper requires two or more
     * members and there is exactly one source. The field exists anyway, on the D3/D68 principle
     * that a modeled number carries its provenance: if a second downscaling is ever added, every
     * already-stored rose stays attributable instead of becoming ambiguous.
     */
    windRoseSource: v.optional(v.literal(WIND_ROSE_SOURCES[0])),
    /**
     * **Sustained wind — the speed question the rose cannot answer** (A07a-3).
     *
     * `windRose` is sixteen frequencies: which way the wind comes from, and nothing about how hard
     * it blows. The two wind hazards on a lake are different questions — pressure ridges are a
     * *fetch* problem (frequency × fetch, gated at `MIN_FETCH_CLAUSE_M`), and wind holes are a
     * *speed* problem with no comparable fetch minimum (founder, 2026-08-02).
     *
     * The WTK fetch had been requesting `windspeed_10m` on every one of its 5,225 requests and
     * reading only `winddirection_10m`. These three fields are what it should have been storing.
     *
     * **Counts, not frequencies, deliberately** — the opposite of `windRose`. The question a reader
     * asks is a threshold on an absolute number of hours, so storing frequencies would force every
     * consumer to multiply back through the sample, and the cells do not all carry the same sample.
     *
     * All three travel together or not at all: counts without `sampledWindHours` cannot become a
     * rate, and counts without `strongWindMinMps` cannot be compared across a corpus that has been
     * re-derived at a different bar — which `derive --min-mps` makes routine. Read through
     * `windHoleSectors` (`@skating/core`), never directly.
     */
    /** Winter hours at or above `strongWindMinMps`, by the same 16 sectors as `windRose`. */
    strongWindHours: v.optional(v.array(v.number())),
    /** Total winter hours the counts were accumulated from — the honest denominator. */
    sampledWindHours: v.optional(v.number()),
    /** The m/s bar those counts were taken at, so a mixed-threshold corpus is detectable. */
    strongWindMinMps: v.optional(v.number()),
    /**
     * Mean winter wind speed in m/s per sector — **how hard it blows from a direction**, where
     * `strongWindHours` is how *often* it blows hard from one. The wind-exposure chart needs both:
     * the rose sets the shape, this sets the arrows.
     *
     * **`null` per sector, never `0`, where no hour there had a readable speed.** Zero is a real
     * wind speed, and a glyph sized on it would draw "dead calm from the north" identically to "we
     * have no reading from the north". Only one of those is a measurement.
     *
     * Its denominator is hours with a *readable speed*, not `windRose`'s hours — `accumulateCsv`
     * deliberately keeps an hour whose direction parses and whose speed does not, so the two
     * counts genuinely differ. Absent entirely when no sector had a reading.
     */
    meanWindMps: v.optional(v.array(v.union(v.number(), v.null()))),
    // Lake depth (A06a / D68). Best-available value plus **per-measurement** provenance: mean and max
    // routinely come from different rungs of the ladder (LAGOS-US holds 17,675 maxima against 6,137
    // means), so one `depthSource` could not honestly describe both. The ladder itself lives in
    // `@skating/core`'s `lakeDepth.ts` — `operator` beats every automated source and the depth loader
    // refuses to overwrite it; the rest is `state_agency` → `lagos_us` → HydroLAKES (split on `Vol_src`,
    // reported above modeled) → `globathy` → `osm_tag`.
    //
    // No index: depth is only ever read with a body already in hand (the decay cron has the row, so does
    // the drawer and the editor), and nothing selects *by* depth.
    //
    // Two consumers. The decay model reads shallowness as one bit (D69, via `isShallowBody` — depth OR a
    // `shallow_early_thaw` `bodyFeature`), and the clients show both numbers to skaters framed by
    // their source: measured reads plainly, modeled reads as an estimate (D3 — a 90 m-DEM guess must not
    // look like a depth-sounder transect). All optional ⇒ migration-free, and because `importCanonical`
    // patches an explicit field list, depth survives a canonical re-import untouched.
    meanDepthM: v.optional(v.number()),
    maxDepthM: v.optional(v.number()),
    meanDepthSource: v.optional(literals(DEPTH_SOURCES)),
    maxDepthSource: v.optional(literals(DEPTH_SOURCES)),
    // Free-text evidence behind an `operator` depth (D68 amendment, founder call): which agency, which
    // chart, which year. **Public** — it replaces the `operator` rung's own label in the skater-facing
    // caption, because "entered by a moderator" is attribution in name only and "NH Fish & Game, 1998
    // chart" is the thing that makes a hand-entered number checkable.
    //
    // One note per body rather than per measurement, unlike the sources themselves: a moderator reading a
    // chart gets both numbers off the same one, and free text absorbs the rare split ("mean from the 1998
    // chart, max from the 2015 DEC survey") without a second field nobody fills. Cleared when no
    // operator-sourced depth remains, so a note can never outlive the claim it substantiates.
    depthSourceNote: v.optional(v.string()),
    /**
     * **Every source's depth offer, not only the winner's** (B01-3d) — one per (measure, source), a
     * plausible value only, written by the depth ladder as it considers each offer; what the Water
     * tab lists as choices. Absent on a body whose depths loaded before it (the stored winner is then
     * the one choice known).
     */
    depthCandidates: v.optional(
      v.array(
        v.object({
          measure: literals(['mean', 'max']),
          source: literals(DEPTH_SOURCES),
          valueM: v.number(),
        }),
      ),
    ),
    /**
     * **A moderator's choice of depth source, per measure** (B01-3d, `chooseDepthSource`) — the
     * ladder then keeps that source's value for the measure (refreshed when the source re-offers it)
     * instead of the best-ranked one. Absent: the ladder decides.
     */
    depthChoice: v.optional(
      v.object({
        mean: v.optional(literals(DEPTH_SOURCES)),
        max: v.optional(literals(DEPTH_SOURCES)),
      }),
    ),
    // Lake **surface elevation** (A06c §1.1) — a real freeze-ORDER signal: a 1,700 ft pond in the
    // Greens is skateable weeks before a valley lake twenty minutes away. One source, not a ladder
    // (see `@skating/core`'s `elevation.ts` for why depth needed five rungs and this needs one),
    // but D68's precedence discipline carries across unchanged: an `operator` value wins and the
    // loader refuses to overwrite it.
    //
    // Sampled at `interiorPoint` rather than `centroid`, because a DEM read taken on a bank is
    // biased upward by the bank. Accurate to ~5% on three of four spot-checked lakes and 20 m high
    // on the fourth — fine for freeze order, which is a hundreds-of-feet question, and the reason
    // the copy must never imply two lakes' elevations are comparable at tens of feet.
    //
    // No index: read only with a body already in hand. Optional ⇒ migration-free, and survives a
    // canonical re-import because `importCanonical` patches an explicit field list.
    elevationM: v.optional(v.number()),
    elevationSource: v.optional(literals(ELEVATION_SOURCES)),
    /**
     * The source raster's ground sample distance in meters, and its 3DEP raster id (D104).
     *
     * **Both exist so a coarse reading can be found again.** 3DEP's coverage improves — a lake
     * stamped from a 30 m raster today may be re-stampable from 1 m LiDAR next year — and without
     * these two fields the only way to find those rows is to re-fetch the whole corpus and diff it.
     * On the 2026-08-08 archive the split is **24,601 at 1 m · 157 at 3 m · 284 at 10 m · 2 at
     * 30 m**, so the cohort worth revisiting is 443 bodies rather than 25,044.
     *
     * Absent on every `dem_glo90` row, which is correct: GLO-90 is one global raster at one
     * resolution and had neither number to give. Absent on an `operator` value for the same reason.
     */
    elevationResolutionM: v.optional(v.number()),
    elevationRasterId: v.optional(v.number()),
    // Zoom-scored display prominence (D49). `displayScore` = normalize(log area) + `curatedBoost`;
    // `minVisibleZoom` is its integer bucket, ALSO denormalized onto `waterBodyCells` so
    // `listInViewport` filters `minVisibleZoom <= zoom` in-query. All optional ⇒ migration-free;
    // computed on import/create/setCuratedBoost. `curatedBoost` is admin-set (D49), preserved on
    // re-import like the other curation fields.
    displayScore: v.optional(v.number()),
    curatedBoost: v.optional(v.number()),
    minVisibleZoom: v.optional(v.number()),
    /**
     * Whether this body offers the Copernicus satellite link (A06e Workstream 4, D70/D75).
     *
     * **`auto` is the value nearly every row holds, and it is not stored** — absent means `auto`,
     * resolved against `surfaceAreaSqM` by `satelliteImageryAvailable` in `@skating/core`. What gets
     * written here is only ever *an operator disagreeing with that derivation*, which is the same
     * shape as `approachKindOverride`: never persist a derivation, always persist the exception.
     *
     * **Per-row data on purpose, so a correction needs no redeploy.** The Phase 07 posture is
     * "constants stay in code" — that governs `SATELLITE_MIN_AREA_SQM`, the threshold. The exception
     * to a threshold is a fact about one lake, and facts about lakes live in rows.
     *
     * Preserved across re-import like `curatedBoost`: an operator's judgment must survive an ETL run.
     */
    satelliteImagery: v.optional(literals(SATELLITE_IMAGERY_MODES)),
    /**
     * Operator-entered reference links (A06c Workstream §2.7) — the phase's **only** stored link.
     *
     * Every other link in the drawer is derived at render time from `(interiorPoint, name, states)`
     * and stored nowhere (P2/D71), because a derivable string stored 24,953 times is 24,953 strings
     * to migrate when a provider changes its query params. A lake association's URL is the one thing
     * no algorithm produces from a lake's name, so it is the exception that proves the rule.
     *
     * **Expect this on tens of bodies, not thousands**, and that is the correct outcome rather than
     * a coverage gap. Preserved across re-import for free: `importCanonical` patches named fields
     * only, and it does not name this one — the same way `curatedBoost` survives.
     */
    referenceLinks: v.optional(v.array(v.object({ label: v.string(), url: v.string() }))),
    /**
     * What the sign says (A06e) — the posted seasonal window and daily hours for being on the ice.
     *
     * **This is not an `accessAlert`, and the difference is the whole design.** An alert is a decaying
     * community claim: 30-day TTL, hard-expired at the season boundary, resolved by two votes. Run
     * Tomhannock Reservoir's *"January 1 - March 15, daylight hours only"* through that lifecycle and
     * it is silently deleted every July — silently, because expiring is what alerts are *supposed* to
     * do. A posted rule is a standing legal fact, so it is a moderator-written attribute with an audit
     * row behind it, and nothing expires it.
     *
     * **A body's rule governs the ice, not the way in.** The identical field on `putIns` and
     * `parkingAreas` governs those, and the three are never merged — see `@skating/core/postedAccess`.
     *
     * Optional ⇒ migration-free, and preserved across re-import for free: `importCanonical` patches a
     * named field list and does not name this one, the same way `curatedBoost` survives.
     */
    postedAccess: v.optional(postedAccess),
    /**
     * A moderator's ruling on whether this body can be lawfully reached at all (A06f).
     *
     * **Three states, and absence is one of them**: no ruling, `none` (no lawful way in — the body
     * dims to half opacity and drops ~2 zoom levels), and `open` (reviewed, there *is* public access).
     * One field rather than two booleans, because both are the same moderator answering the same
     * question and a pair would make "both set" representable.
     *
     * `open` renders nothing on the map. It exists to stop a settled body being reported over and
     * over: while it stands, a `no_public_access` flag must carry a note saying what changed. That is
     * why the verdict is **dated** — an undated ruling could only ever be final, and land changes
     * hands.
     *
     * **Separate from `postedAccess` on purpose.** That field's contract is that it annotates and
     * never suppresses; this one dims and demotes, which is suppression, and a suppression needs its
     * own field and its own argument rather than riding along beside a posted sign.
     *
     * ⚠ The demotion is *derived* into `displayScore`/`minVisibleZoom`, so every site that re-scores
     * an existing body must read this field — including `importCanonical`, which otherwise preserves
     * the verdict while silently restoring the body's original zoom. See `scoreFields`.
     */
    publicAccess: v.optional(
      v.object({
        verdict: literals(PUBLIC_ACCESS_VERDICTS),
        decidedAt: v.number(),
        decidedByUserId: v.id('profiles'),
        note: v.optional(v.string()),
      }),
    ),
    /**
     * The map summary card's denormalized counts (A06c Workstream 5).
     *
     * **Denormalized on write, not aggregated on read.** A01 changed the argument for this rather
     * than against it: a viewport read is now bounded (the ladder grid replaced the geospatial
     * component), so aggregating per read is no longer a crash risk — just a cost proportional to
     * bodies × reports on every map pan. The denormalized shape still wins, and now it wins on cost
     * rather than on survival.
     *
     * **Absent means no card, and that is the whole of E3.** A body with no recent activity carries
     * no summary and draws nothing — not an empty card. That retires the old "wait for report
     * density" deferral by design rather than by waiting: the feature is correct at any density,
     * showing up only on the lakes people are actually using.
     *
     * Window- and season-scoped, so `lib/bodySummary.ts` recomputes rather than increments — a
     * report aging out of the window has no write to hang a decrement on, and the D86 mean cannot
     * be maintained incrementally at all.
     */
    summary: v.optional(
      v.object({
        recentReportCount: v.number(),
        topHazardTypes: v.array(v.string()),
        latestReportAt: v.optional(v.number()),
        // Filled dots out of 4 (D86). Absent below the 3-report quorum — deliberately NOT zero,
        // because one person's opinion rendered as a consensus mark is this feature's worst
        // failure mode and it fails silently.
        qualityDots: v.optional(v.number()),
        qualityCount: v.optional(v.number()),
        updatedAt: v.number(),
      }),
    ),
    /**
     * The **easiest** known way onto this body (A06d / D144) — denormalized from its put-ins.
     *
     * Stamped by the access join and the operator mutations, never by hand. It exists so the map
     * summary card and the feed card can render the Hike-In chip off the body row they already hold,
     * rather than issuing a per-body access query on surfaces that draw hundreds of bodies at once —
     * the `listInViewport` lesson applied before it can bite.
     *
     * **Deliberately not part of `summary`.** That object is activity-scoped and absent on a body with
     * no recent reports, so a hike-in pond nobody has skated yet would carry no chip — which is
     * exactly the lake the warning is for. Access is a static property of the place, so it is a
     * column.
     *
     * The *easiest*, not the hardest: a lake with a drive-up ramp and a remote hike-in launch is not a
     * hike-in lake, because the trip a skater will actually make is the easy one.
     */
    accessKind: v.optional(literals(APPROACH_KINDS)),
    createdByUserId: v.optional(v.id('profiles')), // when source == user
    reviewStatus: v.optional(literals(REVIEW_STATUSES)), // source==user only (D37)
    dedupStatus: literals(DEDUP_STATUSES), // default clean (D36)
    mergedIntoId: v.optional(v.id('waterBodies')), // reads follow the survivor (D36)
    /**
     * An unmerge still running on this body, as loser or survivor (B01-5d, R10-A): its
     * `unmerge_waterbody` row, set on both bodies by the unmerge's first transaction and cleared on
     * both when it is done. While set, neither body takes a merge (`lib/unmergeState`). Optional, no
     * backfill: absent reads as no unmerge running.
     */
    unmergeActionId: v.optional(v.id('moderationActions')),
    duplicateCandidateIds: v.optional(v.array(v.id('waterBodies'))),
    /**
     * Why each partner in `duplicateCandidateIds` was flagged, and the overlap measured then (B01-7b,
     * D320): written beside the candidates by every flagging path — a skater's drawing over a body
     * (`create-overlap`, D36), a shared catalog id (`catalog-id`), the A07a reconciliation, the
     * merge's sweep (`import-overlap`, with its IoU) — so no list read or import clips a polygon to
     * rank a pair. At most one entry a partner (`DEDUP_GROUP_CAP`). Absent on a flag written before.
     */
    dedupEvidence: v.optional(
      v.array(
        v.object({
          otherId: v.id('waterBodies'),
          reason: literals(DEDUP_REASONS),
          iou: v.optional(v.number()),
        }),
      ),
    ),
    /**
     * Soft-delist (D48); reversible, cleared on restore.
     *
     * **A removed body is still cell-indexed** (A07b, founder call 2026-09-16): it draws at the dormant
     * rung — zoomed right in, dimmed, with the removal reason in the drawer — and is resolvable by
     * coordinate, so a landowner skating their own taken-down pond attaches to *this* row rather than
     * minting a fresh public one. It is on no push surface and not in search. `standingOf` reads it
     * as `removed`; `isListed` no longer reads it at all.
     */
    removedAt: v.optional(v.number()),
    removedByUserId: v.optional(v.id('profiles')), // the admin who removed it (D48)
    removalReason: v.optional(literals(REMOVAL_REASONS)), // why it was delisted (D48)
    /**
     * **Dormant: in the corpus, on no push surface** (A07b) — the field for the standings no other
     * field expresses. Read only through `standingOf` (`@skating/core`), which ranks it below a
     * removal and a `none` access ruling; never written directly — every transition goes through
     * `lib/standing.ts` so the re-score, the cell rows, the sub-areas and the audit row move together.
     *
     * `reason` is `DORMANCY_REASONS`: `inactive` (the season cron / the seed — nobody has been here
     * in `INACTIVE_SEASONS`), `not_in_campaign` (the prunes — the admission rules refuse it now, and
     * demoting is what they do instead of deleting), or `moderator` (a person, with a `note` the
     * skater sees). Absent ⇒ not dormant on this field's account.
     */
    dormant: v.optional(
      v.object({
        since: v.number(),
        reason: literals(DORMANCY_REASONS),
        byUserId: v.optional(v.id('profiles')),
        note: v.optional(v.string()),
      }),
    ),
    /**
     * When this body last became active — by evidence, a moderator, a restore or an admitted request
     * (A07b). The admin standing page lists recent activations so a machine's re-activation is seen
     * by a person, and the ETL enrichment passes use it to find bodies that came back after their
     * last run. Absent on a body that has been active since import.
     */
    activatedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_dedup_status', ['dedupStatus']) // dedup review queue (D36)
    .index('by_review_status', ['reviewStatus']) // user-body approval queue (D37)
    .index('by_external_id', ['source', 'externalId']) // idempotent canonical upsert (D14/D48)
    // Reconciliation lookups only, and **equality only**. An index on an optional field is not
    // sparse in Convex — every one of the 116,070 rows without an `nhdId` sits at the front under
    // `undefined` — so a bare range scan here would read the whole corpus. `.eq()` is safe; `.lte()`
    // is the trap.
    // Point lookup for the tile stamp and any consumer holding a minted key. Like `by_nhd_id`, this
    // index is NOT sparse — rows without a key sort first under `undefined` — so a lookup must always
    // `eq()` a real value and never range-scan (see the `by_nhd_id` note below).
    .index('by_water_body_key', ['waterBodyKey'])
    // **`osmId` needs its own index; `by_external_id` is not it.** They hold the same string today
    // and that is a coincidence D93 exists to end — `externalId` is where a row came from, `osmId` is
    // who it is. Keying the OSM lookup on `externalId` worked until the two diverged and then
    // silently inserted a duplicate, which is the exact failure the id-keyed upsert exists to
    // prevent. NOT sparse, same as the others: `eq()` only, never a range scan.
    .index('by_osm_id', ['osmId'])
    .index('by_nhd_id', ['nhdId'])
    // The third catalog id, same shape and same trap as `by_nhd_id`: NOT sparse, so `eq()` only.
    .index('by_three_dhp_id', ['threeDhpId'])
    // The curation list (A02). Until now there was NO index on `curatedBoost` and no query listing
    // boosted bodies — `WaterBodyModeratorControls` edits the boost on a body you already navigated
    // to, and nothing told you which of 116k carry one. The five known Phase-02b mis-matches (South
    // Bay, Button Bay, Half Moon Cove, Foster Pond, Mill Pond, all boosted onto same-named lakes
    // elsewhere) were invisible until someone remembered them. A `> 0` range read costs the boosted
    // rows and nothing else: `undefined` sorts before every number, so unboosted bodies are excluded
    // by the range rather than filtered after the read.
    .index('by_curated_boost', ['curatedBoost'])
    // Recent activations (A07b's standing lists): a `gt()` read on an optional field — `undefined`
    // sorts first and a strictly-positive range never includes it, so the read never touches the
    // active majority. Its three siblings (`by_dormant_reason`, `by_removed_at`,
    // `by_public_access_verdict`) were dropped in B01-7a: their only reader, `standing.listLane`,
    // went with Standing's lanes half, and the library reads those lanes from `bodyLibraryRows`.
    .index('by_activated_at', ['activatedAt'])
    // **Reason first, then prominence**, so the queue opens on the lakes anybody has heard of. An
    // `.eq()` on the reason never reads the rows that carry none — `undefined` sorts before every
    // value, but an equality range simply does not include it, which is what makes this cheap.
    .index('by_review_reason', ['reviewReason', 'displayScore'])
    // ── B01-3: the bodies merged into this one, for its History (equality only: the field is
    // optional and the index not sparse). ──
    .index('by_merged_into', ['mergedIntoId'])
    // **`searchText`, not `name` — the last step of the four** (A07a). `[name, ...aliases]` joined, so
    // a lake is findable under every name a publisher gave it: Auburn's water supply stores as NHD's
    // `The Basin` and a skater types "Lake Auburn". 583 bodies carry a distinct second name.
    //
    // The order was widen → deploy → backfill → narrow, the same as `type`: the field shipped
    // optional, `backfillSearchText` filled it (25,049 already correct from the loader, 3 written
    // for the prune-protected rows it cannot reach), and only then did the index move. Flipping
    // first would have taken search down for every row the backfill had not yet reached.
    .searchIndex('search_name', { searchField: 'searchText' }),

  // Which bodies the A06b contour tileset actually draws lines for (A06c-1 / A06c §4.2).
  //
  // **A side table rather than a flag on `waterBodies`, because contour coverage is a property of
  // the TILESET, not of the body.** Re-tiling replaces ~2,000 rows here instead of migrating 116,070,
  // and a body that drops out of a re-tile cannot leave a stale `true` behind — which is the failure
  // a boolean column invites, and it would be silent: a lake claiming surveyed bathymetry it no
  // longer has.
  //
  // Keyed on `externalId` for the same reason the tiles are (A06b): a Convex `_id` changes if a row
  // is recreated, and re-tiling five states because a re-import churned ids is not a thing we should
  // be one accident away from. That also means coverage survives a canonical re-import untouched.
  //
  // Populated from the built contour features, so it records lakes we actually DREW — 2,022 — not
  // the 2,437 that merely matched the join. A lake whose survey produced no usable line is not a
  // lake with contours.
  //
  // **`source` + `externalId` are one pair: the lake's own catalog and its id there** (D371). The
  // tiles carry the id alone, so the coverage run asks the corpus which catalog holds each id
  // (`contourCoverage.catalogs`) and files the row there — one row per catalog that holds it — and
  // every reader asks a body's own pair (`lib/contourCoverage.ts`). A pair is one row (`add` probes
  // first), and a refresh adds before it clears, so the table is never emptied mid-run.
  bathymetryCoverage: defineTable({
    source: literals(CANONICAL_SOURCES),
    externalId: v.string(),
  }).index('by_external_id', ['source', 'externalId']),

  /**
   * **A boundary's outline, simplified for drawing** (B01-3c) — the Names map's town lines: the
   * largest outer ring of an `adminAreas` polygon kept to 96 points, written beside the boundary at
   * its import (and by `adminAreas:backfillOutlines` for the rows before), so a body's town lines are
   * a few small reads, never a boundary's whole polygon.
   */
  adminAreaOutlines: defineTable({
    adminAreaId: v.id('adminAreas'),
    ring: v.array(v.array(v.number())),
  }).index('by_area', ['adminAreaId']),

  /**
   * **What a contour search covered, and when** (B01-3c): one row per (contour dataset, state) a
   * coverage run searched — the dataset's name as the Water tab shows it — written by the coverage
   * run before its coverage writes (`contourCoverage.recordSearches`), once per (dataset, state,
   * day). `searchedAt` is **the day the dataset was captured, as its UTC midnight** (D371) — never
   * the run's time — and the Water tab shows it as that day in UTC. A body reads the newest search
   * of each of its states, by index; one no recorded search covers reads *not recorded*.
   */
  bathymetrySearches: defineTable({
    label: v.string(),
    state: v.string(),
    searchedAt: v.number(),
  }).index('by_state_searched', ['state', 'searchedAt']),

  // When each imagery season's ingest window opened (A06e §3.3 / D149) — the season watch's verdict
  // (A06i). One row per season, written by `imageryIngest.maybeCheckSeasonOpen`. The opening is never
  // re-decided by a later tick — the gate is a judgment made on the observations available at the
  // time — but an admin may **reset** it from `/admin/seasons` (D213), which moves the row whole into
  // `imageryIngestSeasonsSuperseded` and lets the next tick decide again under the current settings.
  //
  // ⚠ **This records that we should START LOOKING, not that the archive turned over.** D149 keeps
  // those separate on purpose: weather opens the window, and the first frame actually showing ice is
  // what flips the app to the new season (`latestSeasonWithFrames`). A row here with no frames behind
  // it is the normal state for days or weeks. Nor is it a skating season (D212): it is an ice watch.
  imageryIngestSeasons: defineTable(seasonRecordFields).index('by_season', ['season']),

  // A season-watch row an admin reset (A06i, D213), kept whole so the timeline can show what was
  // superseded and the re-sent opening email can say which notice it replaces.
  imageryIngestSeasonsSuperseded: defineTable({
    ...seasonRecordFields,
    supersededAt: v.number(),
    supersededBy: v.id('profiles'),
  }).index('by_season', ['season', 'supersededAt']),

  // Every saved version of the season watch's settings (A06i §2, D213); the highest `version` is
  // current. Never edited in place: a season row copies the version that decided it, and a later
  // save must not change what that copy meant. With no row at all, the defaults resolve the roster
  // by name (`imageryIngest.SENTINELS`), exactly as before A06i.
  seasonWatchSettings: defineTable({
    version: v.number(),
    settings: seasonWatchSettingsValidator,
    sentinels: v.array(rosterSite),
    pinned: v.array(rosterSite),
    note: v.optional(v.string()),
    /** Absent on the version seeded from the defaults. */
    savedBy: v.optional(v.id('profiles')),
    savedAt: v.number(),
  }).index('by_version', ['version']),

  // Overnight lows per site per season (A06i §3) — what the watch measured, kept so a season can be
  // replayed under other settings. One document per (season, body): `firstDate` plus one low (°C)
  // per following day, `null` for a gap. `forecast` is the live endpoint's observed past days (D140);
  // `archive` is Open-Meteo's ERA5 archive, used to fill seasons before the watch existed.
  seasonWatchSeries: defineTable({
    season: v.string(),
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    state: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    source: literals(['forecast', 'archive'] as const),
    firstDate: v.string(),
    lows: v.array(v.union(v.number(), v.null())),
    updatedAt: v.number(),
    /**
     * When the archive filled the gaps in a season the live watch kept (`source: 'forecast'`) — the
     * nights before the watch began and after it closed. Unset, a past season still has them to fill.
     */
    archiveFilledAt: v.optional(v.number()),
  })
    .index('by_season_body', ['season', 'waterBodyId'])
    .index('by_body', ['waterBodyId']),

  // Real-world dates an admin records per season (A06i §6) — the first and last days anyone actually
  // skated — so a preview can say how far ahead of them a rule fired. Staff-entered, read only on
  // `/admin/seasons`; never shown to skaters and never a claim about any ice (D3).
  seasonFieldDates: defineTable({
    season: v.string(),
    kind: literals(['first_skated', 'last_skated'] as const),
    date: v.string(),
    waterBodyId: v.optional(v.id('waterBodies')),
    place: v.optional(v.string()),
    note: v.optional(v.string()),
    enteredBy: v.id('profiles'),
    enteredAt: v.number(),
  }).index('by_season', ['season', 'date']),

  // Live imagery (A06i §5, D214): every granule the 6-hourly poll has queued, one row each, so a
  // later poll never cuts the same pass twice and the reconcile can tell landed from lost.
  imageryGranules: defineTable({
    granuleId: v.string(),
    /** `platform_tile_date` (S2) or `platform_startedAt` (S1) — a reprocessing shares its slot. */
    slot: v.string(),
    mission: literals(['s2', 's1'] as const),
    /** The frame season, from the capture date — where the cutter files it. */
    season: v.string(),
    capturedAt: v.string(),
    status: literals(['queued', 'spawned', 'landed', 'empty', 'failed'] as const),
    attempts: v.number(),
    machineId: v.optional(v.string()),
    queuedAt: v.number(),
    spawnedAt: v.optional(v.number()),
    settledAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    /** Spawns the Fly API refused for this granule — three and it is settled as failed. */
    refusals: v.optional(v.number()),
    /**
     * When the catalog published the pass (the STAC item's `created`), stored by the poll (B01-8b):
     * the page's *In the catalog 09:14 · 10 h after the pass*. Absent on rows queued before it.
     */
    catalogedAt: v.optional(v.number()),
    /**
     * An empty cut's reason, copied from the cutter's marker at settle (B01-8b, Ma7): a footprint
     * reason, never cloud. Absent unless `empty`, and on rows settled before it.
     */
    emptyReason: v.optional(v.string()),
  })
    .index('by_granule', ['granuleId'])
    .index('by_slot', ['slot'])
    .index('by_season_status', ['season', 'status', 'queuedAt'])
    // Machinery › Imagery's *All* list (B01-8b): one range per season, newest first. Both fields are
    // required, so no sparse-index trap.
    .index('by_season_queued', ['season', 'queuedAt']),

  /**
   * **One cut attempt: one Machine for one granule** (B01-8b, D344, D348). Inserted when the pump
   * claims a granule for a spawn (`cutting`), its Machine stamped when Fly answers, closed at the
   * settle with Fly's exit event, the machine-minutes and where they came from, and its log's state
   * (the merged lines live in `runEvents` under `attemptId`). Kept with its granule, never swept.
   * Written by the imagery pump only (`imageryLive.ts`); read by Machinery › Imagery. Granules from
   * before B01-8b have none: their page says the attempts weren't recorded.
   */
  imageryAttempts: defineTable({
    granuleRowId: v.id('imageryGranules'),
    granuleId: v.string(),
    season: v.string(),
    /**
     * 1-based, and never reused for the granule (S3, B01-8b-2): one past its newest attempt row, or
     * past its `attempts` count for a granule tried before this table. A refused spawn spends a
     * number, and *Retry failed* (which resets `attempts`) doesn't restart them, so the Machine's
     * name (`-r<n>`) and the log's R2 key (`a<n>.log`) never collide with a Machine still stopped.
     */
    attempt: v.number(),
    /** `lib/fly.machineName`: the name the spawn asked for. */
    machineName: v.string(),
    /** Absent while refused, or never confirmed. */
    machineId: v.optional(v.string()),
    /** The `FLY_IMAGE` the pump spawned with (Ma6). */
    image: v.optional(v.string()),
    spawnedAt: v.number(),
    /** Fly's `start` event. */
    startedAt: v.optional(v.number()),
    /** Fly's exit event. */
    exitedAt: v.optional(v.number()),
    exitCode: v.optional(v.number()),
    oomKilled: v.optional(v.boolean()),
    verdict: literals(IMAGERY_ATTEMPT_VERDICTS),
    error: v.optional(v.string()),
    machineMs: v.optional(v.number()),
    machineMsFrom: v.optional(literals(IMAGERY_MACHINE_MS_SOURCES)),
    log: literals(IMAGERY_ATTEMPT_LOG_STATES),
    settledAt: v.optional(v.number()),
  })
    .index('by_granule_attempt', ['granuleRowId', 'attempt'])
    // The pump's stopped-Machine sweep (B01-8b-2): is a stopped Machine's attempt settled? Read with
    // `eq` on a defined id only (`machineId` is optional, so the index is not sparse).
    .index('by_machine', ['machineId'])
    // Captures still owed (`log: 'pending'`), oldest settle first: the pump retries them for an hour.
    // `settledAt` is optional: read with `eq('log', 'pending')` and `gt('settledAt', 0)` as the floor.
    .index('by_log_settled', ['log', 'settledAt']),

  // One row per frame manifest found in R2 for a season (A06i §5): what the season index is composed
  // from. Rebuilt by listing — a row whose manifest is no longer listed is dropped — so the index is
  // still built from what is in the bucket, never from what was launched (A06e's rule).
  /**
   * **An admin's call on one satellite pass over one body** (B01-3d, `imageryOverrides`): `show` a
   * pass the gates hid, or `hide` a shown one with a reason; who and when. One row per (body, pass);
   * clearing deletes it. About a pass of a satellite, never about the lake.
   */
  imageryPassOverrides: defineTable({
    waterBodyId: v.id('waterBodies'),
    season: v.string(),
    granuleId: v.string(),
    action: literals(['show', 'hide']),
    reason: v.optional(v.string()),
    byUserId: v.id('profiles'),
    at: v.number(),
  })
    .index('by_body_granule', ['waterBodyId', 'granuleId'])
    // Newest call first within a season, so a capped read keeps the newest.
    .index('by_body_season_at', ['waterBodyId', 'season', 'at']),

  imageryFrames: defineTable({
    season: v.string(),
    manifestKey: v.string(),
    granuleId: v.string(),
    capturedAt: v.string(),
    cloudCoverPct: v.union(v.number(), v.null()),
    bodyCount: v.number(),
    bands: v.array(v.string()),
    footprint: v.optional(geoJson),
    orbitDirection: v.optional(v.string()),
    /** The manifest's ETag when it was read: a recut overwrites the key, and a new ETag says so. */
    etag: v.optional(v.string()),
  })
    .index('by_season', ['season', 'capturedAt'])
    .index('by_manifest', ['manifestKey']),

  // Every live-imagery pass (A06i §5): a catalog poll, a pump beat that settled or started cuts, an
  // index build. What `/admin/seasons` shows as the run history, and the record that imagery ran.
  imageryRuns: defineTable({
    season: v.string(),
    kind: literals(['poll', 'pump', 'index'] as const),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    outcome: literals(['ok', 'capped', 'failed', 'refused', 'skipped'] as const),
    detail: v.optional(v.string()),
    counts: v.optional(v.record(v.string(), v.number())),
  })
    .index('by_started', ['startedAt'])
    // ── B01 server reads: the Overview's Machinery card ──
    // Each job's last run: the pump beats every few minutes, so the newest rows overall would bury the
    // six-hourly poll. Every field is required — no sparse-index trap.
    .index('by_kind_started', ['kind', 'startedAt']),

  // Once per key per New York day (A06i): an operator alert — a misconfigured job polls every six
  // hours, and four identical emails a day is how an inbox learns to ignore the fifth — or a full
  // history fill, which a second click must not double against the Open-Meteo budget.
  dailyThrottle: defineTable({
    key: v.string(),
    /** The New York day the key was last used, for once-a-day keys. */
    lastOn: v.optional(v.string()),
    /** Until when the key is busy, for a key that guards something long-running (the fill). */
    until: v.optional(v.number()),
  }).index('by_key', ['key']),

  // A person's counted acts for one limited action (B07-2, core's `rateLimits`, `lib/limits`): the
  // times still inside the action's rolling window, oldest first, never more than its `max` (at most
  // a few hundred numbers). Read and written in the act's own transaction. `expiresAt` is when the
  // newest stamp leaves the window — past it the row holds nothing, and the hourly prune deletes it
  // (`limits.pruneExpired`). Every field is required, so the prune's index has no sparse-index trap.
  personLimits: defineTable({
    profileId: v.id('profiles'),
    /**
     * A key of core's `LIMITS`, or `photoUploadGrants` (`lib/limits`' `UPLOAD_GRANTS`); a string, so
     * retiring one is not a schema change.
     */
    action: v.string(),
    stamps: v.array(v.number()),
    expiresAt: v.number(),
  })
    .index('by_profile_action', ['profileId', 'action'])
    .index('by_expires', ['expiresAt']),

  // The live imagery job's run state (A06i §5, D214), one row per job (`pump`, `index`). Both run
  // from fixed crons, so there is nothing to schedule — only a lease (`runningUntil` + `token`,
  // longer than an action can live, released only by its token), a backoff, the spawn breaker's
  // streak, when an admin last said "try again now", how many runs in a row could check nothing,
  // and — for the index — how many rebuilds were asked for against how many completed.
  imageryPump: defineTable({
    key: v.string(),
    runningUntil: v.number(),
    token: v.optional(v.string()),
    runStartedAt: v.optional(v.number()),
    backoffUntil: v.optional(v.number()),
    refusalStreak: v.optional(v.number()),
    forcedAt: v.optional(v.number()),
    /** Consecutive pump runs in which no cut in flight could be checked at all. */
    blindTicks: v.optional(v.number()),
    /**
     * Index builds in a row that could not read every manifest listed, and when the next re-reads
     * them — the retry waits, doubling; a frame landing meanwhile is built as usual.
     */
    unreadableStreak: v.optional(v.number()),
    retryAt: v.optional(v.number()),
    /** Rebuilds asked for, and the last one a build completed — dirty while the first is ahead. */
    dirtySeq: v.optional(v.number()),
    builtSeq: v.optional(v.number()),
    /**
     * The pump's row only (B01-8b, Ma6): the `FLY_IMAGE` it last spawned with, and when it first
     * spawned with it — the page's *cutter pinned 11 Oct*. Absent until its first spawn after 8b.
     */
    image: v.optional(v.string()),
    imageSeenAt: v.optional(v.number()),
    /** The pump's row only (B01-8b): how many cut Machines were live when it last listed them. */
    liveMachines: v.optional(v.number()),
    liveMachinesAt: v.optional(v.number()),
    /**
     * The pump's row only (B01-8b-2, D348's keep rule): cut Machines left stopped on Fly when it last
     * listed them. While above zero a tick lists and sweeps even with nothing queued or cutting, so a
     * Machine whose destroy failed never waits for the next season.
     */
    stoppedMachines: v.optional(v.number()),
  }).index('by_key', ['key']),

  // The manifests the index could not read (A06i §5): one row each, kept until it reads. The next
  // build reads them last, behind every readable frame, and the least recently tried first — so a
  // stalling few can neither hold back good frames nor keep a repaired one unread. A table, not a
  // list on the job row: a season of failures would not fit in one document.
  imageryUnreadable: defineTable({
    season: v.string(),
    manifestKey: v.string(),
    triedAt: v.number(),
  })
    .index('by_season_tried', ['season', 'triedAt'])
    .index('by_manifest', ['manifestKey']),

  // The granule ledger's totals per frame season (A06i §5), kept beside every status change so the
  // admin page reads one row instead of counting thousands.
  imageryCounts: defineTable({
    season: v.string(),
    queued: v.number(),
    spawned: v.number(),
    landed: v.number(),
    empty: v.number(),
    failed: v.number(),
    /**
     * The season's cut machine-minutes, in ms, added at each settle (B01-8b, D346): a counter, never
     * a scan. Absent until the first settle after 8b; the page counts from that deploy.
     */
    machineMs: v.optional(v.number()),
  }).index('by_season', ['season']),

  // Per-state distribution basis for the derived caption (A06c §1.5). **One row per state**, holding
  // the 10th–90th percentiles of each metric across that state's listed bodies.
  //
  // The obvious alternative — a stored percentile per body — is the wrong shape: a percentile is a
  // property of the corpus, not of the body, so every import would invalidate all 116,070 of them
  // and keeping them true would mean rewriting the corpus on every run. Nobody would, so they would
  // quietly become claims about whenever the pass last finished. Deciles invert that: bodies store
  // nothing, a caption looks the basis up at render time, and re-deriving costs one job.
  //
  // Per state rather than per corpus because "among the deepest lakes we know about" spans five
  // states and is nearly meaningless — Vermont and coastal Maine are different populations. A
  // border-spanning body is counted in each of its `states`, which is correct: Champlain genuinely
  // is among the deepest in both Vermont and New York.
  //
  // A metric is **absent** rather than empty when its sample is too thin (`MIN_DECILE_SAMPLE`), and
  // `decileRankOf` returns null for an absent block — which the caption must read as "say nothing",
  // never as "average".
  regionStats: defineTable({
    state: v.string(), // 2-letter code, matching `waterBodies.states[]`
    metrics: v.object({
      maxDepthM: v.optional(decileBlock),
      meanDepthM: v.optional(decileBlock),
      elevationM: v.optional(decileBlock),
      surfaceAreaSqM: v.optional(decileBlock),
      longAxisM: v.optional(decileBlock),
    }),
    /** Bodies scanned for this state, whether or not they carried any metric — the honest denominator. */
    bodiesScanned: v.number(),
    /**
     * How many of those are **active** (A07b) — the public "X known, Y active" pair (founder call,
     * 2026-09-16). Optional because rows predate it; the next `recompute` fills it.
     */
    bodiesActive: v.optional(v.number()),
    updatedAt: v.number(),
  }).index('by_state', ['state']),

  /**
   * **When each map summary card next changes by the passage of time** — the work list of the
   * summary sweep (`waterBodies.sweepDueBodySummaries`).
   *
   * A card (`waterBodies.summary`) changes on a write — every one recomputes it — or when a report
   * ages out of the 14-day window or the season turns, which no write marks. The sweep used to page
   * every body in the corpus (~25,000 documents, polygons included, ~84 MB a tick) to find the ~200
   * with a card; it now reads only the rows here that are due. One row per body whose card holds a
   * report, kept by `recomputeBodySummary` in the same transaction as the card it describes
   * (`summaryRefreshAt`), and deleted when time can no longer change the card.
   *
   * **A table of its own rather than a field and index on `waterBodies`**, for three reasons: the
   * field is required here, so `by_refresh_at` holds only rows that mean something (an optional
   * field's index is not sparse — every body without it would sort first); adding it needed no
   * widen-and-backfill on a 25,000-row table of polygons; and the due read touches rows of two
   * numbers instead of body documents, before it fetches the few bodies actually due.
   */
  bodySummaryRefreshes: defineTable({
    waterBodyId: v.id('waterBodies'),
    refreshAt: v.number(),
    /**
     * The due sweep's attempt state (D258, `lib/attempts`): failed recomputes in a row, the last
     * failure's class, when it was parked (or last tried by the daily retry), and when the daily
     * retry last tried it. All absent on a healthy row; a recompute that goes through rewrites the
     * row without them.
     */
    attempts: v.optional(v.number()),
    lastErrorClass: v.optional(v.string()),
    parkedAt: v.optional(v.number()),
    retriedAt: v.optional(v.number()),
  })
    .index('by_water_body', ['waterBodyId'])
    .index('by_refresh_at', ['refreshAt'])
    // The due range with parked cards left out (D258): `eq(parkedAt, undefined)` then the time; the
    // parked range is `gt(parkedAt, 0)` — the field is optional and the index not sparse.
    .index('by_parked_refresh_at', ['parkedAt', 'refreshAt']),

  // The water-body spatial index (A01) — one row per grid cell a *listed* body's bbox covers, at the
  // ladder level `indexLevelFor` picks (see `lib/cellIndex` / `@skating/core`'s `spatialCells`).
  // Replaces `@convex-dev/geospatial`, whose per-row *point* and read-∝-`maxResults` query shape
  // crashed a wide viewport against Convex's 4,096-read cap. `by_cell`'s trailing `minVisibleZoom`
  // makes the D49 zoom cutoff a *range* on the index — so a wide zoom reads only the bodies it will
  // actually draw, in prominence order — rather than a filter applied after the reads are spent.
  // An unlisted body has no rows at all, which is what makes the listing filter free.
  waterBodyCells: defineTable({
    waterBodyId: v.id('waterBodies'),
    z: v.number(), // ladder level — coarser levels hold bigger / more prominent bodies
    x: v.number(), // cell column, east from -180°
    y: v.number(), // cell row, north from -90°
    minVisibleZoom: v.number(), // denormalized from the body (D49), the in-query zoom cutoff
  })
    .index('by_cell', ['z', 'x', 'y', 'minVisibleZoom'])
    .index('by_body', ['waterBodyId']), // the write-path diff + backfill

  /**
   * **A listed body as the geometry facts' neighbor search reads it** (D359) — its name, box, outline
   * stamp, vertex count and kept ring, and nothing else: never the outline itself. One row a listed
   * body, none for an unlisted one (as the cell rows), written beside the cell rows by
   * `syncWaterBodyCells` and by a rename (`lib/bodyShapes.ts`, the one writer). The search over the geo
   * index reads one for each candidate it tests (`bodyGeo.testedShapes`): Convex reads a document
   * whole, and before these rows every search re-read the largest lakes' outlines (60–290 KB each) to
   * learn their boxes — 74% of dev's database reads in November. A tested candidate with no row fails
   * its attempt and is mended; the drift repair mends a row that disagrees with its body.
   */
  waterBodyShapes: defineTable({
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    bbox,
    /** `outlineStamp` of the outline this row was cut from. */
    stamp: v.string(),
    /** Positions in the outline, every ring counted — whether it is small enough to test whole. */
    vertexCount: v.number(),
    /** `simplifiedRing` of the outline: at most 49 points, closed. */
    ring: v.array(v.array(v.number())),
  }).index('by_body', ['waterBodyId']),

  /**
   * **The neighbor search's own index** — a listed body filed at its **size rung only** (core's
   * `geoCellsFor`, `GEO_LADDER` z6–z16), one row a cell its box covers (at most four), each carrying
   * the box. Unlike `waterBodyCells` nothing here depends on the body's score, standing or
   * `minVisibleZoom`, so the geometry facts' search reads every body whose box meets its own, column by
   * column, with no take to cut it short, and no score change reaches it. Written only by
   * `lib/geoCells.ts` (from the shape writer); none for an unlisted body. Read by the neighbor search,
   * the mark walker, and the coordinate and bay lookups (`lib/geoNear.ts`).
   */
  waterBodyGeoCells: defineTable({
    waterBodyId: v.id('waterBodies'),
    z: v.number(),
    x: v.number(),
    y: v.number(),
    bbox,
  })
    .index('by_cell', ['z', 'x', 'y'])
    .index('by_body', ['waterBodyId']),

  /**
   * **A listed body as the skater map draws it** (B01-3x, D381) — `@skating/core`'s `MapRowFields`, one
   * row a listed body, none for an unlisted one (as the cell and shape rows), written only by
   * `lib/mapRows.ts`: from the shape writer, so every write of a body's cells or shape writes it too,
   * and directly by the writes of a map field that move no cell (a class, a pinned town's states, a
   * depth, a representative point). `mapTiles.mapTile` hydrates a tile's bodies from these rows
   * instead of the bodies, so a report, hazard or confirmation (each patches the body's `summary`) no
   * longer re-runs a map, and a tile reads under half a kilobyte a body instead of the whole body. Read
   * without sign-in: only what a signed-out visitor already sees on the map (core's `mapRow.ts`).
   */
  waterBodyMapRows: defineTable({
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    type: literals(WATER_BODY_CLASSES),
    standing: literals(MAP_STANDINGS),
    access: v.optional(literals(PUBLIC_ACCESS_VERDICTS)),
    anchor: latLng,
    centroid: latLng,
    surfaceAreaSqM: v.optional(v.number()),
    maxDepthM: v.optional(v.number()),
    states: v.optional(v.array(v.string())),
    bbox,
    /** `outlineStamp` of the outline the body's `waterBodyOutlines` rows were cut from. */
    stamp: v.string(),
    coarseVertices: v.number(),
    fullVertices: v.number(),
  }).index('by_body', ['waterBodyId']),

  /**
   * **A listed body's outline at one level of detail** (B01-3x, D382) — two rows a listed body:
   * `coarse` (core's `coarseOutline` at `COARSE_OUTLINE_TOLERANCE_M`, drawn below z11 and cut into the
   * side list's silhouettes) and `full` (the body's own outline, copied). Apart from the map rows, so a
   * tile's rows never carry an outline; apart from the body, so an outline is read without the body's
   * enrichment. Written with the map row (`lib/mapRows.ts`, the one writer), only when the outline's
   * stamp moves; a client keeps each by `(waterBodyId, stamp, lod)` and fetches it once. A full row is
   * the body's outline less every other field of the body, so it fits wherever the body does (the
   * real corpus's largest, Casco Bay, is 450 KB of the 1 MiB; no ring past `CONVEX_ARRAY_LIMIT`).
   */
  waterBodyOutlines: defineTable({
    waterBodyId: v.id('waterBodies'),
    lod: literals(OUTLINE_LODS),
    stamp: v.string(),
    polygon: outlineGeometry,
  }).index('by_body_lod', ['waterBodyId', 'lod']),

  // Named sub-areas (A02 / D60) — a region *inside* one water body, carrying the name skaters
  // actually use for it. "Malletts Bay" is part of Lake Champlain, not a lake beside it: reports,
  // hazards and bounties keep belonging to the **parent**, and the sub-area is the finer name they
  // carry. Minting each bay as its own `waterBodies` row would split one sheet of ice's reports,
  // hazards, bounties, favorites and aggregate tracks across a dozen rows, and hand the D36 dedup
  // queue a permanent stream of parent-vs-child overlap pairs it has no verdict for.
  //
  // This is the **D4 model** (deferred since Phase 01 for rivers-as-named-reaches), instantiated for
  // lakes first, where the corpus evidence is overwhelming: every name the community seed failed to
  // match is a region inside one existing polygon.
  //
  // Two invariants, both enforced at the write boundary rather than assumed:
  //  - **inside its parent by construction** — the drawn shape is clipped to the parent polygon and
  //    the clipped result is stored (Decision 10 / `@skating/core`'s `clipSubAreaToParent`). This is
  //    what keeps moderator drawing consistent with the path-only doctrine: no water body is ever
  //    minted from a drawn shape, and a sub-area's geometry is constrained by an already-trusted one.
  //  - **visible only while its parent is** (Decision 11) — see `waterBodySubAreaCells`.
  waterBodySubAreas: defineTable({
    waterBodyId: v.id('waterBodies'), // parent — required, always an existing body
    name: v.string(), // "Malletts Bay"
    // Corpus spelling variants (S2 found Malletts under ten of them) plus names that share no token
    // with anything — the northeast arm of Champlain is "the Inland Sea" and nothing else.
    aliases: v.optional(v.array(v.string())),
    // `[name, ...aliases]` joined — Convex search indexes ONE field, so the aliases have to be in it
    // for a search to reach them. Denormalized on every name/alias write; never set by a client.
    searchText: v.string(),
    polygon: geoJson, // the CLIPPED shape, inside the parent by construction (Decision 10)
    bbox, // of the clipped polygon — what the cell index covers
    /** The on-water representative point — same `pointOnFeature` basis as a body (D48). */
    representativePoint: v.optional(latLng),
    /** @deprecated Renamed to `representativePoint`; see the note on `waterBodies`. */
    centroid: latLng, // on-water representative point, same `pointOnFeature` basis as a body (D48)
    surfaceAreaSqM: v.number(), // geodesic; also the Decision 9 tie-break (smallest containing wins)
    // Same D49 curve as a body, off the sub-area's own area + boost — so Malletts Bay can label at a
    // regional zoom while a small cove waits for z13, with no second curve to tune. Required (not
    // optional like the body's): this table has no legacy rows, so every write computes them.
    displayScore: v.number(),
    minVisibleZoom: v.number(),
    curatedBoost: v.optional(v.number()),
    createdByUserId: v.id('profiles'), // the moderator who drew it — every write is audited too
    createdAt: v.number(),
    updatedAt: v.number(),
    removedAt: v.optional(v.number()), // soft-delist, reversible — never a hard delete (D48 ethos)
    removedByUserId: v.optional(v.id('profiles')), // absent on a system delist — see below
    // Why the *system* delisted this bay, when no human did (A02). A canonical re-import that refines
    // a shoreline, or a merge onto a survivor with a different outline, can leave a hand-drawn bay no
    // longer inside its parent — Decision 10's "inside by construction" has to survive the parent
    // changing shape, so the bay is delisted rather than kept as geometry that escaped the invariant.
    // A `console.warn` was the only trace of that, which is a log nobody reads; this puts the reason
    // on the row, so `listForBody` carries it into the editor where the redraw actually happens (D5:
    // never silent). Cleared by any write that re-establishes containment — restore or redraw.
    systemDelistReason: v.optional(v.string()),

    // ── A09 (D175): a bay is a place ──────────────────────────────────────────────────────────────

    /**
     * Our own opaque, sortable identity for the bay — `sa_<uuid>`, the `waterBodyKey` treatment
     * (D93). Minted **once at insert** and never on a redraw, so a thing stamped on a tile or an
     * export can be matched back after the outline moves. Optional only for the rows that predate
     * it; `mintSubAreaKeys` backfills, and every insert path writes one.
     */
    subAreaKey: v.optional(v.string()),
    /**
     * The bay's own 16-sector fetch profile in meters, off its **own** clipped outline — the one
     * bay-specific wind signal we can compute for free, and genuinely local where the rose is not
     * (a bay never carries a `windRose`: it inherits the parent's, and the caption says so).
     * Recomputed by `rederiveSubArea` on every geometry write.
     */
    fetchProfileM: v.optional(v.array(v.number())),
    /**
     * Max depth **inside this outline**, derived by clipping the parent's archived soundings or
     * isobaths to the bay polygon (`scripts/bathymetry/src/exportBayDepths.ts`) and loaded through
     * `setDerivedDepth`. Max only — a sounding cloud is a survey track, not a sample of the basin,
     * so no mean is ever produced (founder, 2026-08-09). **Never inherited**: Malletts Bay is not as
     * deep as Champlain's broad lake, and a bay page reading the lake's 122 m would be a
     * safety-relevant lie (D3). Nothing here is ever counsel (D82).
     */
    maxDepthM: v.optional(v.number()),
    maxDepthSource: v.optional(literals(DEPTH_SOURCES)),
    /** Contour lane: the deepest isobath fully inside the bay is a **lower bound**, and the caption says so. */
    depthUnderstatesMax: v.optional(v.boolean()),
    /** When the depth was last derived — kept across an invalidation so the admin card can date it. */
    depthDerivedAt: v.optional(v.number()),
    /**
     * When the outline last changed (redraw / restore / re-clip). The depth's inputs live in the
     * bathymetry archive on disk, not in Convex, so a geometry change **clears** the derived depth
     * rather than recomputing it, and this is what tells the admin card the re-run is owed
     * (`geometryUpdatedAt > depthDerivedAt`). Nothing beats stale (D3).
     */
    geometryUpdatedAt: v.optional(v.number()),

    // ── Sub-areas by chord (D201): the mouth ─────────────────────────────────────────────────────

    /**
     * The fact the polygon was derived from, when it was drawn with the chord tool: two points on
     * the parent's outline, a point inside the chosen side, and a signed sagitta (positive bows
     * the mouth line out into open water). `polygon` stays the stored geometry every reader uses;
     * this is what the editor re-opens with and what the A09 mouth-line evidence is *about*. The
     * server derives the polygon from it against the stored parent — never from a client's shape.
     * Absent on a free-drawn bay, and **cleared by a free-draw redraw**: a polygon that no longer
     * follows from the mouth must not claim to.
     */
    mouth: v.optional(subAreaMouth),
    /**
     * Set when a re-import moved the shoreline so the stored mouth no longer derives (a point now
     * nearest an islet, say): the outline was re-clipped the plain way instead, and this is the
     * reason, shown on the editor row where "Edit mouth" fixes it and cleared by any chord or
     * freehand save. Never silent (D5) — a stale mouth drawn as the bay's edge would be a lie.
     */
    mouthStale: v.optional(v.string()),
    /**
     * Set when a moved shoreline re-fitted the mouth to something a moderator should see before
     * trusting (D215): the bay would have changed a lot, so its old outline was kept, or the old
     * outline no longer fit the lake, so the re-fit was applied. Unlike `mouthStale` the mouth
     * still derives, so no re-import clears this — only a moderator's chord or freehand save.
     * `outcome` says which: the editor draws the mouth over a re-fitted outline, and not over a kept
     * one (the refreshed mouth describes the re-fit, not the edge it would be drawn on).
     */
    mouthReview: v.optional(
      v.object({ outcome: v.union(v.literal('kept'), v.literal('refitted')), note: v.string() }),
    ),
    /**
     * **A bay kept as drawn holds until its lake's shore moves again** (B01-7c, GR21; D306's rule for
     * bays): `parentStamp` is the lake's `outlineStamp` when a moderator kept the drawing, and
     * `noteRederivation` writes no new review (and keeps the outline) while the lake's stamp still
     * equals it — so a merge into the lake that leaves its shore unchanged re-asks nothing, and a
     * campaign that moves the shore asks again. Written only by the settle and its undo, and by a
     * redraw's snapshot round trip (`corpusTaskWriters.test.ts` holds them).
     */
    refitSettled: v.optional(
      v.object({
        parentStamp: v.string(),
        actionId: v.id('moderationActions'),
        at: v.number(),
      }),
    ),
  })
    // Every non-map read is scoped to a parent already in hand — the report being created knows its
    // `waterBodyId`, the search hit carries its parent, the lake editor is one body. Bounded by the
    // handful of sub-areas one lake has, not by the corpus.
    .index('by_parent', ['waterBodyId'])
    // The depth loader's lookup by our own key (A09). `eq()` only — an optional field's index is not
    // sparse, so a range here would walk every un-keyed legacy row first.
    .index('by_sub_area_key', ['subAreaKey'])
    // ── B01 server reads: the Overview's Corpus card ──
    // Chord re-fits waiting across bodies (D215). Both fields are optional, so their indexes are not
    // sparse: every read is an `eq()` on an outcome, or a range with a lower bound, never bare.
    .index('by_mouth_review', ['mouthReview.outcome'])
    .index('by_mouth_stale', ['mouthStale'])
    .searchIndex('search_subarea', { searchField: 'searchText' }),

  /**
   * **What a bay's re-derivation didn't keep, and the figures a moderator weighs** (B01-7c, GR20, D324)
   * — one row per bay under review, the newest: replaced by the bay's next review, and kept after a
   * settle (`settledAt`) so the settle's undo can put the review back. Written in `noteRederivation`,
   * where every figure is in hand, so no read clips a polygon; the Chord re-fits lane reads it.
   *
   * `notKept` is the outline the bay does not have now: a `kept` review's re-fit, a `refitted`
   * review's drawing, none for a stale mouth. Both outlines are the sub-area's own storage shape
   * (`geoJson`, each ring under the array cap by `polygonStorage`), as `waterBodySubAreas.polygon` is.
   * Nothing here says or implies anything about the ice (D3): it is a bay's outline, twice.
   */
  subAreaRefits: defineTable({
    subAreaId: v.id('waterBodySubAreas'),
    waterBodyId: v.id('waterBodies'),
    outcome: literals(REFIT_OUTCOMES),
    /** The outline the bay does not have now; absent for a stale mouth. */
    notKept: v.optional(geoJson),
    /** A kept review's mouth side before the re-derivation moved it (`followsRefit`). */
    drawnSide: v.optional(latLng),
    cause: literals(REFIT_CAUSES),
    /** The campaign that moved the shore, for a `campaign` cause. */
    campaignId: v.optional(v.string()),
    at: v.number(),
    /** The re-fit's area over the drawing's. */
    areaRatio: v.optional(v.number()),
    /** The two outlines' intersection over union, 0–1. */
    overlap: v.optional(v.number()),
    /** How far the re-snapped mouth's farther end moved: meters, which end, and which way. */
    mouthMoved: v.optional(
      v.object({
        meters: v.number(),
        end: v.union(v.literal('a'), v.literal('b')),
        bearingDeg: v.number(),
      }),
    ),
    /** The lake's shore before the move, clipped to the bay's box grown by its diagonal (imports only). */
    shoreBefore: v.optional(geoJson),
    /** The mouth's ends as the re-fit snapped them (a kept or refitted review), so a row draws both chords. */
    refitMouth: v.optional(v.object({ a: latLng, b: latLng })),
    /** When a moderator (or a redraw) answered the review; absent while it asks. */
    settledAt: v.optional(v.number()),
  }).index('by_sub_area', ['subAreaId']),

  // The sub-area spatial index (A02) — the third table on A01's shared ladder-grid mechanism, same
  // shape as `waterBodyCells`. It exists because a viewport is not a parent: the map render is the
  // one sub-area read that can't be scoped to a body already loaded, and fanning `by_parent` out over
  // the 1,000 bodies `listInViewport` can return is a read whose input is the render budget. "Sub-
  // areas only exist on a handful of giants" is a fact about today's data, not a bound — which is the
  // exact reasoning A01 exists to retire.
  //
  // **A row exists only while the sub-area is un-delisted AND its parent is listed** (Decision 11).
  // A01's "unlisted means absent" rule is what makes the listing filter free, and a sub-area that
  // outlived its parent's takedown would label a bay on a lake the app no longer has.
  waterBodySubAreaCells: defineTable({
    subAreaId: v.id('waterBodySubAreas'),
    z: v.number(),
    x: v.number(),
    y: v.number(),
    minVisibleZoom: v.number(), // denormalized (D49) — the in-query zoom cutoff, as on body cells
  })
    .index('by_cell', ['z', 'x', 'y', 'minVisibleZoom'])
    .index('by_sub_area', ['subAreaId']),

  // The admin-boundary spatial index (A01), same shape keyed by boundary `level` instead of zoom.
  // Retires `findContainingTown`'s ±0.2° centroid rectangle, which was explicitly sized on the
  // premise that "our towns run well under 0.4° across" — false for the Adirondack towns the
  // Phase-02b corpus added, and its failure was *silent* (the label quietly degraded to
  // county+state). A bbox covering has no such premise: containment is exact at any size.
  adminAreaCells: defineTable({
    adminAreaId: v.id('adminAreas'),
    z: v.number(),
    x: v.number(),
    y: v.number(),
    level: v.string(), // town | county | state — resolve asks for one level at a time
  })
    .index('by_cell', ['z', 'x', 'y', 'level'])
    .index('by_area', ['adminAreaId']),

  // Administrative-boundary polygons for point→place labels (Phase 05). A report's `point` (put-in
  // pin / GPS start) resolves against these to `{ town?, county?, state? }`, stamped onto
  // `reports.place` at create. TIGER/Line 2024 states, counties and county subdivisions (the town
  // layer, simplified to ~5 m), loaded by `scripts/admin-areas`; the subdivisions also decide a
  // body's towns, counties, states and region membership (D266). Reused by GPS (Phase 08) + hazards
  // (Phase 09a). Small (5 states: 2,546 rows on dev).
  adminAreas: defineTable({
    name: v.string(), // this row's own name — "Burlington" (town) / "Chittenden County" (county)
    /**
     * TIGER's `NAMELSAD` — the name with its legal class ("Plattsburgh city", "Plattsburgh town")
     * (B01-3l). What tells two same-named subdivisions of one state apart in a label; written by the
     * loader on upsert. Absent on rows loaded before it (and on OSM-sourced rows): they read by name.
     */
    fullName: v.optional(v.string()),
    level: literals(ADMIN_AREA_LEVELS), // admin granularity
    state: v.string(), // 2-letter code, denormalized onto the label
    externalId: v.string(), // `tiger/<GEOID>` — the upsert key; a subdivision's GEOID starts with its county's
    polygon: geoJson, // boundary
    bbox, // cheap point-containment prefilter before the Turf pointInPolygon test
    /** Representative interior point; display/debug only, never a lookup key (A01). */
    representativePoint: v.optional(latLng),
    /** @deprecated Renamed to `representativePoint`; see the note on `waterBodies`. */
    centroid: latLng, // representative interior point; kept for display/debug, not for lookup (A01)
    createdAt: v.number(),
  })
    // Idempotent re-import upsert key (OSM re-runs), mirroring waterBodies.by_external_id (D14).
    // Containment lookups go through `adminAreaCells`, not a level scan — see `findContainingArea`.
    .index('by_external_id', ['externalId'])
    // Whether another subdivision of a state shares a town's name (B01-3l): an equality on all three,
    // required fields, so no sparse-index trap.
    .index('by_level_state_name', ['level', 'state', 'name']),

  // Cached Open-Meteo "weather-since" summaries (Phase 10 / D19 / D56). One row per
  // (sample point, window start, current-hour bucket): concurrent viewers of the same body/window share a
  // fetch, and bucketing the `now` end to the hour makes windows append-friendly. Warmed two ways — the
  // strip's drawer-open fetch action and the decay cron (§6) — and read by both. Source is the
  // **forecast API with `past_days`** (recent windows), never the ~5-day-lagged archive (§2). Ephemeral;
  // safe to drop/prune (a miss just refetches).
  weatherCache: defineTable({
    /**
     * The **weather cell key** (A06h / D152) — `weatherCellFor('browse', …).key`, e.g. `b:895:-1441:3`.
     *
     * ⚠ **The field name is a fossil and is kept deliberately.** It held a `lat.toFixed(3)` sample
     * point until A06h, which produced 24,832 distinct values for 24,948 bodies — one fetch per lake,
     * no sharing at all. Renaming the *field* would be a schema migration (widen → deploy → backfill
     * → narrow) for a table that prunes itself every 24 h, so instead the meaning changed and the
     * name stayed. Old-format rows are simply unreachable under the new key and are swept by
     * `pruneWeatherCache` within a day.
     */
    samplePointKey: v.string(),
    windowStartMs: v.number(), // window start, bucketed to the hour (absolute UTC ms)
    windowEndBucketMs: v.number(), // `now` bucketed to the hour — the append-friendly end
    summary: weatherSinceSummary, // the computed reducer output (both consumers read this)
    fetchedAt: v.number(),
  })
    .index('by_key', ['samplePointKey', 'windowStartMs', 'windowEndBucketMs'])
    // Retention sweep (A03). `by_key` is an exact-triple lookup and can't be range-scanned by age, so
    // the pruner reads this instead. Ordering on the *window end* rather than `fetchedAt` is the
    // point: the end bucket is what makes a row reachable at all (see `pruneWeatherCache`).
    .index('by_window_end', ['windowEndBucketMs']),

  /**
   * The short forward forecast for the drive decision (A06c §2.5b).
   *
   * **A separate table from `weatherCache`, deliberately.** That one is keyed on a *past window*
   * (`windowStartMs` + `windowEndBucketMs`) because its rows describe what happened between two
   * instants and stay true for ever. A forecast has no window — it is "the next twelve hours as of
   * an hour bucket" — and it stops being true almost immediately. Sharing a table would mean a key
   * whose second and third components are meaningless for half its rows, and a retention sweep that
   * cannot tell a durable observation from a stale prediction.
   *
   * Keyed on `(samplePointKey, forecastBucketMs)` so every body sharing a ~110 m sample point shares
   * one row per hour, exactly like the weather-since cache — the read cost stays independent of how
   * many skaters open the same lake.
   */
  weatherForecastCache: defineTable({
    samplePointKey: v.string(), // the same `browse`-tier cell key `weatherCache` uses (D152; fossil name)
    forecastBucketMs: v.number(), // `now` bucketed to the hour: how fresh this prediction is
    /**
     * How many forward days the row holds (A06h Workstream 4). A reader asking for more than this
     * treats the row as a miss — the key is the hour bucket, so without it the strip's 2-day row
     * would satisfy the planner's 7-day request for the rest of the hour. Absent on rows from
     * before the planner, which held two.
     */
    forecastDays: v.optional(v.number()),
    /** The shift baked into every `hours[].startMs`, so a client can put its own clock beside them. */
    utcOffsetMs: v.optional(v.number()),
    /**
     * The hour in progress and every forward hour, ascending. The one shared validator (see
     * `lib/validators`) is what `writeForecastCache` accepts too.
     */
    hours: v.array(forecastHour),
    // ⚠ Written by nothing since the planner (A06h §4): the strip line is now derived on the client
    // from `hours`. Kept optional so the last pre-planner hour of rows validates on push; the
    // hourly prune removes them and the fields can be dropped in any later schema pass.
    precipStartsMs: v.optional(v.number()),
    precipIsSnow: v.optional(v.boolean()),
    minTemperatureC: v.optional(v.number()),
    maxTemperatureC: v.optional(v.number()),
    fetchedAt: v.number(),
  })
    .index('by_key', ['samplePointKey', 'forecastBucketMs'])
    // Retention sweep (A03), same shape and same reasoning as `weatherCache.by_window_end`: the
    // bucket is what makes a row reachable, so it is what the pruner orders on. A forecast row is
    // garbage far sooner than a weather-since row, since nothing can ever read it again once its
    // bucket passes.
    .index('by_forecast_bucket', ['forecastBucketMs']),

  /**
   * **The registry of weather cells the corpus actually occupies (A06h / D152, D161).**
   *
   * The Tier-B cron has to visit every `filter` cell once a day. Deriving that list by paginating
   * 25,000 `waterBodies` rows would cost ~75 MB of read I/O *daily* to rediscover 3,043 keys that
   * change only when the corpus does — and this repo has already paid once for treating a corpus scan
   * as a cheap way to answer a small question (the A06d access load, 105 GB).
   *
   * So the cells are materialised. `backfillWeatherCells` walks the corpus once, in batches, and
   * writes one row per distinct (tier, cell); after that the cron reads a few thousand small rows.
   *
   * `lat`/`lng` are the **snapped cell center** — the values that go to Open-Meteo — so the cron never
   * needs a body row at all. `bodyCount` is diagnostic: it is how you notice that a re-import moved
   * lakes between cells, and how the D152 cardinality claims stay auditable rather than remembered.
   */
  weatherCells: defineTable({
    cellKey: v.string(),
    tier: literals(WEATHER_TIERS),
    lat: v.number(), // snapped center
    lng: v.number(), // snapped center
    /** Band-center elevation for a banded tier; absent on `filter` and on unbanded cells. */
    elevationM: v.optional(v.number()),
    bodyCount: v.number(),
    /**
     * The materialisation run that last wrote this row.
     *
     * ⚠ **Not a timestamp, and that distinction is a fixed bug.** `bodyCount` accumulates across the
     * pages of one run (a cell can straddle a page boundary) and must be *replaced* by a later run.
     * Discriminating those two cases on `updatedAt === now` looked fine and was wrong: two runs
     * landing in the same millisecond both read as "same run" and double-counted every body. A run id
     * cannot collide.
     */
    runId: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_key', ['cellKey'])
    // The cron's sweep: every cell of one tier, in a stable order so a batched run resumes cleanly.
    .index('by_tier_key', ['tier', 'cellKey']),

  /**
   * One row per tier recording the registry's materialisation run — **the debounce's memory.**
   *
   * ## ⚠ Why this is a table and not a timestamp read off `weatherCells`
   *
   * The debounce originally sampled `updatedAt` from whichever cell sorted first in a tier and treated
   * it as "when the registry was last reconciled". Two things were wrong with that, and the second one
   * is the one that actually loses data:
   *
   * 1. **The sample is arbitrary in *time*, not just in identity.** Each page of the walk stamps its
   *    rows with its own `Date.now()`, so the first-by-key cell may carry a clock from anywhere in the
   *    run — pagination orders by creation time, which has nothing to do with cell key.
   * 2. **A walk that *completes* after R has not necessarily seen the corpus as of R.** It has seen it
   *    as of its own *start*, and for rows it had already paged past, not even that. So an import
   *    landing mid-walk could be answered by a run that provably could not have seen it, and its
   *    changes would sit unregistered until the weekly cron — a body invisible to the sweep for up to
   *    seven days, which is exactly the silent staleness the registry's producer exists to prevent.
   *
   * Recording `startedAt` for a run that reached `completedAt` fixes both: it is an exact clock rather
   * than a sample, and it states the guarantee the walk can actually make — *this run saw every write
   * committed before `startedAt`*.
   *
   * `completedAt` absent means in flight. That is load-bearing too: a second walk starting while one
   * is running would give both runs' `pruneVacatedCells` a foreign `runId` to delete, and they would
   * take turns deleting each other's registry. Overlap is now resolved by `runId` — the newest run
   * owns the tier and the older one stands down at its next page.
   */
  weatherCellSyncs: defineTable({
    tier: literals(WEATHER_TIERS),
    /** The owning run. A page whose id no longer matches has been superseded and must stop. */
    runId: v.string(),
    /** When the walk began — the instant the completed run's guarantee is stated against. */
    startedAt: v.number(),
    /** Set only by the final page. Absent means in flight. */
    completedAt: v.optional(v.number()),
    /**
     * The tier's cells after the complete walk's prune (B01-8c): the registry's size, stamped by
     * `finishCellSync` so the page never counts `weatherCells`. Absent until the first complete walk
     * after the widen, and left alone by a walk with a failed page.
     */
    cellCount: v.optional(v.number()),
    /** The cells that walk's prune removed (B01-8c). */
    pruned: v.optional(v.number()),
  }).index('by_tier', ['tier']),

  /**
   * **Which filter-tier cell each body and bay sits in (A06h Workstream 5 / D159, D165).**
   *
   * The reverse of `bodyWeatherCell(body, 'filter')`: a cell is a pure function of a body's point,
   * but discovery needs *cell → bodies*, and Convex has no computed index. One row per body, plus one
   * per live bay of a giant — Champlain's ten bays sit in ten different cells and none of them is the
   * lake's own, so a bodies-only join would make *"which part of the lake matched"* unanswerable.
   * That is why this is a table and not a `weatherCellKeyB` field on `waterBodies` (there is no
   * array index either).
   *
   * Written by the registry walk (`backfillWeatherCells`), which already visits every body and bay
   * to compute their cells — so the join costs nothing extra, inherits the import-triggered
   * reconcile, and is pruned by the same `runId` rule as `weatherCells`.
   */
  bodyWeatherCells: defineTable({
    cellKey: v.string(), // the body's or bay's `filter` cell
    waterBodyId: v.id('waterBodies'),
    /** Present on a bay's row; absent on the body's own. */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    /**
     * `subAreaId !== undefined`, flattened so the bay rows can be indexed as a set. An optional
     * field's index is not sparse (rows lacking it sort first under `undefined`), so a range on
     * `subAreaId` alone cannot select "only bays" — see the optional-index note in the memory.
     */
    isBay: v.boolean(),
    /** The walk that last stamped this row — see `weatherCells.runId`. */
    runId: v.string(),
    updatedAt: v.number(),
  })
    // Discovery: every occupant of a matched cell.
    .index('by_cell', ['cellKey'])
    // The upsert key: a body's own row has no `subAreaId`, a bay's has one.
    .index('by_body', ['waterBodyId', 'subAreaId'])
    // The map's bay pass: every bay membership, ~128 rows, so a giant matched through a bay draws
    // undimmed.
    .index('by_bay', ['isBay', 'cellKey']),

  /**
   * **One rolling digest per filter-tier cell — what discovery actually reads (A06h / D159, D165).**
   *
   * ## Why not query `weatherDays`
   *
   * *"Three nights below 20°F and no snow since"* over 3,043 cells × a window of days is ~21,000
   * documents in one query, against the 16,384-document read cap — the headline use case would not
   * run. So the daily sweep reduces each cell's recent complete days to one small row holding
   * exactly what a filter asks about (`buildWeatherCellDigest` in core), rebuilt from the rows over a
   * bounded window after every ingest rather than kept incrementally, because the gap sweep can
   * rewrite a past day.
   *
   * ## Why the chain lengths are flat, indexed fields
   *
   * In a real January every cell in Vermont matches, so reading every digest and testing it is a
   * full-table read on the query that matters most. Four indexes — one per D164 threshold — let the
   * query walk from the requested length upward and read only digests that can match.
   *
   * `lat`/`lng` are the cell's snapped center, copied from the registry so the drive-time band and
   * the viewport can be applied to cells before a single body is read.
   */
  weatherCellDigests: defineTable({
    cellKey: v.string(),
    lat: v.number(),
    lng: v.number(),
    /** The newest complete day the digest describes, in the cell's own zone. */
    asOfDayMs: v.number(),
    daysKnown: v.number(),
    chains: v.array(
      v.object({
        thresholdF: literals(COLD_CHAIN_THRESHOLDS_F),
        nights: v.number(),
        startDayMs: v.number(),
        coldNightMask: v.number(),
        openEnded: v.boolean(),
        snowSinceStartCm: v.number(),
        snowUnknownDays: v.number(),
      }),
    ),
    nightsBelow32F: v.number(),
    nightsBelow20F: v.number(),
    nightsBelow10F: v.number(),
    nightsBelow0F: v.number(),
    updatedAt: v.number(),
  })
    .index('by_key', ['cellKey'])
    // The availability gate: "is there any digest fresh enough to answer?" — one indexed `first()`.
    .index('by_as_of', ['asOfDayMs'])
    .index('by_nights_32', ['nightsBelow32F'])
    .index('by_nights_20', ['nightsBelow20F'])
    .index('by_nights_10', ['nightsBelow10F'])
    .index('by_nights_0', ['nightsBelow0F']),

  /**
   * **Daily weather observations — an archive, not a cache (A06h / D153).**
   *
   * Everything else in this file's weather block expires. `weatherCache` prunes at 24 h because its
   * rows are *window summaries* reachable only inside their own hour bucket; `weatherForecastCache`
   * is garbage the moment its bucket passes. **A row here describes what happened between two past
   * instants, so it is true for ever** — it is written once and kept for the season, and
   * `storageHygiene` deliberately does not sweep it.
   *
   * Keyed on `(cellKey, dayMs)`. `tier` is redundant with the key's prefix and stored anyway, because
   * the corpus-wide filter (D159) and the gap detector both want to range-scan *all* cells of one
   * tier for a day, which a prefix cannot do.
   *
   * **`dayMs` is `Date.UTC(y, m, d)` of the lake's LOCAL date** — a sortable key, not an instant.
   * Hours are assigned to days by `localStampAt` against the response's IANA zone, hour by hour —
   * never by one `utc_offset_seconds`, and never from Open-Meteo's `iso8601` stamps, which both carry
   * the request-time offset for the whole span. Both DST transitions fall inside a skating season.
   */
  weatherDays: defineTable({
    cellKey: v.string(), // `weatherCellFor(tier, …).key`
    tier: literals(WEATHER_TIERS),
    dayMs: v.number(), // UTC-midnight encoding of the local calendar date
    localDate: v.string(), // `YYYY-MM-DD`, so a reader never reverses the encoding above

    /**
     * ⚠ **A missing day is stored as missing, never as a zero.** When `missing` is true every
     * measure below is absent and the row exists only to say "we looked and could not get this
     * day" — which is what stops the D159 filter from reading an absent day as *"no snow fell"*, the
     * most dangerous possible failure for a predicate whose job is finding lakes with no snow on
     * them. The gap detector (D161) re-requests these; they are not tombstones, they are retries
     * waiting to happen.
     */
    missing: v.optional(v.boolean()),
    /**
     * Where this row came from. `forecast` is Open-Meteo's forecast endpoint with `past_days` (the
     * ≤92-day window); `archive` is the ERA5-backed historical API, which D153 un-banned for exactly
     * the range where the forecast endpoint has no data; `borrowed` means a `browse` row filled from
     * its coarser `filter` parent (D161's recovery ladder, step 2) and is therefore honest about
     * being lower-resolution than its tier implies.
     */
    source: literals(WEATHER_DAY_SOURCES),

    /**
     * Seconds east of UTC at this cell on this day, DST included, as Open-Meteo resolved it.
     *
     * ⚠ **This is what makes `dayMs` reversible.** `dayMs` is UTC midnight of a *local* date, so
     * going the other way — from a stored UTC instant like `reports.skateEndTime` to the day key it
     * belongs to — needs the offset, and without it a caller floors to a UTC day and misfiles every
     * evening by one day. Free in every response and previously thrown away; see `localDayMsAt`.
     */
    /**
     * The offset **this date** was on, in seconds east of UTC.
     *
     * ⚠ **It did not always mean that, and the difference lost calibration windows.** Open-Meteo
     * returns one `utc_offset_seconds` for a whole response, and the ingest stamped it on all 92
     * days — so a backfill run in July gave every January row EDT. Anything reading it as a
     * date-specific offset (the D160 calibration did) was an hour out for half the archive, which
     * near local midnight moves the calendar date and shifts a 60-day window by one.
     *
     * Rows written since carry the real per-date offset, derived from {@link timeZone}. Older rows
     * still hold the response-wide value and are corrected on their next refetch — so prefer
     * `timeZone` and treat this as the fallback it is.
     */
    utcOffsetSeconds: v.optional(v.number()),
    /**
     * The IANA zone for the cell, e.g. `America/New_York`.
     *
     * The only field here from which a calendar date is knowable exactly: it carries the transition
     * instants, so it resolves both the hour spring-forward doubles and the one fall-back removes,
     * neither of which any offset can.
     */
    timeZone: v.optional(v.string()),

    /**
     * Hours observed. **NOT always 24** — DST days are 23 or 25, and *today's row is partial by
     * design* (the fetch asks for `forecast_days: 1` so a reader can see what is happening now).
     * A consumer summing a window must test `isCompleteDay`, not merely that the field is present.
     */
    hours: v.optional(v.number()),
    minTempC: v.optional(v.number()),
    maxTempC: v.optional(v.number()),
    meanTempC: v.optional(v.number()),
    /** Min across [prev 18:00, this 09:00) local. Absent when that window was not fully observed. */
    nightMinTempC: v.optional(v.number()),
    hoursBelowFreezing: v.optional(v.number()),
    hoursAboveFreezing: v.optional(v.number()),
    freezingDegreeHours: v.optional(v.number()),
    thawDegreeHours: v.optional(v.number()),
    precipitationMm: v.optional(v.number()),
    rainMm: v.optional(v.number()),
    snowfallCm: v.optional(v.number()),
    maxSnowDepthM: v.optional(v.number()),
    /** ⚠ A duration, never a melt proxy — an hour at noon and an hour at dusk are not the same hour. */
    hoursOfSun: v.optional(v.number()),
    insolationWhM2: v.optional(v.number()),
    /** Shortwave × (1 − albedo): the energy the surface kept. Albedo swings ~6× on snow cover alone. */
    absorbedInsolationWhM2: v.optional(v.number()),
    /** Hours both above freezing and genuinely sunlit — the "soft, sticky surface" mechanism. */
    sunlitThawHours: v.optional(v.number()),
    /**
     * Enhanced temperature-index melt estimate, mm water-equivalent.
     *
     * ⚠ **Model-internal (D3 / D150).** Read by the season-close signal and D160's operator
     * instrument; never served to a skater client in any unit or under any label.
     */
    meltIndexMm: v.optional(v.number()),
    maxWindKph: v.optional(v.number()),
    maxWindGustKph: v.optional(v.number()),
    windRunKm: v.optional(v.number()),
    /** Hours per 16-point sector, index 0 = N clockwise. Empty when no hour carried a direction. */
    windSectorHours: v.optional(v.array(v.number())),
    /** Mean wind across freezing hours — the calm-freeze/black-ice signal. Absent when nothing froze. */
    freezingHoursMeanWindKph: v.optional(v.number()),
    freezingHoursMaxWindKph: v.optional(v.number()),

    fetchedAt: v.number(),
  })
    // The upsert key. Every write goes through it, so a retried or overlapping cron cannot
    // double-insert and the gap detector can re-request a day it already holds.
    .index('by_cell_day', ['cellKey', 'dayMs'])
    // The corpus-wide scan: "every filter-tier cell for this day" (D159), and the gap sweep.
    .index('by_tier_day', ['tier', 'dayMs']),

  /**
   * **Hourly weather, for the timeline chart only (A06h Workstream 4).**
   *
   * ## Why this is not four more columns on `weatherDays`
   *
   * It was going to be, and that would have been a mistake with a name in this repo's history.
   * `weatherDays` is **range-scanned corpus-wide** — by the D159 filter, by `sweepWeatherDayGaps`,
   * by `tierHasDay` — and Convex bills read I/O by the whole document. Adding ~96 numbers to a row
   * roughly triples it, so every one of those scans would pay for hourly data it never reads. That
   * is the shape of the A06d access load that cost 105 GB and disabled the deployment.
   *
   * It is also the one table `storageHygiene` deliberately never sweeps, because a past observation
   * stays true for ever — so the growth would have been permanent as well as corpus-wide.
   *
   * A separate table keeps the daily row exactly as lean as the scans need, and puts the hourly
   * payload behind a lookup that only the drawer performs.
   *
   * ## ⚠ `browse` tier only, and that is a cost decision rather than an oversight
   *
   * `filter` cells are swept daily for the entire corpus — ~3,043 cells — to answer *questions about
   * days* ("three nights below 20°F, no snow since"). Nothing corpus-wide asks an hourly question,
   * and storing hourly for that sweep would write ~3,000 rows a day for ever to serve a chart nobody
   * opened. `browse` cells are created lazily, when a person actually opens a lake, so this table
   * grows with attention rather than with the corpus.
   *
   * ## What it costs at the provider: nothing
   *
   * The hourly series is **already fetched** — `fetchLocalHourly` pulls it, `summarizeWeatherDays`
   * reduces it to scalars, and the hours were dropped on the floor. This stores what was already in
   * hand. The only new Open-Meteo cost in this workstream is `weather_code`, which is a variable
   * count change, not an extra request.
   *
   * Keyed on `(cellKey, dayMs)` exactly like `weatherDays`, so the two are joined by the key a caller
   * already has and a day's hours are one lookup rather than 24.
   */
  weatherHours: defineTable({
    cellKey: v.string(),
    dayMs: v.number(), // UTC-midnight encoding of the local date — the same key `weatherDays` uses
    localDate: v.string(),

    /**
     * The day's observed hours, ascending.
     *
     * ⚠ **Not always 24, and `localHour` is stored per hour rather than implied by array position.**
     * DST days are 23 or 25 hours and both transitions fall inside a skating season, so an array
     * indexed by position would misattribute every hour after the change. Storing the local hour the
     * lake actually experienced is what lets the chart place a mark without a timezone database.
     */
    /**
     * Which generation of `storableHour` wrote this row — see `HOURLY_ROW_VERSION`.
     *
     * ⚠ Absent means version 1, from before the stamp existed. The panel treats an out-of-date row as
     * a gap so the next drawer-open rewrites it, which is what stops a newly-added hourly field from
     * being invisible for ever on every cell anyone had already opened.
     */
    version: v.optional(v.number()),
    hours: v.array(
      v.object({
        localHour: v.number(),
        temperatureC: v.number(),
        precipitationMm: v.optional(v.number()),
        rainMm: v.optional(v.number()),
        snowfallCm: v.optional(v.number()),
        snowDepthM: v.optional(v.number()),
        windSpeedKph: v.optional(v.number()),
        /**
         * Degrees meteorological — the direction wind blew **from**.
         *
         * Free in the same response as the speed (`wind_direction_10m` has been in `HOURLY_VARS`
         * since Workstream 3, for the daily sector histogram) and simply not carried through to the
         * hourly row at first. Multiplied against the body's `fetchProfileM` it is what separates
         * "it was windy" from "the wind had 3 km of open water behind it".
         */
        windDirectionDeg: v.optional(v.number()),
        shortwaveWm2: v.optional(v.number()),
        /**
         * WMO code — the only input that can name sleet, ice pellets or freezing drizzle.
         *
         * Optional because rows written before `weather_code` joined `HOURLY_VARS` will not have it,
         * and those rows are still perfectly good: `precipitationKind` falls back to the
         * rain/snow/temperature derivation, which still catches freezing rain (liquid at or below
         * 0°C) — the type that most changes a skating surface.
         */
        weatherCode: v.optional(v.number()),
      }),
    ),
    fetchedAt: v.number(),
  })
    // The only access pattern: one cell, a range of days, for one open drawer. There is deliberately
    // no `by_tier_day` twin — nothing corpus-wide reads this table, and adding the index would
    // invite exactly the scan the split exists to prevent.
    .index('by_cell_day', ['cellKey', 'dayMs']),

  /**
   * **Outbound third-party API call counts, one row per provider per UTC day (A06h / D158).**
   *
   * D158 makes buying Open-Meteo's $319/yr plan conditional on *"sustained use above ~7,000
   * calls/day"* — a trigger that could not fire, because nothing in the weather path counted
   * anything. No token bucket, no rate limiter, no metric. This is the counter that trigger reads.
   *
   * **It is a meter, not a limiter.** Nothing blocks on it. A limiter that silently dropped weather
   * fetches would degrade the app to protect a budget the founder would rather simply pay, and it
   * would do so invisibly. Counting makes the decision visible and leaves it to a human.
   *
   * Deliberately generic in `provider` so the ORS drive-time path (which has its own per-endpoint
   * quota, and whose 403-not-429 out-of-quota behavior is already a known trap) can share it.
   */
  externalApiCalls: defineTable({
    provider: v.string(), // 'open-meteo' | 'ors' | …
    dayMs: v.number(), // UTC midnight — a billing day, not a local one
    calls: v.number(), // HTTP requests actually issued
    /**
     * Open-Meteo bills fractionally: roughly `ceil(days/14) × (vars/10)`, so a 92-day backfill with
     * 14 variables is ~9 billed calls in one request. Tracking both means the trigger can read the
     * number the provider actually counts rather than the one we find easiest to measure.
     */
    weightedCalls: v.number(),
    updatedAt: v.number(),
    /**
     * The day's **base quantity** where a meter's unit isn't calls (B01-8f, D219): Fly's settled
     * machine time in ms (`fly`, added at each pump flush), R2's bytes stored (`r2`, a reading the
     * day's last read sets, not adds). Integer. Absent on the call-counted meters (`open-meteo`,
     * `ors`, `resend`), whose quantity is their calls or weighted calls (core's `rollupMeterMonth`).
     */
    quantity: v.optional(v.number()),
    /**
     * Of `quantity`, what the one-time Fly backfill added from attempts settled before the live
     * meter began (`ledgerMeters.backfillFly`). Present only on the rows it touched: its re-run guard.
     */
    backfilled: v.optional(v.number()),
    /**
     * The provider's own running count for its billing period, as its newest answer of the day
     * said, and when (B08): Resend's `x-resend-monthly-quota`, emails sent and received since its
     * billing day. Present only on `resend` rows from sends that carried the header.
     */
    providerCount: v.optional(v.number()),
    providerCountAt: v.optional(v.number()),
  }).index('by_provider_day', ['provider', 'dayMs']),

  // ── B01-8f: the Cost Ledger (D219, D227, D360–D363) ────────────────────────────────────────────

  /**
   * **An invoice the founder typed in** (B01-8f, ruling 3): a provider, the first month it covers, how
   * many months it covers (an annual bill is 12, spread evenly: D363), and the amount in integer
   * cents, accepted as typed — no link, no file. Written only by `ledger.ts` under
   * `machinery.ledger`, each write an audit row on `ledgerInvoice`. A delete is soft (`deletedAt`):
   * the row stays for its undo and its history, and every read skips it. Several invoices may cover
   * one provider-month; they add up. `lastMonth` is derived from `month` and `monthsCovered` by the
   * one writer, so a season's read is one range (`by_last_month` from the season's first month).
   */
  ledgerInvoices: defineTable({
    provider: literals(LEDGER_PROVIDER_KEYS),
    /** For `other` only: what it is (≤ 60), and whether it runs the app or is tooling. */
    otherName: v.optional(v.string()),
    otherUse: v.optional(literals(LEDGER_USES)),
    /** The first month it covers, `YYYY-MM` (UTC). Never after the month it was entered in. */
    month: v.string(),
    /** 1–36. */
    monthsCovered: v.number(),
    /** The last month it covers: `month` + `monthsCovered` − 1. */
    lastMonth: v.string(),
    /** Integer cents, 1 … 10,000,000. */
    amountCents: v.number(),
    /** The provider's invoice number, if typed (≤ 60). */
    number: v.optional(v.string()),
    /** What it covers, if the provider's line is unclear (≤ 500). */
    note: v.optional(v.string()),
    createdBy: v.id('profiles'),
    createdAt: v.number(),
    updatedBy: v.id('profiles'),
    updatedAt: v.number(),
    deletedBy: v.optional(v.id('profiles')),
    deletedAt: v.optional(v.number()),
  })
    .index('by_last_month', ['lastMonth'])
    .index('by_provider_month', ['provider', 'month']),

  /**
   * **A version of a meter's price or free-tier limit** (B01-8f, D227, D362): append-only. A change
   * is a new row from an effective UTC day, never an overwrite; the version in force on a day is the
   * newest unwithdrawn row with `effectiveDay` ≤ that day (core's `priceInForce` / `limitInForce`). A
   * row that `stops` ends the price or limit from its day. A backdated price reprices every metered
   * day since — dollars are never stored, so the reads price at the versions as they stand, and the
   * `set_rate` audit row records the days touched and the cents before and after. `withdrawnAt` is
   * set only by the undo of the write that added it. Nothing is seeded that the founder hasn't typed
   * (D219): no row exists until he sets one.
   */
  ledgerRates: defineTable({
    meter: literals(LEDGER_METER_KEYS),
    kind: literals(LEDGER_RATE_KINDS),
    /** UTC midnight the version starts on; up to a year ahead (a scheduled change). */
    effectiveDay: v.number(),
    /** `price`: integer micro-dollars per the meter's unit. Absent when it stops. */
    priceMicros: v.optional(v.number()),
    /** `limit`: integer base units over `period`. Absent when it stops. */
    limitBase: v.optional(v.number()),
    period: v.optional(literals(LEDGER_LIMIT_PERIODS)),
    /** From this day there is no price (or no limit). */
    stops: v.boolean(),
    note: v.optional(v.string()),
    setBy: v.id('profiles'),
    setAt: v.number(),
    withdrawnBy: v.optional(v.id('profiles')),
    withdrawnAt: v.optional(v.number()),
  }).index('by_meter_kind_day', ['meter', 'kind', 'effectiveDay']),

  /**
   * **One meter's UTC month, rolled up** (B01-8f, ruling 4, D360): its day quantities (only days with
   * a row, at most 31), total and busiest day, in the meter's integer base units, so the ledger's
   * reads price a season from ≤ 60 small rows and never read the day rows. Written only by
   * `ledgerRollup.rollupMonths`, a job the six-hourly *roll up operator metrics* tick fans out (no new
   * cron), for the current and the previous month, patching a row only when it changed. Up to six
   * hours behind the meters. No dollars: a price change reprices at read.
   */
  ledgerMonths: defineTable({
    month: v.string(),
    meter: literals(LEDGER_METER_KEYS),
    days: v.array(v.object({ day: v.number(), quantity: v.number() })),
    total: v.number(),
    peak: v.number(),
    /** The busiest day of the month, or absent with no days. */
    peakDay: v.optional(v.number()),
    /** The provider's own count, newest read in the month, and when (core's `LedgerProviderCount`). */
    providerCount: v.optional(v.number()),
    providerCountAt: v.optional(v.number()),
    computedAt: v.number(),
  }).index('by_month_meter', ['month', 'meter']),

  /**
   * Cached NWS active alerts (A06c §2.5, D74) — the advisory layer, kept strictly apart from the
   * physics source.
   *
   * **One row per (state, alert), refreshed by a cron that polls five states.** Alerts are issued
   * over zones and counties, so state-level polling serves every body in the state and the read cost
   * is independent of corpus size. A body spanning two states legitimately matches rows under both,
   * which is why the alert's own `states` array is stored alongside the row's single `state`: the
   * former is what the core matcher reads, the latter is what a per-state replace keys on.
   *
   * Nothing on this table ever reaches a calculation. It is text, a severity string and a set of
   * zone ids.
   */
  weatherAlerts: defineTable({
    state: v.string(), // the state this row was polled under — the replace key
    alertId: v.string(), // NWS `properties.id`
    event: v.string(), // "Winter Storm Warning"
    headline: v.optional(v.string()),
    severity: v.string(), // NWS's own vocabulary, deliberately unmapped
    areaDesc: v.optional(v.string()),
    // NWS `properties.sent` — when they issued THIS version of the alert. The authoritative
    // comparator when two states hold copies of one alert, because it is a property of the message
    // rather than of our polling; our `fetchedAt` is only a tiebreak. See `alertVersionRank`.
    sentMs: v.optional(v.number()),
    onsetMs: v.optional(v.number()),
    endsMs: v.optional(v.number()),
    // Forecast-zone AND county ids, both spaces in one array. The area step (D510) reads the UGC
    // ids among them (`NYZ034`, `MAC005`) against `nwsZones`.
    zones: v.array(v.string()),
    // NWS's own outline of where the alert applies, on the products that draw one (a river Flood
    // Warning's reach). Where present it places the alert alone (D510). A few vertices; never sent
    // to a client.
    polygon: v.optional(outlineGeometry),
    states: v.array(v.string()),
    fetchedAt: v.number(),
  })
    .index('by_state', ['state'])
    .index('by_alert_id', ['alertId'])
    // Staleness sweep. A range read on `fetchedAt` is safe here — unlike the optional-field indexes
    // on `waterBodies`, this column is required, so there is no `undefined` band sorting first.
    .index('by_fetched_at', ['fetchedAt']),

  /**
   * **The NWS zones an alert has named** (D510): forecast zones and counties of the covered states,
   * each fetched from NWS the first time a kept alert names it and again when it has gone old
   * (`ALERT_AREA` in `@skating/core`). A row with a `bbox` has its shape in `nwsZoneShapes`; a row
   * without one is a zone NWS gave no usable shape for, whose alerts are shown to its whole state.
   * The box is the prefilter: a lake page reads a shape only when the lake's box meets it.
   */
  nwsZones: defineTable({
    zoneId: v.string(), // NWS's UGC id: "NYZ034" (forecast zone) / "MAC005" (county)
    state: v.string(), // the id's first two letters; the read key
    name: v.optional(v.string()), // "Western Clinton", as NWS names it; for a person reading the table
    bbox: v.optional(bbox),
    fetchedAt: v.number(),
  })
    .index('by_zone_id', ['zoneId'])
    .index('by_state', ['state']),

  /** A zone's shape, simplified (about 110 m), apart from its row so the box can be read without it. */
  nwsZoneShapes: defineTable({
    zoneId: v.string(),
    polygon: outlineGeometry,
  }).index('by_zone_id', ['zoneId']),

  reports: defineTable({
    authorId: v.id('profiles'),
    waterBodyId: v.id('waterBodies'),
    point: latLng, // representative point (geo index)
    /**
     * Whether the author placed `point` (a put-in pin, or a GPS start), set `true` at create when
     * the report came with a point and on an edit that moves it. **Absent means `point` is the
     * lake's default** (`waterBodies.centroid`), which is no put-in and on no bay: the share map draws
     * no put-in for it, the derived put-in clusters leave it out, and it takes no bay membership
     * (B08-3b's live test, 2026-12-17). Its `place` is still stamped from it: that's the lake's own
     * location, and the per-state counts read its state. Rows
     * from before it existed read as unplaced; none were real reports.
     */
    pointPlaced: v.optional(v.boolean()),
    // When the skater **left the ice** — the primary sort key everywhere (D28; Phase 05 rename of
    // `skateTime`). The freshest read of the ice is the one from whoever got off latest.
    skateEndTime: v.number(),
    // Optional — when they got *on* the ice. Duration is DERIVED (end − start), never stored (Phase 05).
    skateStartTime: v.optional(v.number()),
    // Point-derived location label, stamped at create from `point` (put-in pin / GPS start) via the
    // `adminAreas` resolver — so a multi-town/-state body shows WHICH side the skater put in from
    // (Phase 05). Card reads "{body} · {town or county}, {state}". Optional ⇒ migration-free.
    place: v.optional(
      v.object({
        town: v.optional(v.string()),
        county: v.optional(v.string()),
        state: v.optional(v.string()),
      }),
    ),
    // The named sub-area this report's `point` falls in (A02 / D60), stamped at create by the
    // smallest-containing rule (Decision 9) and re-stamped by `subAreas.restampParent` whenever the
    // parent's sub-areas are redrawn, renamed or delisted. **Flat, not a nested object**, so the
    // bounty gate can index `['subAreaId', 'moderationStatus', 'skateEndTime']` without a dotted
    // path through an optional. `subAreaName` is denormalized for the feed card — a rename is
    // therefore a re-stamp, not just a patch on one row. Absent ⇒ this body has no sub-areas, or the
    // point sits outside all of them (open water on a lake with named bays).
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    subAreaName: v.optional(v.string()),
    /**
     * Every bay this report is a member of, primary first (A09 / D175) — the `subAreaId` above is the
     * **label** (finest place, the weather strip's point); this is the **membership** (every place
     * that contains it). Filled from the track's sampled points when the report is activity-sourced
     * — a skate that spends an hour in two bays lists both — and stored only when there is more
     * than one, the `gpsActivities.waterBodyIds` convention; a pin-only report keeps the single
     * stamp. `subAreaNames` mirrors it one-for-one so the list-form location line costs no reads.
     * The indexable copy is the `reportSubAreas` join below.
     */
    subAreaIds: v.optional(v.array(v.id('waterBodySubAreas'))),
    subAreaNames: v.optional(v.array(v.string())),
    reportTime: v.number(), // when submitted (may be later, offline sync)
    source: literals(REPORT_SOURCES),
    // Set when source == activity, and cleared when the track is erased with its account while the
    // report stays (D485): `source` keeps saying the report was filed from a track.
    activityId: v.optional(v.id('gpsActivities')),
    /**
     * The Post this Report belongs to (A10 / D186). Optional only because the rows predate Posts —
     * `posts.backfillFromReports` gives every existing report a Post of its own, and every create
     * path after A10-2 writes one. **`eq()` reads only** on `by_post`: an optional field's index is
     * not sparse, and a range would walk every un-backfilled row first.
     */
    postId: v.optional(v.id('posts')),
    /**
     * The A06d access point the skater tapped as their put-in (A10 §7). `point` stays the
     * representative coordinate (the pin or the GPS start); this is the *named* thing it snapped
     * to, when it did (D198), so a condition chip has a target and the card can say "from the boat
     * launch". Absent when the point snapped to nothing.
     */
    putInId: v.optional(v.id('putIns')),
    /**
     * The lot the skater parked at, whether or not they said what they found there. It says where and
     * nothing of how it was. Kept back with the put-in (`showPutIn`), and never indexed: a lot can be
     * taken away under it, and reads as none.
     */
    parkingAreaId: v.optional(v.id('parkingAreas')),
    /**
     * The author's own line about a put-in they placed by hand (D742): a spot no launch or lot stands at has
     * no lake page to be told on, so it's kept here alone. Free text, and where they got on besides, so it's
     * kept back with the put-in (`redactPutIn`), and cleared with the rest of what they typed
     * (`reportRedaction`).
     */
    gettingOnNote: v.optional(v.string()),
    /**
     * How exact `skateEndTime` is (A10 / D192): `gps` from a track, `minute` from the sheet's
     * pinned open-time chip, `half_hour` from the ladder or the picker. Absent on every pre-A10 row
     * and on a client that predates the sheet — the reader treats absent as "unstated".
     */
    skateEndPrecision: v.optional(literals(SKATE_END_PRECISIONS)),
    /**
     * How the author saw the ice (A10 / D191): on it, from shore, or secondhand. **No backfill** —
     * absent means unstated, and stamping `on_ice` onto three seasons of rows would manufacture a
     * claim nobody made. The sheet fills nothing in either: not answered is absent (D555).
     */
    observedFrom: v.optional(literals(OBSERVED_FROM)),
    /**
     * What the author saw rather than skated (A10 / D189, located by D210): still open, skim,
     * frozen over, snow-covered, each with an optional `where`. From shore or secondhand any
     * sighting; from the ice only one located to a part of the body (`sightingAllowedFrom`, enforced
     * by `validateReportInput`, never assumed by a reader). Written only when non-empty. The single
     * pre-D210 `sighting` was widened beside it, lifted by `reports.backfillA10Shapes` and narrowed
     * away in A10-9; the mutation args still take it.
     */
    sightings: v.optional(v.array(locatedChip(SIGHTINGS))),
    // --- Ice description (surface, NOT a safety verdict, D3) ---
    /**
     * Located chips (A10 / D193): `{ type, where?, note? }` so "black ice, north end" is one chip.
     * Every reader goes through `iceTypeKeys` / `surfaceTagKeys` in core, never the array itself.
     * The mutation args still accept the bare key (an un-updated phone, a queued draft); the
     * validator lifts it. Widened → deployed → backfilled (`reports.backfillA10Shapes`) → narrowed
     * to the object, all in A10-1.
     */
    iceTypes: v.array(locatedChip(ICE_TYPES)),
    surfaceTags: v.array(locatedChip(SURFACE_TAGS)),
    skateQuality: v.optional(literals(SKATE_QUALITIES)),
    /**
     * Who the ice is for (A10 / D190) — the second axis of *How was it?*. `dont_go` lives here, not
     * at the bottom of the quality scale, so that "great" can never read as "safe" (D3).
     */
    suitability: v.optional(literals(SUITABILITIES)),
    iceThickness: v.optional(iceThickness),
    /**
     * How the author was out there on ice under 2″ (D502): how far they went, what they had, whether
     * anyone was with them. Every part is optional, and it is kept only while the report carries the
     * thin-ice warning, or, for what they had, while someone went through (D542; `validateReportInput`).
     */
    thinIceContext: v.optional(thinIceContext),
    // Someone went through the ice (D503). Its `outcome` never reaches a reader who isn't the author or staff.
    accident: v.optional(accident),
    // When its one alert was sent: what a second report of the same accident is checked against. This, the
    // next and the staff mail's are kept if the section is removed, so putting it back tells nobody twice.
    accidentAlertedAt: v.optional(v.number()),
    // What that alert was about, as it went: an edit since doesn't change what people were told.
    accidentAlertedFor: v.optional(
      v.object({
        at: v.optional(v.number()),
        skateEndTime: v.number(),
        subAreaId: v.optional(v.id('waterBodySubAreas')),
      }),
    ),
    // When it was settled that no alert goes: another report's covered the accident, or it was a week old.
    accidentAlertSkippedAt: v.optional(v.number()),
    // When the section was last added, while its alert is undecided: only the decision lined up then counts.
    accidentAddedAt: v.optional(v.number()),
    // What staff were mailed about it: that it was posted, then badly hurt or died, once each however often
    // the answer changes.
    accidentStaffMailed: v.optional(v.array(literals(ACCIDENT_STAFF_NEWS))),
    /**
     * Snow (A10 / D194): coverage, whether it mattered, drifts, a depth. The pre-A10 `snowCoverCm`
     * was backfilled into `snow.depthCm` and dropped; the mutation args still accept the number.
     */
    snow: v.optional(snow),
    // --- Conditions AT skate time (may be auto-filled from Open-Meteo, D19) ---
    conditions: v.optional(
      v.object({
        airTempC: v.optional(v.number()),
        windSpeedKph: v.optional(v.number()),
        windDir: v.optional(v.string()),
        sky: v.optional(literals(SKY_CONDITIONS)),
        precip: v.optional(literals(PRECIP_TYPES)),
        source: literals(CONDITION_SOURCES),
      }),
    ),
    photoIds: v.array(v.id('photos')),
    notes: v.optional(v.string()),
    // Per-report private-property opt-out (Phase 04, decision #7): when false, the map suppresses the
    // precise put-in pin derived from this report's `point` but keeps the coarse `place` label — we
    // hide a marker, we never scrub location. Default true; optional ⇒ migration-free.
    showPutIn: v.optional(v.boolean()),
    // No visibility field — every report is public (D13). Minors can't create reports (D41).
    // Client-generated dedup key for the mobile offline draft queue (Phase 02a §6.2/D30): a draft carries one
    // key from capture, so a reconnect flush whose ack was lost can retry `reports.create` and get
    // the same report back instead of a duplicate. Optional ⇒ migration-free (web/online omits it).
    idempotencyKey: v.optional(v.string()),
    moderationStatus: literals(MODERATION_STATUSES), // default visible (D32)
    // Soft "conflicting reports" indicator (Phase 10 / D56 §7): set when another recent report on this
    // body strongly disagreed AND the weather-since didn't explain the change. A disclosure for skaters
    // (both reports show it) so the human judges the disagreement — NOT a trust penalty (D50 stays
    // boost-only) and NEVER hides the report (D3). Absent ⇒ no known conflict. **Symmetric** — both sides
    // of a disagreement carry it.
    conflicting: v.optional(v.boolean()),
    // The escalation half of the contradiction signal (Phase 10 / D56 §7b) — set when this report is the
    // weather-unexplained, **un-corroborated minority** against a *more-corroborated* opposing report. Drives
    // the author's private `contradictionCount`; recomputed each settle, so a report that later earns
    // corroboration clears it (self-correcting, order-independent — never the corroborated majority). NOT a
    // trust penalty, NOT shown to skaters (that's `conflicting`). Absent ⇒ not a settled contradiction.
    contradiction: v.optional(v.boolean()),
    hazardIdsCreated: v.array(v.id('hazards')),
    /**
     * Hazards its author had marked that day and unticked as they wrote this (D655): the report doesn't say
     * *Also marked by* of them. Absent on a report from before anyone was asked, which leaves none out. The
     * author's and staff's only (`servedReport`).
     */
    hazardIdsLeftOut: v.optional(v.array(v.id('hazards'))),
    /**
     * This report hides its launch and its track has been erased with its author's account (D485): as the
     * track went, the photos it held back near its ends lost their spots for good (D746), so the ones
     * left can be shown. Only ever `true`. Absent with the track gone ⇒ nobody checked them, and a
     * reader gets only the spots picked by hand. Staff's only (`servedReport`).
     */
    trackPhotosChecked: v.optional(v.boolean()),
    /**
     * Hazards this report answered about whose author has answered about them again since, somewhere else:
     * a skater has one answer on a hazard, so the later one took this one's place (`hazardConfirmations`).
     * Kept so the report's page says that, and never looks as if it had said nothing. `verdict` is what it
     * said, for who may be told and never shown as if it still stood. The author's and staff's only
     * (`servedReport`); a page asks `hazardAnswers.inReport`.
     */
    answeredAgain: v.optional(
      v.array(v.object({ hazardId: v.id('hazards'), verdict: literals(HAZARD_CONFIRM_VERDICTS) })),
    ),
    /**
     * The sightings (`sightingKey`) whose hazard its author has moved on the map since: the report still
     * says what was seen, and where it was put first isn't told as where it is (D615). The hazard's own row
     * has that.
     */
    movedSightings: v.optional(v.array(v.string())),
    /**
     * Of `movedSightings`, the ones whose hazard its author then took off the map, and with them what each
     * hazard filed with the form was (`drawnHazardKey`) that went the same way: the report tells its
     * author that (D624), nobody where it was, and staff alone are served it besides. Absent on a report from
     * before this was kept, which says only that it's part of the lake.
     */
    movedThenTakenBack: v.optional(v.array(v.string())),
    createdAt: v.number(),
    updatedAt: v.number(),
    /**
     * When the **author** last edited this report (A06f) — the `comments.editedAt` precedent, and the
     * only honest basis for an "· edited" byline.
     *
     * **Deliberately not `updatedAt`.** That field moves for reasons the author had nothing to do
     * with: the conditions autofill backfills Open-Meteo's weather hours after posting, and the
     * summary recompute touches the row too. A byline derived from `updatedAt` would accuse people of
     * edits they never made — and would do it to *every* report, since almost all of them get
     * autofilled. Optional ⇒ absent on every report never edited, which is the great majority.
     */
    editedAt: v.optional(v.number()),
    /**
     * When the author deleted this (D248): set by the author's own delete, and never cleared.
     * Author-deleted content never comes back — no restore, no undo, no Post choice.
     * Absent ⇒ the author hasn't withdrawn it.
     */
    authorDeletedAt: v.optional(v.number()),
    /**
     * When this withdrawn item is to be erased (D248): set at the author's deletion to 30 days on,
     * cleared while a moderator's verdict or an open flag holds it, and set again when the hold
     * clears — to the later of the deletion + 30 days and that moment. Written only by
     * `lib/eraseClock.refreshEraseClock`, so the erasure sweep's range holds nothing but due work.
     * Absent ⇒ not withdrawn, or held, or already erased.
     */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
  })
    .index('by_water_body_skate_end_time', ['waterBodyId', 'skateEndTime'])
    // Per-body feed, paginated (infinite scroll). `moderationStatus` leads so the gate is applied
    // *in* the index (only `visible`, D32) rather than after `paginate` — the same reasoning as the
    // global feed index: a page of all-hidden reports mustn't come back empty with `isDone: false`.
    .index('by_water_body_moderation_and_skate_end_time', [
      'waterBodyId',
      'moderationStatus',
      'skateEndTime',
    ])
    // A digest email's lake (`lib/notificationEmailDetail`): the visible reports posted in its
    // window, by posting time — a report posted today can describe a skate days back.
    .index('by_water_body_moderation_created', ['waterBodyId', 'moderationStatus', 'createdAt'])
    // The sub-area-scoped reads (the bay feed, the bay bounty gate) moved onto the `reportSubAreas`
    // join in A09 — a report can be a member of two bays, and an index over one `subAreaId` column
    // cannot see it under the second. The old `by_sub_area_moderation_and_skate_end_time` index
    // was dropped with them: an unread index is write amplification plus a trap.
    .index('by_author', ['authorId'])
    // A person's own deletions, newest first — the People page's recently deleted list (D248). Read
    // with a lower bound: the field is optional, and an absent value sorts first.
    .index('by_author_deleted', ['authorId', 'authorDeletedAt'])
    // The erasure sweep (D248): a `gt(0).lte(now)` range holds only due work (`lib/erasure`).
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    // Newest-first author history for the profile page, bounded by a `.take()` on skate-end time so a
    // prolific reporter's page never `.collect()`s an unbounded set (D13).
    .index('by_author_skate_end_time', ['authorId', 'skateEndTime'])
    // The global cross-body newsfeed sort/paginate index — newest skate-end time first (Phase 05, D28).
    // `moderationStatus` leads so `listFeed` filters the moderation gate *in* the index (only
    // `visible`, D32) rather than after `paginate`, which would let a page of all-hidden reports
    // return empty with `isDone: false` and strand the feed on its empty state.
    .index('by_moderation_and_skate_end_time', ['moderationStatus', 'skateEndTime'])
    // Submission-time (not skate-time) day slices for the analytics rollup (Phase 07-2). Deliberately
    // NOT the skate-end index: an offline report syncs days after the skate, so "what landed today"
    // and "what ice was skated today" are different questions and the photo-orphan sweep needs the
    // former (a photo is attached at create, whatever the skate time claims).
    .index('by_created_at', ['createdAt'])
    .index('by_idempotency_key', ['idempotencyKey']) // offline-flush dedup (Phase 02a §6.2/D30)
    // The Post's Reports, in the Post's own `reportIds` order (A10). `eq()` only — see `postId`.
    .index('by_post', ['postId'])
    // Whether any report names a put-in: a put-in placed by hand is removed by its undo only while
    // nothing hangs off it, and a report filed from it counts (B01-6b, D313). `eq()` only: the
    // field is optional, and an index on it is not sparse.
    .index('by_put_in', ['putInId'])
    // The accident alerts already sent on one lake (D503), whatever became of the report. Read with a
    // lower bound: the field is optional, and an absent value sorts first.
    .index('by_water_body_accident_alerted', ['waterBodyId', 'accidentAlertedAt'])
    // How many alerts one person's reports have sent lately.
    .index('by_author_accident_alerted', ['authorId', 'accidentAlertedAt']),

  /**
   * **What may lead Latest** (D503): one row for each report of an accident recent enough to, until when.
   * It only says where to look: every read goes back to the report (`lib/accidentNotices`), so one taken
   * down, flagged, or with the section taken out isn't shown, and it holds no lake for a merge to move.
   */
  accidentNotices: defineTable({
    reportId: v.id('reports'),
    /** `accidentStripUntil`, from when the section was first added. */
    expiresAt: v.number(),
    /** When the section was first added. */
    createdAt: v.number(),
    /** Staff took it out of the strip, and off its lake's page. An edit doesn't bring it back. */
    hiddenAt: v.optional(v.number()),
    /** Written as it runs out, so a page left open is told (`accidents.endNotice`). Nothing reads it. */
    endedAt: v.optional(v.number()),
  })
    .index('by_expires', ['expiresAt'])
    .index('by_report', ['reportId']),

  /**
   * **A Post: the narrative, the photo set, the ordering, and one or more Reports** (A10 / D186).
   *
   * A Report stays what it is — one body, one visit, one `skateEndTime`, every downstream consumer
   * unchanged. A Post is what the newsfeed and the profile show; the body page and the map show
   * Reports. It resolves every multi-thing report the corpus writes with one move: the Champlain
   * circumnavigation is one Post with several Reports; the before-and-after-work day is one Post
   * with two Reports on one body and two end times, and the freshest-eyes sort just works.
   *
   * **A Post requires at least one Report**, enforced by `posts.create` being the one transactional
   * writer that takes its Reports inline — a Post-less Report and a Report-less Post can never
   * exist. The platform is for reports; questions and planning stay on the email lists (D186).
   *
   * `latestSkateEndTime` is denormalized from the Reports because it is the D28 sort key — the
   * feed orders by whoever got off the ice last, never by `createdAt`. Kept current by every writer
   * that changes a member Report's end time. `moderationStatus` leads both feed indexes for the
   * same reason it leads the report feed's: the gate is applied *in* the index, so a page of
   * all-hidden Posts cannot come back empty with `isDone: false`. The indexes carry **no filter
   * columns** — feed filters stay per-Report (a Post appears with only its matching Reports under
   * the header and not at all when none match), so nothing here needs a chip in the key.
   */
  posts: defineTable({
    authorId: v.id('profiles'),
    /** The community's subject-line habit — "Crystal Lake, Enfield 12/6". Extraction reads it too. */
    title: v.optional(v.string()),
    /** The prose, always the author's, in the author's voice. Lives here, not on a Report. */
    body: v.optional(v.string()),
    /** The member Reports, in the author's order. Never empty after `create`. */
    reportIds: v.array(v.id('reports')),
    /**
     * The photo set. A photo is tagged to the Post *and* to the Report it belongs to
     * (`photos.reportId`), so a body page can show its photos without the Post; one writer
     * (`lib/postSync.ts`) keeps the three from drifting on an edit.
     */
    photoIds: v.array(v.id('photos')),
    /** `max(report.skateEndTime)` over the members — the D28 sort key, never `createdAt`. */
    latestSkateEndTime: v.number(),
    /**
     * Post-level moderation (A10-2): hidden ⇒ every member Report hidden (and the `reportSubAreas`
     * mirror); one Report hidden ⇒ the Post shows the rest with all its prose; zero visible Reports
     * ⇒ the Post is not shown. Default `visible` (D32).
     */
    moderationStatus: literals(MODERATION_STATUSES),
    /**
     * The whole Post's dedup key for the mobile offline queue (§9.1) — one key per Post, and each
     * member Report carries its own, so a flush whose ack was lost returns the same Post. Omitted by
     * web/online callers, like `reports.idempotencyKey`.
     */
    idempotencyKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    /** When the author last edited the Post (the `reports.editedAt` rule: never `updatedAt`). */
    editedAt: v.optional(v.number()),
    /**
     * When the author deleted this (D248): set by the author's own delete, and never cleared.
     * Author-deleted content never comes back — no restore, no undo, no Post choice.
     * Absent ⇒ the author hasn't withdrawn it.
     */
    authorDeletedAt: v.optional(v.number()),
    /**
     * When this withdrawn item is to be erased (D248): set at the author's deletion to 30 days on,
     * cleared while a moderator's verdict or an open flag holds it, and set again when the hold
     * clears — to the later of the deletion + 30 days and that moment. Written only by
     * `lib/eraseClock.refreshEraseClock`, so the erasure sweep's range holds nothing but due work.
     * Absent ⇒ not withdrawn, or held, or already erased.
     */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
    /**
     * The words a search of Latest reads (B03 §11): the Post's title and prose, and what its
     * **visible** members' authors typed. Derived; one writer, `refreshPostSearchText` in
     * `lib/postSync.ts`, called from everything that changes those words or a member's verdict, so a
     * hidden Report's words stop matching and a purge takes them out. Optional because a row before
     * `posts.backfillSearchText` has none, and a Post with no words never gets one.
     */
    searchText: v.optional(v.string()),
  })
    // The newsfeed: newest skate-end first, moderation gate in the index (D28, D32).
    .index('by_moderation_and_latest_skate_end_time', ['moderationStatus', 'latestSkateEndTime'])
    // Profile history, newest first, bounded by a `.take()` (D13) — and the departed-user sweep.
    .index('by_author_latest_skate_end_time', ['authorId', 'latestSkateEndTime'])
    .index('by_author', ['authorId'])
    // A person's own deletions, newest first (D248) — read with a lower bound, as on `reports`.
    .index('by_author_deleted', ['authorId', 'authorDeletedAt'])
    // The erasure sweep (D248), as on `reports`.
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    .index('by_idempotency_key', ['idempotencyKey'])
    // Latest's text search, with the moderation gate and the skater filter in the index.
    .searchIndex('search_text', {
      searchField: 'searchText',
      filterFields: ['moderationStatus', 'authorId'],
    }),

  /**
   * **What a Post or Report said, or where a hazard was drawn, before its author changed it** (A10-3,
   * founder call 2026-09-21; hazards, D545).
   *
   * Authors can edit and delete what they shared; a moderator can still see what changed. One row
   * per author edit, holding the content block **as it stood before** the edit — the words of a
   * Post, the whole content block of a Report — so the row that is live is always the latest and
   * the history is the rows. Written only by `posts.update`, `reports.update` and
   * `hazardReshape.reshape`, before their patch; never by moderation (a moderator's action is a `moderationActions` row, and it changes
   * status, not content). The card shows an *Edited* chip off `editedAt`; the diff is for
   * moderators (the web console, A10-5).
   *
   * `snapshot` is `v.any()` like `moderationActions.metadata`: it is a copy of a row's typed
   * fields at a moment, and typing it a second time here would be a second schema to keep in step
   * with the first. Typed at the boundary (`lib/revisions.ts`).
   *
   * Typed text, so the departed-user sweep clears it (D62): `contentPurge` deletes a departed
   * author's revisions past the cutoff by `by_author_replaced_at` — the audit purpose lapses with
   * the words it was an audit of.
   */
  contentRevisions: defineTable({
    targetType: literals(['post', 'report', 'hazard']),
    targetId: v.string(),
    authorId: v.id('profiles'),
    snapshot: v.any(),
    /** When the edit replaced this content — the moment it stopped being what was shown. */
    replacedAt: v.number(),
  })
    .index('by_target', ['targetType', 'targetId'])
    .index('by_author_replaced_at', ['authorId', 'replacedAt']),

  /**
   * **A report's bay memberships, one row per (report, bay)** (A09 / D175) — the indexable copy of
   * `reports.subAreaIds`, because Convex cannot index an array and the bay-scoped feed and the bay
   * bounty gate must both find a spanning report under its *second* bay too. The
   * `parkingAreaBodies` argument, one table over.
   *
   * `moderationStatus` and `skateEndTime` are **mirrors** of the report's, kept by the only writers
   * of those fields — `reports.create` / `update` (skate time), `moderation.setModerationStatus`
   * (status), `subAreas.restampParent` (membership) and `waterBodies.merge` (`waterBodyId`) — all
   * through `lib/reportSubAreas.ts`. They are in the row so the gate is applied *in* the index, for
   * the same reason `by_water_body_moderation_and_skate_end_time` keeps it there: a page of
   * all-hidden reports must not come back empty with `isDone: false`.
   *
   * Reports are never deleted (D62 keeps and redacts them), so the join never has to be, either.
   */
  reportSubAreas: defineTable({
    reportId: v.id('reports'),
    subAreaId: v.id('waterBodySubAreas'),
    waterBodyId: v.id('waterBodies'),
    moderationStatus: literals(MODERATION_STATUSES),
    skateEndTime: v.number(),
  })
    .index('by_sub_area_moderation_skate_end', ['subAreaId', 'moderationStatus', 'skateEndTime'])
    .index('by_report', ['reportId']),

  comments: defineTable({
    reportId: v.id('reports'),
    parentCommentId: v.optional(v.id('comments')), // null = top-level; set = nested reply
    authorId: v.id('profiles'),
    body: v.string(),
    source: literals(COMMENT_SOURCES),
    moderationStatus: literals(MODERATION_STATUSES),
    editedAt: v.optional(v.number()),
    /**
     * When this comment's text was cleared because its author left (D62 second amendment).
     *
     * The row survives and `body` becomes empty: deleting it would leave a hole in a conversation
     * that isn't the departed author's — the thread is keyed by `reportId` and a reply whose parent
     * vanished is unreachable. So the shell stays, rendered as "this comment was deleted" under the
     * tombstone, which says *why* it is empty rather than leaving a blank row that reads as a bug.
     *
     * A **timestamp rather than a boolean**, and not merely for the audit: `body: ''` is also what an
     * empty draft would produce, and the two must stay distinguishable. Absent ⇒ ordinary comment.
     * Deliberately distinct from `moderationStatus: 'removed'` — a moderator judged that content, and
     * this is nobody judging anything.
     */
    redactedAt: v.optional(v.number()),
    /**
     * When the author deleted this (D248): set by the author's own delete, and never cleared.
     * Author-deleted content never comes back — no restore, no undo, no Post choice.
     * Absent ⇒ the author hasn't withdrawn it.
     */
    authorDeletedAt: v.optional(v.number()),
    /**
     * When this withdrawn item is to be erased (D248): set at the author's deletion to 30 days on,
     * cleared while a moderator's verdict or an open flag holds it, and set again when the hold
     * clears — to the later of the deletion + 30 days and that moment. Written only by
     * `lib/eraseClock.refreshEraseClock`, so the erasure sweep's range holds nothing but due work.
     * Absent ⇒ not withdrawn, or held, or already erased.
     */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
    /**
     * When the erasure sweep erased this (D248). Only a comment replies point at keeps a row once
     * erased: an empty shell — no words, no edit time — so the thread still draws the placeholder its
     * replies hang from, as it does for any removed comment. Every other erased comment is deleted.
     * Absent ⇒ not erased.
     */
    erasedAt: v.optional(v.number()),
    /**
     * When its author was owed a word on where a moderator left this, and wasn't told because the report it's
     * on was down (D689): nobody is told of a comment no page shows. Told, and cleared, once the report is
     * back (`notifications.tellOwedComments`). Absent ⇒ nothing is owed.
     */
    noticeOwedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_report', ['reportId'])
    // A report's comments whose authors are owed a word, read when it comes back, with a lower bound.
    .index('by_report_owed', ['reportId', 'noticeOwedAt'])
    .index('by_author', ['authorId']) // profile #comments count + enumerate a user's comments (D13)
    // A person's own deletions, newest first (D248) — read with a lower bound, as on `reports`.
    .index('by_author_deleted', ['authorId', 'authorDeletedAt'])
    // The erasure sweep (D248), as on `reports`.
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    // A comment's replies, so erasing it knows whether a placeholder must stay. `eq()` only: the
    // field is optional, and a top-level comment's absent value would sort first under a range.
    .index('by_parent', ['parentCommentId'])
    // ── B01 server reads: the Overview's Metrics ──
    // The day rollup's comments (`comments_created`; a comment is not a contribution, D253) and the
    // season's reach, read by a bounded time range. `createdAt` is required, so nothing sorts as
    // `undefined` ahead of it.
    .index('by_created_at', ['createdAt']),

  hazards: defineTable({
    waterBodyId: v.id('waterBodies'),
    // EXACTLY ONE type (changed from an array in Phase 09a): per-type decay (D52), geometry-per-type
    // (D51) and the ridge_crossing verdict relabeling all need an unambiguous type. With an array,
    // "what decay tier is this?" has no answer — ambiguity exactly where the safety math must be
    // exact. Nuance goes in `description`, or in a second hazard.
    type: literals(HAZARD_TYPES),
    geometryKind: literals(HAZARD_GEOMETRY_KINDS), // the authoring primitive (D51)
    geometry: geoJson, // Point | LineString | Polygon (in-polygon draw, D4)
    radiusMeters: v.optional(v.number()), // set when geometryKind == point_radius (D51)
    // Set for line/polygon — the uncertainty half-width. A folded ridge (loose plates 1–15ft each
    // side) buffers far wider than a hairline crack; drives the honest fuzzy render (D3) and sizes
    // the proximity alert buffer. Type-aware default in @skating/core, user-adjustable.
    bufferMeters: v.optional(v.number()),
    bbox, // of the *footprint* (geometry grown by radius/buffer), for proximity prefiltering
    // The footprint intersected with the water-body polygon, stored at create (Phase 09b) so a big
    // circle near shore can't imply danger across land / a neighboring lake. Present ONLY when clipping
    // actually removed area; render, the stored bbox, AND the proximity/directional distance all read it
    // when set and fall back to the live footprint when absent — so it's migration-safe (existing rows
    // keep working, and are lazily recomputable) and the drawn halo can never drift from the measured one.
    clippedFootprint: v.optional(geoJson),
    // The named sub-area this hazard's footprint center falls in (A02 / D60) — same stamp, same
    // re-stamp job, same flat shape as `reports` above, so the hazard reporter line composes through
    // the one `formatLocationLine` helper the feed card uses.
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    subAreaName: v.optional(v.string()),
    createdByUserId: v.id('profiles'),
    // Mobile offline queue (Phase 09a offline / §6.2/D30): one client-generated key carried across every
    // flush retry, so a create whose ack was lost returns the same hazard instead of dropping a
    // second pin on the same spot. Omitted by web/online callers.
    idempotencyKey: v.optional(v.string()),
    // The pin this skater was shown at draw time and told was a **different** hazard (A05c / D80).
    // Recorded because the nudge promised not to argue: a person who was standing on the ice looking at
    // it has said these are two, and nothing the app does by itself may say otherwise. It folds no pins
    // together now (D548), so this is what was said, for whoever looks at the pair. A moderator can
    // still merge them by hand.
    dismissedDuplicateOf: v.optional(v.id('hazards')),
    // MERGE — a fourth axis, and like the other three it means one specific thing (A05c / D80). Set when
    // this pin was folded into another as a duplicate: the survivor carries the warning with the
    // **union** of both footprints, so a merge can never shrink warned area. Mirrors
    // `waterBodies.mergedIntoId` (D36) down to the tombstone-not-delete rule, and `resolveHazardSurvivor`
    // is its hop-capped reader. A moderator `unmerge` clears it and both pins return intact.
    //
    // Confirmations are NEVER re-pointed at the survivor: a confirmation is a named person's statement
    // about a specific pin (D65), and rewriting its `hazardId` would edit that statement. The chain is
    // read through instead.
    mergedIntoHazardId: v.optional(v.id('hazards')),
    // Pins a moderator has separated from this one. Without it, `unmerge` would be a button that undoes
    // nothing — the next create on the same spot would re-merge the pair by the same rule that merged
    // it the first time. Also carries a nudge dismissal forward when a moderator confirms the split.
    noMergeWith: v.optional(v.array(v.id('hazards'))),
    originReportId: v.optional(v.id('reports')), // set when drawn in-report or bundled later (D55)
    /**
     * The report this pin was made in, whose day dates it (founder, 2026-12-28): that report's id, or its
     * own key for a pin put on the map before it was posted. Absent on one marked out on the ice, whatever
     * report it was added to since: it was dated by the moment, and no report moves it. Compared, never
     * looked up by, so it has no index (`lib/reportPins`).
     */
    drawnInReport: v.optional(v.string()),
    /**
     * The answer this pin was made from (`sightingKey`): *Open water*, south end. Taking that answer off
     * the report takes the pin with it. Absent on one a person drew. Compared, never looked up by.
     */
    fromSighting: v.optional(v.string()),
    /**
     * The ridge, heave or crack this crossing was marked on (D546): it's on the map only while that is
     * (`lib/crossingTies`). Absent on a crossing marked by itself, and on anything that isn't one.
     */
    crossesHazardId: v.optional(v.id('hazards')),
    /**
     * When its author last moved or redrew it, or put it on another ridge (D543), and the stamp a second screen's save is checked
     * against. Never read by anything that says how recently it was seen, and never served to a skater:
     * what it was before is in `contentRevisions`.
     */
    reshapedAt: v.optional(v.number()),
    /**
     * When its author last put it somewhere else, and when they last changed its drawing at all (D565): what
     * its page tells other skaters. Kept apart from `reshapedAt`, which a change of ridge stamps with nothing
     * redrawn. Neither is ever read as a sighting. Absent on one moved before they were kept.
     */
    movedAt: v.optional(v.number()),
    redrawnAt: v.optional(v.number()),
    // When someone went through the ice here (D503). The pin warns in full from the start; the story is
    // the report's, read through `originReportId`.
    wentThroughAt: v.optional(v.number()),
    description: v.optional(v.string()),
    // Ice hazards are intensely visual and hard to describe ("folded ridges are hard to see" is a
    // recurring cause of death), so photos are the highest-value aid for the next skater. Plural
    // because a ridge or lead often needs two angles; reuses the report photo pipeline (D31/D42).
    photoIds: v.array(v.id('photos')),
    status: literals(HAZARD_STATUSES), // LIFECYCLE: archived (not deleted) so it can resurface
    // MODERATION — a separate axis from `status` on purpose (Phase 09a). Archiving means the community
    // voted it healed; hiding means a moderator judged the pin bad. If a mod-hide looked like an
    // archive, abuse would be indistinguishable from a safety verdict (D3).
    moderationStatus: literals(MODERATION_STATUSES),
    healingState: v.optional(literals(HAZARD_HEALING_STATES)), // latest "healing but unsafe" (D52)
    // PROVENANCE — set when a moderator promotes this hazard into a persistent `bodyFeatures` row
    // (D53). It records where the feature came from and **nothing else**.
    //
    // It used to be a visibility axis, and the D53 amendment (A05c) is that it stopped being one: a
    // `bodyFeature` is a standing statement about the lake, a hazard is a sighting by a person on a
    // date, and promotion adds the first without deleting the second — in any season, before or after.
    // Hiding on this field rewrote past winters as winters in which nobody reported anything, blocked
    // the permalink, and blocked confirmation of the one claim that *is* confirmable ("it's here right
    // now", as opposed to "it forms here"). The only reader still filtering on it is
    // `listPromotionCandidates`, where an already-promoted hazard is finished as a *suggestion*.
    // Cleared on demote. Never set `status: archived` for a promotion — that reads as "the community
    // cleared it" (D3).
    promotedToFeatureId: v.optional(v.id('bodyFeatures')),
    // When it was first seen. Its author's report moves it (`lib/reportPins`); nobody else can.
    firstReportedAt: v.number(),
    // The newest sighting, never an "it's gone": drives the per-type freshness decay (D15/D52).
    lastConfirmedAt: v.number(),
    confirmCount: v.number(), // "still here" confirms; excludes the author's own (D54 confirm-gate)
    // "It's gone" verdicts: `fully_healed` **and** `never_existed`, which pool because they agree
    // about the present and the map shows the present (D65). This comment said `fully_healed` only,
    // and had been wrong since D65 shipped — a stale comment with a real consequence, because the
    // recurrence job needs `never_existed` counted *separately* (a claim the report was bogus is the
    // opposite of corroboration, where "it healed in March" is a fact about last winter). That job
    // reads `hazardConfirmations` for the split rather than this number.
    goneCount: v.number(),
    // Weather-driven decay (Phase 10 / D56). The decay cron (§6) stores the **time-independent**
    // `decayMultiplier` (NOT a frozen freshness bucket, which would drift between ticks) so the online
    // `toView` recomputes the live bucket, and the offline on-ice payload carries a snapshot. Absent ⇒ 1
    // (fail-open — missing weather never makes a hazard less visible). `snowHidden` is the "possibly
    // snow-covered" caveat (sign-flip 3); `weatherAdjustedAt` gates the cron's per-hazard refresh cadence.
    decayMultiplier: v.optional(v.number()),
    snowHidden: v.optional(v.boolean()),
    weatherAdjustedAt: v.optional(v.number()),
    /**
     * When the pin left the lake — archived by the vote that healed it, or merged into another — set
     * once and never moved (B01-3b). Absent on a pin still active, and on every pin archived before
     * it existed: the winters' strip reads those as an end not recorded, never a guessed one.
     */
    leftLakeAt: v.optional(v.number()),
    /**
     * When its author withdrew it — "this was never here", the D65 sense, not "it healed" (D248,
     * founder ruling 2026-11-13). Allowed only while no other skater has said it is there. The pin
     * leaves as if never posted: `moderationStatus` becomes `removed` and the lifecycle `status` is
     * left alone, so nothing reads it as cleared or healed (D3). Never cleared; nothing restores it.
     */
    authorDeletedAt: v.optional(v.number()),
    /** When a withdrawn hazard is erased — 30 days on, unless held (`lib/eraseClock`). */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    // The erasure sweep (D248): a `gt(0).lte(now)` range holds only due work.
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    // An author's own withdrawals, newest first — the People page (D248). Read with a lower bound.
    .index('by_author_deleted', ['createdByUserId', 'authorDeletedAt'])
    .index('by_water_body_status', ['waterBodyId', 'status'])
    .index('by_water_body', ['waterBodyId'])
    // D55 auto-bundle: find an author's own unattached hazards on a body to offer into their report.
    .index('by_author_and_water_body', ['createdByUserId', 'waterBodyId'])
    // Phase 10 decay cron: sweep active hazards (across bodies) to refresh weather-adjusted decay,
    // **stalest first**. The trailing `weatherAdjustedAt` is what lets that sweep be capped without
    // starving anyone: on a plain `by_status` scan the cap always returns the same index prefix, so a
    // hazard past it would never be refreshed at all, no matter how many ticks ran (A01, Greptile PR
    // #27). Ascending, `undefined` sorts first — never-refreshed hazards ahead of stale ones — and a
    // refresh moves that hazard to the back of the queue.
    //
    // `moderationStatus` sits in the middle so the sweep's largest exclusion is a *range* rather than
    // a post-read filter. A hidden hazard is never refreshed, so it never gets stamped, so it sorts to
    // the front forever — filtering it in JS means it holds a slot in the cap for good and the rows
    // behind it starve, which is the same bug one level in. Excluded by the index, it costs nothing.
    .index('by_status_moderation_weather_adjusted', [
      'status',
      'moderationStatus',
      'weatherAdjustedAt',
    ])
    .index('by_created_at', ['createdAt']) // per-day hazard volume + photo-orphan sweep (Phase 07-2)
    // The recurrence job's corpus walk (A05c / D77). `by_water_body` is creation-ordered and
    // `by_water_body_status` is per body, so neither can answer "every hazard first reported inside
    // this four-season window" — which is the read the once-a-year pass is built on. Keyed on
    // `firstReportedAt` because that is the season clock (D63), which nobody else can move, and the
    // one a cross-season record has to agree with.
    .index('by_first_reported', ['firstReportedAt'])
    // The same pass's **per-body** read, and the reason it is a second index rather than a filter on
    // `by_water_body`: that one is creation-ordered, so bounding the four-season window meant reading
    // *every hazard the lake has ever held* and dropping the old ones in memory. `hazards` never ages
    // out, so that read grows for the life of the app on the busiest lakes — a mutation whose read set
    // is a function of accumulated user-created rows, which is a transaction that eventually cannot
    // commit. With the range on the index the recompute is bounded by *four winters of one lake*
    // instead. (Greptile, PR #35 — the same shape as A01's `listInViewport` and `listPromotionCandidates`
    // before it: the bound has to be in the index, not after it.)
    .index('by_water_body_first_reported', ['waterBodyId', 'firstReportedAt'])
    // The Body console's taken-down pins (Bo45, `hazardTakedowns.listForBody`): one lake's hidden or
    // removed pins of one season, newest first — a range per status, so the pins still up are never
    // read to find the few that aren't. Every field is required, so nothing sorts as `undefined`.
    .index('by_water_body_moderation_first_reported', [
      'waterBodyId',
      'moderationStatus',
      'firstReportedAt',
    ])
    // The region map's hazard marks (B03 §11, `listInViewport`): this season's live pins, one range.
    // Every field is required, so nothing sorts as `undefined` ahead of the range.
    .index('by_status_moderation_first_reported', ['status', 'moderationStatus', 'firstReportedAt'])
    .index('by_idempotency_key', ['idempotencyKey']) // offline-flush dedup (Phase 09a offline)
    // The merge chain (A05c / D80): every pin folded into one survivor, which is what the union
    // footprint is recomputed from and what `unmerge` walks. An equality read on a field almost every
    // row leaves unset, so it costs nothing to carry and turns "what was merged into this?" from a
    // scan of the body's hazards into a lookup.
    .index('by_merged_into', ['mergedIntoHazardId'])
    // The crossings marked on one ridge, its author's own among them. `eq()` only: the field is optional
    // and the index not sparse.
    .index('by_crosses', ['crossesHazardId', 'createdByUserId'])
    // The hazards drawn in one Report, so erasing the Report unlinks them a page at a time (D248).
    // `eq()` only: the field is optional and the index not sparse.
    .index('by_origin_report', ['originReportId'])
    // An author's hazards in creation order, which no write moves — what the erasure's photo
    // settlement pages across transactions (D248): `by_author_and_water_body` reorders a hazard
    // refiled to another lake, so a cursor walk over it can miss one.
    .index('by_author', ['createdByUserId'])
    // ── B01 server reads: the Overview's Metrics ──
    // *First-time contributors*: a person's earliest hazard is the first row of this range.
    // `by_author_and_water_body` orders by body, not by time, so it can't answer "the first one".
    .index('by_author_created', ['createdByUserId', 'createdAt']),
  // NOTE: no spatial index for hazards (Phase 09a call 6). Hazards are only ever queried per body —
  // the map renders them for the selected lake, the mobile cache stores them per cached body, and the
  // proximity evaluator runs against that same cached set. A third spatial index
  // would re-enter the read-cap fragility that took PRs #10/#11 to fix on `listInViewport`, for no v1
  // benefit. Cross-viewport aggregation belongs to the deferred per-body summary cards.

  hazardConfirmations: defineTable({
    hazardId: v.id('hazards'),
    userId: v.id('profiles'),
    verdict: literals(HAZARD_CONFIRM_VERDICTS), // three-tier (D52) — only fully_healed removes
    atCoord: v.optional(latLng),
    via: literals(HAZARD_CONFIRM_VIA), // trigger (D12)
    createdAt: v.number(),
    /**
     * When this person said it was there before the answer the row holds now: kept once that becomes
     * "it's gone", and under one a report gave, whose day can still change. The row is patched in place,
     * so without it their earlier sighting would drop off the hazard's clock and one changed answer
     * would fade the warning faster.
     */
    stillThereAt: v.optional(v.number()),
    /**
     * The report this answer was given in, by its id, or its key when it went ahead of the report: the
     * answer is dated by that report's day, and an edit that moves the day moves it. Absent on one given
     * anywhere else. The sender's word, so read only together with who sent it.
     */
    fromReport: v.optional(v.string()),
    /**
     * When an answer from a report was sent, by the server's clock. `createdAt` is the day they say they
     * saw it, and an edit can move that: never past this, since they had seen it by then.
     */
    answeredAt: v.optional(v.number()),
  })
    .index('by_from_report_and_user', ['fromReport', 'userId'])
    .index('by_hazard', ['hazardId'])
    // One confirmation per user per hazard per window — re-confirming updates rather than stacking.
    .index('by_hazard_and_user', ['hazardId', 'userId'])
    // **One verdict's holders, without reading the pin's whole argument** (A05c, Greptile PR #35).
    // The recurrence pass needs "how many distinct users currently say this was never real", and read
    // it by collecting every vote on the hazard and reducing — which on a contested pin is a large,
    // unbounded read to answer a question about a handful of rows. Capping that read was worse than
    // the read: because the row above is patched in place rather than stacked, a row's `verdict` *is*
    // its user's current verdict, so a truncated slice does not give a stale answer, it gives a
    // **wrong** one — decisive votes simply outside the prefix, silently admitting a hazard the
    // community rejected. Keyed on the verdict, the read is a handful of rows and exact.
    .index('by_hazard_and_verdict', ['hazardId', 'verdict'])
    // A user's confirmations across all hazards — the `Watchdog` badge counts distinct *others'*
    // hazards this user has acted on (D50, Phase 06).
    .index('by_user', ['userId'])
    // Per-day confirmation outcomes + age-at-confirmation, the empirical check on the D52 decay
    // table (Phase 07-2). Day-sliced so the rollup never re-reads the whole confirmation history.
    .index('by_created_at', ['createdAt']),

  /**
   * Cross-season hazard recurrence (A05c / D77, D78) — *this is what was reported here, and in how many
   * of the last N winters.*
   *
   * **Precomputed, and the asymmetry with within-season clustering is about read bounds rather than
   * taste.** `listForBody` already collects a body's active hazards in one bounded read (Phase 09a call
   * 6), so duplicate clustering is free there and can never go stale. The cross-season read is the
   * opposite: `hazards` never ages out, so "every hazard on this lake across four winters" is a query
   * that grows forever — which is exactly why `listPromotionCandidates` had to be capped at 500 rows
   * mid-review. So recurrence is computed once a year at the rollover and stored here.
   *
   * **Every row is history, never a forecast (D3/D78).** What a row may say is *what was reported, in
   * how many distinct winters, out of how many, and where.* It may not say a hazard is there, will be
   * there, or is likely — and nothing derived from this table ever enters the on-ice payload, feeds
   * `displayScore`, or touches trust, points or the bounty gate.
   */
  hazardRecurrence: defineTable({
    waterBodyId: v.id('waterBodies'),
    // Five families, not the four promotable ones: `volatile` earns a row precisely so D78's raised
    // bar has something to be raised *about*. `crack` is the one family with no cross-season record —
    // a recurring working crack is not a permanent feature of a lake, so there is nothing to be about.
    family: literals(RECURRENCE_FAMILIES),
    // The **representative footprint**: the medoid member's own shape, carried across whole. Not a
    // synthesised average — a promoted cluster should keep the shape of a ridge somebody actually drew,
    // and an averaged line can bend through ice nobody ever marked.
    geometryKind: literals(HAZARD_GEOMETRY_KINDS),
    geometry: geoJson,
    radiusMeters: v.optional(v.number()),
    bufferMeters: v.optional(v.number()),
    bbox,
    // Every contributing hazard — survivors only, since a merge tombstone is represented by the pin it
    // was folded into (D80). This is the diff key: a recompute matches new clusters to existing rows on
    // member overlap rather than on identity, so a cluster that grew by one member is the same cluster
    // and keeps its suppression and its promotion.
    memberHazardIds: v.array(v.id('hazards')),
    // The medoid — the member whose shape the row carries, and the one a promotion records itself
    // against so `demote` has a source hazard to point back at. Stored rather than re-derived, because
    // re-deriving it at promote time could pick a different pin than the one whose geometry is here.
    representativeHazardId: v.id('hazards'),
    // **A season contributes at most one.** Three skaters pinning the same ridge in one January is one
    // winter of evidence; without that rule an enthusiastic week becomes "a pattern". Ascending, deduped,
    // keyed on `seasonOf(firstReportedAt)` — the clock nobody else can move (D63).
    seasonsObserved: v.array(v.number()),
    // The denominator, stored rather than derived so a row always renders the fraction it was computed
    // under even after the constant moves. "3 of the last 4 winters" is only honest if both halves came
    // from the same pass.
    windowSeasons: v.number(),
    // The timing window (§3.6), as days since July 1 — the interquartile range of members' day-of-season,
    // so one anomalous November sighting can't stretch it across the winter. Rendered widened to whole
    // half-months and never narrower than about three weeks, because a narrow window implies the rest of
    // the season is clear and that is a claim we do not have.
    firstReportedDayOfSeasonP25: v.number(),
    firstReportedDayOfSeasonP75: v.number(),
    // Operator-visible, and deliberately NOT a gate (answered at scoping, question 2): one skater
    // reporting the same ridge every winter on a pond nobody else visits would never promote under a
    // distinct-author requirement — and that is precisely the lake with the least other coverage, so
    // the rule would fail hardest where the feature matters most. Shown, so a false pattern from a
    // single reporter is visible; tunable into a gate later, with data.
    distinctAuthorCount: v.number(),
    suggestedFeatureType: v.optional(literals(BODY_FEATURE_TYPES)),
    priority: v.number(), // the ranking score (§3.4) — a queue order for a human, never a probability
    // The place phrase, from the medoid (A02/D60). Absent when the medoid sits in no named sub-area,
    // and then the advisory omits the phrase entirely rather than inventing geography.
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    subAreaName: v.optional(v.string()),
    /**
     * **Stored, not derived** (D78). The alternative ships 1-of-1 clusters over the wire and asks the
     * client not to render them, which is "admin-only if you don't open the network tab". The public
     * read filters on this at the index, so a thin pattern never leaves the server.
     */
    publiclyVisible: v.boolean(),
    computedAt: v.number(),
    computedForSeason: v.number(),
    // Suppression (§7.3): three pins in one cove across three winters that are three people misreading
    // the same shadow. Stops being suggested and stops being publicly advisable, permanently, across
    // recomputes. Reversible; never a delete.
    suppressedAt: v.optional(v.number()),
    suppressedByUserId: v.optional(v.id('profiles')),
    suppressReason: v.optional(v.string()),
    // Set when an operator promoted this cluster into a `bodyFeatures` row. The cluster leaves the
    // suggestion queue but **keeps accumulating members**, because the D53 amendment means skaters go
    // on filing sightings after a promotion and the denominator has to go on meaning something.
    promotedToFeatureId: v.optional(v.id('bodyFeatures')),
    // Set when a recompute could not match this row to any current cluster but had to keep it anyway
    // (it is promoted or suppressed — a human decision that a recomputation must not silently drop).
    staleSince: v.optional(v.number()),
    // Set when the body held more hazards in the window than one recompute will read, so this row's
    // history starts later than the window does. **The denominator is still printed as "of 4 winters"
    // and could now be an undercount**, which is exactly the kind of thing §11 forbids a surface to
    // swallow — so it is stored, shown on the operator card, and warned about in the logs rather than
    // left to look like a complete answer (Greptile, PR #35).
    computedFromPartialHistory: v.optional(v.boolean()),
    /**
     * Each member's `firstReportedAt`, in `memberHazardIds`' order (B01-7d, GR41): the rows' winter
     * ticks and per-winter counts read it, never a member. Absent on a row computed before it.
     */
    memberReportedAt: v.optional(v.array(v.number())),
  })
    .index('by_water_body', ['waterBodyId'])
    // The ranked cross-lake queue (§7.2) — bounded by construction, since it reads this precomputed
    // table and never touches `hazards` or `waterBodies` in bulk (the Phase 07-2 rule).
    .index('by_computed_season_and_priority', ['computedForSeason', 'priority'])
    // The skater-facing read. `publiclyVisible` sits in the key so the bar is applied *at the index*
    // rather than after the read — the difference between "admin-only" and "admin-only unless you look".
    .index('by_water_body_public', ['waterBodyId', 'publiclyVisible'])
    // A body's patterns in the order its reads present them — highest priority first — so a capped
    // read takes the top N, never the first N stored (B01-3d). `priority` is required on every row.
    .index('by_water_body_priority', ['waterBodyId', 'priority'])
    .index('by_water_body_public_priority', ['waterBodyId', 'publiclyVisible', 'priority'])
    // Recurrence's read-only tabs, corpus-wide and every season, newest first (B01-7d, GR40). Each
    // field is optional, so none of these is sparse: read `by_suppressed` and `by_stale` with
    // `gt(0)`, `by_promoted` with `gt('')` (or `eq` a feature: GR44's *From a pattern*), never a bare
    // range — `undefined` sorts first.
    .index('by_suppressed', ['suppressedAt'])
    .index('by_promoted', ['promotedToFeatureId'])
    .index('by_stale', ['staleSince']),

  /**
   * The recurrence job's scratch queue (A05c / §3.4).
   *
   * The job has two phases and Convex allows **one `.paginate()` per function execution**, which makes
   * "discover the bodies, then process them" a hard structural requirement rather than a style choice.
   * Phase one pages `hazards.by_first_reported` across the window and drops one row here per distinct
   * body; phase two takes one row per call, recomputes that body **completely**, and deletes the row.
   *
   * A table rather than an array threaded through scheduler arguments, because the array is unbounded
   * in exactly the case that matters: a corpus where lots of lakes have hazards is the corpus this pass
   * was built for, and an argument that grows with it would fail at the worst time.
   *
   * `claimedAt` is the **lease**. It bounds overlap between runs rather than protecting a single body's
   * recompute — that is one transaction and therefore atomic — and a stale lease is taken over rather
   * than respected, since the alternative to a wrong retry here is a body that is never recomputed at
   * all. The lesson Greptile taught this repo twice on PR #31: a marker written at schedule time is a
   * lie about completion.
   */
  recurrenceQueue: defineTable({
    waterBodyId: v.id('waterBodies'),
    runForSeason: v.number(),
    claimedAt: v.optional(v.number()),
    // **How many times this body has been handed to a recompute**, and it is counted in a *different*
    // transaction from the one that does the work — which is the whole point of it. A recompute that
    // exceeds a backend limit rolls its transaction back, taking any counter incremented inside it with
    // it, so the same body would be picked first on every subsequent run and the annual queue would
    // stall there permanently. Claiming and computing are therefore two mutations: the claim commits
    // whatever the compute then does.
    attempts: v.optional(v.number()),
    // Set when a body has failed `MAX_BODY_ATTEMPTS` times and is being stepped over so the rest of the
    // corpus can drain. Never deleted — a lake the pass cannot compute is a thing an operator should be
    // able to find, and a silently dropped row would present as "this lake has no patterns".
    skippedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    // The dedup on insert: one row per body per run, however many pages the body's hazards span.
    .index('by_season_and_body', ['runForSeason', 'waterBodyId'])
    // The sweep that clears an abandoned run's leftovers.
    .index('by_season', ['runForSeason'])
    // **Phase two's "what is left", answered by the index rather than scanned for** (Greptile, PR #35).
    //
    // It used to `.take(200)` and `.find()` an eligible row in that slice — which is only "the next
    // body" if no 200-row prefix is ineligible. Skipped rows are *retained on purpose*, and claimed
    // rows stay until their lease expires, so a prefix of exactly that kind is the expected end state
    // of a bad run: past 200 of them the scan found nothing, scheduled nothing, and every body behind
    // them went unrecomputed for the year. The same shape as `by_status_moderation_weather_adjusted`
    // — a predicate applied *after* a fixed read is a starvation bug, not a filter.
    //
    // Both exclusions ride the key instead. `skippedAt` is an equality on `undefined` — indexes over
    // optional fields are not sparse, so "unset" is a real indexed value — and `claimedAt` ascending
    // puts unclaimed rows (`undefined` sorts first) ahead of claimed ones, oldest claim next. So the
    // *first* row is either eligible or proof that nothing is: if the oldest claim is still inside its
    // lease, every remaining claim is too.
    .index('by_season_skipped_claimed', ['runForSeason', 'skippedAt', 'claimedAt']),

  /**
   * **The Pre-Season Pass** (B01-7d, GR32; D327 proposed): one row per season, the record the yearly
   * rollover gates on and the sidebar's group reads. The rollover's tick starts the season's run only
   * when this row is absent, resumes it while the row is `computing`, and does nothing once it is
   * `open`, `done` or `ended` — so a recompute or a body merge that stamps `hazardRecurrence` can never
   * make the year's run skip itself (the register's bug: the old gate read any stamped row as "run").
   *
   * The counts live on the row, moved by the one writer in the same transaction as the task they
   * count, so *decided equals total* and the flip to `done` are one patch. `opening` is the opening's
   * place (its phase and its page's cursor), written with each page so a run interrupted at any page
   * resumes where it stopped and counts nothing twice. `discoveredAt` says discovery finished (so a
   * drained queue means "every body computed", not "discovery died on its first page").
   */
  corpusPasses: defineTable({
    /** The July it starts in: 2026 is 2026–27 (`Season`). */
    season: v.number(),
    /** Core's `PASS_STATES` (inline, to keep this table one hunk; `corpusPasses.test.ts` holds them equal). */
    state: v.union(
      v.literal('computing'),
      v.literal('open'),
      v.literal('done'),
      v.literal('ended'),
    ),
    startedAt: v.number(),
    /** The run's `cronRuns` row (D349); absent when its open failed (the run went on unrecorded). */
    runId: v.optional(v.id('cronRuns')),
    /** When this attempt's discovery read its last page. */
    discoveredAt: v.optional(v.number()),
    /** The opening's place while it runs (GR34); cleared when the pass opens. */
    opening: v.optional(
      v.object({
        phase: v.union(v.literal('patterns'), v.literal('candidates')),
        cursor: v.union(v.string(), v.null()),
      }),
    ),
    /** When the last body was recomputed (the run's drain ended). */
    computedAt: v.optional(v.number()),
    /** When the opening's last page flipped the row to `open` or `done`. */
    openedAt: v.optional(v.number()),
    doneAt: v.optional(v.number()),
    /** Absent on a done pass: nothing to decide, or its last task left. */
    doneByUserId: v.optional(v.id('profiles')),
    /** Tasks owed: filed at the opening, less those that left since. */
    total: v.number(),
    decided: v.number(),
    /** Patterns seen in one winter and still waiting, tallied at the opening (read-only, fork 9). */
    oneWinter: v.number(),
    /** Bodies the run stepped over after `MAX_BODY_ATTEMPTS` failed recomputes (GR39). */
    skippedBodies: v.number(),
    /** When the next season's pass opened over this one unfinished (D328). */
    endedAt: v.optional(v.number()),
    /** How many tasks were still undecided then (D328). */
    endedOpen: v.optional(v.number()),
  }).index('by_season', ['season']),

  // Known seasonal water-body hazards — persistent, NOT decayed, no confirmation loop (D53).
  // Springs/current, constrictions and bridges/narrows are weaker every season regardless of cold, and
  // some pressure ridges reform in the same place annually. Making users re-mark them is busywork and
  // a false-negative risk: an un-re-marked spring looks "gone". Promotion/demotion are admin actions
  // (Phase 07 surface); v1 ships schema + rendering + the mutations.
  bodyFeatures: defineTable({
    waterBodyId: v.id('waterBodies'),
    type: literals(BODY_FEATURE_TYPES),
    geometryKind: literals(HAZARD_GEOMETRY_KINDS), // same authoring primitives as hazards (D51)
    geometry: geoJson, // Point | LineString | Polygon
    radiusMeters: v.optional(v.number()), // point_radius
    // line/polygon uncertainty half-width — a promoted `recurring_pressure_ridge` is a LineString and
    // must keep the ridge's real width, exactly like the hazard it came from (else it renders hairline).
    bufferMeters: v.optional(v.number()),
    bbox,
    note: v.optional(v.string()),
    addedByUserId: v.id('profiles'), // admin/moderator — promotion is an admin action (D37/D53)
    promotedFromHazardId: v.optional(v.id('hazards')),
    active: v.boolean(), // demotion flips this off (reversible, never hard-deleted)
    createdAt: v.number(),
    // The named bay the feature's footprint center falls in (A09 / D175) — the hazard rule
    // (`hazardCenter` → smallest containing), stamped at write and re-stamped by `restampParent`.
    // "Known outlet", never "outlet" (D103) — the bay view lists what the lake already knows.
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    /** When the feature was demoted, and by whom (B01-7d, GR46); cleared when it is reactivated. */
    demotedAt: v.optional(v.number()),
    demotedByUserId: v.optional(v.id('profiles')),
    /**
     * The decision that last set the feature's state — a pattern's promotion, a demote or a
     * reactivate (B01-7d). Each schedules the job that links or clears its member pins' backlinks
     * (`featureMembers.run`) with its own row, and a page of that job runs only while this still
     * names it: a later decision's job owns the pins from then on. Absent on a feature no such
     * decision has touched since (one drawn, a pin's promotion, a feature from before it).
     */
    linkActionId: v.optional(v.id('moderationActions')),
  })
    .index('by_water_body_active', ['waterBodyId', 'active'])
    // Known features' two tabs, corpus-wide and newest first (B01-7d, GR44): `eq` on `active`.
    .index('by_active_created', ['active', 'createdAt']),

  /**
   * Named landmarks (D202) — the islands, points, reference bays, narrows, river mouths, bridges,
   * marinas, lighthouses, dams, shore towns and shore establishments a body is steered by.
   *
   * **A labeled point, never a place.** No page, favorite, report feed or bounty hangs off a row; a
   * landmark that skaters start to *skate* is promoted to a sub-area with the chord tool (D201), and
   * the row is retired. Read per body — with the hazards and put-ins the drawer already loads — and
   * never viewport-wide; the write path caps a body at `MAX_LANDMARKS_PER_BODY` so that read can
   * `take` the cap and know it has them all.
   *
   * Loaded by `scripts/etl load-landmarks` (OSM + GNIS, matched to a body offline and written one
   * body per call), named by the community corpus (aliases + `corpusMessages`), and authored by a
   * moderator on the lake editor. A moderator's edit sets `moderatorEditedAt`, after which a re-run
   * of the ETL adds ids and aliases but leaves the name, kind and point as the moderator left them —
   * the `official` put-in discipline. A removal is soft (`removedAt`) so a re-run never resurrects it.
   * A catalog row a later run no longer places on the body is retired the same way, with
   * `catalogDroppedAt` saying it was the catalogs, not a person — so a run that places it again
   * brings it back.
   */
  bodyLandmarks: defineTable({
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    kind: literals(LANDMARK_KINDS),
    /** Where the label sits: an island's interior, a point's tip, a river's mouth on the shore. */
    point: latLng,
    /** The landmark's own footprint, where the source drew one (an island, a peninsula, a beach). */
    areaSqM: v.optional(v.number()),
    /** The bay the point falls in (A09 / D175), stamped at write and re-stamped by `restampParent`. */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    source: literals(LANDMARK_SOURCES),
    /**
     * Every upstream id this row stands for, prefixed by source (`osm:way/123`, `gnis:1459987`). An
     * array because one island is often both an OSM way and a GNIS point, and a re-run must find the
     * row by either — matched in memory over the body's rows, never by an index (Convex does not
     * index arrays, and a body's landmarks are one bounded read).
     */
    externalIds: v.array(v.string()),
    aliases: v.array(v.string()),
    /** Messages in the community corpus naming it — prominence's prior (L5a: a count, no text). */
    corpusMessages: v.optional(v.number()),
    /** Reports whose `where` names it — prominence's evidence, bumped at the report's write. */
    reportCount: v.optional(v.number()),
    moderatorEditedAt: v.optional(v.number()),
    removedAt: v.optional(v.number()),
    /**
     * Set with `removedAt` when no person retired the row: a complete ETL run no longer placed this
     * catalog row here, or a merge moved it past the cap. A run that places it again brings it back.
     */
    catalogDroppedAt: v.optional(v.number()),
    /**
     * Set with `removedAt` when a merge folded this row into the survivor's twin (D36): the place is
     * that row now. Kept so ids that point here still resolve; never matched by a writer again.
     */
    mergedIntoId: v.optional(v.id('bodyLandmarks')),
    /**
     * When a merge last changed what this row stands for (D36): moved it onto its body, or folded a
     * twin from the merged lake into it. A complete ETL run matched against a body export older than
     * this never drops the row, and keeps the footprint and kind the fold brought — that export
     * placed the merged lake's catalogs on the lake that no longer exists.
     */
    movedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id('profiles')),
    lastCampaignId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_water_body', ['waterBodyId'])
    // Live and removed read apart (`landmarksForBody`), so removals piling up can never push a live
    // row out of the per-body read. `removedAt` unset is an indexed value: equality on `undefined`
    // reads the live rows, and `gt(0)` (never a bare range) the removed.
    .index('by_water_body_removed', ['waterBodyId', 'removedAt']),

  /**
   * **Lake cams** (Phase B10): public webcams that look at a lake. One row a camera, staff's record of
   * it: what it is, where it stands and looks, why we may show it, and any "no" from its owner.
   *
   * **Skaters' queries read this row, so nothing that moves with each check is on it.** What the
   * checker finds is in `lakeCamStates` (written when what a skater sees changes) and `lakeCamChecks`
   * (written at every look, read by staff alone); the map reads this table only. The one field the
   * checker writes here is `onSince`, when a camera goes on or off. No reader decides for itself what a
   * skater may see: core's `cameraShows`, `cameraMark` and `shownPlacement` do.
   *
   * A row outlives its camera: a dark one stays listed, a taken-down one stays as a link, a hidden one
   * stays for staff, so a suggestion of it is recognized.
   */
  lakeCams: defineTable({
    // `waterBodyId` absent: on no lake (none in view, or its lake isn't in the corpus), so staff only.
    ...cameraFields,
    // The pin, direction and width, each with who says so. A guess is staff's until it's checked.
    ...cameraPlacement,
    /** The launch data's name for it: what a second load knows it by. Absent: staff added it. */
    key: v.optional(v.string()),
    /** The owner said no, or their terms do. Only the owner's yes takes it off. */
    ownerNo: v.optional(ownerNo),
    /** Staff only, and why. */
    hidden: v.optional(cameraHidden),
    /** A `link` whose camera staff found dark: we can't check a link's camera ourselves. */
    saidOff: v.optional(v.object({ at: v.number(), byUserId: v.optional(v.id('profiles')) })),
    /** Since when it has shown a picture or a video; absent while it shows neither. The checker's. */
    onSince: v.optional(v.number()),
    /** Core's `cameraSourceKey`: two rows with one key are one camera. A link's is its old picture's. */
    sourceKey: v.optional(v.string()),
    /** Core's `addressKey` of `pageUrl`. Several cameras may share a page. */
    pageKey: v.optional(v.string()),
    /** Absent: the launch data's. */
    addedByUserId: v.optional(v.id('profiles')),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    // The keys and the lake are optional and the indexes not sparse: `eq` on a real value only.
    .index('by_water_body', ['waterBodyId'])
    .index('by_key', ['key'])
    .index('by_source_key', ['sourceKey'])
    .index('by_page_key', ['pageKey']),

  /**
   * What a skater sees of a camera right now, one row a camera, none until something is found. Written
   * only when that changes, or hourly for a stream still live: a lake's page re-runs on each write.
   */
  lakeCamStates: defineTable({
    cameraId: v.id('lakeCams'),
    /**
     * **What YouTube told us of its stream**, apart from what staff typed on `lakeCams`: fetched
     * again or erased within 30 days of its own time (core's `youTubeDataIsDue`).
     */
    video: v.optional(cameraVideo),
    /** When our check last saw the stream live: ours, so it outlives the one above. Written at most
     *  hourly while it stays live. */
    confirmedAt: v.optional(v.number()),
    /** The newest picture, cleaned. The last one joins the day back (`lakeCamDay`) or is deleted as this is written. */
    pictureFileId: v.optional(v.id('_storage')),
    /** When the picture last changed (core's `pictureChangedAt`): never simply when we fetched it. */
    changedAt: v.optional(v.number()),
    /** When we first had this picture: after looks that failed, hours past `changedAt`. */
    gotAt: v.optional(v.number()),
    /**
     * The usual time between changes, copied from `lakeCamChecks` as the picture is written
     * (`keepPicture`): staff's list reads a camera's pace here, so it doesn't re-run at every look.
     */
    usualIntervalMs: v.optional(v.number()),
    /** When it was last seen working, where neither time above says. */
    lastSeenAt: v.optional(v.number()),
    /** When we first kept a picture from it, only while none has had an age (`changedAt`). */
    firstPictureAt: v.optional(v.number()),
    /** Pictures storage wouldn't delete. No reader serves one; the checker tries again. */
    filesOwed: v.optional(v.array(v.id('_storage'))),
  }).index('by_camera', ['cameraId']),

  /**
   * **A picture camera's day back** (B10 §15): its earlier pictures, one row each, at most a day of them
   * (core's `joinsTheDay`). Apart from `lakeCamStates`, so a lake's open page doesn't re-run for one.
   * Deleting a row's file is part of every takedown (`dropPicture`).
   */
  lakeCamDay: defineTable({
    cameraId: v.id('lakeCams'),
    fileId: v.id('_storage'),
    /** When it changed, as `lakeCamStates.changedAt` said while it was the newest. */
    changedAt: v.number(),
    /** When we first had it: later than `changedAt` by as long as the looks between them failed. */
    gotAt: v.number(),
    /** When it's erased, and from when no reader serves it. `0`: storage wouldn't delete it, and it's owed. */
    goesAt: v.number(),
  })
    .index('by_camera_goes', ['cameraId', 'goesAt'])
    .index('by_goes', ['goesAt']),

  /**
   * The checker's own notes on a camera, one row each, rewritten at every look. Staff read it; no
   * skater's query may. Bounded by its lists' caps (core's `MAX_KEPT_CHECKS`, `MAX_KEPT_CHANGES`).
   *
   * **A YouTube camera's row holds no history** (`recent`, `changes`, the interval): a figure made from
   * it could be a metric made from YouTube's data, which its policies forbid.
   */
  lakeCamChecks: defineTable({
    cameraId: v.id('lakeCams'),
    /** When its owner's server was last visited, written before the visit (`claimVisit`). */
    visitedAt: v.optional(v.number()),
    lastCheckedAt: v.optional(v.number()),
    failuresInARow: v.number(),
    /** How often its server has turned us away since its last picture (core's `turnedAwayAfter`). Absent: not once. */
    turnedAway: v.optional(v.number()),
    /** The newest looks, newest last. */
    recent: v.array(cameraCheck),
    /** When the picture changed, newest last, and the usual time between (core's `usualIntervalMs`). */
    changes: v.array(v.number()),
    usualIntervalMs: v.optional(v.number()),
    /**
     * The last picture we got: its hash, **when we last got that one** (a failed look doesn't move
     * it: core's `pictureChangedAt` dates a change from here), and its size.
     */
    picture: v.optional(
      v.object({
        hash: v.string(),
        seenAt: v.number(),
        bytes: v.number(),
        width: v.optional(v.number()),
        height: v.optional(v.number()),
        /** The `cameraSourceKey` it came from: another address's picture dates nothing here. */
        from: v.optional(v.string()),
        /** When we first got any picture from there: one that never changes is stuck from here. */
        since: v.optional(v.number()),
      }),
    ),
    /**
     * When each picture still being stored was begun: its file carries this camera and this time
     * (`lib/lakeCams/files.ts`), so one left behind by a run that was cut off is found and deleted.
     */
    storing: v.optional(v.array(v.number())),
    /** How far the files have been read for the entry `of`, where one pass couldn't read them all. */
    storingRead: v.optional(v.object({ of: v.number(), to: v.number() })),
    /** YouTube gave no answer at the last look, so what the camera shows is from before it. */
    noAnswerAt: v.optional(v.number()),
    /** Where the address now leads, when it has moved. */
    movedTo: v.optional(v.string()),
    certificateEndsAt: v.optional(v.number()),
  }).index('by_camera', ['cameraId']),

  /**
   * A camera's spells of trouble. `endedAt` absent: still going. A YouTube camera's spell is deleted
   * when it ends, for the reason `lakeCamChecks` keeps it no history.
   */
  lakeCamTroubles: defineTable({
    cameraId: v.id('lakeCams'),
    trouble: literals(CAMERA_TROUBLES),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index('by_camera_started', ['cameraId', 'startedAt'])
    // What is wrong now: `eq(cameraId).eq(endedAt, undefined)`, never a bare range.
    .index('by_camera_ended', ['cameraId', 'endedAt']),

  /**
   * **A YouTube channel's searches and its name**, one row a channel however many cameras are on it,
   * so one search serves them all. `claimSearch` (`lib/lakeCams/rows.ts`) is the only way to search.
   */
  lakeCamChannels: defineTable({
    channelId: v.string(),
    /** YouTube's name for it, and when it told us: erased with the rest at 30 days. */
    title: v.optional(v.object({ name: v.string(), fetchedAt: v.number() })),
    /** The searches made in the last 24 hours: what the shared budget is counted from. */
    searches: v.array(v.number()),
    /** Searches in a row that left a camera unfound, and when the next may go. */
    unsettled: v.number(),
    nextSearchAt: v.optional(v.number()),
    /** When its list of videos was last read for a missing camera (`claimList`). */
    listedAt: v.optional(v.number()),
    /** The cameras that reading was for. */
    listedFor: v.optional(v.array(v.id('lakeCams'))),
    /** What its list, and its last search, came back with: YouTube's data too, so erased with the title. */
    lastList: v.optional(channelRead),
    lastSearch: v.optional(channelRead),
  }).index('by_channel', ['channelId']),

  /**
   * **A camera staff deleted**, so a later load of the launch data can't bring it back. Kept for good.
   * One taken down or hidden needs no row here: its own stays.
   */
  lakeCamsGone: defineTable({
    key: v.optional(v.string()),
    sourceKey: v.optional(v.string()),
    cameraName: v.string(),
    at: v.number(),
    byUserId: v.id('profiles'),
  })
    .index('by_key', ['key'])
    .index('by_source_key', ['sourceKey']),

  /** How often a camera was opened on a UTC day. **A count only, never who**: no field may name one. */
  lakeCamOpens: defineTable({
    cameraId: v.id('lakeCams'),
    /** The day's UTC midnight. */
    day: v.number(),
    count: v.number(),
  })
    .index('by_camera_day', ['cameraId', 'day'])
    .index('by_day', ['day']),

  /**
   * **A body's short list of its place names** (B01-3u, D282): one row per body holding each live
   * landmark's id, kind, point and names (its name, then its spellings) and each live bay's id and
   * names — what a list of changes needs to check the landmark undo's whole rule (a landmark already
   * there under the old names, or a bay that answers to one) without reading up to 1,500 landmark rows
   * and every bay's outline per line. Bounded at the write (`lib/bodyNames`, `BODY_NAMES_MAX_BYTES`):
   * past it the row says `capped`, holds nothing, and every reader gives the answer it gave before the
   * row existed. Rebuilt whole beside every write of a landmark's or a bay's names, kind, point,
   * removal or body (`packages/guards`' `bodyNameWriters.test.ts` holds the list); a body with no row
   * (before its backfill) reads as before.
   */
  bodyNameLists: defineTable({
    waterBodyId: v.id('waterBodies'),
    capped: v.boolean(),
    landmarks: v.array(
      v.object({
        id: v.id('bodyLandmarks'),
        kind: literals(LANDMARK_KINDS),
        point: latLng,
        names: v.array(v.string()),
      }),
    ),
    bays: v.array(v.object({ id: v.id('waterBodySubAreas'), names: v.array(v.string()) })),
    updatedAt: v.number(),
  }).index('by_body', ['waterBodyId']),

  /**
   * The community corpus's unplaced names (D202) — a place the emails name that no landmark took:
   * "Apple Island" (a peninsula since the causeway, in neither catalog), "Hero's Welcome", "the sea
   * caves". A moderator's queue, loaded by `scripts/etl load-landmark-names` from the landmark pass's
   * leftovers: a count and a spelling, never text from a message (L5a).
   *
   * `waterBodyId` is the lake it is on when the corpus said and one lake answered; otherwise a
   * moderator picks one (or among `candidateBodyIds`). Then it is **placed** — a landmark dropped for
   * it, or it filed as another spelling of one already there — or **dismissed** with a reason. A
   * re-load refreshes the counts of open rows and never reopens a decided one.
   */
  corpusPlaceNames: defineTable({
    name: v.string(),
    /**
     * The load's upsert key: `landmarkNameKey(name)` and the parent lake the emails named, folded —
     * both from the corpus, never from a moderator's choice, so a re-load finds the row whatever lake
     * it was given since.
     */
    askKey: v.string(),
    aliases: v.array(v.string()),
    messages: v.number(),
    skatedMessages: v.number(),
    states: v.array(v.string()),
    parentName: v.optional(v.string()),
    waterBodyId: v.optional(v.id('waterBodies')),
    /** The lake's name and states when it was set — shown on the queue without reading its polygon. */
    lakeLabel: v.optional(v.string()),
    candidateBodyIds: v.optional(v.array(v.id('waterBodies'))),
    /** Labels for `candidateBodyIds`, in order. */
    candidateLabels: v.optional(v.array(v.string())),
    /**
     * The name already answers to landmarks on the map — on several lakes, or twice on one — and
     * the corpus did not say which it meant. Nothing to place; the question is which landmark it is.
     */
    alreadyNamed: v.optional(v.boolean()),
    status: literals(CORPUS_NAME_STATUSES),
    landmarkId: v.optional(v.id('bodyLandmarks')),
    dismissReason: v.optional(literals(CORPUS_NAME_DISMISS_REASONS)),
    dismissNote: v.optional(v.string()),
    decidedByUserId: v.optional(v.id('profiles')),
    decidedAt: v.optional(v.number()),
    lastCampaignId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    /**
     * The name and its spellings, the library's search rule (B01-7c): what Place names' search
     * (`search_name`) finds a row by. Kept by the one place-name writer (`lib/placeNameRows.ts`,
     * GR26) on every name or spelling write; absent on a row written before it, until the count's
     * backfill writes it — the search index doesn't see such a row.
     */
    searchText: v.optional(v.string()),
    /** Who set the lake, when a moderator did (B01-7c); absent: the load's (*From the emails*). */
    lakeSetByUserId: v.optional(v.id('profiles')),
  })
    .searchIndex('search_name', { searchField: 'searchText', filterFields: ['status'] })
    .index('by_ask_key', ['askKey'])
    .index('by_status_messages', ['status', 'messages'])
    .index('by_water_body_status', ['waterBodyId', 'status'])
    // One lake's names, most discussed first — its open list is the top of this range, never a
    // capped page sorted after (`openForBody`).
    .index('by_water_body_status_messages', ['waterBodyId', 'status', 'messages']),

  /**
   * What each catalog source read on the complete landmark loads this deployment accepted (D202) —
   * the bar a later load's sources must clear before it may retire anything (`landmarkSourceCheck`).
   * In the deployment, not a scratch file, because it vouches for what *this deployment's* rows were
   * built from; written only after a complete load applied without a failed batch
   * (`landmarks.acceptCompleteLoad`), so a transform nobody loaded never moves it. One row per
   * accepted load; the newest is the bar, each source at its highest accepted count unless the
   * operator excused a shrink (`nextLandmarkSourceBar`).
   */
  landmarkSourceBaselines: defineTable({
    sources: v.array(v.object({ source: v.string(), count: v.number() })),
    campaignId: v.optional(v.string()),
    /** The operator said a shortfall was a real shrink (`--accept-source-drop`). */
    acceptedShrink: v.optional(v.boolean()),
    acceptedAt: v.number(),
  }).index('by_accepted_at', ['acceptedAt']),

  // No `follows` table (D13): the social graph was removed. Reports are all public — the only
  // relationship that narrows access is a block (below).

  blocks: defineTable({
    blockerId: v.id('profiles'),
    blockedId: v.id('profiles'),
    createdAt: v.number(),
  })
    .index('by_blocker', ['blockerId'])
    .index('by_blocked', ['blockedId'])
    // Whether one person blocked another: a point read, however long either one's list is.
    .index('by_blocker_blocked', ['blockerId', 'blockedId']),

  /**
   * Corpus requests (A07b PR 2 / D106–D108, D179): a skater asking for a lake — to be activated,
   * admitted from a catalog, restored, un-ruled, or taken down — and a moderator's answer.
   *
   * **A request is a proposal; a moderator admits** (D107). One row per ask, never deleted: a
   * declined request stays as the record that four people asked for the same pond rather than one
   * unanswered tap. The requester reads the outcome on the lake's own drawer.
   *
   * `waterBodyId` is set for every kind but `admit`, where there is no body yet — `coord` is what the
   * skater pointed at, and `candidate` is what the resolver found in the catalog (the polygon a
   * moderator approves, with its provenance). `activityId` is D108's stronger evidence: a recorded
   * skate over the water.
   */
  waterBodyRequests: defineTable({
    kind: literals(REQUEST_KINDS),
    /**
     * Who filed it (D289, the governor's ruling of 2026-11-20): a person through an app, or a script
     * (`seedBayRequests`). A script's ask is machine-found work and files no Inbox item. Absent reads
     * as `app`; the rows the seed wrote before the field are backfilled.
     */
    origin: v.optional(literals(REQUEST_ORIGINS)),
    status: literals(REQUEST_STATUSES),
    requesterId: v.id('profiles'),
    /** Where the skater pointed — always stored, even when a body id resolves it, for the queue's map. */
    coord: latLng,
    waterBodyId: v.optional(v.id('waterBodies')),
    activityId: v.optional(v.id('gpsActivities')),
    /** The skater's sentence — why, or how to get in. Public to moderators only. */
    note: v.optional(v.string()),
    /**
     * For a `name_bay` (D201): the bay's name as the skater says it, and the spellings the corpus
     * seed knows it by. The name is the *question* — two people asking for "St. Albans Bay" are
     * one ask (`requestNameKey`), where two asks on the same lake for different bays are two — and
     * it is what the chord editor prefills. Required for `name_bay`, absent on every other kind.
     */
    name: v.optional(v.string()),
    aliases: v.optional(v.array(v.string())),
    /**
     * `requestNameKey(name)`, stored so the asks for one bay are an index range rather than a scan
     * and a fold (the `candidateExternalId` treatment). Written with `name`, never on its own —
     * except for a `suggest_camera`, whose question is its link: core's `addressKey` of it.
     */
    nameKey: v.optional(v.string()),
    /** For a `suggest_camera` (B10 §7): the link, and where the skater says it stands. */
    camera: v.optional(suggestedCamera),
    /**
     * The resolver's answer for an `admit` (D106): the catalog polygon and its provenance. Absent
     * until the action has run; `resolveError` says why it could not, and `resolvedAt` says it did.
     */
    candidate: v.optional(
      v.object({
        source: v.literal('3dhp'),
        externalId: v.string(),
        gnisId: v.optional(v.string()),
        name: v.string(),
        cls: v.optional(literals(WATER_BODY_CLASSES)),
        featureType: v.number(),
        polygon: geoJson,
        bbox,
        centroid: latLng,
        surfaceAreaSqM: v.number(),
        serviceUrl: v.string(),
        fetchedAt: v.number(),
      }),
    ),
    resolvedAt: v.optional(v.number()),
    resolveError: v.optional(v.string()),
    /**
     * The nearest listed body to the ask, as the catalog resolve found it (B01-5d): stamped by the
     * resolve's write through `listedBodiesNearCoord` with a bounded `marginMeters` (never a corpus
     * read), served as `candidate.nearestKnown` (board 2.3's *Nearest*). Optional, no backfill: a row
     * resolved before it reads `null` until *Look up again*.
     */
    nearestKnown: v.optional(
      v.object({ waterBodyId: v.id('waterBodies'), name: v.string(), meters: v.number() }),
    ),
    /**
     * `candidate.externalId`, lifted to the row so it can be indexed: two people tapping the same
     * pond file two `admit` rows with no `waterBodyId` to group them by, and the catalog id is the
     * one identity they share once resolved. Written with `candidate`, never on its own.
     */
    candidateExternalId: v.optional(v.string()),
    /** The moderator's decision. */
    decidedAt: v.optional(v.number()),
    decidedByUserId: v.optional(v.id('profiles')),
    decisionNote: v.optional(v.string()),
    /** For an approved `admit`: the body that was created. */
    admittedWaterBodyId: v.optional(v.id('waterBodies')),
    /** For a `name_landmark` (D202): the report whose `where` named the spot — the moderator's context. */
    reportId: v.optional(v.id('reports')),
    /** For an approved `name_landmark`: the landmark that answered it. */
    landmarkId: v.optional(v.id('bodyLandmarks')),
    /**
     * When the person who asked withdrew it (D248): `status` is `retracted`, and no moderator
     * decides it after. Only while it was `open`. Absent ⇒ not retracted.
     */
    retractedAt: v.optional(v.number()),
    /** When a retracted request is erased — 30 days on (`lib/erasure`). Absent ⇒ not due. */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    // The erasure sweep (D248): a `gt(0).lte(now)` range holds only due work.
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    // The landmark proposals a Report filed, so erasing the Report clears their link (D248).
    // `eq()` only: the field is optional and the index not sparse.
    .index('by_report', ['reportId'])
    // The moderator queue: open requests, oldest first (a request nobody answered is the worst row).
    .index('by_status_created', ['status', 'createdAt'])
    // The requester's own — the drawer's "you asked for this" line and the You-tab list.
    .index('by_requester_created', ['requesterId', 'createdAt'])
    // The per-person cap on OPEN asks: an equality on status, so a long history of decided rows
    // cannot push an open one out of a newest-N window (Greptile, PR #63).
    .index('by_requester_status', ['requesterId', 'status'])
    // A person's own open asks a person filed (`origin` unset; a script's are `'seed'`) — the exact
    // range a decision's own-filing check reads (D289, PR #170): bounded by the per-person caps at
    // the writers, however many asks a script filed in the same staffer's name. `eq()` only: the
    // field is optional and the index not sparse.
    .index('by_requester_status_origin', ['requesterId', 'status', 'origin'])
    // One person's asks on one lake — the drawer's "you asked for this" line, bounded by the
    // person rather than by the lake's whole history (PR #63, the read audit).
    .index('by_requester_body', ['requesterId', 'waterBodyId'])
    // Everything asked about one lake, for its drawer and for the dedup on create. `kind` sits
    // before `status` so the open asks of ONE kind — the sibling set a decision closes — are a
    // contiguous range a mutation can drain page by page, not a filter over a capped page of every
    // kind (Greptile, PR #63).
    .index('by_water_body', ['waterBodyId', 'kind', 'status'])
    // The asks for one bay (D201): `eq` on all four, so the optional `nameKey` is never ranged —
    // rows of other kinds lack it and would sort first under a bare range.
    .index('by_water_body_name', ['waterBodyId', 'kind', 'status', 'nameKey'])
    // Every `admit` that resolved to the same catalog feature — the sibling set a decision closes.
    // `eq()` only: the field is optional and the index is not sparse.
    .index('by_candidate_external_id', ['candidateExternalId', 'status'])
    // ── B01 server reads: what a contribution is (D253) ──
    // A request to add or activate a body, or a proposed name, is a contribution: read by time.
    .index('by_created_at', ['createdAt']),

  contentFlags: defineTable({
    flaggerId: v.id('profiles'),
    targetType: literals(FLAG_TARGET_TYPES),
    targetId: v.string(), // ref into the matching table
    reason: literals(FLAG_REASONS),
    note: v.optional(v.string()),
    status: literals(FLAG_STATUSES),
    resolvedByUserId: v.optional(v.id('profiles')), // a moderator or admin (D37)
    // Auto-flag bundling (A02) — see `lib/autoFlag.ts`. A recurring system-generated problem bumps a
    // count on its open row instead of filing an identical one; a recurrence *after* a resolution
    // files a NEW row carrying the count forward and pointing back, because flipping a terminal row
    // open again would retroactively change a past day's flag-resolution count in the 07-2 rollup that
    // `by_status_resolved_at` serves. All optional ⇒ migration-free; absent `occurrences` reads as 1.
    occurrences: v.optional(v.number()),
    lastOccurrenceAt: v.optional(v.number()),
    supersedesFlagId: v.optional(v.id('contentFlags')),
    // Who filed it (A08 §2.3): a person, or the system crossing a threshold. Absent on rows from before
    // the field and read as `auto` — the fail-quiet direction for the one reader that cares
    // (`content_flag_resolved` notifies only `user` flaggers). See `FLAG_ORIGINS`.
    origin: v.optional(literals(FLAG_ORIGINS)),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    /**
     * When the person who filed it withdrew it (D248): `status` is `retracted`, it left the queue,
     * and it no longer holds anything from erasure. Only a person's own flag, and only before a
     * moderator decides it. Absent ⇒ not retracted.
     */
    retractedAt: v.optional(v.number()),
    /**
     * Whose it is (B01, the founder's ruling of 2026-11-14: "flagged" means the person or their
     * content): the author of the flagged content, the person for a flag on a person, `null` where
     * no person is behind it (a body, or content gone before the backfill reached it). Stamped at
     * filing (`lib/flagSubject`); absent only on a row the backfill hasn't reached.
     */
    subjectUserId: v.optional(v.union(v.id('profiles'), v.null())),
    /** When a retracted flag is erased — 30 days on (`lib/erasure`). Absent ⇒ not due. */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
  })
    .index('by_status', ['status'])
    .index('by_target', ['targetType', 'targetId'])
    // A person's flags — on them or their content — by status (`eq` on both), a decided status's rows
    // in the order they were decided (People's History reads them newest first).
    .index('by_subject_status', ['subjectUserId', 'status', 'resolvedAt'])
    // The erasure sweep (D248): a `gt(0).lte(now)` range holds only due work.
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    // Departed-user redaction (`lib/contentPurge`): clear the free-text `note` on every flag this
    // person filed. Nothing else needs to look a flag up by its filer — the queue reads by status and
    // by target — so this index exists solely so that sweep can be a bounded equality read instead of
    // a scan of a table that grows forever.
    .index('by_flagger', ['flaggerId'])
    // Auto-flag bundling's lookup (A02): "is there an OPEN flag for this (target, reason), and what
    // was the most recent terminal one?" `by_target` alone can't answer that under a cap, and why is
    // worth writing down — it's the `lib/scan.ts` trap in a place where the cap *decides* something.
    // Terminal rows accumulate forever on a chronically-flagged target, and they pile up on **both
    // sides** of the open row: scanning ascending buries it under old dispositions, scanning
    // descending buries it under new ones. Either way the bump silently becomes a duplicate filing at
    // `occurrences: 1`, resetting the count on exactly the contributor the mechanism exists to track.
    // `status` and `reason` in the key turn both halves into equality reads, so no cap is involved in
    // the decision at all — `reason` earns its place because open rows are NOT one-per-target (user
    // flags dedupe per flagger and reason, so a much-flagged report carries several).
    .index('by_target_status_reason', ['targetType', 'targetId', 'status', 'reason'])
    // Analytics (Phase 07-2): flags *filed* on a day, and flags *resolved* on a day. The resolution
    // index is keyed by status first so the rollup reads only terminal rows in the day's range —
    // `actioned`/`dismissed` accumulate forever, and a scan of all of them would grow without bound.
    .index('by_created_at', ['createdAt'])
    .index('by_status_resolved_at', ['status', 'resolvedAt'])
    // ── B01 server reads: what a contribution is (D253) ──
    // A "not publicly accessible" report is a contribution; no other flag is. One reason by time
    // for the day and season reads, and one person's of that reason for *first-time*.
    .index('by_reason_created', ['reason', 'createdAt'])
    .index('by_flagger_reason_created', ['flaggerId', 'reason', 'createdAt'])
    // ── The reopen rule's exact questions (PR #170): each a point read, never a window ──
    // Has a newer flag taken this one's place?
    .index('by_supersedes', ['supersedesFlagId'])
    // This person's open flags on this target: at most one a reason (D645), so the rows are read for
    // the one that says the same thing (`lib/openFlags.openFlagLike`, and the reopen rule).
    // `origin: 'user'` for their own filing: an automatic flag names the rater whose thumb crossed it.
    .index('by_target_flagger_status_origin', [
      'targetType',
      'targetId',
      'flaggerId',
      'status',
      'origin',
    ])
    // Is an automatic flag of this reason open on this target? `origin` is optional (absent reads as
    // automatic): `eq` on every value, `undefined` included — never a bare range.
    .index('by_target_status_reason_origin', [
      'targetType',
      'targetId',
      'status',
      'reason',
      'origin',
    ]),

  moderationActions: defineTable({
    /**
     * The moderator/admin who acted — **absent when the system did** (A05c / D80).
     *
     * What the app does by itself is written here too, so it can be checked: a lake folded into its twin
     * by a load, and, until it stopped (D548), one hazard's pin into another. It has no human actor, and
     * putting the *creating skater* here would name a member as having taken a moderation action they
     * never took. Absent is the honest value, and "no actor" reads as "automatic" everywhere it is
     * rendered.
     *
     * `by_actor` is only ever an equality read for a specific moderator, so an unset value simply
     * never matches — no sparse-index trap here (the `lte`-on-optional problem needs a range).
     */
    actorId: v.optional(v.id('profiles')),
    action: literals(MODERATION_ACTIONS),
    targetType: literals(MODERATION_TARGET_TYPES),
    targetId: v.string(),
    reason: v.string(), // required — accountability for appeals/reversals
    metadata: v.optional(v.any()), // e.g. prior/new state, mergedIntoId, suspendedUntil
    /**
     * Set when this row undoes an earlier one (D226, B01 §11). The undo is a new action with its own
     * row — the audit log stays append-only — and History finds "undone by" through `by_undoes`.
     * Equality reads only, so the unset value on every other row never matches (no sparse-index trap).
     */
    undoesActionId: v.optional(v.id('moderationActions')),
    /**
     * Where this row sits in an undo chain (change → undo → undo of the undo → …), kept at the write
     * so no read walks a chain (`lib/undoChains`). On an undo row: the chain's first row (`undoRoot`)
     * and how many undos deep it is (`undoDepth`). On a chain's first row: how deep the chain's newest
     * undo is (`undoTop`) and who wrote it (`undoTopActorId`). A row stands while the undos above it
     * are even in number. Written only by `lib/audit.ts`; older rows get them from
     * `peopleJobs.backfillUndoChains`.
     */
    undoRoot: v.optional(v.id('moderationActions')),
    undoDepth: v.optional(v.number()),
    undoTop: v.optional(v.number()),
    undoTopActorId: v.optional(v.id('profiles')),
    /**
     * What a person made this write **through** — the script or agent, by its short name (D256).
     * The person stays the actor; this is a label, never a permission. Written only by
     * `lib/audit.ts`, from the caller's identity, and only when it passes `isAuditVia`. Older rows
     * have none and get none.
     */
    via: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_target', ['targetType', 'targetId'])
    .index('by_undoes', ['undoesActionId'])
    .index('by_actor', ['actorId'])
    // The 07-2 rollup's day slice (A05c): merges and unmerges are counted per day, which means reading
    // this table by time. Without the index that is a scan of an append-only audit log, i.e. the exact
    // unbounded-growth shape the Phase 07-2 rule forbids.
    .index('by_created_at', ['createdAt'])
    // ── B01-3: a body's history filtered by verb (Access's rulings, a tab's receipts) — an equality
    // on all three, so the filter is a range rather than a filter over a capped page. ──
    .index('by_target_action', ['targetType', 'targetId', 'action'])
    // ── Corpus's Hazard merges (Co2): one verb's rows in a time range, newest first — a season's
    // automatic hazard merges across every lake. Both fields are required, so the range is exact. ──
    .index('by_action_time', ['action', 'createdAt'])
    // ── B01-8f: a ledger history of every invoice or every rate, newest first — `by_target`'s type
    // prefix runs in target order, so its first 500 would be whichever targets sort last. ──
    .index('by_target_type_time', ['targetType', 'createdAt'])
    // ── B01, History's filters: a person's own rows in a date range, and past an *Older* cursor —
    // `by_target` runs in creation order, which a backfilled or seeded row's `createdAt` needn't
    // follow, so a range over it would be a guess. ──
    .index('by_target_time', ['targetType', 'targetId', 'createdAt']),

  /**
   * **A moderator's verdict on someone's content, kept with the person** (D248). One row per
   * top-level hide or remove (a Post's cascade onto its members and a derived Post hide are not
   * verdicts of their own), naming whose content it was, so one bounded read returns a person's
   * record whatever later happened to the content. A verdict **stands until a moderator reverses
   * it** — a restore, an undo, or, on content its author has since deleted, an overturn; the
   * author deleting the content does not clear it. A later verdict on the same item supersedes the
   * earlier one, so an item counts once. A standing verdict also holds withdrawn content back from
   * erasure. Written beside the audit row by `lib/contentVerdicts`; read by the People page (staff
   * only — never a skater-facing read, never reputation: D17/D50 stay boost-only).
   */
  contentVerdicts: defineTable({
    subjectUserId: v.id('profiles'),
    // `accessAlert`: a moderator's retraction recorded on an alert its author already retracted —
    // the one alert verdict kept, as evidence of a pattern of bad claims (founder call, 2026-11-13).
    targetType: literals(['report', 'post', 'comment', 'hazard', 'accessAlert', 'photo'] as const),
    targetId: v.string(),
    actionId: v.id('moderationActions'),
    kind: literals(['hidden', 'removed', 'retracted'] as const),
    at: v.number(),
    standing: v.boolean(),
    /** When it stopped standing, and the action that ended it (a reversal, or a later verdict). */
    endedAt: v.optional(v.number()),
    endedByActionId: v.optional(v.id('moderationActions')),
    /**
     * A later verdict on the same item exists (B01-4d): the record sheet shows an item once, as its
     * newest decision — a hide that became a removal is the removal, never also a Reversed hide.
     * `false` on an item's newest verdict, standing or ended; `true` once a later one is minted.
     * Written by every verdict writer (`lib/contentVerdicts`, the replay in `contentRecord`;
     * `packages/guards`' `verdictWriters.test.ts`); absent on a row from before, until the verdict
     * backfill (`peopleJobs:backfillVerdicts`) reaches it — the reads say `pending` until then.
     */
    superseded: v.optional(v.boolean()),
  })
    .index('by_subject_standing', ['subjectUserId', 'standing', 'at'])
    // The person's record of one kind (the People page's Hidden content filter).
    .index('by_subject_standing_type', ['subjectUserId', 'standing', 'targetType', 'at'])
    // Their verdicts in the order they ended (People's History, newest first): `gt(0)` on the optional
    // field, which a standing verdict lacks.
    .index('by_subject_ended', ['subjectUserId', 'endedAt'])
    // The record sheet's Reversed list (B01-4d): each item's newest verdict, once a moderator ended it —
    // `eq('superseded', false)` then `gt('endedAt', 0)` (a standing verdict lacks `endedAt`, which sorts
    // first; a row from before the flag lacks `superseded` and matches no `eq`).
    .index('by_subject_reversed', ['subjectUserId', 'superseded', 'endedAt'])
    .index('by_subject_reversed_type', ['subjectUserId', 'superseded', 'targetType', 'endedAt'])
    // An item's newest verdict, to mark it superseded when a later one is minted (equality reads only).
    .index('by_target_superseded', ['targetType', 'targetId', 'superseded'])
    .index('by_target_standing', ['targetType', 'targetId', 'standing'])
    // An item's decisions by when they were made (the record sheet's pane, B01-4d): `at` is required,
    // so the range needs no lower bound.
    .index('by_target_at', ['targetType', 'targetId', 'at'])
    .index('by_action', ['actionId'])
    // What an action ended, for its undo (`lib/contentVerdicts.recordUndoneVerdict`). Equality reads
    // only, so the unset value on every standing row never matches (no sparse-index trap).
    .index('by_ended_by', ['endedByActionId']),

  /**
   * **One small row per item its author took back** (B01-4m, D282): a Report, Post, comment or
   * hazard its author deleted (`authorDeletedAt`), or an access alert its author retracted (with a
   * time) — the record sheet's Deleted list and count, read as one index range of rows a few hundred
   * bytes each instead of each kind's whole documents. A row exists exactly while the item is so
   * withdrawn and not erased (an erased comment's shell has none); `held` is whether a moderator's
   * decision stands on it (then it is Standing's, not Deleted's). Written only by `lib/withdrawals`:
   * the row by every withdrawal writer and removed by the eraser, `held` beside every verdict write
   * (`packages/guards`' `withdrawalWriters.test.ts` holds both lists). Staff-only, never reputation.
   */
  contentWithdrawals: defineTable({
    subjectUserId: v.id('profiles'),
    targetType: literals(['report', 'post', 'comment', 'hazard', 'accessAlert'] as const),
    targetId: v.string(),
    /** The author's deletion, or the alert's retraction by its author. */
    withdrawnAt: v.number(),
    /**
     * The kind's place in the Deleted list's tie-break, inverted (a Report 4 … an alert 0), so a
     * descending read takes a tie in the list's order (`lib/recordReads.DELETED_KINDS`).
     */
    kindRank: v.number(),
    /** The item's own creation time: the list's last tie-break, as its cursors carry it. */
    targetCreatedAt: v.number(),
    held: v.boolean(),
  })
    .index('by_target', ['targetType', 'targetId'])
    // The Deleted list, every kind, in its order (withdrawal, kind, creation; all required fields).
    .index('by_subject_held', [
      'subjectUserId',
      'held',
      'withdrawnAt',
      'kindRank',
      'targetCreatedAt',
    ])
    // The same, narrowed to one kind.
    .index('by_subject_held_type', [
      'subjectUserId',
      'held',
      'targetType',
      'withdrawnAt',
      'targetCreatedAt',
    ]),

  /**
   * **One small row per withdrawn item held back from its erasure** (Ma284, D463): a Report, Post,
   * comment, hazard or access alert its author withdrew whose clock is stopped because a moderator's
   * standing decision or an undecided flag holds it — Machinery › Privacy's *Held back*, counted per
   * kind as one index range of rows a few dozen bytes each. A Post whose Reports are still listed
   * waits for them, not for a hold, and has none (its held Reports each have theirs). A row exists
   * exactly while the item's clock writer last stopped its clock for a hold: `lib/eraseClock` is its
   * one writer, in the same transaction as the clock (and drops it with content the Inbox seed's
   * clear deletes) (`packages/guards`' `eraseClockWriters.test.ts`
   * holds it). Nothing about a person. New in Ma284, widen-only, filled for what came before by
   * `erasureHolds:backfill`.
   */
  erasureHolds: defineTable({
    targetType: literals(['report', 'post', 'comment', 'hazard', 'accessAlert'] as const),
    targetId: v.string(),
  })
    // An item's row (the writer's point read), and a kind's rows (the count): both required fields.
    .index('by_target', ['targetType', 'targetId']),

  /**
   * **Where the held-back backfill stands** (Ma284): one row. `done` only when a run that began at the
   * start of every kind reached the end of the last; until then Privacy's *Held back* says it isn't
   * counted yet rather than drawing a number short of the truth. `run` names the current run, so a
   * pass of an older one does nothing.
   */
  erasureHoldBackfill: defineTable({
    run: v.number(),
    done: v.boolean(),
    /**
     * The kind the run has reached (`''` once it has ended), and where in it the next page starts
     * (`null`: the kind's start).
     */
    kind: v.string(),
    cursor: v.union(v.string(), v.null()),
    /** Rows given their hold so far this run, and rows looked at. */
    set: v.number(),
    looked: v.number(),
    startedAt: v.number(),
    updatedAt: v.number(),
  }).index('by_run', ['run']),

  /**
   * **A photo settlement owed** (D248). When the erasure sweep erases an item that carried photos, it
   * writes rows here in the same transaction — the uploader and the item's photo ids, at most
   * `SETTLE_CHUNK_IDS` a row, nothing else — and `erasure.settleStep` works from these rows, deleting
   * each photo nothing of the uploader's still uses, and deletes a row only after its settlement has
   * finished. So a pass that fails after an erasure loses no photo it owed: the uploader's place in
   * `photoSettlementQueue`, written beside the row, brings the next run's `erasure.settleOwed` to it.
   * Rows per erased item, not per uploader: an insert reads nothing, and a row is bounded by its
   * chunk, where a per-uploader list would be read and rewritten whole at every erasure and could
   * outgrow a document. Account deletion drops a person's rows with their private data.
   */
  photoSettlements: defineTable({
    uploaderId: v.id('profiles'),
    photoIds: v.array(v.id('photos')),
    owedAt: v.number(),
  }).index('by_uploader', ['uploaderId']),

  /**
   * **Who is owed a photo settlement, and how far it has got** (D248): one row per uploader with
   * debts in `photoSettlements`, written beside the first debt. `erasure.settleOwed` walks these by
   * `queuedAt`, one settlement step per uploader per turn, each step its own nested transaction: a
   * step that throws rolls back only that uploader's step, is counted here (`attempts`, the error's
   * class, never its message) and, after `MAX_SETTLE_ATTEMPTS`, parks the uploader — skipped by the
   * walk, its debts still owed and its photos untouched — and tried again by the daily retry (a few a
   * day, least recently tried first), or released at once by `erasure.retryParked`. Any successful
   * step clears the count (`lib/attempts`).
   * The step's position (phase, cursor, the photo ids and debts it took on) lives here, so a run that
   * dies resumes where it was. Per uploader rather than on the debts, because the settlement reads an
   * uploader's whole history and fails or succeeds as one. Account deletion drops it.
   */
  photoSettlementQueue: defineTable({
    uploaderId: v.id('profiles'),
    queuedAt: v.number(),
    phase: literals(['take', 'reports', 'hazards', 'clear'] as const),
    cursor: v.optional(v.string()),
    after: v.optional(v.number()),
    photoIds: v.optional(v.array(v.id('photos'))),
    owed: v.optional(v.array(v.id('photoSettlements'))),
    attempts: v.optional(v.number()),
    lastErrorClass: v.optional(v.string()),
    parkedAt: v.optional(v.number()),
    /** When the daily retry of parked settlements last tried it, if it has. */
    retriedAt: v.optional(v.number()),
  })
    .index('by_uploader', ['uploaderId'])
    .index('by_parked_queued', ['parkedAt', 'queuedAt']),

  /**
   * **A recurring job's failing work, where the work has no row of its own to carry it** (D258): a
   * weather cell, a body in a walk, a photo in the orphan walk, a hazard's weather, a state's NWS
   * alerts, the season watch's tick. One row per (job, key) while it keeps failing, the state
   * `lib/attempts` decides — failures in a row, the last one's class (never its message), parked
   * after three — and deleted by the first attempt that goes through. `key` is the work's id or key,
   * never content; `scope` is what the retry needs beside it (a rollover's season) or which walk it
   * belongs to (a registry walk's tier). The queue-shaped jobs keep this state on their own rows
   * instead, since their due range must leave a parked row out (`notificationQueue`,
   * `gpsActivities`, `bodySummaryRefreshes`).
   */
  jobFailures: defineTable({
    job: literals(FAILING_JOBS),
    key: v.string(),
    scope: v.optional(v.string()),
    attempts: v.number(),
    errorClass: v.string(),
    firstFailedAt: v.number(),
    lastFailedAt: v.number(),
    parkedAt: v.optional(v.number()),
    retriedAt: v.optional(v.number()),
  })
    .index('by_job_key', ['job', 'key'])
    // A job's parked work, oldest first: `eq(job).gt(parkedAt, 0)` — the field is optional and the
    // index not sparse. `eq(job).eq(parkedAt, undefined)` is what is failing but not yet parked.
    .index('by_job_parked', ['job', 'parkedAt'])
    // A job's failures by when they last failed (the field is required): what failed since a walk
    // began, and what a complete walk or lap did not see fail again — read without a capped scan of
    // every key, so a large backlog of old failures never hides a new one or outlives its forgetting.
    .index('by_job_last_failed', ['job', 'lastFailedAt']),

  /**
   * **Where a walk that laps its table is** (D258): the orphan-photo walk, the account-deletion and
   * redaction turns, the expired-export sweep. A position in an index (`value` the indexed number,
   * `creationTime` the tie-break), so each run starts after where the last one stopped and an item
   * that keeps failing — or keeps being kept — is passed, never re-read at the head for ever. `run`
   * and `leaseUntil` let one chain own a lap: a cron tick that finds a live lease stands down. No
   * position ⇒ the next lap starts at the beginning.
   */
  jobPositions: defineTable({
    job: literals(LAPPING_JOBS),
    value: v.optional(v.number()),
    creationTime: v.optional(v.number()),
    run: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
    lapStartedAt: v.optional(v.number()),
    lapsCompleted: v.optional(v.number()),
    updatedAt: v.number(),
  }).index('by_job', ['job']),

  /**
   * What an audited action replaced, when it is too big for the audit row (D226, B01 §11): a
   * sub-area's previous polygon, a body's previous weather grid, and every row a body merge moved
   * or deleted. Written in the same mutation as the action, read only by its undo, keyed by the
   * audit row. `part` orders a payload split across rows (a merge of a busy body).
   */
  auditSnapshots: defineTable({
    actionId: v.id('moderationActions'),
    part: v.number(),
    payload: v.any(),
    createdAt: v.number(),
  }).index('by_action', ['actionId', 'part']),

  /**
   * **A support ticket** — one lane, three doors (D428): the app's form and Feedback button
   * (`origin` absent or `app`), and email (`origin: 'email'`, B06). Staff-only and PII (D37, D429).
   *
   * **An app ticket** carries its filer: `clerkUserId` always, `userId` once they have a profile. Its
   * address is never stored: a reply resolves it at send.
   *
   * **An emailed ticket names nobody** (D430): no `userId`, no `clerkUserId` — a `From` header is a
   * hint, never an identity, and a match to an account is read at view time, never written here. It
   * stores what the email said of itself instead (D431): `fromEmail` (where every reply goes),
   * `fromName`, `subject`, `emailAuth` and `emailMessageId`. So every reader keyed on a person
   * (`by_clerk_user_created`, the filer, the person's counts) finds no emailed ticket, by
   * construction. An emailed ticket is filed `other`.
   *
   * **A ticket row stays app-sized** (B06-2): an emailed ticket's `body` is only an opening excerpt,
   * at most the app form's `MAX_SUPPORT_BODY_LENGTH` (core's `openingExcerpt`). The email's full text,
   * whether it was cut and what attachments it dropped live on its **opening message** (a
   * `supportMessages` row of kind `inbound` with `opening: true`), so the readers that fetch whole
   * ticket rows — Metrics, the rollups, People — read a row no larger than an app ticket's.
   *
   * Every field below `heldForLane` is optional and new in B06: a widen with no backfill, and no
   * narrow. Each string is capped at its writer by core's `textCaps` (named per field), and the row's
   * worst case is `lib/readBudget.ROW_MAX.supportTicket`.
   */
  supportTickets: defineTable({
    userId: v.optional(v.id('profiles')), // absent when the Clerk user has no profile row yet; always on an emailed ticket
    // The submitter's Clerk subject — always present on an app ticket (`create` requires an
    // authenticated identity) and stamped even when `userId` is absent, so the per-submitter rate
    // limit works pre-provisioning. **Absent on an emailed ticket** (D430).
    clerkUserId: v.optional(v.string()),
    category: literals(SUPPORT_CATEGORIES),
    body: v.string(),
    status: literals(SUPPORT_STATUSES),
    assignedToUserId: v.optional(v.id('profiles')),
    // What the client attached: the mutation's own argument (`lib/validators.supportContext`).
    context: v.optional(supportContext),
    resolvedByUserId: v.optional(v.id('profiles')),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    // A safety ticket filed past the lane's bound on immediate safety emails (`lib/supportDigest`):
    // not mailed at once, so the lane's hourly email counts it. Absent on every other ticket, and on
    // every safety ticket that was mailed at once (all of them before the bound existed).
    heldForLane: v.optional(v.literal(true)),
    // ── Email (B06, D431) ──
    // Its door; absent reads as `app`, through `lib/supportLookups.ticketOrigin` — never read raw.
    origin: v.optional(literals(TICKET_ORIGINS)),
    // The sender's address in core's `emailKeyOf` form, at most `MAX_EMAIL_ADDRESS_LENGTH`: where
    // every reply on the ticket goes (never a matched account's address). Emailed tickets only.
    fromEmail: v.optional(v.string()),
    // Where its filer asked to be answered (B10, *It's my camera*), in the same key form and cap: an
    // owner may file from a skater's account and want the answer at the camera's own address. Every
    // reply goes there (`lib/supportThread.replyAddressOf`). Absent: the account's own address, or an
    // emailed ticket. On the ticket alone, never on the camera, and erased with it.
    replyToEmail: v.optional(v.string()),
    // The lake cam the ticket is about (B10). The row may be gone since; a merge never changes its id.
    lakeCamId: v.optional(v.id('lakeCams')),
    // What its owner asked for there. Absent where staff picked the camera: the email says it.
    lakeCamWants: v.optional(literals(CAMERA_OWNER_WANTS)),
    // The `From` header's display name, control characters removed, at most `MAX_EMAIL_NAME_LENGTH`.
    fromName: v.optional(v.string()),
    // The subject line, cleaned (`cleanSubject`), at most `MAX_EMAIL_SUBJECT_LENGTH`.
    subject: v.optional(v.string()),
    // The provider's DMARC result for the email that opened it (D430): a hint, never an identity.
    emailAuth: v.optional(literals(EMAIL_AUTH_RESULTS)),
    // The ticket's reply token (`mintThreadToken`, exactly `THREAD_TOKEN_LENGTH` lowercase base-32
    // characters): minted when an email opens the ticket, or at the first reply on an app ticket.
    // Read only through `by_thread_token` with `eq` (`lib/supportLookups.ticketByThreadToken`).
    threadToken: v.optional(v.string()),
    // The `Message-ID` of the email that opened it (core's `storedMessageId`: visible ASCII, at most
    // `MAX_STORED_MESSAGE_ID_LENGTH`; a longer id is not stored). Emailed tickets only.
    emailMessageId: v.optional(v.string()),
    // The chain of message ids seen on the ticket, newest last, each a `storedMessageId` value: at
    // most `MAX_EMAIL_REFERENCES` (the newest), cut at its writer (`mergeReferences`) — what a reply's
    // `References` is built from (`threadHeaders`). On an app ticket once an answer has been emailed
    // into it.
    emailReferences: v.optional(v.array(v.string())),
    // The email carried this deployment's token tag — a well-formed token that matched no ticket, or
    // a mangled one: filed anew, and marked for staff ("sent to a conversation we no longer have").
    strayToken: v.optional(v.literal(true)),
    // How many emails the ticket holds (`inbound` messages, the opening one included): the per-ticket
    // total cap (core's `INBOUND_PER_TICKET_TOTAL`) reads it, since the ledger that counts a day's is
    // purged after 30 days. Written only by `supportInbound.file`; absent reads as 0.
    inboundCount: v.optional(v.number()),
    // A person's emailed answers (an email joined to the ticket from a person, never an auto-reply
    // or a bounce, and never the email that opened it), as two instants, each the newest seen and
    // never moved back: when one arrived (`lastInboundAt`, its ledger row's `receivedAt`, the time
    // staff are shown) and when one was filed onto the ticket (`lastInboundFiledAt`, its message's
    // `createdAt`, the time "waiting" is judged by). Written only by `supportInbound.file` and the
    // backfill (`supportWaitingBackfill`). Absent: no answer.
    lastInboundAt: v.optional(v.number()),
    lastInboundFiledAt: v.optional(v.number()),
    // When the newest staff reply that was sent had been written (the reply message's `createdAt`,
    // not its `sentAt`): stamped when a reply becomes `sent` (`support.replySent`) and by the backfill.
    // A failed, canceled or removed reply never counts. Absent: none sent. With the two above, what
    // says whether the ticket waits on staff (`lib/supportWaiting`): it does with no sent reply, or
    // once an answer was filed after the newest sent reply was written, which staff could not have
    // seen when they wrote it. No index on any of the three: read only on a row already read.
    lastReplyWrittenAt: v.optional(v.number()),
    // When the newest bounce of one of our replies arrived (its ledger row's `receivedAt`, never
    // moved back): written only by `supportInbound.file`. A bounce is never an answer, so the three
    // above ignore it; the list row reads this to say the reply bounced (`lib/supportWaiting`).
    // Absent: none. No index: read only on a row already read.
    lastBounceAt: v.optional(v.number()),
    // When an admin pressed Erase on it (B06, `supportErase`): its erase is running in passes. Gone
    // from the Inbox (its item left in the press), from People's Appeals and a person's record; no
    // staff write and no email reaches it (`lib/supportLookups.isErasing`), until the pass that
    // deletes it. A press whose passes stopped part-way is finished by the daily support clear
    // (`supportClear`, through `by_erasing_at`). The July clear marks a ticket the same way, at its
    // run's clock, when a pass stops part-way through it (`lib/supportThread.markUnfinished`).
    // Absent on every other ticket.
    erasingAt: v.optional(v.number()),
    // A legal hold (B06, D458): `held` while an admin keeps it for a legal reason, `accountGone` once
    // the person's account deletion has passed it by (a closed record: no reply, no mail). While it's
    // set, nothing erases it — the July clear passes it by, an Erase refuses it, an address's Erase
    // and the account erase read only erasable tickets (`by_from_email_hold_created`,
    // `by_clerk_user_hold_created`), and the shared erase throws on one. The note and who placed it
    // live on its record (`supportLegalHolds`), never here. Absent: not kept.
    legalHold: v.optional(literals(LEGAL_HOLD_STATES)),
  })
    .index('by_status', ['status'])
    // The People page's Appeals open lane: a status's account tickets only (`lib/peopleFigures`).
    .index('by_status_category', ['status', 'category'])
    // Rate-limit lookup: how many tickets this submitter filed inside the window.
    .index('by_clerk_user_created', ['clerkUserId', 'createdAt'])
    // Analytics (Phase 07-2): volume by category on a day, and resolution latency for tickets closed
    // that day — same bounded-by-status shape as `contentFlags` above.
    .index('by_created_at', ['createdAt'])
    .index('by_status_resolved_at', ['status', 'resolvedAt'])
    // B06: both on optional fields, so **not sparse** — every app ticket sits in each under
    // `undefined`. Read only with `eq` on a concrete value, through `lib/supportLookups`
    // (`ticketByThreadToken`, `ticketsFromEmail`), never a bare range.
    .index('by_thread_token', ['threadToken'])
    .index('by_from_email_created', ['fromEmail', 'createdAt'])
    // The Appeals lane's emailed candidates (D438): a status's emailed tickets whose sender check
    // passed. `origin` and `emailAuth` are optional, so this is not sparse either — read only with
    // `eq` on all three, through `lib/supportLookups.emailedPassedByStatus`.
    .index('by_status_origin_auth', ['status', 'origin', 'emailAuth'])
    // The erases a press left part-way (B06): `erasingAt` is optional, so this is not sparse — read
    // only with a lower bound (`gte(0)`) and an upper one (`supportClear`'s stray pass), never bare.
    .index('by_erasing_at', ['erasingAt'])
    // The erase doors (D458): an address's, and an account's by its Clerk subject, read only with
    // `eq` on a concrete address or subject and `eq` on the hold — `undefined` for what may be erased,
    // a state for what is kept (`lib/supportLookups.erasableFromEmail`, `heldFromEmail`, …). Never a
    // bare range: `legalHold` is optional, so every ticket sits in each.
    .index('by_from_email_hold_created', ['fromEmail', 'legalHold', 'createdAt'])
    // The same two doors, for an app ticket that asked to be answered at an address (B10).
    .index('by_reply_to_hold_created', ['replyToEmail', 'legalHold', 'createdAt'])
    .index('by_clerk_user_hold_created', ['clerkUserId', 'legalHold', 'createdAt']),

  /**
   * **A legal hold's record** (B06, D458): who kept a support conversation for a legal reason, when,
   * and why (`note`, staff-only, at most `LEGAL_HOLD_SETTINGS.noteMax` characters, trimmed), and, once
   * lifted, who lifted it and when. The note is the only prose, and it may say who the conversation
   * was with (the place dialog asks for that, since an app one past its account names nobody): the
   * notice says so. A hold the account erase passed by carries when (`accountGoneAt`); one lifted
   * after that erased its conversation (`erasedOnLift`). Kept `LEGAL_HOLD_SETTINGS.keepAfterLiftMs` after the
   * lift, then deleted by the daily support clear (`supportClear`); the audit rows keep who and when
   * for good, never the note. One current record a ticket at most (`liftedAt` absent).
   */
  supportLegalHolds: defineTable({
    ticketId: v.id('supportTickets'),
    origin: literals(TICKET_ORIGINS),
    placedAt: v.number(),
    placedBy: v.id('profiles'),
    note: v.string(),
    accountGoneAt: v.optional(v.number()),
    liftedAt: v.optional(v.number()),
    liftedBy: v.optional(v.id('profiles')),
    erasedOnLift: v.optional(v.literal(true)),
  })
    // A ticket's current hold: `eq` on the ticket and `liftedAt: undefined` (not sparse).
    .index('by_ticket_lifted', ['ticketId', 'liftedAt'])
    // Not sparse (`liftedAt` is optional): Machinery's list reads the standing ones with
    // `eq(undefined)` and the lifted ones with `gte(0)`, the clear's purge with both bounds; never bare.
    .index('by_lifted_at', ['liftedAt']),

  /**
   * **A staffer's note or email reply on a support ticket** (B01-5f, D284), **or an answer the person
   * emailed into it** (`kind: 'inbound'`, B06). Staff-only and PII: no
   * read outside `inbox.support.read` returns one. A note is soft-removed (`removedAt`, its undo); a
   * reply is written `settling` with `sendAfter` one settle window on, and the scheduled send re-reads
   * the row and sends only while it still settles — so canceling inside the window is the undo, and
   * a sent reply can't be unsent. A reply that can't go (a seeded person; no sender or provider key
   * on the deployment) is written `failed` at once with nothing scheduled, as the plan rules; one
   * whose send died is settled by its watch (`support.watchReply`). A reply's address is never stored on
   * it: it is resolved at send — the person's profile, else the ticket's Clerk subject (a ticket filed
   * before provisioning), and for an emailed ticket the ticket's `fromEmail` (D431).
   *
   * **An inbound message** (B06) is the person's: it has no author (`authorId` absent — asserted
   * present on every note and reply, `lib/supportThread.insertStaffMessage`), none of a reply's send
   * fields, and the email's own facts instead (`fromEmail` … `opening`, below). It is never
   * removed, canceled or undone: those verbs are a note's and a reply's. An emailed ticket's own
   * email is its **opening** message (`opening: true`), written with the ticket.
   */
  supportMessages: defineTable({
    ticketId: v.id('supportTickets'),
    kind: literals(SUPPORT_MESSAGE_KINDS),
    // Widened optional in B06 and never narrowed back: a note or a reply always carries it (asserted
    // at its one writer); an inbound message never does.
    authorId: v.optional(v.id('profiles')),
    // Capped at its writer: core's `MAX_SUPPORT_NOTE_LENGTH` / `MAX_SUPPORT_REPLY_LENGTH`, and an
    // inbound message's `MAX_INBOUND_BODY_LENGTH`.
    body: v.string(),
    createdAt: v.number(),
    removedAt: v.optional(v.number()),
    // A reply's send, absent on a note.
    sendAfter: v.optional(v.number()),
    status: v.optional(literals(['settling', 'sent', 'canceled', 'failed'] as const)),
    sentAt: v.optional(v.number()),
    /**
     * Why a reply wasn't sent, as a class, never the provider's message or an address:
     * `unconfigured` (no `SUPPORT_FROM_EMAIL`), `seed` (a seeded ticket — the seed never sends),
     * `noAddress` (no profile email and no Clerk address), `sendFailed` (the provider refused, or
     * no send ever ran), `outcomeUnknown` (B01-5f review: its send claimed it and then stopped
     * before saying how it went — it may or may not have been sent; never resent by itself).
     */
    failedWhy: v.optional(
      literals(['unconfigured', 'seed', 'noAddress', 'sendFailed', 'outcomeUnknown'] as const),
    ),
    /**
     * The audit row its write made (`support_note` / `support_reply`), stamped by that write in the
     * same transaction, right after the row: a reply's cancel undoes it by id. Optional only because
     * the row names the message, so the message is inserted first.
     */
    actionId: v.optional(v.id('moderationActions')),
    /**
     * The client's own key for the write that made it (B01-5f review): a second `addNote` / `reply`
     * with the same key on the same ticket answers the first instead of writing again — a Send pressed
     * twice across a slow connection. 8–64 of `[A-Za-z0-9_-]`; absent on a write that sent none.
     */
    clientKey: v.optional(v.string()),
    /**
     * **Where an app ticket's answerable reply may have gone** (B06, answers out): the recipient's
     * address in core's `emailKeyOf` form, at most `MAX_EMAIL_ADDRESS_LENGTH`, on a reply that carries
     * the ticket's reply address — written once the address is known and before the email can leave
     * (`support.claimReply` for a mirrored address, `replyRecipient` for one the send learns from
     * Clerk), kept when it is sent or its outcome is unknown, cleared when the send is known not to
     * have left (`replyFailed`, `releaseClaim`): present exactly when the email may have reached them.
     * So an answer emailed back can be told "from this address" or "from a different address"
     * (`lib/supportThread.inboundSenders`). Only there: an app ticket stores no address otherwise,
     * and an emailed ticket's replies go to its `fromEmail`. PII: served by no read and in no export,
     * erased with the message.
     */
    recipientEmail: v.optional(v.string()),
    /**
     * **When `recipientEmail` was fixed for the send** (B06, the PR's automated review): written in
     * the same patch as it (the claim's stamp for a mirrored address; the record's own time for one
     * learned from Clerk; the send's answer's time — `replySent`, or an `outcomeUnknown` — when it is
     * the first to record an address or names a different one), kept with it, cleared with it. An
     * answer is read against the recipient fixed before it arrived (its `receivedAt`,
     * `inboundSenders`), never one chosen later — so a reply queued before
     * an answer and sent after the account's address changed leaves that answer as it was. Indexed
     * (`by_ticket_fixed`) for the thread view, whose window of the newest messages can cut away the
     * reply an answer is read against (`lib/supportLookups.repliesFixedNewest`). A row without it
     * reads its reply's `createdAt`, the rule before it.
     */
    recipientFixedAt: v.optional(v.number()),
    // ── An inbound message's own (B06); absent on a note or a reply ──
    // Who it came from, in `emailKeyOf` form, at most `MAX_EMAIL_ADDRESS_LENGTH` — which can differ
    // from the ticket's `fromEmail` (a valid token from another sender: "From a different address").
    fromEmail: v.optional(v.string()),
    // How it was matched to the ticket: its reply token, or the message chain.
    via: v.optional(literals(INBOUND_VIAS)),
    // When the email arrived: its ledger row's `receivedAt` (the webhook's accept), copied by
    // `fileInbound` onto every message it writes, the opening one included. Filing can come hours
    // later (a fetch retried or put off), and `createdAt` is the filing, so an answer is read
    // against the reply recipients fixed before it *arrived* (`lib/supportThread.inboundSenders`).
    // Display and thread order stay by `createdAt`. Never served to staff; the person's export gives
    // it as the answer's `receivedAt`. Optional with no index: a row from before it reads its
    // `createdAt`.
    receivedAt: v.optional(v.number()),
    // The provider's DMARC result for this email (the ticket's own validator): written on every
    // inbound message, the opening one included, so a failed sender check shows per message.
    emailAuth: v.optional(literals(EMAIL_AUTH_RESULTS)),
    // An automated answer: an auto-reply (folded, reopens nothing) or a bounce of one of our replies.
    automated: v.optional(literals(INBOUND_AUTOMATED)),
    // Its own `Message-ID` (`storedMessageId`: visible ASCII, at most `MAX_STORED_MESSAGE_ID_LENGTH`).
    emailMessageId: v.optional(v.string()),
    // The stored body was cut at `MAX_INBOUND_BODY_LENGTH`.
    bodyCut: v.optional(v.literal(true)),
    // What arrived and was not kept (`sortAttachments`): with its kept and pending images, at most
    // `MAX_DROPPED_ATTACHMENTS` in all; an image candidate that isn't kept joins it with its `why`.
    attachmentsDropped: v.optional(v.array(droppedAttachment)),
    // B06-6: the images kept from it, cleaned of their hidden details, at most `MAX_KEPT_IMAGES`, in
    // the order they arrived. Each is written by the mutation that records its `emailImages` row as
    // kept, and its bytes are deleted by the mutation that deletes this message.
    images: v.optional(v.array(keptImage)),
    // B06-6: how many of its image candidates are still being fetched and cleaned; absent at none.
    imagesPending: v.optional(v.number()),
    // The email that opened an emailed ticket (B06-2): its full text, where the ticket row keeps only
    // an opening excerpt. One per emailed ticket, written with it; never on an answer.
    opening: v.optional(v.literal(true)),
  })
    .index('by_ticket_created', ['ticketId', 'createdAt'])
    // `eq` on both fields only — a concrete key never matches the rows that lack one (not sparse).
    .index('by_ticket_client_key', ['ticketId', 'clientKey'])
    // A ticket's replies by when their recipient was fixed (B06). Not sparse: every note, answer and
    // unfixed reply sits under `undefined`, first — so every range on it carries `gt(0)`, and it is
    // read only through `lib/supportLookups.repliesFixedNewest`.
    .index('by_ticket_fixed', ['ticketId', 'recipientFixedAt'])
    // A ticket's messages of one kind, newest last (B08): a reply's frame finds the person's last
    // emailed answer however many replies and notes came after it.
    .index('by_ticket_kind_created', ['ticketId', 'kind', 'createdAt']),

  /**
   * **One emailed image, from candidate to kept or not** (B06-6, plan §3.5): the attempt, the
   * idempotency key and the ledger of its bytes at once, for every email inbox that keeps images —
   * each row names its `lane` (support's is the first; `lib/emailImageLanes`). A lane's filing writes
   * one row per image candidate (core's `sortAttachments`, at most the lane's `perMessage`: support's
   * five) in the transaction that writes its message; the keep run takes them one at a time, in
   * `ordinal` order.
   *
   * - `pending` — waiting for a run (`runs` counts the runs that tried it: two at most).
   * - `storing` — claimed by a run at `claimedAt`: being fetched, cleaned and stored. A blob that run
   *   stores carries this row's id in its content type (`gli-email-image=<id>`), so a run that died
   *   leaves nothing a sweep can't find: it searches `_storage` from `claimedAt` to the action's
   *   lifetime for that tag (`scanFrom` is its place).
   * - `kept` — `storageId` named, written in the same mutation that adds the image to its message.
   * - `notKept` — `why`, also written onto the message's listing.
   * - `doomed` — a blob whose delete failed: `storageId` kept so the sweep retries until it is gone,
   *   each try at `nextTryAt` (`tries` so far), and `bytes` when the file was a kept one, still counted
   *   in its lane's `emailImageTotals` row until the delete succeeds.
   *
   * **PII**: the file's name and the sender's address (for the per-sender cap). A row goes with its
   * message; one whose message is erased while its blob is in flight or undeletable stays only as a
   * tombstone (`erased`: no message, no parent and nothing of the email) until the sweep finishes
   * with its blob; a blob that couldn't be deleted at once gets a `doomed` tombstone of its own.
   */
  emailImages: defineTable({
    // Which inbox it is: its binding reads its message, and its lane's caps and total hold it.
    // Required, so every index that leads with it holds every row.
    lane: emailImageLane,
    // Its message and that message's parent (support: a `supportMessages` and a `supportTickets`
    // id): typed ids of one lane's tables, by `lib/enums`' one line a lane; each binding tells its
    // own table's from another lane's (`normalizeId`). Absent only on a tombstone, so
    // `by_lane_message` never reaches one.
    messageId: v.optional(emailImageMessageId),
    parentId: v.optional(emailImageParentId),
    // Its place in the email's attachments among the candidates, from 0.
    ordinal: v.number(),
    state: literals(['pending', 'storing', 'kept', 'notKept', 'doomed'] as const),
    createdAt: v.number(),
    // The provider's ids it is fetched by (`isEmailId`, `isAttachmentId`). Gone on a tombstone.
    emailId: v.optional(v.string()),
    attachmentId: v.optional(v.string()),
    // The sender, in `emailKeyOf` form, at most `MAX_EMAIL_ADDRESS_LENGTH`: the per-sender day cap's
    // key, read only with `eq` on a concrete value and a lower bound on `keptAt`. Gone on a tombstone.
    fromEmail: v.optional(v.string()),
    // Its listing (`ImageCandidate`): what the message lists if it isn't kept. Gone on a tombstone.
    filename: v.optional(v.string()),
    contentType: v.optional(v.string()),
    size: v.optional(v.number()),
    // How many runs have tried it (each claim adds one).
    runs: v.number(),
    claimedAt: v.optional(v.number()),
    scanFrom: v.optional(v.number()),
    storageId: v.optional(v.string()), // its cleaned file, once stored (a `_storage` id)
    keptAt: v.optional(v.number()),
    bytes: v.optional(v.number()),
    why: v.optional(literals(IMAGE_NOT_KEPT_REASONS)),
    // A cleaning's refusal's rule: one of core's `IMAGE_CLEAN_DETAILS`, checked at the write
    // (`lib/emailImages.cleanDetailOf`). A bounded string, not a literal union, so a rule the cleaner
    // adds is never a migration. Served by no read; there to count which rules refuse real mail.
    detail: v.optional(v.string()),
    erased: v.optional(v.literal(true)),
    // A `doomed` row's delete: when it is next tried, and how many tries have failed.
    nextTryAt: v.optional(v.number()),
    tries: v.optional(v.number()),
  })
    .index('by_lane_message', ['lane', 'messageId', 'ordinal'])
    // `eq` on a state; `storing` rows always carry `claimedAt`, and reads give both bounds.
    .index('by_state_claimed', ['state', 'claimedAt'])
    .index('by_state_created', ['state', 'createdAt'])
    // A lane's day caps: `eq` on the lane (and the sender), and a lower bound on `keptAt` always.
    .index('by_lane_kept', ['lane', 'keptAt'])
    .index('by_lane_from_kept', ['lane', 'fromEmail', 'keptAt'])
    // The sweep's due `doomed` rows: `eq` on the state and a lower bound on `nextTryAt` always, so a
    // row lacking it (none is written without one) is never read as due.
    .index('by_state_next', ['state', 'nextTryAt']),

  /**
   * **What each lane's kept emailed images weigh, all told** (B06-6): one row a lane, `bytes` and
   * `count` of its kept images' files in storage now, held under the lane's `caps.bytesMax`
   * (support's is core's `SUPPORT_IMAGE_BYTES_MAX`). Written only by `lib/emailImageTotals`
   * (`packages/guards`' `emailImageTotals.test.ts`): added when a file is attached, taken off when it
   * is really deleted. No row means nothing of that lane is kept. No PII.
   */
  emailImageTotals: defineTable({
    lane: emailImageLane,
    bytes: v.number(),
    count: v.number(),
  }).index('by_lane', ['lane']),

  /**
   * **The ledger of email received at the support address** (B06, D431, D432): one row per email
   * routed to support (`inboundRoute`), written by the webhook's accept **before anything is
   * fetched** — what makes a retried webhook harmless (`emailId` is the idempotency key), what the
   * caps count, and the only trace of an email that was dropped. An email addressed anywhere else
   * writes no row.
   *
   * **No subject and no body, ever** — and no display name: the email's words live on the ticket or
   * message it became, or in the provider's own copy (30 days). What is here is metadata, and the
   * sender's address (PII), so rows are purged 30 days after `receivedAt` (through `by_received`),
   * go with their ticket when it is erased (through `by_ticket_received`), and go with the account
   * whose address sent them when it is deleted (through `by_from_received`, `eq` on the address).
   */
  supportInbound: defineTable({
    // The provider's id for the email (`email_id`): the idempotency key. Required.
    emailId: v.string(),
    // When the webhook arrived.
    receivedAt: v.number(),
    // The sender in `emailKeyOf` form, at most `MAX_EMAIL_ADDRESS_LENGTH`; absent when no single
    // plausible sender could be read (dropped `badSender`).
    fromEmail: v.optional(v.string()),
    // The email's own `Message-ID` (`storedMessageId`: at most `MAX_STORED_MESSAGE_ID_LENGTH`), for
    // matching an answer by its chain: the webhook's, else the fetched email's own, filled at filing.
    messageId: v.optional(v.string()),
    // A well-formed reply token a recipient address carried (`inboundRoute`), whether or not it
    // finds a ticket.
    token: v.optional(v.string()),
    // A recipient carried this deployment's token tag with no well-formed token in it (`inboundRoute`'s
    // `strayTag`): it is filed as a new ticket marked `strayToken`.
    strayTag: v.optional(v.literal(true)),
    outcome: literals(SUPPORT_INBOUND_OUTCOMES),
    // Why it was dropped, as a class; present exactly when `outcome` is `dropped`.
    dropWhy: v.optional(literals(SUPPORT_INBOUND_DROP_REASONS)),
    // The ticket it opened or joined.
    ticketId: v.optional(v.id('supportTickets')),
    // It was accepted for fetching (written `pending` by accept), whatever became of it after: what
    // accept's own bound on work counts (core's `INBOUND_ACCEPTED_PER_DAY`). Absent on a row set
    // aside at accept.
    accepted: v.optional(v.literal(true)),
    // The ticket it opened was opened by list mail: what core's `INBOUND_LIST_TICKETS_PER_DAY` counts.
    // Never indexed; read off the day's `ticket` rows.
    listMail: v.optional(v.literal(true)),
    // How many of its ordinary tries its body's fetch has spent (`INBOUND_FETCH_ATTEMPTS` at most): a
    // try the provider rate-limited is given back when it is put off (`lib/supportInbound.deferFetch`).
    attempts: v.number(),
    // How many times its fetch was put off for the provider's rate limit (core's
    // `INBOUND_RATE_LIMIT_RESCHEDULES` at most); absent is none.
    deferrals: v.optional(v.number()),
    // Its chain of fetches' generation: each put-off moves it on, so the jobs it replaced find
    // themselves stale (`lib/supportInbound`). Absent is `0`, the chain accept began.
    fetchGen: v.optional(v.number()),
    // How many times it was held behind older mail from its sender (`lib/supportInbound`), so only
    // the first hold is the short one (core's `holdWaitMs`); a rate-limit put-off never moves it.
    // Absent is none. Never indexed.
    holds: v.optional(v.number()),
  })
    // A retried webhook finds its row: `eq` on the provider's id.
    .index('by_email_id', ['emailId'])
    // Both optional, so not sparse: `eq` on a concrete id **and** a concrete sender, together, only
    // (`lib/supportLookups.inboundByMessageId`) — so other senders reusing an id can't crowd out the
    // row a chain match is after.
    .index('by_message_id', ['messageId', 'fromEmail'])
    // The 30-day purge: a `receivedAt` range, which every row has.
    .index('by_received', ['receivedAt'])
    // The day's global cap on emailed tickets: `eq` on an outcome (required) and a `receivedAt` range
    // (`lib/supportLookups.inboundWithOutcomeSince`), so a flood of dropped mail is never scanned.
    .index('by_outcome_received', ['outcome', 'receivedAt'])
    // Accept's bound on work: `eq` on `accepted: true` (optional, so not sparse: never a bare range)
    // and a `receivedAt` range (`lib/supportLookups.inboundAcceptedSince`).
    .index('by_accepted_received', ['accepted', 'receivedAt'])
    // Per-sender caps, a sender's mail filing in arrival order, and an account's erasure: `eq` on a
    // concrete address, plus a `receivedAt` range for the first two (`lib/supportLookups`'
    // `inboundFromSince`, `inboundFromBetween`, `inboundFromAddress`) — never a bare range over the
    // optional address.
    .index('by_from_received', ['fromEmail', 'receivedAt'])
    // Per-thread caps and a ticket's erasure: `eq` on a concrete ticket id
    // (`lib/supportLookups.inboundOfTicket`).
    .index('by_ticket_received', ['ticketId', 'receivedAt'])
    // Accept's per-token bound, pending rows included: `token` is optional, so not sparse — `eq` on
    // a well-formed token plus a `receivedAt` range only (`lib/supportLookups.inboundWithTokenSince`),
    // never a bare range, which would match every row with no token.
    .index('by_token_received', ['token', 'receivedAt']),

  bounties: defineTable({
    requesterId: v.id('profiles'),
    waterBodyId: v.id('waterBodies'),
    // Optionally narrowed to a named sub-area (A02 / D60). "Someone skate Malletts Bay" is a
    // materially different ask from "someone skate Champlain," and that difference is most of why
    // bounties on a giant are weak today: a report from the far end fulfilled them.
    //
    // **Id only, no denormalized name** — unlike `reports.subAreaName`. The denorm exists on reports
    // because the global feed would otherwise need a join per card on its hottest read; bounties are
    // read in sets of at most a couple hundred, so resolving the name costs one `get` and keeps a
    // rename from needing a third table in the re-stamp job.
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    windowHours: v.number(), // "skated in last 24/48h" (tunable)
    status: literals(BOUNTY_STATUSES),
    rewardPoints: v.number(), // cosmetic (D17)
    fulfillingReportIds: v.array(v.id('reports')),
    // When the requester's helpful thumb flipped this to `fulfilled` (Phase 07-2). Stamped so the
    // time-to-fulfillment histogram — the chart that says whether DEFAULT_BOUNTY_LIFETIME_MS is
    // anywhere near the real answer time — has an end point; `status` alone only says *that* it
    // happened. Optional ⇒ migration-free, and forward-only: bounties fulfilled before this shipped
    // carry no timestamp and are simply absent from the histogram rather than guessed at.
    fulfilledAt: v.optional(v.number()),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index('by_water_body_status', ['waterBodyId', 'status'])
    // Trailing-window outcome funnel for the analytics rollup (Phase 07-2).
    .index('by_created_at', ['createdAt'])
    // Global expiry sweep (`open → expired` past `expiresAt`, decision 12). The body-keyed index above
    // can't drive a global sweep without a full scan, so the cron reads `by_status_expires`.
    .index('by_status_expires', ['status', 'expiresAt'])
    // The requester's own bounties by status — the rolling daily-open cap counts their open ones
    // (decision 7) and `myBounties` lists them.
    .index('by_requester_status', ['requesterId', 'status']),

  // Polymorphic helpful/unhelpful thumb (D50 decision 4). The SAME one-vote-per-user thumbs UI + rule
  // apply to both reports and hazards, so the target is a `(targetType, targetId)` discriminator rather
  // than a hard `reportId`. Dev has zero rating rows, so this is a pure schema swap (no legacy backfill).
  reportRatings: defineTable({
    targetType: literals(RATING_TARGET_TYPES), // 'report' | 'hazard'
    targetId: v.string(), // a `reports` or `hazards` id (typed by `targetType`)
    raterId: v.id('profiles'), // any viewer (D50) — often, but not only, the bounty requester
    bountyId: v.optional(v.id('bounties')),
    verdict: literals(RATING_VERDICTS),
    /** The automatic flag this thumbs-down was counted on, so taking it back takes the count too (D665). */
    countedFlagId: v.optional(v.id('contentFlags')),
    /**
     * A thumbs-down given across a block (D730): its rater's own, and in no count of the thing or its
     * author's (`lib/reputation`'s `countThumbs`). Never on a helpful one, never changed by a block made or
     * lifted later, and never sent to a client.
     */
    uncounted: v.optional(v.literal(true)),
    createdAt: v.number(),
  })
    // Tally a target's thumbs (helpful/unhelpful counts, auto_low_quality routing).
    .index('by_target', ['targetType', 'targetId'])
    .index('by_rater', ['raterId'])
    // Enforce one rating per (rater, target) via a point lookup on this compound index (D50).
    .index('by_rater_target', ['raterId', 'targetType', 'targetId'])
    // ── B01 server reads: the Overview's Metrics ──
    // Kudos are positive reactions (the founder, 2026-11-13): the day rollup reads a day's ratings by
    // time and counts the helpful ones (`positive_reactions`). Backfillable — the rows are on disk.
    .index('by_created_at', ['createdAt']),

  /**
   * **Every stored photo file no photo row's slot names** (B01-5e, the stored-files invariants in
   * `lib/photoFiles`): a rotation's copy, recorded the moment it is stored and before it is swapped in
   * (`copy`); or a file owed a deletion that hasn't happened yet — a copy no longer wanted, an old
   * file the swap released, a delete that failed (`doomed`), retried by the attempts rule until it is
   * gone. A `copy` is reserved: no write accepts its id. Keyed by the storage id (one row a file).
   */
  photoFiles: defineTable({
    storageId: v.string(),
    state: literals(['copy', 'doomed'] as const),
    /** Whose file it is (the photo may be gone since). */
    photoId: v.id('photos'),
    /** The rotation attempt that stored it (a copy). */
    attemptId: v.optional(v.id('photoRotations')),
    createdAt: v.number(),
    /** When a doomed file's delete is next tried (a copy: when it was recorded). */
    nextTryAt: v.number(),
    attempts: v.optional(v.number()),
    errorClass: v.optional(v.string()),
    parkedAt: v.optional(v.number()),
  })
    .index('by_storage', ['storageId'])
    .index('by_state_next', ['state', 'nextTryAt'])
    .index('by_photo', ['photoId']),

  /**
   * **One rotation attempt of a photo's files** (B01-5e), written before the attempt stores anything:
   * when it began, the source files' sha256, and how far the reconcile has searched `_storage` for a
   * copy the attempt stored but never recorded (an action the runtime killed between `store` and its
   * record) — the attempt's own window, `startedAt` to its action's lifetime, paged to the end.
   * `running` while its action may be alive; `ended` once it returned or can't be alive; `reconciled`
   * once its window is searched and its copies are swapped in or owed a deletion.
   */
  photoRotations: defineTable({
    photoId: v.id('photos'),
    startedAt: v.number(),
    sha256: v.array(v.string()),
    scanFrom: v.number(),
    status: literals(['running', 'ended', 'reconciled'] as const),
  })
    .index('by_photo_status', ['photoId', 'status'])
    .index('by_status_started', ['status', 'startedAt']),

  photos: defineTable({
    storageId: v.string(), // Convex file storage ref (optimized full image, D31)
    thumbStorageId: v.string(), // ~400px thumbnail (D31)
    uploaderId: v.id('profiles'),
    caption: v.optional(v.string()),
    takenAt: v.optional(v.number()), // preserved from EXIF only if user opts in (D42)
    coord: v.optional(latLng), // preserved only if placeOnMap == true (D42)
    placeOnMap: v.boolean(), // opt-in: pin at coord vs. report-only (D42)
    /**
     * The author picked `coord` on the lake's map, so the photo keeps its spot near a hidden launch
     * (D746). Only ever `true`, and only beside a `coord`. **Absent: nobody picked it, or nobody can
     * say** (a row from before the field, or from a phone that hasn't updated), and both are treated
     * as placed by the app.
     */
    placedByHand: v.optional(v.boolean()),
    /**
     * It was near a place its report named while hiding where its author got on, and an edit has taken
     * that place off or changed it (`keepBackPhotos`, D762). While the report hides it, the photo goes
     * without its spot to everyone but its author and staff. Only ever `true`; it doesn't say near what.
     */
    keptBack: v.optional(v.boolean()),
    /**
     * The Report this photo documents (A10 / D186) — the back-link beside `posts.photoIds`, so a
     * body page shows its photos without loading the Post. Set by `posts.create` and kept by the
     * one photo writer (`lib/postSync.ts`). Absent on a hazard or access photo, and on
     * every pre-A10 report photo until the Post backfill stamps it.
     */
    reportId: v.optional(v.id('reports')),
    /**
     * `hazard`: made from uploads granted for a hazard's photos (B07-2), which count under their own
     * limit, so it goes only on a hazard (`assertOwnedPhotos`). Absent ⇒ an ordinary photo, made
     * from the person's own ordinary uploads (`photos.create` spends them), that goes anywhere.
     */
    purpose: v.optional(v.literal('hazard')),
    createdAt: v.number(),
    /**
     * When an erasure (D248) let go of this photo — nothing of its uploader's still uses it — but could
     * not delete it: a blob outlived the attempt (`erasure.settleStep`). The row
     * stays as the only pointer to its blobs, for the orphan sweep, and is no longer anything of its
     * uploader's: their export leaves it out. Absent ⇒ not erased.
     */
    erasedAt: v.optional(v.number()),
    /**
     * Scratch mark for `photoReconcile` — the determinate orphan check for an uploader too prolific
     * for the one-shot scan (`REFERENCE_SCAN_CAP`). Set on every candidate, cleared by anything that
     * references it, and whatever is still marked at the end is provably unreferenced.
     *
     * Transient by design: it is meaningful only between the phases of one reconcile run, and every
     * run sets it fresh. Absent ⇒ not currently under consideration, which is why it needs no
     * migration and no index — the sweep pages `by_uploader` and reads the flag in memory.
     */
    orphanCandidate: v.optional(v.boolean()),
    /**
     * The same scratch mark for `photoReconcile`'s **season-expiry** mode (D66/A05a) — a departed
     * skater's photos, where the question is "is this named by a *hazard*" rather than "is this named
     * by anything".
     *
     * Its own field rather than sharing `orphanCandidate`, because the two runs answer different
     * questions over the same rows and both crons fire daily: a shared flag would let the orphan
     * pass's `reports` phase clear a mark the season pass set, and a photo on a surviving report is
     * exactly the one the season rule expires. Interleaving would fail toward *keeping* rather than
     * deleting, which is the safe direction — but "safe by accident, in a delete path" is not a
     * property worth relying on when a second optional boolean removes the interleaving entirely.
     *
     * Transient in the same way: meaningful only between the phases of one run, absent otherwise, no
     * migration and no index.
     */
    seasonExpiryCandidate: v.optional(v.boolean()),
    /**
     * **The photo's moderation axis** (B01-5e, D222), required since the backfill stamped every row
     * (`photoRollout`). A photo that isn't visible is served to no skater-facing read; staff with
     * `content.read` still see it.
     */
    moderationStatus: literals(MODERATION_STATUSES),
    moderatedAt: v.optional(v.number()),
    /** A removed photo's bytes go 30 days on (D222): when the purge is due, and when it ran. */
    purgeAt: v.optional(v.number()),
    purgedAt: v.optional(v.number()),
    /**
     * When a rotation found one of the photo's blobs gone (B01-5e): it can't be restored with bytes that
     * don't exist, so the record reads it as erased (only a standing decision can come off it); the
     * rotation stops, shown once on Machinery. Absent ⇒ its bytes were there when last looked at.
     */
    bytesMissingAt: v.optional(v.number()),
    /**
     * Rows that held this photo's bytes when its rotation left a shared file to them (B01-5e: a row
     * written before files were one row's each may share one). The taken-down photo got its own copy;
     * the twins still show the same image, so the Inbox names them to staff. At most eight.
     */
    sameBytesAs: v.optional(v.array(v.id('photos'))),
    /** True when the rotation's read proved more twins than the eight kept (`sameBytesAs`). */
    sameBytesCut: v.optional(v.boolean()),
  })
    .index('by_uploader', ['uploaderId'])
    // A blob belongs to at most one photo row (B01-5e): `photos.create` refuses a storage id any row
    // already holds, and no delete takes a blob another row still names — point reads on each field
    // (both required, so no lower bound is needed).
    .index('by_storage', ['storageId'])
    .index('by_thumb_storage', ['thumbStorageId'])
    // The purge's due rows. `purgeAt` is optional and the index not sparse — `undefined` sorts first,
    // so a due range needs a lower bound (`gt('purgeAt', 0)`), never a bare `lte()`.
    .index('by_purge_at', ['purgeAt'])
    // A Report's photos through their back-link, so erasing the Report unlinks them a page at a time
    // (D248). `eq()` only: the field is optional and the index not sparse.
    .index('by_report', ['reportId'])
    // Day-sliced orphan sweep (Phase 07-2): a photo abandoned between upload and attach is invisible
    // today, and the number decides whether the deferred GC cron is worth building.
    .index('by_created_at', ['createdAt']),

  /**
   * A requested data export (D33/D62, A03) — one row per request, the bundle itself in file storage.
   *
   * A **table** rather than a fire-and-forget action because assembling the bundle is asynchronous and
   * fallible, and the user needs somewhere to look. It's also the only durable record that a bundle
   * exists at all, which is what lets the hygiene cron find and expire it: a stored blob with no row
   * pointing at it is precisely the orphan class this phase exists to stop creating.
   *
   * `expiresAt` is not a nicety. An export is the densest concentration of one person's data in the
   * system — every report, every track, every photo, in one downloadable file — so it is deliberately
   * short-lived rather than sitting in storage forever.
   */
  dataExports: defineTable({
    userId: v.id('profiles'),
    status: literals(DATA_EXPORT_STATUSES),
    storageId: v.optional(v.string()), // set once the bundle lands
    sizeBytes: v.optional(v.number()),
    photoCount: v.optional(v.number()), // photos whose bytes are embedded
    // Photos left out because the bundle hit its byte budget. Surfaced, never silent — the Phase 07
    // "no silent caps" rule applies hardest to a file someone will treat as their complete record.
    omittedPhotoCount: v.optional(v.number()),
    error: v.optional(v.string()),
    emailedAt: v.optional(v.number()), // absent ⇒ never sent (Resend unprovisioned, or it failed)
    /**
     * How many times reclaiming this bundle's blob has failed (PR #29 review).
     *
     * Exists because the row is the **only pointer** to a stored bundle: deleting it after a failed
     * `storage.delete` strands the single densest PII artifact in the system with nothing left to find
     * it by. So a failed reclaim keeps the row and counts, and crossing the threshold pages a human
     * with the `storageId` rather than quietly giving up. Absent ⇒ 0.
     */
    cleanupAttempts: v.optional(v.number()),
    /**
     * The bundle holds a track whose provider's tracks go with the account (D485, Garmin to start),
     * written when it lands. Such a bundle is reclaimed when the account's deletion is final, even
     * when it was emailed and is still inside its TTL, the carve-out every other bundle gets
     * (`accountDeletion.erasePrivate`). Absent ⇒ none, as for every bundle built before it existed.
     */
    holdsAccountBoundTracks: v.optional(v.literal(true)),
    requestedAt: v.number(),
    readyAt: v.optional(v.number()),
    expiresAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_expires_at', ['expiresAt']),

  /**
   * The inbox (A08 / D167). One row per delivered notification; **only the queue flush inserts here**
   * (D169), so a push or email transport has one place to hang off rather than six.
   *
   * `payload` stays `v.any()` deliberately. Its shape is typed at the boundary instead —
   * `lib/notificationQueue.ts` builds it and `lib/notificationResolve.ts` parses it, rendering
   * anything it doesn't recognize as a degraded row rather than failing the page. Rows written before
   * the payloads were typed carry older shapes, nobody has ever seen them (there was no reader), and
   * the season purge retires them; a validator here would have forced a migration for the privilege.
   *
   * Retention is the season boundary (A08 §1.5): `storageHygiene.purgeLastSeasonNotifications` deletes
   * rows created before the current season's start, read or not, daily off `by_created_at`. Rows
   * otherwise die only with the account (`accountDeletion.ts`). The inbox is not an archive.
   */
  notifications: defineTable({
    userId: v.id('profiles'), // recipient
    type: literals(NOTIFICATION_TYPES),
    payload: v.any(), // typed at the boundary — see the table note
    readAt: v.optional(v.number()),
    createdAt: v.number(),
    // Transport stamps (A08 PR 3): when a push / an email actually went out for this row. Written by
    // the delivery action after the send, read by it before — so a retried batch never sends twice.
    // Absent on rows that went nowhere (channel off, no token, type not email-eligible).
    pushedAt: v.optional(v.number()),
    emailedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    // The unread badge: `eq(userId).eq(readAt, undefined)`. An index on an optional field is not
    // sparse and `undefined` sorts first — but that trap bites **range** bounds (the A03 finalize
    // bug), and this is an **equality**, which is the shape that behaves.
    .index('by_user_read', ['userId', 'readAt'])
    // The season purge (A08 §1.5): `lt(createdAt, seasonStart)` across every user. `createdAt` is
    // required, so the range is honest.
    .index('by_created_at', ['createdAt']),

  pointEvents: defineTable({
    userId: v.id('profiles'),
    delta: v.number(),
    reason: literals(POINT_EVENT_REASONS),
    refId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    // Count a report's corroborators for the recommended feed (Phase 06 Step 5): `report_corroborated`
    // rows carry `refId = the corroborated report`, so a per-ref lookup tallies them without a scan.
    .index('by_ref', ['refId'])
    // Point-source composition over a trailing window (Phase 07-2) — the chart that says whether
    // POINT_WEIGHTS lets volume masquerade as trust.
    .index('by_created_at', ['createdAt']),

  // Place-based curation (Phase 04, decision #1) — the D13 stand-in for the removed people-follow
  // graph. A user favorites specific water bodies: those reports notify by default, boost + badge in
  // the feed, and highlight on the map. Indexed both directions — `by_user` for the viewer's set,
  // `by_water_body` for the notification fan-out ("who favorited this lake?").
  waterBodyFavorites: defineTable({
    userId: v.id('profiles'),
    waterBodyId: v.id('waterBodies'),
    /**
     * A favorite of one named bay rather than the whole lake (A09 / D175). A bay favorite still
     * carries the parent's `waterBodyId`, so the notification fan-out's one `by_water_body` scan
     * finds both audiences; it then keeps this row only for reports whose membership includes the
     * bay. Wanting to hear about Malletts Bay is a different statement from wanting all of
     * Champlain, and only the user can make it — which is why this is stored, not derived.
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_water_body', ['waterBodyId'])
    // Point lookup + uniqueness for `toggle`/`isFavorite` — one row per user × body × bay. The lake
    // row is the one with `subAreaId` undefined, looked up with `.eq('subAreaId', undefined)`: an
    // optional field's index is not sparse, `undefined` is a real key (the `bodyWeatherCells.by_body`
    // pattern), and it is exactly what makes the lake row and each bay row distinct entries.
    .index('by_user_water_body_sub_area', ['userId', 'waterBodyId', 'subAreaId']),

  // Routable put-in markers (Phase 04, decision #7). `derived` markers are materialized by clustering
  // visible report points (approximate — a report `point` can be mid-lake); `official` markers are
  // admin-set (accurate, priority styling), placed from the lake editor's Put-ins tool (A06f).
  // A moderator `hide` writes a `hidden` row at the coord so the suppression outlives
  // re-clustering (decision #7). Indexed by body for the per-lake marker list + directions target.
  putIns: defineTable({
    waterBodyId: v.id('waterBodies'),
    coord: latLng,
    source: literals(PUTIN_SOURCES),
    originReportId: v.optional(v.id('reports')), // the report a derived marker came from
    status: literals(PUTIN_STATUSES), // hidden = moderator-suppressed coord
    createdByUserId: v.optional(v.id('profiles')), // the admin/mod who set official / hid it
    createdAt: v.number(),

    // ── A06d (D72): the access layer ───────────────────────────────────────────────────────────────

    /**
     * OSM's own name for the feature — *"Lake Fairlee Boat Ramp"*, a state fishing access area, a town
     * beach. Absent for `derived` markers and for OSM features with no `name` tag, where the display
     * falls back to `resolvePutInName`'s deterministic *"North side launch"* rather than to a stored string.
     *
     * **Not stored for the fallback case, deliberately.** A derived label re-computes identically on
     * every import and costs nothing; storing it would create a second copy that drifts the first time
     * a body's outline changes.
     */
    name: v.optional(v.string()),

    /**
     * Idempotent re-import key for the OSM pass (`way/123`, `node/456`) — the same discipline
     * `waterBodies.by_external_id` uses. A re-run updates the row in place rather than duplicating it,
     * which is what lets the extract be re-processed without destroying curation.
     *
     * Absent for `derived` and operator-set markers, which have no upstream id.
     */
    externalId: v.optional(v.string()),

    /** Where the car goes for this launch, when we know of a lot that serves it. */
    parkingAreaId: v.optional(v.id('parkingAreas')),

    /**
     * The walk from `parkingAreaId` to here, in meters — **routed, not flown** (D87).
     *
     * A routed `foot-hiking` leg where ORS could find a path, straight-line where it could not. The
     * difference is disclosed rather than smoothed over, because straight-line **under-reports** and
     * the two deserve different words: *"about 900 m on foot"* against *"at least 900 m on foot"*.
     *
     * Computed once at ETL and cached here. **Never computed from a request path** — the quota is a
     * non-issue only because of when we call it.
     */
    approachMeters: v.optional(v.number()),

    /**
     * Meters of climb on that leg, one-way, parking → put-in (D87).
     *
     * The founder's half of the question, and the reason it is not a footnote: a kilometer with 120 m
     * of climb in skate boots carrying a chair is a different trip from a flat kilometer. The return
     * trip's climb is the descent and the skater can infer it.
     */
    approachAscentM: v.optional(v.number()),

    /**
     * `true` ⇒ `approachMeters` came from an ORS route; `false` ⇒ straight-line fallback.
     *
     * A separate boolean rather than a sentinel distance, because the fallback's number is *usable* —
     * it is just a floor rather than an estimate, and a caption has to be able to say so.
     */
    approachRouted: v.optional(v.boolean()),

    /**
     * Which link the walk was asked for (B01-6b, D313): minted by each console link that schedules a
     * fresh route, carried through it, and matched before the answer is stored — so an answer for an
     * earlier link to the same lot (linked, switched, undone back) never lands on the newer one.
     */
    approachLinkId: v.optional(v.string()),

    /**
     * The line the walk follows, parking → put-in, simplified to `APPROACH_PATH_TOLERANCE_M`
     * (A06e Workstream 0).
     *
     * **Only ever present on a routed hike-in leg**, and both halves of that are deliberate:
     *
     * - **Routed**, because a straight-line fallback's line does not exist. The distance can hedge
     *   itself — *"at least 900 m"* — but a line drawn on a map cannot, and a crow-flies segment
     *   through the woods would look exactly like the routed ones beside it.
     * - **Hike-in**, because below `SHORT_WALK_MAX_M` the path is a few meters between a car and a
     *   bank: invisible at the zoom the drawer uses, invisible inside A06e's mask buffer, and paid for
     *   on every read of the row.
     *
     * Two consumers, and the second is why this field exists at all: the clients draw it, and A06e's
     * reveal buffers it into the mask that clips the imagery to the lake **and the way in**. A06d had
     * ORS's GeoJSON response in hand and read only `distance` and `ascent` off it, so recovering
     * these cost a re-route of every hike-in leg against a 2,000/day quota — which is the note worth
     * leaving here: the geometry is free at request time and expensive at any other.
     */
    approachPath: v.optional(v.array(latLng)),

    /**
     * An operator's override of the derived `approachKind` (D144).
     *
     * **The kind itself is never stored.** It is a pure function of `approachMeters`
     * (`approachKindFor`), so persisting it would be a cached derivation that goes stale the moment a
     * re-route changes the distance — the A06a lesson about a second copy of a ladder, in miniature.
     * What *is* stored is a human disagreeing with the derivation, which no function can recompute.
     *
     * Also the field the D144 assertion gate writes: above `HIKE_IN_ASSERT_M` the UI requires the
     * author to set this explicitly rather than letting a mile-long approach be entered silently.
     */
    approachKindOverride: v.optional(literals(APPROACH_KINDS)),
    /**
     * What the sign at *this launch* says (A06e) — hours posted on the gate, not on the lake.
     *
     * Separate from the body's rule because they constrain different things and are never merged: a
     * reservoir open around the clock with one launch shut at dusk is not a reservoir shut at dusk.
     */
    postedAccess: v.optional(postedAccess),
    /**
     * The named bay this launch serves (A09 / D175), tagged at write and re-stamped by
     * `subAreas.restampParent`. **By distance, not containment**: put-ins are snapped *to the
     * shoreline*, so point-in-polygon is a coin flip at the edge — a launch within
     * `SUB_AREA_PUT_IN_TOLERANCE_M` of a bay's outline belongs to it, smallest bay winning (the
     * `nearestBodyForPoint` shape). Parking gets no stored tag: a lot belongs to a bay through the
     * put-in it serves, else by proximity, derived at read.
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  })
    .index('by_water_body', ['waterBodyId'])
    // A body's visible launches apart from its hidden coordinates — the saved-put-in rule's two
    // bounded reads (B01-3b, `savedPutInsOf`).
    .index('by_water_body_status', ['waterBodyId', 'status'])
    // Idempotent OSM upsert (A06d §2.3), mirroring `waterBodies.by_external_id`.
    .index('by_external_id', ['externalId'])
    // A bay's own launches (A09) — the drive-time coordinate and the bay view's access list. `eq()`
    // only; an optional-field index is not sparse.
    .index('by_sub_area', ['subAreaId'])
    // Every access point one uploader has attached a photo to — the third arm of the orphan-GC
    // reference scan (A03 / `lib/photoOrphans`). Without it the sweep would have to scan the whole
    // table to decide whether one person's photo is referenced, and the alternative it would fall
    // back to is deleting it.
    .index('by_created_by', ['createdByUserId'])
    // The put-ins a Report's point became (the pre-D62 purge's stored markers), so erasing the
    // Report clears the link (D248). `eq()` only: the field is optional and the index not sparse.
    .index('by_origin_report', ['originReportId'])
    // ── B01 server reads: what a contribution is (D253) ──
    // A put-in a person placed (`official`) is a contribution: one source's put-ins by time, so the
    // derived markers the clustering writes in bulk are never read for it.
    .index('by_source_created', ['source', 'createdAt'])
    // And one person's placed put-ins by time, for *first-time*: `by_created_by` also holds every
    // derived marker a moderator hid (the hide is attributed to them), which would crowd them out.
    .index('by_created_by_source_created', ['createdByUserId', 'source', 'createdAt'])
    // The launches one lot serves (B01-6b, D313): a lot placed by hand is removed by its undo only
    // while no put-in links to it. `eq()` only: the field is optional and the index not sparse.
    .index('by_parking_area', ['parkingAreaId']),

  /**
   * Where the car goes (A06d / D72) — modeled apart from `putIns`, and many-to-many with bodies.
   *
   * **Apart**, because `putIns` is load-bearing across drive-time bands, the notification fan-out, A03
   * deletion and the Phase 05 feed: generalizing it into an `accessPoints` table with a `kind`
   * discriminator is cleaner on paper and puts five other systems on a metadata phase's critical path.
   *
   * **Many-to-many**, because a trailhead lot serving three ponds is normal in the Northeast (D72
   * amendment). The bodies it serves live in `parkingAreaBodies` rather than in an array here — see
   * that table for why an array could not have worked.
   */
  parkingAreas: defineTable({
    coord: latLng, // where the car actually goes
    name: v.optional(v.string()), // OSM's, where it has one
    source: literals(PARKING_SOURCES), // `official` beats `osm`, same ladder as put-ins
    status: literals(PARKING_STATUSES), // hidden = moderator-suppressed
    amenities: v.array(literals(ACCESS_AMENITIES)),
    /** OSM `capacity` where tagged. Rare, and never inferred from the polygon's area. */
    capacity: v.optional(v.number()),
    /** OSM `fee` where tagged. Tri-state by omission: absent means nobody said, not "free". */
    fee: v.optional(v.boolean()),
    externalId: v.optional(v.string()), // `way/123` — idempotent re-import key
    /**
     * When a staffer last moved an imported lot (the lot card's *Move*). The catalog's walks start
     * from where it was, so an import leaves the walks from a moved lot alone.
     */
    movedAt: v.optional(v.number()),
    createdByUserId: v.optional(v.id('profiles')),
    createdAt: v.number(),
    /**
     * What the sign on *this lot* says (A06e) — and the case that forced rules onto three tables
     * rather than one: a lot shared with a business, barred during business hours, while the lake and
     * the other two lots serving it are unrestricted. Hanging that on the body would be a false claim
     * about both.
     */
    postedAccess: v.optional(postedAccess),
  })
    .index('by_external_id', ['externalId'])
    .index('by_created_by', ['createdByUserId'])
    // The lots a moderator took off the map: an import holds back a new lot at one's spot, whatever
    // id the catalog gives it now (B01, *Remove a lot*). `status` is required, so the range is exact.
    .index('by_status', ['status']),

  /**
   * Which bodies a parking area serves (A06d / D72 amendment) — a join table, and it has to be one.
   *
   * The plan's field sketch put a plural `waterBodyIds` array on `parkingAreas`. That stores the fact
   * but cannot answer the question every read actually asks: **"what parking serves this lake?"**
   * Convex has no array-contains index, so a body-side lookup against an array is a full table scan —
   * the `listInViewport` failure, on a table that will grow with the corpus.
   *
   * So the association is rows, indexed both directions, and the array is **not** kept alongside them:
   * two copies of one fact is what A07a spent a phase undoing.
   *
   * `inferred` records how the association was made, and it is the D72 amendment written into the
   * data. An OSM-inferred link is bounded by `PARKING_INFER_RADIUS_M` and may be re-derived away by
   * the next run; a human's assertion has no distance limit and must survive it.
   */
  parkingAreaBodies: defineTable({
    parkingAreaId: v.id('parkingAreas'),
    waterBodyId: v.id('waterBodies'),
    /** `true` ⇒ the OSM pass guessed this within the radius; `false` ⇒ a person asserted it. */
    inferred: v.boolean(),
    createdByUserId: v.optional(v.id('profiles')),
    createdAt: v.number(),
  })
    .index('by_water_body', ['waterBodyId'])
    .index('by_parking_area', ['parkingAreaId'])
    /**
     * The per-lake read, **asserted associations first** (PR #43 review, round 2).
     *
     * Same shape as the alert cap, one table over: `loadParkingForBody` capped the links and *then*
     * sorted operator-set lots to the front, so on the four bodies that exceed the cap — Champlain
     * carries 160 lots, Winnipesaukee 97 — a moderator's own lot could be truncated away before the
     * sort ever saw it. Sorting after truncating ranks nothing.
     *
     * `inferred` is the right discriminator and needs no new column: only `setOfficialParking` writes
     * `false`, and an inference may be promoted to an assertion but never the reverse. So it already
     * means "a human said so", which is exactly the set that must not be cropped out.
     */
    .index('by_water_body_inferred', ['waterBodyId', 'inferred'])
    // Point lookup + uniqueness for the upsert (one row per lot×body), the `waterBodyFavorites`
    // shape: a re-import must update the association rather than stack a second copy of it.
    .index('by_parking_area_water_body', ['parkingAreaId', 'waterBodyId']),

  /**
   * **A lot's link a staffer took off, which the import leaves off** (B01, the founder 2026-12-16,
   * D457). One row per lot and body, or lot and put-in: written when a staffer removes the link (the
   * lot card's *Serves*, a put-in unlinked or moved to another lot), deleted when a staffer links them
   * again — the removal's undo included. The parking and put-in imports ask it before they re-create
   * a guessed link (`accessPoints.ts`, `linkParkingToBody` and `matchAndImportPutIns`), one indexed
   * point read per link they would make. Exactly one of `waterBodyId` and `putInId` is set; no person
   * is stored (the removal's audit row says who).
   */
  lotLinkHolds: defineTable({
    parkingAreaId: v.id('parkingAreas'),
    waterBodyId: v.optional(v.id('waterBodies')),
    putInId: v.optional(v.id('putIns')),
    createdAt: v.number(),
  })
    // Point lookups, each `eq` on both fields: a lot's hold on one body, or on one put-in.
    .index('by_lot_body', ['parkingAreaId', 'waterBodyId'])
    .index('by_lot_put_in', ['parkingAreaId', 'putInId'])
    // Has a staffer taken any lot off this launch: asked before an import removes it (D509). `eq()`
    // only: the field is optional and the index not sparse.
    .index('by_put_in', ['putInId']),

  /**
   * "Temporarily inaccessible" as a decaying community claim (A06d / D73).
   *
   * A free-text seasonal note is correct the day it is written and wrong by spring, and nothing in the
   * system knows the difference — because nothing is ever asked. So a blocker is modeled like a
   * hazard: somebody asserts it, others confirm or deny, and absent either it expires on its own.
   *
   * **The decay is a plain TTL and must never become D56's.** A locked gate does not thaw; applying the
   * weather multiplier would let a warm week silently expire every road closure in the corpus, and the
   * failure would be invisible because expiring is what an alert is *supposed* to do. The math lives in
   * `@skating/core/accessAlert.ts`, which imports nothing from the hazard decay model.
   *
   * **It annotates; it never suppresses** (open question 3). A blocked launch on a lake with three
   * others must not silence the lake in drive-time notifications, for the same reason hazards never
   * hide a body: a lake with one locked gate is still a lake worth telling someone about.
   */
  accessAlerts: defineTable({
    targetType: literals(ACCESS_ALERT_TARGETS),
    putInId: v.optional(v.id('putIns')),
    parkingAreaId: v.optional(v.id('parkingAreas')),
    /**
     * Denormalized from the target so the per-lake read is one index range rather than a fan-out over
     * every access point on the body. A parking area serving three ponds yields one alert row per
     * *target*, not per body — the alert is about the lot, and the lot is what is blocked.
     */
    waterBodyId: v.id('waterBodies'),
    reason: literals(ACCESS_REASONS),
    /**
     * `accessAlertKindOf(reason)`, stored (A10-3, PR #75 review) so the live reads cap blockers and
     * conditions in the index range itself — filtering one shared range by reason set made a lake of
     * live planks a scan to find its locked gate. Written at `create`; the reason never changes.
     * Required, because a row without it would sit outside every `eq('kind', …)` range — invisible
     * to the reads. (Added required: dev held no alert rows and prod is uninitialized.)
     */
    kind: literals(ACCESS_ALERT_KINDS),
    /** Free text, and the one place in this phase it is allowed — bounded by the row's own expiry. */
    note: v.optional(v.string()),
    /**
     * Its `note` is the report's line about a spot its author placed by hand, filed with what they found at a lot or
     * launch (D746). Set as it's filed. Absent, it's about the launch or lot, or came with no note.
     */
    noteOfSpot: v.optional(v.literal(true)),
    /**
     * That line went back to its report when the launch was hidden (D746), so nobody is served it here again. The
     * words stay on the row for staff, with any pin, vote or flag it has.
     */
    lineTakenBack: v.optional(v.literal(true)),
    createdByUserId: v.id('profiles'),
    /**
     * The Report this alert was filed from (A10 / D197) — a condition chip on the sheet lands here
     * with the Report as provenance, so the reader can see *whose skate* said "plank needed".
     * Absent on an alert filed from the access layer directly.
     */
    reportId: v.optional(v.id('reports')),
    /**
     * The report it was filed from keeps its put-in to itself, so a reader is told the day this was
     * seen and the part of it, and never the hour: with the hour, the launch it's under is the report's put-in to anyone who
     * looks at both. Kept here so it outlives the report. Absent, with a `reportId`, is one filed before
     * this was kept, and the report itself is asked.
     */
    dayOnly: v.optional(v.boolean()),
    /**
     * Client dedup key for the offline queue (A10 §9.1). Today `create` has no idempotency, so a
     * replayed flush would file a corroborable claim twice — and a claim that corroborates itself
     * is exactly the shape the A06d vote counts exist to prevent. Omitted by online callers.
     */
    idempotencyKey: v.optional(v.string()),
    createdAt: v.number(),
    /** The A05a season this belongs to, from `createdAt`. What the hard-expire is measured against. */
    season: v.number(),
    /**
     * When this lapses — `min(TTL, season end)`, reset by each confirmation.
     *
     * ⚠ **Absent for `official` pins only** (founder call, 2026-08-10), which never expire. Convex
     * indexes on optional fields are **not sparse**: an absent value sorts *first*, so a bare
     * `lte('expiresAt', now)` range would match every pinned row rather than skipping it. That is why
     * the sweep's index leads with `status` — see `by_status_expires_at`.
     */
    expiresAt: v.optional(v.number()),
    status: literals(ACCESS_ALERT_STATUSES),
    /** Newest "still blocked" observation. Drives the clock and the *"confirmed 3 days ago"* line. */
    lastConfirmedAt: v.optional(v.number()),
    /** Derived from distinct users' latest votes, never incremented — stored for the read path. */
    confirmCount: v.number(),
    denyCount: v.number(),
    /** The moderator who pinned it `official`, and the one who retracted it. */
    pinnedByUserId: v.optional(v.id('profiles')),
    retractedByUserId: v.optional(v.id('profiles')),
    /** When it was retracted, by its author or a moderator (`retractedByUserId` says which). */
    retractedAt: v.optional(v.number()),
    /**
     * When an alert its author retracted is due for erasure — 30 days on, unless an open flag or a
     * moderator's standing verdict holds it (D248, `erasure.ts`). Set and cleared like the content
     * tables' clock. Absent ⇒ not due.
     */
    eraseAt: v.optional(v.number()),
    /**
     * Erasure attempts that failed in a row (D248), the last one's error class (never its message),
     * and when the item was parked after three — or last tried, once parked (`lib/attempts`). Any
     * progress clears them. A parked item is off the clock and out of the sweep's range, so one item
     * that always fails never holds up the rest; the daily retry tries it again, a few a day, least
     * recently tried first, and `erasure.retryParked` releases it at once.
     */
    eraseAttempts: v.optional(v.number()),
    eraseErrorClass: v.optional(v.string()),
    eraseParkedAt: v.optional(v.number()),
    /** When the daily retry of parked erasures last tried it, if it has. */
    eraseRetriedAt: v.optional(v.number()),
  })
    /**
     * The two per-lake reads, and the status prefix is the point (PR #43 review). `kind` sits between
     * status and the clock (A10-3) so each kind is capped in its own range — see `kind` above.
     *
     * An alert row is never deleted by settling — expiring flips a status, and only an author's own
     * retraction is erased (D248) — so a lake accumulates them across
     * seasons for ever. These replaced bare `by_water_body` / `by_parking_area` indexes, over which a
     * capped read took the *oldest* rows and only then filtered for liveness: after two winters that
     * is a page of expired rows and a locked gate nobody is told about. The bug was that the cap got
     * spent before the filter ran.
     *
     * Leading with `status` means the range only ever contains rows that could still be live, so the
     * cap bounds the answer rather than the history. `active` and `official` are read separately —
     * they are the only two live statuses, and a pin must not be crowded out by a busy season.
     *
     * The unqualified variants are **gone rather than kept alongside**: nothing read them once these
     * existed, and an index nobody reads is write amplification on every alert and a trap for the next
     * person, who will reach for the shorter name and reintroduce the bug.
     *
     * ⚠ **`expiresAt` is the third key, and it took three passes to get right.** The read bounds it
     * with `gt(now)`, so the range holds only rows that are *provably still live* and the cap cannot
     * be spent on rows about to be discarded. Two earlier shapes both failed, and both failures are
     * worth keeping because they look correct:
     *
     * - **Status alone is not enough.** Expiry is a status flip performed by a cron every six hours
     *   in pages of 200, so a row whose `expiresAt` passed an hour ago is still `active` and still in
     *   the range. A capful of those, filtered for liveness only *afterwards*, returns nothing.
     * - **`createdAt` as the sort key is not enough either.** The row an unswept backlog displaces is
     *   the worst one to lose: an alert kept current by confirmations has an **old** `createdAt` and a
     *   **future** expiry, so it sorts last while being the only live warning on the lake.
     *
     * Ordering by `expiresAt` fixes both and subsumes the recency the read actually wants, because
     * expiry is derived from `max(createdAt, lastConfirmedAt)`: a backdated observation gets an
     * earlier expiry and sorts down, and a confirmation moves a row up. That is *better* than ranking
     * by `createdAt`, which cannot see a confirmation at all.
     *
     * Safe as a range bound: an `active` row always carries a numeric expiry — `create` sets one and
     * `deriveAccessAlertLifecycle` always recomputes one — so nothing live hides in the `undefined`
     * bucket that optional-field indexes sort first. Pinned rows, which *do* have no expiry, are read
     * by their own status and never touch this bound.
     */
    // Is any alert about this launch, whichever lake it was filed on: asked before an import removes
    // the launch (D509). `eq()` only: the field is optional and the index not sparse.
    .index('by_put_in', ['putInId'])
    .index('by_water_body_status_kind_expires_at', ['waterBodyId', 'status', 'kind', 'expiresAt'])
    .index('by_parking_area_status_kind_expires_at', [
      'parkingAreaId',
      'status',
      'kind',
      'expiresAt',
    ])
    /**
     * The expiry sweep, and the shape is the whole reason `official` is a status.
     *
     * Leading with `status` means the sweep runs `eq('status', 'active').lte('expiresAt', now)`, so a
     * pinned row is in a different equality prefix and the range cannot reach it **at all**. The
     * correctness does not depend on anybody remembering that optional-field indexes aren't sparse; it
     * depends on a prefix that excludes the exempt rows by construction.
     */
    .index('by_status_expires_at', ['status', 'expiresAt'])
    // A departing user's alerts (A03/D62), and the author-side half of the orphan-photo scan.
    .index('by_author', ['createdByUserId'])
    // One person's *live* alerts (`myAlertIdsForBody`, D248), shaped as the per-lake reads are and for
    // their reasons: rows are never deleted, so a cap over `by_author` bounds their history and a pin
    // filed seasons ago falls out behind the settled rows filed since; and status alone still holds
    // lapsed rows the sweep has not reached, so `active` is read `gt('expiresAt', now)`.
    .index('by_author_status_expires_at', ['createdByUserId', 'status', 'expiresAt'])
    // What a person retracted themselves, newest first (the record sheet's Deleted list, B01-4d):
    // `eq(author).eq('retractedByUserId', author).gt('retractedAt', 0)` — their own retractions only, in
    // the order they made them. A retraction from before `retractedAt` existed joins once the clocks
    // backfill stamps it (the reads say `pending` until then).
    .index('by_author_retracted', ['createdByUserId', 'retractedByUserId', 'retractedAt'])
    // Offline-flush dedup (A10 §9.1) — `eq()` only, the optional-index rule.
    .index('by_idempotency_key', ['idempotencyKey'])
    // The erasure clock (D248): a `gt(0).lte(now)` range holds only due work.
    .index('by_erase_at', ['eraseAt'])
    // Parked erasures (D248), read with a lower bound: the field is optional.
    .index('by_erase_parked', ['eraseParkedAt'])
    // The alerts a Report filed: those still standing for its page and its edit, by status (D538), and
    // all of them for its erasure, which clears their link (D248). Always an `eq()` on the report.
    .index('by_report', ['reportId', 'status'])
    // ── B01 server reads: what a contribution is (D253) ──
    // An alert is a contribution (unless retracted): the day and season reads range it by time.
    .index('by_created_at', ['createdAt'])
    // And one person's alerts by time, for *first-time*: `by_author` orders by creation, and
    // `createdAt` is when the alert was observed, which an offline flush can backdate.
    .index('by_author_created', ['createdByUserId', 'createdAt']),

  /**
   * Photos of an access point (A06d Workstream 4 / D88) — *"is this the right dirt road"*.
   *
   * ## Why this is a join table and not a `photoIds` array on the access point
   *
   * The plan says attach photos to the access point, and the obvious shape is an array on `putIns`
   * exactly like the one on `reports` and `hazards`. That shape would have been **silently deleted by
   * a cron thirty days later**, and the reason is worth stating because it is not obvious.
   *
   * `lib/photoOrphans.referencedPhotoIds` decides whether a photo is referenced — and therefore whether
   * it may be destroyed — by scanning **the uploader's own reports and hazards**. That is not an
   * implementation shortcut; it is the function's soundness argument, and it holds because
   * `assertOwnedPhotos` means a report may only carry photos its own author uploaded. So "scan by
   * author" and "find every referencing row" are the same query.
   *
   * **Access points break that identity.** A put-in is created by the *ETL* — `createdByUserId` is
   * absent on every OSM row — while the photo is uploaded by a passing skater. Scanning that skater's
   * own access points would find nothing, so their photo would look abandoned and be swept.
   *
   * A join row carrying `uploaderId` restores the property rather than patching around it: the scan
   * stays by author, stays bounded by one person's contribution count, and stays sound. It also gives
   * the per-point cap and the moderation surface somewhere to live.
   *
   * ## The lifecycle carve-out
   *
   * Report and hazard photos purge at season end (D66) because they document **conditions**, which
   * expire. This documents **infrastructure**, which does not — a parking lot looks the same next
   * November. So these are exempt from the seasonal purge while staying inside A03 deletion under the
   * D62 second amendment's redact-don't-erase rule: a departing skater's photo of a gravel pull-off is
   * reassigned to anonymous, not destroyed. Erasing it would degrade the map for everyone else to no
   * privacy benefit, and there is no personal information in a photograph of a pull-off.
   */
  accessPhotos: defineTable({
    targetType: literals(ACCESS_ALERT_TARGETS), // the same two things an alert can hang off
    putInId: v.optional(v.id('putIns')),
    parkingAreaId: v.optional(v.id('parkingAreas')),
    photoId: v.id('photos'),
    /** **The load-bearing column.** See the note above: this is what keeps the orphan scan sound. */
    uploaderId: v.id('profiles'),
    createdAt: v.number(),
  })
    // The orphan-GC and account-deletion reference scan (A03). Without it a photo attached here is
    // invisible to the only query that decides whether it may be deleted.
    .index('by_uploader', ['uploaderId'])
    .index('by_put_in', ['putInId'])
    .index('by_parking_area', ['parkingAreaId'])
    // Detaching by photo, and the uniqueness check behind the per-point cap.
    .index('by_photo', ['photoId']),

  /**
   * One skater's latest word on one access alert (A06d / D73).
   *
   * **One row per user per alert** is the invariant that makes confirmation idempotent: a queued
   * confirmation replayed on flush updates the same row and re-derives the same counts, so a lost ack
   * can never double-count toward resolution. The same reasoning as `hazardConfirmations`, and the
   * counts on the alert row are derived from this table rather than incremented on it.
   */
  accessAlertVotes: defineTable({
    accessAlertId: v.id('accessAlerts'),
    userId: v.id('profiles'),
    verdict: literals(ACCESS_ALERT_VERDICTS),
    /** When they stood there — passed in, so an offline flush hours later still stamps the moment. */
    observedAt: v.number(),
    createdAt: v.number(),
  })
    .index('by_alert', ['accessAlertId'])
    // Point lookup + uniqueness for the upsert (one vote per user×alert).
    .index('by_alert_user', ['accessAlertId', 'userId'])
    // A departing user's votes (A03/D62).
    .index('by_user', ['userId']),

  // Outbound-notification coalescing queue (Phase 04, decision #4). `reports.create` enqueues one row
  // per candidate recipient×bucket; a row coalesces per `(user, body, kind)` (bumping `count` +
  // `latestReportId` instead of stacking). The `flushNotificationQueue` cron drains rows whose
  // `flushAfter` has passed — the 8pm-ET digest is just a `flushAfter` set to the next 8pm; favorites/
  // great use a short debounce. `coalesceKey` seeds the eventual APNs collapse-id / Android tag.
  //
  // **A08 / D169 widened this into the only path into `notifications`.** The actor-triggered types
  // (thumbs, corroborations, comments, hazard lifecycle, flag verdicts, bounties) used to insert
  // directly; now they enqueue with a short settle window and a `trigger` the flush re-reads, so a
  // retracted thumb or a deleted comment never becomes a notification about something that isn't
  // there. `waterBodyId` / `latestReportId` are the report-audience buckets' fields and are absent on
  // actor rows; `trigger` is the reverse.
  notificationQueue: defineTable({
    userId: v.id('profiles'),
    waterBodyId: v.optional(v.id('waterBodies')),
    kind: literals(NOTIFICATION_QUEUE_KINDS),
    type: literals(NOTIFICATION_TYPES), // the `notifications.type` this flushes to
    coalesceKey: v.string(), // `${userId}:${target}:${kind}` — collapse-id / tag seed
    latestReportId: v.optional(v.id('reports')),
    /**
     * When the report `latestReportId` names was created — the report's own time (D258), never when
     * it was enqueued: a fan-out page for an older report can land after a newer one's. "Which report
     * is newest" is decided by this, never by `createdAt`: a row joined by later events keeps its
     * creation time but its report moves on — and a join moves it only forward. Absent on a row
     * written before D258, which falls back to `createdAt`.
     */
    latestAt: v.optional(v.number()),
    /**
     * The reports a `favorite`, `great`, `thin` or `accident` row counts, the newest `REPORT_NOTICE_IDS` at most
     * (D502): the flush reads them back, so whether the ice was thin is decided by what they say when
     * the notice goes, not when it was queued. Absent on a digest's row (its email reads the reports
     * themselves) and on one written before this.
     */
    reportIds: v.optional(v.array(v.id('reports'))),
    /**
     * A digest row's reports with the thin-ice warning (D502), newest first, `MARK_REPORT_IDS` at most, for
     * the mark on its lake: several, so correcting one upward leaves the mark the others still earn.
     */
    thinReportIds: v.optional(v.array(v.id('reports'))),
    /** A digest row's reports of an accident (D503), kept the same way, for the mark on its lake. */
    accidentReportIds: v.optional(v.array(v.id('reports'))),
    count: v.number(), // how many events coalesced into this pending notification
    flushAfter: v.number(), // earliest delivery time (next 8pm for digest; debounce/settle otherwise)
    createdAt: v.number(),
    trigger: v.optional(notificationTrigger), // what to re-read at flush (actor kinds only)
    /**
     * The flush's attempt state (D258, `lib/attempts`): failed deliveries in a row, the last
     * failure's class (never its message), when it was parked (or last tried by the retry), when the
     * retry last tried it (all absent on a healthy row) — and `firstDueAt`, the row's due clock, set
     * once when the row is written and never moved: the freshness rule reads it (D258).
     */
    attempts: v.optional(v.number()),
    lastErrorClass: v.optional(v.string()),
    parkedAt: v.optional(v.number()),
    retriedAt: v.optional(v.number()),
    firstDueAt: v.optional(v.number()),
  })
    .index('by_flush', ['flushAfter'])
    // The flush's due range with parked rows left out (D258): `eq(parkedAt, undefined)` then the
    // time; the parked range is `gt(parkedAt, 0)` — the field is optional and the index not sparse.
    .index('by_parked_flush', ['parkedAt', 'flushAfter'])
    .index('by_coalesce', ['coalesceKey'])
    // Where a new event coalesces (D258): the key's row that is not parked. A parked row keeps only
    // what it already held — a new event never lands in it, where nothing would deliver it.
    .index('by_coalesce_parked', ['coalesceKey', 'parkedAt'])
    // Deletion erases a departing user's pending pushes (D62). Without this the finalize job would
    // have to scan the whole queue to find one person's rows — and it would still be wrong to leave
    // them, since flushing a queued digest to a tombstone is a notification nobody can read.
    .index('by_user', ['userId']),

  /**
   * Expo push tokens — one row per (person, device) that has granted notification permission and
   * registered (A08 PR 3). The token is the address; `disabledAt` is set when Expo reports
   * `DeviceNotRegistered` (the app was uninstalled, or the token rotated) so a dead address stops
   * costing a send. A person can hold several: a phone and a tablet each register their own. Rows
   * die with the account.
   */
  pushTokens: defineTable({
    userId: v.id('profiles'),
    token: v.string(), // `ExponentPushToken[…]`
    platform: literals(['ios', 'android']),
    deviceName: v.optional(v.string()),
    createdAt: v.number(),
    lastSeenAt: v.number(), // refreshed on every app open that re-registers
    disabledAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_token', ['token']),

  // ───────────────────────────────────────────────────────────────────────────
  // Analytics (Phase 07-2 / D37). Two tables, shaped to keep every chart's read cost independent of
  // the corpus — the `listInViewport` lesson (PRs #10/#11) applied before it can bite: charts read
  // pre-aggregated rows, never the live corpus. See `@skating/core` `metrics.ts` for the vocabulary.
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * One row per **bounty-create attempt**, appended by the create gate (Phase 07-2, forward-only).
   *
   * The rejections are the point. `bounties.create` decides whether a lake already has fresh eyes by
   * comparing each recent report's age against a window that stretches with the author's trust and
   * the report's thumbs — and there is no way to know whether that window is set right without seeing
   * the attempts it blocked. So the gate records its verdict *and its inputs*: the (age, window) pair
   * is one dot on the scatter the roadmap asks for (dots above the line = blocked), and
   * `weatherReopened` is the numerator of the weather-reopen rate that says whether
   * BOUNTY_REOPEN_FREEZING/THAW_DEGREE_HOURS ever fire at all.
   *
   * `requesterId` is retained deliberately (founder call, 2026-07-24): a cap-hit *rate* tunes the cap,
   * but only attribution answers whether a handful of requesters account for all of it — the
   * empirical case for or against the deferred per-user `activeBountyPostLimit` lever (D57). It's
   * operator-only data of the same sensitivity as `moderationActions`, and the daily cron prunes rows
   * past the retention window so it can't accumulate a permanent behavioral record.
   */
  bountyGateEvents: defineTable({
    waterBodyId: v.id('waterBodies'),
    requesterId: v.id('profiles'),
    decision: literals(BOUNTY_GATE_DECISIONS),
    /** The report the verdict turned on — the blocker when suppressed, the closest call when allowed. */
    decidingReportId: v.optional(v.id('reports')),
    /** Age in hours of `decidingReportId` at the attempt — the scatter's x. Absent ⇒ no recent report. */
    reportAgeH: v.optional(v.number()),
    /** The freshness window actually applied to it, after trust/thumbs weighting — the scatter's y. */
    appliedWindowH: v.optional(v.number()),
    netThumbs: v.optional(v.number()),
    trustClass: v.optional(v.string()), // the deciding report author's class; absent ⇒ no class
    /** Did the weather pass clear a report that would otherwise have suppressed this attempt (D56)? */
    weatherReopened: v.boolean(),
    /**
     * The open-bounty cap actually applied to this attempt (A02). Recorded so 07-2's cap-hit-rate chart
     * can't confuse "the global cap is too tight" with "this one user is restricted" — without it, a
     * handful of restricted users would read as evidence to loosen the cap for everyone. Absent on
     * rows written before the per-user limit existed.
     */
    appliedLimit: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_created_at', ['createdAt']) // the charts' bounded window read + the retention prune
    .index('by_water_body', ['waterBodyId'])
    // A person's asks over the window still kept — the People page's bounty season line (B01).
    .index('by_requester_created', ['requesterId', 'createdAt']),

  /**
   * Per-user rate-limit bookkeeping for the client analytics signal (Phase 07-2). `recordClientSignal`
   * is the one metric a browser reports directly (the future-skate rejection the server never sees),
   * so — like `supportTickets` — it needs a per-submitter window cap to keep one caller from inflating
   * an advisory chart. One row per accepted bump; the daily prune drops rows past the window, so this
   * never accumulates. Deliberately NOT a metric input itself — it only gates the bump.
   */
  clientSignalEvents: defineTable({
    userId: v.id('profiles'),
    signal: v.string(),
    createdAt: v.number(),
  })
    .index('by_user_created', ['userId', 'createdAt']) // the per-user window rate-limit lookup
    .index('by_created_at', ['createdAt']), // the daily retention prune

  /**
   * **One row per person per UTC day they opened the app signed in** (B01, founder call 2026-11-10).
   * Written by `profiles.syncFromClerk`, the call both clients make on every open once the person
   * has a profile, and again when an app left open returns to the foreground on a new UTC day — the
   * first open of the day inserts, every later one finds the row and writes
   * nothing (`lib/signInDays.ts`). `pushTokens.lastSeenAt` keeps only the latest open, so without
   * this nothing can say how many people came on a given day, or who came back.
   *
   * Read later by the console's Metrics tab (B01 §5.1, board 1.4): *Signed in* this week, *on two
   * days or more* of the last seven, and *Signed in* per day through the season. It is a behavioral
   * record, so it carries the profile id and the day and nothing else, and account deletion erases
   * it (D33). Forward-only by nature: an open leaves no other trace to rebuild it from.
   *
   * **Kept for the current season and one past season** (the founder, 2026-11-13; D254): enough for
   * this season's figures and a past season chosen on the Overview, and no longer a record of a
   * person kept forever. `analyticsRollup.pruneSignInDays` erases every day before the previous
   * season's 1 July, daily; the rollups' own `signed_in` day counts outlive the rows.
   */
  signInDays: defineTable({
    userId: v.id('profiles'),
    day: v.string(), // the UTC `YYYY-MM-DD` of `metricDay`, the key every metric day uses
    firstAt: v.number(), // the day's first open, epoch ms
  })
    .index('by_user_day', ['userId', 'day']) // the once-a-day guard, and account erasure
    .index('by_day', ['day']), // the Metrics reads: a day, or a range of days

  /**
   * One capped text written, as a length (the founder's ruling, 2026-11-14) — **counts only, never the
   * text, nor who wrote it or on what**. Written by `lib/textLengths.ts` at each write that sets a
   * report's notes, a photo's caption or a flag's note; folded into the day's `text_lengths` snapshot by
   * the day rollup, and pruned once a week old. An insert per write, so a burst of writes on a busy day
   * never contends on a shared counter row.
   */
  textLengthEvents: defineTable({
    day: v.string(), // the UTC `YYYY-MM-DD` of `metricDay`
    kind: literals(TEXT_LENGTH_KINDS),
    length: v.number(),
    band: literals(LENGTH_BANDS), // against `cap`, the cap in force at the write
    cap: v.number(),
  }).index('by_day_kind', ['day', 'kind']), // the fold reads a day's kind; the prune, days before

  /**
   * The pre-aggregated numbers every chart reads — one row per `(metric, date)` (UTC day).
   *
   * Two writers, never mixed on one metric (see `metrics.ts`): **counters** are bumped at the event
   * site, because the event leaves no trace to sweep for later (a weather-explained contradiction is
   * a `continue`); **rollups** are computed once a day by the cron, because the source rows are still
   * there and can be re-derived. `scalar` / `buckets` / `meta` are the three payload shapes, chosen by
   * the metric's spec, so the chart layer renders from the shape rather than special-casing each key.
   */
  metricSnapshots: defineTable({
    metric: v.string(), // a `MetricKey` from @skating/core — validated on write, not in the schema
    date: v.string(), // 'YYYY-MM-DD' UTC; lexicographic order == chronological, so a range is an index range
    scalar: v.optional(v.number()),
    buckets: v.optional(v.array(v.number())),
    meta: v.optional(v.any()), // small labeled record: a funnel, a composition, a per-type table
    updatedAt: v.number(),
  })
    // Point lookup for the upsert + the per-metric date-range read every chart makes.
    .index('by_metric_date', ['metric', 'date']),

  /**
   * **One link of one metrics rollup, as it ran** (B01-8h-1, A2 (a), D399): the rollup's
   * tick (*roll up operator metrics*) starts its links — each a transaction of its own (core's
   * `ROLLUP_LINK_KINDS`, split by scan so each stays under half a transaction at its caps, D405:
   * nine for each of yesterday and today, seven for right now, the season walk, the Cost Ledger's
   * months, the R2 read) — and each, as it ends, writes one row here and adds its counts and one line to the
   * tick's run (`cronRuns.addToTickRun`, `exact` on the run's start). The Rollup board's table of
   * the last run's transactions reads these; *What we track* reads the newest run's to say which
   * metric was written from a scan that stopped short, or whose link failed.
   *
   * Counts and kinds only: the metrics it wrote, its capped scans, how many hit their cap, its
   * fullest scan by kind (core's `ROLLUP_SCANS`, never a day, an id or a name), the metric keys
   * written from a short scan, and a failure's class (never its message). Written only by
   * `lib/rollupLinks.ts`. 27 a run (28 with the R2 read), four runs a day; kept as long as the run (30 days) and swept by
   * *prune cron records* past `keepUntil`.
   */
  metricRollupLinks: defineTable({
    /** The run's start: the rollup tick's clock (`passesTick`), equal to its `cronRuns.startedAt`. */
    tickAt: v.number(),
    link: literals(ROLLUP_LINK_KINDS),
    /** A dated link's UTC day (`YYYY-MM-DD`); absent for the undated ones. */
    covers: v.optional(v.string()),
    outcome: v.union(v.literal('ok'), v.literal('failed')),
    /** A failed link's error class (`lib/readBudget`'s `errorClassOf`), never its message. */
    errorClass: v.optional(v.string()),
    /** Metric rows written (each `writeMetricSnapshot` that landed). */
    metrics: v.number(),
    /** Capped scans read, and how many came back at their cap. */
    scans: v.number(),
    capsHit: v.number(),
    /** The scan that came nearest its cap, by kind (core's `ROLLUP_SCANS`). */
    fullest: v.optional(v.object({ scan: v.string(), rows: v.number(), cap: v.number() })),
    /** Metric keys written from a scan that stopped short (a slice written as the whole). */
    partial: v.array(v.string()),
    /** When the link's own transaction began; the season walk's is its tick's (it spans many). */
    startedAt: v.number(),
    finishedAt: v.number(),
    keepUntil: v.number(),
  })
    .index('by_tick', ['tickAt'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * One row per ETL run — the durable version of the summary every loader used to print to a
   * terminal that scrolls (A06c Workstream §6.2).
   *
   * **The question this exists to answer is "how did the last import go", and the sharper one
   * underneath it: "which bodies did it decline, and why".** Every loader we have (`etl`,
   * `admin-areas`, `lake-depth`, `wind-climate`, `bathymetry`) already computes a genuinely useful
   * summary — match rate, rejects by reason, overrides held, contested merges — and then throws it
   * away. Nothing was ever wrong with the numbers; there was simply nowhere to put them, so
   * coverage regressions between runs were invisible by construction.
   *
   * **One row per run, never one per body.** An 8k-row audit trail per run is a different feature
   * with a different cost, and the per-body question is already answered by the depth/elevation
   * provenance stored on the row itself. `failures` is therefore a *bounded sample* and
   * `failuresTotal` is the honest count beside it — a truncated list that doesn't say it was
   * truncated reads as "only three lakes failed", which is the specific lie this table exists to
   * stop telling.
   *
   * **`stages` is the full path, and it is the point.** A run is not one step: an archived
   * Geofabrik extract → an `osmium` filter → a tested transform → a batched load. Each stage
   * carries whatever provenance it actually has — the source URL, the build date, the sha256 the
   * archive verified, the exact command, the counts in and out — so an operator can trace a body
   * on the map back to the byte range of a file with a checksum. Recording only the last stage
   * would answer "how many rows landed" and never "landed from what".
   *
   * **`campaignId` groups the runs that were one operation.** Five state extracts are five loader
   * invocations and five rows, but they are one canonical update, and "how did the last import go"
   * is a question about the update rather than about Vermont.
   */
  importRuns: defineTable({
    kind: literals(IMPORT_RUN_KINDS),
    /** Human label for the run — 'VT canonical water', 'winter wind roses'. */
    label: v.string(),
    /** Operator-supplied grouping for runs that were one logical operation. */
    campaignId: v.optional(v.string()),
    /** Resolved target, recorded verbatim so a prod run is never mistaken for a dev one. */
    deployment: v.string(),
    isProd: v.boolean(),
    status: literals(IMPORT_RUN_STATUSES),
    startedAt: v.number(),
    /** Absent while `status` is 'running' — including for a run whose process was killed. */
    finishedAt: v.optional(v.number()),
    /**
     * Named tallies, deliberately free-form: each loader names its own (`inserted`, `updated`,
     * `matched`, `unmatched`, `cellsFetched`). A fixed column set would have to be the union of
     * five loaders' vocabularies and would still be wrong for the sixth.
     */
    counts: v.array(v.object({ name: v.string(), value: v.number() })),
    stages: v.array(
      v.object({
        name: v.string(),
        detail: v.optional(v.string()),
        /** The command as run, so the path is reproducible rather than merely described. */
        command: v.optional(v.string()),
        input: v.optional(v.string()),
        output: v.optional(v.string()),
        sourceUrl: v.optional(v.string()),
        bytes: v.optional(v.number()),
        sha256: v.optional(v.string()),
        md5: v.optional(v.string()),
        /** Whether the archive verified the publisher's checksum at fetch time. */
        checksumVerified: v.optional(v.boolean()),
        /** When the *stage's input* was produced (an extract's build date), not when it ran. */
        sourceAt: v.optional(v.number()),
        counts: v.optional(v.array(v.object({ name: v.string(), value: v.number() }))),
      }),
    ),
    /** Bounded sample — see `failuresTotal` for the real count. */
    failures: v.array(
      v.object({
        stage: v.string(),
        /** Whatever identifies the item: an `externalId`, a grid cell, a state code. */
        key: v.optional(v.string()),
        reason: v.string(),
      }),
    ),
    failuresTotal: v.number(),
    /**
     * What share of what it *could* have covered, this run actually did — and where the rest went.
     *
     * **A rate, not a count, because a count cannot be wrong.** "9,981 bodies stamped" reads as a
     * complete pass whether the corpus is 10,000 or 116,070; only a denominator makes a shortfall
     * visible. Every loader here already knew its rate and printed it to a terminal.
     *
     * **`omissions` must account for the gap, and the UI checks that it does.** `eligible - covered`
     * minus the omission counts is rendered as *unexplained* when it isn't zero — which is the
     * difference between "we skipped 4,000 lakes below the HydroLAKES area floor" (a documented
     * limit of the source) and "4,000 lakes went missing and nobody noticed" (a bug). Those two look
     * identical in a totals-only summary, and they are the two readings that matter most.
     */
    coverage: v.optional(
      v.object({
        /** What is being counted — 'bodies', 'lakes', 'grid cells', 'towns'. */
        unit: v.string(),
        /** The honest denominator: everything this pass could in principle have stamped. */
        eligible: v.number(),
        /** What it actually stamped. */
        covered: v.number(),
        /** Where the difference went, by reason. Documented limits belong here, not in prose. */
        omissions: v.array(v.object({ reason: v.string(), count: v.number() })),
      }),
    ),
    /** The error that ended the run, when `status` is 'failed'. */
    error: v.optional(v.string()),
    notes: v.optional(v.array(v.string())),
    /**
     * **What the run set out to cover** (D218, B01-7a), stated by the writer at `start`: the pass
     * (`IMPORT_RUN_SCOPES` — a full re-import, a single-source gap-fill, an enrichment, a cleanup…),
     * the states it covered (two-letter codes; absent when the pass is not by state, as the floor
     * prune walks the whole corpus), and whether that was all of what its pass covers — `false` for
     * a subset of states, a resumed walk, or a merge missing one of its catalogs. What it *achieved*
     * is `status` and `coverage`, not this. Absent on every row before B01-7a: *not recorded*.
     */
    scope: v.optional(
      v.object({
        pass: literals(IMPORT_RUN_SCOPES),
        states: v.optional(v.array(v.string())),
        complete: v.boolean(),
      }),
    ),
    /**
     * **The run's heartbeat** (D218, B01-7a): when the run last reported — stamped by the server at
     * `start`, each `progress` and `finish` (a backfilled row's by `restamp`), never sent by a loader.
     * A `running` row silent long past its loader's flush interval reads *stalled*, never *running*.
     * Absent on rows written before B01-7a.
     */
    progressAt: v.optional(v.number()),
    /** The campaign row this pass ran under (D341): from `RUN_CORPUS_PARENT`, set by run-corpus.sh. */
    parentRunId: v.optional(v.id('importRuns')),
    /** run-corpus.sh's name for the pass (`merge`, `load-landmarks`…), from `RUN_CORPUS_PASS`. */
    campaignPass: v.optional(v.string()),
    /**
     * The Machinery list this run is a row of (D341, D351): set by `start` from the kind for a run
     * with no parent (core's `RUN_LISTING`: Corpus, Enrichment, or the summer aerial's own entry,
     * B05-3/D365, whose builds are grouped from these rows by `campaignId`); absent on a campaign's
     * own passes, which draw inside their campaign, and on rows from before B01-8a until
     * `importRunJobs:backfillListed` lists them (it also moves an aerial row listed `enrichment`
     * before B05-3). Read with `eq` on a defined value only.
     */
    listedIn: v.optional(
      v.union(v.literal('corpus'), v.literal('enrichment'), v.literal('aerial')),
    ),
    /** On a `corpus_campaign` row only: what the script was asked, and how it ended. */
    campaign: v.optional(
      v.object({
        flags: v.array(v.string()),
        /** The passes in order, as the script will run them; a skipped one says why. */
        plan: v.array(
          v.object({
            pass: v.string(),
            by: literals(['script', 'hand']),
            skipped: v.optional(v.string()),
          }),
        ),
        exitCode: v.optional(v.number()),
        /** The pass that was running when the script exited. */
        lastPass: v.optional(v.string()),
        /**
         * Written by `importRunJobs:backfillListed` for a campaign from before B01-8a, rebuilt only
         * from what its pass rows prove: its flags, plan, exit status and heartbeat were never
         * recorded, so `flags` and `plan` are empty and read *Not recorded*, never "none".
         */
        reconstructed: v.optional(v.boolean()),
      }),
    ),
    /** Marked failed in the console (D342): who, when, why, and the audit row that did it. */
    markedFailed: v.optional(
      v.object({
        byUserId: v.id('profiles'),
        at: v.number(),
        reason: v.string(),
        actionId: v.id('moderationActions'),
      }),
    ),
    /** The loader's own close, kept beside a hand mark rather than over it (D342). */
    loaderFinish: v.optional(
      v.object({
        status: literals(['succeeded', 'failed']),
        at: v.number(),
        error: v.optional(v.string()),
        applied: v.optional(v.boolean()),
      }),
    ),
    /** *Wait 30 minutes* (D342): the stalled alarm held until `until`, seen by every admin. */
    stallWait: v.optional(
      v.object({
        until: v.number(),
        byUserId: v.id('profiles'),
        at: v.number(),
        actionId: v.id('moderationActions'),
      }),
    ),
    /** A request to stop (D342, built and not drawn): the logger stops at its next flush. */
    stopRequest: v.optional(
      v.object({
        byUserId: v.id('profiles'),
        at: v.number(),
        actionId: v.id('moderationActions'),
        /** When the run's logger saw it. */
        seenAt: v.optional(v.number()),
      }),
    ),
  })
    // The admin list: newest first, optionally narrowed to one loader.
    .index('by_started', ['startedAt'])
    .index('by_kind_started', ['kind', 'startedAt'])
    .index('by_campaign', ['campaignId', 'startedAt'])
    // Machinery's run list (D341), one `.paginate()` over one range. Both fields are optional, so
    // neither index is sparse: read each with `eq` on a defined value only, never a bare range.
    .index('by_listed_started', ['listedIn', 'startedAt'])
    .index('by_parent', ['parentRunId', 'startedAt']),

  /**
   * **A standing walk's going-dormant list, one page of it** (B01-8h-2, the founder's V2 (c),
   * D410): every body the July pass made dormant — or a dry run would — kept whole, in
   * pages of at most core's `DORMANT_PAGE_ENTRIES` (500: under the 8,192-item array cap, and about
   * 300 KB at the entry's worst, under the 1 MiB document limit). Written by the walk as it goes
   * (`lib/rolloverDormant.writeDormantPage`, its one writer), read one page at a time when the
   * season's detail is opened (`machineryRollovers.dormantPage`). A place's name, states, area and
   * completeness: never a person.
   *
   * Both kinds of walk read the corpus by id, so the pages follow the walk, each sorted largest first
   * within itself. Kept past the run's finish by core's `dormantKeepUntil` (a dry run's 30 days, the
   * July pass's 400) and swept by *prune cron records* past `keepUntil`.
   */
  rolloverDormantPages: defineTable({
    runId: v.id('importRuns'),
    /** The season the walk rolled (or would roll) into. */
    season: v.number(),
    /** `false` for a dry run (nothing was made dormant). */
    applied: v.boolean(),
    /** 0, 1, 2… in the order written. */
    page: v.number(),
    entries: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        /** Cut to core's `DORMANT_NAME_MAX` at the write. */
        name: v.string(),
        /** At most core's `DORMANT_STATES_MAX`. */
        states: v.array(v.string()),
        areaSqM: v.union(v.number(), v.null()),
        completeHave: v.union(v.number(), v.null()),
        completeOf: v.union(v.number(), v.null()),
      }),
    ),
    writtenAt: v.number(),
    keepUntil: v.number(),
  })
    .index('by_run_page', ['runId', 'page'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * A run's log, line by line (D341, B01-8a): what the run logger saw — start, stages, the counts at
   * each flush, failures, beats, close — and what the console did to the run (marked failed, waited
   * on, asked to stop). Written by `runEvents.append` (the logger, at each flush) and by the
   * machinery writes; read by Machinery's live tail. Capped per run at `MAX_RUN_EVENTS`, with one
   * `cap` row counting what was not kept; `close`, `mark`, `wait` and `stop` rows are always kept.
   * Kept as long as the run row is (corpus runs are few); the cron logs' retention sweep (B01-8b,
   * D343) decides any horizon for them.
   *
   * **Since B01-8b (D343, D347), a cron run's log too**: a row has exactly one parent — `runId` (an
   * import run) or `cronRunId` (a cron run) — set by its only writers (`runEvents.ts`, and the cron
   * dispatchers in `cronRuns.ts`). A cron line carries `keepUntil` and is swept by
   * `cronRunJobs.prune`; an import run's lines carry none and are never swept. **Since B01-8b-2
   * (D348), a cut attempt's log too**: a third parent, `attemptId`, written by the imagery pump at
   * settle (the cutter's upload merged with Fly's lines, each line's `origin` kept), with
   * `keepUntil` (a failed attempt's 200 days, others 30) and the same sweep. Every index here leads
   * with an optional field, so none is sparse: each is read with `eq` on a defined value, and
   * `by_keep_until` with `gt('keepUntil', 0)` as its floor, never a bare range.
   */
  runEvents: defineTable({
    /** The import run (D341). Absent on a cron run's line. */
    runId: v.optional(v.id('importRuns')),
    /** The cron run (D347). Absent on an import run's line. */
    cronRunId: v.optional(v.id('cronRuns')),
    /** 0-based per run, assigned by the server: the tail's order, whatever the clocks say. */
    seq: v.number(),
    /** The server's clock at the append. */
    at: v.number(),
    /** The writer's clock when it saw the line (the laptop's): the time the tail shows. */
    loggedAt: v.number(),
    kind: literals(RUN_EVENT_KINDS),
    /** The line, trimmed by the server to `MAX_RUN_EVENT_TEXT` characters. */
    text: v.string(),
    /** On the `cap` row only: how many lines past the cap were not kept. */
    dropped: v.optional(v.number()),
    /** When the retention sweep may delete it (cron and attempt lines only). */
    keepUntil: v.optional(v.number()),
    /** The cut attempt (B01-8b, D348). Absent on an import or cron run's line. */
    attemptId: v.optional(v.id('imageryAttempts')),
    /** Who wrote a cut attempt's line: the cutter, Fly or the pump. Attempt lines only. */
    origin: v.optional(literals(RUN_EVENT_ORIGINS)),
  })
    .index('by_run_seq', ['runId', 'seq'])
    .index('by_cron_run_seq', ['cronRunId', 'seq'])
    .index('by_keep_until', ['keepUntil'])
    .index('by_attempt_seq', ['attemptId', 'seq']),

  // ── B01-8b: the cron backbone (D343, D347) ──────────────────────────────────────────────────────

  /**
   * **One row per cron** (D343, D347): its last word — when it last ticked and how that ended, its
   * last good and last failed tick, the last error, how long the last tick took, whether an
   * announcing action is running now, and its last run row. Written by the dispatchers only
   * (`cronRuns.ts`); read by Machinery's cards and lanes, the Overview and Health through core's
   * `cronLiveness`. Bounded by the registry (one row per `CRON_JOBS` name), never swept.
   */
  cronHeartbeats: defineTable({
    /** The cron's registered name (`cronJobs.ts`). */
    job: v.string(),
    lastTickAt: v.optional(v.number()),
    lastOutcome: v.optional(literals(CRON_OUTCOMES)),
    lastOkAt: v.optional(v.number()),
    lastFailedAt: v.optional(v.number()),
    /** Trimmed to 500 characters. */
    lastError: v.optional(v.string()),
    lastMs: v.optional(v.number()),
    /** Set by `begin` (announcing actions only), cleared by `finish`; a stale one reads killed. */
    runningSince: v.optional(v.number()),
    /**
     * What started the run that stamped `runningSince`, and who pressed it (B01-8b, Ma27 (b), Ma30):
     * set and cleared with it. A `cron` stamp a later cron tick's `begin` finds is that run's kill at
     * any age (Convex never runs a cron over itself); a `manual` one (or one stamped before this
     * field) keeps the age rule. The killed run is recorded with this trigger and presser.
     */
    runningTrigger: v.optional(literals(CRON_TRIGGERS)),
    runningByUserId: v.optional(v.id('profiles')),
    lastRunId: v.optional(v.id('cronRuns')),
    /**
     * Failures in a row (B01-8e, D356): a `failed` or `killed` tick adds one, a good tick sets it to
     * 0, in the patch the recorder already makes. Absent on a row from before the widen until its
     * next tick: core's `failStreakOf` reads it as 1 when `lastOutcome` failed or was killed, else 0.
     */
    failStreak: v.optional(v.number()),
    /**
     * When recording began for a cron that had never ticked (Ma157): stamped once by the cron
     * records' daily tick (`cronRuns.watchUnrecordedCrons`) on a row it inserts for a registered cron
     * with no heartbeat, never moved. Read by core's `cronLiveness` only while no tick is recorded,
     * so a cron that never runs reads late once its first due time after this has passed. Absent on
     * every row a tick created.
     */
    watchedSince: v.optional(v.number()),
    /**
     * The schedule the cron was last seen under (D407): the registry's `schedule`, as JSON, written by
     * the recorder at every recorded tick and by the cron records' daily tick. Absent on a row from
     * before the widen until either writes it.
     */
    scheduleKey: v.optional(v.string()),
    /**
     * When a change of schedule was first seen (D407): the first recorded tick under a new
     * `scheduleKey` (never an older tick recorded late), or the cron records' daily tick, whichever
     * came first. The day rollup judges the quiet gap that runs across it from this instant, not from
     * the tick before it (`cronRunJobs.dayJobOf`): from that tick, the new schedule would want a tick
     * due before the cron had it. Health's live rule reads it too (`scheduleSince`, Ma250). Absent
     * until a change is seen, and withheld (an older one cleared) when the cron was already overdue
     * under its old schedule before the change could have landed: the move earns a late cron nothing.
     */
    scheduleChangedAt: v.optional(v.number()),
  }).index('by_job', ['job']),

  /**
   * **A cron's ticks, one row per job per bucket** (D343's "compact day of ticks", D347): a UTC hour
   * for a job that ticks more often than every 30 minutes, a UTC day otherwise — a schedule puts at
   * most 60 ticks in a row, manual runs can add more, and the recorder stops at `TICK_ROW_MAX` (240),
   * far under the array cap. Ticks are in the order they were recorded, not always by time (an
   * overlapping run finishes later): readers sort. Written by the dispatchers only; read by the tick
   * strip and Health's failures. Swept by `cronRunJobs.prune` past `keepUntil`.
   */
  cronTicks: defineTable({
    job: v.string(),
    bucketStart: v.number(),
    bucketMs: v.number(),
    /** Per tick, packed: seconds into the bucket × 8 + the outcome's code (core's `packTick`). */
    ticks: v.array(v.number()),
    /**
     * Per tick, its duration in ms, in step with `ticks`. Always 0 for a mutation job (its clock is
     * frozen for the transaction): the reads send `null` for those.
     */
    ms: v.array(v.number()),
    keepUntil: v.number(),
  })
    .index('by_job_bucket', ['job', 'bucketStart'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * **A cron tick that did work or failed** (D343, D347): what a cron's runs drawer lists, with its
   * log in `runEvents` (`cronRunId`). A quiet tick has no row. Written by the dispatchers only (and
   * once by `cronRunJobs.copyImageryRuns`, which carries `imageryRuns`' history over); swept by
   * `cronRunJobs.prune` past `keepUntil`.
   */
  cronRuns: defineTable({
    job: v.string(),
    startedAt: v.number(),
    finishedAt: v.number(),
    outcome: literals(CRON_RUN_OUTCOMES),
    trigger: literals(CRON_TRIGGERS),
    /** Who pressed it (a `manual` run only). */
    byUserId: v.optional(v.id('profiles')),
    season: v.optional(v.string()),
    detail: v.optional(v.string()),
    error: v.optional(v.string()),
    counts: v.optional(v.record(v.string(), v.number())),
    /** The `imageryRuns` row this was copied from (`copyImageryRuns` only): its idempotence key. */
    copiedFrom: v.optional(v.id('imageryRuns')),
    /**
     * A run that continues past its tick (D349, B01-8c): set by `cronRuns.openRun`, kept by
     * `chainStep` as each batch ends; `open` reaches 0 when its last branch ends. Absent on every
     * run that isn't a chain, and on every run from before the widen.
     */
    chain: v.optional(cronChain),
    /**
     * Failures by cause (D345, D349): one entry per cause, its count and one sample (at most one per
     * cause in `CRON_FAILURE_CAUSES`). Absent: none recorded (a run from before the widen reads *not
     * recorded*).
     */
    causes: v.optional(v.array(cronCauseTally)),
    /**
     * A chained prune's continuation still owed a report (B01-8g-1a, D380): the pass its tick or its
     * last pass scheduled. Cleared by the pass as it adds its counts; one the job's next tick finds
     * failed, canceled or gone died before it could report, and that tick closes this run `killed`
     * (`retentionChain.settleCutOffPass`). Absent on every other run.
     */
    pendingPass: v.optional(v.id('_scheduled_functions')),
    /**
     * **Work after the tick that still owes this run a report** (B01-8g-2, N4 (b); widen-only): the
     * flush's (or the retry's) delivery batches and their receipt checks, each of which adds its
     * counts and lines to this run when it ends (`cronRuns.addToTickRun`, `followUp`). Counted up as
     * the work is scheduled (the tick's report, a pass's addition) and down as each reports; cleared
     * at 0. `owedUntil` is when the last of it must have reported by: past it the job's next tick
     * stops waiting (`cronRuns.settleOwedRuns`), counts the rest `unreported` and says so in a line.
     * The run's outcome is never moved by either (a delivery's trouble is counts, not a red run).
     * Absent on every other run.
     */
    owed: v.optional(v.number()),
    owedUntil: v.optional(v.number()),
    keepUntil: v.number(),
  })
    .index('by_job_started', ['job', 'startedAt'])
    .index('by_job_outcome_started', ['job', 'outcome', 'startedAt'])
    // The runs still waiting past their clock: `eq(job).gt(owedUntil, 0).lte(owedUntil, now)` —
    // the field is optional and the index not sparse, so the lower bound is required.
    .index('by_job_owed_until', ['job', 'owedUntil'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * **A report owed to a run, waiting to be folded in** (D407; widen-only, new): work that follows a
   * tick — a rollup link, a delivery batch, a receipt check — writes its counts, lines and change to
   * what the run owes here, its own row, and never the run row or the run's lines, which a burst of
   * reporters all wrote at once (`cronRunReports.reportToRun`). One fold at a time per lane
   * (`cronRunReports.fold`, woken through `cronFoldLanes`) adds a page of them to their runs and
   * deletes them, so a row lives seconds. `keepUntil` (seven days) is a backstop only: a row the fold
   * never reached (its lane stuck) is swept by `cronRunJobs.prune`.
   */
  cronRunReports: defineTable({
    /** The fold lane (`lib/foldLanes.foldLaneOf`): the job, or a group of jobs sharing a day row. */
    lane: v.string(),
    job: v.string(),
    /** The run's own start: the tick's `tickAt`. */
    tickAt: v.number(),
    /** The server's clock at the report. */
    at: v.number(),
    counts: v.record(v.string(), v.number()),
    lines: v.array(cronReportLine),
    /** The change to the run's `owed`: −1 for itself, +n for work it scheduled that will report. */
    owed: v.number(),
    owedUntil: v.optional(v.number()),
    /** The work failed in a way that fails its run (our own rollup link, never an outside one). */
    failure: v.optional(v.string()),
    keepUntil: v.number(),
  })
    .index('by_lane', ['lane'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * **Whether a fold lane has a fold on its way** (D407; widen-only, new): one row per lane (two
   * today: the metrics rollup, Notifications' delivery), so never swept. A reporter reads it in the
   * transaction that writes its report: `pending` means a fold will reach the report, so it writes
   * nothing here; otherwise it sets `pending` and schedules the fold. The fold clears `pending` only
   * in a transaction that found no report left. A fold whose `token` isn't the lane's `wokenAt` was
   * replaced and stops; a `pending` lane woken more than `FOLD_STUCK_MS` ago is woken again.
   */
  cronFoldLanes: defineTable({
    lane: v.string(),
    pending: v.boolean(),
    /** When the lane's live fold chain was woken: its token. */
    wokenAt: v.number(),
    /** When a fold last went idle (nothing left), for the proof and a reader's curiosity. */
    idleAt: v.optional(v.number()),
  }).index('by_lane', ['lane']),

  /**
   * **One UTC day of the crons' trouble, rolled up** (B01-8e, D358): Health's seven-day bars. One
   * row per UTC day, written once by *prune cron records*' own daily tick (`cronRunJobs.prune`, never
   * its continuations, never a cron of its own) from that day's `cronTicks` rows and the day's import
   * runs, so the bars read seven small rows rather than seven days of ticks. `jobs` lists only the
   * crons with something to count (at most one entry per registry cron, 53, far under the array cap).
   * Kept 35 days like the ticks it is made from; swept by the same prune past `keepUntil`.
   */
  cronDays: defineTable({
    /** The UTC midnight the row counts. */
    day: v.number(),
    jobs: v.array(
      v.object({
        job: v.string(),
        /** Ticks that failed (the job threw or reported failed). */
        failed: v.number(),
        /** Ticks Convex killed mid-run. */
        killed: v.number(),
        /** Of those, failures a good tick of the same job followed the same day (amber, not red). */
        recovered: v.number(),
        /** Gaps between ticks past core's late threshold, and their summed length past it. */
        lateSpells: v.number(),
        lateMs: v.number(),
        /** Gaps past the stalled threshold, and their summed length past it. */
        stalledSpells: v.number(),
        stalledMs: v.number(),
      }),
    ),
    /** The laptop's runs that day: failed or marked failed, and gone stalled. */
    local: v.object({ failed: v.number(), stalled: v.number() }),
    /**
     * **What the counted crons changed that day** (B01-8g, D376; widen-only, absent on every row
     * from before it): one entry per cron the rollup counts (`cronRunJobs.ROLLUP_COUNTED`, a family
     * page's crons) that worked that day — its ticks that changed something (the tick rows' `worked`
     * code), and its run rows' counts summed under its spec's keys (core's `CronCountSpec`), at most
     * `ROLLUP_RUNS_PER_JOB` runs read (`capped` past it). Kept apart from `jobs`, which lists only
     * trouble: Health's bars count every `jobs` entry, so a cron that merely worked must never be one.
     */
    work: v.optional(
      v.array(
        v.object({
          job: v.string(),
          worked: v.number(),
          runs: v.number(),
          counts: v.record(v.string(), v.number()),
          capped: v.boolean(),
        }),
      ),
    ),
    /**
     * **The families whose crons' work the rollup counted that day** (B01-8i; widen-only, absent on
     * every row from before it): a family missing here had no reports then, so its day is missing
     * history (a total over it is a floor), never a recorded zero. A row without the field counted
     * only the families counted before it (Retention, Notifications, Analytics).
     */
    counted: v.optional(v.array(v.string())),
    computedAt: v.number(),
    keepUntil: v.number(),
  })
    .index('by_day', ['day'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * **One cron's runs on one UTC day, counted as they are recorded** (B01-8i): the day counter for
   * the four families whose crons tick every one to five minutes (core's `DAY_COUNTED_FAMILIES`:
   * Privacy, Lists, People, Geometry), whose busy days hold more runs than the rollup's run-row read
   * sums. `runs` the day's run rows, `worked` those whose counts changed something, `counts` their
   * counts summed under the cron's spec (core's `DAY_COUNTED_SPECS`) — counts and kinds, never a
   * person. Written only by `lib/cronDayCounts.ts`, from the recorder (`cronRuns.recordTick`, a run
   * row written) and a continuation's addition (`cronRuns.addToTickRun`); the day is the tick's, so
   * a day's counts equal its runs'. One row a day per cron (~0.3 KB), a patch per run; the rollup
   * copies a finished day into `cronDays.work`, and `machineryFamily.today` reads today's. Kept 35
   * days and swept by *prune cron records* (`cronRunJobs.PRUNED_TABLES`).
   */
  cronDayCounts: defineTable({
    /** The UTC midnight the row counts. */
    day: v.number(),
    job: v.string(),
    runs: v.number(),
    worked: v.number(),
    counts: v.record(v.string(), v.number()),
    updatedAt: v.number(),
    keepUntil: v.number(),
  })
    .index('by_job_day', ['job', 'day'])
    .index('by_keep_until', ['keepUntil']),

  // ── B01-8g-1: an account deletion's chain, recorded (D378) ──────────────────────────────────────

  /**
   * **One account's deletion chain, as it ran** (the founder's R3): when it was asked for and when
   * its chain started and ended, and each of the seven stages' times, pages and counts — so an
   * operator can confirm a deletion did what it should. Written only by `lib/deletionRecords.ts`,
   * from `accountDeletion.finalizeAccount`'s stages: opened at `lock`, a stage patched as each page
   * ends, sealed at `tombstone`.
   *
   * **Nothing identifying survives finalization.** It holds no handle, name, email or Clerk subject
   * ever; its one pointer, `profileId`, is cleared when the tombstone is written (as D297 severs the
   * consent record), so a finalized record reads as *a deleted account* with dates and counts. While
   * the chain runs the page reads the handle live from the profile, never from here.
   *
   * Rare (an account deletion), small (~0.5 KB), kept `DELETION_RECORD_KEEP_MS` (30 days) past its seal
   * and deleted by the finalize cron's own tick (`keepUntil`, `gt(0)`: the field is optional).
   */
  deletionRecords: defineTable({
    /** The account, while its chain runs; cleared at the tombstone (D378). */
    profileId: v.optional(v.id('profiles')),
    /** The ask (`deletionRequestedAt` as the chain first read it; for `finalizeNow`, its stamp). */
    askedAt: v.number(),
    /** The `lock` stage's first page. */
    startedAt: v.number(),
    /** The `tombstone` stage's end; absent while the chain runs. */
    finishedAt: v.optional(v.number()),
    /** Each stage reached, in order, at most seven (core's `DeletionStageRecord`). */
    stages: v.array(
      v.object({
        stage: literals(DELETION_STAGES),
        startedAt: v.number(),
        finishedAt: v.optional(v.number()),
        pages: v.number(),
        deleted: v.optional(v.number()),
        redacted: v.optional(v.number()),
        severed: v.optional(v.number()),
        kept: v.optional(v.number()),
      }),
    ),
    /** `finishedAt` + 30 days; absent while the chain runs. */
    keepUntil: v.optional(v.number()),
  })
    // The chain's own lookup: an `eq` on an id never meets a cleared (undefined) row.
    .index('by_profile', ['profileId'])
    // The page's *finalized · last 30 days* and the in-progress list: read with `gt(0)` (optional).
    .index('by_finished', ['finishedAt'])
    .index('by_keep_until', ['keepUntil']),

  // ── B07-4: usage analytics' consent, and the flags that left PostHog (D468) ─────────────────

  /**
   * **The feature flags** (D240, moved off PostHog in B07-4): one row per flag staff have set,
   * keyed by core's `FEATURE_FLAGS`. **No row is off**, which is what every flag evaluated to before
   * the move. Written only by `featureFlags.set` (an internal mutation, run from the Convex dashboard,
   * so a flag flips without a deploy); read by `featureFlags.current`. At most three rows.
   */
  featureFlags: defineTable({
    key: literals(FEATURE_FLAGS),
    enabled: v.boolean(),
    updatedAt: v.number(),
  }).index('by_key', ['key']),

  /**
   * **A deleted account's analytics, still to be deleted at PostHog** (B07-4): one row per account
   * deletion, written by the tombstone beside the Clerk delete, and deleted the moment PostHog takes
   * the request. So a row is work outstanding, never a record of work done.
   *
   * `distinctId` is the Clerk user id PostHog knew the person by — the one identifier left once the
   * tombstone scrubs the profile, kept only until PostHog has it. `state`: `pending` while a send or
   * its retry is scheduled; `owed` when there is no key to send with (`POSTHOG_PERSONS_KEY` unset):
   * the erasure goes on, and `analyticsErasure.sendOwed` sends these once the key is set; `failed`
   * when PostHog refused for good or the retries ran out (staff are emailed, and `sendOwed` tries
   * again). `failure` is a status line, never a body. `idleSince` is when the row last moved (queued,
   * tried or requeued): the watch and `sendOwed` find a stuck `pending` row by it (`by_state_idle`),
   * so a row requeued a moment ago is never read again in its place. Rare (an account deletion) and
   * small.
   */
  analyticsErasures: defineTable({
    distinctId: v.string(),
    requestedAt: v.number(),
    state: v.union(v.literal('pending'), v.literal('owed'), v.literal('failed')),
    attempts: v.number(),
    idleSince: v.number(),
    failure: v.optional(v.string()),
  })
    .index('by_distinct_id', ['distinctId'])
    .index('by_state', ['state', 'requestedAt'])
    .index('by_state_idle', ['state', 'idleSince']),

  // ── B01-8g-2: Machinery › Notifications (D386–D391) ────────────────────────────────

  /**
   * **One UTC day of notification work, counted** (N3 (a)): the head's *Today · to inboxes*, *Push ·
   * today*, *Email · today*, and the 30 days' totals. `counts` sums the day's delivering runs' counts
   * (the flush's and the retry's, with what delivery and the receipts added to them) and the prompt
   * sweep's `prompted`, under core's `NOTIFICATION_DAY_KEYS` only — counts and kinds, never a person
   * (N2). Written only by `lib/notificationDays.ts`, only with counts that reached a run, so a day's
   * totals equal the sums of its runs'. The day is the tick's (its UTC midnight), never the
   * delivery's. **One row a day per writer** (core's `NOTIFICATION_DAY_WRITERS`: a flush tick and the
   * delivery records of the minute before it never patch the same row), summed on read; at most five
   * a day (~1 KB each), a patch per run or addition; kept 35 days and swept by *prune cron records*
   * (`cronRunJobs.PRUNED_TABLES`).
   */
  notificationDays: defineTable({
    /** The UTC midnight the row counts. */
    day: v.number(),
    /** Which writer's additions the row holds (the day's total is every writer's row summed). */
    writer: literals(NOTIFICATION_DAY_WRITERS),
    counts: v.record(v.string(), v.number()),
    updatedAt: v.number(),
    keepUntil: v.number(),
  })
    .index('by_day_writer', ['day', 'writer'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * **One staff email, as sent** (N6 (b)): what it was about (`kind`), when, how many staff it went
   * to and how many Resend accepted, and a reference (an Inbox item key, the season email's kind, an
   * imagery alert's key) — never a body, an address, a name or a subject line with a person in it.
   * Written by each staff-mail sender after Resend answers (`operatorAlerts.send`,
   * `operatorAlerts.broadcastToStaff`) through `lib/staffEmails.ts`, the one writer; and by *Send a
   * test to me* (`kind: 'test'`, inserted at the press so the one-a-minute rule holds, its counts
   * patched when the sends are done, its pushes counted too). A handful a season; kept 35 days and
   * swept by *prune cron records*.
   *
   * `pressedBy` (B01-8g-2b, D389 as ruled): a test row's presser, by profile id only — so the
   * one-a-minute rule reads the presser's own last press (`by_presser_sent`). Set on `test` rows and
   * nowhere else; never returned by `staffMail`, never drawn. Every other kind lacks it (the index
   * isn't sparse: the rule's range is an `eq` on an id, which no row without it matches).
   */
  staffEmails: defineTable({
    kind: literals(STAFF_EMAIL_KINDS),
    sentAt: v.number(),
    /** Staff the email was meant for (one for the founder-only alert; zero: nobody configured). */
    recipients: v.number(),
    /** Of those, how many Resend accepted. */
    accepted: v.number(),
    /** An Inbox item key, a season email's kind, an imagery alert's key: at most 120 characters. */
    ref: v.optional(v.string()),
    /**
     * How it was addressed (core's `STAFF_EMAIL_SENT_TO`): the operator address, every staff member,
     * or admins. Absent on a test send and on every row written before senders recorded it.
     */
    sentTo: v.optional(literals(STAFF_EMAIL_SENT_TO)),
    /** A test send's push tickets sent and accepted by Expo (`kind: 'test'` only). */
    pushes: v.optional(v.number()),
    pushesOk: v.optional(v.number()),
    /** A test send still sending (inserted at the press, cleared when its action reports). */
    pending: v.optional(v.boolean()),
    /** A test send's presser (`kind: 'test'` only): an id, never a name or address. */
    pressedBy: v.optional(v.id('profiles')),
    /**
     * The email's REF (D443, core's `emailRef`): the code on its meta line and its Resend tag, so the
     * console's REF box finds this row. Absent on rows written before B08. The lookup is an `eq` on a
     * code, which no row without one matches.
     */
    refCode: v.optional(v.string()),
    keepUntil: v.number(),
  })
    .index('by_sent', ['sentAt'])
    .index('by_kind_sent', ['kind', 'sentAt'])
    .index('by_presser_sent', ['pressedBy', 'sentAt'])
    .index('by_ref_code', ['refCode'])
    .index('by_keep_until', ['keepUntil']),

  /**
   * **A sign-in or account email Clerk asked us to send** (B08, D444): one row per Clerk email id
   * (`email.created`), so a webhook Clerk sends again sends nothing twice, and so the hourly marks can
   * be counted — codes to one inbox, sign-up codes from one network, every code together.
   *
   * Never an address, a code or an IP: `toKey` and `ipKey` are SHA-256 digests (`lib/authEmail`'s
   * `authKey`), enough to count by and nothing to read back. Kept two days, cleared a few rows at a
   * time by each new claim (`authEmails.claim`); nothing else reads them.
   */
  authEmails: defineTable({
    clerkEmailId: v.string(),
    kind: literals(AUTH_EMAIL_KINDS),
    toKey: v.string(),
    /**
     * The requesting network's key, for a code or a notice sent in a code's place (the marks read
     * it; `unknown` when Clerk saw none); absent on the other notices.
     */
    ipKey: v.optional(v.string()),
    /**
     * `true` on a code and on the two notices Clerk sends in a code's place (D479), absent on the
     * other notices: the marks count those through their own index ranges, so a run of the other
     * notices to an inbox never pushes them out of a bounded read.
     */
    isCode: v.optional(v.literal(true)),
    /** When Clerk made the email (the event's timestamp): the hour marks and the email's stamp. */
    createdAt: v.number(),
    /** When a send last took the claim: a retry waits while it's recent, takes it over once stale. */
    claimedAt: v.number(),
    status: v.union(
      v.literal('sending'),
      v.literal('sent'),
      v.literal('failed'),
      v.literal('dropped'),
    ),
    /** Why it was never sent: past one inbox's hourly mark, or one network's. */
    dropped: v.optional(v.union(v.literal('inbox'), v.literal('network'))),
    refCode: v.optional(v.string()),
  })
    .index('by_clerk_email_id', ['clerkEmailId'])
    .index('by_to_code', ['toKey', 'isCode', 'createdAt'])
    // One inbox's codes of one kind from one network: the sign-in mark (D448), kind by kind so the
    // sign-up notices to the inbox never fill it (D479).
    .index('by_to_ip_kind', ['toKey', 'ipKey', 'kind', 'createdAt'])
    .index('by_ip_kind', ['ipKey', 'kind', 'createdAt'])
    // One address's emails of one kind: the new-device sign-ins' own mark (D484).
    .index('by_to_kind', ['toKey', 'kind', 'createdAt'])
    .index('by_code_created', ['isCode', 'createdAt'])
    .index('by_created', ['createdAt']),

  /**
   * **One email a person got** (B08, D443): the send log for every email that isn't staff mail — a
   * notification email, the data export's, the terms copy, a support reply (and, later in B08, the
   * sign-in codes and a group post). Its REF is the code on the email's meta line and its Resend
   * tag, so the console's REF box (Machinery › Notifications) finds it from a forwarded email.
   *
   * What the row needs to be found and nothing more: the kind, the person (a profile id, when the
   * email was to an account), when, what Resend said, and Resend's own id for the email (to find it
   * in Resend's log). Never a body, a subject or an address. Written by `lib/sentEmails.ts`, the one
   * writer, after Resend answers; kept {@link SENT_EMAIL_KEEP_DAYS} days and swept by *prune cron
   * records*.
   */
  sentEmails: defineTable({
    kind: literals(SENT_EMAIL_KINDS),
    refCode: v.string(),
    profileId: v.optional(v.id('profiles')),
    sentAt: v.number(),
    outcome: literals(SENT_EMAIL_OUTCOMES),
    /** Resend's id for the email, when it accepted it. */
    resendId: v.optional(v.string()),
    keepUntil: v.number(),
  })
    .index('by_ref_code', ['refCode'])
    .index('by_keep_until', ['keepUntil'])
    // A person's own sends, for their data export (B07-4). `profileId` is optional, so the index is
    // not sparse: read only with `eq` on a concrete profile id.
    .index('by_profile', ['profileId', 'sentAt']),

  // ── B08-3b: a post shared to the skating groups ─────────────────────────────────────────────────

  /**
   * **One share of a post to the skating groups** (B08 §8, §17; D446, D451): asked for by the post's
   * author, it waits `GROUP_SHARE_WINDOW_MS` (`waiting`, with `sendAfter`), then its send claims it
   * (`claimedAt`), re-checks everything (`lib/groupShares.shareRefusal`) and either sends the whole
   * post to every group its lakes' states have (`sent`) or gives up (`failed`, `failedWhy`, shown to
   * the skater with no reason). The author can cancel it until the claim (`canceled`). Written by
   * `lib/groupShares.ts` alone.
   *
   * - `day` — the US Eastern calendar day it was asked for (core's `groupShareDayOf`): at most
   *   `GROUP_SHARES_PER_DAY` rows a day per author hold a slot (`waiting`, `sent`).
   * - `groupIds` — the groups it went to (or, once claimed, is going to); `replyTo` — the reply
   *   address it went out with, shown on the post afterwards. PRIVATE: the author's own.
   * - `maps` — each report's map image (Convex storage), drawn at the send; deleted with the post
   *   (`erasure.erasePost`), its report, and the author's account (`accountDeletion`).
   * - `attempts` — sends scheduled by its watch when none claimed it.
   */
  groupShares: defineTable({
    postId: v.id('posts'),
    authorId: v.id('profiles'),
    status: literals(GROUP_SHARE_STATUSES),
    day: v.number(),
    createdAt: v.number(),
    sendAfter: v.number(),
    claimedAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    canceledAt: v.optional(v.number()),
    failedWhy: v.optional(literals(GROUP_SHARE_FAILED_WHYS)),
    attempts: v.optional(v.number()),
    groupIds: v.optional(v.array(v.id('skatingGroups'))),
    replyTo: v.optional(v.string()),
    // Each report's map PNG; a `_storage` id, kept as a string as every stored file's is here.
    maps: v.optional(v.array(v.object({ reportId: v.id('reports'), storageId: v.string() }))),
  })
    .index('by_post', ['postId'])
    .index('by_author', ['authorId'])
    .index('by_author_day', ['authorId', 'day']),

  // ── B08-3a: the skating groups and Gli's archive of their mail ────────────────────────────────

  /**
   * **The skating groups** (B08 §8, D446, D452): the state email groups a post can be shared to and
   * whose mail the archive keeps — a staff-edited list (Machinery › Notifications › Groups, admins),
   * seeded from core's `SKATING_GROUPS` (`machineryGroups.seed`). At most core's
   * `SKATING_GROUPS_MAX` rows, so every read of it is one bounded page. A group is never deleted:
   * archived mail points at it, so one that ends is set inactive.
   *
   * - `address` — its posting address, bare and lowercased (`skatingGroupFields`); one row each.
   * - `states` — the states whose lakes' posts it takes; sorted, each a `KNOWN_STATE_CODES` code.
   * - `test` — a dev test group: the only kind a dev deployment will post to (B08 §4).
   * - `active` — offered for sharing; an inactive group's mail is still archived under it.
   */
  skatingGroups: defineTable({
    name: v.string(),
    address: v.string(),
    states: v.array(v.string()),
    test: v.boolean(),
    active: v.boolean(),
    updatedAt: v.number(),
  }).index('by_address', ['address']),

  /**
   * **One message to Gli's member address** (B08 §9, D447, D452): the group archive. Admins only;
   * read by no feature. Written by `lib/groupMail.ts` alone: accepted from the webhook with metadata
   * (`pending`), its body fetched later and stored (`stored`), or given up on (`failed`); past its
   * group's day cap, at accept or when its fetched headers move it to a group already at its cap,
   * recorded by its id alone (`capped`: no sender, no words). Deleted by address on request
   * (`machineryGroups.deleteMailFrom`), it stays as a tombstone (`deleted`: its id and time only).
   * Either way a redelivery is a duplicate. Every field is capped (core's `groupMail.ts`): the
   * heaviest row is `GROUP_MAIL_ROW_MAX_BYTES`, about 100 KB. All of it, tombstones included, goes
   * at the July switchover (*clear group archive*, Retention).
   *
   * - `groupId` — the group it came from: its `List-Id`, else its `Sender` (a group's own posting
   *   address), else a group's address among its recipients (`matchedBy`); absent is unmatched (a
   *   join confirmation, a stray).
   * - `senderKey` — who sent it, as `lib/authEmail.inboxOf` folds an address (a `+tag` dropped,
   *   Gmail's dots): Google's `X-Original-Sender` when a group rewrote `From`, else `From`. What a
   *   deletion by address matches. Absent when no address could be read.
   * - `text` — the body as text (never HTML, never an attachment), at most 64 KiB of UTF-8;
   *   `textCut` when it was cut. `tooLarge` when the provider's answer was past the fetch's cap, so
   *   only the metadata is kept.
   * - `headers` — the allowlist (`GROUP_MAIL_HEADERS`), each a capped single line.
   * - `fetchGen`, `deferrals` — support's rate-limit put-off (`rateLimitDeferral`): the fetch chain's
   *   generation (absent is 0; a job on another is stale) and how many times it was put off.
   */
  groupMail: defineTable({
    emailId: v.string(),
    receivedAt: v.number(),
    status: v.union(
      v.literal('pending'),
      v.literal('stored'),
      v.literal('failed'),
      v.literal('capped'),
      v.literal('deleted'),
    ),
    attempts: v.number(),
    fetchGen: v.optional(v.number()),
    deferrals: v.optional(v.number()),
    groupId: v.optional(v.id('skatingGroups')),
    matchedBy: v.optional(
      v.union(v.literal('listId'), v.literal('sender'), v.literal('recipient')),
    ),
    senderKey: v.optional(v.string()),
    fromEmail: v.optional(v.string()),
    fromName: v.optional(v.string()),
    senderEmail: v.optional(v.string()),
    subject: v.optional(v.string()),
    text: v.optional(v.string()),
    textCut: v.optional(v.literal(true)),
    tooLarge: v.optional(v.literal(true)),
    headers: v.optional(
      v.object({
        listId: v.optional(v.string()),
        messageId: v.optional(v.string()),
        inReplyTo: v.optional(v.string()),
        references: v.optional(v.string()),
        date: v.optional(v.string()),
        sender: v.optional(v.string()),
        originalSender: v.optional(v.string()),
      }),
    ),
    /** Why it was given up on, as a class: the tries ran out, or no try could ever work. */
    failedWhy: v.optional(
      v.union(v.literal('fetchFailed'), v.literal('unconfigured'), v.literal('badId')),
    ),
  })
    // A retried webhook finds its row: `eq` on the provider's id.
    .index('by_email_id', ['emailId'])
    // The July clear: a `receivedAt` range, which every row has.
    .index('by_received', ['receivedAt'])
    // A deletion by address: `eq` on a concrete key and `eq` on a status it may touch (`stored`,
    // `failed`), never a bare range (the key is optional).
    .index('by_sender_status', ['senderKey', 'status'])
    // A deletion's finish: `eq` on `pending` and a bounded `receivedAt` range.
    .index('by_status_received', ['status', 'receivedAt']),

  /**
   * **The archive's day counter** (B08 §9): per UTC day (`day`, its midnight) and group (`groupId`,
   * `null` for unmatched mail), the messages counted under it (`count`, which moves with a message
   * whose fetched headers name another group), how many of those couldn't be brought in
   * (`failed`), how many arrived past the group's own day cap and were not kept (`capped`), and the
   * day cap's own budget (`admitted`: the messages accepted under it at the webhook, never given back
   * when one moves, so a cross-post can't reopen a fetch; absent on rows from before it, read as
   * `count`). Written by `lib/groupMail.ts` alone, in the transaction that accepts or settles a
   * message; read by Machinery › Notifications › Groups (14 days) and by the day cap. Never rewritten
   * by a deletion by address; cleared with the archive at the July switchover.
   */
  groupMailDays: defineTable({
    day: v.number(),
    groupId: v.union(v.id('skatingGroups'), v.null()),
    count: v.number(),
    admitted: v.optional(v.number()),
    failed: v.optional(v.number()),
    capped: v.optional(v.number()),
  }).index('by_day_group', ['day', 'groupId']),

  /**
   * **A deletion by address, as it runs** (B08 §9): how many archived messages it has deleted, and
   * whether it is done — what the console shows after the press. Never the address (the press's audit
   * row names no address either). Cleared with the archive at the July switchover.
   */
  groupMailDeletes: defineTable({
    startedAt: v.number(),
    deleted: v.number(),
    done: v.boolean(),
    /**
     * While finishing: how many messages that arrived before the deletion started are still being
     * fetched (at most `GROUP_MAIL_SMALL_PAGE`). It is done only once none are.
     */
    waiting: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  }).index('by_started', ['startedAt']),

  // ── B01 server reads: colleague presence ──────────────────────────────────────────────────────

  /**
   * **Who on staff is in the console now** (B01, the top bar's faces). One row per staff member,
   * written by `console.heartbeat` while a console page is open — at most once a heartbeat interval,
   * so a person costs one small write a minute and nothing while away. Staff only (a moderator or
   * above, `console.presence`): nothing here is about skaters. It carries the profile id and the
   * last instant seen, and nothing else — not the page, not the device.
   *
   * Bounded by staff, not by time: the row is replaced in place, never appended. The read is a range
   * on `seenAt` over the last few minutes. Erased with the account (D33), and dropped when a person
   * leaves staff (the heartbeat refuses them, and the read skips anyone no longer staff).
   */
  consolePresence: defineTable({
    userId: v.id('profiles'),
    seenAt: v.number(),
  })
    .index('by_user', ['userId']) // the upsert, and account erasure
    .index('by_seen_at', ['seenAt']), // who was seen lately: a bounded range

  /**
   * **When a person's sessions last changed by their own hand** (B08 §21): one row per person who has
   * used *Sign out everywhere else*, replaced in place. Their open tabs watch it and, when it moves,
   * ask Clerk about their own session; it signs nobody out itself. The profile id and a time, and
   * nothing else — no session id, no device. Erased with the account (D33).
   */
  sessionNudges: defineTable({
    userId: v.id('profiles'),
    at: v.number(),
  }).index('by_user', ['userId']),

  // ── B01-3: the Bodies library ───────────────────────────────────────────────────────────────

  /**
   * **The Bodies library's row** — exactly what the list shows, sorts by and filters on, one per
   * body per scope (`*` and each state it touches), so a state tab is an index prefix. Written only
   * by `lib/bodyLibrary.ts`, which recomputes a body from its records at the writes that change it
   * and moves `bodyLibraryCounts` with it (B01 §12.8, *The Bodies library on the server*). Merged
   * bodies have no row.
   *
   * Every sort key is required: an area or a change date nobody recorded is stored as two keys, the
   * largest number for the ascending order and `-1` for the descending one (`unknownLastKeys`), so
   * an unknown sorts last both ways and no index ranges over an optional field. The display fields
   * beside them (`areaSqM`, `changedAt`) stay optional — `null` to the page, never a zero.
   */
  bodyLibraryRows: defineTable({
    waterBodyId: v.id('waterBodies'),
    scope: v.string(),
    lane: literals(LIBRARY_LANES),
    standing: literals(LIBRARY_STANDINGS),
    name: v.string(),
    nameKey: v.string(),
    aliases: v.array(v.string()),
    searchText: v.string(),
    /**
     * The towns the lake lies in, as a list shows them, and `placeText`: its names, those towns and
     * its states, so a lake is found by its name and where it is, or by its town alone. Both absent on
     * a row from before them, which is found by its names only until its next refresh.
     */
    towns: v.optional(v.array(v.string())),
    placeText: v.optional(v.string()),
    /**
     * The counties the lake lies in, as stored ("Kennebec County"), and `countyText`: its names and
     * those counties' own names, so a lake is found by its name and its county. Apart from
     * `placeText`, because a county holds hundreds of lakes and many share a name with a town: in one
     * text, the lakes of Warren County would crowd the lakes of the towns of Warren out of a read.
     * `counties` is absent on a row from before it, whose county can't be ruled out; `countyText` is
     * absent there and on a lake with no county on file.
     */
    counties: v.optional(v.array(v.string())),
    countyText: v.optional(v.string()),
    bodyClass: literals(WATER_BODY_CLASSES),
    classKey: v.string(),
    states: v.array(v.string()),
    statesKey: v.string(),
    areaSqM: v.optional(v.number()),
    areaAsc: v.number(),
    areaDesc: v.number(),
    size: v.optional(literals(SIZE_OPTIONS)),
    outline: literals(OUTLINE_OPTIONS),
    hasPutIns: v.boolean(),
    completeHave: v.number(),
    completeOf: v.number(),
    missing: v.array(literals(COMPLETENESS_FIELDS)),
    complete: literals(COMPLETE_OPTIONS),
    asks: v.number(),
    /** A kind of ask reached its read cap: `asks` is a floor. */
    asksCapped: v.boolean(),
    asksWaiting: v.boolean(),
    /** Reports in the season's record (`seasonRecordSpan`), and the season they were counted for. */
    reports: v.number(),
    /** The report scan stopped inside the season's record: `reports` is a floor. */
    reportsCapped: v.boolean(),
    reportsSeason: v.number(),
    everReported: v.boolean(),
    curated: v.boolean(),
    intake: v.boolean(),
    awaitingEnrichment: v.boolean(),
    /**
     * The source of the body's stored depth (D352): its max depth's, else its mean's; absent with
     * no depth on file. Counted as `depth:<source>` only on a row with `coverageV`.
     */
    depthSource: v.optional(literals(DEPTH_SOURCES)),
    /**
     * The version of the coverage count keys this row was counted under (D352, core's
     * `COVERAGE_VERSION`): absent on a row from before B01-8d-2, whose footprint then claims none of
     * them. The next refresh (any write, or the drift repair within about seven days) stamps it, and
     * the count deltas add the row's coverage keys once.
     */
    coverageV: v.optional(v.number()),
    /** A moderator's last action on the body, its bays, landmarks or put-ins. */
    changedAt: v.optional(v.number()),
    changedAsc: v.number(),
    changedDesc: v.number(),
    refreshedAt: v.number(),
  })
    .index('by_body', ['waterBodyId', 'scope'])
    // The season turning: an earlier season's rows that still count reports (required numbers).
    .index('by_reports_season', ['reportsSeason', 'reports'])
    // The drift repair: the rows refreshed longest ago.
    .index('by_refreshed_at', ['refreshedAt'])
    // All bodies, by each column (ties by name).
    .index('by_scope_name', ['scope', 'nameKey'])
    .index('by_scope_class', ['scope', 'classKey', 'nameKey'])
    .index('by_scope_state', ['scope', 'statesKey', 'nameKey'])
    .index('by_scope_area_asc', ['scope', 'areaAsc', 'nameKey'])
    .index('by_scope_area_desc', ['scope', 'areaDesc', 'nameKey'])
    .index('by_scope_complete', ['scope', 'completeHave', 'nameKey'])
    .index('by_scope_asks', ['scope', 'asks', 'nameKey'])
    .index('by_scope_reports', ['scope', 'reports', 'nameKey'])
    .index('by_scope_changed_asc', ['scope', 'changedAsc', 'nameKey'])
    .index('by_scope_changed_desc', ['scope', 'changedDesc', 'nameKey'])
    // One standing lane, by each column.
    .index('by_scope_lane_name', ['scope', 'lane', 'nameKey'])
    .index('by_scope_lane_class', ['scope', 'lane', 'classKey', 'nameKey'])
    .index('by_scope_lane_state', ['scope', 'lane', 'statesKey', 'nameKey'])
    .index('by_scope_lane_area_asc', ['scope', 'lane', 'areaAsc', 'nameKey'])
    .index('by_scope_lane_area_desc', ['scope', 'lane', 'areaDesc', 'nameKey'])
    .index('by_scope_lane_complete', ['scope', 'lane', 'completeHave', 'nameKey'])
    .index('by_scope_lane_asks', ['scope', 'lane', 'asks', 'nameKey'])
    .index('by_scope_lane_reports', ['scope', 'lane', 'reports', 'nameKey'])
    .index('by_scope_lane_changed_asc', ['scope', 'lane', 'changedAsc', 'nameKey'])
    .index('by_scope_lane_changed_desc', ['scope', 'lane', 'changedDesc', 'nameKey'])
    .searchIndex('search_text', { searchField: 'searchText', filterFields: ['scope', 'lane'] })
    .searchIndex('search_place', { searchField: 'placeText', filterFields: ['scope', 'lane'] })
    .searchIndex('search_county', { searchField: 'countyText', filterFields: ['scope', 'lane'] }),

  /**
   * **Each listed body's folded name keys, by state** (B01-7c, D325 amended): one row per key a body
   * goes by (its shown name, every claim and alias, through core's `mentionKey`, the key the email
   * counts are stored under) and state it touches. The namesake read behind the Names lane's email
   * facts asks it by (key, state): another body here means the emails can't tell which one they mean.
   * Written only by `lib/bodyNameKeys.ts`' `syncBodyNameKeys`, from the library row its one writer
   * (`rebuildBodyLibrary`) builds, so the keys follow every name, alias, state and standing the
   * library does. A removed, rejected, merged-away or deleted body carries none.
   */
  bodyNameKeys: defineTable({
    key: v.string(),
    state: v.string(),
    waterBodyId: v.id('waterBodies'),
  })
    .index('by_key_state', ['key', 'state'])
    .index('by_body', ['waterBodyId']),

  /**
   * **The library's counts** — a lane's total, the corpus, the state tabs and every facet option, per
   * lane (`all` and each standing lane) and scope. Moved only by the library row's writer, by the
   * difference between a row's old and new options in the same transaction (`countDeltas`), so each
   * count is the tally of the rows by construction. About a thousand rows.
   */
  bodyLibraryCounts: defineTable({
    lane: v.string(),
    scope: v.string(),
    key: v.string(),
    count: v.number(),
  })
    .index('by_lane_scope_key', ['lane', 'scope', 'key'])
    // A lane's state tabs: every scope's total.
    .index('by_lane_key_scope', ['lane', 'key', 'scope']),

  // ── B01-3b: which bodies an audit row concerns ──
  /**
   * **One row per (audit row, body it concerns)** — written by `writeAudit` with the resolver the
   * library refresh uses (`bodiesOfTarget`): the body itself, or the body a bay, landmark, put-in,
   * feature, request, place name or flag belongs to, or every body a lot serves; and (Bo44) the body
   * of a hazard, pattern, Report, comment, photo or access alert, or of a Post's members, the one the
   * row recorded first. A link table rather
   * than a field on the audit row because a lot's row concerns every body it serves, and an array
   * can't be indexed. A body's History is then one indexed range per body in its merge chain.
   * `self` is a row on the body itself (its own `waterbody` target).
   */
  auditBodyLinks: defineTable({
    actionId: v.id('moderationActions'),
    waterBodyId: v.id('waterBodies'),
    action: literals(MODERATION_ACTIONS),
    self: v.boolean(),
    createdAt: v.number(),
    /**
     * Who wrote the row (History's *Who* filter, B01): the actor's profile, or `machine` for a row no
     * person wrote. Optional while `auditLinks:backfillActors` fills the links written before it; a
     * link without it is in no actor's range (`by_body_actor_time` starts past `undefined`).
     */
    actor: v.optional(v.union(v.id('profiles'), v.literal('machine'))),
    /** The row's target kind (History's *What* filter: a bay removed is Places, a lot Access). */
    targetType: v.optional(literals(MODERATION_TARGET_TYPES)),
  })
    .index('by_action', ['actionId'])
    .index('by_body_time', ['waterBodyId', 'createdAt'])
    .index('by_body_action_time', ['waterBodyId', 'action', 'createdAt'])
    .index('by_body_self_time', ['waterBodyId', 'self', 'createdAt'])
    // A verb among the body's own rows — `bodyOnly` with `action`, in the index, never a filter.
    .index('by_body_self_action_time', ['waterBodyId', 'self', 'action', 'createdAt'])
    // One actor's rows on the body, by time (History's *Who* filter), and the actors themselves (a
    // skip scan over the actor key).
    .index('by_body_actor_time', ['waterBodyId', 'actor', 'createdAt']),

  // ── B01-3b: a body's geometry facts, computed at the write ──
  /**
   * **A body's touching bodies and the places it lies in**, computed by the `bodyGeo` jobs (in an
   * action, where geometry whose cost grows with an outline has room) and stored, so the console's
   * reads do no geometry. `staleAt` marks a body owed a recompute (its outline, or a neighbor's
   * relation, moved); `computedAt` absent is "not computed" — the reads say `null`, never "none".
   * `stamp` is the outline the answer was computed for. The attempt fields are `lib/attempts.ts`'s.
   */
  bodyGeoFacts: defineTable({
    waterBodyId: v.id('waterBodies'),
    staleAt: v.optional(v.number()),
    computedAt: v.optional(v.number()),
    stamp: v.optional(v.string()),
    /** The touching bodies, each with its name and a simplified outer ring. */
    neighbors: v.optional(
      v.array(
        v.object({
          waterBodyId: v.id('waterBodies'),
          name: v.string(),
          ring: v.array(v.array(v.number())),
          /** The neighbor's outline stamp the ring was cut from (`outlineStamp`). */
          stamp: v.optional(v.string()),
        }),
      ),
    ),
    /** More candidates than were tested, or the box past its tile bound. */
    neighborsCapped: v.optional(v.boolean()),
    towns: v.optional(v.array(v.string())),
    /** Each town's state, in `towns`' order (B01-3c); absent on a row computed before it existed. */
    townStates: v.optional(v.array(v.string())),
    /** Each town's boundary, in `towns`' order (B01-3c) — for its drawn outline. */
    townIds: v.optional(v.array(v.id('adminAreas'))),
    /**
     * The towns keyed by their boundary (B01-3l; on name and state before it, B01-3d) — a border
     * lake's Franklin, VT and Franklin, NH are two, and so are Plattsburgh the town and the city.
     * `towns` stays keyed on the name alone for the pages that read it; every town list reads this.
     */
    townEntries: v.optional(
      v.array(
        v.object({
          name: v.string(),
          state: v.string(),
          id: v.id('adminAreas'),
          /** The town's kind ("city"), only when another subdivision of its state shares its name. */
          kind: v.optional(v.string()),
          /**
           * Its county ("Clinton County"), only when another subdivision of its state shares its name
           * *and* its kind (B01-3m): the county its boundary key names, as loaded.
           */
          inCounty: v.optional(v.string()),
        }),
      ),
    ),
    /**
     * **A moderator's pinned towns** (B01-3g), kept apart from the computed ones — rebuilt in the same
     * transaction as every write of the pins (`lib/bodyGeo.ts` `refreshPinnedFacts`) and by each
     * recompute, so the readers (`placesOf`, which merges them in) never show the pins as they were.
     */
    pinnedTowns: v.optional(
      v.array(
        v.object({
          key: v.string(),
          name: v.string(),
          state: v.string(),
          id: v.id('adminAreas'),
          county: v.optional(v.string()),
          /** The town's kind ("city"), only when another subdivision of its state shares its name. */
          kind: v.optional(v.string()),
          /**
           * Its county ("Clinton County"), only when another subdivision of its state shares its name
           * *and* its kind (B01-3m): the county its boundary key names, as loaded.
           */
          inCounty: v.optional(v.string()),
        }),
      ),
    ),
    /** Keys a moderator pinned that name no loaded town now — shown, never silently dropped. */
    pinnedMissing: v.optional(v.array(v.string())),
    counties: v.optional(v.array(v.string())),
    states: v.optional(v.array(v.string())),
    attempts: v.optional(v.number()),
    errorClass: v.optional(v.string()),
    parkedAt: v.optional(v.number()),
    retriedAt: v.optional(v.number()),
    /** The newest places-layer mark (`geoInputMarks`) the places were computed under. */
    areasAt: v.optional(v.number()),
    /**
     * The rule the places were computed by (`lib/bodyGeo.ts` `PLACES_RULE`, D266): absent on a row
     * whose places were read at sampled points, which no read shows as the answer.
     */
    placesRule: v.optional(v.number()),
    /** When the drift repair last checked this row's inputs against the stored answer. */
    checkedAt: v.optional(v.number()),
    /**
     * The marking rules the row was computed under (`lib/geoMarks.ts`): `MARKS_RULE_GEO` for the
     * search over the geo index, the only one since the narrow (Ma213). Anything less — `MARKS_RULE`
     * (D364, over the map's cells) or absent (before D364) — was computed by the deleted search, and
     * the drift repair treats it as behind.
     */
    marksV: v.optional(v.number()),
  })
    .index('by_body', ['waterBodyId'])
    // The drift repair: the rows checked longest ago — never-checked rows (absent) first, on purpose.
    .index('by_checked', ['checkedAt'])
    // The work: unparked bodies owed a recompute, oldest first (`eq(undefined)` then `gt(0)`).
    .index('by_parked_stale', ['parkedAt', 'staleAt'])
    // The daily retry: parked bodies, least recently tried first (`gt(0)`).
    .index('by_parked', ['parkedAt']),

  /**
   * **Who holds a copy of whose outline** (B01-3b): one row per (body, touching body it stored), with
   * the stamp of the outline its ring was cut from — so when an outline's stamp changes, every body
   * that stored it is found by index and marked stale (`bodyGeo.store`), and the drift repair can tell
   * a held copy that is behind. Written only by `bodyGeo.store`, at most twelve per body.
   */
  bodyGeoLinks: defineTable({
    waterBodyId: v.id('waterBodies'),
    neighborId: v.id('waterBodies'),
    neighborStamp: v.string(),
  })
    .index('by_holder', ['waterBodyId'])
    .index('by_neighbor', ['neighborId']),

  /**
   * **Where geometry's two slow nets are** (B01-8i, Machinery › Geometry): one row a walk, each
   * written by its own cron alone, so a count kept here has one writer and no contention.
   *
   * - `drift` — `bodyGeo.repairDrift`'s lap: when this lap began (`lapStartedAt`), the rows checked in
   *   it (`lapChecked`), and the last whole lap's rows and length (`lastLapRows`, `lastLapMs`). A lap
   *   ends when the tick reads a row checked since the lap began (the walk has come round).
   * - `missing` — `bodyGeoMissing.repairMissing`'s last walk: its tick (`walkStartedAt`), its pages, rows
   *   checked, bodies found missing and probes failed so far (`done` once its last page ran), and the
   *   last walk that found any (`lastFoundAt`, `lastFound`). `stopped` (B07 §2.3): the walk was cut
   *   short because this deployment no longer writes the shared data — never `done`, never under way;
   *   cleared by the next walk's first page.
   *
   * New in B01-8i, widen-only: the rows appear on each cron's next tick; nothing to backfill.
   * `stopped` is B07's, widen-only too: absent reads as not stopped.
   */
  geometryWalks: defineTable({
    kind: v.union(v.literal('drift'), v.literal('missing')),
    lapStartedAt: v.optional(v.number()),
    lapChecked: v.optional(v.number()),
    lastLapRows: v.optional(v.number()),
    lastLapMs: v.optional(v.number()),
    walkStartedAt: v.optional(v.number()),
    pages: v.optional(v.number()),
    checked: v.optional(v.number()),
    missing: v.optional(v.number()),
    failed: v.optional(v.number()),
    done: v.optional(v.boolean()),
    stopped: v.optional(v.boolean()),
    lastFoundAt: v.optional(v.number()),
    lastFound: v.optional(v.number()),
    updatedAt: v.number(),
  }).index('by_kind', ['kind']),

  /**
   * **Dev's refreshes from production** (B07 §5): one row per press of the console's Refresh, written
   * by `devRefresh.ts` alone — the press inserts it `requested`, and the GitHub workflow it starts
   * moves it through its steps with dev's deploy key, recording each refreshed table's count before
   * and after (counts and table names only; the repository's logs are public). Dev only: every
   * function that writes it refuses on any other tier, so production never holds a row. Never
   * copied (a leave table): each deployment's own record.
   */
  devRefreshRuns: defineTable({
    requestedBy: v.id('profiles'),
    requestedAt: v.number(),
    state: literals(DEV_REFRESH_STATES),
    /** The step running, or the one it stopped on; absent until the workflow begins. */
    step: v.optional(literals(DEV_REFRESH_STEPS)),
    /** Every write moves it: a running row silent past `RUN_SILENT_MS` is taken as lost. */
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
    /** The workflow run on GitHub (public, as the repository is). */
    githubRunUrl: v.optional(v.string()),
    /**
     * The refresh set's tables, sorted, each with dev's count before, the rows production's copy
     * wrote (`imported`), and dev's count after the import (dev's own jobs can move it from
     * `imported` in the seconds between).
     */
    tables: v.array(
      v.object({
        table: v.string(),
        before: v.optional(v.number()),
        imported: v.optional(v.number()),
        after: v.optional(v.number()),
      }),
    ),
    /**
     * Read with the count after (`devRefresh.counts`): the tables that moved since the import that
     * dev's own jobs write, and every difference they don't explain (the run needs a look at
     * those). Table names only.
     */
    devJobs: v.optional(v.array(v.string())),
    unexplained: v.optional(v.array(v.string())),
    /** Whether the Inbox's sample work was filed again afterwards. */
    seed: v.optional(literals(DEV_REFRESH_SEED)),
    /**
     * Why GitHub didn't take the start, when it said: `token`, it turned the dispatch token down
     * (HTTP 401 or 403: lapsed, revoked, or without its permission). The page keeps the token's
     * renewal steps up while the newest run says so. Never the token, nor GitHub's answer.
     */
    refusal: v.optional(v.literal('token')),
  })
    .index('by_requested', ['requestedAt'])
    // The banner's "last refreshed": the newest succeeded run. A finished row always has `finishedAt`.
    .index('by_state_finished', ['state', 'finishedAt']),

  /**
   * **When an input of the geometry facts outside the bodies changed** (B01-3b) — today the places
   * layer (`adminAreas`): one row per load batch, inserted and never read in the write, so parallel
   * loads never contend. The newest `at` is the bar a body's `areasAt` is checked against.
   */
  geoInputMarks: defineTable({
    input: v.literal('adminAreas'),
    at: v.number(),
  }).index('by_input_at', ['input', 'at']),

  /**
   * **Bodies to mark by where a change happened** (D364) — written by a boundary change
   * (`adminAreas`) and by a body's candidate change (`syncWaterBodyCells`), drained by one walker
   * (`geoWalk.drainMarks`) that marks the bodies whose box meets a box here (`all`: every one; the
   * narrow, Ma213, folded the old `capped` scope into it), the bodies near every town sharing a changed
   * town's name (`namesakes`), and the bodies pinning a changed town (`pins`, by key; `pinCounties`,
   * by county prefix). Writers only insert `queued` rows, so they never contend; the walker folds
   * queued rows into one `active` row (`seenAt` its first read, overlapping boxes merged) and walks it
   * a page at a time under a lease (`chain`, `chainUntil`) so two runs never redo each other's work.
   * Small and short-lived: a row is deleted when walked.
   */
  bodyGeoMarkQueue: defineTable({
    /** `parked`: a walk that failed three times at its smallest page, out of the walker's way. */
    stage: literals(['queued', 'active', 'parked'] as const),
    at: v.number(),
    all: v.array(markBoxV),
    namesakes: v.array(namesakeV),
    pins: v.array(v.string()),
    pinCounties: v.array(v.string()),
    /** When the walker first read the change: a body marked since needs no second mark for it. */
    seenAt: v.optional(v.number()),
    /** Where the walk is: its phase, the item in it, and the cell (rung, place) or page within it. */
    step: v.optional(
      v.object({
        phase: literals(['namesakes', 'pins', 'boxes'] as const),
        index: v.number(),
        z: v.optional(v.number()),
        i: v.optional(v.number()),
        page: v.optional(v.string()),
      }),
    ),
    /** The run holding the walk, and until when (a run that died lets another take over). */
    chain: v.optional(v.string()),
    chainUntil: v.optional(v.number()),
    /**
     * Which index the walk found bodies in, while there were two (`geo` or the map's `cells`). Since
     * the narrow (Ma213) only `geo` remains, and nothing writes or reads it: a row folded before the
     * narrowed schema may still carry it, and every row is deleted when walked.
     */
    source: v.optional(v.literal('geo')),
    /** The walk's page, as a fraction of a full one: halved by each failure, doubled by each success. */
    pageScale: v.optional(v.number()),
    /** Its failures in a row at the smallest page, and the last one's class (`lib/attempts.ts`). */
    attempts: v.optional(v.number()),
    errorClass: v.optional(v.string()),
    /** When it was parked — or, once the daily retry has tried it, when that last tried it. */
    parkedAt: v.optional(v.number()),
    retriedAt: v.optional(v.number()),
  })
    .index('by_stage_at', ['stage', 'at'])
    // The daily retry's order: the walk parked longest first (a failure re-stamps `parkedAt`).
    .index('by_stage_parked', ['stage', 'parkedAt']),

  /**
   * **Which bodies pin which town** (D364) — one row a key in a body's facts' pinned half
   * (`pinnedTowns`, `pinnedMissing`), so a boundary change finds the bodies pinning it by key or by
   * county prefix: a pinned town is read by key, however far from the body. Written only by
   * `lib/geoMarks.ts` `syncGeoPins`, wherever the pinned half is (`bodyGeo.store`,
   * `refreshPinnedFacts`).
   */
  bodyGeoPins: defineTable({
    waterBodyId: v.id('waterBodies'),
    key: v.string(),
  })
    .index('by_key', ['key'])
    .index('by_body', ['waterBodyId']),

  /**
   * **Bodies whose library row is owed a refresh** — queued by the machine's bulk writes that leave
   * no audit row (the imports, the enrichment loads, the prunes) and by a refresh that failed,
   * drained by the minute cron. One row per body; a moderator's write never waits on it.
   */
  bodyLibraryQueue: defineTable({
    waterBodyId: v.id('waterBodies'),
    queuedAt: v.number(),
    /** Refreshes that failed; the entry goes to the back of the queue after each. */
    attempts: v.optional(v.number()),
    /** The last failure's error class (`ConvexError`, `TypeError`…) — never its message. */
    lastErrorClass: v.optional(v.string()),
    /** A moderator's *Changed* the refresh owes, carried until it lands (a body with no rows yet). */
    changedAt: v.optional(v.number()),
    /**
     * Parked after the last allowed attempt: the drain, the drift repair and the season turning skip
     * it until the body is next written through the audit path, or `bodyLibrary:retryParked`
     * releases it. The daily retry (`recurringJobs.retryParkedDaily`) tries it in place once a day
     * and, failing, re-stamps this as when it last tried — so it stays parked, at the back.
     */
    parkedAt: v.optional(v.number()),
  })
    .index('by_body', ['waterBodyId'])
    // The drain: `eq('parkedAt', undefined)` — the waiting entries, oldest first. The parked read:
    // `gt('parkedAt', 0)`, a lower bound past the unparked majority.
    .index('by_parked_queued', ['parkedAt', 'queuedAt']),

  /**
   * **One Inbox item per question a person filed** (B01-5): a flag target in a lane, a body's access
   * reports, an ask and its siblings, a drawn body, a ticket. Written only by `lib/inboxItems.ts`;
   * the list, the lanes' counts and the colleague lock (D283) read it.
   */
  inboxItems: defineTable({
    key: v.string(),
    kind: literals(INBOX_ITEM_KINDS),
    lane: literals(INBOX_LANES),
    laneOrder: v.number(),
    facet: v.string(),
    status: literals(INBOX_ITEM_STATUSES),
    rankKey: v.number(),
    filedAt: v.number(),
    lastActivityAt: v.number(),
    memberCount: v.number(),
    // How many people a flag's item has heard from, where that is fewer than its flags: one person may
    // flag one thing for several reasons (D645). Absent: as many as `memberCount`, and every item stored
    // before the field, which shows what it always did. One of those that holds a person twice (theirs
    // closed, then filed again) is put right by the drift repair. A flag the app filed counts as one.
    filers: v.optional(v.number()),
    waterBodyId: v.optional(v.id('waterBodies')),
    subjectUserId: v.optional(v.id('profiles')),
    decidedAt: v.optional(v.number()),
    decidedByUserId: v.optional(v.id('profiles')),
    decision: v.optional(literals(INBOX_DECISIONS)),
    decisionActionId: v.optional(v.id('moderationActions')),
    // Its latest reopen (B06): when a decided item opened again (`reopenedAt`, the reconcile's clock)
    // and the decision instant that reopen cleared (`priorDecidedAt`) — written together by the one
    // writer (`lib/inboxItems`' refresh), on a ticket's item only, and kept through a later decision.
    // So a reader can tell an item's open spans, `[filedAt, priorDecidedAt)` and
    // `[reopenedAt, decidedAt)`, where `decidedAt` alone (cleared by the reopen) made it read as open
    // since it was filed: the support queue's daily depth reads them (`lib/supportItems.ticketItemOpenDuring`). No other lane
    // has a reader, and an undo there (an unmerge) must leave its items as they were before. Absent:
    // never reopened since the fields existed — an item reopened before them reads as before.
    reopenedAt: v.optional(v.number()),
    priorDecidedAt: v.optional(v.number()),
    // An open ticket's item that waits on staff (B06, `lib/supportWaiting`): from its source's facts,
    // written with them by the refresh, and the `waiting:support` count moves with it. Absent: not
    // waiting, decided, or not a ticket. No index: counted, never listed by it.
    waiting: v.optional(v.literal(true)),
    refreshedAt: v.number(),
  })
    .index('by_key', ['key', 'status'])
    .index('by_status_lane_rank', ['status', 'laneOrder', 'rankKey'])
    .index('by_status_lane_facet_rank', ['status', 'laneOrder', 'facet', 'rankKey'])
    .index('by_status_decided', ['status', 'decidedAt'])
    .index('by_lane_status_decided', ['laneOrder', 'status', 'decidedAt'])
    // `eq` on the optional field only, never a bare range (an index on an optional field is not sparse).
    .index('by_body_status', ['waterBodyId', 'status', 'filedAt'])
    .index('by_subject_status', ['subjectUserId', 'status', 'filedAt'])
    // The flags about one person apart from what they filed themselves (D688).
    .index('by_subject_kind_status', ['subjectUserId', 'kind', 'status'])
    .index('by_refreshed_at', ['status', 'refreshedAt']),

  /** The source rows an Inbox item holds, and which decision closed each (an undo reopens them). */
  inboxItemMembers: defineTable({
    itemId: v.id('inboxItems'),
    sourceTable: literals(INBOX_SOURCE_TABLES),
    sourceId: v.string(),
    /** Who filed it (D289); absent for a member no person filed (an auto flag). */
    filedByUserId: v.optional(v.id('profiles')),
    status: literals(INBOX_MEMBER_STATUSES),
    closedByActionId: v.optional(v.id('moderationActions')),
    filedAt: v.number(),
  })
    .index('by_item_status', ['itemId', 'status', 'filedAt'])
    .index('by_source', ['sourceTable', 'sourceId'])
    // A person's members of one item, by status: "filed any" on the prefix, "has an open one" exactly —
    // never the first few of their members, which closed ones can fill (PR #170).
    .index('by_item_filer', ['itemId', 'filedByUserId', 'status'])
    // A person's open filings of one kind, from small rows: a decision's own-filing check reads the
    // actor's open ask members here and compares the drain's reach by item key (D289, PR #170).
    .index('by_filer_source_status', ['filedByUserId', 'sourceTable', 'status'])
    // A decision's members one person filed: the undo's own-filing check, one point read (PR #170).
    .index('by_closed_filer', ['closedByActionId', 'filedByUserId'])
    // `eq` only.
    .index('by_closed_by', ['closedByActionId']),

  /** The Inbox's counts, moved with the items by their one writer: `open:<lane>`, `open:<lane>:<facet>`, `decided`. */
  inboxCounts: defineTable({
    key: v.string(),
    count: v.number(),
  }).index('by_key', ['key']),

  /** Where the Inbox's chained jobs stand: the backfill, the drift repair, the seed's clear. */
  inboxJobRuns: defineTable({
    job: literals(['backfill', 'repair', 'seedClear'] as const),
    phase: v.string(),
    cursor: v.union(v.string(), v.null()),
    done: v.boolean(),
    startedAt: v.number(),
    updatedAt: v.number(),
    // The drift repair's full sweep (`inboxItems:repairAll`) totals what it did so far:
    // items examined, things fixed, drift found by kind, items whose repair failed (Machinery has
    // each failure in `jobFailures`). Absent on the backfill's and the clear's rows.
    examined: v.optional(v.number()),
    fixed: v.optional(v.number()),
    changed: v.optional(v.record(v.string(), v.number())),
    failures: v.optional(v.number()),
  }).index('by_job', ['job']),

  /**
   * One Corpus task per question a machine raised about a body (B01-7). A `reason` task is one intake
   * reason on one body; a `pair` task (B01-7b, D320) is two bodies that may be one, filed under the
   * lesser id with the greater as `pairedWaterBodyId`; a `refit` task (B01-7c, D324) is one chord bay
   * under re-fit review, filed under the bay's lake with the bay as its subject. Written only by
   * `lib/corpusTasks.ts`; `corpusTaskWriters.test.ts` holds every writer of its sources to it.
   *
   * `lane` is any lane but Place names (`CORPUS_TASK_ROW_LANES`, GR23): a place name is its own row
   * in `corpusPlaceNames`, and the deployment refuses a task in its lane — nor Known features (B01-7d,
   * GR44), a record in `bodyFeatures`. A `pattern` or `candidate` task (B01-7d, GR35) is a season's
   * Pre-Season Pass's: filed by its opening, moved after it only by the pass's own sync.
   */
  corpusTasks: defineTable({
    /**
     * `reason:<reason>:<bodyId>`, `dup:<lesser id>:<greater id>` for a pair, `refit:<subAreaId>`, or
     * a pass task's `pattern:<season>:<recurrenceId>` / `candidate:<season>:<hazardId>` (B01-7d);
     * one open task per key.
     */
    key: v.string(),
    kind: literals(CORPUS_TASK_KINDS),
    lane: literals(CORPUS_TASK_ROW_LANES),
    /** The lane's tab it sits in (`CORPUS_TASK_FACETS[lane]`); never `all`. */
    facet: v.string(),
    status: literals(CORPUS_TASK_STATUSES),
    /** Smaller first: an intake task's is its body's `displayScore`, negated. */
    rankKey: v.number(),
    filedAt: v.number(),
    waterBodyId: v.id('waterBodies'),
    /** A pair task's second body (the greater id); absent on every other kind. */
    pairedWaterBodyId: v.optional(v.id('waterBodies')),
    /**
     * What the task is about, as its kind names it: the body's id, a pair's key, a re-fit's bay, a
     * pass task's pattern (`hazardRecurrence`) or pin (`hazards`).
     */
    subjectId: v.string(),
    /** A pass task's season (`pattern`, `candidate`; B01-7d, GR35); absent on every other kind. */
    season: v.optional(v.number()),
    /**
     * A pass task's link at the opening (B01-7d, GR37), a snapshot: a candidate's pattern holding its
     * pin, or a pattern's first candidate. Absent when none, and on every other kind.
     */
    linkedSubjectId: v.optional(v.string()),
    /** Set with `status: 'decided'`: a person decided it. */
    decidedAt: v.optional(v.number()),
    decidedByUserId: v.optional(v.id('profiles')),
    decision: v.optional(literals(CORPUS_TASK_DECISIONS)),
    decisionActionId: v.optional(v.id('moderationActions')),
    /** Set with `status: 'left'`: the question went away with no decision. */
    leftAt: v.optional(v.number()),
    leftBecause: v.optional(literals(CORPUS_TASK_LEFT_REASONS)),
    /**
     * What a lane's search finds the task by: its body's library search text (both names, every
     * other, its ids), kept by the one writer with the tab — refreshed by every sync while open, and
     * as the body stands when decided. Absent on a task filed before it, until the drift repair's
     * sync refreshes it; the search index doesn't see such a row.
     */
    searchText: v.optional(v.string()),
    refreshedAt: v.number(),
  })
    // A lane's search, within the lane and its tab: `eq` on lane and status, and on the facet for a
    // tab.
    .searchIndex('search_text', {
      searchField: 'searchText',
      filterFields: ['lane', 'status', 'facet'],
    })
    .index('by_key', ['key', 'status'])
    .index('by_status_lane_rank', ['status', 'lane', 'rankKey'])
    .index('by_status_lane_facet_rank', ['status', 'lane', 'facet', 'rankKey'])
    // The decided tab, newest first: `eq` on lane and status, so the open rows (no `decidedAt`)
    // are never in the range.
    .index('by_lane_status_decided', ['lane', 'status', 'decidedAt'])
    // A body's tasks (the Body console's *what is asked of this lake*, a search by id): `eq` on the body.
    .index('by_body_status', ['waterBodyId', 'status', 'filedAt'])
    // A body's sync reads its own kinds (B01-7c, GR19): one `eq` range per kind it owns (`reason`,
    // `pair`), so no number of re-fits on a lake can push its intake tasks past the sync's read.
    // `eq` on all three, never a range: nothing here is optional, but a range would read past a kind.
    .index('by_body_kind_status', ['waterBodyId', 'kind', 'status'])
    // A pair task's tasks by its second body (B01-7b), so a body's open tasks are read through both
    // indexes. `eq` only: the field is optional, so the index is not sparse.
    .index('by_paired_body_status', ['pairedWaterBodyId', 'status', 'filedAt'])
    // The undo's way back to a task. `eq` only: the field is optional and the index not sparse.
    .index('by_decision_action', ['decisionActionId'])
    // The drift repair's walk over open tasks, oldest refresh first.
    .index('by_refreshed_at', ['status', 'refreshedAt'])
    // A season's pass tasks by lane and status, decided newest first (B01-7d): the ending of an old
    // pass's open tasks (D328). `eq` on `season` always: the field is optional, so the index is not
    // sparse, and every non-pass task sorts under `undefined`.
    .index('by_season_lane_status', ['season', 'lane', 'status', 'decidedAt'])
    // The same, by what was decided (B01-7d): Promotion candidates' *Promoted* and *Left hidden* tabs
    // and their counts, each `eq` on the season, lane, status and decision — exact to the cap, where
    // reading the season's decided tasks and filtering let one decision's rows hide the other's.
    .index('by_season_lane_decision', ['season', 'lane', 'status', 'decision', 'decidedAt']),

  /** The Corpus tasks' counts, moved with the tasks by their one writer: `open:<lane>`, `open:<lane>:<facet>`. 7b–7d add theirs. */
  corpusTaskCounts: defineTable({
    key: v.string(),
    count: v.number(),
  }).index('by_key', ['key']),

  /**
   * Where the Corpus tasks' chained jobs stand: the backfill and the drift repair; from B01-7b the
   * partner backfill (`stampPartners`) and the orphan bays' measure (`measureBays`); from B01-7c the
   * re-fits' backfill (`refitBackfill`), Place names' count (`placeNameCount`) and the bodies' name
   * keys (`nameKeys`).
   */
  corpusTaskJobRuns: defineTable({
    job: literals([
      'backfill',
      'repair',
      'stampPartners',
      'measureBays',
      'refitBackfill',
      'placeNameCount',
      'nameKeys',
    ] as const),
    phase: v.string(),
    cursor: v.union(v.string(), v.null()),
    done: v.boolean(),
    startedAt: v.number(),
    updatedAt: v.number(),
  }).index('by_job', ['job']),

  /**
   * **The email mention counts** (B01-7c, GR27, D325): one row per spelling key, parent key, state and
   * winter — counts only, never a message's text, a sender, an id or a date finer than the winter
   * (L5a). Written only by `mentionCounts:importBatch` from the loader's aggregate
   * (`scripts/etl load-mentions`, a derived run by hand, never a campaign pass, GR29) and pruned by
   * `mentionCounts:pruneLoad`. Tied to a body only at read, and only when the spelling names one body
   * in its state. A count is never `reviewEvidence`: no load re-asks a settled name (D306).
   */
  mentionCounts: defineTable({
    /** `mentionKey(spelling)` (core). */
    spellingKey: v.string(),
    /** The spelling as most often written. */
    spelling: v.string(),
    /** `mentionKey(parent body's name)`; `''` for none, or the body itself. */
    parentKey: v.string(),
    state: v.string(),
    /** The July the winter starts in: `2025` is 2025–26. */
    winter: v.number(),
    messages: v.number(),
    /**
     * The load that wrote it. Each load writes rows of its own beside the published one's, the reads
     * count only the published load's (`mentionLoads`), and a load's prune deletes the others once it
     * is published — so an interrupted load never mixes with the one on show.
     */
    loadId: v.string(),
  })
    // A spelling's rows in one load, by parent, state and winter: `eq` from the left.
    .index('by_key', ['spellingKey', 'parentKey', 'state', 'loadId', 'winter'])
    // The prune's walk over a load's rows: `eq` on the load.
    .index('by_load', ['loadId']),

  /**
   * **The mention loads published** (B01-7c, D325): one row per load whose every batch landed, written
   * by `mentionCounts:publishLoad` before its prune — the newest is the load the reads count, with the
   * winters it covers. A load not published (stopped or failed partway) is never read.
   */
  mentionLoads: defineTable({
    loadId: v.string(),
    rows: v.number(),
    firstWinter: v.number(),
    lastWinter: v.number(),
    publishedAt: v.number(),
  })
    .index('by_published', ['publishedAt'])
    .index('by_load', ['loadId']),
});
