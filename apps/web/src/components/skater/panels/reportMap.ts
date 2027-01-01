import type { LatLng } from '@skating/core';
import type { MapOverlay } from '../map/mapSpec';

/**
 * What an open report draws on the region map (board 2.4): its own path over the lake, when it has
 * one, and its placed photos as numbered pins, which open them and are numbered the same in the card.
 * Keyed by what they draw, so the map re-sources only when the drawing changes.
 */

/** A recorded path, as `gpsActivities.getForReport` sends it (already clipped at the put-in, D58). */
export interface ReportTrack {
  path: GeoJSON.LineString;
}

export interface PlacedPhoto {
  photoId: string;
  coord?: { lat: number; lng: number };
  /** `null` when its file is gone: there's nothing to open, so it has no pin. */
  thumbUrl?: string | null;
}

export function trackOverlay(
  reportId: string,
  track: ReportTrack | null | undefined,
): MapOverlay | null {
  if (!track) return null;
  return {
    key: `track:${reportId}:${track.path.coordinates.length}`,
    data: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: track.path, properties: {} }],
    },
  };
}

/** The number each photo has on the map, by its id: those with a place to draw them at, from 1. */
export function photoNumbers(photos: readonly PlacedPhoto[] | undefined): Map<string, number> {
  const placed = (photos ?? []).filter((p) => p.coord !== undefined && p.thumbUrl !== null);
  return new Map(placed.map(({ photoId }, i) => [photoId, i + 1]));
}

export function photosOverlay(
  reportId: string,
  photos: readonly PlacedPhoto[] | undefined,
): MapOverlay | null {
  const numbers = photoNumbers(photos);
  const placed = (photos ?? []).flatMap(({ photoId, coord }) => {
    const n = numbers.get(photoId);
    return n === undefined || coord === undefined ? [] : [{ photoId, n, coord }];
  });
  if (placed.length === 0) return null;
  return {
    key: `photos:${reportId}:${placed.map((p) => p.photoId).join(',')}`,
    data: {
      type: 'FeatureCollection',
      features: placed.map(({ photoId, n, coord }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [coord.lng, coord.lat] },
        properties: { photoId, n },
      })),
    },
  };
}

/** Where someone went through, as something to frame with the track and the photos. Its mark is the hazard's own. */
export function spotOverlay(reportId: string, coord: LatLng | undefined): MapOverlay | null {
  if (coord === undefined) return null;
  return {
    key: `spot:${reportId}`,
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [coord.lng, coord.lat] },
          properties: {},
        },
      ],
    },
  };
}

/** Who the track is named for: the viewer's own, the author by first name, or neither. */
export interface TrackKeyAuthor {
  own: boolean;
  /** The author's display name; `null` when there is none to give. */
  displayName: string | null;
  /** An erased account is never named. */
  deleted?: boolean;
}

/** The map key's title: *Your track*, *Kate's track*, or *The skater's track* with no name to give. */
export function trackKeyTitle({ own, displayName, deleted }: TrackKeyAuthor): string {
  if (own) return 'Your track';
  const first = deleted ? '' : (displayName?.trim().split(/\s+/)[0] ?? '');
  return first === '' ? 'The skater’s track' : `${first}’s track`;
}
