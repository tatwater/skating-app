/**
 * A camera of `cameras.json` as `lakeCamsLoad.addMissing` takes it
 * (`plans/phases/B10-lake-cams.md` §1.4, *The launch data*). A guess stays a guess: nothing here can
 * say a person placed a camera.
 */

import type { CameraPermission, CameraSource as StoredSource } from '@skating/core';
import type { Camera, CameraSource, PermissionBasis, Provenance, StaffOnlyCamera } from './types';

export const MINUTE_MS = 60_000;

/** Noon of a day in UTC, which is the same date across the Americas. */
const noonOf = (day: string) => Date.parse(`${day}T12:00:00Z`);

const BASIS: Record<Exclude<PermissionBasis, 'ownerForbids'>, CameraPermission> = {
  writtenTerms: 'written_terms',
  nothingForbids: 'none_found_against',
  linkOnly: 'link_only',
};

/** The source as a row stores it, which is also what core tells two cameras apart by. */
export function sourceOf(source: CameraSource): StoredSource {
  switch (source.type) {
    case 'youtube':
      return {
        kind: 'youtube',
        channelId: source.channelId,
        matchWords: source.matchWords,
        ...(source.onlyStreamOnChannel ? { onlyStream: true } : {}),
      };
    case 'vermontRoads':
      return {
        kind: 'still',
        from: 'vermont_roads',
        netId: source.network,
        id: source.cameraId,
      };
    case 'usgs':
      return { kind: 'still', from: 'usgs', cameraId: source.camId };
    case 'picture':
      return {
        kind: 'still',
        from: 'address',
        url: source.url,
        ...(source.robotsDisallowed === true ? { robotsDisallowed: true } : {}),
      };
    case 'page':
      // The page itself is the row's `pageUrl`.
      return { kind: 'link' };
  }
}

/** A staff-only row's source: its stream where the list knows it, else the page alone. */
export function staffSourceOf({ channelId, matchWords = [] }: StaffOnlyCamera): StoredSource {
  return channelId === undefined ? { kind: 'link' } : { kind: 'youtube', channelId, matchWords };
}

function placedOf(value: Provenance) {
  return value.source === 'published'
    ? {
        from: 'published' as const,
        publisher: value.publisher,
        checkedAt: noonOf(value.checkedOn),
        note: value.check,
      }
    : { from: 'guess' as const, confidence: value.confidence, note: value.reason };
}

const rulesOut = (source: CameraSource) =>
  source.type === 'picture' && source.robotsDisallowed === true;

/** One camera as the loader sends it. An absent field is left out, never sent as `undefined`. */
export function rowOf(camera: Camera, waterBodyId: string) {
  const { source, permission, position, direction, width, lastSeen } = camera;
  const expected = 'expectedMinutes' in source ? source.expectedMinutes : undefined;
  const every = 'checkEveryMinutes' in source ? source.checkEveryMinutes : undefined;
  const lookedAt = noonOf(permission.lookedOn);
  return {
    key: camera.key,
    waterBodyId,
    name: camera.name,
    place: camera.place,
    source: sourceOf(source),
    ...(source.type === 'page' && source.pictureWas !== undefined
      ? { pictureWas: source.pictureWas }
      : {}),
    pageUrl: camera.owner.page,
    ownerName: camera.owner.name,
    credit: camera.credit,
    ...(permission.basis === 'ownerForbids'
      ? { ownerNo: { how: 'terms' as const, at: lookedAt, note: permission.evidence } }
      : {
          permission: {
            basis: BASIS[permission.basis],
            evidence: permission.evidence,
            lookedAt,
          },
        }),
    ...(position !== null
      ? {
          pin: { point: { lat: position.lat, lng: position.lng }, placed: placedOf(position) },
        }
      : {}),
    ...(direction !== null
      ? { direction: { bearingDeg: direction.degrees, placed: placedOf(direction) } }
      : {}),
    ...(width !== null ? { width: { widthDeg: width.degrees, placed: placedOf(width) } } : {}),
    ...(camera.noLink !== undefined ? { noLink: camera.noLink } : {}),
    ...(camera.noPin !== undefined ? { noPin: camera.noPin } : {}),
    ...(camera.noDirection !== undefined ? { noDirection: camera.noDirection } : {}),
    ...(camera.privateHome === true ? { privateHome: true } : {}),
    ...(camera.weakView === true ? { weakView: true } : {}),
    ...(expected !== undefined ? { expectedEveryMs: expected * MINUTE_MS } : {}),
    ...(every !== undefined ? { checkEveryMs: every * MINUTE_MS } : {}),
    ...(camera.confirm !== undefined ? { toConfirm: camera.confirm } : {}),
    ...(camera.notes !== undefined ? { notes: camera.notes } : {}),
    // Nothing of ours looks at a link's camera, nor at a picture its site rules out, so the row has to
    // say it's dark. The checker finds the others for itself.
    ...(camera.standing === 'off' && (camera.kind === 'link' || rulesOut(source))
      ? { off: true }
      : {}),
    ...(typeof lastSeen === 'string' ? { lastSeenOn: lastSeen } : {}),
  };
}

/** A camera kept for staff: on no lake, and hidden with its reason. */
export function staffRowOf(row: StaffOnlyCamera) {
  return {
    key: row.key,
    name: row.name,
    place: row.place,
    source: staffSourceOf(row),
    pageUrl: row.address,
    hidden: { reason: row.hidden, at: noonOf(row.lookedOn), note: row.reason },
  };
}

export type CameraRow = ReturnType<typeof rowOf> | ReturnType<typeof staffRowOf>;
