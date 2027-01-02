/**
 * Put-in markers (Phase 04, decision #7) — routable access points for the map + directions button.
 * A report `point` can be dropped mid-lake / on the ice, so it is NOT itself a put-in: `listForBody`
 * clusters the visible reports' points, snaps each cluster to the nearest shore/road edge, and merges
 * in any admin-set `official` markers, minus moderator-`hidden` coords. Directions always target a
 * put-in coord, never the on-water centroid (which would route you into the middle of the lake).
 *
 * The clustering/snap/geometry lives in `@skating/core` (`clusterPutIns` / `snapToEdge`) so it's pure
 * + tested; this module is the Convex glue + the moderator/admin mutations. The operator UI is the
 * lake editor's Put-ins tool (A06f) — this header promised it "in Phase 07" for three phases while
 * `setOfficial` and `hide` had no caller at all, which is exactly how nobody noticed.
 */

import {
  BAY_NAMES_MAX_SQM,
  canMakeOfficial,
  distanceToPolygonMeters,
  haversineMeters,
  type LatLng,
  MAX_PUT_IN_NAME_LENGTH,
  OPERATOR_PUT_IN_SNAP_MAX_M,
  snapToEdge,
  subAreaForPutIn,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { recomputeAccessKind } from './accessPoints';
import { type AuditReasonOrText, asUndoOf, composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { refreshBodyLibrary } from './lib/bodyLibrary';
import { refreshPostSearchText } from './lib/postSync';
import {
  loadPutInRows,
  type PutInMarker,
  putInMarkersForBody,
  putInReports,
} from './lib/putInMarkers';
import { LakeNames } from './lib/putInNames';
import { HIDE_SUPPRESS_METERS, isSuppressed } from './lib/putInSuppression';
import { activateOnEvidence } from './lib/standing';
import { UNDO_POLICY } from './lib/undoPolicy';
import { latLng } from './lib/validators';

export {
  loadPutInRows,
  PUT_IN_REPORT_SCAN,
  type PutInMarker,
  putInMarkersForBody,
} from './lib/putInMarkers';

import { resolveSubAreaForPutIn, stampCandidates } from './subAreas';

// The suppression rule itself lives in `lib/putInSuppression` (so `subAreas` can apply it without a
// module cycle); re-exported here because this is where readers of put-ins look for it.
export { isSuppressed };

// A launch's name is a label on a map pin, not a description — "Town Beach", not a paragraph about
// the town beach: `MAX_PUT_IN_NAME_LENGTH`, defined once in core's `textCaps` so the old editor's
// field takes the same number (B01-3o).

/**
 * The put-in markers for a water body (decision #7): admin `official` markers first (priority), then
 * `derived` clusters of visible reports' put-in points — each snapped to the nearest shore/road edge —
 * with any coord a moderator hid (or a report that opted out of `showPutIn`) removed. Returns `[]` for
 * an unknown body. Derived markers are approximate; official ones are accurate.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<PutInMarker[]> => {
    const body = await ctx.db.get(waterBodyId);
    if (!body) return [];
    return named(ctx, body, await putInMarkersForBody(ctx, body));
  },
});

const namesFor = (body: Doc<'waterBodies'>) =>
  [body._id, body.interiorPoint ?? body.centroid] as const;

/** The markers, each with what it's called: by the one rule the lake's list and its reports go by (D756). */
async function named(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  markers: PutInMarker[],
  lake = new LakeNames(ctx, ...namesFor(body)),
): Promise<PutInMarker[]> {
  if (markers.length === 0) return markers;
  const { names } = await lake.launches();
  const spots = markers.filter((m) => m.cluster === true);
  const bays = spots.length === 0 ? [] : await stampCandidates(ctx, body._id);
  const spotId = ({ lat, lng }: LatLng) => `${lat},${lng}`;
  const spotNames = await lake.spots(
    spots.map(({ coord }) => {
      const bay = subAreaForPutIn(coord, bays);
      return {
        id: spotId(coord),
        coord,
        ...(bay !== null && bay.surfaceAreaSqM <= BAY_NAMES_MAX_SQM ? { bay: bay.name } : {}),
      };
    }),
  );
  return markers.map((m) => {
    const called = m.cluster === true ? spotNames.get(spotId(m.coord)) : names.get(m.id);
    return called === undefined ? m : { ...m, called };
  });
}

// ── What staff see of the launches reports tell of, and of the hidden ones (D761) ──────────────

/** A lake's names as they'd be with nothing hidden: what staff call a hidden spot, and nobody else is told. */
class NamesWithNothingHidden extends LakeNames {
  override async hides(): Promise<boolean> {
    return false;
  }
}

/** A launch only skaters' reports tell of, as the console's Access tab lists it. */
export interface ReportedPutIn {
  /** Which of `listForBody`'s markers it is, by its place there: a live cluster has no id of its own. */
  mark: number;
  coord: LatLng;
  name: string | undefined;
  reportCount: number;
  lastUsedAt?: number;
  /** What a hide here would take along: every other launch within its reach, by name. */
  covers: string[];
}

/** One hide, for as long as it stands. */
export interface HiddenPutIn {
  id: Id<'putIns'>;
  coord: LatLng;
  /** What it was called before it was hidden, by what's there. */
  name: string | undefined;
  hiddenAt: number;
  /** Reports that say people got on here, and the last of them. */
  reportCount: number;
  lastUsedAt?: number;
  /** The other launches it keeps off the map. */
  covers: string[];
  /** Another hide reaches it too, so putting this one back doesn't show it. */
  hiddenTwice: boolean;
}

/**
 * For staff (`body.read`): the launches only reports tell of, what a hide of any launch here would take
 * along, and the hides standing. The lake's page has none of the hidden ones, which is why they're asked for apart.
 */
export const forStaff = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (
    ctx,
    { waterBodyId },
  ): Promise<{
    reported: ReportedPutIn[];
    /** Each stored launch a hide of which would take others along. */
    covering: { id: Id<'putIns'>; covers: string[] }[];
    hidden: HiddenPutIn[];
  }> => {
    await requireCapability(ctx, 'body.read');
    const body = await ctx.db.get(waterBodyId);
    if (!body) return { reported: [], covering: [], hidden: [] };
    const reports = await putInReports(ctx, waterBodyId);
    const { official, osm, persisted, hidden } = await loadPutInRows(ctx, waterBodyId);
    const stored = [...official, ...osm, ...persisted];

    /** Everything there, by name: each stored launch, a marina's every dock included, and each live cluster. */
    const placesBy = async (lake: LakeNames, nothingHidden: boolean) => {
      const markers = await putInMarkersForBody(ctx, body, { reports, nothingHidden });
      const clusters = (await named(ctx, body, markers, lake)).flatMap((m, mark) =>
        m.cluster === true ? [{ ...m, mark, name: m.called }] : [],
      );
      const { names } = await lake.launches();
      const launches = stored
        .filter((r) => nothingHidden || !isSuppressed(r.coord, hidden))
        .map((r) => ({ id: r._id, coord: r.coord, name: names.get(r._id) }));
      return { launches, clusters, all: [...launches, ...clusters] };
    };
    type Place = Awaited<ReturnType<typeof placesBy>>['all'][number];
    const within = (coord: LatLng, places: readonly Place[]) =>
      places
        .map((place) => ({ place, off: haversineMeters(coord, place.coord) }))
        .filter(({ off }) => off <= HIDE_SUPPRESS_METERS)
        .sort((a, b) => a.off - b.off)
        .map(({ place }) => place);
    const namesOf = (places: readonly Place[]) =>
      places.flatMap(({ name }) => (name === undefined ? [] : [name]));

    const now = await placesBy(new LakeNames(ctx, ...namesFor(body)), false);
    const coversOf = (one: Place) =>
      namesOf(within(one.coord, now.all).filter((other) => other !== one));
    const answer = {
      reported: now.clusters.map((c) => ({
        mark: c.mark,
        coord: c.coord,
        name: c.name,
        reportCount: c.reportCount ?? 0,
        ...(c.lastUsedAt !== undefined ? { lastUsedAt: c.lastUsedAt } : {}),
        covers: coversOf(c),
      })),
      covering: now.launches.flatMap((one) => {
        const covers = coversOf(one);
        return covers.length === 0 ? [] : [{ id: one.id, covers }];
      }),
    };
    if (hidden.length === 0) return { ...answer, hidden: [] };

    const lake = new NamesWithNothingHidden(ctx, ...namesFor(body));
    const before = await placesBy(lake, true);
    const spots: HiddenPutIn[] = [];
    for (const row of hidden) {
      const [it, ...others] = within(row.coord, before.all);
      const told = before.clusters.filter((c) => c === it || others.includes(c));
      const last = Math.max(...told.map((c) => c.lastUsedAt ?? Number.NEGATIVE_INFINITY));
      // With nothing there any more (the reports taken down), by where it is.
      const [bare] = it
        ? []
        : await named(ctx, body, [{ coord: row.coord, source: 'derived', cluster: true }], lake);
      spots.push({
        id: row._id,
        coord: row.coord,
        name: it === undefined ? bare?.called : it.name,
        hiddenAt: row.createdAt,
        reportCount: told.reduce((n, c) => n + (c.reportCount ?? 0), 0),
        ...(Number.isFinite(last) ? { lastUsedAt: last } : {}),
        covers: namesOf(others),
        hiddenTwice: isSuppressed(
          row.coord,
          hidden.filter((other) => other !== row),
        ),
      });
    }
    return { ...answer, hidden: spots.sort((a, b) => b.hiddenAt - a.hiddenAt) };
  },
});

/**
 * Admin/moderator: add an `official` put-in marker (accurate, priority styling). Writes a
 * `moderationActions` audit row for accountability.
 *
 * The operator UI is the lake editor's Put-ins tool (A06f) — arm, click the canvas, save. This
 * mutation shipped in Phase 04 with a comment promising that UI "in Phase 07" and went unwired for
 * three phases while the admin card linked to the public map, which never grew a control either.
 *
 * `name` is optional and new with that UI. An `osm` launch arrives with whatever OSM called it and a
 * `derived` one is called by where it stands (`resolvePutInName`), so a hand-placed launch was the
 * one rung that could never be named — despite being the rung where somebody actually knows.
 */
export const setOfficial = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    coord: latLng,
    name: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { waterBodyId, coord, name, reason }) => {
    const actor = await requireCapability(ctx, 'body.access');
    return (await placePutInImpl(ctx, actor, { waterBodyId, coord, name, reason })).putInId;
  },
});

/**
 * `setOfficial`'s body — also what undoing a placement's undo runs (D313: placing has an undo,
 * every one), so the snap, the far-from-water refusal and the put-in's after-effects apply to the
 * redo too. The row records `direction: 'placed'` so its undo knows what it is.
 */
export async function placePutInImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    waterBodyId: Id<'waterBodies'>;
    coord: { lat: number; lng: number };
    name?: string | undefined;
    reason?: string | undefined;
  },
): Promise<{ putInId: Id<'putIns'>; actionId: Id<'moderationActions'> }> {
  const { waterBodyId, coord, name, reason } = args;
  const body = await ctx.db.get(waterBodyId);
  if (!body) throw new ConvexError('Water body not found');
  const trimmedName = name?.trim();
  if (trimmedName && trimmedName.length > MAX_PUT_IN_NAME_LENGTH) {
    throw new ConvexError(
      `Keep the name under ${MAX_PUT_IN_NAME_LENGTH} characters — it labels a pin on a map.`,
    );
  }

  // **Snap to the shoreline, like every other rung already does** (A06f). `derived` clusters are
  // snapped in `listForBody` because a report's `point` is where somebody *skated*, which is often
  // mid-lake; the import puts `osm` launches on the shore, or on a pier or beach that reaches it (D509). `official` — the one rung a human
  // places by hand — was the only one stored raw, so an operator's click landed exactly where they
  // tapped and a slightly-off tap left a pin floating on the water.
  //
  // That is not merely untidy. A put-in coord is the **directions destination** (D#7), and the
  // stated reason put-ins exist at all is that routing to a point on the water sends someone into
  // the middle of the lake. A hand-placed floating pin reintroduces precisely that, one lake at a
  // time.
  const polygon = body.polygon as unknown as Polygon | MultiPolygon;
  const outsideM = distanceToPolygonMeters(coord, polygon);
  if (outsideM > OPERATOR_PUT_IN_SNAP_MAX_M) {
    throw new ConvexError(
      `That point is ${Math.round(outsideM)} m from the water — too far to snap to the shore. If you meant the parking, place a parking area instead.`,
    );
  }
  const snapped = snapToEdge(coord, polygon);
  // The bay this launch serves (A09) — by distance to the bay's outline, since the coord was just
  // snapped onto the shoreline that outline traces. Absent on the ~99% of bodies with no bays.
  const subAreaId = await resolveSubAreaForPutIn(ctx, waterBodyId, snapped);

  const id = await ctx.db.insert('putIns', {
    waterBodyId,
    coord: snapped,
    source: 'official',
    status: 'visible',
    // Absent rather than empty, so `resolvePutInName` falls back to the compass label instead of
    // rendering a launch with a blank name.
    ...(trimmedName ? { name: trimmedName } : {}),
    ...(subAreaId !== undefined ? { subAreaId } : {}),
    createdByUserId: actor._id,
    createdAt: Date.now(),
  });
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_put_in', // a dedicated verb — placing an official marker, not un-hiding one
    targetType: 'waterbody',
    targetId: waterBodyId,
    reason:
      reason ??
      (trimmedName ? composed`Set official put-in: ${trimmedName}` : 'Set official put-in'),
    // The **snapped** coord, which is what was stored — an audit row recording the raw click
    // would describe a marker that never existed.
    metadata: {
      coord: snapped,
      putInId: id,
      direction: 'placed',
      ...(trimmedName ? { name: trimmedName } : {}),
    },
    createdAt: Date.now(),
  });
  // Standing (A07b, founder call): an official put-in on a dormant body brings it back — a human
  // saying "you can get on the ice here" is evidence of access, and access is what the seed
  // partitions on. And it keeps the body active through the July rollover for as long as it is
  // saved and not hidden (D245, reversing D177's "a put-in alone does not keep a body active").
  // Then the denormalized `accessKind`, recomputed from the visible put-ins (PR #43 review), and
  // the library row — the steps every put-in write owes, shared with `promote`.
  await afterPutInChange(ctx, waterBodyId, true);
  return { putInId: id, actionId };
}

// ── Undoing a placement (D313) ───────────────────────────────────────────────────────────────

/**
 * How many of a body's access alerts a placement's undo reads to see whether one was filed on the
 * launch since. A body holds a handful across seasons; past this the check is refused, not guessed.
 */
export const PLACEMENT_ALERTS_READ = 100;

/** What a body with more alerts than the check reads is told: refused, not decided on a window. */
export const PLACEMENT_ALERTS_UNCHECKED =
  'This body has more access alerts than one check can read, so this put-in can’t be removed here. Hide it instead.';

/**
 * **Why removing a put-in placed by hand is refused**, or `null` — one rule for the undo's offer and
 * its write. The undo removes the row outright (a `hidden` row would suppress every launch near the
 * spot, which is a different statement), so it is offered only while nothing hangs off the put-in:
 *
 * - it is still the launch that was placed — there, by that name, official and visible;
 * - nobody has linked a lot to it, set its approach or posted a rule on it (the console's own later
 *   writes, audited on the put-in, so they don't overtake the body's row);
 * - no skater has attached a photo of it, filed an access alert on it, or filed a report naming it
 *   as their put-in (founder call, 2026-11-25: a report from it is a use, D313).
 *
 * Past any of these the launch is hidden instead, which keeps its history.
 */
export function placementRefusalOf(
  row: Doc<'putIns'> | null,
  expected: LaunchAsRecorded,
  hangsOff: {
    photo: boolean;
    alerts: readonly { putInId?: Id<'putIns'> | undefined }[];
    /** A skater's report names it as their put-in (founder call, 2026-11-25: that's a use). */
    report: boolean;
  },
): string | null {
  if (!row) return 'That put-in is already gone.';
  if (
    row.source !== 'official' ||
    row.status !== 'visible' ||
    row.coord.lat !== expected.coord.lat ||
    row.coord.lng !== expected.coord.lng ||
    (row.name ?? null) !== expected.name
  ) {
    return 'That put-in changed since it was placed, so undo can’t remove it now.';
  }
  if (row.parkingAreaId !== undefined) {
    return 'A lot is linked to that put-in now. Unlink it first, then undo.';
  }
  if (row.approachKindOverride !== undefined || row.postedAccess !== undefined) {
    return 'That put-in has its own approach or posted rule now, so undo can’t remove it. Hide it instead.';
  }
  if (hangsOff.photo) return 'Someone added a photo of that put-in. Hide it instead.';
  if (hangsOff.report) return 'A skater’s report names that put-in. Hide it instead.';
  if (hangsOff.alerts.length > PLACEMENT_ALERTS_READ) return PLACEMENT_ALERTS_UNCHECKED;
  if (hangsOff.alerts.some((a) => a.putInId === row._id)) {
    return 'Someone filed an access alert on that put-in. Hide it instead.';
  }
  return null;
}

/** A photo of the launch, for {@link placementRefusalOf}: is there one. */
export function placementPhoto(ctx: QueryCtx | MutationCtx, putInId: Id<'putIns'>) {
  return ctx.db
    .query('accessPhotos')
    .withIndex('by_put_in', (q) => q.eq('putInId', putInId))
    .first();
}

/** A report naming the launch as its put-in, for {@link placementRefusalOf}: is there one. */
export function placementReport(ctx: QueryCtx | MutationCtx, putInId: Id<'putIns'>) {
  return ctx.db
    .query('reports')
    .withIndex('by_put_in', (q) => q.eq('putInId', putInId))
    .first();
}

/** A body's access alerts, every status, newest first — the check reads one past its bound. */
export function bodyAlerts(ctx: QueryCtx | MutationCtx, waterBodyId: Id<'waterBodies'>) {
  return ctx.db
    .query('accessAlerts')
    .withIndex('by_water_body_status_kind_expires_at', (q) => q.eq('waterBodyId', waterBodyId))
    .order('desc');
}

/**
 * Undo a placement: the put-in removed — its row deleted, so no skater sees a trace of it — when
 * {@link placementRefusalOf} allows. Written as `set_put_in` with `direction: 'unplaced'`, recording
 * where it was and what it was called, so undoing this places it again.
 */
export async function unplacePutInImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { putInId: Id<'putIns'>; expected: LaunchAsRecorded; reason: string },
): Promise<void> {
  const row = await ctx.db.get(args.putInId);
  const refused = placementRefusalOf(row, args.expected, {
    photo: (await placementPhoto(ctx, args.putInId)) !== null,
    report: (await placementReport(ctx, args.putInId)) !== null,
    alerts: row ? await bodyAlerts(ctx, row.waterBodyId).take(PLACEMENT_ALERTS_READ + 1) : [],
  });
  if (refused !== null || !row) throw new ConvexError(refused ?? 'That put-in is already gone.');
  await ctx.db.delete(row._id);
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_put_in',
    targetType: 'waterbody',
    targetId: row.waterBodyId,
    reason: args.reason,
    metadata: {
      putInId: row._id,
      coord: row.coord,
      direction: 'unplaced',
      ...(row.name !== undefined ? { name: row.name } : {}),
    },
    createdAt: Date.now(),
  });
  // No evidence either way: the body's standing stays as it is; its access kind and row are read
  // again without the launch.
  await afterPutInChange(ctx, row.waterBodyId, false);
}

// ── Hiding a launch, and putting it back (decision #7, D761) ────────────────────────────────────

/**
 * Moderator: hide a put-in coord (decision #7). Writes a `hidden` suppression row so the coord stays
 * suppressed even after re-clustering (one action outlives however many reports feed the marker), plus
 * a `moderationActions` audit row. A `reason` is required (accountability).
 *
 * Nothing else is touched, so taking that row away again ({@link unhide}) brings back exactly what was there.
 */
export const hide = mutation({
  args: { waterBodyId: v.id('waterBodies'), coord: latLng, reason: v.string() },
  handler: async (ctx, { waterBodyId, coord, reason }) => {
    const actor = await requireCapability(ctx, 'body.access');
    if (reason.trim().length === 0) throw new ConvexError('A reason is required');
    return hidePutInImpl(ctx, actor, { waterBodyId, coord, reason });
  },
});

/**
 * Why hiding a spot is refused, or `null`: one rule for the write and for the offer to undo a put-back. Hidden
 * already, by a second press or another moderator, it would take two undos to bring back. Its caller reads
 * {@link SUPPRESSION_ROWS_READ} and one more, as `launchRefusalOf`'s does.
 */
export function hideRefusalOf(
  body: Doc<'waterBodies'> | null,
  coord: LatLng,
  hidden: readonly { coord: LatLng }[],
): string | null {
  if (!body) return 'Water body not found';
  if (body.dedupStatus === 'merged') {
    return 'This body was merged into another — edit the body it was merged into';
  }
  if (hidden.length > SUPPRESSION_ROWS_READ) return SUPPRESSION_UNCHECKED;
  return isSuppressed(coord, hidden) ? 'That put-in is hidden already.' : null;
}

/** `hide`'s body, and what undoing a put-back runs. */
export async function hidePutInImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { waterBodyId: Id<'waterBodies'>; coord: LatLng; reason: string },
): Promise<{ putInId: Id<'putIns'>; actionId: Id<'moderationActions'>; undoNeedsReason: boolean }> {
  const { waterBodyId, coord, reason } = args;
  const refused = hideRefusalOf(
    await ctx.db.get(waterBodyId),
    coord,
    await hiddenLaunches(ctx, waterBodyId).take(SUPPRESSION_ROWS_READ + 1),
  );
  if (refused !== null) throw new ConvexError(refused);
  // Stamped like any other row (A09), so a bay-scoped access read can find the suppression rows
  // that apply to its shore without re-deriving them from the coordinate.
  const subAreaId = await resolveSubAreaForPutIn(ctx, waterBodyId, coord);
  const putInId = await ctx.db.insert('putIns', {
    waterBodyId,
    coord,
    source: 'derived',
    status: 'hidden',
    ...(subAreaId !== undefined ? { subAreaId } : {}),
    createdByUserId: actor._id,
    createdAt: Date.now(),
  });
  // On the hide's own row, not the body: a later change to the lake doesn't take its undo away.
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'hide',
    targetType: 'putIn',
    targetId: putInId,
    reason,
    metadata: { waterBodyId, coord },
    createdAt: Date.now(),
  });
  // ⚠ **This one is not a no-op, and it is the case the review found.** A hide suppresses every
  // launch within `DEFAULT_PUTIN_MERGE_METERS` of the coord, so hiding a lake's only hike-in launch
  // has to take the Hike-In chip with it — otherwise the map draws no marker while the card still
  // warns about a walk to a launch that is no longer there.
  await afterPutInChange(ctx, waterBodyId, false);
  await ctx.scheduler.runAfter(0, internal.putIns.refreshLineSearch, { waterBodyId });
  return { putInId, actionId, undoNeedsReason: false };
}

/** Why putting a hidden spot back is refused, or `null`. */
export const unhideRefusalOf = (row: Doc<'putIns'> | null): string | null =>
  row?.status === 'hidden' ? null : 'That put-in isn’t hidden any more.';

/**
 * Moderator: put a hidden spot back, from its row on the Access tab. It's the undo of the hide, whenever it's
 * pressed, so History shows the one undone by the other. It gives something back, so it asks no reason.
 */
export const unhide = mutation({
  args: { putInId: v.id('putIns') },
  handler: async (ctx, { putInId }) => {
    const actor = await requireCapability(ctx, 'body.access');
    const hid = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'putIn').eq('targetId', putInId))
      .order('desc')
      .first();
    // One hidden before its row said which spot it was about has only its own line in History.
    if (hid?.action !== 'hide') {
      return unhidePutInImpl(ctx, actor, { putInId, reason: 'Put a hidden put-in back' });
    }
    return asUndoOf(ctx, hid._id, () =>
      unhidePutInImpl(ctx, actor, { putInId, reason: composed`Undid hide: ${hid.reason}` }),
    );
  },
});

/** `unhide`'s body, and what undoing a hide runs: the one row it wrote goes, and nothing else changes. */
export async function unhidePutInImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { putInId: Id<'putIns'>; reason: AuditReasonOrText },
): Promise<{ actionId: Id<'moderationActions'>; undoNeedsReason: boolean }> {
  const row = await ctx.db.get(args.putInId);
  const refused = unhideRefusalOf(row);
  if (refused !== null || !row) throw new ConvexError(refused ?? 'That put-in no longer exists');
  // The audit row first, while the row is there to say whose History it's in.
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'restore',
    targetType: 'putIn',
    targetId: row._id,
    reason: args.reason,
    metadata: { waterBodyId: row.waterBodyId, coord: row.coord },
    createdAt: Date.now(),
  });
  await ctx.db.delete(row._id);
  await afterPutInChange(ctx, row.waterBodyId, false);
  await ctx.scheduler.runAfter(0, internal.putIns.refreshLineSearch, {
    waterBodyId: row.waterBodyId,
  });
  return { actionId, undoNeedsReason: true };
}

/**
 * What a search of Latest finds on this lake, after a place on it is hidden or a hide is taken back: a line
 * about a spot somebody placed is found by only while the spot isn't hidden (`postSearchText`). A report with
 * no such line costs its own read. Whatever takes a hide back schedules this too.
 */
export const refreshLineSearch = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), cursor: v.optional(v.string()) },
  handler: async (ctx, { waterBodyId, cursor }) => {
    const page = await ctx.db
      .query('reports')
      .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
      .paginate({ cursor: cursor ?? null, numItems: LINE_SEARCH_BATCH });
    const posts = new Set(
      page.page.flatMap((r) =>
        r.gettingOnNote !== undefined && r.postId !== undefined ? [r.postId] : [],
      ),
    );
    for (const postId of posts) await refreshPostSearchText(ctx, postId);
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.putIns.refreshLineSearch, {
        waterBodyId,
        cursor: page.continueCursor,
      });
  },
});

/**
 * Reports a pass reads. A post is at most `POST_MAX_REPORTS` more, and each can want its place on a long shore
 * measured (about 2 ms), so every one having a line still fits a transaction's second.
 */
const LINE_SEARCH_BATCH = 10;

// ── Making a launch official in place (B01-3d) ───────────────────────────────────────────────

/** What a promotion replaced, so its undo can put it back. */
interface PromotionPrev {
  source: 'osm' | 'derived';
  name: string | null;
  createdByUserId: Id<'profiles'> | null;
}

/** A launch's name, normalized at the edge: whitespace collapsed, capped like `setOfficial`'s. */
function putInName(raw: string | undefined): string | undefined {
  const name = raw?.replace(/\s+/g, ' ').trim();
  if (!name) return undefined;
  if (name.length > MAX_PUT_IN_NAME_LENGTH) {
    throw new ConvexError(
      `Keep the name under ${MAX_PUT_IN_NAME_LENGTH} characters — it labels a pin on a map.`,
    );
  }
  return name;
}

/** The stored put-in a promotion acts on, with the refusals every direction shares. */
async function promotableRow(
  ctx: MutationCtx,
  putInId: Id<'putIns'>,
): Promise<{ row: Doc<'putIns'>; body: Doc<'waterBodies'> }> {
  const row = await ctx.db.get(putInId);
  const refused = await launchRefusal(ctx, row);
  if (refused !== null || !row) throw new ConvexError(refused ?? 'That put-in no longer exists');
  const body = await ctx.db.get(row.waterBodyId);
  if (!body) throw new ConvexError('Water body not found');
  if (body.dedupStatus === 'merged') {
    throw new ConvexError('This body was merged into another — edit the body it was merged into');
  }
  return { row, body };
}

/**
 * Why a promotion, or its undo, is refused on this launch as it stands — gone, hidden, or at a spot a
 * moderator hid another launch — or `null`. One rule for the write and for whether its undo is offered
 * (B01-3d): a hide is audited on the put-in, and an import moves or drops launches with no row, so
 * neither overtakes the body's `set_put_in` row. (A merged-away body is the merge's own row on it.)
 */
export async function launchRefusal(
  ctx: QueryCtx | MutationCtx,
  row: Doc<'putIns'> | null,
): Promise<string | null> {
  if (!row) return 'That put-in no longer exists';
  return launchRefusalOf(
    row,
    await hiddenLaunches(ctx, row.waterBodyId).take(SUPPRESSION_ROWS_READ + 1),
  );
}

/** What a body with more hidden launches than the check reads is told: refused, not guessed. */
export const SUPPRESSION_UNCHECKED =
  'This body has more hidden put-ins than one check can read, so this can’t be done here.';

/**
 * {@link launchRefusal} on the hidden launches its caller read — one rule, however they're read. The
 * caller reads {@link SUPPRESSION_ROWS_READ} and one more: past the bound the spot can't be checked
 * against every hidden launch, so it is refused rather than decided on a window of them (PR #170).
 */
export function launchRefusalOf(
  row: Doc<'putIns'>,
  hidden: readonly { coord: { lat: number; lng: number } }[],
): string | null {
  if (row.status !== 'visible')
    return 'That put-in is hidden — a moderator said it is not a way in';
  if (hidden.length > SUPPRESSION_ROWS_READ) return SUPPRESSION_UNCHECKED;
  if (isSuppressed(row.coord, hidden)) {
    return 'A moderator hid a put-in at this spot — it is not a way in';
  }
  return null;
}

/** A body's hidden launches, as the suppression check reads them. */
export function hiddenLaunches(ctx: QueryCtx | MutationCtx, waterBodyId: Id<'waterBodies'>) {
  return ctx.db
    .query('putIns')
    .withIndex('by_water_body_status', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('status', 'hidden'),
    );
}

/** A launch as an undo recorded it: where it was and what it was called. */
export interface LaunchAsRecorded {
  coord: { lat: number; lng: number };
  name: string | null;
}

/**
 * Why promoting or demoting a launch is refused for its source and the launch the undo recorded, or
 * `null` — the checks `launchRefusal` leaves to the direction.
 */
export function directionRefusal(
  row: Doc<'putIns'>,
  direction: 'promote' | 'demote',
  expected: LaunchAsRecorded | undefined,
): string | null {
  if (direction === 'promote' && row.source === 'official')
    return 'That put-in is already official';
  if (direction === 'demote' && row.source !== 'official')
    return 'That put-in is no longer official';
  if (
    expected !== undefined &&
    (row.coord.lat !== expected.coord.lat ||
      row.coord.lng !== expected.coord.lng ||
      (row.name ?? null) !== expected.name)
  ) {
    return direction === 'promote'
      ? 'That put-in changed since — undo is not safe now'
      : 'That put-in changed since it was made official — undo is not safe now';
  }
  return null;
}

/**
 * Hidden coordinates a promotion checks its launch against (a body holds a handful) — and so the
 * documents its undo's refusal reads, which its share reserves (`refusalCost`, `lib/undoHandlersBody`).
 */
export const SUPPRESSION_ROWS_READ = 200;

/**
 * Moderator: make a stored launch official **in place** (B01-3d, `body.access`) — the Access tab's
 * *Make official*. The same row, point and bay; its parking, its walk and its approach-kind override
 * kept; the name set only when one is given. `setOfficial` stays for placing a new point.
 *
 * **Which launches:** the stored rows the Access tab lists (`accessForBody`) — an `osm` launch, or a
 * persisted `derived` one. A live report cluster has no row and never appears in that list; making
 * one official is placing a point there (`setOfficial` at its coordinate, which then wins over the
 * cluster on the map). Refused: an official, hidden or suppressed launch, one on a merged-away body,
 * or a missing one.
 *
 * Returns `{ putInId, actionId, undoNeedsReason }` so the console's toast can undo it directly.
 */
export const promote = mutation({
  args: { putInId: v.id('putIns'), name: v.optional(v.string()), reason: v.optional(v.string()) },
  handler: async (ctx, { putInId, name, reason }) => {
    const actor = await requireCapability(ctx, 'body.access');
    return promotePutInImpl(ctx, actor, { putInId, name, reason });
  },
});

/** `promote`'s body — also what undoing its undo runs (D226). */
export async function promotePutInImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    putInId: Id<'putIns'>;
    name?: string | undefined;
    reason?: string | undefined;
    /** The launch as the undo it redoes left it — refused if it moved or was renamed since. */
    expected?: LaunchAsRecorded;
  },
): Promise<{ putInId: Id<'putIns'>; actionId: Id<'moderationActions'>; undoNeedsReason: boolean }> {
  const { row, body } = await promotableRow(ctx, args.putInId);
  const refused = directionRefusal(row, 'promote', args.expected);
  // The one rule every control that offers it reads (core's `canMakeOfficial`).
  const launch = { id: row._id, source: row.source };
  if (refused !== null || !canMakeOfficial(launch)) {
    throw new ConvexError(refused ?? 'That put-in is already official');
  }
  const name = putInName(args.name);
  const prev: PromotionPrev = {
    source: launch.source,
    name: row.name ?? null,
    createdByUserId: row.createdByUserId ?? null,
  };
  await ctx.db.patch(row._id, {
    source: 'official',
    createdByUserId: actor._id,
    ...(name !== undefined ? { name } : {}),
  });
  const after = name ?? row.name;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_put_in',
    targetType: 'waterbody',
    targetId: body._id,
    reason:
      args.reason?.trim() ||
      (after ? composed`Made the put-in official: ${after}` : 'Made the put-in official'),
    metadata: {
      putInId: row._id,
      coord: row.coord,
      direction: 'promoted',
      ...(after ? { name: after } : {}),
      prev,
    },
    createdAt: Date.now(),
  });
  await afterPutInChange(ctx, body._id, true);
  return {
    putInId: row._id,
    actionId,
    undoNeedsReason: UNDO_POLICY.set_put_in.takesAway('promoted'),
  };
}

/**
 * Undo a promotion: the source and name it replaced, the row, its lot and its walk left as they are.
 * Refused — by the same checks a promotion takes — when the launch changed since: hidden or
 * suppressed, moved, no longer official, or renamed.
 */
export async function demotePutInImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    putInId: Id<'putIns'>;
    prev: PromotionPrev;
    expected: LaunchAsRecorded;
    reason: string;
  },
): Promise<void> {
  const { row, body } = await promotableRow(ctx, args.putInId);
  const refused = directionRefusal(row, 'demote', args.expected);
  if (refused !== null) throw new ConvexError(refused);
  await ctx.db.patch(row._id, {
    source: args.prev.source,
    name: args.prev.name ?? undefined,
    createdByUserId: args.prev.createdByUserId ?? undefined,
  });
  await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_put_in',
    targetType: 'waterbody',
    targetId: body._id,
    reason: args.reason,
    metadata: {
      putInId: row._id,
      coord: row.coord,
      direction: 'demoted',
      prev: { source: 'official', name: row.name ?? null },
      ...(args.prev.name !== null ? { name: args.prev.name } : {}),
    },
    createdAt: Date.now(),
  });
  // A visible launch keeps a body active either way: demoting it never shelves one.
  await afterPutInChange(ctx, body._id, false);
}

/** What every put-in write owes after it: the body back if it was shelved, its access kind, its row. */
async function afterPutInChange(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  evidence: boolean,
): Promise<void> {
  if (evidence) await activateOnEvidence(ctx, waterBodyId, 'put_in');
  await recomputeAccessKind(ctx, waterBodyId);
  await refreshBodyLibrary(ctx, waterBodyId);
}
