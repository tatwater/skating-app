/** The shape of `cameras.json` (B10). `row.ts` turns it into what `lakeCamsLoad.addMissing` takes. */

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
       * title has all of them, in any case. Lowercase. Empty only for an `off` camera whose `notes`
       * say why: the checker never looks for a stream it has no words for.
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
      /**
       * How often to ask its owner's server, where we settled that for this one. Without it the
       * checker goes no faster than the picture changes, or its own usual pace.
       */
      checkEveryMinutes?: number;
      /** The site's robots.txt rules out the picture's address, so no machine may fetch it. */
      robotsDisallowed?: boolean;
    }
  | {
      type: 'page';
      url: string;
      /** The picture it would show if its server let ours in: a suggestion of it is this camera. */
      pictureWas?: string;
    };

/**
 * - `writtenTerms`: terms that allow it.
 * - `nothingForbids`: we looked and found nothing either way. A link has this too when it's a filter on the
 *   way, and not its owner, that stops us: staff read `linkOnly` as "we may only link to it".
 * - `linkOnly`: nothing forbids it, but there is nothing of theirs we can show.
 * - `ownerForbids`: the owner, or its video host, says no. Only ever a link.
 */
export type PermissionBasis = 'writtenTerms' | 'nothingForbids' | 'linkOnly' | 'ownerForbids';

/** Who publishes where a camera is. */
export type Publisher = 'vermontRoadFeed' | 'usgs' | 'phenocam';

/**
 * Where one value of a placement came from: the camera's own publisher, or **our guess**, which the
 * founder checks. A person's placement is made in the console, so no value here may say it is one.
 */
export type Provenance =
  | { source: 'published'; publisher: Publisher; checkedOn: string; check: string }
  | { source: 'guess'; confidence: 'high' | 'medium' | 'low'; reason: string };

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
  position: (LatLng & Provenance) | null;
  /** Why it has no pin: exactly when `position` is null. */
  noPin?: string;
  /** The middle of the view, in degrees clockwise from true north. */
  direction: ({ degrees: number } & Provenance) | null;
  /** Why it has no direction: exactly when `direction` is null. */
  noDirection?: string;
  /** How wide the view is, in degrees. Only with a direction. */
  width: ({ degrees: number } & Provenance) | null;
  /** It is, or may be, at somebody's home: it gets no pin and no direction, so neither finds it. */
  privateHome?: boolean;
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

/** Why it's kept for staff: core's `CAMERA_HIDDEN_REASONS`. */
export type HiddenReason =
  | 'no_lake_in_view'
  | 'gone_for_good'
  | 'owner_wants_no_link'
  | 'shows_a_home';

/** A camera skaters never see, kept so a suggestion of it is recognized. */
export interface StaffOnlyCamera {
  key: string;
  name: string;
  place: string;
  hidden: HiddenReason;
  /** The same in words, for staff. */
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
