/**
 * What the report form asks about a sighting that lies on a hazard already on the map: *is that the one
 * you mean?* The server asks itself the same thing of the answer as the Report posts
 * (`lib/sightingHazards`), so a *yes* the form offered is one the Report keeps.
 */

import { normalizeSightings, SIGHTINGS } from '@skating/core';
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { query } from './_generated/server';
import { HAZARD_MAX_PER_REPORT } from './hazards';
import { getCurrentProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { addedSightings, hazardsToAskAbout } from './lib/sightingHazards';
import { signedOut } from './lib/signedIn';
import { chipInput } from './lib/validators';

/**
 * The hazard to ask about for each of these sightings that has one, by the sighting's key
 * (`sightingKey`). Ids of hazards on the lake's map, which `hazards.listForBody` gives anyone.
 */
export const toAskAbout = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    sightings: v.array(chipInput(SIGHTINGS)),
    /** The Report's own hazards: a sighting on one of these is of that one, with nothing to ask. */
    own: v.array(v.string()),
    /** The Report being edited: what it said already has its pin, and isn't asked about again. */
    posted: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ sighting: string; hazardId: Id<'hazards'> }[]> => {
    if (await signedOut(ctx)) return [];
    const body = await resolveSurvivor(ctx, args.waterBodyId);
    if (!body) return [];
    const reportId = args.posted === undefined ? null : ctx.db.normalizeId('reports', args.posted);
    const report = reportId === null ? null : await ctx.db.get(reportId);
    const said = normalizeSightings(args.sightings);
    // The caller's own: what somebody else's report says is that report's to read.
    const mine = report !== null && report.authorId === (await getCurrentProfile(ctx))?._id;
    const fresh = mine ? addedSightings(report.sightings, said) : said;
    const own = new Set(args.own.slice(0, HAZARD_MAX_PER_REPORT));
    return hazardsToAskAbout(ctx, body, fresh, own, Date.now());
  },
});
