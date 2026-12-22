/**
 * **Someone went through the ice** (D501): the reads and writes that belong to an accident report alone.
 * The section itself is written with the report (`reports.create`, `posts.create`, `reports.update`), and
 * its pin with the hazard; the rules and every word are core's (`accident.ts`).
 */

import type { FeedCardData } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { mutation, query } from './_generated/server';

/** What a lake's page says of a recent one: when it was, and the report to read. */
export interface BodyAccident {
  reportId: Id<'reports'>;
  /** When it happened, as `accidentWhen` reads it; `at` is absent when the author wasn't sure. */
  at?: number;
  skateEndTime: number;
  timeZone: string;
}

/**
 * The strip above Latest: at most two cards, one a lake, newest accident first (`accidentStrip`), on
 * lakes the viewer favorited or could drive to. Empty signed out.
 */
export const strip = query({
  args: {},
  handler: async (_ctx): Promise<FeedCardData[]> => [],
});

/** The newest accident on a lake while the strip would still show it, or `null`. */
export const forBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (_ctx, _args): Promise<BodyAccident | null> => null,
});

/** The author adds, changes or clears (`null`) who helped, any time later, without editing the report. */
export const setRescue = mutation({
  args: { reportId: v.id('reports'), rescue: v.union(v.string(), v.null()) },
  handler: async (_ctx, _args): Promise<null> => {
    throw new ConvexError('Not built yet');
  },
});

/** Staff clear the rescue words, for someone named there who asks to be left out. */
export const clearRescue = mutation({
  args: { reportId: v.id('reports'), reason: v.optional(v.string()) },
  handler: async (_ctx, _args): Promise<null> => {
    throw new ConvexError('Not built yet');
  },
});

/** Staff take a report out of the strip, and its lake's line, without hiding it. */
export const hideFromStrip = mutation({
  args: { reportId: v.id('reports'), reason: v.optional(v.string()) },
  handler: async (_ctx, _args): Promise<null> => {
    throw new ConvexError('Not built yet');
  },
});
