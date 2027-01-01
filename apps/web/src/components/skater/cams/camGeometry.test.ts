import { describe, expect, it } from 'vitest';
import { LIVE, OUTLINE } from './camFixtures';
import { camDrawing, DRAWING } from './camGeometry';

const lake = (size: number) => ({
  type: 'Polygon' as const,
  coordinates: [
    [
      [-73, 44],
      [-73 + size, 44],
      [-73 + size, 44 + size],
      [-73, 44 + size],
      [-73, 44],
    ],
  ],
});

const onIt = ([x, y]: readonly [number, number]) =>
  x >= 0 && x <= DRAWING.width && y >= 0 && y <= DRAWING.height;

describe('a camera’s drawing', () => {
  it('holds all of a small lake, with the camera on it', () => {
    const pin = { lat: 44.02, lng: -73.001 };
    const { rings, projection } = camDrawing(lake(0.02), pin);
    expect(rings.flat().every((p) => onIt(projection.toXY(p)))).toBe(true);
    expect(onIt(projection.toXY([pin.lng, pin.lat]))).toBe(true);
  });

  it('holds all of any lake where the camera has no place, however large', () => {
    const { rings, projection } = camDrawing(lake(1), null);
    expect(rings.flat().every((p) => onIt(projection.toXY(p)))).toBe(true);
  });

  it('is the shore around the camera on a big one, its own cut edges out of sight', () => {
    const pin = { lat: 44.5, lng: -73 };
    const { rings, projection } = camDrawing(lake(1), pin);
    const [x, y] = projection.toXY([pin.lng, pin.lat]);
    expect(x).toBeCloseTo(DRAWING.width / 2, 0);
    expect(y).toBeCloseTo(DRAWING.height / 2, 0);
    // The one edge drawn is the shore the camera's on.
    const inside = rings.flat().filter((p) => onIt(projection.toXY(p)));
    expect(inside.every(([lng]) => Math.abs(lng + 73) < 1e-6)).toBe(true);
  });

  it('draws nothing where none of the lake is near, and still has a place for the camera', () => {
    const { rings, projection } = camDrawing(lake(1), { lat: 46, lng: -70 });
    expect(rings).toEqual([]);
    expect(onIt(projection.toXY([-70, 46]))).toBe(true);
  });

  it('draws a real lake with its islands', () => {
    expect(camDrawing(OUTLINE, LIVE.pin).rings.length).toBe(OUTLINE.coordinates.length);
  });
});
