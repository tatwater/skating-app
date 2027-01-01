/**
 * Named landmarks (D202) — the islands, points, reference bays, narrows, river mouths, bridges,
 * marinas, lighthouses, dams, shore towns and shore establishments a body is steered by.
 *
 * Three writers, one table:
 *
 * - **The ETL** (`scripts/etl load-landmarks`) — OSM + GNIS, matched to a body *offline* against a
 *   geometry export (`listBodyGeometry`), then written in batches of whole bodies (`importBatch`).
 *   Matching here, per point, would read the candidate body's polygon once per landmark —
 *   Champlain's ~300 KB for each of its several hundred — the A06d parking pass's 105 GB mistake.
 * - **A moderator** on the lake editor: drop a point, name it, pick a kind; rename, move, re-kind,
 *   remove, restore. An edit sets `moderatorEditedAt`, and a re-run of the ETL then leaves the name,
 *   kind and point alone.
 * - **The chord tool**, when a landmark is promoted to a bay (`retireAsPromoted`).
 *
 * One reader shape: `listForBody`, bounded per body and never viewport-wide, carrying the prominence
 * and label zoom both maps sort and filter by. A landmark is a label, never a place: nothing here
 * links to a page, and nothing here says anything about the ice (D3).
 */

import {
  externalIdFits,
  LANDMARK_KINDS,
  type LandmarkKind,
  type LandmarkSourceCheck,
  landmarkDropsHeld,
  landmarkIdsToKeep,
  landmarkLabelMinZoom,
  landmarkProminence,
  landmarkSourceCheck,
  landmarkSourceReasons,
  landmarkSourcesVouch,
  landmarksAreSamePlace,
  MAX_LANDMARK_EXTERNAL_ID_CHARS,
  MAX_LANDMARKS_PER_BODY,
  nextLandmarkSourceBar,
  normalizeLandmarkNames,
  otherMouthsOf,
} from '@skating/core';
import type { WithoutSystemFields } from 'convex/server';
import { ConvexError, getDocumentSize, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { type AuditReasonOrText, capturingAudit, composed } from './lib/audit';
import { requireCapability } from './lib/auth';
import { queueLibraryRefresh, refreshBodyLibrary } from './lib/bodyLibrary';
import {
  drawNamesAllowance,
  NAMES_BOUNDS,
  namesAllowanceLeft,
  refreshBodyNames,
  setNamesAllowance,
} from './lib/bodyNames';
import {
  assertNotABayName,
  assertNotDuplicate,
  auditLandmark,
  bayNaming,
  identityOf,
  isCatalogsLive,
  LandmarkRowIndex,
  landmarkEditRefusal,
  landmarksForBody,
  liveBaysForNaming,
  liveLandmarksForBody,
  placeCorpusName,
  removedLandmarksForBody,
  subAreaFor,
} from './lib/landmarkRows';
import { assertListUnchanged } from './lib/listCas';
import { isListed } from './lib/listing';
import { approveNamedLandmarkRequest } from './lib/requestDecisions';
import { latLng, literals } from './lib/validators';
import { stampCandidates, subAreasForBody, toCandidates } from './subAreas';

/** The label-ready view of a row: what both maps and the sheet read. */
function toView(row: Doc<'bodyLandmarks'>) {
  const input = {
    kind: row.kind,
    areaSqM: row.areaSqM,
    corpusMessages: row.corpusMessages,
    reportCount: row.reportCount,
  };
  const otherMouths = otherMouthsOf(row);
  return {
    _id: row._id,
    name: row.name,
    kind: row.kind,
    point: row.point,
    aliases: row.aliases,
    ...(row.subAreaId !== undefined ? { subAreaId: row.subAreaId } : {}),
    ...(row.areaSqM !== undefined ? { areaSqM: row.areaSqM } : {}),
    ...(otherMouths.length > 0 ? { otherMouths } : {}),
    prominence: landmarkProminence(input),
    minZoom: landmarkLabelMinZoom({ ...input, lat: row.point.lat }),
  };
}

export type LandmarkView = ReturnType<typeof toView>;

/**
 * The live landmarks on one body, most prominent first — the map's label layer, the sheet's list.
 * Public, like the body's hazards and put-ins: a name on a map is not personal data.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const rows = await liveLandmarksForBody(ctx, waterBodyId);
    return rows
      .map(toView)
      .sort((a, b) => b.prominence - a.prominence || a.name.localeCompare(b.name));
  },
});

/**
 * Moderator: every landmark on a body, removed ones flagged — the lake editor's list, which offers a
 * restore. Carries the provenance a moderator needs to judge a row (where it came from, whether a
 * person already vouched for it).
 */
export const listForEditor = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const rows = await landmarksForBody(ctx, waterBodyId);
    return rows
      .map((row) => ({
        ...toView(row),
        source: row.source,
        externalIds: row.externalIds,
        ...(row.corpusMessages !== undefined ? { corpusMessages: row.corpusMessages } : {}),
        ...(row.moderatorEditedAt !== undefined
          ? { moderatorEditedAt: row.moderatorEditedAt }
          : {}),
        ...(row.removedAt !== undefined ? { removedAt: row.removedAt } : {}),
        ...(row.catalogDroppedAt !== undefined ? { catalogDroppedAt: row.catalogDroppedAt } : {}),
        ...(row.mergedIntoId !== undefined ? { mergedIntoId: row.mergedIntoId } : {}),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The ETL's two ends
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Listed bodies with their geometry, paged — the one read of the corpus the landmark ETL makes, so
 * that every point is matched offline rather than by a per-point lookup here.
 *
 * **A byte budget, not a row budget** (`sweepBodySummaries`): `paginate` reads whole documents, and
 * this returns every polygon it reads, so a page is bounded by the read *and* the return cap (16 MB
 * each). Twenty a page puts even an all-giants page (Champlain is ~300 KB) at a third of that. The
 * whole walk reads each body once — ~45 MB over ~25,000 bodies — which is less than the per-point
 * lookups it replaces would have cost at Champlain's shore alone.
 */
export const listBodyGeometry = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(50, Math.max(1, batchSize ?? 20));
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });
    const bodies = page.page.filter(isListed).map((body) => ({
      _id: body._id,
      name: body.name,
      states: body.states,
      polygon: body.polygon,
      bbox: body.bbox,
      surfaceAreaSqM: body.surfaceAreaSqM,
    }));
    return { bodies, cursor: page.continueCursor, isDone: page.isDone };
  },
});

const importedLandmark = v.object({
  name: v.string(),
  kind: literals(LANDMARK_KINDS),
  point: latLng,
  areaSqM: v.optional(v.number()),
  /** `osm` or `gnis` — which catalog the row's name and point came from. */
  source: v.union(v.literal('osm'), v.literal('gnis')),
  externalIds: v.array(v.string()),
  aliases: v.array(v.string()),
  corpusMessages: v.optional(v.number()),
});

/**
 * Load landmarks for a batch of bodies — **dry unless `dryRun: false`**, as every loader in
 * `scripts/etl` is. Batched across bodies because ten thousand bodies carry one or two landmarks
 * each, and one `convex run` per body would be hours of process spawns for seconds of writes. The
 * loader packs batches by landmark count and **never splits a body**: each line is the run's whole
 * list for its body, which is what lets the resolution below be exact and the drop below be safe.
 *
 * **Resolve, then write — one write per row per call.** Each candidate finds its row by any shared
 * upstream id, else by core's `landmarksAreSamePlace` (a candidate with no row joins another new
 * candidate the same way), and the candidates that resolve to one row are applied together: the
 * first sets the name, kind and point, and the group's ids and spellings are its ids and aliases. So
 * a row the catalogs own takes this run's aliases — an alias a later run drops leaves — and two
 * candidates for one row cannot take turns overwriting it, run after run.
 *
 * Skipped or held, and counted: a name empty or longer than a place name (`invalidName`); a
 * candidate named for one of the body's live bays (`alreadyBay`); a
 * removed row stays removed (a re-run must not resurrect what a moderator took down); a moderator's
 * row keeps its name, kind, point and spellings and only gains ids, spellings and the corpus count;
 * a new row past `MAX_LANDMARKS_PER_BODY` is refused (`overCap`) — the cap is enforced here so the
 * read can trust it. A body no longer listed is skipped whole: the export it was matched against is
 * older than this call, and a lake removed in between should not gain labels. Counts are per row.
 *
 * **What a run stopped placing leaves (`dropped`).** A line marked `complete` is everything the
 * catalogs place on that body — the transform marks a body complete only when the run read every
 * state it lies in, and writes an empty line for a covered body it placed nothing on. A catalog row
 * on a complete body that no candidate resolved to is retired with `catalogDroppedAt` — soft, so the
 * ids that point at it still resolve — and a later run that places it again brings it back
 * (`returned`). Only the catalogs' own rows: a moderator's row, or one a moderator edited, is theirs.
 *
 * **Only when the sources vouch.** `complete` retires nothing unless the run's per-source counts
 * (`sources`) clear the bar this deployment accepted (`landmarkSourceCheck`, each source's highest
 * accepted count) — a truncated extract is not a removal, and the first complete load on a
 * deployment only sets the bar. And a lake about to lose more than half its catalog rows holds them (`dropsHeld`,
 * `landmarkDropsHeld`). Each has its own override, on the operator's word — `acceptSourceDrop`,
 * `acceptMassDrop` — so excusing a real catalog shrink never also switches off the brake.
 */
type ImportCounts = {
  created: number;
  updated: number;
  unchanged: number;
  removedHeld: number;
  moderatorHeld: number;
  overCap: number;
  bodyNotListed: number;
  alreadyBay: number;
  invalidName: number;
  /** Candidates skipped for a catalog id past its 128 characters (B01-3h). */
  tooLong: number;
  /**
   * Rows whose catalog ids passed their total length, the oldest dropped (B01-3j) — each named in
   * the run's `notes`. Never a skip: a waterway stitched from many ways is updated like any row.
   */
  idsTrimmed: number;
  dropped: number;
  /** Rows a complete line would have dropped, held by the per-lake brake (`landmarkDropsHeld`). */
  dropsHeld: number;
  returned: number;
};

/** A row the run names, by a catalog id it keeps, and why. */
interface LoadNote {
  key: string;
  reason: string;
}

function emptyCounts(): ImportCounts {
  return {
    created: 0,
    updated: 0,
    unchanged: 0,
    removedHeld: 0,
    moderatorHeld: 0,
    overCap: 0,
    bodyNotListed: 0,
    alreadyBay: 0,
    invalidName: 0,
    tooLong: 0,
    idsTrimmed: 0,
    dropped: 0,
    dropsHeld: 0,
    returned: 0,
  };
}

/** A placement's id names its feature up to the `#` (`osm:way/1#in@44.02,-73.10` → `osm:way/1`). */
function featureIdOf(id: string): string {
  return id.split('#')[0] as string;
}

const sourceCounts = v.array(v.object({ source: v.string(), count: v.number() }));

async function acceptedBaseline(ctx: QueryCtx) {
  return ctx.db.query('landmarkSourceBaselines').withIndex('by_accepted_at').order('desc').first();
}

export const importBatch = internalMutation({
  args: {
    bodies: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        landmarks: v.array(importedLandmark),
        /** The run read every state the body lies in, so this list is all the catalogs place on it. */
        complete: v.optional(v.boolean()),
      }),
    ),
    campaignId: v.optional(v.string()),
    /** When the body export the run was matched against was taken (`summary.bodiesExportedAt`). */
    matchedAt: v.optional(v.number()),
    /** What each catalog source read on this run (`summary.bySource`) — what vouches for `complete`. */
    sources: v.optional(sourceCounts),
    /** The operator says a source shortfall is real (`--accept-source-drop`). */
    acceptSourceDrop: v.optional(v.boolean()),
    /** The operator says a lake's mass drop is real (`--accept-mass-drop`) — a separate word. */
    acceptMassDrop: v.optional(v.boolean()),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { bodies, campaignId, matchedAt, dryRun } = args;
    const acceptSourceDrop = args.acceptSourceDrop === true;
    // A line's `complete` retires rows only when the run's sources vouch for it against the last load
    // this deployment accepted. Checked here, in the one writer, so no caller can skip it.
    let check: LandmarkSourceCheck = { blocking: [], shrinks: [] };
    if (bodies.some((b) => b.complete === true)) {
      check = landmarkSourceCheck(args.sources, (await acceptedBaseline(ctx))?.sources);
    }
    // The operator may excuse a shrink, never a block (no bar yet, no counts, an empty source).
    const vouched = landmarkSourcesVouch(check, acceptSourceDrop);
    const shortfalls = landmarkSourceReasons(check);
    const total = emptyCounts();
    const notes: LoadNote[] = [];
    // One read allowance for the whole batch: each body's own reads and each body's names rebuild
    // draw from it (`lib/bodyNames`); a rebuild it can't cover is deferred to its own transaction.
    setNamesAllowance(ctx, NAMES_BOUNDS.loadBytes);
    const names = { deferred: 0, on: [] as Id<'waterBodies'>[], read: 0 };
    for (const { waterBodyId, landmarks, complete } of bodies) {
      const counts = await importOneBody(ctx, waterBodyId, landmarks, {
        complete: complete === true && vouched,
        matchedAt,
        acceptMassDrop: args.acceptMassDrop === true,
        campaignId,
        write: dryRun === false,
        notes,
        names,
      });
      // The load leaves no audit row: the Bodies library's landmarks fact is refreshed by the queue.
      if (dryRun === false) await queueLibraryRefresh(ctx, [waterBodyId]);
      for (const key of Object.keys(total) as (keyof ImportCounts)[]) total[key] += counts[key];
    }
    // Twenty notes are enough to see a pattern and never dominate the return. `namesDeferred` (and
    // `namesDeferredOn`, the first twenty): the bodies whose names rebuild the batch's allowance
    // couldn't cover; `namesRead`, what the rebuilds read — a dry run says the same as the applied run.
    return {
      ...total,
      namesDeferred: names.deferred,
      namesDeferredOn: names.on.slice(0, 20),
      namesRead: names.read,
      shortfalls: vouched ? [] : shortfalls,
      notes: notes.slice(0, 20),
    };
  },
});

/**
 * **One body's names rebuild, in a transaction of its own** (`lib/bodyNames`): what a write defers
 * when its own transaction's read allowance can't cover the rebuild — its row is `capped` until this
 * runs. The allowance here is the body's own cap alone (at most `BODY_NAMES_READ_MAX_BYTES` and a
 * chunk), so it never defers again: one call, nothing chained, a throw logged and the row left
 * `capped` (the conservative answer; the backfill's re-run rebuilds it).
 */
export const rebuildBodyNames = internalMutation({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    setNamesAllowance(ctx, Number.POSITIVE_INFINITY);
    try {
      return await refreshBodyNames(ctx, waterBodyId);
    } catch (err) {
      console.error(`landmarks.rebuildBodyNames: ${waterBodyId} failed`, err);
      return null;
    }
  },
});

/** Bodies a pass of the names backfill rebuilds at most. */
const NAMES_PASS_BODIES = 50;

/**
 * Backfill: **every body's short list of place names** (B01-3u, `lib/bodyNames`) — one row for each
 * body that has a landmark or a bay, rebuilt by the one writer. Bodies are found a step at a time
 * through the landmark index, then the bay index (`gt` the last body seen: one row read a body, never
 * the table). A pass's rebuilds share one read allowance (`NAMES_BOUNDS.passBytes`, 8 MiB): a body
 * starts only while what is left covers a whole body's cap (its first always), and a pass rebuilds
 * `NAMES_PASS_BODIES` at most, then schedules the next. Each step moves past its
 * body before rebuilding it, so a body whose rebuild throws is logged and passed over — its row left
 * as it was, absent or capped: the conservative answer — and the walk never wedges. A giant reads
 * as `capped` (its rebuild stops at the bound). Idempotent: a row already right is left alone, and a
 * body met in both phases is rebuilt twice to no effect; a re-run converges.
 * `convex run landmarks:backfillBodyNames '{}'`.
 */
export const backfillBodyNames = internalMutation({
  args: {
    phase: v.optional(literals(['landmarks', 'bays'] as const)),
    /** The last body this phase rebuilt: the walk resumes after it. */
    after: v.optional(v.id('waterBodies')),
    /** Test seam: one pass, nothing scheduled. */
    chain: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const phase = args.phase ?? 'landmarks';
    let after = args.after;
    let read = 0;
    let bodies = 0;
    let wrote = 0;
    let failed = 0;
    const next = () =>
      phase === 'landmarks'
        ? ctx.db
            .query('bodyLandmarks')
            .withIndex('by_water_body', (q) => (after ? q.gt('waterBodyId', after) : q))
            .first()
        : ctx.db
            .query('waterBodySubAreas')
            .withIndex('by_parent', (q) => (after ? q.gt('waterBodyId', after) : q))
            .first();
    // The pass's rebuilds share one allowance; a body starts only while what is left covers a whole
    // body's cap (its first always), so no rebuild in a pass is deferred.
    setNamesAllowance(ctx, NAMES_BOUNDS.passBytes);
    for (;;) {
      if (bodies >= NAMES_PASS_BODIES) break;
      if (bodies > 0 && namesAllowanceLeft(ctx) < NAMES_BOUNDS.readMaxBytes) break;
      const row = await next();
      if (row === null) {
        // This phase is done: the bays next, or the end.
        if (phase === 'landmarks' && args.chain !== false) {
          await ctx.scheduler.runAfter(0, internal.landmarks.backfillBodyNames, { phase: 'bays' });
        }
        return { phase, bodies, read, wrote, failed, done: phase === 'bays' };
      }
      after = row.waterBodyId;
      bodies++;
      try {
        const refreshed = await refreshBodyNames(ctx, row.waterBodyId);
        read += refreshed.read;
        if (refreshed.wrote) wrote++;
      } catch (err) {
        failed++;
        console.error(`landmarks.backfillBodyNames: ${row.waterBodyId} failed`, err);
      }
    }
    if (args.chain !== false) {
      await ctx.scheduler.runAfter(0, internal.landmarks.backfillBodyNames, { phase, after });
    }
    return { phase, bodies, read, wrote, failed, done: false };
  },
});

/**
 * Record a complete load as the deployment's new source baseline (D202) — called by the loader after
 * an applied complete run with no failed batch, never by a dry run or a transform. Refused (and the
 * old bar kept) when the run's own sources fall short of it — a shrink unless the operator said it is
 * real, a block always; with no bar yet, the run is held only to having read something from every
 * source. The bar moves up freely and down only on the operator's word (`nextLandmarkSourceBar`).
 */
export const acceptCompleteLoad = internalMutation({
  args: {
    sources: sourceCounts,
    campaignId: v.optional(v.string()),
    acceptSourceDrop: v.optional(v.boolean()),
  },
  handler: async (ctx, { sources, campaignId, acceptSourceDrop }) => {
    const baseline = await acceptedBaseline(ctx);
    // With no bar yet, the run is held to having read something from every source it names.
    const check = landmarkSourceCheck(sources, baseline?.sources ?? sources);
    const accept = acceptSourceDrop === true;
    const shortfalls = landmarkSourceReasons(check);
    if (!landmarkSourcesVouch(check, accept)) return { accepted: false, shortfalls };
    await ctx.db.insert('landmarkSourceBaselines', {
      // Never lowered without the operator's word, and then only the sources they excused.
      sources: nextLandmarkSourceBar(sources, baseline?.sources, check, accept),
      ...(campaignId !== undefined ? { campaignId } : {}),
      ...(accept && check.shrinks.length > 0 ? { acceptedShrink: true } : {}),
      acceptedAt: Date.now(),
    });
    return { accepted: true, shortfalls };
  },
});

type Incoming = Infer<typeof importedLandmark> & { aliases: string[] };

/** The candidates that resolve to one row — an existing one, or one this call will create. */
interface Group {
  existing?: Doc<'bodyLandmarks'>;
  members: Incoming[];
}

async function importOneBody(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  landmarks: Infer<typeof importedLandmark>[],
  {
    complete,
    matchedAt,
    acceptMassDrop,
    campaignId,
    write,
    notes,
    names: tally,
  }: {
    complete: boolean;
    matchedAt: number | undefined;
    acceptMassDrop: boolean;
    campaignId: string | undefined;
    write: boolean;
    /** What the run says by name — a row whose ids were trimmed (B01-3j). */
    notes: LoadNote[];
    /** The names rebuilds: what they read, and those the batch's allowance couldn't cover. */
    names: { deferred: number; on: Id<'waterBodies'>[]; read: number };
  },
): Promise<ImportCounts> {
  const counts = emptyCounts();
  const weigh = (docs: readonly object[]) =>
    docs.reduce((n, d) => n + getDocumentSize(d as never), 0);
  const liveRows = await liveLandmarksForBody(ctx, waterBodyId);
  // What this body's own reads take of the batch's allowance, as they are made.
  drawNamesAllowance(ctx, weigh(liveRows));
  // A complete run's empty line usually lands on a body that never had a landmark: the live read
  // says so, and neither the removed rows nor the body's polygon is read.
  if (landmarks.length === 0 && !(complete && liveRows.some(isCatalogsLive))) return counts;
  const removedRows = await removedLandmarksForBody(ctx, waterBodyId);
  const rows = [...liveRows, ...removedRows];
  const body = await ctx.db.get(waterBodyId);
  drawNamesAllowance(ctx, weigh(removedRows) + (body ? getDocumentSize(body as never) : 0));
  if (!body || !isListed(body)) {
    counts.bodyNotListed = landmarks.length;
    return counts;
  }

  // Every bay, delisted ones too — the stamp's candidates, and the names rebuild's bays (this load
  // writes no bay, so they are as the rebuild would read them).
  const allBays = await subAreasForBody(ctx, waterBodyId);
  drawNamesAllowance(ctx, weigh(allBays));
  const candidates = toCandidates(allBays);
  // What this load writes, kept as it goes: applied to the stored rows in memory, the rows it would
  // leave — what a dry run's names rebuild weighs (`landmarksAfter`).
  const proposed: Proposed = { patched: new Map(), inserted: [] };
  const put = async (id: Id<'bodyLandmarks'>, fields: Partial<Doc<'bodyLandmarks'>>) => {
    proposed.patched.set(id, { ...proposed.patched.get(id), ...fields });
    if (write) await ctx.db.patch(id, fields);
  };
  // A name a live bay here already answers to is the bay's (D202): "Malletts Bay" the village and
  // "Malletts Bay" the sub-area would be two labels saying one thing — the one rule, `bayNaming`.
  const bays = candidates.map(({ ref, polygon }) => ({
    _id: ref._id,
    polygon,
    names: [ref.name, ...(ref.aliases ?? [])],
  }));

  // ── Resolve every candidate to its row ───────────────────────────────────────────────────────
  // The one rule a merge also uses (`LandmarkRowIndex.assign`), decided for the whole line at once:
  // a live row an upstream id names, then same-place rows closest pair first (live before removed),
  // so a river's two mouths near one row each keep their own. A candidate skipped below still claims
  // the row it resolves to, so a complete line never drops a row only because this run declined to
  // write it. (A name too broken to keep resolves by its ids alone.)
  const index = new LandmarkRowIndex(rows);
  const entries = landmarks.map((raw) => {
    const names = normalizeLandmarkNames(raw.name, raw.aliases);
    const probe: Incoming = names
      ? { ...raw, name: names.name, aliases: names.aliases }
      : { ...raw, name: '', aliases: [] };
    return { probe, valid: names !== null };
  });
  const assigned = index.assign(entries.map((e) => e.probe));
  const claimed = new Set([...assigned.values()].map((row) => row._id));
  const byRow = new Map<Id<'bodyLandmarks'>, Group>();
  const fresh: Group[] = [];
  for (const { probe: incoming, valid } of entries) {
    const existing = assigned.get(incoming);
    if (!valid) {
      counts.invalidName++;
      continue;
    }
    // A catalog id past its 128 characters skips the candidate (B01-3h). How many ids it carries
    // never does: their total is bounded where they are written (`idsOf`, B01-3j).
    if (!incoming.externalIds.every(externalIdFits)) {
      counts.tooLong++;
      continue;
    }
    // The row it answers to is kept as it is — and the far Mud Bay the rule leaves alone is no
    // bay's, so it loads like any landmark.
    if (bayNaming({ point: incoming.point, names: [incoming.name, ...incoming.aliases] }, bays)) {
      counts.alreadyBay++;
      continue;
    }
    if (existing) {
      const group = byRow.get(existing._id);
      if (group) group.members.push(incoming);
      else byRow.set(existing._id, { existing, members: [incoming] });
      continue;
    }
    const identity = identityOf(incoming);
    const joined = fresh.find((group) =>
      group.members.some(
        (m) =>
          m.externalIds.some((id) => incoming.externalIds.includes(id)) ||
          landmarksAreSamePlace(identityOf(m), identity),
      ),
    );
    if (joined) joined.members.push(incoming);
    else fresh.push({ members: [incoming] });
  }

  const now = Date.now();
  const stamp = campaignId !== undefined ? { lastCampaignId: campaignId } : {};
  // A feature's id accumulates (one that left the catalog still finds its row); a *placement's* —
  // a river mouth's `osm:way/1#in@44.0213,-73.1002` — is this run's alone, or a shore redrawn by a
  // campaign would grow every mouth's ids run after run.
  // Bounded by their total length, never their count (`landmarkIdsToKeep`, B01-3j): past it the
  // newest are kept — an id the catalogs still use outranks one that left them — counted and named.
  // It counts, so it runs once per row the run would patch or create, and never inside a `write`
  // gate: a dry run's `idsTrimmed` is the applied run's.
  const idsOf = (members: readonly Incoming[], also: readonly string[] = []) => {
    const { kept, dropped } = landmarkIdsToKeep([
      ...also.filter((id) => !id.includes('#')),
      ...members.flatMap((m) => m.externalIds),
    ]);
    if (dropped > 0) {
      counts.idsTrimmed++;
      notes.push({
        key: kept.at(-1) ?? '',
        reason: `"${members[0]?.name ?? ''}": ${dropped} of the oldest catalog ids dropped — a landmark keeps at most ${MAX_LANDMARK_EXTERNAL_ID_CHARS} characters of them`,
      });
    }
    return kept;
  };
  const spellingsOf = (members: readonly Incoming[]) =>
    members.flatMap((m) => [m.name, ...m.aliases]);
  const corpusOf = (members: readonly Incoming[], floor = 0) =>
    Math.max(floor, ...members.map((m) => m.corpusMessages ?? 0)) || undefined;

  let live = rows.filter((row) => row.removedAt === undefined).length;

  // ── Rows this run no longer places — first, so their room goes to what it does ──────────────
  if (complete) {
    const dropping = rows.filter(
      (row) =>
        isCatalogsLive(row) &&
        !byRow.has(row._id) &&
        !claimed.has(row._id) &&
        // A merge moved it here after the export this run matched against, which placed its
        // catalogs on the merged lake: this line could not have had it.
        !(row.movedAt !== undefined && (matchedAt === undefined || row.movedAt > matchedAt)),
    );
    // The per-lake brake: most of a lake's labels do not leave in one run on the catalogs' say-so.
    const held =
      !acceptMassDrop && landmarkDropsHeld(dropping.length, rows.filter(isCatalogsLive).length);
    if (held) counts.dropsHeld += dropping.length;
    for (const row of held ? [] : dropping) {
      counts.dropped++;
      live--;
      await put(row._id, {
        removedAt: now,
        catalogDroppedAt: now,
        ...stamp,
        updatedAt: now,
      });
    }
  }

  /** The catalogs' word on a row they own: this run's name, kind, point and spellings. */
  const catalogPatch = (existing: Doc<'bodyLandmarks'>, members: readonly Incoming[]) => {
    const first = members[0] as Incoming;
    // A footprint and a specific kind the row holds from a merge's fold are kept by a run matched
    // against an export older than that merge (it could not have seen the folded feature); any other
    // run is the catalogs' word, and a footprint they no longer draw goes.
    const predatesMerge =
      existing.movedAt !== undefined && (matchedAt === undefined || existing.movedAt > matchedAt);
    const areaSqM =
      members.find((m) => m.areaSqM !== undefined)?.areaSqM ??
      (predatesMerge ? existing.areaSqM : undefined);
    return {
      name: first.name,
      // The specific kind wins, as in the ETL's own fold: a GNIS "other" and an OSM island resolved
      // to one row are an island, whichever came first in the line.
      kind:
        members.find((m) => m.kind !== 'other')?.kind ??
        (predatesMerge ? existing.kind : first.kind),
      point: first.point,
      areaSqM,
      // Whichever catalog the name and point came from this run — the editor shows it as provenance.
      source: first.source,
      subAreaId: subAreaFor(first.point, candidates)?.subAreaId,
      // Upstream ids accumulate — an id that left the catalog still finds its row — while the
      // spellings are this run's: the row is the catalogs', and a spelling they dropped goes.
      externalIds: idsOf(members, existing.externalIds),
      aliases: normalizeLandmarkNames(first.name, spellingsOf(members))?.aliases ?? [],
      corpusMessages: corpusOf(members),
    } satisfies Partial<Doc<'bodyLandmarks'>>;
  };

  // ── Existing rows: one patch each ────────────────────────────────────────────────────────────
  for (const { existing, members } of byRow.values()) {
    if (!existing) continue;
    if (existing.removedAt !== undefined) {
      // A person's removal holds; the catalogs' own drop is undone by the catalogs placing it again —
      // unless a moderator has since edited the dropped row, which makes it theirs.
      if (existing.catalogDroppedAt === undefined || existing.moderatorEditedAt !== undefined) {
        counts.removedHeld++;
        continue;
      }
      if (live >= MAX_LANDMARKS_PER_BODY) {
        counts.overCap++;
        continue;
      }
      live++;
      counts.returned++;
      // Outside the gate: it counts trimmed ids, which a dry run reports too.
      const patch = catalogPatch(existing, members);
      await put(existing._id, {
        ...patch,
        removedAt: undefined,
        catalogDroppedAt: undefined,
        ...stamp,
        updatedAt: now,
      });
      continue;
    }
    let patch: Partial<Doc<'bodyLandmarks'>>;
    if (existing.moderatorEditedAt !== undefined) {
      counts.moderatorHeld++;
      // Spellings come only with a feature the row did not already carry: one the moderator deleted
      // from a feature it knows stays deleted, run after run. (A mouth's id is its feature's up to
      // the `#`, so a redrawn shore is not a new feature.)
      const known = new Set(existing.externalIds.map(featureIdOf));
      const newcomers = members.filter((m) =>
        m.externalIds.some((id) => !known.has(featureIdOf(id))),
      );
      patch = {
        externalIds: idsOf(members, existing.externalIds),
        aliases:
          normalizeLandmarkNames(existing.name, [...existing.aliases, ...spellingsOf(newcomers)])
            ?.aliases ?? existing.aliases,
        corpusMessages: corpusOf(members, existing.corpusMessages),
      };
    } else {
      patch = catalogPatch(existing, members);
    }
    if (unchanged(existing, patch)) {
      if (existing.moderatorEditedAt === undefined) counts.unchanged++;
      continue;
    }
    if (existing.moderatorEditedAt === undefined) counts.updated++;
    await put(existing._id, { ...patch, ...stamp, updatedAt: now });
  }

  // ── New rows, up to the cap ──────────────────────────────────────────────────────────────────
  for (const { members } of fresh) {
    if (live >= MAX_LANDMARKS_PER_BODY) {
      counts.overCap++;
      continue;
    }
    live++;
    counts.created++;
    const first = members[0] as Incoming;
    const corpusMessages = corpusOf(members);
    // Before the gate: it counts trimmed ids, which a dry run reports too.
    const externalIds = idsOf(members);
    const created = {
      waterBodyId,
      name: first.name,
      kind: first.kind,
      point: first.point,
      ...(first.areaSqM !== undefined ? { areaSqM: first.areaSqM } : {}),
      ...(subAreaFor(first.point, candidates) ?? {}),
      source: first.source,
      externalIds,
      aliases: normalizeLandmarkNames(first.name, spellingsOf(members))?.aliases ?? [],
      ...(corpusMessages !== undefined ? { corpusMessages } : {}),
      ...stamp,
      createdAt: now,
      updatedAt: now,
    } satisfies WithoutSystemFields<Doc<'bodyLandmarks'>>;
    proposed.inserted.push(created);
    if (write) await ctx.db.insert('bodyLandmarks', created);
  }
  // The body's short list of names follows the load (`lib/bodyNames`), once a body, from the bays
  // already in hand and the batch's allowance — deferred to its own transaction past it. The applied
  // run rebuilds from the stored rows; a dry run, from the rows this load would leave — the stored
  // ones with its patches and inserts applied in memory (`landmarksAfter`) — through the same read,
  // so it weighs, draws and defers as the applied run does.
  const rebuilt = await refreshBodyNames(ctx, body._id, {
    bays: allBays,
    ...(write ? {} : { dryRun: true, landmarks: landmarksAfter(rows, proposed) }),
  });
  tally.read += rebuilt.read;
  if (rebuilt.deferred) {
    tally.deferred++;
    tally.on.push(body._id);
  }
  return counts;
}

/** What a load writes to one body's rows: each row's patches merged, and its inserts, in order. */
interface Proposed {
  patched: Map<Id<'bodyLandmarks'>, Partial<Doc<'bodyLandmarks'>>>;
  inserted: WithoutSystemFields<Doc<'bodyLandmarks'>>[];
}

/** A stored document's shape after a patch: a field set to `undefined` is gone, as Convex stores it. */
function patchedDoc<D extends object>(doc: D, fields: object): D {
  const out = { ...doc, ...fields } as Record<string, unknown>;
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as D;
}

/**
 * **The live rows a load would leave**, in the index's order (`by_water_body_removed`: live, then by
 * creation time) — what a dry run's names rebuild reads in place of the stored rows. Each stored row
 * with the load's patches applied as Convex applies them, the removed left out; each insert last, in
 * the order made, with an id of a stored id's length and a creation time after every stored row's —
 * so each weighs what the applied run's row will (`importBatch`'s dry and applied runs agree).
 */
export function landmarksAfter(
  rows: readonly Doc<'bodyLandmarks'>[],
  proposed: Proposed,
): Doc<'bodyLandmarks'>[] {
  const stored = rows
    .map((row) => {
      const fields = proposed.patched.get(row._id);
      return fields === undefined ? row : patchedDoc(row, fields);
    })
    .filter((row) => row.removedAt === undefined)
    .sort((a, b) => a._creationTime - b._creationTime);
  const idLength = rows[0]?._id.length ?? 32;
  const after = Math.max(0, ...rows.map((r) => r._creationTime));
  const created = proposed.inserted.map(
    (doc, i) =>
      patchedDoc(
        {
          _id: 'x'.repeat(idLength) as Id<'bodyLandmarks'>,
          _creationTime: after + i + 1,
        },
        doc,
      ) as Doc<'bodyLandmarks'>,
  );
  return [...stored, ...created];
}

/** Would this patch change nothing a reader sees? Arrays compare as sets, in order-insensitive form. */
function unchanged(row: Doc<'bodyLandmarks'>, patch: Partial<Doc<'bodyLandmarks'>>): boolean {
  for (const [key, value] of Object.entries(patch)) {
    const current = row[key as keyof Doc<'bodyLandmarks'>];
    if (Array.isArray(value) || Array.isArray(current)) {
      const a = [...((current as string[] | undefined) ?? [])].sort();
      const b = [...((value as string[] | undefined) ?? [])].sort();
      if (a.length !== b.length || a.some((x, i) => x !== b[i])) return false;
    } else if (value !== null && typeof value === 'object') {
      if (JSON.stringify(value) !== JSON.stringify(current)) return false;
    } else if (value !== current) {
      return false;
    }
  }
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// A moderator's hand
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export function cleanNames(name: string, aliases: readonly string[] | undefined) {
  const names = normalizeLandmarkNames(name, aliases ?? []);
  if (!names) throw new ConvexError('A landmark needs a name of 80 characters or fewer');
  return names;
}

/**
 * A body a moderator may put a label on: one on the map. A merged or removed body is listed nowhere,
 * and a label written to it from a stale editor tab — after the merge moved the rest — would be
 * stranded for good.
 */
async function requireListedBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodies'>> {
  const body = await ctx.db.get(waterBodyId);
  if (!body) throw new ConvexError('That water body no longer exists');
  if (!isListed(body)) throw new ConvexError('That water body is not on the map');
  return body;
}

/** Moderator: drop a named point on a lake (D202). */
export const create = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    name: v.string(),
    kind: literals(LANDMARK_KINDS),
    point: latLng,
    aliases: v.optional(v.array(v.string())),
    /**
     * The skater's proposal this answers (`name_landmark`, D202): the landmark is sourced as a
     * proposal, and every open ask for the same place is approved in this write.
     */
    requestId: v.optional(v.id('waterBodyRequests')),
    /** The corpus's unplaced name this places (D202's queue) — marked placed in this write. */
    corpusNameId: v.optional(v.id('corpusPlaceNames')),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.places');
    // Placing an ask decides it, so it takes the ask's own capability too (D313): an emailed name
    // is the place-names queue's, a skater's proposal the Inbox's.
    if (args.corpusNameId !== undefined) await requireCapability(ctx, 'corpus.placeNames');
    if (args.requestId !== undefined) await requireCapability(ctx, 'inbox.request');
    const { landmarkId, request } = await createLandmarkImpl(ctx, actor, args);
    // What happened to the ask, as a bay's create says it: one decided elsewhere meanwhile keeps the
    // answer it got. (An emailed name placed meanwhile is refused instead: it can't be placed twice.)
    return { landmarkId, ...(request !== undefined ? { request } : {}) };
  },
});

/** What a new landmark is made from: `create`'s arguments, and a fold's (B01-7b, D321). */
export type CreateLandmarkArgs = {
  waterBodyId: Id<'waterBodies'>;
  name: string;
  kind: LandmarkKind;
  point: { lat: number; lng: number };
  aliases?: string[];
  requestId?: Id<'waterBodyRequests'>;
  corpusNameId?: Id<'corpusPlaceNames'>;
  /**
   * The upstream ids the landmark answers to (a fold carries the orphan bay's, so a later landmark
   * run that finds the same feature updates this row rather than adding a twin). `[]` by default:
   * a moderator's own point names no catalog feature.
   */
  externalIds?: string[];
  /** The audit row's reason; the default says it was added. */
  reason?: AuditReasonOrText;
  /** More on the audit row (a fold's task). */
  metadata?: Record<string, unknown>;
};

/**
 * **Every refusal `createLandmarkImpl` makes, in its order, before it writes anything**: the body on
 * the map, the names, a landmark already there, a bay that answers to the name, the lake's cap —
 * thrown in the write's words. Shared with {@link landmarkCreateRefusal}, so a fold asks the same rule
 * before its first audit row (D270).
 */
async function prepareLandmark(ctx: QueryCtx, args: CreateLandmarkArgs) {
  const body = await requireListedBody(ctx, args.waterBodyId);
  const names = cleanNames(args.name, args.aliases);
  const rows = await liveLandmarksForBody(ctx, args.waterBodyId);
  assertNotDuplicate(rows, { kind: args.kind, point: args.point, ...names });
  await assertNotABayName(ctx, args.waterBodyId, {
    point: args.point,
    names: [names.name, ...names.aliases],
  });
  if (rows.filter((row) => row.removedAt === undefined).length >= MAX_LANDMARKS_PER_BODY) {
    throw new ConvexError(`This lake already has ${MAX_LANDMARKS_PER_BODY} landmarks`);
  }
  return { body, names };
}

/**
 * Why `createLandmarkImpl` would refuse these arguments, in its words, or `null` — read only, for a
 * caller that must ask every refusal before its first write (a fold, B01-7b).
 */
export async function landmarkCreateRefusal(
  ctx: QueryCtx,
  args: CreateLandmarkArgs,
): Promise<string | null> {
  try {
    await prepareLandmark(ctx, args);
    return null;
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    return typeof error.data === 'string' ? error.data : String(error.data);
  }
}

/**
 * `create`'s body, shared with a fold (B01-7b, D321: *Demote to landmark* creates the landmark first,
 * then merges the orphan into its lake). The caller has gated `body.places` (and an ask's own
 * capability). Returns the new landmark's id, its `create_landmark` row's, and what happened to the
 * ask it answers.
 */
export async function createLandmarkImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: CreateLandmarkArgs,
): Promise<{
  landmarkId: Id<'bodyLandmarks'>;
  actionId: Id<'moderationActions'>;
  request?: Awaited<ReturnType<typeof approveNamedLandmarkRequest>>;
}> {
  const { body, names } = await prepareLandmark(ctx, args);
  const now = Date.now();
  const id = await ctx.db.insert('bodyLandmarks', {
    waterBodyId: args.waterBodyId,
    name: names.name,
    kind: args.kind,
    point: args.point,
    ...(subAreaFor(args.point, await stampCandidates(ctx, args.waterBodyId)) ?? {}),
    // Where the name came from: a skater's proposal, the community's emails, or the moderator.
    source:
      args.requestId !== undefined
        ? 'proposal'
        : args.corpusNameId !== undefined
          ? 'corpus'
          : 'moderator',
    externalIds: args.externalIds ?? [],
    aliases: names.aliases,
    moderatorEditedAt: now,
    createdByUserId: actor._id,
    createdAt: now,
    updatedAt: now,
  });
  const { rows } = await capturingAudit(ctx, () =>
    auditLandmark(
      ctx,
      actor._id,
      'create_landmark',
      id,
      args.reason ?? composed`Added "${names.name}"`,
      { ...(args.metadata ?? {}), kind: args.kind },
    ),
  );
  const actionId = (rows[0] as { actionId: Id<'moderationActions'> }).actionId;
  await refreshBodyNames(ctx, body._id);
  const request =
    args.requestId === undefined
      ? undefined
      : await approveNamedLandmarkRequest(ctx, args.requestId, args.waterBodyId, actor, id);
  if (args.corpusNameId !== undefined) {
    await placeCorpusName(
      ctx,
      args.corpusNameId,
      { _id: id, waterBodyId: args.waterBodyId },
      actor._id,
    );
    // The name left the body's open asks after the audit row's refresh: the library reads it again.
    await refreshBodyLibrary(ctx, args.waterBodyId);
  }
  return { landmarkId: id, actionId, ...(request !== undefined ? { request } : {}) };
}

/**
 * Moderator: rename, move or re-kind a landmark, or change its aliases. Marks the row as a
 * moderator's, so the next ETL run keeps what was set here.
 */
export const update = mutation({
  args: {
    landmarkId: v.id('bodyLandmarks'),
    name: v.optional(v.string()),
    kind: v.optional(literals(LANDMARK_KINDS)),
    point: v.optional(latLng),
    aliases: v.optional(v.array(v.string())),
    /** The spellings this edit was built on (B01-3d): refused, with the current ones, if they moved. */
    expectedAliases: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.places');
    await updateLandmarkImpl(ctx, actor, args);
  },
});

/** What an edit replaced — everything `update` can change — so its undo can put it back (D226). */
export interface LandmarkEditPrev {
  name: string;
  aliases: string[];
  kind: LandmarkKind;
  point: { lat: number; lng: number };
}

/** `update`'s body, shared with the undo of an edit (D226); `reason` is an undo's own. */
export async function updateLandmarkImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    landmarkId: Id<'bodyLandmarks'>;
    name?: string;
    kind?: LandmarkKind;
    point?: { lat: number; lng: number };
    aliases?: string[];
    expectedAliases?: string[];
    reason?: string;
    /** How a clash with another landmark or a bay is said — an undo says it its own way (B01-3h). */
    clashMessage?: (clash: string) => string;
  },
): Promise<void> {
  {
    const row = await ctx.db.get(args.landmarkId);
    if (!row) throw new ConvexError('That landmark no longer exists');
    assertListUnchanged(row.aliases, args.expectedAliases, 'this landmark’s other spellings');
    const names = cleanNames(args.name ?? row.name, args.aliases ?? row.aliases);
    const point = args.point ?? row.point;
    const rows = await liveLandmarksForBody(ctx, row.waterBodyId);
    const kind = args.kind ?? row.kind;
    // One rule with the undo's check where one landmark is in view (`landmarkEditRefusal`).
    const clash = landmarkEditRefusal(
      rows,
      await liveBaysForNaming(ctx, row.waterBodyId),
      { kind, point, ...names },
      row._id,
    );
    if (clash !== null) throw new ConvexError(args.clashMessage ? args.clashMessage(clash) : clash);
    const now = Date.now();
    const moved = args.point !== undefined;
    await ctx.db.patch(row._id, {
      name: names.name,
      aliases: names.aliases,
      kind,
      point,
      // A moved point may have crossed into (or out of) a bay; an unmoved one keeps its stamp.
      ...(moved
        ? { subAreaId: subAreaFor(point, await stampCandidates(ctx, row.waterBodyId))?.subAreaId }
        : {}),
      moderatorEditedAt: now,
      updatedAt: now,
    });
    await refreshBodyNames(ctx, row.waterBodyId);
    const prev: LandmarkEditPrev = {
      name: row.name,
      aliases: row.aliases,
      kind: row.kind,
      point: row.point,
    };
    await auditLandmark(
      ctx,
      actor._id,
      'edit_landmark',
      row._id,
      args.reason ?? composed`Edited "${names.name}"`,
      {
        ...(names.name !== row.name ? { from: row.name } : {}),
        ...(moved ? { moved: true } : {}),
        ...(args.kind !== undefined && args.kind !== row.kind ? { kind: args.kind } : {}),
        // The spellings it left, so its undo can refuse when a merge's fold or a catalog run moved
        // them since (B01-3d) — rows from before this carry none and undo as they did.
        aliases: names.aliases,
        prev,
      },
    );
  }
}

/** Moderator: take a landmark off the map. Soft, so a re-run of the ETL never brings it back. */
export const remove = mutation({
  args: { landmarkId: v.id('bodyLandmarks'), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.places');
    await removeLandmarkImpl(ctx, actor, args);
  },
});

/** `remove`'s body, shared with the undo of a landmark's creation or restore (D226). */
export async function removeLandmarkImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { landmarkId, reason }: { landmarkId: Id<'bodyLandmarks'>; reason?: string },
): Promise<void> {
  {
    const row = await ctx.db.get(landmarkId);
    if (!row) throw new ConvexError('That landmark no longer exists');
    // A row the catalogs dropped is already off the map, but a run that places it again would bring
    // it back: removing it makes the removal a person's, which holds.
    if (row.removedAt !== undefined && row.catalogDroppedAt === undefined) return;
    await ctx.db.patch(landmarkId, {
      removedAt: Date.now(),
      catalogDroppedAt: undefined,
      updatedAt: Date.now(),
    });
    await refreshBodyNames(ctx, row.waterBodyId);
    await auditLandmark(
      ctx,
      actor._id,
      'remove',
      landmarkId,
      reason?.trim() || composed`Removed "${row.name}"`,
    );
  }
}

/** Moderator: bring a removed landmark back, if no live one has taken its name since. */
export const restore = mutation({
  args: { landmarkId: v.id('bodyLandmarks') },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.places');
    await restoreLandmarkImpl(ctx, actor, args);
  },
});

/** `restore`'s body, shared with the undo of a removal (D226); `reason` is an undo's own. */
export async function restoreLandmarkImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    landmarkId,
    reason,
    withBay,
  }: {
    landmarkId: Id<'bodyLandmarks'>;
    reason?: string;
    /** The bay whose undo brought it back (B01-6a): recorded, so the bay's return retires it again. */
    withBay?: Id<'waterBodySubAreas'>;
  },
): Promise<void> {
  {
    const row = await ctx.db.get(landmarkId);
    if (!row) throw new ConvexError('That landmark no longer exists');
    if (row.removedAt === undefined) return;
    await requireListedBody(ctx, row.waterBodyId);
    const rows = await liveLandmarksForBody(ctx, row.waterBodyId);
    assertNotDuplicate(rows, row, row._id);
    // A landmark retired because it became a bay (D202) stays retired while the bay lives.
    await assertNotABayName(ctx, row.waterBodyId, {
      point: row.point,
      names: [row.name, ...row.aliases],
    });
    if (rows.filter((r) => r.removedAt === undefined).length >= MAX_LANDMARKS_PER_BODY) {
      throw new ConvexError(`This lake already has ${MAX_LANDMARKS_PER_BODY} landmarks`);
    }
    const now = Date.now();
    await ctx.db.patch(landmarkId, {
      removedAt: undefined,
      updatedAt: now,
      // Restored on a moderator's word, so theirs from now on, whatever retired it — a person, a
      // promotion, the catalogs, a merge: a catalog row left catalog-owned would be dropped again by
      // the next complete run that does not place it.
      catalogDroppedAt: undefined,
      moderatorEditedAt: now,
      // A row a merge folded away is a place again once a moderator brings it back.
      mergedIntoId: undefined,
    });
    await refreshBodyNames(ctx, row.waterBodyId);
    // What the restore cleared, so its undo is a true inverse (D226, founder call 2026-11-13): a
    // catalog-dropped row goes back to the catalogs, a merge-folded one back into its twin.
    const prev: LandmarkRestorePrev = {
      removedAt: row.removedAt,
      catalogDroppedAt: row.catalogDroppedAt ?? null,
      mergedIntoId: row.mergedIntoId ?? null,
      moderatorEditedAt: row.moderatorEditedAt ?? null,
    };
    await auditLandmark(
      ctx,
      actor._id,
      'restore',
      landmarkId,
      reason ?? composed`Restored "${row.name}"`,
      {
        prev,
        ...(withBay !== undefined ? { withBay } : {}),
      },
    );
  }
}

/** The retirement a landmark restore cleared, recorded on its `restore` row (D226). */
export interface LandmarkRestorePrev {
  removedAt: number;
  catalogDroppedAt: number | null;
  mergedIntoId: Id<'bodyLandmarks'> | null;
  /** Kept because catalog ownership keys off it: the import, `isCatalogsLive` and the merge fold
   * all read a set `moderatorEditedAt` as "a moderator's row". */
  moderatorEditedAt: number | null;
}

/**
 * The undo of a restore (D226): the landmark retired exactly as it was before — its removal time,
 * and whichever of the catalogs' drop, a merge's fold and a moderator's ownership the restore
 * cleared. Not a fresh removal: that would make a catalog-dropped row a person's removal (which the
 * catalogs never undo) and lose a folded row's twin. A row that is off the map again already has
 * nothing to undo.
 */
export async function unrestoreLandmarkImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    landmarkId,
    prev,
    reason,
  }: { landmarkId: Id<'bodyLandmarks'>; prev: LandmarkRestorePrev; reason: string },
): Promise<void> {
  const row = await ctx.db.get(landmarkId);
  if (!row) throw new ConvexError('That landmark no longer exists');
  if (row.removedAt !== undefined) {
    throw new ConvexError('It has been taken off the map again since; there is nothing to undo');
  }
  await ctx.db.patch(landmarkId, {
    removedAt: prev.removedAt,
    catalogDroppedAt: prev.catalogDroppedAt ?? undefined,
    mergedIntoId: prev.mergedIntoId ?? undefined,
    moderatorEditedAt: prev.moderatorEditedAt ?? undefined,
    updatedAt: Date.now(),
  });
  await refreshBodyNames(ctx, row.waterBodyId);
  // A fold put back is the merge's again: the row names its twin, so undoing *this* removal is
  // refused the way the merge's own fold row is — it comes back with the merge.
  await auditLandmark(
    ctx,
    actor._id,
    'remove',
    landmarkId,
    reason,
    prev.mergedIntoId !== null ? { mergedIntoId: prev.mergedIntoId } : undefined,
  );
}
