/**
 * The launch data's way in (Phase B10, `scripts/seed-lake-cams`). Internal, so `convex run` reaches it
 * without an identity, which production refuses.
 *
 * **It only ever creates.** A camera that's already here, or that staff deleted, is left exactly as it
 * is, so a pin somebody moved, an owner's "no" and a hidden camera all outlast a second load.
 */

import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import { readCamera, readPlacement } from './lib/lakeCams/fields';
import { allCams, roomRefusal } from './lib/lakeCams/rows';
import { cameraToLoad } from './lib/lakeCams/validators';
import { mapRowFor } from './lib/mapRows';

/** The most cameras in one call. */
export const LOAD_BATCH = 50;
const PAGE = 100;

/** Which rows hold this camera already, by the launch data's key or by its source. */
async function alreadyKnown(
  ctx: MutationCtx,
  key: string,
  sourceKey: string | undefined,
): Promise<'there' | 'gone' | null> {
  for (const table of ['lakeCams', 'lakeCamsGone'] as const) {
    const byKey = await ctx.db
      .query(table)
      .withIndex('by_key', (q) => q.eq('key', key))
      .first();
    const bySource =
      byKey !== null || sourceKey === undefined
        ? byKey
        : await ctx.db
            .query(table)
            .withIndex('by_source_key', (q) => q.eq('sourceKey', sourceKey))
            .first();
    if (bySource !== null) return table === 'lakeCams' ? 'there' : 'gone';
  }
  return null;
}

/** A day as the noon of it in UTC: the same date across the Americas. `null` if it isn't one. */
function noonOf(day: string): number | null {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T12:00:00Z`) : Number.NaN;
  // February 30 parses as March 2.
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day) ? at : null;
}

export interface LoadedCamera {
  key: string;
  /** `there`: one with its key or its source is here. `gone`: staff deleted it. Neither is written. */
  did: 'added' | 'there' | 'gone' | 'refused';
  why?: string;
}

/** Adds the cameras that are missing, and says what it did with each. One refused stops no other. */
export const addMissing = internalMutation({
  args: { cameras: v.array(cameraToLoad) },
  handler: async (ctx, { cameras }): Promise<LoadedCamera[]> => {
    if (cameras.length > LOAD_BATCH) throw new Error(`At most ${LOAD_BATCH} cameras a call`);
    const now = Date.now();
    const done: LoadedCamera[] = [];
    // Counted once a call, and added to as rows go in: a batch that read the table for each camera
    // would pass Convex's limit long before the table is full.
    const before = await allCams(ctx);
    let inAll = before.length;
    const onLake = new Map<Id<'waterBodies'>, number>();
    for (const { waterBodyId: id } of before) {
      if (id !== undefined) onLake.set(id, (onLake.get(id) ?? 0) + 1);
    }
    // By the map's short row, once a lake: a big lake's own row is half a megabyte of outline.
    const lakes = new Map<Id<'waterBodies'>, boolean>();
    const isHere = async (id: Id<'waterBodies'>) => {
      const here = lakes.get(id) ?? (await mapRowFor(ctx, id)) !== null;
      lakes.set(id, here);
      return here;
    };
    for (const camera of cameras) {
      const { key, pin, direction, width, off, lastSeenOn, ownerNo, hidden, ...rest } = camera;
      const say = (did: LoadedCamera['did'], why?: string) =>
        done.push({ key, did, ...(why !== undefined ? { why } : {}) });
      const read = readCamera(rest);
      if (!read.ok) {
        say('refused', read.why);
        continue;
      }
      const known = await alreadyKnown(ctx, key, read.fields.sourceKey);
      if (known !== null) {
        say(known);
        continue;
      }
      const placement = readPlacement({ pin, direction, width });
      const lastSeenAt = lastSeenOn === undefined ? undefined : noonOf(lastSeenOn);
      const lake = rest.waterBodyId;
      const why =
        placement === null
          ? 'Its place isn’t on the map, or a note on it is too long.'
          : lastSeenAt === null
            ? 'The day it was last seen isn’t a date.'
            : lake !== undefined && !(await isHere(lake))
              ? 'Its lake isn’t here.'
              : lake === undefined && hidden === undefined
                ? 'It’s on no lake, and nothing says why.'
                : roomRefusal(inAll, lake === undefined ? 0 : (onLake.get(lake) ?? 0));
      if (why !== null || placement === null || lastSeenAt === null) {
        say('refused', why ?? undefined);
        continue;
      }
      const cameraId = await ctx.db.insert('lakeCams', {
        ...read.fields,
        ...placement,
        key,
        ownerNo,
        hidden,
        ...(off === true ? { saidOff: { at: now } } : {}),
        createdAt: now,
        updatedAt: now,
      });
      if (lastSeenAt !== undefined) await ctx.db.insert('lakeCamStates', { cameraId, lastSeenAt });
      inAll++;
      if (lake !== undefined) onLake.set(lake, (onLake.get(lake) ?? 0) + 1);
      say('added');
    }
    return done;
  },
});

const cursorArg = { cursor: v.optional(v.string()) };

/** The cameras here, a page at a time: what a dry run compares the launch data with. */
export const listCameras = internalQuery({
  args: cursorArg,
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query('lakeCams')
      .paginate({ cursor: cursor ?? null, numItems: PAGE });
    return {
      cameras: page.page.map(({ key, sourceKey, source, name }) => ({
        key,
        sourceKey,
        source,
        name,
      })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** The cameras staff deleted, a page at a time: what a load never brings back. */
export const listGone = internalQuery({
  args: cursorArg,
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query('lakeCamsGone')
      .paginate({ cursor: cursor ?? null, numItems: PAGE });
    return {
      gone: page.page.map(({ key, sourceKey, cameraName }) => ({ key, sourceKey, cameraName })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});
