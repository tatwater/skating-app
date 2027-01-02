/**
 * The report write path (D3/D13/D22–D25/D41, reshaped around Posts in A10 / D186).
 *
 * Every Report is written through `createReportRow`, and every Report is born inside a Post
 * through `createPost` — the transactional create that takes its Reports inline, so a Post-less
 * Report can never exist and "a Post requires a Report" holds by construction. `posts.create`
 * exposes it whole; `reports.create` is the one-Report convenience over the same path (both old
 * forms and the offline queue's pre-A10 drafts), kept until the sheet replaces the last form.
 *
 * The validation + normalization contract lives in `@skating/core` `validateReportInput` and is
 * **re-enforced here** at the trust boundary (D37) — the client runs the same check before
 * submit, but the server never trusts it. Two rules are **create-only** and live only here, never
 * in `reports.update`, so nothing already posted becomes uneditable: the minimum set (D189,
 * `minimumSetGaps`) and the freshness window (D199, `freshnessRefusal`).
 *
 * Under `lib/` because both `reports.ts` and `posts.ts` export a mutation over it and neither
 * should import the other.
 */

import {
  accidentToStore,
  CONDITION_SOURCES,
  CORROBORATION_MAX_PER_REPORT,
  CORROBORATION_WINDOW_MS,
  freshnessRefusal,
  futureReportMessage,
  hasMeasuredThickness,
  ICE_TYPES,
  isMinor,
  type LatLng,
  type LocatedSighting,
  locatedNamedSpots,
  locatedParts,
  locatedSubAreaIds,
  memberSubAreaIds,
  minimumSetGaps,
  minimumSetMessage,
  OBSERVED_FROM,
  POST_MAX_REPORTS,
  PRECIP_TYPES,
  postPhotoIds,
  postPhotosRefusal,
  putInOnShore,
  REPORT_MAX_CHIPS_PER_FIELD,
  type ReportInput,
  reportErrorWords,
  reportPhotosRefusal,
  reportsAgree,
  SIGHTINGS,
  SKATE_END_PRECISIONS,
  SKATE_QUALITIES,
  SKY_CONDITIONS,
  SUITABILITIES,
  SURFACE_TAGS,
  sightingPinKey,
  sightingPinKeys,
  sightingsMakePins,
  sightingsOf,
  staleReportMessage,
  validatePostInput,
  validateReportInput,
} from '@skating/core';
import { ConvexError, type Infer, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { resolvePlaceForCoord } from '../adminAreas';
import { attachReportToOpenBounties } from '../bounties';
import { linkActivityToReport } from '../gpsActivities';
import {
  attachHazardsToReport,
  HAZARD_MAX_PER_REPORT,
  inReportHazardArgs,
  insertHazard,
} from '../hazards';
import { enqueueReportNotifications } from '../notifications';
import { resolveReportSubAreas, stampCandidates } from '../subAreas';
import { noteAccident } from './accidentAlerts';
import { syncAccidentNotice } from './accidentNotices';
import { assertCanPostHazards, assertCanPostReports, requireContributor } from './auth';
import { resolveSurvivor } from './bodies';
import { recomputeBodySummary } from './bodySummary';
import { bumpContributionCount } from './contributionCounts';
import { resolveHazardSurvivor } from './hazardMerge';
import { assertKeyLength } from './idempotencyKeys';
import { fileLandmarkProposals } from './landmarkProposals';
import { noteLandmarksNamed, resolveLocatedLandmarks } from './landmarkRows';
import { countLimit, takeLimit } from './limits';
import { isListed } from './listing';
import { lotOfBody } from './lots';
import { enqueueActorNotification } from './notificationQueue';
import { assertOwnedPhotos, syncReportPhotoLinks } from './photoAccess';
import { postSearchText, refreshPostSearchText } from './postSync';
import { AUTHOR_PINS_READ } from './reportMarks';
import { claimFolded, followReport, PINS_READ } from './reportPins';
import { syncReportSubAreas } from './reportSubAreas';
import { awardPointEvent, checkAndAwardBadges } from './reputation';
import { postSnapshotOf, recordRevision } from './revisions';
import { seedSideOf } from './seedPeople';
import { deriveSightingHazards, reportPinsUp, saidSame } from './sightingHazards';
import { activateOnEvidence } from './standing';
import { recordTextLength } from './textLengths';
import {
  accidentInput,
  chipInput,
  iceThickness,
  latLng,
  literals,
  snow,
  thinIceContext,
} from './validators';

/** Editable report content, shared by `create` and `update` args (the schema mirrors these). */
export const reportContent = {
  // When the skater left the ice — the primary sort key everywhere (D28; Phase 05 rename).
  skateEndTime: v.number(),
  // Optional — when they got on the ice. Duration is derived (end − start), never stored (Phase 05).
  skateStartTime: v.optional(v.number()),
  // How exact the end time is (A10 / D192). Absent from a client that predates the sheet.
  skateEndPrecision: v.optional(literals(SKATE_END_PRECISIONS)),
  // How the author saw it (A10 / D191). Absent means unstated.
  observedFrom: v.optional(literals(OBSERVED_FROM)),
  // What the author saw rather than skated (D189, D210): located, like the chips. The single
  // pre-D210 `sighting` stays accepted forever (an un-updated phone, a queued draft) — the validator
  // lifts it into the list and refuses a client that sends both.
  sightings: v.optional(v.array(chipInput(SIGHTINGS))),
  sighting: v.optional(literals(SIGHTINGS)),
  // The sightings the author said are hazards already on the map, so none of them gets a pin of its own.
  sameAs: v.optional(saidSame),
  // Chips arrive as the bare key (an un-updated phone, a queued draft, the quick-tap path) or the
  // located object (A10 / D193); the core validator lifts every one to the object the schema stores.
  iceTypes: v.optional(v.array(chipInput(ICE_TYPES))),
  surfaceTags: v.optional(v.array(chipInput(SURFACE_TAGS))),
  skateQuality: v.optional(literals(SKATE_QUALITIES)),
  suitability: v.optional(literals(SUITABILITIES)),
  iceThickness: v.optional(iceThickness),
  // The optional answers under 2″ (D502). Absent from a client that predates them.
  thinIceContext: v.optional(thinIceContext),
  // Someone went through the ice (D503). On an edit, absent leaves it alone (an older app doesn't know
  // it is there) and `null` removes it.
  accident: v.optional(v.union(accidentInput, v.null())),
  // Snow as the D194 object, or the pre-A10 number — the validator folds the number into
  // `snow.depthCm` and refuses two depths that disagree. Both stay accepted forever (see `iceTypes`).
  snow: v.optional(snow),
  snowCoverCm: v.optional(v.number()),
  conditions: v.optional(
    v.object({
      airTempC: v.optional(v.number()),
      windSpeedKph: v.optional(v.number()),
      windDir: v.optional(v.string()),
      sky: v.optional(literals(SKY_CONDITIONS)),
      precip: v.optional(literals(PRECIP_TYPES)),
      source: v.optional(literals(CONDITION_SOURCES)),
    }),
  ),
  notes: v.optional(v.string()),
  // Optional put-in pin; falls back to the body centroid. On an edit, absent leaves the stored one and
  // `null` takes it off.
  point: v.optional(v.union(latLng, v.null())),
  // The known A06d put-in the pin snapped to (A10 §7.1 / D198) — checked below to be a live put-in
  // of the report's body, so a condition chip filed on it (D197) has a target the lake can name.
  // A string at the wire, like core's `ReportInput`, so both clients pass the input through as it
  // is; `assertPutInOfBody` normalizes it and refuses anything that is not this body's launch.
  putInId: v.optional(v.string()),
  // The lot they parked at. On an edit, absent leaves the stored one (an older app doesn't know it is
  // there) and `null` takes it off. One the lake doesn't list is left off, never refused (`lotOfBody`).
  parkingAreaId: v.optional(v.union(v.string(), v.null())),
  // Their own line about a put-in placed by hand (D742). On an edit, absent leaves it alone and `null`
  // takes it off.
  gettingOnNote: v.optional(v.union(v.string(), v.null())),
  photoIds: v.optional(v.array(v.id('photos'))),
  // Private-property opt-out (Phase 04, decision #7): false suppresses this report's derived put-in
  // marker (keeps the coarse `place` label). Default (undefined) shows it.
  showPutIn: v.optional(v.boolean()),
  // The author pressed that switch on this report, which a new one remembers for the next.
  showPutInChosen: v.optional(v.boolean()),
};

/** Build the `@skating/core` validation input from mutation args (all reports are public, D13). */
export function toReportInput(
  args: {
    skateEndTime: number;
    skateStartTime?: number;
    skateEndPrecision?: ReportInput['skateEndPrecision'];
    observedFrom?: ReportInput['observedFrom'];
    sightings?: ReportInput['sightings'];
    sighting?: ReportInput['sighting'];
    iceTypes?: ReportInput['iceTypes'];
    surfaceTags?: ReportInput['surfaceTags'];
    skateQuality?: ReportInput['skateQuality'];
    suitability?: ReportInput['suitability'];
    iceThickness?: ReportInput['iceThickness'];
    thinIceContext?: ReportInput['thinIceContext'];
    accident?: ReportInput['accident'];
    snow?: ReportInput['snow'];
    snowCoverCm?: number;
    conditions?: ReportInput['conditions'];
    notes?: string;
    point?: { lat: number; lng: number } | null;
    putInId?: string;
    parkingAreaId?: string | null;
    gettingOnNote?: string | null;
  },
  waterBodyId: string,
): ReportInput {
  return {
    waterBodyId,
    skateEndTime: args.skateEndTime,
    skateStartTime: args.skateStartTime,
    skateEndPrecision: args.skateEndPrecision,
    observedFrom: args.observedFrom,
    sightings: args.sightings,
    sighting: args.sighting,
    iceTypes: args.iceTypes,
    surfaceTags: args.surfaceTags,
    skateQuality: args.skateQuality,
    suitability: args.suitability,
    iceThickness: args.iceThickness,
    thinIceContext: args.thinIceContext,
    accident: args.accident,
    snow: args.snow,
    snowCoverCm: args.snowCoverCm,
    conditions: args.conditions,
    notes: args.notes,
    point: args.point,
    putInId: args.putInId,
    parkingAreaId: args.parkingAreaId,
    gettingOnNote: args.gettingOnNote,
  };
}

/**
 * A `putInId` names a put-in (A10 §7.1). The validator checks it is a non-empty id; this is the
 * check made with the body in hand: a live (`visible`) put-in of *this* body — never another
 * lake's launch, never one a moderator hid. Raised in the validator's own error shape so the sheet
 * shows it beside the picker.
 *
 * **One that is gone is no put-in, and the Report goes without it**: an import takes launches off
 * (D509), and a Report can wait on a phone with no signal while it does. What it says of the ice is
 * worth more than which pin it was started from.
 */
export async function assertPutInOfBody(
  ctx: MutationCtx,
  putInId: string | undefined,
  waterBodyId: Id<'waterBodies'>,
): Promise<Id<'putIns'> | undefined> {
  if (putInId === undefined) return undefined;
  const id = ctx.db.normalizeId('putIns', putInId);
  const putIn = id === null ? null : await ctx.db.get(id);
  if (id !== null && putIn === null) return undefined;
  if (putIn?.status !== 'visible' || putIn.waterBodyId !== waterBodyId) {
    throw new ConvexError({
      code: 'invalid_report',
      message: 'The launch you picked isn’t listed for this lake any more. Pick another one.',
      errors: ['putInId: is not a put-in of this water body'],
    });
  }
  return putIn._id;
}

/**
 * Where a Report's own put-in is stored: on its lake's shore (D508). A launch the lake lists says
 * where it is itself. One sent from too far away to mean a place on the shore (a fix taken at home)
 * is no put-in, and the Report goes without it rather than being refused for it.
 */
export function placedPutIn(
  sent: LatLng | undefined,
  putInId: Id<'putIns'> | undefined,
  body: Pick<Doc<'waterBodies'>, 'polygon'>,
): LatLng | undefined {
  if (sent === undefined || putInId !== undefined) return sent;
  return putInOnShore(sent, body.polygon as unknown as Polygon | MultiPolygon) ?? undefined;
}

/**
 * A `where` may name a bay by id (D193). `validateWhere` checks the shape; this is the check made
 * with the body in hand: every bay a chip or a reading names must be one of *this* body's live bays
 * — never another lake's, never a removed one, never a string that is not a bay at all. Raised in
 * the validator's own error shape so the sheet shows it beside the chip.
 */
export function assertLocatedSubAreas(
  normalized: Parameters<typeof locatedSubAreaIds>[0],
  candidates: readonly { ref: Doc<'waterBodySubAreas'> }[],
): void {
  const live = new Set<string>(candidates.map((c) => c.ref._id));
  const unknown = locatedSubAreaIds(normalized).filter((id) => !live.has(id));
  if (unknown.length > 0) {
    throw new ConvexError({
      code: 'invalid_report',
      message: 'A bay you picked isn’t listed for this lake any more. Pick where it was again.',
      errors: unknown.map((id) => `where.subAreaId: ${id} is not a bay of this water body`),
    });
  }
}

/**
 * One Report as `posts.create` takes it inline, and as `reports.create` takes it flat: the body,
 * the queue's per-Report key, the hazards drawn or bundled with it, the track it describes, and
 * the content.
 */
export const inlineReportArgs = {
  waterBodyId: v.id('waterBodies'),
  // Mobile offline queue (Phase 02a §6.2/D30): a draft carries one client-generated key across every flush
  // retry. Under a Post the **Post's** key is what dedups the flush (`posts.create`); the Report's
  // own key is stored beside it and a reuse is refused, so a key can never name two Reports.
  idempotencyKey: v.optional(v.string()),
  // Hazards drawn as part of this report (D51 in-report path). `waterBodyId` is taken from the
  // report, so a hazard can never be filed against a different lake than the report it belongs to.
  hazards: v.optional(v.array(v.object(inReportHazardArgs))),
  // The author's own standalone hazards to bundle into this report (D55). Ownership, body and
  // not-already-attached are all re-checked server-side.
  attachHazardIds: v.optional(v.array(v.id('hazards'))),
  // The ones they were offered and unticked: this report never lists them as its author's (D655).
  leaveOutHazardIds: v.optional(v.array(v.id('hazards'))),
  // The recorded skate this report describes (Phase 08). Optional by design: a report NEVER requires
  // a path (D24) — the path is enrichment, the observation is the safety artifact. When present it
  // flips `source` to `activity` and back-links the activity, in this transaction.
  activityId: v.optional(v.id('gpsActivities')),
  ...reportContent,
};
const inlineReportValidator = v.object(inlineReportArgs);
export type InlineReportArgs = Infer<typeof inlineReportValidator>;

/**
 * Kept as sent: an id only ever leaves something of the author's own out of their own report, so one that
 * isn't theirs changes nothing. No more than a report could have listed.
 */
function leftOutField(ids: readonly Id<'hazards'>[] = []): { hazardIdsLeftOut?: Id<'hazards'>[] } {
  return ids.length === 0 ? {} : { hazardIdsLeftOut: [...new Set(ids)].slice(0, AUTHOR_PINS_READ) };
}

/** The Post-level args: the queue's key, the author's title and prose, and the Reports in order. */
export const postArgs = {
  idempotencyKey: v.optional(v.string()),
  title: v.optional(v.string()),
  body: v.optional(v.string()),
  reports: v.array(inlineReportValidator),
};
const postValidator = v.object(postArgs);
export type PostArgs = Infer<typeof postValidator>;

/**
 * **A Post's lakes, each read once** (B07-2 follow-up). Every Report used to read its lake about
 * seven times — the survivor lookup, each pin it filed (twice), the standing check, the card's
 * recompute and the notifications — and to recompute the lake's card, which reads up to 200 of its
 * reports and 200 of its hazards: a ten-Report Post on one lake did all of that ten times, and on a
 * large lake or a busy one that alone passed Convex's 16 MiB read limit. Now a Post resolves each
 * lake once, settles its standing once (after its first Report is written, as the evidence hook
 * wants), and recomputes its card once after every member is in.
 */
export class PostLakes {
  /** Requested id → the listed survivor's id. */
  private readonly survivorIds = new Map<string, Id<'waterBodies'>>();
  /** Survivor id → the document as this Post last read it. */
  private readonly held = new Map<string, Doc<'waterBodies'>>();
  /** The survivors whose standing the Post has settled. */
  private readonly settled = new Set<string>();
  /** Survivor id → other people's visible reports there, and the skate times they were read between. */
  private readonly others = new Map<string, { from: number; to: number; rows: Doc<'reports'>[] }>();
  /** The skate times of the Post's Reports, by the lake each names. */
  private readonly times = new Map<string, number[]>();

  constructor(
    private readonly ctx: MutationCtx,
    reports: readonly Pick<InlineReportArgs, 'waterBodyId' | 'skateEndTime'>[],
    now = Date.now(),
  ) {
    for (const { waterBodyId, skateEndTime } of reports) {
      // One too old to post is refused when its turn comes, and no other reads back to it meanwhile.
      if (freshnessRefusal(skateEndTime, now) !== null) continue;
      const at = this.times.get(waterBodyId) ?? [];
      this.times.set(waterBodyId, [...at, skateEndTime]);
    }
  }

  /**
   * Other people's visible reports on this Report's lake, skated between two times, newest first. Read
   * once for every Report the Post has there: on its own, each read all the ones before it, at their whole
   * length, to find they were the author's too.
   */
  async othersNear(report: Doc<'reports'>, from: number, to: number): Promise<Doc<'reports'>[]> {
    const { waterBodyId, authorId } = report;
    let held = this.others.get(waterBodyId);
    if (held === undefined || held.from > from || held.to < to) {
      const mine = this.times.get(waterBodyId) ?? [];
      const wide = {
        from: Math.min(from, ...mine.map((at) => at - (report.skateEndTime - from))),
        to: Math.max(to, ...mine.map((at) => at + (to - report.skateEndTime))),
      };
      const rows = await this.ctx.db
        .query('reports')
        .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
          q
            .eq('waterBodyId', waterBodyId)
            .eq('moderationStatus', 'visible')
            .gte('skateEndTime', wide.from)
            .lte('skateEndTime', wide.to),
        )
        .order('desc') // newest first — the reports most likely to share the freeze cycle
        .collect();
      held = { ...wide, rows: rows.filter((row) => row.authorId !== authorId) };
      this.others.set(waterBodyId, held);
    }
    return held.rows.filter((row) => row.skateEndTime >= from && row.skateEndTime <= to);
  }

  /** The listed survivor of `waterBodyId` (D36), read the first time it is asked for. */
  async survivorOf(waterBodyId: Id<'waterBodies'>): Promise<Doc<'waterBodies'>> {
    const known = this.survivorIds.get(waterBodyId);
    const heldBody = known !== undefined ? this.held.get(known) : undefined;
    if (heldBody) return heldBody;
    const body = await resolveSurvivor(this.ctx, waterBodyId);
    if (!body || !isListed(body)) throw new ConvexError('Water body not found');
    this.survivorIds.set(waterBodyId, body._id);
    if (!this.held.has(body._id)) this.held.set(body._id, body);
    return this.held.get(body._id) as Doc<'waterBodies'>;
  }

  /**
   * Standing (A07b): a report is evidence of use, and a dormant lake yields to it — once per Post,
   * called after a Report is written there (the re-score's richness read sees it) and before its
   * notifications, which push an *active* lake only. Returns the lake as it now stands.
   */
  async settle(body: Doc<'waterBodies'>): Promise<Doc<'waterBodies'>> {
    if (this.settled.has(body._id)) return this.held.get(body._id) ?? body;
    this.settled.add(body._id);
    if (!(await activateOnEvidence(this.ctx, body._id, 'report', body))) return body;
    const fresh = await this.ctx.db.get(body._id);
    if (!fresh) return body;
    this.held.set(body._id, fresh);
    return fresh;
  }

  /** Every lake a Report of this Post went to — each card recomputed once, after the members. */
  lakes(): Doc<'waterBodies'>[] {
    return [...this.held.values()];
  }
}

/**
 * The pins a Report's sightings were filed under on their own (B07, `posts.fileSightingPins`), by
 * key: each sighting's `sightingPinKey` looked up among the author's own rows. Another author's row
 * under the key is not this Report's.
 */
async function sentSightingPins(
  ctx: MutationCtx,
  authorId: Id<'profiles'>,
  reportKey: string | undefined,
  waterBodyId: Id<'waterBodies'>,
  sightings: readonly LocatedSighting[] | undefined,
): Promise<Map<string, Doc<'hazards'>>> {
  const pins = new Map<string, Doc<'hazards'>>();
  if (reportKey === undefined) return pins;
  for (const key of sightingPinKeys(reportKey, waterBodyId, sightings ?? [])) {
    const pin = await ctx.db
      .query('hazards')
      .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', key))
      .first();
    if (pin && pin.createdByUserId === authorId) pins.set(key, pin);
  }
  return pins;
}

/**
 * What a Report attaches, once the pins it sent on its own (B07) are sorted out. Such a pin is
 * the author's own row under this Report's pin key (`${reportKey}:pin:…`), or what one of its
 * sightings' pins merged into. Each one left off stays on the map as the author's own, untouched:
 *
 * - **One whose sighting is gone** — changed or removed since it went — is never attached. The
 *   phone leaves these off already; a draft from an earlier build sends bare ids, so the rule is
 *   here too.
 * - **Past the Report's room**: the pins go last, so a hazard the author added later never fails
 *   as "too many" for pins nobody sees in the sheet. What fits goes; the rest stays up unattached.
 * - **Every one, and every hazard drawn in the Report, when the author may no longer post hazards**
 *   (restricted after they went up; the sheet has nothing to untick for either): the
 *   Report posts without them rather than failing for good. The pins already up are untouched; a
 *   moderator's restriction is not this write's to act on.
 */
async function sentPinsToAttach(
  ctx: MutationCtx,
  args: {
    attach: readonly Id<'hazards'>[];
    sentPins: ReadonlyMap<string, Doc<'hazards'>>;
    authorId: Id<'profiles'>;
    reportKey: string | undefined;
    room: number;
    mayPostHazards: boolean;
  },
): Promise<Id<'hazards'>[]> {
  const { reportKey } = args;
  if (args.attach.length === 0 || reportKey === undefined) return [...args.attach];
  const current = new Set<string>();
  for (const pin of args.sentPins.values()) {
    current.add(pin._id);
    const survivor = await resolveHazardSurvivor(ctx, pin._id);
    if (survivor) current.add(survivor._id);
  }
  const prefix = `${reportKey}:pin:`;
  const kept: Id<'hazards'>[] = [];
  const pins: Id<'hazards'>[] = [];
  for (const id of args.attach) {
    if (current.has(id)) {
      pins.push(id);
      continue;
    }
    const hazard = await ctx.db.get(id);
    const ownPin =
      hazard?.createdByUserId === args.authorId &&
      hazard.idempotencyKey?.startsWith(prefix) === true;
    if (!ownPin) kept.push(id);
    // An own pin under a key no sighting has now is gone with its sighting: left off.
  }
  if (!args.mayPostHazards) {
    const drawn = await Promise.all(kept.map((id) => drawnHere(ctx, id, args.authorId, reportKey)));
    return kept.filter((_, i) => !drawn[i]);
  }
  return [...kept, ...pins.slice(0, Math.max(0, args.room - kept.length))];
}

/** Is this a hazard the author drew in this Report, or the pin one of those was folded into? */
async function drawnHere(
  ctx: MutationCtx,
  id: Id<'hazards'>,
  authorId: Id<'profiles'>,
  reportKey: string,
): Promise<boolean> {
  const folded = await ctx.db
    .query('hazards')
    .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', id))
    .take(PINS_READ);
  return [await ctx.db.get(id), ...folded].some(
    (pin) => pin?.createdByUserId === authorId && pin.drawnInReport === reportKey,
  );
}

/**
 * Write one Report for `profile` (D3/D13/D41): re-validate via `@skating/core`; resolve a merged
 * target body to its survivor; set `point` from the put-in pin else the body centroid;
 * server-stamp `reportTime`; insert as a `native` / `activity`, `visible` report; file its hazards,
 * photos, bay membership and track link in the same transaction; then the per-report side effects
 * (counters, the body card, standing, reputation, bounties, notifications, the weather autofill and
 * the contradiction settle). The caller has already gated the author (contributor, not a minor,
 * may post) and checks the create-only rules on what this returns.
 *
 * Born with its `postId`: `createPost` inserts the Post first and fills its members in afterward,
 * so every side effect that reads the inserted row sees a Report that already knows its Post.
 */
export async function createReportRow(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  args: InlineReportArgs,
  now: number,
  postId: Id<'posts'>,
  lakes: PostLakes,
): Promise<{
  reportId: Id<'reports'>;
  hazardCount: number;
  inserted: Doc<'reports'>;
  /** Whose reports this one backed up, and who it was backed up by: their badges are the Post's to settle. */
  corroborated: Set<Id<'profiles'>>;
}> {
  // The Report's photos are capped (B07) before any of them is read.
  const photosRefusal = reportPhotosRefusal(new Set(args.photoIds ?? []).size);
  if (photosRefusal !== null) throw new ConvexError(photosRefusal);

  // A per-Report key names one Report, ever (Phase 02a §6.2/D30). A retry of a whole Post is caught
  // by the Post's key before this runs; a Report key that already exists here is a second Post
  // trying to claim a Report the first one wrote, and is refused rather than shared.
  if (args.idempotencyKey !== undefined) {
    assertKeyLength(args.idempotencyKey);
    const existing = await ctx.db
      .query('reports')
      .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', args.idempotencyKey))
      .unique();
    if (existing) throw new ConvexError('Idempotency key conflict');
  }

  const result = validateReportInput(toReportInput(args, args.waterBodyId), { now });
  if (!result.ok) {
    throw new ConvexError({
      code: 'invalid_report',
      message: reportErrorWords(result.errors, args.observedFrom),
      errors: result.errors.map((e) => `${e.field}: ${e.message}`),
    });
  }
  const n = result.normalized;

  // The attach list is bounded before any of its ids is read (B07): the Report's room for hazards,
  // plus one sent pin for each sighting it can carry, which `sentPinsToAttach` puts last and trims
  // to fit. Anything longer is refused at no cost; the exact cap is checked once the pins are sorted.
  if (
    (args.hazards?.length ?? 0) + (args.attachHazardIds?.length ?? 0) >
    HAZARD_MAX_PER_REPORT + REPORT_MAX_CHIPS_PER_FIELD
  ) {
    throw new ConvexError('Too many hazards for one report');
  }

  // The pins this Report's sightings already have, filed on their own when an earlier send failed
  // inside the server (B07): found by each sighting's key among the author's own rows — never from
  // what attaches, so one merged or hidden since is still filed, and none is filed twice.
  // Keyed by the lake the Report names, as sent: a pin filed on the lake it named before is not one.
  const sentPins = await sentSightingPins(
    ctx,
    profile._id,
    args.idempotencyKey,
    args.waterBodyId,
    n.sightings,
  );
  const attachHazardIds = await sentPinsToAttach(ctx, {
    attach: args.attachHazardIds ?? [],
    sentPins,
    authorId: profile._id,
    reportKey: args.idempotencyKey,
    room: HAZARD_MAX_PER_REPORT - (args.hazards?.length ?? 0),
    mayPostHazards: profile.canPostHazards !== false,
  });

  // Posting a hazard (drawn in-report or bundled) requires the hazard permission too, so the report
  // path can't be a way around a hazard-posting restriction.
  if ((args.hazards?.length ?? 0) + attachHazardIds.length > 0) {
    assertCanPostHazards(profile);
  }

  // Bound the hazard fan-out: each in-report hazard is several document writes, so an unbounded
  // array makes one create arbitrarily expensive. A real skate produces a handful, not dozens.
  if ((args.hazards?.length ?? 0) + attachHazardIds.length > HAZARD_MAX_PER_REPORT) {
    throw new ConvexError('Too many hazards for one report');
  }

  const body = await lakes.survivorOf(args.waterBodyId);
  // How long the notes are, for the cap's record (counts only; a replay returned above records none).
  await recordTextLength(ctx, 'report_notes', n.notes, now);

  // A new report's id is not known yet, so the claim is "no report": a photo already documenting
  // one is refused rather than shared (A10 / D186 — one photo, one report).
  const photoIds = [...new Set(args.photoIds ?? [])];
  await assertOwnedPhotos(ctx, photoIds, profile._id, { reportId: null });

  // Stamp the point-derived location label (Phase 05) from the resolved put-in point (else the
  // body centroid) against the `adminAreas` boundaries — so the feed reads `{town/county, state}`
  // directly with no per-read geocode. Absent when the point is outside the imported region.
  const putInId = await assertPutInOfBody(ctx, n.putInId, body._id);
  const parkingAreaId =
    n.parkingAreaId === undefined ? undefined : await lotOfBody(ctx, n.parkingAreaId, body._id);
  const placed = placedPutIn(n.point, putInId, body);
  const point = placed ?? body.centroid;
  const place = await resolvePlaceForCoord(ctx, point);
  // And the named bays, if this lake has any (A02/D60, widened in A09/D175) — the same
  // maintain-on-write shape as `place`. A pin-only report takes the smallest bay containing its
  // pin (a pinless one, whose point is the lake's default, takes none); an activity-sourced one takes **every bay its track crossed**, majority first, because
  // its `point` is the GPS start (the put-in) and stamping it with the bay you launched from,
  // whatever you skated, was the bug this fixes. Costs one `by_parent` read on a body already in
  // hand, and returns immediately for the ~25k bodies with no sub-areas.
  const candidates = await stampCandidates(ctx, body._id);
  assertLocatedSubAreas(n, candidates);
  // And the named landmarks (D202): this body's own and live keep their id and take their own
  // name; anything else keeps the author's words and loses the id (never a failed Post).
  const namedLandmarks = await resolveLocatedLandmarks(
    ctx,
    body,
    locatedParts(n).map((part) => part.where),
  );
  const subAreas = await resolveReportSubAreas(
    ctx,
    {
      waterBodyId: body._id,
      point,
      pointPlaced: placed !== undefined,
      ...(args.activityId !== undefined ? { activityId: args.activityId } : {}),
    },
    candidates,
    body.polygon as unknown as Polygon | MultiPolygon,
  );

  const reportId = await ctx.db.insert('reports', {
    authorId: profile._id,
    waterBodyId: body._id, // the resolved survivor, not the (possibly merged) requested id
    point,
    // Only a point the author gave is a put-in; the lake's default stands in for the geo index.
    ...(placed !== undefined ? { pointPlaced: true } : {}),
    skateEndTime: n.skateEndTime,
    ...(n.skateStartTime !== undefined ? { skateStartTime: n.skateStartTime } : {}),
    ...(place !== undefined ? { place } : {}),
    ...(subAreas.subAreaId !== undefined ? { subAreaId: subAreas.subAreaId } : {}),
    ...(subAreas.subAreaName !== undefined ? { subAreaName: subAreas.subAreaName } : {}),
    ...(subAreas.subAreaIds !== undefined ? { subAreaIds: subAreas.subAreaIds } : {}),
    ...(subAreas.subAreaNames !== undefined ? { subAreaNames: subAreas.subAreaNames } : {}),
    reportTime: now,
    source: args.activityId !== undefined ? 'activity' : 'native',
    ...(args.activityId !== undefined ? { activityId: args.activityId } : {}),
    postId,
    ...(putInId !== undefined ? { putInId } : {}),
    ...(parkingAreaId !== undefined ? { parkingAreaId } : {}),
    ...(n.gettingOnNote !== undefined ? { gettingOnNote: n.gettingOnNote } : {}),
    ...(n.skateEndPrecision !== undefined ? { skateEndPrecision: n.skateEndPrecision } : {}),
    ...(n.observedFrom !== undefined ? { observedFrom: n.observedFrom } : {}),
    ...(n.sightings !== undefined ? { sightings: n.sightings } : {}),
    iceTypes: n.iceTypes,
    surfaceTags: n.surfaceTags,
    ...(n.skateQuality !== undefined ? { skateQuality: n.skateQuality } : {}),
    ...(n.suitability !== undefined ? { suitability: n.suitability } : {}),
    ...(n.iceThickness !== undefined ? { iceThickness: n.iceThickness } : {}),
    ...(n.thinIceContext !== undefined ? { thinIceContext: n.thinIceContext } : {}),
    ...(n.accident !== undefined ? { accident: accidentToStore(n.accident, undefined, now) } : {}),
    ...(n.snow !== undefined ? { snow: n.snow } : {}),
    ...(n.conditions !== undefined ? { conditions: n.conditions } : {}),
    ...(n.notes !== undefined ? { notes: n.notes } : {}),
    ...(args.showPutIn !== undefined ? { showPutIn: args.showPutIn } : {}),
    ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
    moderationStatus: 'visible',
    photoIds,
    hazardIdsCreated: [], // filled in below once the hazards know their report id
    ...leftOutField(args.leaveOutHazardIds),
    createdAt: now,
    updatedAt: now,
  });

  // Hazards (Phase 09a). Two sources, both landing in `hazardIdsCreated`:
  //  - `hazards`: drawn as part of this report (the in-report authoring path, D51).
  //  - `attachHazardIds`: the author's own standalone on-ice pins, bundled in after the fact (D55).
  // Created after the report so each hazard carries `originReportId` from birth — one write order,
  // no back-patching, and the two collections stay consistent inside a single transaction.
  // Each is a hazard of its own, however close another one is: nobody has said they're the same.
  const createdHazardIds: Id<'hazards'>[] = [];
  // A pin drawn here that marks where someone went through is dated by when it happened, mark and all
  // (D503), and carries no mark without the section: the mark is the report's word.
  const wentThroughAt = n.accident === undefined ? undefined : (n.accident.at ?? n.skateEndTime);
  for (const { wentThroughAt: marked, ...hazard } of args.hazards ?? []) {
    const hazardId = await insertHazard(
      ctx,
      {
        ...hazard,
        waterBodyId: body._id,
        // Seen that day, whenever the Report is written.
        ...(marked !== undefined && wentThroughAt !== undefined
          ? { seenAt: wentThroughAt, wentThroughAt }
          : { seenAt: n.skateEndTime }),
      },
      profile._id,
      now,
      reportId,
      body,
    );
    createdHazardIds.push(hazardId);
  }
  const bundledHazardIds = await attachHazardsToReport(
    ctx,
    attachHazardIds,
    reportId,
    profile._id,
    body._id,
  );
  // One made in this Report that is already on the map takes its time, now it is posted.
  const key = args.idempotencyKey === undefined ? {} : { idempotencyKey: args.idempotencyKey };
  const foldedOfItsOwn = await claimFolded(ctx, attachHazardIds, {
    _id: reportId,
    authorId: profile._id,
    waterBodyId: body._id,
    ...key,
  });
  await followReport(
    ctx,
    {
      _id: reportId,
      reportTime: now,
      skateEndTime: n.skateEndTime,
      ...(n.accident !== undefined ? { accident: { at: n.accident.at } } : {}),
      ...key,
    },
    undefined,
    now,
  );
  // The pins the located sightings imply (D210): open water or skim seen on part of the lake is a
  // hazard there, whichever control said it. Not for an author whose hazard posting is restricted —
  // their sighting still posts as a line on the card, and is not a way around the restriction.
  // Nor for a Report none of whose sightings makes one, before its own hazards are read to compare.
  const derivedHazardIds =
    profile.canPostHazards === false || !sightingsMakePins(n.sightings ?? [])
      ? []
      : await deriveSightingHazards(ctx, {
          body,
          sightings: n.sightings ?? [],
          sameAs: args.sameAs,
          drawn: (await reportPinsUp(ctx, { _id: reportId, authorId: profile._id })).drawn,
          authorId: profile._id,
          reportId,
          now,
          seenAt: n.skateEndTime,
          budget: HAZARD_MAX_PER_REPORT - (args.hazards?.length ?? 0) - attachHazardIds.length,
          inPost: true,
          // A pin this Report's sighting already has — filed on its own when an earlier send failed
          // inside the server (B07), attached here or not — is not derived again: no geometry twice.
          filed: (sighting) => {
            const key = args.idempotencyKey;
            return (
              key !== undefined && sentPins.has(sightingPinKey(key, args.waterBodyId, sighting))
            );
          },
        });
  const hazardIdsCreated = [
    ...new Set([...createdHazardIds, ...derivedHazardIds, ...bundledHazardIds]),
  ];
  if (hazardIdsCreated.length > 0) await ctx.db.patch(reportId, { hazardIdsCreated });

  // The photos' back-link (A10 / D186), written beside the list it mirrors.
  await syncReportPhotoLinks(ctx, reportId, [], photoIds);

  // The membership's indexable copy (A09) — one join row per bay, so the bay feed and the bay
  // bounty gate can find a spanning report under its second bay too.
  await syncReportSubAreas(
    ctx,
    {
      _id: reportId,
      waterBodyId: body._id,
      moderationStatus: 'visible',
      skateEndTime: n.skateEndTime,
    },
    memberSubAreaIds(subAreas),
  );

  // Back-link the recorded skate (Phase 08). Both sides are written in this one transaction so a
  // half-linked pair can't exist: the report side drives the detail-view render, and the *activity*
  // side (`linkedReportId`) is what the D58 aggregate layer's publish-is-consent predicate reads —
  // a missing back-link would silently drop the track from the lake map. Ownership is re-checked
  // inside, so a client can't attach someone else's skate to their report.
  if (args.activityId !== undefined) {
    await linkActivityToReport(ctx, args.activityId, reportId, profile._id);
  }

  // Bump the author's denormalized report counter (born visible) so the profile shows a true total
  // without scanning their history (D13). Moderation transitions adjust it symmetrically.
  await bumpContributionCount(ctx, profile._id, 'reportCount', 1);

  if (args.showPutInChosen) await rememberPutInChoice(ctx, profile, args.showPutIn !== false);

  // The lake's map card (A06c §5) is recomputed by `createPost`, once per lake after every member.

  // The landmarks it names grow in prominence; a spot it names that no map has is proposed (D202).
  await noteLandmarksNamed(ctx, namedLandmarks);
  await fileLandmarkProposals(
    ctx,
    profile._id,
    body,
    reportId,
    locatedNamedSpots(n),
    candidates.flatMap(({ ref }) => [ref.name, ...(ref.aliases ?? [])]),
  );

  // Standing (A07b): a report is evidence of use, and a dormant body yields to it — before the
  // notification fan-out below, which only pushes an *active* body. A `none` ruling or a removal
  // does not yield (the resident of a private lake skating it is not evidence the public may).
  // Settled once per lake per Post (`PostLakes.settle`).
  const settled = await lakes.settle(body);

  // Reputation (D50): per-report author awards + retroactive corroboration (both authors, capped),
  // the badges left to `createPost`, which reads each person's whole history once. Read the inserted doc once (photoIds /
  // iceThickness / iceTypes / skateQuality drive the awards + the "agrees" test).
  const inserted = await ctx.db.get(reportId);
  if (!inserted) throw new Error('report vanished inside its own transaction');
  await awardReportCreationPoints(ctx, inserted);
  const corroborated = await runCorroboration(ctx, inserted, lakes);

  // Auto-attach to any open bounty on this body (Phase 06, decision 10) — the requester's helpful
  // thumb later flips it to fulfilled.
  await attachReportToOpenBounties(ctx, inserted);

  // Fan out Phase-04 notification candidates (favorites / nearby digest / great nearby) into the
  // coalescing queue — the cron flushes them (decision #4).
  await enqueueReportNotifications(ctx, inserted, settled);
  // Someone went through the ice (D503): its place above Latest, its own alert, and staff told at once.
  await syncAccidentNotice(ctx, inserted, true, now);
  await noteAccident(ctx, inserted, profile, settled, now);

  // Conditions auto-fill (Phase 10 / §7a): when the reporter left conditions blank, schedule a
  // post-insert action to pull the weather AT the skate time (a mutation can't fetch). A user-entered
  // value always wins, so we only schedule when none was provided. Eventually-consistent by design.
  if (n.conditions === undefined) {
    await ctx.scheduler.runAfter(0, internal.conditions.autofillConditions, { reportId });
  }

  // Contradiction signal (Phase 10 / §7b): a report can only contradict on `skateQuality`, so only
  // schedule the (weather-fetching) settle when one is present. Runs after this mutation commits, so
  // `runCorroboration`'s awards are already in the ledger and the settle sees current corroboration. It
  // discloses conflicts + escalates the un-corroborated minority to moderation — never a trust penalty
  // (D50/D3), and self-corrects as corroboration accrues.
  if (n.skateQuality !== undefined) {
    await ctx.scheduler.runAfter(0, internal.contradictions.settleContradictions, { reportId });
  }

  // A hazard drawn here counts as something they saw even where someone else's pin draws it now.
  return {
    reportId,
    hazardCount: hazardIdsCreated.length + foldedOfItsOwn,
    inserted,
    corroborated,
  };
}

/**
 * Whether this report shows where they got on, kept as where the switch starts on their next one: what its
 * words on the sheet promise. Only when its author pressed the switch (`showPutInChosen`): one left where it
 * started, on a draft from before they changed it in Settings or beside a report they did press it on, says
 * nothing. Written without a look at what's there: of two pressed in one post, the later has the word.
 * An edit changes nothing here: it's about that report alone.
 */
async function rememberPutInChoice(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  showPutIn: boolean,
): Promise<void> {
  await ctx.db.patch(profile._id, { showPutInDefault: showPutIn });
}

/**
 * The create-only rules (A10 §2.4), checked per Report once its hazards are filed and before the
 * Post is written — a throw here rolls the whole transaction back, so nothing partial lands.
 *
 * - **D199, the freshness window:** an end time more than seven days old, or in the future beyond
 *   the skew tolerance, is refused with a plain message — at flush too, so a phone that comes back
 *   online after a week does not post a stale report. Editing an existing Report is always allowed.
 * - **D189, the minimum set:** a body, an end time, *How was it?*, and one observation. `update`
 *   never runs this, so a pre-A10 notes-only report stays editable.
 */
export function assertMayPost(report: Doc<'reports'>, hazardCount: number, now: number): void {
  const refusal = freshnessRefusal(report.skateEndTime, now);
  if (refusal === 'too_old') {
    throw new ConvexError({
      code: 'stale_report',
      message: staleReportMessage(report.observedFrom),
    });
  }
  if (refusal === 'in_future') {
    throw new ConvexError({
      code: 'stale_report',
      message: futureReportMessage(report.observedFrom),
    });
  }
  const gaps = minimumSetGaps(report, hazardCount);
  if (gaps.length > 0) {
    throw new ConvexError({
      code: 'minimum_set',
      message: minimumSetMessage(gaps, report.observedFrom),
      gaps,
    });
  }
}

/**
 * **Could this Report file a hazard?** (B07-2) — the over-reading twin of what `createReportRow`
 * really files: a hazard drawn, an id to bundle, or a located open or skim sighting whose `where`
 * names a shape a pin can take (`sightingsMakePins`, read with no landmark label points, so a point
 * chosen by name counts as a tap — the reading that pins). Every Report that files a hazard answers
 * yes; one that answers no can file none, so `createPost` decides its limit before writing anything.
 * An author whose hazard posting is restricted derives no pin from a sighting (and is refused any
 * drawn or bundled one), so only the ids count for them.
 */
export function mayFileHazard(
  report: Pick<InlineReportArgs, 'hazards' | 'attachHazardIds' | 'sightings' | 'sighting'>,
  profile: Pick<Doc<'profiles'>, 'canPostHazards'>,
): boolean {
  if ((report.hazards?.length ?? 0) + (report.attachHazardIds?.length ?? 0) > 0) return true;
  return profile.canPostHazards !== false && sightingsMakePins(sightingsOf(report));
}

/**
 * The transactional Post create (A10 §2.4 / D186): gate the author once, dedup on the Post's key,
 * validate the title and prose, write every Report, hold each to the create-only rules, then the
 * Post — its `reportIds` in the author's order, `latestSkateEndTime` as the max, `photoIds` as
 * the ordered union — and patch `postId` back onto each member. One transaction: a throw
 * anywhere and nothing landed.
 */
export async function createPost(
  ctx: MutationCtx,
  args: PostArgs,
): Promise<{ postId: Id<'posts'>; reportIds: Id<'reports'>[] }> {
  const profile = await requireContributor(ctx);
  const now = Date.now();

  // Idempotency short-circuit (Phase 02a §6.2/D30, lifted to the Post): if this key already produced
  // a Post, return it — the flush is a retry, not a new post. Scoped to the author so a
  // (UUID-collision-improbable) shared key can never hand back someone else's Post. Runs before
  // validation/insert so a lost-ack retry is cheap and never re-inserts. Convex serializes a
  // concurrent double-flush via OCC — the second call's index read conflicts with the first's
  // insert and retries, then finds the row here.
  if (args.idempotencyKey !== undefined) {
    assertKeyLength(args.idempotencyKey);
    const existing = await ctx.db
      .query('posts')
      .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', args.idempotencyKey))
      .unique();
    if (existing) {
      if (existing.authorId !== profile._id) throw new ConvexError('Idempotency key conflict');
      return { postId: existing._id, reportIds: existing.reportIds };
    }
  }

  // Minors are read-only (D41): reports are always public (D13), so we never let a minor broadcast.
  if (isMinor(profile.dateOfBirth, now)) {
    throw new ConvexError('Users under 18 cannot post reports');
  }
  // Granular posting permission (D57): a moderator can restrict this surface without a whole-app ban.
  assertCanPostReports(profile);

  // A Post requires a Report (D186), and is bounded — each Report is dozens of writes.
  if (args.reports.length === 0) throw new ConvexError('A post needs at least one report');
  if (args.reports.length > POST_MAX_REPORTS) {
    throw new ConvexError(`A post can carry at most ${POST_MAX_REPORTS} reports`);
  }
  // And its photos, all of which this one transaction reads and links (B07): each Report's set is
  // capped in `createReportRow`, the whole here, both before anything is read for them.
  const photosRefusal = postPhotosRefusal(
    args.reports.reduce((n, report) => n + new Set(report.photoIds ?? []).size, 0),
  );
  if (photosRefusal !== null) throw new ConvexError(photosRefusal);

  const post = validatePostInput({ title: args.title, body: args.body });
  if (!post.ok) {
    throw new ConvexError({
      code: 'invalid_post',
      errors: post.errors.map((e) => `${e.field}: ${e.message}`),
    });
  }

  // The day's reports (B07-2), decided here — before anything is written — for a Post none of whose
  // Reports could file a hazard (`mayFileHazard`): a refusal then costs a read of one row, not a
  // whole Post's writes rolled back. Any other Post is decided below, from what it really filed.
  const decidedEarly = !args.reports.some((report) => mayFileHazard(report, profile));
  if (decidedEarly) await takeLimit(ctx, profile, 'report', args.reports.length);

  // The Post first, empty, so each Report is born with its `postId`; the members fill it in below,
  // inside the same transaction — a reader can never see the empty shell.
  const postId = await ctx.db.insert('posts', {
    authorId: profile._id,
    ...(post.normalized.title !== undefined ? { title: post.normalized.title } : {}),
    ...(post.normalized.body !== undefined ? { body: post.normalized.body } : {}),
    reportIds: [],
    photoIds: [],
    latestSkateEndTime: 0,
    moderationStatus: 'visible',
    ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
    createdAt: now,
    updatedAt: now,
  });

  const reportIds: Id<'reports'>[] = [];
  const members: Doc<'reports'>[] = [];
  const lakes = new PostLakes(ctx, args.reports);
  const badgesOf = new Set<Id<'profiles'>>([profile._id]);
  let filedHazard = false;
  for (const report of args.reports) {
    const { reportId, hazardCount, inserted, corroborated } = await createReportRow(
      ctx,
      profile,
      report,
      now,
      postId,
      lakes,
    );
    assertMayPost(inserted, hazardCount, now);
    reportIds.push(reportId);
    members.push(inserted);
    for (const authorId of corroborated) badgesOf.add(authorId);
    if (hazardCount > 0) filedHazard = true;
  }

  // The day's reports (B07-2), counted through either create, for a Post that could file a hazard.
  // Decided from what the members really filed — a hazard drawn, a located sighting that pinned
  // one, or one of the author's own unbundled pins on this lake actually attached
  // (`hazardIdsCreated`) — never from what the caller sent, so an id that attaches nothing is no way
  // past the limit. A Post that filed one is counted and never refused (D3): nothing may hold a
  // hazard back, and hazards have no limit of their own to get around. Any other is taken, and its
  // refusal throws here, inside the one transaction, so every member write above rolls back with it
  // (the scheduled follow-ups too: Convex schedules a mutation's functions only when it commits) and
  // the draft stays with the skater. A retry of a Post that landed returned at the key's check
  // above, so a resend never counts twice; a Post decided above was counted there.
  if (!decidedEarly) {
    if (filedHazard) await countLimit(ctx, profile, 'report', args.reports.length);
    else await takeLimit(ctx, profile, 'report', args.reports.length);
  }

  // Each lake's map card (A06c §5), once, now every member is in — and after the limit, so a refused
  // Post never pays for it. Recomputed rather than incremented (`lib/bodySummary.ts`: the count is
  // window- and season-scoped, and the D86 quality mean can't be kept incrementally), and on the
  // **survivor**: an offline draft can name a lake merged away before the queue flushed (D36), and
  // the loser's card is a row nothing renders.
  for (const lake of lakes.lakes()) await recomputeBodySummary(ctx, lake._id, now, lake);

  // Badges (D50), once a person and not once a Report: each count reads every report and hazard of theirs,
  // the ones this Post just wrote among them, so a count per Report grew with the square of the Post.
  for (const authorId of badgesOf) await checkAndAwardBadges(ctx, authorId);

  await ctx.db.patch(postId, {
    reportIds,
    photoIds: postPhotoIds(members),
    latestSkateEndTime: Math.max(...members.map((m) => m.skateEndTime)),
    searchText: await postSearchText(ctx, post.normalized, members),
  });
  return { postId, reportIds };
}

/**
 * Award a new report's author their per-report point events (D50 decision 2), each **once per report**:
 * `report_submitted` (baseline), `photo_evidence` (≥1 photo — self-verifying), and `measured_thickness`
 * (≥1 measured, not estimated, reading — rewards rigor). Weights are single-sourced in `@skating/core`.
 */
async function awardReportCreationPoints(ctx: MutationCtx, report: Doc<'reports'>): Promise<void> {
  await awardPointEvent(ctx, {
    userId: report.authorId,
    reason: 'report_submitted',
    refId: report._id,
  });
  if (report.photoIds.length > 0) {
    await awardPointEvent(ctx, {
      userId: report.authorId,
      reason: 'photo_evidence',
      refId: report._id,
    });
  }
  if (hasMeasuredThickness(report)) {
    await awardPointEvent(ctx, {
      userId: report.authorId,
      reason: 'measured_thickness',
      refId: report._id,
    });
  }
}

/**
 * Corroboration (D50 decision 3). Scan prior **visible** reports on the same body whose skate-end is
 * within `CORROBORATION_WINDOW` of the new one, and for each that **agrees** (`reportsAgree` — quality
 * within one step OR a shared ice type), award `report_corroborated` to **both** the new author and the
 * prior author (a new agreeing report retroactively corroborates the older one), and drop a
 * `report_rated`-style notice to the prior author.
 *
 * **Self-corroboration is excluded** (same author never corroborates themselves), and the count is
 * **capped at `CORROBORATION_MAX_PER_REPORT`** so a popular lake can't inflate one reporter (D50).
 * Purely additive in Phase 06 — the contradiction penalty needs weather-since and lands in Phase 10.
 *
 * Returns the distinct prior-author ids awarded, so the caller recomputes their badges once.
 * Alpha-scale scan (a lake gets a handful of reports per window); Phase 07 can cap/paginate if needed.
 */
async function runCorroboration(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  lakes: PostLakes,
): Promise<Set<Id<'profiles'>>> {
  const lower = report.skateEndTime - CORROBORATION_WINDOW_MS;
  const upper = report.skateEndTime + CORROBORATION_WINDOW_MS;
  // Bound BOTH edges of the window in the index (`gte lower` … `lte upper`), not just the near edge.
  // A late-submitted report has an `upper` in the past, so a `gte`-only scan would drag in every later
  // report up to `now` only to reject them in JS; the `lte` keeps the scan to the actual ±window.
  // Never the author's own: nobody corroborates themselves.
  const candidates = await lakes.othersNear(report, lower, upper);

  const priorAuthorIds = new Set<Id<'profiles'>>();
  let counted = 0;
  // A fake person from the dev seed and a real one never corroborate each other (D287): no real
  // person's points move on a fake report, in either direction.
  const side = seedSideOf(ctx);
  const seedAuthor = await side.isSeed(report.authorId);
  for (const prior of candidates) {
    if (counted >= CORROBORATION_MAX_PER_REPORT) break;
    if (!reportsAgree(report, prior)) continue;
    if ((await side.isSeed(prior.authorId)) !== seedAuthor) continue;

    counted++;
    priorAuthorIds.add(prior.authorId);
    await awardPointEvent(ctx, {
      userId: report.authorId,
      reason: 'report_corroborated',
      refId: report._id,
    });
    await awardPointEvent(ctx, {
      userId: prior.authorId,
      reason: 'report_corroborated',
      refId: prior._id,
    });
    await notifyCorroboration(ctx, prior, report);
  }
  return priorAuthorIds;
}

/**
 * Tell a prior report's author their report was independently corroborated by a fresh one — reuses the
 * `report_rated` channel (a "report_rated-style" notice, decision 3), via the settle queue (A08 / D169):
 * the flush re-checks that the corroborating report is still visible, and several inside one window
 * become one "N other skaters backed up your report".
 */
async function notifyCorroboration(
  ctx: MutationCtx,
  priorReport: Doc<'reports'>,
  byReport: Doc<'reports'>,
): Promise<void> {
  await enqueueActorNotification(ctx, {
    recipientId: priorReport.authorId,
    actorId: byReport.authorId,
    targetId: priorReport._id,
    trigger: { kind: 'corroboration', reportId: priorReport._id, byReportIds: [byReport._id] },
  });
}

/** The Post's words an edit re-sends (last-write-wins: an omitted field is a cleared one). */
export const postWordsArgs = v.object({
  title: v.optional(v.string()),
  body: v.optional(v.string()),
});

/**
 * Rewrite a Post's words as its author (A10-3): the author and moderation gates, the D186 bounds,
 * then the revision and the patch. Words that did not change write nothing — no revision, no
 * *edited* mark — so an edit of a Report's chips that re-sends its Post's words unchanged does not
 * claim the Post was edited. One helper for `posts.update` and the Report edit that carries its
 * Post's words (`reports.update`'s `post`), so the two cannot disagree about what an edit is.
 */
export async function editPostWords(
  ctx: MutationCtx,
  postId: Id<'posts'>,
  words: Infer<typeof postWordsArgs>,
  profile: Doc<'profiles'>,
  now: number,
): Promise<void> {
  const existing = await ctx.db.get(postId);
  if (!existing) throw new ConvexError('Post not found');
  if (existing.authorId !== profile._id) throw new ConvexError('Only the author can edit a post');
  if (existing.moderationStatus !== 'visible')
    throw new ConvexError('This post has been moderated and can no longer be edited');
  const checked = validatePostInput({ title: words.title, body: words.body });
  if (!checked.ok) {
    throw new ConvexError({
      code: 'invalid_post',
      errors: checked.errors.map((e) => `${e.field}: ${e.message}`),
    });
  }
  const { title, body } = checked.normalized;
  if (title === existing.title && body === existing.body) return;
  await recordRevision(
    ctx,
    { targetType: 'post', targetId: existing._id, snapshot: postSnapshotOf(existing) },
    profile._id,
    now,
  );
  await ctx.db.patch(existing._id, { title, body, editedAt: now, updatedAt: now });
  await refreshPostSearchText(ctx, existing._id);
}
