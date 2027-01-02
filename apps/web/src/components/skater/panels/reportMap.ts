import {
  hazardPlace,
  type LatLng,
  type NamedPlace,
  readingMark,
  readingSpot,
  type ThicknessReading,
  type Units,
  type Where,
} from '@skating/core';
import type { MapOverlay } from '../map/mapSpec';
import type { ReadingModel } from '../map/readingSpots';

/**
 * What an open report draws on the region map (board 2.4): its own path over the lake, when it has
 * one, its placed photos as numbered pins, which open them and are numbered the same in the card, and its thickness
 * readings that have a spot, lettered the same.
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

/**
 * Where a photo was taken, in words: the place a hazard on that spot would be "by" (D680), so the two never
 * disagree. Past that it says nothing.
 */
export function photoPlace(
  coord: LatLng | undefined,
  landmarks: readonly NamedPlace[] | undefined,
): string | undefined {
  // "near", since the viewer's line has already said who it's by.
  return coord && hazardPlace({ coord }, landmarks ?? []).placeLine?.replace(/^By /, 'near ');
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

/** A, B … Z, then AA: what ties a reading's mark to its line in the report. */
function letterOf(i: number): string {
  const own = String.fromCharCode(65 + (i % 26));
  return i < 26 ? own : `${letterOf(Math.floor(i / 26) - 1)}${own}`;
}

/** Each of the report's readings as its map has it, in the report's order; `null` for one with no spot marked. */
export function placedReadings(
  readings: readonly (ThicknessReading & { where?: Where; coord?: LatLng })[] | undefined,
  units: Units,
  /** The filter's figure its lines are said beside (`ReportPanelHost`). */
  askedCm?: number,
): (ReadingModel | null)[] {
  let n = 0;
  return (readings ?? []).map((reading) => {
    const spot = readingSpot(reading);
    const mark = readingMark(reading, units, askedCm);
    return spot && mark && { letter: letterOf(n++), ...mark, lng: spot.lng, lat: spot.lat };
  });
}

export function readingsOverlay(
  reportId: string,
  readings: readonly (ReadingModel | null)[],
): MapOverlay | null {
  const placed = readings.filter((reading) => reading !== null);
  if (placed.length === 0) return null;
  return {
    key: `readings:${reportId}:${placed.map((r) => [r.text, r.lng, r.lat].join()).join(';')}`,
    data: {
      type: 'FeatureCollection',
      features: placed.map(({ lng, lat, ...properties }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties,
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

/** With the launch kept back the line stops short at both ends (D58), and would pass for the whole skate. */
export const trackTitle = (title: string, clipped: boolean): string =>
  clipped ? `${title} · ends hidden` : title;
