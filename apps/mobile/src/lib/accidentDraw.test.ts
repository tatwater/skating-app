import { draftToShape, lineShape, pointRadiusShape, polygonShape } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { askForSpot, draftForAsk, takeAccidentAsk } from './accidentDraw';

const A = { lat: 44.1, lng: -72.4 };
const B = { lat: 44.101, lng: -72.4 };
const C = { lat: 44.101, lng: -72.401 };
const ask = { reportId: 'r1', type: 'thin_ice' } as const;

describe('the ask for a spot', () => {
  it('is taken once', () => {
    askForSpot({ ...ask, waterBodyId: 'pond' });
    expect(takeAccidentAsk()).toEqual({ ...ask, waterBodyId: 'pond' });
    expect(takeAccidentAsk()).toBeNull();
  });

  it('opens on an empty circle, waiting for a tap', () => {
    expect(draftForAsk(ask)).toMatchObject({ geometryKind: 'point_radius', coord: null });
  });

  it('opens on the spot as it was, whatever its shape', () => {
    for (const shape of [
      pointRadiusShape(A, 25),
      lineShape([A, B], 15),
      polygonShape([A, B, C], 25),
    ]) {
      expect(draftToShape(draftForAsk({ ...ask, shape }))).toEqual(shape);
    }
  });
});
