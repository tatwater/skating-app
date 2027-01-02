/** The lake cams' validators: one shape for the schema and for every function's arguments. */

import {
  CAMERA_HIDDEN_REASONS,
  CAMERA_PERMISSIONS,
  CAMERA_TROUBLES,
  GUESS_CONFIDENCES,
  LOOK_FAILURES,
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
    matchWords: v.array(v.string()),
    onlyStream: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal('still'),
    from: v.literal('address'),
    url: v.string(),
    robotsDisallowed: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal('still'),
    from: v.literal('vermont_roads'),
    /** The feed's `netId` and `id`, such as `Vermont` and `US-2 WB ALBURGH`. */
    netId: v.string(),
    id: v.string(),
  }),
  v.object({ kind: v.literal('still'), from: v.literal('usgs'), cameraId: v.string() }),
  v.object({ kind: v.literal('link') }),
);

const published = v.object({
  from: v.literal('published'),
  publisher: v.optional(v.string()),
  checkedAt: v.optional(v.number()),
  note: v.optional(v.string()),
});
const guess = v.object({
  from: v.literal('guess'),
  confidence: v.optional(literals(GUESS_CONFIDENCES)),
  /** What the guess rests on. */
  note: v.optional(v.string()),
});
const person = v.object({
  from: v.literal('person'),
  byUserId: v.id('profiles'),
  at: v.number(),
});
/** Core's `Placed`: who says so. */
export const placed = v.union(published, guess, person);

/**
 * Where a camera stands, which way it looks and how wide it sees, each with who says so. Skaters get
 * core's `shownPlacement` and nothing else of it.
 */
export const cameraPlacement = {
  pin: v.optional(v.object({ point: latLng, placed })),
  direction: v.optional(v.object({ bearingDeg: v.number(), placed })),
  width: v.optional(v.object({ widthDeg: v.number(), placed })),
};

/** Why we may show it, what that rests on, and the date somebody looked. */
export const cameraPermission = v.object({
  basis: literals(CAMERA_PERMISSIONS),
  evidence: v.optional(v.string()),
  lookedAt: v.number(),
});

/** What an add or an edit gives: the row less its placement and what the server stamps. */
export const cameraFields = {
  waterBodyId: v.optional(v.id('waterBodies')),
  name: v.string(),
  place: v.optional(v.string()),
  source: cameraSource,
  /** A link's alone: the picture it showed before, so that address is known for this camera. Never asked for. */
  pictureWas: v.optional(v.string()),
  pageUrl: v.optional(v.string()),
  /** Why the page must not be linked. Staff still see it. */
  noLink: v.optional(v.string()),
  ownerName: v.optional(v.string()),
  credit: v.optional(v.string()),
  permission: v.optional(cameraPermission),
  /** At somebody's home, or it may be: skaters get no mark, whoever placed it. */
  privateHome: v.optional(v.boolean()),
  /** Why it has no pin, or no direction. */
  noPin: v.optional(v.string()),
  noDirection: v.optional(v.string()),
  /** It shows little of the lake. */
  weakView: v.optional(v.boolean()),
  /** Skaters get its newest picture and no day back. */
  newestOnly: v.optional(v.boolean()),
  /** How often its picture changes, as measured or as its source states (core's `checkEveryMs`). */
  expectedEveryMs: v.optional(v.number()),
  /** How often its owner's server is visited, where staff chose. */
  checkEveryMs: v.optional(v.number()),
  /** Something a person should settle about it, and anything else staff should know. */
  toConfirm: v.optional(v.string()),
  notes: v.optional(v.string()),
};

/** Where a staff member says a camera stands as they add it. */
export const staffPlacement = v.object({
  point: latLng,
  bearingDeg: v.optional(v.number()),
  widthDeg: v.optional(v.number()),
});

export const ownerNo = v.object({
  how: literals(OWNER_NO_SOURCES),
  at: v.number(),
  /** Absent: the launch data's. */
  recordedByUserId: v.optional(v.id('profiles')),
  note: v.optional(v.string()),
});

export const cameraHidden = v.object({
  reason: literals(CAMERA_HIDDEN_REASONS),
  at: v.number(),
  byUserId: v.optional(v.id('profiles')),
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

/** What one reading of a channel came to: the videos it gave, those live, and whether there were more. */
export const channelRead = v.object({
  at: v.number(),
  videos: v.number(),
  live: v.number(),
  more: v.boolean(),
});

/** One camera as the launch data gives it. Nothing in it may say a person placed it. */
const loadPlaced = v.union(published, guess);
export const cameraToLoad = v.object({
  ...cameraFields,
  /** The launch data's own name for it, for good. */
  key: v.string(),
  pin: v.optional(v.object({ point: latLng, placed: loadPlaced })),
  direction: v.optional(v.object({ bearingDeg: v.number(), placed: loadPlaced })),
  width: v.optional(v.object({ widthDeg: v.number(), placed: loadPlaced })),
  ownerNo: v.optional(ownerNo.omit('recordedByUserId')),
  hidden: v.optional(cameraHidden.omit('byUserId')),
  /** A link whose camera is dark. */
  off: v.optional(v.boolean()),
  /** The day it last worked, `YYYY-MM-DD`. Absent: never seen working, or it's on. */
  lastSeenOn: v.optional(v.string()),
});

/** What a server sent in place of a picture (`request.ts`'s `Answer`). Staff only: its words are a stranger's. */
export const cameraAnswer = v.object({
  status: v.number(),
  type: v.optional(v.string()),
  server: v.optional(v.string()),
  bytes: v.optional(v.number()),
  hint: v.optional(v.string()),
});

/** What YouTube told us of a suggested link, and when: erased at 28 days, like the rest of its data. */
export const suggestedStream = v.object({
  /** Live when we asked. Nothing else here is known of a video that wasn't. */
  live: v.boolean(),
  /** Its owner lets other sites play it. */
  embeddable: v.optional(v.boolean()),
  channelId: v.optional(v.string()),
  channelTitle: v.optional(v.string()),
  title: v.optional(v.string()),
  fetchedAt: v.number(),
});

/** A camera somebody suggests. A stranger typed it: staff open the address, and our server never does. */
export const suggestedCamera = v.object({
  address: v.string(),
  name: v.optional(v.string()),
  /** Only what they set themselves. */
  point: v.optional(latLng),
  bearingDeg: v.optional(v.number()),
  widthDeg: v.optional(v.number()),
  youTube: v.optional(suggestedStream),
});

/** One look at a camera, as its row of recent checks keeps it. */
export const cameraCheck = v.object({
  at: v.number(),
  ok: v.boolean(),
  /** How long it took to answer. */
  ms: v.optional(v.number()),
  trouble: v.optional(literals(CAMERA_TROUBLES)),
  /** Why it got no picture. */
  why: v.optional(literals(LOOK_FAILURES)),
  /** What came in its place; with `ok`, at the first of its two tries. */
  answer: v.optional(cameraAnswer),
  /** It took a second try. */
  retried: v.optional(v.boolean()),
});

export const lookFailure = literals(LOOK_FAILURES);
