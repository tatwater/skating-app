/**
 * Reusable Convex validators.
 *
 * `literals()` turns a shared `as const` string tuple (from `@skating/core` or
 * `./enums`) into a Convex union validator while preserving the precise literal
 * types — so the schema stays single-sourced with the domain vocabulary and the
 * generated `DataModel` keeps exact string-literal field types.
 */

import {
  ACCIDENT_EXITS,
  ACCIDENT_OUTCOMES,
  ACCIDENT_REASONS,
  ACCIDENT_WHO,
  HAZARD_LIFECYCLE_PHASES,
  IMAGE_NOT_KEPT_REASONS,
  KEPT_IMAGE_TYPES,
  SECTORS,
  SNOW_COVERAGES,
  SNOW_DRIFTS,
  SNOW_IMPEDIMENTS,
  THICKNESS_METHODS,
  THICKNESS_SCOPES,
  THICKNESS_UNITS,
  THIN_ICE_COMPANIES,
  THIN_ICE_GEAR,
  THIN_ICE_REACHES,
  WHERE_EXTENTS,
} from '@skating/core';
import { v } from 'convex/values';
import { EMAIL_IMAGE_LANE_TABLES } from './enums';

/**
 * Build a `v.union(v.literal(...))` from a readonly tuple, keeping literal types. One value is
 * allowed (a list that will grow, such as the watch makers).
 */
export function literals<const T extends readonly [string | number, ...(string | number)[]]>(
  values: T,
) {
  return v.union(
    ...(values.map((value) => v.literal(value)) as {
      [K in keyof T]: ReturnType<typeof v.literal<T[K]>>;
    }),
  );
}

/**
 * Build a `v.object` of `{ [key]: boolean }` from a readonly key tuple, keeping the
 * exact keys in the resulting type. Single-sources key sets (e.g. notification prefs)
 * so the schema, defaults, and the tuple can't drift apart.
 */
export function boolFlags<const T extends readonly [string, ...string[]]>(keys: T) {
  return v.object(
    Object.fromEntries(keys.map((key) => [key, v.boolean()])) as {
      [K in T[number]]: ReturnType<typeof v.boolean>;
    },
  );
}

/**
 * Like `boolFlags`, but every key is **optional** — a partial toggle patch (e.g. flipping a single
 * notification pref) that the handler merges onto the stored full object. Keeps the exact keys typed.
 */
export function partialBoolFlags<const T extends readonly [string, ...string[]]>(keys: T) {
  return v.object(
    Object.fromEntries(keys.map((key) => [key, v.optional(v.boolean())])) as {
      [K in T[number]]: ReturnType<typeof v.optional<ReturnType<typeof v.boolean>>>;
    },
  );
}

/**
 * What a client attaches to a support ticket (D35) — the mutation's argument and the stored row, one
 * shape. `route` (a pathname) and `viewport` (`1280x720`) are the Feedback button's (B06), each held
 * to its shape by `support.create` (core's `isSupportRoute` / `isSupportViewport`): a validator can
 * say "a string", not "a pathname".
 */
export const supportContext = v.object({
  appVersion: v.optional(v.string()),
  platform: v.optional(v.string()),
  deviceModel: v.optional(v.string()),
  sentryEventId: v.optional(v.string()), // link to the crash/error (D29)
  route: v.optional(v.string()),
  viewport: v.optional(v.string()),
});

/**
 * **An email attachment that was not kept** (B06): what staff are told arrived, so they can ask for
 * it — core's `DroppedAttachment`, as `droppedAttachments` builds it (the file name cut to
 * `MAX_ATTACHMENT_FILENAME_LENGTH`, the type to `MAX_ATTACHMENT_TYPE_LENGTH`, the size in bytes).
 * A ticket or an inbound message lists at most `MAX_DROPPED_ATTACHMENTS` of them, capped at its
 * writer — since B06-6 counting a message's image candidates, so one that isn't kept always has room
 * (core's `sortAttachments`). `why` is an image's reason it wasn't kept (core's
 * `IMAGE_NOT_KEPT_REASONS`), absent on any other attachment.
 */
export const droppedAttachment = v.object({
  filename: v.string(),
  contentType: v.string(),
  size: v.number(),
  why: v.optional(literals(IMAGE_NOT_KEPT_REASONS)),
});

/**
 * **An email inbox that keeps images** (`lib/enums`' `EMAIL_IMAGE_LANE_TABLES`; `lib/emailImageLanes`): the
 * `lane` every `emailImages` and `emailImageTotals` row carries. A union of each lane's literal, so a
 * lane added to the list joins it, one lane or many (`literals` asks for two at least).
 */
export const emailImageLane = v.union(...EMAIL_IMAGE_LANE_TABLES.map((l) => v.literal(l.lane)));
/** An `emailImages` row's message: a typed id of one lane's message table (`lib/enums`). */
export const emailImageMessageId = v.union(...EMAIL_IMAGE_LANE_TABLES.map((l) => v.id(l.message)));
/** An `emailImages` row's parent (support: its ticket): a typed id of one lane's parent table. */
export const emailImageParentId = v.union(...EMAIL_IMAGE_LANE_TABLES.map((l) => v.id(l.parent)));

/**
 * A photo's capture time as a lane stores it (core's `StoredTakenAt`): the camera's clock as the file
 * wrote it, `YYYY-MM-DDTHH:MM:SS`, and its UTC offset in minutes when known. Checked at the write by
 * core's `takenAtToStore` (the shape, a real date, 1980 or later, at most an hour ahead of now on any
 * clock on Earth).
 */
export const storedTakenAt = v.object({
  local: v.string(),
  offsetMinutes: v.optional(v.number()),
});

/** A photo's position as a lane would store it (core's `StoredPosition`; none does today). */
export const storedPosition = v.object({
  lat: v.number(),
  lon: v.number(),
  altitudeMeters: v.optional(v.number()),
});

/**
 * **An image kept on an inbound message** (B06-6, plan §3.5): its cleaned bytes in file storage, the
 * type its bytes are (never the email's declared one), their size, its name (core's `keptImageName`:
 * cleaned, its extension the type's, at most `MAX_ATTACHMENT_FILENAME_LENGTH`), its picture's size,
 * and the `emailImages` row that kept it — what the staff route is asked for by. Every lane's message
 * carries its kept images in this one shape. A storage id is a key to the bytes: no read serves one
 * (`lib/emailImages.imageFactsOf` leaves it out). Stored as a string, as every stored file ref is:
 * only a function's arguments name `v.id('_storage')`, each one listed with its check
 * (`packages/guards/src/photoDeleters.test.ts`).
 *
 * `width` and `height` are the picture as stored, before the turn its EXIF orientation asks for;
 * `orientation` is that value (1–8, core's `CleanedImage`), added 2026-12-14 and optional: an image
 * kept before it reads as 1, upright as stored (`lib/emailImages.imageFactsOf`).
 *
 * `ordinal` is the image's place among the email's candidates (its row's), so a message lists its
 * kept images in the email's order whichever keep finished first (`lib/emailImages`'
 * `inEmailOrder`). Never served. Optional like `orientation`: an entry without one keeps its place.
 */
export const keptImage = v.object({
  imageId: v.id('emailImages'),
  storageId: v.string(),
  type: literals(KEPT_IMAGE_TYPES),
  bytes: v.number(),
  name: v.string(),
  width: v.number(),
  height: v.number(),
  orientation: v.optional(v.number()),
  ordinal: v.optional(v.number()),
  // The facts a lane keeps of the photo (`lib/emailImageLanes`' `storedFacts`), each optional so a
  // lane turning one on is no migration.
  takenAt: v.optional(storedTakenAt),
  position: v.optional(storedPosition),
});

/** A geographic point. Used for report points, centroids, and tested coords. */
export const latLng = v.object({ lat: v.number(), lng: v.number() });

/**
 * A chord-drawn sub-area's mouth (D201) — the one validator the table and the mutations share, so
 * a field added to the mouth cannot be accepted by one and refused by the other.
 */
export const subAreaMouth = v.object({ a: latLng, b: latLng, side: latLng, sagittaM: v.number() });

// ── The A10 report shapes (D193–D195) ──────────────────────────────────────────────────────────
//
// Each mirrors a `@skating/core` interface (`Where`, `LocatedChip`, `Snow`, the thickness reading)
// and is shared by the schema and the `reports` mutation args, so the stored shape and the accepted
// shape cannot drift. `reportShapes.test.ts` carries the compile-time `Infer` drift checks.

/**
 * The `where` of a located chip or reading (D193): an extent, a bay, a sector, a tap, a few words — composed.
 * Shape only; that at least one part is present, that `head` / `mouth` ride a bay, and that the
 * bay belongs to the body are `validateWhere` (core) and the mutation's checks.
 */
export const where = v.object({
  extent: v.optional(literals(WHERE_EXTENTS)),
  subAreaId: v.optional(v.string()),
  sector: v.optional(literals(SECTORS)),
  point: v.optional(
    v.object({
      coord: latLng,
      radiusMeters: v.number(),
      name: v.optional(v.string()),
      // The landmark the point stands for (D202) — checked against the body at the write.
      landmarkId: v.optional(v.string()),
      // Chosen by name (a chip or the search), not a tap — `WherePoint.byName`.
      byName: v.optional(v.boolean()),
    }),
  ),
  // The place in the author's own words, where they can't put it on the map. A skater's writing, so a purge
  // clears it to `''`: what's left still says the chip was about part of the lake, never the whole.
  words: v.optional(v.string()),
});

/** A located chip: the key, an optional `where`, an optional few words. */
export function locatedChip<const T extends readonly [string, string, ...string[]]>(vocabulary: T) {
  return v.object({
    type: literals(vocabulary),
    where: v.optional(where),
    note: v.optional(v.string()),
  });
}

/**
 * A chip as a client may send it — the bare key or the located object — for mutation *args* only.
 * The schema narrows to the object once the backfill has lifted every row (A10-1); the args stay
 * wide forever, because a phone that has not updated keeps sending strings.
 */
export function chipInput<const T extends readonly [string, string, ...string[]]>(vocabulary: T) {
  return v.union(literals(vocabulary), locatedChip(vocabulary));
}

/** Snow as three facets and a depth (D194). */
export const snow = v.object({
  coverage: v.optional(literals(SNOW_COVERAGES)),
  impediment: v.optional(literals(SNOW_IMPEDIMENTS)),
  drifts: v.optional(literals(SNOW_DRIFTS)),
  depthCm: v.optional(v.number()),
  plowedPath: v.optional(v.boolean()),
});

/** A thickness as its author typed it (D559). The core validator keeps it only while the cm says the same. */
const thicknessAsTyped = v.object({
  unit: literals(THICKNESS_UNITS),
  low: v.string(), // the one figure, or a range's lower end
  high: v.optional(v.string()),
});

/** One thickness reading (D22, widened by D195): a value, a range or a lower bound; pokes; the skater's word. */
export const thicknessReading = v.object({
  valueCm: v.optional(v.number()), // a single reading, OR
  minCm: v.optional(v.number()), // a range — `maxCm` absent ⇒ a lower bound (D195)
  maxCm: v.optional(v.number()),
  asTyped: v.optional(thicknessAsTyped),
  method: literals(THICKNESS_METHODS), // estimated = lower-trust; poke = the count is the reading; told = somebody else's
  pokeCount: v.optional(v.number()), // `poke` only — person- and pole-relative, never cm
  supportable: v.optional(v.boolean()), // the skater's word, never ours (D3)
  where: v.optional(where),
  coord: v.optional(latLng),
  note: v.optional(v.string()),
});

/** The thickness section: readings plus the D195 scope (everywhere I tested / at this spot). */
export const iceThickness = v.object({
  readings: v.array(thicknessReading),
  scope: v.optional(literals(THICKNESS_SCOPES)),
});

/**
 * How the author was out there, asked when a report carries the thin-ice warning and always optional (D502, core's
 * `ThinIceContext`). The core validator drops it from a report without the thin-ice warning.
 */
export const thinIceContext = v.object({
  reach: v.optional(literals(THIN_ICE_REACHES)),
  gear: v.optional(v.array(literals(THIN_ICE_GEAR))),
  company: v.optional(literals(THIN_ICE_COMPANIES)),
});

const accidentAnswers = {
  who: v.array(literals(ACCIDENT_WHO)),
  at: v.optional(v.number()),
  outcome: v.optional(literals(ACCIDENT_OUTCOMES)),
  whyWeak: v.optional(v.array(literals(ACCIDENT_REASONS))),
  whyNote: v.optional(v.string()),
  gotOut: v.optional(v.array(literals(ACCIDENT_EXITS))),
  gotOutNote: v.optional(v.string()),
};

/** Someone went through the ice (D503), as a client sends it: core's `AccidentInput`. */
export const accidentInput = v.object({ ...accidentAnswers, rescue: v.optional(v.string()) });

/**
 * As stored: core's `Accident`. `outcome` is for the author and staff, and leaves every other read
 * (`accidentForReaders`) unless a moderator set `outcomeShown`, which no client can send.
 */
export const accident = v.object({
  ...accidentAnswers,
  rescue: v.optional(v.object({ text: v.string(), updatedAt: v.number() })),
  outcomeShown: v.optional(v.literal(true)),
});

/** Axis-aligned bounding box — the cheap prefilter before precise Turf tests (D5). */
/**
 * One metric's distribution within one state (A06c §1.5) — the 10th–90th percentiles plus the sample
 * that produced them.
 *
 * `count` is not decoration: `decileRankOf` refuses to rank against a block below
 * `MIN_DECILE_SAMPLE`, because deciles over a handful of lakes are noise wearing a distribution's
 * clothes and the failure is silent — a block summarizing eight bodies looks exactly like one
 * summarizing eight thousand.
 */
export const decileBlock = v.object({
  deciles: v.array(v.number()),
  count: v.number(),
});

export const bbox = v.object({
  minLat: v.number(),
  minLng: v.number(),
  maxLat: v.number(),
  maxLng: v.number(),
});

/**
 * A GeoJSON geometry — the shapes we actually store (`Point` / `MultiPoint` /
 * `LineString` / `MultiLineString` / `Polygon` / `MultiPolygon`). The `type` literal
 * discriminates the union even where coordinate nesting coincides (e.g. `MultiPoint`
 * vs `LineString`), so an unknown `type` or wrong nesting depth is rejected at the
 * mutation/DB boundary (D5).
 *
 * This validates *shape*, not geometric validity: a `Position` is `number[]` (Convex
 * can't pin tuple length), and ring closure / winding / min-vertex-count are enforced
 * by the Turf-backed layer in `@skating/core`, not here. `GeometryCollection` is
 * intentionally omitted — it's recursive and unused.
 */
const position = v.array(v.number()); // [lng, lat] (+ optional elevation)
export const geoJson = v.union(
  v.object({ type: v.literal('Point'), coordinates: position }),
  v.object({ type: v.literal('MultiPoint'), coordinates: v.array(position) }),
  v.object({ type: v.literal('LineString'), coordinates: v.array(position) }),
  v.object({ type: v.literal('MultiLineString'), coordinates: v.array(v.array(position)) }),
  v.object({ type: v.literal('Polygon'), coordinates: v.array(v.array(position)) }),
  v.object({ type: v.literal('MultiPolygon'), coordinates: v.array(v.array(v.array(position))) }),
);

/** An outline: `geoJson`'s two areal shapes and nothing else (B01-3x, `waterBodyOutlines`). */
export const outlineGeometry = v.union(
  v.object({ type: v.literal('Polygon'), coordinates: v.array(v.array(position)) }),
  v.object({ type: v.literal('MultiPolygon'), coordinates: v.array(v.array(v.array(position))) }),
);

/**
 * The `PostedAccess` shape from `@skating/core` (A06e) — what a posted sign says about when you may be
 * there. **Keep in sync with the core interface**; a compile-time `Infer` check in `postedAccess.ts`
 * catches drift, the same guard `weatherSinceSummary` carries.
 *
 * Shared here rather than inlined per table because the identical shape hangs off three of them —
 * `waterBodies`, `putIns` and `parkingAreas` — and a rule that validated differently depending on
 * which one it was attached to would be a bug nobody would think to look for.
 *
 * Every field is optional, which is load-bearing rather than lax: "open year-round, daylight only" has
 * no `dateRange`, and "January 1 – March 15, any hour" has no `dailyWindow`. The check that a rule
 * asserts *something* is `postedAccessError`'s, in core, where both clients can run it too.
 */
export const postedAccess = v.object({
  dateRange: v.optional(
    v.object({
      startMonth: v.number(),
      startDay: v.number(),
      endMonth: v.number(),
      endDay: v.number(),
    }),
  ),
  dailyWindow: v.optional(
    v.union(
      v.object({ kind: v.literal('daylight'), offsetMinutes: v.number() }),
      v.object({ kind: v.literal('clock'), openMinute: v.number(), closeMinute: v.number() }),
    ),
  ),
  permitRequired: v.optional(v.boolean()),
  note: v.optional(v.string()),
});

const nullableNumber = v.union(v.number(), v.null());

/**
 * The `WeatherSinceSummary` shape from `@skating/core` (D19/D56), for the `weatherCache` table. **Keep in
 * sync with the core interface** — a compile-time `Infer` check in `weather.ts` catches drift. Nullable
 * fields read `null` only when there is no data (empty window / no timestamps / no gust or depth data).
 */
export const weatherSinceSummary = v.object({
  hours: v.number(),
  peakTempC: nullableNumber,
  minTempC: nullableNumber,
  hoursNearFreezing: v.number(),
  hoursAboveFreezing: v.number(),
  nightsBelowFreezing: nullableNumber,
  hoursOfSun: v.number(),
  totalPrecipMm: v.number(),
  rainMm: v.number(),
  snowfallCm: v.number(),
  maxSnowDepthM: nullableNumber,
  maxWindKph: nullableNumber,
  maxWindGustKph: nullableNumber,
  windRunKm: v.number(),
  freezingDegreeHours: v.number(),
  thawDegreeHours: v.number(),
  insolationWhM2: v.number(),
  longestFreezeRunHours: v.number(),
  freezeThawCycles: v.number(),
});

/**
 * What an actor-triggered queue row re-reads at flush (A08 / D169). One variant per queue kind that
 * settles before sending; the report-audience buckets (`favorite` / `digest` / `great`) carry none —
 * their re-check is the recipient's eligibility, which every row gets. The id lists are what
 * coalescing accumulates inside one settle window ("5 people found this helpful"), and each id is
 * re-verified individually, so a retracted thumb drops out of the count rather than dropping the row.
 *
 * `kind` is repeated from the row on purpose: it is what lets TypeScript narrow the variant, and a
 * Convex validator cannot express "the shape of `trigger` depends on a sibling field".
 */
export const notificationTrigger = v.union(
  v.object({
    kind: v.literal('thumb'),
    targetType: v.union(v.literal('report'), v.literal('hazard')),
    targetId: v.string(),
    actorIds: v.array(v.id('profiles')),
  }),
  v.object({
    kind: v.literal('corroboration'),
    reportId: v.id('reports'),
    byReportIds: v.array(v.id('reports')),
  }),
  v.object({
    kind: v.union(v.literal('comment'), v.literal('reply')),
    reportId: v.id('reports'),
    commentIds: v.array(v.id('comments')),
    actorIds: v.array(v.id('profiles')),
  }),
  v.object({
    kind: v.literal('hazard_lifecycle'),
    hazardId: v.id('hazards'),
    phase: literals(HAZARD_LIFECYCLE_PHASES),
    // The voters whose confirmations moved the phase inside the window — kept so the flush can
    // apply the recipient's block set the way it does for thumbs, not only the enqueue gate.
    actorIds: v.array(v.id('profiles')),
  }),
  v.object({
    kind: v.literal('flag_resolved'),
    flagId: v.id('contentFlags'),
    resolution: v.union(v.literal('actioned'), v.literal('dismissed')),
    // The same person's other flags on the same thing, decided inside the same window (D645): one
    // notice stands for them all, and if the decision above is undone before it goes, for these.
    others: v.optional(
      v.array(
        v.object({
          flagId: v.id('contentFlags'),
          resolution: v.union(v.literal('actioned'), v.literal('dismissed')),
        }),
      ),
    ),
  }),
  v.object({
    kind: v.literal('bounty_request'),
    bountyId: v.id('bounties'),
    waterBodyId: v.id('waterBodies'),
    requesterId: v.id('profiles'),
    // Told because it's within their drive time (D445); absent, they reported there lately.
    near: v.optional(
      v.object({
        band: v.union(v.literal(30), v.literal(60), v.literal(90)),
        from: v.union(v.literal('home'), v.literal('travel')),
      }),
    ),
  }),
  v.object({
    kind: v.literal('bounty_answered'),
    bountyId: v.id('bounties'),
    waterBodyId: v.id('waterBodies'),
    reportIds: v.array(v.id('reports')),
  }),
  v.object({
    kind: v.literal('activity'),
    activityId: v.id('gpsActivities'),
    /** The evening reminder of a watch skate's invitation (B09 §5.1), not the invitation. */
    reminder: v.optional(v.literal(true)),
    /**
     * The reminder's last moment (its hour plus `DELIVERY_INVITE.reminderLateMs`): a queue that
     * flushes it later drops it rather than send an evening ask the next morning.
     */
    sendBy: v.optional(v.number()),
  }),
  /**
   * A moderator decided something this person asked for (D285): an ask (`requestId`, approved or
   * declined) or a body they drew (`waterBodyId`, approved or rejected). Exactly one of the two ids;
   * `actionId` is the decision's own audit row, which the settle re-check holds the row to. No
   * `actorId`: the moderator is not the actor (`closeFlag`'s reasoning), so a block between asker and
   * moderator never swallows an answer. `merged` is a drawing merged into a known body (B01-5d), its
   * `actionId` the merge's `merge_waterbody` row.
   */
  v.object({
    kind: v.literal('request_decided'),
    requestId: v.optional(v.id('waterBodyRequests')),
    waterBodyId: v.optional(v.id('waterBodies')),
    outcome: v.union(
      v.literal('approved'),
      v.literal('declined'),
      v.literal('rejected'),
      v.literal('merged'),
    ),
    actionId: v.id('moderationActions'),
  }),
  /** A moderator retracted this person's live access alert (D285); `actionId` is the retraction's row. */
  v.object({
    kind: v.literal('alert_retracted'),
    accessAlertId: v.id('accessAlerts'),
    actionId: v.id('moderationActions'),
  }),
  /**
   * A moderator hid, removed or brought back this person's reports (the ones of a Post that one press
   * moved together) or a comment of theirs (D689), `at` that instant. No outcome: the settle reads where
   * each stands against what its author was last told, and leaves what moved again since to that decision.
   */
  v.object({
    kind: v.literal('content_moderated'),
    at: v.number(),
    content: v.union(
      v.object({
        type: v.literal('report'),
        ids: v.array(v.id('reports')),
      }),
      v.object({ type: v.literal('comment'), ids: v.array(v.id('comments')) }),
    ),
  }),
);

/**
 * The `ForecastHour` shape from `@skating/core` (A06c §2.5b; the planner's fields since A06h §4), for the
 * `weatherForecastCache` table and `writeForecastCache`'s args — one validator, so the row a
 * mutation accepts and the row the table accepts cannot drift. **Keep in sync with the core
 * interface** — a compile-time `Infer` check in `weather.ts` catches drift. The optional fields are
 * optional so pre-planner rows still validate; the table prunes itself hourly, so they are required
 * in practice within a day of the deploy.
 */
export const forecastHour = v.object({
  startMs: v.number(),
  utcMs: v.optional(v.number()),
  temperatureC: v.number(),
  windSpeedKph: v.number(),
  precipitationMm: v.number(),
  snowfallCm: v.number(),
  rainMm: v.optional(v.number()),
  windGustKph: v.optional(v.number()),
  windDirectionDeg: v.optional(v.number()),
  weatherCode: v.optional(v.number()),
  shortwaveWm2: v.optional(v.number()),
  cloudCoverPct: v.optional(v.number()),
});

/**
 * Where an *Older* page of History starts (B01, History's filters): rows strictly older than this
 * one — earlier, or at the same instant with a smaller id (`@skating/core`'s `HistoryCursor`).
 */
export const historyCursorV = v.object({ at: v.number(), id: v.string() });
