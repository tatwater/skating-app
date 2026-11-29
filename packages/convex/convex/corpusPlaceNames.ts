/**
 * The corpus's unplaced names (D202) — a moderator's queue of the places the community's emails
 * name that no landmark took. Loaded by `scripts/etl load-landmark-names`; triaged in the Corpus
 * mode's *Place names* lane (B01-7c, GR23: pick the lake, dismiss, reopen, re-spell — each audited
 * with its own verb and undone by its own handler, GR30); placed from the Body console's Places tab
 * (drop the point — `landmarks.create` with `corpusNameId` — or file it as another spelling of a
 * landmark already there).
 *
 * **Every write of a place name's status goes through `lib/placeNameRows.ts`' `writePlaceName`**
 * (GR26), which moves the lane's count (`open:placeNames`) and keeps `searchText` in the same
 * transaction. Every lane verb asks Place names' rule first (`lib/corpusRules/placeNames.ts`, the one
 * the reads draw `can` from), then its argument's check, then writes — nothing refused after its
 * first audit row (D270). A `*Impl` is the verb's write, shared with its undo (`undoHandlersCorpus`).
 */

import type { CorpusNameDismissReason } from '@skating/core';
import {
  CORPUS_NAME_DISMISS_REASONS,
  landmarkNameKey,
  MAX_REQUEST_NOTE_LENGTH,
  normalizeLandmarkNames,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import { type AuditReasonOrText, checkedReason, composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { queueLibraryRefresh, refreshBodyLibrary } from './lib/bodyLibrary';
import { refreshBodyNames } from './lib/bodyNames';
import {
  assertPlaceNameVerb,
  placeNameLakeRefusal,
  placeNameSpellingsRefusal,
} from './lib/corpusRules/placeNames';
import { corpusTaskBatch } from './lib/corpusTasks';
import type { PlaceNameDecisionResult, UndoOffer } from './lib/decisionResult';
import {
  assertNotABayName,
  assertNotDuplicate,
  auditLandmark,
  liveLandmarksForBody,
} from './lib/landmarkRows';
import { isListed } from './lib/listing';
import { writePlaceName } from './lib/placeNameRows';
import { literals } from './lib/validators';

/** How many rows the Body console's open list reads — the whole first load is 237. */
const QUEUE_CAP = 400;

/** The refusal for an id that names no place name. */
export const NO_SUCH_PLACE_NAME = 'That name is no longer in the queue.';

/**
 * The load's upsert key — the name and the parent the *emails* named, never a moderator's choice of
 * lake, so a re-load finds the row whatever has happened to it since.
 */
function askKeyOf(name: string, parentName?: string): string {
  return `${landmarkNameKey(name)}|${parentName ? landmarkNameKey(parentName) : ''}`;
}

/** How a lake reads in the queue: its name and states, stored so the queue reads no polygons. */
export function lakeLabel(body: Doc<'waterBodies'>): string {
  const states = body.states ?? [];
  return `${body.name ?? 'Unnamed water'}${states.length > 0 ? ` · ${states.join(', ')}` : ''}`;
}

/** The most lakes a name may offer as choices — a "Long Pond" can meet dozens. */
export const MAX_CANDIDATES = 8;

const importedName = v.object({
  name: v.string(),
  aliases: v.array(v.string()),
  messages: v.number(),
  skatedMessages: v.number(),
  states: v.array(v.string()),
  parentName: v.optional(v.string()),
  waterBodyId: v.optional(v.id('waterBodies')),
  candidateBodyIds: v.optional(v.array(v.id('waterBodies'))),
  alreadyNamed: v.optional(v.boolean()),
});

/**
 * Whether a moderator's spellings stand on this name (`set_place_name_spellings`): a load keeps them.
 * Only a respelling that stands counts — a chain's first row whose undos above it are even in number
 * (`undoTop`, kept at the write) — so one undone hands the spellings back to the loads. Read by the
 * action (`by_target_action`), newest first, until one stands: the name's other decisions (its lake,
 * a dismissal and a reopening) never push a standing respelling out of the read, and no page of rows
 * is taken as proof that none stands.
 */
async function respelledByHand(ctx: MutationCtx, id: Id<'corpusPlaceNames'>): Promise<boolean> {
  const rows = ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q
        .eq('targetType', 'corpusPlaceName')
        .eq('targetId', id)
        .eq('action', 'set_place_name_spellings'),
    )
    .order('desc');
  for await (const r of rows) {
    if (r.undoesActionId === undefined && (r.undoTop ?? 0) % 2 === 0) return true;
  }
  return false;
}

/**
 * Load the landmark pass's leftovers — **dry unless `dryRun: false`**. A new name is inserted open;
 * an open one gets this run's counts and spellings (but not over spellings a moderator set: those
 * stay, B01-7c); a placed or dismissed one is left as a moderator left it (a lake it was given since
 * stays given). A lake no longer on the map is dropped; the name still loads, for a person to place.
 * Names are keyed by the corpus, so a re-load finds its row. Every row through `writePlaceName`, the
 * batch's count moves written once at its end.
 */
export const importBatch = internalMutation({
  args: {
    names: v.array(importedName),
    campaignId: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
  },
  handler: (ctx, { names, campaignId, dryRun }) =>
    corpusTaskBatch(ctx, async () => {
      const counts = { created: 0, refreshed: 0, unchanged: 0, decidedHeld: 0, duplicate: 0 };
      const now = Date.now();
      const write = dryRun === false;
      // Each lake read once per call (a giant's polygon is 300 KB), and only a listed one kept: a
      // lake merged or delisted since the export cannot be placed on, so it is not offered.
      const lakes = new Map<string, Doc<'waterBodies'> | null>();
      const listed = async (id: Id<'waterBodies'>) => {
        if (!lakes.has(id)) {
          const body = await ctx.db.get(id);
          lakes.set(id, body && isListed(body) ? body : null);
        }
        return lakes.get(id) ?? null;
      };
      const seen = new Set<string>();
      for (const incoming of names) {
        const cleaned = normalizeLandmarkNames(incoming.name, incoming.aliases);
        if (!cleaned) continue;
        const askKey = askKeyOf(cleaned.name, incoming.parentName);
        // Two spellings of one name on one lake in one load: the first (the caller sorts by
        // mentions) is the row; the rest are counted, never written over it.
        if (seen.has(askKey)) {
          counts.duplicate++;
          continue;
        }
        seen.add(askKey);
        const lake = incoming.waterBodyId ? await listed(incoming.waterBodyId) : null;
        const candidates: Doc<'waterBodies'>[] = [];
        for (const id of incoming.candidateBodyIds ?? []) {
          if (candidates.length >= MAX_CANDIDATES) break;
          const body = await listed(id);
          if (body) candidates.push(body);
        }
        const fields = {
          name: cleaned.name,
          aliases: cleaned.aliases,
          messages: incoming.messages,
          skatedMessages: incoming.skatedMessages,
          states: incoming.states,
          parentName: incoming.parentName,
          candidateBodyIds: candidates.length > 0 ? candidates.map((b) => b._id) : undefined,
          candidateLabels: candidates.length > 0 ? candidates.map(lakeLabel) : undefined,
          alreadyNamed: incoming.alreadyNamed || undefined,
        };
        const existing = await ctx.db
          .query('corpusPlaceNames')
          .withIndex('by_ask_key', (q) => q.eq('askKey', askKey))
          .first();
        if (!existing) {
          counts.created++;
          if (write) {
            await writePlaceName(ctx, null, {
              ...withoutUndefined(fields),
              askKey,
              ...(lake ? { waterBodyId: lake._id, lakeLabel: lakeLabel(lake) } : {}),
              status: 'open',
              ...(campaignId !== undefined ? { lastCampaignId: campaignId } : {}),
              createdAt: now,
              updatedAt: now,
            });
            // A new open name is a new ask of its body.
            if (lake) await queueLibraryRefresh(ctx, [lake._id]);
          }
          continue;
        }
        if (existing.status !== 'open') {
          counts.decidedHeld++;
          continue;
        }
        // Spellings a moderator set stay set: the load refreshes the counts around them.
        const refreshed = (await respelledByHand(ctx, existing._id))
          ? { ...fields, name: existing.name, aliases: existing.aliases }
          : fields;
        // A lake a moderator chose stays chosen; the corpus's own lake fills only an empty one.
        const lakeFields =
          existing.waterBodyId === undefined && lake
            ? { waterBodyId: lake._id, lakeLabel: lakeLabel(lake) }
            : {};
        const same =
          Object.keys(lakeFields).length === 0 &&
          (Object.keys(refreshed) as (keyof typeof refreshed)[]).every(
            (key) => JSON.stringify(existing[key]) === JSON.stringify(refreshed[key]),
          );
        if (same) counts.unchanged++;
        else counts.refreshed++;
        // Stamped even when nothing else moved, so the latest run's names are the ones it carries.
        if (write) {
          await writePlaceName(ctx, existing, {
            ...refreshed,
            ...lakeFields,
            ...(campaignId !== undefined ? { lastCampaignId: campaignId } : {}),
            ...(same ? {} : { updatedAt: now }),
          });
          if (lakeFields.waterBodyId !== undefined) {
            await queueLibraryRefresh(ctx, [lakeFields.waterBodyId]);
          }
        }
      }
      return counts;
    }),
});

function withoutUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/**
 * Moderator: the open names on one lake, most discussed first — the Body console's Places tab and the
 * old lake editor place them. `more` when the lake has more open names than the read takes (the list
 * is then its most discussed, not every name). A merged-away id reads its survivor's.
 */
export const openForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }) => {
    await requireCapability(ctx, 'body.read');
    const body = await resolveSurvivor(ctx, requested);
    if (body === null) return { names: [], more: false };
    // Most discussed first in the index, so a lake past the cap shows its most discussed names.
    const rows = await ctx.db
      .query('corpusPlaceNames')
      .withIndex('by_water_body_status_messages', (q) =>
        q.eq('waterBodyId', body._id).eq('status', 'open'),
      )
      .order('desc')
      .take(QUEUE_CAP + 1);
    const names = rows
      .slice(0, QUEUE_CAP)
      .sort((a, b) => b.messages - a.messages || a.name.localeCompare(b.name))
      .map((row) => ({
        _id: row._id,
        name: row.name,
        aliases: row.aliases,
        messages: row.messages,
        skatedMessages: row.skatedMessages,
        ...(row.alreadyNamed ? { alreadyNamed: true } : {}),
      }));
    return { names, more: rows.length > QUEUE_CAP };
  },
});

/** The place name `id` names, or the refusal for one that is gone. */
async function placeNameOf(
  ctx: MutationCtx,
  id: Id<'corpusPlaceNames'>,
): Promise<Doc<'corpusPlaceNames'>> {
  const row = await ctx.db.get(id);
  if (!row) throw new ConvexError(NO_SUCH_PLACE_NAME);
  return row;
}

/** The decision's answer: the place name, its audit row, and this viewer's undo offer for it now. */
async function decided(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  placeNameId: Id<'corpusPlaceNames'>,
  actionId: Id<'moderationActions'>,
): Promise<PlaceNameDecisionResult> {
  // A nested query in this transaction: it reads the decision just written.
  const offer: UndoOffer = await ctx.runQuery(internal.moderation.undoOfferForRow, {
    actorId,
    actionId,
  });
  return { placeNameId, actionId, ...offer };
}

// ── Set lake ────────────────────────────────────────────────────────────────────────────────────

/** What a lake change records as `prev`: the lake it replaced, its label, and who had set it. */
export type PlaceNameLakePrev = {
  waterBodyId: Id<'waterBodies'> | null;
  lakeLabel: string | null;
  setBy: Id<'profiles'> | null;
};

/**
 * **A place name's lake set** — or, for an undo, put back to `to` (a lake and who had set it, or none):
 * the rule, the lake's check, the write and `set_place_name_lake` with `prev`. Both lakes' libraries
 * refresh: the ask moves between their open asks.
 */
export async function setPlaceNameLakeImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    id: Id<'corpusPlaceNames'>;
    to: { waterBodyId: Id<'waterBodies'>; setBy: Id<'profiles'> | null } | null;
    reason?: AuditReasonOrText;
  },
): Promise<Id<'moderationActions'>> {
  const row = await placeNameOf(ctx, args.id);
  await assertPlaceNameVerb(ctx, actor, row, 'setLake');
  const lake = args.to === null ? null : await ctx.db.get(args.to.waterBodyId);
  if (args.to !== null) {
    const refused = placeNameLakeRefusal(row, lake);
    if (refused !== null) throw new ConvexError(refused);
  } else if (row.waterBodyId === undefined) {
    throw new ConvexError('The name isn’t on a lake.');
  }
  const prev: PlaceNameLakePrev = {
    waterBodyId: row.waterBodyId ?? null,
    lakeLabel: row.lakeLabel ?? null,
    setBy: row.lakeSetByUserId ?? null,
  };
  const now = Date.now();
  await writePlaceName(
    ctx,
    row,
    lake === null || args.to === null
      ? { waterBodyId: undefined, lakeLabel: undefined, lakeSetByUserId: undefined, updatedAt: now }
      : {
          waterBodyId: lake._id,
          lakeLabel: lakeLabel(lake),
          lakeSetByUserId: args.to.setBy ?? undefined,
          updatedAt: now,
        },
  );
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_place_name_lake',
    targetType: 'corpusPlaceName',
    targetId: row._id,
    reason:
      args.reason ??
      (lake
        ? composed`Put "${row.name}" on ${lake.name}`
        : composed`Took "${row.name}" off its lake`),
    metadata: {
      name: row.name,
      prev,
      ...(lake ? { waterBodyId: lake._id } : {}),
    },
    createdAt: now,
  });
  if (prev.waterBodyId !== null && prev.waterBodyId !== (lake?._id ?? null)) {
    await refreshBodyLibrary(ctx, prev.waterBodyId);
  }
  if (lake) await refreshBodyLibrary(ctx, lake._id);
  return actionId;
}

/** Moderator: say which lake a name is on — it then waits on that lake's Places tab to be placed. */
export const setLake = mutation({
  args: { id: v.id('corpusPlaceNames'), waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { id, waterBodyId }): Promise<PlaceNameDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.placeNames');
    const actionId = await setPlaceNameLakeImpl(ctx, actor, {
      id,
      to: { waterBodyId, setBy: actor._id },
    });
    return decided(ctx, actor._id, id, actionId);
  },
});

// ── Dismiss ↔ reopen ────────────────────────────────────────────────────────────────────────────

/** What a reopen records as `prev`: the dismissal it lifted, so its undo dismisses it again. */
export type PlaceNameReopenPrev = {
  status: 'dismissed';
  reason: CorpusNameDismissReason;
  note: string | null;
};

/**
 * **A place name dismissed** — with a reason, so the next person sees why: the rule, the write and
 * `dismiss_place_name` (its `prev` the open status, its reason and note in the row). The undo of a
 * reopen runs it with the dismissal the reopen recorded.
 */
export async function dismissPlaceNameImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    id: Id<'corpusPlaceNames'>;
    reason: CorpusNameDismissReason;
    note?: string | null;
    auditReason?: AuditReasonOrText;
  },
): Promise<Id<'moderationActions'>> {
  const row = await placeNameOf(ctx, args.id);
  await assertPlaceNameVerb(ctx, actor, row, 'dismissPlaceName');
  // The note as the row keeps it — the audit line quotes the same words, never more than were stored.
  const kept = args.note?.trim().slice(0, MAX_REQUEST_NOTE_LENGTH);
  const reason = args.reason;
  const now = Date.now();
  await writePlaceName(ctx, row, {
    status: 'dismissed',
    dismissReason: reason,
    dismissNote: kept ? kept : undefined,
    decidedByUserId: actor._id,
    decidedAt: now,
    updatedAt: now,
  });
  // The person's note, checked where it is quoted (trimmed, held to the cap — it already fits).
  return writeAudit(ctx, {
    actorId: actor._id,
    action: 'dismiss_place_name',
    targetType: 'corpusPlaceName',
    targetId: row._id,
    reason:
      args.auditReason ??
      (kept
        ? composed`Dismissed "${row.name}": ${reason} — ${checkedReason(kept)}`
        : composed`Dismissed "${row.name}": ${reason}`),
    metadata: {
      name: row.name,
      ...(row.waterBodyId ? { waterBodyId: row.waterBodyId } : {}),
      reason,
      ...(kept ? { note: kept } : {}),
      prev: { status: 'open' },
    },
    createdAt: now,
  });
}

/** Moderator: this name is not a landmark — with a reason, so the next person sees why. */
export const dismiss = mutation({
  args: {
    id: v.id('corpusPlaceNames'),
    reason: literals(CORPUS_NAME_DISMISS_REASONS),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { id, reason, note }): Promise<PlaceNameDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.placeNames');
    const actionId = await dismissPlaceNameImpl(ctx, actor, { id, reason, note: note ?? null });
    return decided(ctx, actor._id, id, actionId);
  },
});

/**
 * **A dismissed place name back in the open list**: the rule (only a dismissed name), the write and
 * `reopen_place_name`, whose `prev` is the dismissal it lifted. The undo of a dismissal runs it.
 */
export async function reopenPlaceNameImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { id: Id<'corpusPlaceNames'>; auditReason?: AuditReasonOrText },
): Promise<Id<'moderationActions'>> {
  const row = await placeNameOf(ctx, args.id);
  await assertPlaceNameVerb(ctx, actor, row, 'reopenPlaceName');
  const prev: PlaceNameReopenPrev = {
    status: 'dismissed',
    reason: row.dismissReason ?? 'other',
    note: row.dismissNote ?? null,
  };
  const now = Date.now();
  await writePlaceName(ctx, row, {
    status: 'open',
    dismissReason: undefined,
    dismissNote: undefined,
    decidedByUserId: undefined,
    decidedAt: undefined,
    updatedAt: now,
  });
  return writeAudit(ctx, {
    actorId: actor._id,
    action: 'reopen_place_name',
    targetType: 'corpusPlaceName',
    targetId: row._id,
    reason: args.auditReason ?? composed`Reopened "${row.name}"`,
    metadata: {
      name: row.name,
      ...(row.waterBodyId ? { waterBodyId: row.waterBodyId } : {}),
      prev,
    },
    createdAt: now,
  });
}

/** Moderator: put a dismissed name back in the open list. */
export const reopen = mutation({
  args: { id: v.id('corpusPlaceNames') },
  handler: async (ctx, { id }): Promise<PlaceNameDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.placeNames');
    const actionId = await reopenPlaceNameImpl(ctx, actor, { id });
    return decided(ctx, actor._id, id, actionId);
  },
});

// ── Set spellings ───────────────────────────────────────────────────────────────────────────────

/** What a spellings change records as `prev`: the name and spellings it replaced. */
export type PlaceNameSpellingsPrev = { name: string; aliases: string[] };

/**
 * **A place name's spellings set** — its name and the others it goes by, by the landmark rules
 * (`normalizeLandmarkNames`), never an empty name: the rule, the spellings' check, the write (its
 * search text with it) and `set_place_name_spellings` with `prev`. Its undo sets `prev` back.
 */
export async function setPlaceNameSpellingsImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    id: Id<'corpusPlaceNames'>;
    name: string;
    aliases: readonly string[];
    reason?: AuditReasonOrText;
  },
): Promise<Id<'moderationActions'>> {
  const row = await placeNameOf(ctx, args.id);
  await assertPlaceNameVerb(ctx, actor, row, 'setSpellings');
  const checked = placeNameSpellingsRefusal(row, args.name, args.aliases);
  if ('refused' in checked) throw new ConvexError(checked.refused);
  const prev: PlaceNameSpellingsPrev = { name: row.name, aliases: [...row.aliases] };
  const now = Date.now();
  await writePlaceName(ctx, row, {
    name: checked.names.name,
    aliases: checked.names.aliases,
    updatedAt: now,
  });
  return writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_place_name_spellings',
    targetType: 'corpusPlaceName',
    targetId: row._id,
    reason: args.reason ?? composed`Spelled "${row.name}" as "${checked.names.name}"`,
    metadata: {
      name: checked.names.name,
      aliases: checked.names.aliases,
      ...(row.waterBodyId ? { waterBodyId: row.waterBodyId } : {}),
      prev,
    },
    createdAt: now,
  });
}

/**
 * Moderator: a place name's spellings changed (B01-7c) — its name and the others it goes by, by the
 * landmark rules (`normalizeLandmarkNames`), never an empty name; audited `set_place_name_spellings`
 * with `prev`, undone by setting it back. A later load keeps them (`importBatch`).
 */
export const setSpellings = mutation({
  args: { id: v.id('corpusPlaceNames'), name: v.string(), aliases: v.array(v.string()) },
  handler: async (ctx, { id, name, aliases }): Promise<PlaceNameDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.placeNames');
    const actionId = await setPlaceNameSpellingsImpl(ctx, actor, { id, name, aliases });
    return decided(ctx, actor._id, id, actionId);
  },
});

// ── File as a spelling ──────────────────────────────────────────────────────────────────────────

/**
 * Moderator: the name is a landmark already on the map, spelled differently ("Isle LaMotte" for
 * Isle La Motte). Its spellings join the landmark's, its count joins the prominence, and it is placed
 * — through `writePlaceName`, so the lane's count moves (GR26). Audited on the landmark
 * (`edit_landmark`), whose undo puts the landmark's spellings back; the name stays placed (its own
 * undo is refused, as before).
 */
export const fileAsSpelling = mutation({
  args: { id: v.id('corpusPlaceNames'), landmarkId: v.id('bodyLandmarks') },
  handler: async (ctx, { id, landmarkId }) => {
    const actor = await requireCapability(ctx, 'corpus.placeNames');
    const row = await placeNameOf(ctx, id);
    if (row.status !== 'open') throw new ConvexError(`"${row.name}" has already been decided`);
    const landmark = await ctx.db.get(landmarkId);
    if (!landmark || landmark.removedAt !== undefined) {
      throw new ConvexError('That landmark is no longer on the map');
    }
    if (row.waterBodyId !== undefined && row.waterBodyId !== landmark.waterBodyId) {
      throw new ConvexError('That landmark is on another lake');
    }
    const now = Date.now();
    const names = normalizeLandmarkNames(landmark.name, [
      ...landmark.aliases,
      row.name,
      ...row.aliases,
    ]);
    const aliases = names?.aliases ?? landmark.aliases;
    // Every spelling must land: a landmark near its spelling cap would drop the row's later ones
    // silently, and the name would leave the queue with them lost. A spelling no landmark could
    // carry (blank, or too long) is the only one let go — never the row's own name.
    const kept = new Set([landmark.name, ...aliases].map(landmarkNameKey));
    const carries = [row.name, ...row.aliases].every(
      (n) => kept.has(landmarkNameKey(n)) || (n !== row.name && !normalizeLandmarkNames(n)),
    );
    if (!carries) {
      throw new ConvexError(
        `"${landmark.name}" already carries as many spellings as a landmark keeps — edit it to make room`,
      );
    }
    // The checks an edit runs: never a name a bay here answers to (by the one rule, at the
    // landmark's own point — the spellings join it there), never the same place as another landmark.
    await assertNotABayName(ctx, landmark.waterBodyId, {
      point: landmark.point,
      names: [row.name, ...row.aliases],
    });
    assertNotDuplicate(
      await liveLandmarksForBody(ctx, landmark.waterBodyId),
      { ...landmark, aliases },
      landmark._id,
    );
    await ctx.db.patch(landmark._id, {
      aliases,
      corpusMessages: Math.max(landmark.corpusMessages ?? 0, row.messages),
      moderatorEditedAt: now,
      updatedAt: now,
    });
    // The spelling joins the body's short list of names (`lib/bodyNames`).
    await refreshBodyNames(ctx, landmark.waterBodyId);
    await auditLandmark(
      ctx,
      actor._id,
      'edit_landmark',
      landmark._id,
      composed`Spelled "${row.name}"`,
      {
        corpusName: row.name,
      },
    );
    await writePlaceName(ctx, row, {
      status: 'placed',
      waterBodyId: landmark.waterBodyId,
      landmarkId: landmark._id,
      decidedByUserId: actor._id,
      decidedAt: now,
      updatedAt: now,
    });
    // The name left the body's open asks after the audit row's refresh: the library reads it again.
    await refreshBodyLibrary(ctx, landmark.waterBodyId);
  },
});
