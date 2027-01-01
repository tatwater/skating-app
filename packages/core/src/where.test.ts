import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_WHERE_WORDS_CHARS } from './textCaps';
import {
  BAY_SECTORS,
  COMPASS_SECTORS,
  SECTORS,
  type Sector,
  SIGHTINGS,
  WHERE_EXTENTS,
} from './types';
import {
  describeLocatedChip,
  describeSighting,
  describeWhere,
  isCompassSector,
  saysExtent,
  sectorLabel,
  validateWhere,
  WHERE_KINDS,
  WHERE_POINT_RADIUS_MAX_M,
  WHERE_POINT_RADIUS_MIN_M,
  type Where,
  type WhereValidationError,
  whereCoversBody,
  whereKind,
  whereOverlaps,
} from './where';

function validate(where: Where): { normalized: Where | null; fields: string[] } {
  const errors: WhereValidationError[] = [];
  const normalized = validateWhere(where, 'w', errors);
  return { normalized, fields: errors.map((e) => e.field) };
}

describe('validateWhere', () => {
  it('keeps a landmark point’s id and name, and refuses an id with no name or an overlong name', () => {
    const errors: WhereValidationError[] = [];
    expect(
      validateWhere(
        {
          point: {
            coord: { lat: 44.5, lng: -73.3 },
            radiusMeters: 75,
            name: '  Apple   Island ',
            landmarkId: ' lm1 ',
          },
        },
        'w',
        errors,
      ),
    ).toEqual({
      point: {
        coord: { lat: 44.5, lng: -73.3 },
        radiusMeters: 75,
        name: 'Apple Island',
        landmarkId: 'lm1',
      },
    });
    expect(
      validateWhere(
        { point: { coord: { lat: 44.5, lng: -73.3 }, radiusMeters: 75, landmarkId: 'lm1' } },
        'w',
        errors,
      ),
    ).toBeNull();
    expect(
      validateWhere(
        { point: { coord: { lat: 44.5, lng: -73.3 }, radiusMeters: 75, name: 'x'.repeat(81) } },
        'w',
        errors,
      ),
    ).toBeNull();
    expect(errors.map((e) => e.field)).toEqual(['w.point.name', 'w.point.name']);
  });

  it('keeps a chosen-by-name flag only beside a landmark id (D202)', () => {
    const coord = { lat: 44.5, lng: -73.3 };
    const chosen = {
      coord,
      radiusMeters: 75,
      name: 'Apple Island',
      landmarkId: 'lm1',
      byName: true,
    };
    expect(validate({ point: chosen }).normalized).toEqual({ point: chosen });
    // A flag with no landmark is a plain spot: it pins its circle.
    expect(
      validate({ point: { coord, radiusMeters: 75, name: 'Long Point', byName: true } }).normalized,
    ).toEqual({ point: { coord, radiusMeters: 75, name: 'Long Point' } });
    expect(
      validate({ point: { ...chosen, byName: false } }).normalized?.point?.byName,
    ).toBeUndefined();
  });

  it('accepts each part alone and any composition of them', () => {
    expect(validate({ extent: 'patches' }).normalized).toEqual({ extent: 'patches' });
    expect(validate({ subAreaId: ' sa1 ' }).normalized).toEqual({ subAreaId: 'sa1' });
    expect(validate({ sector: 'NW' }).normalized).toEqual({ sector: 'NW' });
    const point = { coord: { lat: 44.5, lng: -73.2 }, radiusMeters: 150, name: ' the point ' };
    expect(validate({ point }).normalized).toEqual({
      point: { coord: { lat: 44.5, lng: -73.2 }, radiusMeters: 150, name: 'the point' },
    });
    // "Patches, north end of Malletts Bay" — the composition D193 exists for.
    expect(validate({ extent: 'patches', subAreaId: 'sa1', sector: 'N' }).normalized).toEqual({
      extent: 'patches',
      subAreaId: 'sa1',
      sector: 'N',
    });
  });

  it('rejects an empty where — the whole body is spelled by absence', () => {
    const { normalized, fields } = validate({});
    expect(normalized).toBeNull();
    expect(fields).toEqual(['w']);
  });

  it('rejects unknown extents and sectors', () => {
    expect(validate({ extent: 'some' as never }).fields).toEqual(['w.extent']);
    expect(validate({ sector: 'up' as never }).fields).toEqual(['w.sector']);
  });

  it('head and mouth need a bay', () => {
    for (const sector of BAY_SECTORS) {
      expect(validate({ sector }).fields).toEqual(['w.sector']);
      expect(validate({ sector, subAreaId: 'sa1' }).normalized).toEqual({
        sector,
        subAreaId: 'sa1',
      });
      // A whitespace id is no id.
      expect(validate({ sector, subAreaId: '  ' }).fields).toEqual(['w.subAreaId', 'w.sector']);
    }
  });

  it('bounds the point radius and validates the coordinate', () => {
    const coord = { lat: 44, lng: -73 };
    expect(
      validate({ point: { coord, radiusMeters: WHERE_POINT_RADIUS_MIN_M } }).normalized,
    ).not.toBeNull();
    expect(
      validate({ point: { coord, radiusMeters: WHERE_POINT_RADIUS_MAX_M } }).normalized,
    ).not.toBeNull();
    expect(validate({ point: { coord, radiusMeters: 0 } }).fields).toEqual([
      'w.point.radiusMeters',
    ]);
    expect(
      validate({ point: { coord, radiusMeters: WHERE_POINT_RADIUS_MAX_M + 1 } }).fields,
    ).toEqual(['w.point.radiusMeters']);
    expect(validate({ point: { coord, radiusMeters: Number.NaN } }).fields).toEqual([
      'w.point.radiusMeters',
    ]);
    expect(validate({ point: { coord: { lat: 91, lng: 0 }, radiusMeters: 10 } }).fields).toEqual([
      'w.point.coord',
    ]);
    expect(validate({ point: { coord: undefined as never, radiusMeters: 10 } }).fields).toEqual([
      'w.point.coord',
    ]);
  });

  it('drops an empty point name', () => {
    expect(
      validate({ point: { coord: { lat: 44, lng: -73 }, radiusMeters: 10, name: '  ' } })
        .normalized,
    ).toEqual({ point: { coord: { lat: 44, lng: -73 }, radiusMeters: 10 } });
  });

  it('every legal composition of extent × sector round-trips (property)', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(...WHERE_EXTENTS), { nil: undefined }),
        fc.option(fc.constantFrom(...SECTORS), { nil: undefined }),
        fc.boolean(),
        (extent, sector, withBay) => {
          const where: Where = {};
          if (extent !== undefined) where.extent = extent;
          if (sector !== undefined) where.sector = sector;
          if (withBay) where.subAreaId = 'sa1';
          const { normalized, fields } = validate(where);
          const empty = extent === undefined && sector === undefined && !withBay;
          const bayNeeded =
            sector !== undefined && (BAY_SECTORS as readonly string[]).includes(sector) && !withBay;
          if (empty || bayNeeded) {
            expect(normalized).toBeNull();
            expect(fields.length).toBeGreaterThan(0);
          } else {
            expect(normalized).toEqual(where);
            expect(fields).toEqual([]);
          }
        },
      ),
    );
  });
});

describe('whereKind', () => {
  it('finest grain wins', () => {
    expect(whereKind({ extent: 'whole' })).toBe('whole');
    expect(whereKind({ subAreaId: 'sa1' })).toBe('subArea');
    expect(whereKind({ subAreaId: 'sa1', sector: 'N' })).toBe('sector');
    expect(
      whereKind({ sector: 'N', point: { coord: { lat: 44, lng: -73 }, radiusMeters: 10 } }),
    ).toBe('point');
    expect(WHERE_KINDS).toEqual(['whole', 'subArea', 'sector', 'point', 'words']);
  });
});

describe('isCompassSector', () => {
  it('is true for exactly the eight wedges', () => {
    for (const s of SECTORS) {
      expect(isCompassSector(s)).toBe((COMPASS_SECTORS as readonly string[]).includes(s));
    }
  });
});

describe('describeWhere / describeLocatedChip (A10 / D193, §12.1)', () => {
  const bays = { bay1: 'Malletts Bay' };
  it('composes extent, sector and bay the way a skater says it', () => {
    expect(describeWhere({ sector: 'N' })).toBe('north end');
    expect(describeWhere({ sector: 'W' })).toBe('west side');
    expect(describeWhere({ extent: 'patches', sector: 'N', subAreaId: 'bay1' }, bays)).toBe(
      'in patches, north end of Malletts Bay',
    );
    expect(describeWhere({ sector: 'head', subAreaId: 'bay1' }, bays)).toBe(
      'the head of Malletts Bay',
    );
    expect(describeWhere({ sector: 'near_shore' })).toBe('near shore');
    expect(describeWhere({ extent: 'large_areas', sector: 'NE' })).toBe(
      'in large areas, northeast part',
    );
    expect(describeWhere({ subAreaId: 'bay1' }, bays)).toBe('Malletts Bay');
    expect(
      describeWhere({
        point: { coord: { lat: 44, lng: -73 }, radiusMeters: 50, name: 'Shelburne Point' },
      }),
    ).toBe('near Shelburne Point');
  });
  it('calls a part what it is on the lake, once it knows how the lake lies', () => {
    const said = (sector: Sector, axisDeg?: number | null) =>
      describeWhere({ sector }, undefined, axisDeg);
    expect(said('NW')).toBe('northwest part');
    expect(said('NW', 0)).toBe('northwest corner');
    expect(said('NW', 45)).toBe('northwest side');
    expect(said('NW', 135)).toBe('northwest end');
    expect(said('N', 90)).toBe('north side');
    // A bay's north is the bay's own.
    expect(describeWhere({ sector: 'NW', subAreaId: 'bay1' }, bays, 45)).toBe(
      'northwest part of Malletts Bay',
    );
    expect(describeLocatedChip({ type: 'black', where: { sector: 'NW' } }, undefined, 45)).toBe(
      'Black, northwest side',
    );
    expect(describeSighting({ type: 'open', where: { sector: 'SE' } }, undefined, 0)).toBe(
      'Open water, southeast corner',
    );
  });
  it('a part’s chip says what its line will', () => {
    for (const axisDeg of [undefined, null, 0, 45, 90, 135])
      for (const sector of [...COMPASS_SECTORS, 'middle', 'near_shore'] as const)
        expect(sectorLabel(sector, axisDeg).toLowerCase()).toBe(
          describeWhere({ sector }, undefined, axisDeg),
        );
    expect(sectorLabel('NW', 45)).toBe('Northwest side');
    expect(sectorLabel('near_shore')).toBe('Near shore');
    expect(sectorLabel('head')).toBe('Back of the bay');
    expect(sectorLabel('mouth')).toBe('Mouth of the bay');
  });
  it('leaves a bay unsaid rather than showing an id, and says nothing for `whole`', () => {
    expect(describeWhere({ subAreaId: 'bay1' })).toBe('');
    expect(describeWhere({ sector: 'N', subAreaId: 'gone' }, bays)).toBe('north end');
    expect(describeWhere({ extent: 'whole' })).toBe('');
  });
  it('a sighting reads as its state, then where — never as the whole lake when it named a part (D210)', () => {
    expect(describeSighting({ type: 'open', where: { sector: 'S' } })).toBe(
      'Open water, south end',
    );
    expect(describeSighting({ type: 'frozen', where: { subAreaId: 'bay1' } }, bays)).toBe(
      'Frozen over, Malletts Bay',
    );
    // The feed card has no bay names; an unnamed map tap has no words either.
    expect(describeSighting({ type: 'frozen', where: { subAreaId: 'bay1' } })).toBe(
      'Frozen over, part of the lake',
    );
    expect(
      describeSighting({
        type: 'skim',
        where: { point: { coord: { lat: 44, lng: -73 }, radiusMeters: 50 } },
      }),
    ).toBe('Skim ice, at one spot');
    expect(describeSighting({ type: 'open' })).toBe('Open water');
  });
  it('says a spot was marked wherever nothing else does, so a mark in a bay isn’t the bay', () => {
    const point = { coord: { lat: 44, lng: -73 }, radiusMeters: 75 };
    const inBay: Where = { subAreaId: 'bay1', point };
    expect(describeWhere(inBay, bays)).toBe('Malletts Bay, at one spot');
    expect(describeWhere({ extent: 'patches', ...inBay }, bays)).toBe(
      'in patches, Malletts Bay, at one spot',
    );
    expect(describeWhere({ ...inBay, words: 'by the barn' }, bays)).toBe(
      'Malletts Bay, at one spot: “by the barn”',
    );
    expect(describeWhere({ point, words: 'by the barn' })).toBe('at one spot: “by the barn”');
    // Its name is what it's called by.
    expect(describeWhere({ ...inBay, point: { ...point, name: 'Coates Island' } }, bays)).toBe(
      'Malletts Bay near Coates Island',
    );
    // By itself each place that says it has words of its own for it.
    expect(describeWhere({ point })).toBe('');
    expect(describeWhere(inBay)).toBe('');
    expect(describeLocatedChip({ type: 'black_ice', where: { point } })).toBe(
      'Black ice, at one spot',
    );
    expect(describeLocatedChip({ type: 'black_ice', where: inBay })).toBe('Black ice, at one spot');
  });
  it('doesn’t call it a spot once its author has made it bigger than one', () => {
    const point = { coord: { lat: 44, lng: -73 }, radiusMeters: 400 };
    expect(describeSighting({ type: 'open', where: { point } })).toBe('Open water, in one area');
    expect(describeSighting({ type: 'open', where: { point } }, bays, null, 2)).toBe(
      'Open water, in 2 areas',
    );
    expect(describeWhere({ subAreaId: 'bay1', point }, bays)).toBe('Malletts Bay, in one area');
  });
  it('never leaves a marked spot reading as all of the lake', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            extent: fc.constantFrom(...WHERE_EXTENTS),
            subAreaId: fc.constantFrom('bay1', 'gone'),
            sector: fc.constantFrom(...SECTORS),
            words: fc.constantFrom('by the barn'),
          },
          { requiredKeys: [] },
        ),
        fc.integer({ min: WHERE_POINT_RADIUS_MIN_M, max: WHERE_POINT_RADIUS_MAX_M }),
        (rest, radiusMeters) => {
          const where = { ...rest, point: { coord: { lat: 44, lng: -73 }, radiusMeters } } as Where;
          expect(describeLocatedChip({ type: 'glass', where }, bays)).toMatch(
            /at one spot|in one area/,
          );
        },
      ),
    );
  });
  it('all of a bay, or of somewhere in words, isn’t all of the lake', () => {
    expect(saysExtent({ extent: 'whole' }, 'whole')).toBe(true);
    expect(saysExtent({ extent: 'whole', subAreaId: 'bay1' }, 'whole')).toBe(false);
    expect(saysExtent({ extent: 'whole', words: 'the cove' }, 'whole')).toBe(false);
    expect(saysExtent({ extent: 'mostly', subAreaId: 'bay1' }, 'mostly')).toBe(true);
    expect(saysExtent(undefined, 'whole')).toBe(false);
  });
  it('says the whole lake is open only where the author said the whole lake (D695)', () => {
    expect(describeSighting({ type: 'open', where: { extent: 'whole' } })).toBe(
      'Open water, the whole lake',
    );
    // Beside a place, or words of theirs, it's all of that.
    const inBay: Where = { extent: 'whole', subAreaId: 'bay1' };
    expect(describeSighting({ type: 'open', where: inBay }, bays)).toBe('Open water, Malletts Bay');
    expect(describeSighting({ type: 'open', where: inBay })).toBe('Open water, part of the lake');
    expect(describeSighting({ type: 'open', where: { extent: 'whole', words: 'the cove' } })).toBe(
      'Open water, part of the lake: “the cove”',
    );
    expect(describeSighting({ type: 'open', where: { extent: 'mostly' } })).toBe(
      'Open water, mostly',
    );
    // No other state says it: nobody is asked, and “Frozen over, the whole lake” would be a claim of ice.
    for (const type of SIGHTINGS.filter((s) => s !== 'open'))
      expect(describeSighting({ type, where: { extent: 'whole' } })).toBe(
        describeSighting({ type }),
      );
  });
  it('a chip reads as its type, then where — the type alone when the where says nothing', () => {
    expect(describeLocatedChip({ type: 'black_ice', where: { sector: 'N' } })).toBe(
      'Black ice, north end',
    );
    expect(describeLocatedChip({ type: 'black_ice', where: { extent: 'whole' } })).toBe(
      'Black ice',
    );
    expect(describeLocatedChip({ type: 'black_ice' })).toBe('Black ice');
  });
});

describe('whereOverlaps / whereCoversBody (A10 §12.2)', () => {
  it('absent overlaps everything; a bay overlaps itself and a bay-less claim; wedges only themselves', () => {
    expect(whereOverlaps(undefined, { sector: 'N' })).toBe(true);
    expect(whereOverlaps({ subAreaId: 'a' }, { subAreaId: 'b' })).toBe(false);
    expect(whereOverlaps({ subAreaId: 'a' }, { sector: 'N' })).toBe(true);
    // A wedge in a bay and a wedge on the body are two frames: the bay's north can be the lake's
    // south, so they are "cannot tell", not "no".
    expect(whereOverlaps({ subAreaId: 'a', sector: 'N' }, { sector: 'S' })).toBe(true);
    expect(whereOverlaps({ subAreaId: 'a', sector: 'N' }, { subAreaId: 'a', sector: 'S' })).toBe(
      false,
    );
    expect(whereOverlaps({ sector: 'N' }, { sector: 'N' })).toBe(true);
    expect(whereOverlaps({ sector: 'N' }, { sector: 'S' })).toBe(false);
    expect(whereOverlaps({ sector: 'middle' }, { sector: 'N' })).toBe(false);
    expect(whereOverlaps({ sector: 'near_shore' }, { sector: 'N' })).toBe(true);
    expect(whereOverlaps({ sector: 'head', subAreaId: 'a' }, { sector: 'N', subAreaId: 'a' })).toBe(
      true,
    );
    expect(
      whereOverlaps({ extent: 'patches', sector: 'N' }, { extent: 'whole', sector: 'N' }),
    ).toBe(true);
  });
  it('a claim covers the body unless it names a place or says large areas or patches', () => {
    expect(whereCoversBody(undefined)).toBe(true);
    expect(whereCoversBody({ extent: 'mostly' })).toBe(true);
    expect(whereCoversBody({ extent: 'large_areas' })).toBe(false);
    expect(whereCoversBody({ extent: 'patches' })).toBe(false);
    expect(whereCoversBody({ sector: 'N' })).toBe(false);
    expect(whereCoversBody({ subAreaId: 'a' })).toBe(false);
  });
});

describe('a place in the author’s own words', () => {
  const check = (where: Where) => {
    const errors: { field: string; message: string }[] = [];
    return { got: validateWhere(where, 'where', errors), errors };
  };

  it('is a place by itself, tidied, and never an empty one', () => {
    expect(check({ words: '  off the   red barn ' }).got).toEqual({ words: 'off the red barn' });
    expect(check({ words: '   ' }).got).toBeNull();
    expect(check({ words: '   ', sector: 'N' }).got).toEqual({ sector: 'N' });
  });

  it('is a phrase, not a page', () => {
    expect(check({ words: 'x'.repeat(MAX_WHERE_WORDS_CHARS) }).errors).toEqual([]);
    expect(check({ words: 'x'.repeat(MAX_WHERE_WORDS_CHARS + 1) }).errors).toEqual([
      { field: 'where.words', message: 'must be 120 characters or fewer' },
    ]);
  });

  it('reads in quotes, after any place picked beside it', () => {
    const words = 'off the red barn';
    expect(describeWhere({ words })).toBe('“off the red barn”');
    expect(describeWhere({ words, subAreaId: 'b', sector: 'N' }, { b: 'Malletts Bay' })).toBe(
      'north end of Malletts Bay: “off the red barn”',
    );
    expect(describeLocatedChip({ type: 'black_ice', where: { words } })).toBe(
      'Black ice, part of the lake: “off the red barn”',
    );
  });

  it('is part of the lake, and says so of what was seen: never the whole of it (D210)', () => {
    const words = 'off the red barn';
    expect(describeSighting({ type: 'frozen', where: { words } })).toBe(
      'Frozen over, part of the lake: “off the red barn”',
    );
    expect(describeSighting({ type: 'open', where: { words, extent: 'patches' } })).toBe(
      'Open water, in patches: “off the red barn”',
    );
    expect(whereCoversBody({ words })).toBe(false);
    expect(whereCoversBody({ words, extent: 'mostly' })).toBe(false);
    expect(whereKind({ words, extent: 'mostly' })).toBe('words');
  });

  it('once its words are erased, still says it was only part', () => {
    const mostly = { type: 'frozen' as const, where: { extent: 'mostly' as const, words: '' } };
    expect(describeSighting(mostly)).toBe('Frozen over, mostly, part of the lake');
    expect(describeSighting({ ...mostly, where: { extent: 'mostly', words: 'in the cove' } })).toBe(
      'Frozen over, mostly, part of the lake: “in the cove”',
    );
    expect(describeSighting({ ...mostly, where: { extent: 'patches', words: '' } })).toBe(
      'Frozen over, in patches',
    );
    expect(describeSighting({ type: 'frozen', where: { words: '' } })).toBe(
      'Frozen over, part of the lake',
    );
    expect(describeLocatedChip({ type: 'black_ice', where: { words: '' } })).toBe(
      'Black ice, part of the lake',
    );
  });

  it('two said differently are two places; beside one that was picked, words have no say', () => {
    expect(whereOverlaps({ words: 'The red barn' }, { words: 'the red barn' })).toBe(true);
    expect(whereOverlaps({ words: 'the red barn' }, { words: 'past the culvert' })).toBe(false);
    expect(whereOverlaps({ words: 'the red barn' }, { sector: 'N' })).toBe(true);
    expect(whereOverlaps({ words: 'a', sector: 'N' }, { words: 'b', sector: 'N' })).toBe(true);
    expect(whereOverlaps({ words: 'a', sector: 'N' }, { words: 'a', sector: 'S' })).toBe(false);
  });
});
