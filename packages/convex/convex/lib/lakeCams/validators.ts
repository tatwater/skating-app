/** The lake cams' validators: one shape for the schema and for every function's arguments. */

import {
  CAMERA_HIDDEN_REASONS,
  CAMERA_PERMISSIONS,
  CAMERA_TROUBLES,
  OWNER_NO_SOURCES,
} from '@skating/core';
import { v } from 'convex/values';
import { latLng, literals } from '../validators';

/** Core's `CameraSource`. Staff only: a raw address never reaches a skater. */
export const cameraSource = v.union(
  v.object({
    kind: v.literal('youtube'),
    /** The channel, never a video: a stream gets a new address each time it restarts. */
    channelId: v.string(),
    /** For a channel with several cameras: what this one's title holds. */
    titleMatch: v.optional(v.string()),
  }),
  v.object({ kind: v.literal('still'), from: v.literal('address'), url: v.string() }),
  v.object({
    kind: v.literal('still'),
    from: v.literal('vermont_roads'),
    /** The feed's name for it, such as `US-2 WB ALBURGH`. */
    cameraName: v.string(),
  }),
  v.object({ kind: v.literal('still'), from: v.literal('usgs'), cameraId: v.string() }),
  v.object({ kind: v.literal('link') }),
);

/** Core's `CameraFacing`, as a caller gives it: stored only through `normalizeFacing`. */
export const cameraFacing = v.object({ bearingDeg: v.number(), widthDeg: v.number() });

/** Core's `Placed`: a feed's word, our unchecked guess, or a person's, with who and when. */
const placed = v.union(
  v.object({ from: v.literal('published') }),
  v.object({ from: v.literal('guess') }),
  v.object({ from: v.literal('person'), byUserId: v.id('profiles'), at: v.number() }),
);

/** Where a camera stands and which way it looks, as stored. Skaters get core's `shownPlacement`. */
export const cameraPlacement = {
  pin: v.optional(v.object({ point: latLng, placed })),
  facing: v.optional(v.object({ ...cameraFacing.fields, placed })),
};

/** Why we may show it, and the date somebody looked. */
export const cameraPermission = v.object({
  basis: literals(CAMERA_PERMISSIONS),
  lookedAt: v.number(),
});

/** What an add or an edit gives: the row less its placement and what the server stamps. */
export const cameraFields = {
  waterBodyId: v.optional(v.id('waterBodies')),
  name: v.string(),
  place: v.optional(v.string()),
  source: cameraSource,
  pageUrl: v.optional(v.string()),
  ownerName: v.optional(v.string()),
  credit: v.optional(v.string()),
  permission: v.optional(cameraPermission),
};

export const ownerNo = v.object({
  how: literals(OWNER_NO_SOURCES),
  at: v.number(),
  recordedByUserId: v.id('profiles'),
  note: v.optional(v.string()),
});

export const cameraHidden = v.object({
  reason: literals(CAMERA_HIDDEN_REASONS),
  at: v.number(),
  byUserId: v.id('profiles'),
  note: v.optional(v.string()),
});

/** What YouTube told us of a stream, and when. */
export const cameraVideo = v.object({
  videoId: v.string(),
  title: v.optional(v.string()),
  /** YouTube's *Made for Kids*: the player is then embedded with tracking off. */
  madeForKids: v.optional(v.boolean()),
  fetchedAt: v.number(),
});

/** What YouTube told us of its channel, and when: asked daily, so it outlasts a stream that ended. */
export const cameraChannel = v.object({ name: v.string(), fetchedAt: v.number() });

/** One look at a camera, as its row of recent checks keeps it. */
export const cameraCheck = v.object({
  at: v.number(),
  ok: v.boolean(),
  /** How long it took to answer. */
  ms: v.optional(v.number()),
  trouble: v.optional(literals(CAMERA_TROUBLES)),
});
