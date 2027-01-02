/**
 * Corpus requests (A07b PR 2) — **the skater says "people skate here", and the catalog answers.**
 *
 * D91 put a floor under the corpus and deleted 102,000 bodies on one sentence: *"if I get user
 * feedback that someone's pond isn't there, then we can relax the rule and re-run the import."* That
 * fallback never existed as anything but a sledgehammer. This is the scalpel: a skater points at
 * water — or at a lake we know but shelved — and asks. A moderator answers.
 *
 * Eight kinds of request — one per non-active standing, and three more things a person can ask for
 * (`standing.ts`):
 *
 * - **`activate`** — the body is in the corpus and dormant. *"Put it back on the active map."* The
 *   common case once the corpus is tiered, and the cheapest: no geometry, no catalog, one decision.
 * - **`admit`** — nothing in the corpus at this coordinate. *"This is water; we skate it."* The
 *   resolver asks the catalog for the polygon (D106) and a moderator admits it with its real
 *   geometry, `includedByRequest` (D107). The user never draws.
 * - **`restore`** — the body was removed (D48). *"That was wrong, or things changed."*
 * - **`contest_access`** — a moderator ruled no public access. *"There is a way in, and here it is."*
 * - **`takedown`** — *"I own this; please take it off the map."* The intake D48 deferred to Phase 07
 *   and nobody built. Founder call 2026-09-16: the fifth kind, here.
 * - **`name_bay`** — the lake is active and a part of it is a place of its own. *"We skate this bay
 *   as its own trip; give it its own page."* The sub-area queue (D201): the ask carries the bay's
 *   name and a point, a moderator draws it with the chord tool, and approving it is the record
 *   that the bay was asked for. The corpus seed's sixteen destination bays are filed this way too,
 *   so the one-off list and every future ask are the same queue, on the same page.
 * - **`name_landmark`** — a place skaters steer by that no map has (D202): *"bird poop rock"*. Filed
 *   by the report write when a skater names a spot on the lake that no landmark answers to — the
 *   name and the point they tapped, and the report that used it. A moderator adds it as a landmark
 *   from the lake editor, which answers every ask for the same name at once. Not a drawer action: a
 *   landmark is a point, and the sheet is where a skater already has the lake under a finger.
 * - **`suggest_camera`** — a webcam on the lake that we don't have (B10 §7). Filed from the lake's
 *   cameras (`lakeCamsAsks.suggest`) and approved by adding the camera, so the corpus's own
 *   `create` and `approve` refuse it. Two people with one link are one question.
 *
 * ## Why a request is a proposal and a moderator admits (D107)
 *
 * The floor deleted 102,000 bodies and most of them are farm dugouts, retention basins and widenings
 * in a brook. One tap is not evidence against that; it is a request to look. The review is cheap —
 * for `admit` the moderator is approving *geometry that already exists in a catalog*, not
 * adjudicating a drawing — and a declined request stays as a record, so the same pond asked for by
 * four people reads as four people rather than one unanswered tap.
 *
 * ## The resolver runs against the live service, not the archives (inverting the plan's order)
 *
 * The plan said archives first, `hydro.nationalmap.gov` second. But "the archives" is a laptop, and a
 * request that waits on a person at a terminal is a request nobody answers. A Convex action can ask
 * the live 3DHP waterbody layer — the same service `measure3dhp` already queries, re-publishing NHD,
 * which is frozen — for the polygon under a point in one call. The archive stays as the manual
 * fallback for the day the service is down. Whichever answers, the candidate records which one and
 * what it returned: a body admitted by request has a provenance story exactly as much as one admitted
 * by a campaign.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import {
  type BBox,
  type LatLng,
  pointInPolygon,
  polygonBBox,
  representativePoint,
  surfaceAreaSqM,
} from './geometry';
import type { Standing } from './standing';
import type { WaterBodyClass } from './types';
import { classifyThreeDhp } from './waterClass';

// ── Vocabulary ─────────────────────────────────────────────────────────────────────────────────

export const REQUEST_KINDS = [
  'activate',
  'admit',
  'restore',
  'contest_access',
  'takedown',
  'name_bay',
  'name_landmark',
  'suggest_camera',
] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/**
 * A request's life: `open` until a moderator decides; `approved` or `declined` after. For an `admit`,
 * `open` also covers the window before the resolver has answered — the queue shows whether a
 * candidate is attached. `retracted` is the asker's own withdrawal while it was still open (D248):
 * no moderator decides it after, and it is erased 30 days on.
 */
export const REQUEST_STATUSES = ['open', 'approved', 'declined', 'retracted'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/**
 * Who filed a request (D289, the governor's ruling of 2026-11-20): a person through one of the apps,
 * or a script (`corpusRequests.seedBayRequests`). A script's ask is machine-found work, never an Inbox
 * item. Absent on a stored row reads as `app`.
 */
export const REQUEST_ORIGINS = ['app', 'seed'] as const;
export type RequestOrigin = (typeof REQUEST_ORIGINS)[number];

/** The name a `name_bay` or `name_landmark` request carries — a place name, not a sentence. */
export const MAX_REQUEST_NAME_LENGTH = 80;

/**
 * How many landmark proposals one person may have open (D202) — their own budget beside the lake
 * and bay asks. Past it, a named spot still posts with its report; it just files no ask.
 */
export const MAX_OPEN_LANDMARK_REQUESTS_PER_USER = 10;

/** How many suggested cameras one person may have open: a budget of their own too. */
export const MAX_OPEN_CAMERA_SUGGESTIONS_PER_USER = 10;

/**
 * The key two `name_bay` asks share when they are the same question: the name folded to letters
 * and digits, so "St. Albans Bay" and "Saint Albans bay" are not two bays but "NW Bay" and
 * "Northwest Bay" still are — a moderator merges those with an alias when the bay is drawn.
 */
export function requestNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’']/g, '') // Mallett's → malletts, as `sameName` folds it
    .replace(/\bsaint\b/g, 'st')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The key two spellings of one landmark share (D202): `requestNameKey`'s fold plus a leading "the"
 * dropped, because "the Gut" and "Gut" are one place and the corpus writes both. Lives here, beside
 * the fold it extends, so a landmark proposal and a landmark are keyed by one rule;
 * `landmarks.ts` re-exports it.
 */
export function landmarkNameKey(name: string): string {
  return requestNameKey(name).replace(/^the /, '');
}

/** The key a naming request is grouped by: a bay's fold, or a landmark's for a landmark ask. */
export function requestNameKeyFor(kind: RequestKind, name: string): string {
  return kind === 'name_landmark' ? landmarkNameKey(name) : requestNameKey(name);
}

/**
 * How far an `admit` coordinate may sit from a body we already hold and still be "new water". Inside
 * this, the ask is really about that body — the server refuses with `known_water` and the clients
 * pre-resolve with the same margin so the form never opens for a lake we have.
 */
export const ADMIT_KNOWN_WATER_MARGIN_M = 50;

/**
 * Which kinds a body's standing admits. The drawer offers exactly these, and the server refuses the
 * rest, so the two cannot disagree about what can be asked of a lake.
 *
 * - active: name a bay on it, or a takedown — there is nothing else to ask *for*.
 * - dormant on the machine's or a moderator's account: bring it back, or take it down.
 * - dormant on a `none` ruling: contest the ruling, or take it down.
 * - removed: ask for a restore. A takedown of a removed body is redundant.
 * - unlisted: nothing — reads follow a merge to the survivor, and a rejected drawing is gone.
 */
export function requestKindsFor(
  standing: { standing: Standing; reason?: string } | undefined,
): RequestKind[] {
  if (!standing) return ['admit'];
  switch (standing.standing) {
    case 'active':
      return ['name_bay', 'takedown'];
    case 'dormant':
      return standing.reason === 'no_public_access'
        ? ['contest_access', 'takedown']
        : ['activate', 'takedown'];
    case 'removed':
      return ['restore'];
    case 'unlisted':
      return [];
  }
}

/** The button label for each kind — the skater's words, not the moderator's. */
export function requestKindLabel(kind: RequestKind): string {
  switch (kind) {
    case 'activate':
      return 'Ask for this lake back';
    case 'admit':
      return 'People skate here';
    case 'restore':
      return 'Ask to restore this lake';
    case 'contest_access':
      return 'There is public access';
    case 'takedown':
      return 'I own this — take it off the map';
    case 'name_bay':
      return 'Name a bay on this lake';
    case 'name_landmark':
      return 'Name a place on this lake';
    case 'suggest_camera':
      return 'Know a camera here?';
  }
}

/** The dialog a request opens — title, one sentence of guidance, and an example note. */
export interface RequestPrompt {
  title: string;
  description: string;
  placeholder: string;
  /** Present when the kind asks for a name as well as a note (`name_bay`). */
  name?: { label: string; placeholder: string };
}

export function requestPrompt(kind: RequestKind): RequestPrompt {
  switch (kind) {
    case 'activate':
      return {
        title: 'Ask for this lake back',
        description:
          'Tell the moderators why it belongs on the active map — when you skate it, how you get on.',
        placeholder: 'We skate it most Januarys; the town launch is on the north shore.',
      };
    case 'admit':
      return {
        title: 'People skate here',
        description:
          'We don’t have water here. Say what it is and how you reach it; a moderator will look it up in the catalog and add it with its real outline.',
        placeholder: 'A pond behind the school; the trail from the parking lot reaches the shore.',
      };
    case 'restore':
      return {
        title: 'Ask to restore this lake',
        description: 'This lake was taken off the map. If that has changed, say what changed.',
        placeholder: 'The land was sold to the town in 2027 and the sign came down.',
      };
    case 'contest_access':
      return {
        title: 'There is public access',
        description:
          'A moderator found no lawful way in. If there is one, say where — a launch, a right-of-way, a town lot.',
        placeholder: 'State boat launch off Route 5, open year-round.',
      };
    case 'takedown':
      return {
        title: 'Take this lake off the map',
        description:
          'If you own the land around this water and don’t want people sent here, say so. An admin will remove it; you can still record your own skates on it.',
        placeholder:
          'I own the parcel; there is no public access and we’d rather not have visitors.',
      };
    case 'name_bay':
      return {
        title: 'Name a bay on this lake',
        description:
          'A bay skaters go to as its own destination gets its own page, reports and conditions. ' +
          'Say which bay — the name people use — and where on the lake it is.',
        placeholder: 'The big bay north of the causeway; we skate it as its own trip.',
        name: { label: 'The bay’s name', placeholder: 'Malletts Bay' },
      };
    case 'name_landmark':
      return {
        title: 'Name a place on this lake',
        description:
          'A rock, a point, a camp — somewhere skaters steer by that the map doesn’t name yet. ' +
          'A moderator adds it as a label.',
        placeholder: 'The big rock the gulls sit on, off the north shore.',
        name: { label: 'What skaters call it', placeholder: 'Bird Poop Rock' },
      };
    case 'suggest_camera':
      return {
        title: 'Know a camera here?',
        description: 'Send us a link to it, and we’ll take a look.',
        placeholder: 'It’s on the library roof',
      };
  }
}

/** What the requester reads once a moderator has answered. */
export function describeRequestOutcome(request: {
  kind: RequestKind;
  status: RequestStatus;
  decisionNote?: string;
}): string | null {
  if (request.status === 'open') return null;
  if (request.status === 'retracted') return 'You withdrew this request.';
  const head =
    request.status === 'approved'
      ? request.kind === 'takedown'
        ? 'A moderator took this lake off the map.'
        : request.kind === 'admit'
          ? 'A moderator added this water to the map.'
          : request.kind === 'name_bay'
            ? 'A moderator drew this bay as a place of its own.'
            : request.kind === 'name_landmark'
              ? 'A moderator added this place to the map.'
              : request.kind === 'suggest_camera'
                ? 'A moderator added this camera.'
                : 'A moderator put this lake back on the active map.'
      : 'A moderator reviewed your request and left things as they are.';
  return request.decisionNote ? `${head} ${request.decisionNote}` : head;
}

// ── The resolver's pure half ───────────────────────────────────────────────────────────────────

/**
 * The 3DHP waterbody layer on the National Map — the same endpoint `scripts/etl` measures. 3DHP
 * re-publishes NHD across the whole Northeast (D92: 68% byte-identical, the rest float round-trip),
 * so a polygon from here is the polygon a campaign would import.
 */
export const CATALOG_POINT_SERVICE =
  'https://hydro.nationalmap.gov/arcgis/rest/services/3DHP_all/MapServer/60/query';

/** The fields the resolver asks for — `THREE_DHP_SELECT` in the ETL, plus nothing. */
export const CATALOG_POINT_FIELDS = ['id3dhp', 'gnisid', 'gnisidlabel', 'featuretype', 'areasqkm'];

/** The one-call point query: every waterbody feature intersecting the coordinate, as GeoJSON. */
export function catalogQueryUrl(coord: LatLng): string {
  const params = new URLSearchParams({
    geometry: `${coord.lng},${coord.lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: CATALOG_POINT_FIELDS.join(','),
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  return `${CATALOG_POINT_SERVICE}?${params.toString()}`;
}

/** What the resolver attaches to an `admit` request when the catalog knows the water. */
export interface CatalogCandidate {
  source: '3dhp';
  /** `id3dhp` — the catalog's own id, and the row's `externalId` / `threeDhpId` if admitted. */
  externalId: string;
  gnisId?: string;
  name: string;
  /** Our class, from 3DHP's `featuretype`; absent when the catalog calls it a river or a canal. */
  cls?: WaterBodyClass;
  featureType: number;
  polygon: Polygon | MultiPolygon;
  bbox: BBox;
  centroid: LatLng;
  surfaceAreaSqM: number;
  serviceUrl: string;
  fetchedAt: number;
}

export type CatalogResolution =
  | { kind: 'found'; candidate: CatalogCandidate }
  | { kind: 'none' }
  | { kind: 'error'; message: string };

/**
 * Turn the service's answer into a candidate — or say plainly why not.
 *
 * Several features can intersect one point (a lake and the bay polygon inside it; a river reach
 * over a pond). The **smallest** containing polygon is the one somebody tapped: a tap on a cove is a
 * request for the cove's lake, but a tap on a pond drawn inside a wetland is a request for the pond.
 * A feature whose class we refuse (a river, a canal, an ocean) is still returned as a candidate with
 * no `cls`, so the moderator sees *why* there is nothing to admit rather than an empty queue row.
 */
export function parseCatalogResponse(json: unknown, coord: LatLng, now: number): CatalogResolution {
  const body = json as {
    error?: { message?: string };
    features?: {
      geometry?: { type?: string } | null;
      properties?: Record<string, unknown> | null;
    }[];
  };
  if (body?.error) return { kind: 'error', message: body.error.message ?? 'service error' };
  if (!Array.isArray(body?.features)) return { kind: 'error', message: 'no features array' };

  const containing = body.features
    .map((f) => {
      const raw = f.geometry;
      if (!raw || (raw.type !== 'Polygon' && raw.type !== 'MultiPolygon')) return null;
      const geometry = raw as Polygon | MultiPolygon;
      if (!pointInPolygon(coord, geometry)) return null;
      return { geometry, properties: f.properties ?? {} };
    })
    .filter((f): f is NonNullable<typeof f> => f !== null)
    .map((f) => ({ ...f, area: surfaceAreaSqM(f.geometry) }))
    .sort((a, b) => a.area - b.area);

  const pick = containing[0];
  if (!pick) return { kind: 'none' };

  const p = pick.properties;
  const id = p.id3dhp;
  if (typeof id !== 'string' && typeof id !== 'number') {
    return { kind: 'error', message: 'feature carries no id3dhp' };
  }
  const featureType = Number(p.featuretype);
  const claim = Number.isFinite(featureType) ? classifyThreeDhp(featureType) : null;
  const name = typeof p.gnisidlabel === 'string' ? p.gnisidlabel.trim() : '';
  const gnisId = p.gnisid;
  return {
    kind: 'found',
    candidate: {
      source: '3dhp',
      externalId: String(id),
      ...(gnisId !== undefined && gnisId !== null && gnisId !== ''
        ? { gnisId: String(gnisId) }
        : {}),
      name,
      ...(claim?.outcome === 'class' ? { cls: claim.cls } : {}),
      featureType: Number.isFinite(featureType) ? featureType : -1,
      polygon: pick.geometry,
      bbox: polygonBBox(pick.geometry),
      centroid: representativePoint(pick.geometry),
      surfaceAreaSqM: pick.area,
      serviceUrl: catalogQueryUrl(coord),
      fetchedAt: now,
    },
  };
}
