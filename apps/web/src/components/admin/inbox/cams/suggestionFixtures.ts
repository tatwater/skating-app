/** Story and test support: a camera a skater sent in, as the Inbox reads it, on Mascoma Lake. */
import type { Id } from '@skating/convex/dataModel';

import { LAKE_ID } from '../../cams/camFixtures';
import { KATE_ASK, LUC_ASK } from '../handlers/asks/askFixtures';
import { REQUEST_NOW } from '../handlers/Request/requestFixtures';
import type { RequestItem } from '../handlers/Request/requestModel';
import type { Suggestion } from './suggestionModel';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const SUGGEST_NOW = REQUEST_NOW;
export const REQUEST_ID = 'rq_suggested_cam' as Id<'waterBodyRequests'>;
const ACRE = 4046.8564224;

const ASK = {
  ...KATE_ASK,
  requestId: REQUEST_ID,
  askedAt: SUGGEST_NOW - 2 * HOUR,
  note: 'It looks up the lake from the beach end.',
  name: null,
  activityId: null,
  skate: null,
};

export const SUGGESTED_ITEM: RequestItem = {
  itemId: 'i_suggested_cam' as Id<'inboxItems'>,
  lane: 'requests',
  facet: 'suggest_camera',
  filedAt: ASK.askedAt,
  lastActivityAt: ASK.askedAt,
  memberCount: 1,
  memberCountIsFloor: false,
  decided: null,
  kind: 'request',
  requestKind: 'suggest_camera',
  body: {
    waterBodyId: LAKE_ID,
    name: 'Mascoma Lake',
    place: 'Enfield, NH',
    type: 'lakePond',
    areaSqM: 1158 * ACRE,
    removed: false,
    point: { lat: 43.63, lng: -72.15 },
  },
  asks: [ASK],
  candidate: null,
  resolveError: null,
  ruling: null,
  dormancy: null,
  asksCut: false,
  can: { approve: null, decline: null },
  canCode: {},
  primaryRequestId: REQUEST_ID,
};

/** Two people sent in the same one. */
export const SUGGESTED_TWICE: RequestItem = {
  ...SUGGESTED_ITEM,
  memberCount: 2,
  asks: [ASK, { ...LUC_ASK, note: null }],
};

/** A live video, placed and turned, its title naming the lake. */
export const LIVE: Suggestion = {
  requestId: REQUEST_ID,
  waterBodyId: LAKE_ID,
  address: 'https://www.youtube.com/watch?v=abcdefghijk',
  youTubeLink: 'video',
  name: null,
  placed: {
    requestId: REQUEST_ID,
    point: { lat: 43.6241, lng: -72.1358 },
    bearingDeg: 250,
    widthDeg: 70,
  },
  youTube: {
    live: true,
    embeddable: true,
    channelId: 'UCabcdefghijklmnopqrstuv',
    channelTitle: 'Enfield Village Cams',
    title: 'Mascoma Lake live',
    fetchedAt: SUGGEST_NOW - 5 * MINUTE,
  },
  onFile: [],
};

/** A web page: nothing of it opened, no pin. */
export const PAGE: Suggestion = {
  ...LIVE,
  address: 'https://www.enfield.example/beach-cam',
  youTubeLink: null,
  name: 'Town beach',
  placed: null,
  youTube: null,
};
