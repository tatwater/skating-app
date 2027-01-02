import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { POST_MAX_PHOTOS, postPhotosRefusal } from './post';
import {
  capsHeldBy,
  isValidThicknessReading,
  locatedNamedSpots,
  locatedSubAreaIds,
  minimumSetGaps,
  minimumSetMessage,
  REPORT_CHIP_NOTE_MAX_CHARS,
  REPORT_MAX_CHIPS_PER_FIELD,
  REPORT_MAX_PHOTOS,
  REPORT_MAX_READINGS,
  REPORT_NOTES_MAX_CHARS,
  REPORT_WIND_DIR_MAX_CHARS,
  type ReportInput,
  reportErrorWords,
  reportPhotosRefusal,
  SIGHTING_FROM_ICE_MESSAGE,
  SKATE_TIME_FUTURE_TOLERANCE_MS,
  sheetTermGaps,
  sightingAllowedFrom,
  type ThicknessReadingInput,
  topQuestionGaps,
  validateReportInput,
  WHOLE_LAKE_ALONE_MESSAGE,
} from './report';

const NOW = 1_700_000_000_000;
const CTX = { now: NOW };

/** A minimal valid report; override fields per test. */
function base(overrides: Partial<ReportInput> = {}): ReportInput {
  return { waterBodyId: 'wb1', skateEndTime: NOW - 1000, ...overrides };
}

/** Assert failure and return the set of error fields. */
function fieldsOf(input: ReportInput, ctx = CTX): string[] {
  const result = validateReportInput(input, ctx);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected failure');
  return result.errors.map((e) => e.field);
}

describe('validateReportInput — valid reports', () => {
  it('accepts a minimal notes-only observation (D3) and defaults the arrays', () => {
    const result = validateReportInput(base({ notes: '  do not skate — open leads  ' }), CTX);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.iceTypes).toEqual([]);
    expect(result.normalized.surfaceTags).toEqual([]);
    expect(result.normalized.iceThickness).toBeUndefined();
    expect(result.normalized.notes).toBe('do not skate — open leads');
    expect(result.normalized.skateQuality).toBeUndefined();
    expect(result.normalized.conditions).toBeUndefined();
    expect(result.normalized.point).toBeUndefined();
    expect(result.normalized.snow).toBeUndefined();
    expect(result.normalized.skateStartTime).toBeUndefined();
    expect(result.normalized.observedFrom).toBeUndefined();
    expect(result.normalized.suitability).toBeUndefined();
  });

  it('accepts and preserves an optional start time before the end (Phase 05)', () => {
    const result = validateReportInput(base({ skateStartTime: NOW - 60 * 60 * 1000 }), CTX);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.skateStartTime).toBe(NOW - 60 * 60 * 1000);
    expect(result.normalized.skateEndTime).toBe(NOW - 1000);
  });

  it('accepts a start equal to the end (zero-length window)', () => {
    const end = NOW - 1000;
    const result = validateReportInput(base({ skateEndTime: end, skateStartTime: end }), CTX);
    expect(result.ok).toBe(true);
  });

  it('normalizes a full report (readings, conditions, point, trimming)', () => {
    const result = validateReportInput(
      base({
        iceTypes: ['black_ice'],
        surfaceTags: ['glass', 'orange_peel'],
        skateQuality: 'good',
        iceThickness: {
          readings: [
            { valueCm: 10, method: 'measured' },
            {
              minCm: 5,
              maxCm: 8,
              method: 'estimated',
              coord: { lat: 44, lng: -73 },
              note: ' NE bay ',
            },
          ],
        },
        snowCoverCm: 0,
        conditions: {
          airTempC: -5,
          windSpeedKph: 12,
          windDir: '  NW  ',
          sky: 'clear',
          precip: 'none',
          source: 'user',
        },
        point: { lat: 44.2, lng: -72.5 },
      }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const n = result.normalized;
    expect(n.iceThickness?.readings).toEqual([
      { method: 'measured', valueCm: 10 },
      { method: 'estimated', minCm: 5, maxCm: 8, coord: { lat: 44, lng: -73 }, note: 'NE bay' },
    ]);
    expect(n.conditions).toEqual({
      source: 'user',
      airTempC: -5,
      windSpeedKph: 12,
      windDir: 'NW',
      sky: 'clear',
      precip: 'none',
    });
    expect(n.point).toEqual({ lat: 44.2, lng: -72.5 });
    // The pre-A10 number lands as the D194 depth, and the bare chips are lifted to located objects.
    expect(n.snow).toEqual({ depthCm: 0 });
    expect(n.iceTypes).toEqual([{ type: 'black_ice' }]);
    expect(n.surfaceTags).toEqual([{ type: 'glass' }, { type: 'orange_peel' }]);
  });

  it('defaults conditions.source to user (manual entry, D19) and drops absent fields', () => {
    const result = validateReportInput(base({ conditions: { airTempC: -2 } }), CTX);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.conditions).toEqual({ source: 'user', airTempC: -2 });
  });

  it('allows a skate time within the clock-skew tolerance', () => {
    const soon = base({ skateEndTime: NOW + SKATE_TIME_FUTURE_TOLERANCE_MS - 1 });
    expect(validateReportInput(soon, CTX).ok).toBe(true);
  });

  it('drops an empty thickness section', () => {
    const result = validateReportInput(base({ iceThickness: { readings: [] } }), CTX);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.iceThickness).toBeUndefined();
  });

  it('drops whitespace-only notes', () => {
    const result = validateReportInput(base({ notes: '   ' }), CTX);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.notes).toBeUndefined();
  });
});

describe('validateReportInput — notes are capped at the write', () => {
  it('takes notes up to the cap, counted after trimming', () => {
    const atCap = validateReportInput(
      base({ notes: `  ${'x'.repeat(REPORT_NOTES_MAX_CHARS)}  ` }),
      CTX,
    );
    expect(atCap.ok).toBe(true);
  });

  it('refuses one character past, saying how long and what to cut it to', () => {
    const result = validateReportInput(
      base({ notes: 'x'.repeat(REPORT_NOTES_MAX_CHARS + 1) }),
      CTX,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContainEqual({
      field: 'notes',
      message: 'are 5,001 characters; shorten them to 5,000 or fewer',
    });
  });
});

describe('validateReportInput — required fields', () => {
  it('rejects a missing or whitespace water body', () => {
    expect(fieldsOf(base({ waterBodyId: '' }))).toContain('waterBodyId');
    expect(fieldsOf(base({ waterBodyId: '   ' }))).toContain('waterBodyId');
  });

  it('rejects a missing / non-positive skate-end time', () => {
    expect(fieldsOf(base({ skateEndTime: Number.NaN }))).toContain('skateEndTime');
    expect(fieldsOf(base({ skateEndTime: 0 }))).toContain('skateEndTime');
    expect(fieldsOf(base({ skateEndTime: -5 }))).toContain('skateEndTime');
  });

  it('rejects an implausibly-future skate-end time', () => {
    const future = base({ skateEndTime: NOW + SKATE_TIME_FUTURE_TOLERANCE_MS + 60_000 });
    const result = validateReportInput(future, CTX);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContainEqual({
      field: 'skateEndTime',
      message: 'cannot be in the future',
    });
  });

  it('rejects a start after the end, and a non-positive start (Phase 05)', () => {
    const end = NOW - 1000;
    expect(fieldsOf(base({ skateEndTime: end, skateStartTime: end + 1000 }))).toContain(
      'skateStartTime',
    );
    expect(fieldsOf(base({ skateStartTime: 0 }))).toContain('skateStartTime');
    expect(fieldsOf(base({ skateStartTime: Number.NaN }))).toContain('skateStartTime');
  });
});

describe('validateReportInput — enum membership', () => {
  it('rejects unknown ice types / surface tags / quality', () => {
    expect(fieldsOf(base({ iceTypes: ['lava' as never] }))).toContain('iceTypes[0]');
    expect(fieldsOf(base({ surfaceTags: ['sticky' as never] }))).toContain('surfaceTags[0]');
    expect(fieldsOf(base({ skateQuality: 'amazing' as never }))).toContain('skateQuality');
  });
});

describe('validateReportInput — thickness readings (D22)', () => {
  it('rejects a non-array readings list', () => {
    const bad = base({ iceThickness: { readings: 'nope' as unknown as ThicknessReadingInput[] } });
    expect(fieldsOf(bad)).toContain('iceThickness.readings');
  });

  it('rejects an unknown method', () => {
    const bad = base({ iceThickness: { readings: [{ valueCm: 5, method: 'guessed' as never }] } });
    expect(fieldsOf(bad)).toContain('iceThickness.readings[0].method');
  });

  it('rejects both a value and a range', () => {
    const bad = base({
      iceThickness: { readings: [{ valueCm: 5, minCm: 1, maxCm: 9, method: 'measured' }] },
    });
    expect(fieldsOf(bad)).toContain('iceThickness.readings[0]');
  });

  it('rejects a negative / non-finite single value', () => {
    expect(
      fieldsOf(base({ iceThickness: { readings: [{ valueCm: -1, method: 'measured' }] } })),
    ).toContain('iceThickness.readings[0].valueCm');
    expect(
      fieldsOf(
        base({
          iceThickness: { readings: [{ valueCm: Number.POSITIVE_INFINITY, method: 'measured' }] },
        }),
      ),
    ).toContain('iceThickness.readings[0].valueCm');
  });

  it('rejects a max-only range, a negative range, and an inverted range', () => {
    expect(
      fieldsOf(base({ iceThickness: { readings: [{ maxCm: 3, method: 'measured' }] } })),
    ).toContain('iceThickness.readings[0]');
    expect(
      fieldsOf(base({ iceThickness: { readings: [{ minCm: -1, maxCm: 5, method: 'measured' }] } })),
    ).toContain('iceThickness.readings[0]');
    expect(
      fieldsOf(base({ iceThickness: { readings: [{ minCm: 9, maxCm: 4, method: 'measured' }] } })),
    ).toContain('iceThickness.readings[0]');
  });

  it('rejects a reading with neither a value nor a range', () => {
    expect(fieldsOf(base({ iceThickness: { readings: [{ method: 'measured' }] } }))).toContain(
      'iceThickness.readings[0]',
    );
    // *No number* with nothing said of it either: the way out is in the words, not only the fault.
    const blank = validateReportInput(
      base({ iceThickness: { readings: [{ method: 'estimated' }] } }),
      { now: NOW },
    );
    expect(blank.ok ? [] : blank.errors.map((e) => e.message)).toEqual([
      'add a number, a range or whether it held you, or remove the reading',
    ]);
  });

  it('rejects an invalid reading coord', () => {
    const bad = base({
      iceThickness: { readings: [{ valueCm: 5, method: 'measured', coord: { lat: 200, lng: 0 } }] },
    });
    expect(fieldsOf(bad)).toContain('iceThickness.readings[0].coord');
  });

  it('value XOR range determines validity (property)', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        (hasValue, hasRange, a, b) => {
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          const reading: ThicknessReadingInput = { method: 'measured' };
          if (hasValue) reading.valueCm = a;
          if (hasRange) {
            reading.minCm = lo;
            reading.maxCm = hi;
          }
          const result = validateReportInput(base({ iceThickness: { readings: [reading] } }), CTX);
          // Valid iff exactly one of {single value, min/max range} is present (a non-poke method).
          expect(result.ok).toBe(hasValue !== hasRange);
        },
      ),
    );
  });
});

describe('validateReportInput — A10 thickness (D195)', () => {
  it('accepts a lower bound: minCm without maxCm', () => {
    const result = validateReportInput(
      base({ iceThickness: { readings: [{ minCm: 10, method: 'estimated' }] } }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.iceThickness?.readings).toEqual([{ method: 'estimated', minCm: 10 }]);
  });

  it('a poke reading needs a whole-number count and may carry no cm at all', () => {
    const ok = validateReportInput(
      base({ iceThickness: { readings: [{ method: 'poke', pokeCount: 5 }] } }),
      CTX,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok)
      expect(ok.normalized.iceThickness?.readings).toEqual([{ method: 'poke', pokeCount: 5 }]);

    const withEstimate = validateReportInput(
      base({ iceThickness: { readings: [{ method: 'poke', pokeCount: 3, minCm: 7, maxCm: 10 }] } }),
      CTX,
    );
    expect(withEstimate.ok).toBe(true);

    expect(fieldsOf(base({ iceThickness: { readings: [{ method: 'poke' }] } }))).toContain(
      'iceThickness.readings[0].pokeCount',
    );
    expect(
      fieldsOf(base({ iceThickness: { readings: [{ method: 'poke', pokeCount: 2.5 }] } })),
    ).toContain('iceThickness.readings[0].pokeCount');
    expect(
      fieldsOf(base({ iceThickness: { readings: [{ method: 'poke', pokeCount: -1 }] } })),
    ).toContain('iceThickness.readings[0].pokeCount');
  });

  it('only a poke reading carries a count', () => {
    expect(
      fieldsOf(
        base({ iceThickness: { readings: [{ method: 'measured', valueCm: 5, pokeCount: 3 }] } }),
      ),
    ).toContain('iceThickness.readings[0].pokeCount');
  });

  it('takes a figure somebody told them, or only whether it held, and refuses neither or a count', () => {
    const told = (more: object) =>
      validateReportInput(
        base({ iceThickness: { readings: [{ method: 'told', ...more } as never] } }),
        CTX,
      ).ok;
    expect(told({ valueCm: 10 })).toBe(true);
    expect(told({ minCm: 7 })).toBe(true);
    expect(told({ supportable: false })).toBe(true);
    expect(told({})).toBe(false);
    expect(told({ valueCm: 10, pokeCount: 2 })).toBe(false);
  });

  it('keeps supportable as the skater said it and rejects a non-boolean', () => {
    const result = validateReportInput(
      base({
        iceThickness: { readings: [{ method: 'measured', valueCm: 5, supportable: false }] },
      }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.normalized.iceThickness?.readings[0]?.supportable).toBe(false);
    expect(
      fieldsOf(
        base({
          iceThickness: {
            readings: [{ method: 'measured', valueCm: 5, supportable: 'yes' as never }],
          },
        }),
      ),
    ).toContain('iceThickness.readings[0].supportable');
  });

  it('validates a where on a reading, and the thickness scope', () => {
    const result = validateReportInput(
      base({
        iceThickness: {
          scope: 'at_spot',
          readings: [{ method: 'measured', valueCm: 5, where: { sector: 'N' } }],
        },
      }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.normalized.iceThickness?.scope).toBe('at_spot');
      expect(result.normalized.iceThickness?.readings[0]?.where).toEqual({ sector: 'N' });
    }
    expect(
      fieldsOf(
        base({
          iceThickness: {
            readings: [{ method: 'measured', valueCm: 5, where: { sector: 'up' as never } }],
          },
        }),
      ),
    ).toContain('iceThickness.readings[0].where.sector');
    expect(
      fieldsOf(
        base({
          iceThickness: {
            scope: 'somewhere' as never,
            readings: [{ method: 'measured', valueCm: 5 }],
          },
        }),
      ),
    ).toContain('iceThickness.scope');
  });
});

describe('validateReportInput — located chips (D193)', () => {
  it('accepts both shapes and normalizes to located objects, trimming the note', () => {
    const result = validateReportInput(
      base({
        iceTypes: [
          'black_ice',
          { type: 'shell_ice', where: { sector: 'NE' }, note: ' near the inlet ' },
        ],
        surfaceTags: [{ type: 'glass', where: { extent: 'mostly' } }],
      }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.normalized.iceTypes).toEqual([
      { type: 'black_ice' },
      { type: 'shell_ice', where: { sector: 'NE' }, note: 'near the inlet' },
    ]);
    expect(result.normalized.surfaceTags).toEqual([{ type: 'glass', where: { extent: 'mostly' } }]);
  });

  it('rejects an unknown type inside a located chip, and a bad where', () => {
    expect(fieldsOf(base({ iceTypes: [{ type: 'lava' as never }] }))).toContain('iceTypes[0]');
    expect(fieldsOf(base({ surfaceTags: [{ type: 'glass', where: {} }] }))).toContain(
      'surfaceTags[0].where',
    );
    expect(
      fieldsOf(base({ iceTypes: [{ type: 'black_ice', where: { sector: 'head' } }] })),
    ).toContain('iceTypes[0].where.sector');
  });
});

describe('validateReportInput — How was it? and provenance (D190, D191)', () => {
  it('accepts suitability and observedFrom, rejects unknown values', () => {
    const result = validateReportInput(
      base({ suitability: 'dont_go', observedFrom: 'shore', skateEndPrecision: 'half_hour' }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.normalized.suitability).toBe('dont_go');
      expect(result.normalized.observedFrom).toBe('shore');
      expect(result.normalized.skateEndPrecision).toBe('half_hour');
    }
    expect(fieldsOf(base({ suitability: 'safe' as never }))).toContain('suitability');
    expect(fieldsOf(base({ observedFrom: 'drone' as never }))).toContain('observedFrom');
    expect(fieldsOf(base({ skateEndPrecision: 'afternoon' as never }))).toContain(
      'skateEndPrecision',
    );
  });

  it('lifts the pre-D210 single sighting into the list, for a report from shore or secondhand', () => {
    const shore = validateReportInput(base({ observedFrom: 'shore', sighting: 'open' }), CTX);
    expect(shore.ok).toBe(true);
    if (shore.ok) expect(shore.normalized.sightings).toEqual([{ type: 'open' }]);
    const relayed = validateReportInput(
      base({ observedFrom: 'secondhand', sighting: 'skim' }),
      CTX,
    );
    expect(relayed.ok).toBe(true);
    expect(fieldsOf(base({ sighting: 'frozen' }))).toContain('sightings');
    expect(fieldsOf(base({ observedFrom: 'on_ice', sighting: 'frozen' }))).toContain('sightings');
    expect(fieldsOf(base({ observedFrom: 'shore', sighting: 'melted' as never }))).toContain(
      'sighting[0]',
    );
    expect(
      fieldsOf(base({ observedFrom: 'shore', sighting: 'open', sightings: [{ type: 'open' }] })),
    ).toContain('sighting');
  });

  it('takes located sightings from any vantage, but from the ice only for a part of the body (D210)', () => {
    const shore = validateReportInput(
      base({
        observedFrom: 'shore',
        sightings: [{ type: 'open', where: { sector: 'S' } }, 'frozen'],
      }),
      CTX,
    );
    expect(shore.ok).toBe(true);
    if (shore.ok)
      expect(shore.normalized.sightings).toEqual([
        { type: 'open', where: { sector: 'S' } },
        { type: 'frozen' },
      ]);
    // Willoughby: on the ice at the north launch, the south end open as seen from the road.
    const onIce = validateReportInput(
      base({ observedFrom: 'on_ice', sightings: [{ type: 'open', where: { sector: 'S' } }] }),
      CTX,
    );
    expect(onIce.ok).toBe(true);
    // The whole body, or a qualifier that still covers it, is a surface chip from the ice.
    const errs = (sightings: ReportInput['sightings']) =>
      validateReportInput(base({ observedFrom: 'on_ice', sightings }), CTX);
    for (const whole of [
      [{ type: 'frozen' as const }],
      [{ type: 'frozen' as const, where: { extent: 'mostly' as const } }],
    ]) {
      const r = errs(whole);
      expect(r.ok).toBe(false);
      if (!r.ok)
        expect(r.errors).toContainEqual({ field: 'sightings', message: SIGHTING_FROM_ICE_MESSAGE });
    }
    expect(errs([{ type: 'frozen', where: { extent: 'large_areas' } }]).ok).toBe(true);
    expect(fieldsOf(base({ sightings: [{ type: 'open', where: { sector: 'N' } }] }))).toContain(
      'sightings',
    );
  });
});

describe('validateReportInput — snow (D194)', () => {
  it('rejects negative snow cover', () => {
    expect(fieldsOf(base({ snowCoverCm: -1 }))).toContain('snowCoverCm');
  });

  it('accepts the facets and drops an empty object', () => {
    const result = validateReportInput(
      base({
        snow: {
          coverage: 'lanes',
          impediment: 'didnt_matter',
          drifts: 'avoidable',
          plowedPath: true,
        },
      }),
      CTX,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.normalized.snow).toEqual({
        coverage: 'lanes',
        impediment: 'didnt_matter',
        drifts: 'avoidable',
        plowedPath: true,
      });
    }
    const empty = validateReportInput(base({ snow: {} }), CTX);
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.normalized.snow).toBeUndefined();
  });

  it('rejects unknown facet values, a bad depth, and a non-boolean plowedPath', () => {
    expect(fieldsOf(base({ snow: { coverage: 'some' as never } }))).toContain('snow.coverage');
    expect(fieldsOf(base({ snow: { impediment: 'ruined' as never } }))).toContain(
      'snow.impediment',
    );
    expect(fieldsOf(base({ snow: { drifts: 'huge' as never } }))).toContain('snow.drifts');
    expect(fieldsOf(base({ snow: { depthCm: -2 } }))).toContain('snow.depthCm');
    expect(fieldsOf(base({ snow: { plowedPath: 'yes' as never } }))).toContain('snow.plowedPath');
  });

  it('the old number and the new depth must agree when both arrive; the object wins otherwise', () => {
    const agree = validateReportInput(base({ snow: { depthCm: 4 }, snowCoverCm: 4 }), CTX);
    expect(agree.ok).toBe(true);
    if (agree.ok) expect(agree.normalized.snow).toEqual({ depthCm: 4 });
    expect(fieldsOf(base({ snow: { depthCm: 4 }, snowCoverCm: 5 }))).toContain('snowCoverCm');
    const facetsPlusNumber = validateReportInput(
      base({ snow: { coverage: 'patches' }, snowCoverCm: 2 }),
      CTX,
    );
    expect(facetsPlusNumber.ok).toBe(true);
    if (facetsPlusNumber.ok) {
      expect(facetsPlusNumber.normalized.snow).toEqual({ coverage: 'patches', depthCm: 2 });
    }
  });
});

describe('validateReportInput — snow + conditions', () => {
  it('rejects bad condition fields', () => {
    expect(fieldsOf(base({ conditions: { airTempC: Number.NaN } }))).toContain(
      'conditions.airTempC',
    );
    expect(fieldsOf(base({ conditions: { windSpeedKph: -3 } }))).toContain(
      'conditions.windSpeedKph',
    );
    expect(fieldsOf(base({ conditions: { sky: 'foggy' as never } }))).toContain('conditions.sky');
    expect(fieldsOf(base({ conditions: { precip: 'hail' as never } }))).toContain(
      'conditions.precip',
    );
    expect(fieldsOf(base({ conditions: { source: 'noaa' as never } }))).toContain(
      'conditions.source',
    );
  });
});

describe('validateReportInput — put-in pin coordinate bounds', () => {
  const invalid = [
    { lat: Number.NaN, lng: 0 },
    { lat: 0, lng: Number.NaN },
    { lat: -91, lng: 0 },
    { lat: 91, lng: 0 },
    { lat: 0, lng: -181 },
    { lat: 0, lng: 181 },
  ];
  it.each(invalid)('rejects out-of-range coord %o', (point) => {
    expect(fieldsOf(base({ point }))).toContain('point');
  });
});

describe('validateReportInput — the line about a spot placed by hand (D742)', () => {
  const noteOf = (gettingOnNote: string | null | undefined) => {
    const result = validateReportInput(base({ gettingOnNote } as Partial<ReportInput>), CTX);
    return result.ok ? result.normalized.gettingOnNote : result.errors;
  };

  it('is kept trimmed, and blank or taken off is nothing', () => {
    expect(noteOf(' Park at the bend. ')).toBe('Park at the bend.');
    for (const blank of ['  ', '', null, undefined]) expect(noteOf(blank)).toBeUndefined();
  });

  it('is refused past its limit, never cut', () => {
    expect(noteOf('x'.repeat(280))).toHaveLength(280);
    expect(noteOf('x'.repeat(281))).toEqual([
      { field: 'gettingOnNote', message: 'is 281 characters; shorten it to 280 or fewer' },
    ]);
  });
});

describe('validateReportInput — error collection', () => {
  it('reports every problem at once, not just the first', () => {
    const result = validateReportInput(
      base({ waterBodyId: '', skateQuality: 'amazing' as never, snowCoverCm: -1 }),
      CTX,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe('minimumSetGaps (D189)', () => {
  const full = {
    waterBodyId: 'wb1',
    skateEndTime: NOW,
    skateQuality: 'good' as const,
    iceTypes: [{ type: 'black_ice' as const }],
    surfaceTags: [],
  };

  it('is empty for a complete report, whichever term satisfies each slot', () => {
    expect(minimumSetGaps(full, 0)).toEqual([]);
    expect(
      minimumSetGaps({ ...full, skateQuality: undefined, suitability: 'dont_go', iceTypes: [] }, 1),
    ).toEqual([]);
    expect(
      minimumSetGaps(
        { ...full, iceTypes: [], iceThickness: { readings: [{ method: 'poke', pokeCount: 4 }] } },
        0,
      ),
    ).toEqual([]);
    expect(minimumSetGaps({ ...full, iceTypes: [], surfaceTags: [{ type: 'glass' }] }, 0)).toEqual(
      [],
    );
    expect(minimumSetGaps({ ...full, iceTypes: [], sighting: 'open' }, 0)).toEqual([]);
    expect(minimumSetGaps({ ...full, iceTypes: [], sightings: [{ type: 'open' }] }, 0)).toEqual([]);
    expect(minimumSetGaps({ ...full, iceTypes: [], sightings: [] }, 0)).toEqual(['observation']);
  });

  it('names every missing term, in sheet order', () => {
    expect(
      minimumSetGaps({ waterBodyId: '', skateEndTime: 0, iceTypes: [], surfaceTags: [] }, 0),
    ).toEqual(['body', 'endTime', 'howWasIt', 'observation']);
    expect(minimumSetGaps({ ...full, iceTypes: [] }, 0)).toEqual(['observation']);
    expect(minimumSetGaps({ ...full, skateQuality: undefined }, 0)).toEqual(['howWasIt']);
  });

  it('doesn’t ask for what the website’s sheet does: a phone, or a Post on its way, still goes (D783)', () => {
    expect(topQuestionGaps(full)).toEqual(['howSeen', 'audience']);
    expect(minimumSetGaps(full, 0)).toEqual([]);
  });

  it('prose alone never posts', () => {
    expect(minimumSetGaps({ ...full, skateQuality: undefined, iceTypes: [] }, 0)).toEqual([
      'howWasIt',
      'observation',
    ]);
  });
});

describe('the three at the top of the sheet (D783)', () => {
  const skated = {
    waterBodyId: 'wb1',
    skateEndTime: NOW,
    observedFrom: 'on_ice' as const,
    skateQuality: 'good' as const,
    suitability: 'experienced_only' as const,
    iceTypes: [{ type: 'black_ice' as const }],
  };
  it('asks somebody who was on the ice, or hasn’t said, for all three', () => {
    expect(topQuestionGaps(skated)).toEqual([]);
    expect(topQuestionGaps({})).toEqual(['howSeen', 'quality', 'audience']);
    expect(topQuestionGaps({ observedFrom: 'on_ice' })).toEqual(['quality', 'audience']);
    expect(topQuestionGaps({ ...skated, skateQuality: undefined })).toEqual(['quality']);
    expect(topQuestionGaps({ ...skated, suitability: undefined })).toEqual(['audience']);
    expect(topQuestionGaps({ ...skated, observedFrom: undefined })).toEqual(['howSeen']);
  });

  it('leaves the other two to them from shore, or told of it', () => {
    for (const observedFrom of ['shore', 'secondhand'] as const)
      expect(topQuestionGaps({ observedFrom })).toEqual([]);
  });

  it('holds back no warning: ice thin all over, or somebody through it', () => {
    const thin = { readings: [{ method: 'measured' as const, valueCm: 2 }] };
    expect(topQuestionGaps({ iceThickness: thin })).toEqual([]);
    expect(topQuestionGaps({ accident: { who: ['me'] } })).toEqual([]);
    const thick = { readings: [...thin.readings, { method: 'measured' as const, valueCm: 12 }] };
    expect(topQuestionGaps({ iceThickness: thick })).toHaveLength(3);
  });

  it('comes after the lake and before the rest, as they’re asked, in words', () => {
    const gaps = sheetTermGaps({ waterBodyId: '', skateEndTime: Number.NaN }, 0);
    expect(gaps).toEqual(['body', 'howSeen', 'quality', 'audience', 'endTime', 'observation']);
    expect(minimumSetMessage(gaps)).toMatch(
      /^Before this can post, add a water body, how you saw it, how it was, who it’s for, when you got off the ice and one thing you saw/,
    );
    expect(minimumSetMessage(['audience'])).toBe('Before this can post, add who it’s for.');
  });
});

describe('isValidThicknessReading — the one rule, for a caller that builds readings', () => {
  it('agrees with validateReportInput on every shape the mappers can produce', () => {
    const cases: [ThicknessReadingInput, boolean][] = [
      [{ method: 'measured', valueCm: 10 }, true],
      [{ method: 'estimated', minCm: 5 }, true],
      [{ method: 'estimated', minCm: 0, maxCm: 5 }, true],
      [{ method: 'poke', pokeCount: 5 }, true],
      [{ method: 'poke', pokeCount: 5, minCm: 7, supportable: true }, true],
      [{ method: 'poke', minCm: 7 }, false], // a poke with no count
      [{ method: 'estimated' }, false], // an estimate with no number
      [{ method: 'measured', maxCm: 5 }, false], // an upper bound alone hides the zero
      [{ method: 'measured', valueCm: 10, minCm: 5 }, false],
      [{ method: 'measured', valueCm: 10, pokeCount: 2 }, false],
      [{ method: 'guessed' as 'measured', valueCm: 10 }, false],
    ];
    for (const [reading, valid] of cases) {
      expect(isValidThicknessReading(reading), JSON.stringify(reading)).toBe(valid);
      const whole = validateReportInput(base({ iceThickness: { readings: [reading] } }), CTX);
      expect(whole.ok, JSON.stringify(reading)).toBe(valid);
    }
  });
});

describe('sightingAllowedFrom (D189, D210)', () => {
  it('is the validator’s rule: any from shore or secondhand, a part of the body from the ice, never unstated', () => {
    expect(sightingAllowedFrom('shore')).toBe(true);
    expect(sightingAllowedFrom('secondhand')).toBe(true);
    expect(sightingAllowedFrom('on_ice')).toBe(false);
    expect(sightingAllowedFrom('on_ice', { extent: 'mostly' })).toBe(false);
    expect(sightingAllowedFrom('on_ice', { sector: 'S' })).toBe(true);
    expect(sightingAllowedFrom('on_ice', { extent: 'patches' })).toBe(true);
    expect(sightingAllowedFrom(undefined)).toBe(false);
    expect(sightingAllowedFrom(undefined, { sector: 'S' })).toBe(false);
  });
});

describe('locatedSubAreaIds', () => {
  it('collects every bay a chip or reading names, once each, in order of first mention', () => {
    expect(
      locatedSubAreaIds({
        iceTypes: [
          { type: 'black_ice', where: { subAreaId: 'bay1', sector: 'N' } },
          { type: 'shell_ice' },
        ],
        surfaceTags: [{ type: 'glass', where: { subAreaId: 'bay2' } }],
        iceThickness: {
          readings: [
            { method: 'measured', valueCm: 10, where: { subAreaId: 'bay1' } },
            { method: 'estimated', minCm: 5, where: { extent: 'patches' } },
          ],
        },
      }),
    ).toEqual(['bay1', 'bay2']);
    expect(locatedSubAreaIds({ iceTypes: [], surfaceTags: [] })).toEqual([]);
  });
});

describe('locatedNamedSpots (D202)', () => {
  const at = { lat: 44.5, lng: -73.3 };
  const report = {
    iceTypes: [
      {
        type: 'black_ice' as const,
        where: { point: { coord: at, radiusMeters: 75, name: 'Apple Island', landmarkId: 'lm1' } },
      },
      {
        type: 'shell_ice' as const,
        where: { point: { coord: at, radiusMeters: 75, name: 'Bird Poop Rock' } },
      },
    ],
    surfaceTags: [
      {
        type: 'glass' as const,
        where: { point: { coord: at, radiusMeters: 75, name: 'Apple Island', landmarkId: 'lm1' } },
      },
      {
        type: 'bumpy' as const,
        where: { point: { coord: at, radiusMeters: 75, name: 'bird poop rock' } },
      },
      { type: 'rough' as const, where: { point: { coord: at, radiusMeters: 75 } } },
    ],
    sightings: [
      {
        type: 'open' as const,
        where: { point: { coord: at, radiusMeters: 75, landmarkId: 'lm2', name: 'Gull Rock' } },
      },
    ],
  };

  it('collects each typed name no landmark answers to, once per spelling', () => {
    expect(locatedNamedSpots(report)).toEqual([{ name: 'Bird Poop Rock', coord: at }]);
  });

  it('collects one name at two places twice — two Long Points are two proposals (#84 review)', () => {
    const across = { lat: 44.6, lng: -73.3 }; // ~11 km on
    const near = { lat: 44.5005, lng: -73.3 }; // ~56 m on
    const longPoint = (coord: { lat: number; lng: number }, name = 'Long Point') => ({
      type: 'open' as const,
      where: { point: { coord, radiusMeters: 75, name } },
    });
    expect(
      locatedNamedSpots({
        iceTypes: [],
        surfaceTags: [],
        sightings: [longPoint(at), longPoint(near, 'long point'), longPoint(across)],
      }),
    ).toEqual([
      { name: 'Long Point', coord: at },
      { name: 'Long Point', coord: across },
    ]);
  });
});

describe('the caps on a Report’s lists (B07)', () => {
  const glass = (n: number, note?: string) =>
    Array.from({ length: n }, () => ({ type: 'glass' as const, ...(note ? { note } : {}) }));
  const readings = (n: number) =>
    Array.from({ length: n }, () => ({ method: 'measured' as const, valueCm: 10 }));

  it('takes every list at its cap', () => {
    const result = validateReportInput(
      base({
        surfaceTags: glass(REPORT_MAX_CHIPS_PER_FIELD, 'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS)),
        iceThickness: { readings: readings(REPORT_MAX_READINGS) },
      }),
      CTX,
    );
    expect(result.ok).toBe(true);
  });

  it('refuses one past, naming the field', () => {
    expect(fieldsOf(base({ surfaceTags: glass(REPORT_MAX_CHIPS_PER_FIELD + 1) }))).toEqual([
      'surfaceTags',
    ]);
    expect(
      fieldsOf(base({ surfaceTags: glass(1, 'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS + 1)) })),
    ).toEqual(['surfaceTags[0].note']);
    expect(
      fieldsOf(base({ iceThickness: { readings: readings(REPORT_MAX_READINGS + 1) } })),
    ).toEqual(['iceThickness.readings']);
  });

  it('a chip note is measured trimmed', () => {
    const padded = ` ${'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS)} `;
    expect(validateReportInput(base({ surfaceTags: glass(1, padded) }), CTX).ok).toBe(true);
  });

  it('a reading’s note is capped as a chip’s is, and an edit may keep a longer one it holds', () => {
    const noted = (...lengths: number[]) => ({
      readings: lengths.map((n) => ({
        method: 'measured' as const,
        valueCm: 10,
        note: ` ${'x'.repeat(n)} `,
      })),
    });
    const max = REPORT_CHIP_NOTE_MAX_CHARS;
    expect(validateReportInput(base({ iceThickness: noted(max, max) }), CTX).ok).toBe(true);
    expect(fieldsOf(base({ iceThickness: noted(max, max + 1) }))).toEqual([
      'iceThickness.readings[1].note',
    ]);
    const held = capsHeldBy({ iceThickness: noted(max + 9) });
    expect(held.chipNotes.readings).toEqual([max + 9]);
    const edit = (...lengths: number[]) =>
      validateReportInput(base({ iceThickness: noted(...lengths) }), { now: NOW, held }).ok;
    expect(edit(4, max + 9)).toBe(true);
    expect(edit(max + 10)).toBe(false);
    expect(edit(max + 9, max + 1)).toBe(false);
  });

  it('a wind direction is letters, not prose', () => {
    expect(validateReportInput(base({ conditions: { windDir: 'NNW' } }), CTX).ok).toBe(true);
    expect(
      fieldsOf(base({ conditions: { windDir: 'x'.repeat(REPORT_WIND_DIR_MAX_CHARS + 1) } })),
    ).toEqual(['conditions.windDir']);
  });

  it('photos: at the cap is fine, one past says how many to keep', () => {
    expect(reportPhotosRefusal(REPORT_MAX_PHOTOS)).toBeNull();
    expect(reportPhotosRefusal(REPORT_MAX_PHOTOS + 1)).toBe(
      '101 photos is more than one report can carry; keep it to 100 or fewer',
    );
    expect(postPhotosRefusal(POST_MAX_PHOTOS)).toBeNull();
    expect(postPhotosRefusal(POST_MAX_PHOTOS + 1)).toBe(
      '301 photos is more than one post can carry; keep it to 300 or fewer',
    );
  });

  describe('an edit to a Report already past a cap', () => {
    const long = (n: number) => 'x'.repeat(REPORT_CHIP_NOTE_MAX_CHARS + n);
    const stored = {
      surfaceTags: [
        ...glass(REPORT_MAX_CHIPS_PER_FIELD + 4),
        { type: 'glass' as const, note: long(50) },
      ],
      iceTypes: [
        { type: 'black_ice' as const, note: long(20) },
        { type: 'black_ice' as const, note: long(10) },
      ],
      iceThickness: { readings: readings(REPORT_MAX_READINGS + 3) },
      notes: 'y'.repeat(REPORT_NOTES_MAX_CHARS + 7),
    };
    const held = capsHeldBy(stored);
    const edit = (over: Partial<ReportInput>) =>
      validateReportInput(base({ ...stored, ...over }), { now: NOW, held });
    const fieldsOfEdit = (over: Partial<ReportInput>) => {
      const result = edit(over);
      return result.ok ? [] : result.errors.map((e) => e.field);
    };

    it('reads what the Report holds past each cap', () => {
      expect(held).toEqual({
        sightings: 0,
        iceTypes: 2,
        surfaceTags: REPORT_MAX_CHIPS_PER_FIELD + 5,
        readings: REPORT_MAX_READINGS + 3,
        chipNotes: {
          sightings: [],
          iceTypes: [long(20).length, long(10).length],
          surfaceTags: [long(50).length],
          readings: [],
        },
        notes: REPORT_NOTES_MAX_CHARS + 7,
      });
      expect(capsHeldBy({})).toMatchObject({ sightings: 0, readings: 0, notes: 0 });
    });

    it('goes through unchanged, cut down, or corrected at the same length', () => {
      expect(edit({}).ok).toBe(true);
      expect(
        edit({ surfaceTags: glass(2), iceThickness: { readings: readings(1) }, notes: 'ok' }).ok,
      ).toBe(true);
      // A note rewritten at the same length, and the two long notes swapped between chips.
      expect(
        edit({
          iceTypes: [
            { type: 'black_ice', note: 'z'.repeat(long(10).length) },
            { type: 'black_ice', note: long(20) },
          ],
        }).ok,
      ).toBe(true);
    });

    it('is refused for one more of anything, or a longer note', () => {
      expect(fieldsOfEdit({ surfaceTags: [...stored.surfaceTags, 'glass'] })).toEqual([
        'surfaceTags',
      ]);
      expect(
        fieldsOfEdit({ iceThickness: { readings: readings(REPORT_MAX_READINGS + 4) } }),
      ).toEqual(['iceThickness.readings']);
      expect(fieldsOfEdit({ notes: 'y'.repeat(REPORT_NOTES_MAX_CHARS + 8) })).toEqual(['notes']);
      expect(
        fieldsOfEdit({
          iceTypes: [
            { type: 'black_ice', note: long(21) },
            { type: 'black_ice', note: long(10) },
          ],
        }),
      ).toEqual(['iceTypes[0].note']);
      // A third long note where the Report had two.
      expect(
        fieldsOfEdit({
          iceTypes: [...stored.iceTypes, { type: 'black_ice', note: long(1) }],
        }),
      ).toEqual(['iceTypes[2].note']);
      // A long note moved to a field that had none.
      expect(
        fieldsOfEdit({ observedFrom: 'shore', sightings: [{ type: 'frozen', note: long(1) }] }),
      ).toEqual(['sightings[0].note']);
      const refused = edit({ surfaceTags: [...stored.surfaceTags, 'glass'] });
      expect(refused.ok ? '' : refused.errors[0]?.message).toContain(
        `keep it to ${REPORT_MAX_CHIPS_PER_FIELD + 5} or fewer`,
      );
    });

    it('photos: as many as it holds, never more', () => {
      expect(reportPhotosRefusal(REPORT_MAX_PHOTOS + 10, REPORT_MAX_PHOTOS + 10)).toBeNull();
      expect(reportPhotosRefusal(REPORT_MAX_PHOTOS + 11, REPORT_MAX_PHOTOS + 10)).toContain(
        'keep it to 110 or fewer',
      );
      expect(reportPhotosRefusal(REPORT_MAX_PHOTOS + 1, 3)).toContain('keep it to 100 or fewer');
    });
  });
});

describe('open water on the whole lake, and anything else seen there (D695)', () => {
  const WHOLE = { type: 'open' as const, where: { extent: 'whole' as const } };
  const words = (over: Partial<ReportInput>) => {
    const result = validateReportInput(base({ observedFrom: 'shore', ...over }), CTX);
    return result.ok ? null : reportErrorWords(result.errors, over.observedFrom ?? 'shore');
  };

  it('is refused, in words that say what to do, whoever it’s from', () => {
    for (const other of ['skim', 'frozen', 'snow_covered', 'open'] as const)
      for (const where of [undefined, { sector: 'N' as const }]) {
        // Another place of the same water that nobody gave says nothing beside it (D724).
        if (other === 'open' && where === undefined) continue;
        const beside = { type: other, ...(where ? { where } : {}) };
        expect(words({ sightings: [WHOLE, beside] })).toBe(WHOLE_LAKE_ALONE_MESSAGE);
        expect(words({ sightings: [beside, WHOLE], observedFrom: 'secondhand' })).toBe(
          WHOLE_LAKE_ALONE_MESSAGE,
        );
      }
  });

  it('is taken by itself, and so is open water somewhere beside ice somewhere else', () => {
    expect(words({ sightings: [WHOLE] })).toBeNull();
    expect(words({ sightings: [{ type: 'open' }, { type: 'frozen' }] })).toBeNull();
    // Mostly open leaves room for ice.
    expect(
      words({ sightings: [{ type: 'open', where: { extent: 'mostly' } }, { type: 'skim' }] }),
    ).toBeNull();
  });
});

describe('reportErrorWords', () => {
  const words = (over: Partial<ReportInput>) => {
    const result = validateReportInput(base(over), CTX);
    return result.ok ? null : reportErrorWords(result.errors);
  };
  const reading = (r: object) => ({
    iceThickness: { readings: [r as ThicknessReadingInput] },
  });

  it.each([
    [reading({ method: 'measured' }), /^One of your thickness readings has no number\./],
    [reading({ method: 'measured', minCm: 9, maxCm: 3 }), /upside down/],
    [reading({ method: 'poke' }), /number of pokes/],
    [reading({ method: 'measured', valueCm: -1 }), /^Something about the thickness didn’t/],
    [{ skateEndTime: NOW + 48 * 3600e3 }, /in the future/],
    [{ skateEndTime: 0 }, /^Say when you got off the ice\.$/],
    [{ skateStartTime: NOW + 24 * 3600e3 }, /has to be before/],
    [{ notes: 'x'.repeat(5_001) }, /^Your notes are 5,001 characters; shorten them to 5,000/],
    [
      { iceTypes: [{ type: 'black_ice', note: 'x'.repeat(281) }] },
      /^One of your notes is 281 characters; shorten it/,
    ],
    [
      { iceTypes: Array.from({ length: 31 }, () => 'black_ice' as const) },
      /^31 places is more than one report can carry; keep it to 30 or fewer\.$/,
    ],
    [{ observedFrom: 'on_ice', sightings: ['open'] }, /^From the ice, a sighting says/],
    [{ sightings: ['open'] }, /^Say how you saw it: on the ice, from shore, or secondhand\./],
    [{ accident: { who: [] } }, /^Say who went in\.$/],
    [{ accident: { who: ['me'], at: 1 } }, /within the day before you got off the ice/],
    [{ snow: { depthCm: -1 } }, /^Something about the snow didn’t come through right/],
  ] as [Partial<ReportInput>, RegExp][])('puts %j in a sentence', (over, expected) => {
    const said = words(over);
    expect(said).toMatch(expected);
    // The field's own name is ours and never a person's to read.
    expect(said).not.toMatch(/[a-z][A-Z]|\[\d+\]|\w+\.\w|Cm\b/);
  });

  it('says a thing once however many readings share it, and has a word for a field it does not know', () => {
    const blank = { method: 'measured' } as ThicknessReadingInput;
    expect(words({ iceThickness: { readings: [blank, blank] } })?.match(/no number/g)).toHaveLength(
      1,
    );
    expect(reportErrorWords([{ field: 'mystery.part', message: 'is odd' }])).toBe(
      'Something about this report didn’t come through right. Check it and try again.',
    );
  });
});

describe('a thickness as it was typed (D559)', () => {
  const kept = (reading: ThicknessReadingInput) => {
    const result = validateReportInput(base({ iceThickness: { readings: [reading] } }), CTX);
    if (!result.ok) throw new Error('refused');
    return result.normalized.iceThickness?.readings[0];
  };
  it('is kept beside the centimeters while it says the same', () => {
    const asTyped = { unit: 'in', low: '3 1/4' } as const;
    expect(kept({ method: 'measured', valueCm: 8.255, asTyped })).toEqual({
      method: 'measured',
      valueCm: 8.255,
      asTyped,
    });
    expect(
      kept({
        method: 'estimated',
        minCm: 8,
        maxCm: 10,
        asTyped: { unit: 'cm', low: '8', high: '10' },
      })?.asTyped,
    ).toEqual({ unit: 'cm', low: '8', high: '10' });
  });
  it('is dropped, and the report kept, where it says another number', () => {
    expect(kept({ method: 'measured', valueCm: 5, asTyped: { unit: 'in', low: '4' } })).toEqual({
      method: 'measured',
      valueCm: 5,
    });
  });
});
