/** The shape of `cameras.json` (B10). The loader's argument shape is the contract's, not this one. */

export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * - `show`: its picture or its player goes on the lake's page.
 * - `link`: listed, and opens the owner's site.
 * - `off`: looks at a lake but is dark; listed as off.
 */
export type Standing = 'show' | 'link' | 'off';

export type CameraKind = 'youtube' | 'still' | 'link';

export type CameraSource =
  | {
      type: 'youtube';
      /**
       * The channel, never a video's id or title: those are YouTube's data, which we may keep for 30
       * days, and a stream gets new ones when it restarts.
       */
      channelId: string;
      /**
       * Our words for picking its stream out of the channel's: a live stream is this camera when its
       * title has all of them, in any case. Lowercase. Empty only for an `off` camera.
       */
      matchWords: string[];
      /** No other stream was on the channel, so a live one there is this camera whatever its title. */
      onlyStreamOnChannel: boolean;
    }
  | { type: 'vermontRoads'; network: 'Vermont'; cameraId: string }
  | { type: 'usgs'; camId: string; expectedMinutes: number }
  | {
      type: 'picture';
      url: string;
      /** How often the picture was seen to change, where we measured it. */
      expectedMinutes?: number;
      /** The site's robots.txt rules out the picture's address, so no machine may fetch it. */
      robotsDisallowed?: boolean;
    }
  | { type: 'page'; url: string };

/**
 * - `writtenTerms`: terms that allow it.
 * - `nothingForbids`: we looked and found nothing either way.
 * - `linkOnly`: nothing forbids it, but there is nothing of theirs we can show.
 * - `ownerForbids`: the owner, or its video host, says no. Only ever a link.
 */
export type PermissionBasis = 'writtenTerms' | 'nothingForbids' | 'linkOnly' | 'ownerForbids';

export type PositionSource = 'vermontRoadFeed' | 'usgs' | 'phenocam';

export interface Camera {
  /** Ours, and permanent: how a second run knows the camera it loaded. */
  key: string;
  standing: Standing;
  /** The lake by name and state, with a point on its water. Null when nobody has named the lake. */
  waterBody: { name: string; state: string; near: LatLng } | null;
  /** Why this camera can't go in yet: its lake is unnamed, or has no row. */
  missingWaterBody?: string;
  name: string;
  place: string;
  kind: CameraKind;
  source: CameraSource;
  owner: { name: string; page: string };
  credit: string;
  permission: { basis: PermissionBasis; evidence: string; lookedOn: string };
  /** Only ever a published position, and it says whose. */
  position: (LatLng & { source: PositionSource; checkedOn: string; check: string }) | null;
  /** Always null here: no source we trust says which way a camera looks, so a person sets it. */
  direction: null;
  /** For `off`: the day it last worked, or null when we have never seen it working. */
  lastSeen?: string | null;
  /** Why the owner's page must not be linked. */
  noLink?: string;
  weakView?: boolean;
  /** Something a person should settle before or after it goes in. Staff only. */
  confirm?: string;
  /** Staff only. */
  notes?: string;
}

/** A camera skaters never see, kept so a suggestion of it is recognized. */
export interface StaffOnlyCamera {
  key: string;
  name: string;
  place: string;
  reason: string;
  address: string;
  /** How many cameras the row stands for: more than one only where the list doesn't name them. */
  covers: number;
  lookedOn: string;
  channelId?: string;
  matchWords?: string[];
}

export interface CameraList {
  cameras: Camera[];
  notGoingIn: StaffOnlyCamera[];
}
