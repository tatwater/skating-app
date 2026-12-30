import type { Polygon } from 'geojson';
import { expect, it, vi } from 'vitest';
import { distanceToPolygonMeters, type LatLng, pointInPolygon } from './geometry';
import { polygonShape } from './hazardGeometry';
import { deriveShoreBand } from './shoreBand';

vi.mock('@turf/intersect', () => ({
  default: () => {
    throw new Error('Unable to complete output ring');
  },
}));

const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-73.2, 44.4],
      [-73.1, 44.4],
      [-73.1, 44.5],
      [-73.2, 44.5],
      [-73.2, 44.4],
    ],
  ],
};

it('a band the clipper can’t cut keeps its round ends rather than being refused', () => {
  const [from, to]: [LatLng, LatLng] = [
    { lat: 44.4, lng: -73.16 },
    { lat: 44.4, lng: -73.15 },
  ];
  for (const end of [to, { ...from, lng: -73.1599 }]) {
    const result = deriveShoreBand(LAKE, from, end, { halfWidthMeters: 25 });
    if (!result.ok) throw new Error(result.reason);
    const drawn = polygonShape(result.band.vertices, 0).geometry as Polygon;
    for (const p of [from, end]) expect(distanceToPolygonMeters(p, drawn)).toBe(0);
    // Twenty meters past the end: marked, where a square end would have stopped.
    expect(pointInPolygon({ ...from, lng: from.lng - 20 / 79_600 }, drawn)).toBe(true);
  }
});
