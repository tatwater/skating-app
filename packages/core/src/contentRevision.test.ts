import { describe, expect, it } from 'vitest';
import {
  describeRevisionValue,
  diffContentBlocks,
  revisionHistory,
  touchedAClaim,
} from './contentRevision';

const TZ = 'America/New_York';
const NOW = Date.UTC(2026, 0, 10, 20);

describe('describeRevisionValue', () => {
  it('reads a thickness block the way the report page does — the reading, the method, the word', () => {
    expect(
      describeRevisionValue('iceThickness', {
        readings: [{ method: 'measured', valueCm: 10.16, supportable: true }],
        scope: 'at_spot',
      }),
    ).toBe('4″ (measured), held — at spot');
  });

  it('names a located chip with where it was', () => {
    expect(
      describeRevisionValue(
        'iceTypes',
        [{ type: 'black_ice', where: { sector: 'N' } }, { type: 'snow_ice' }],
        { bayNames: {} },
      ),
    ).toBe('black ice (north end), snow ice');
  });

  it('counts photos rather than listing ids — a moderator wants "three became one"', () => {
    expect(describeRevisionValue('photoIds', ['a', 'b', 'c'])).toBe('3 photos');
    expect(describeRevisionValue('photoIds', ['a'])).toBe('1 photo');
    expect(describeRevisionValue('photoIds', [])).toBeNull();
  });

  it('reads a moved put-in as a coordinate, and a dropped one as nothing', () => {
    expect(describeRevisionValue('point', { lat: 43.912345678, lng: -72.123456789 })).toBe(
      '43.91235, -72.12346',
    );
    expect(describeRevisionValue('point', { lat: 43.9 })).toBeNull();
  });

  it('reads the plain-shaped fields as themselves', () => {
    expect(describeRevisionValue('showPutIn', false)).toBe('no');
    expect(describeRevisionValue('showPutIn', true)).toBe('yes');
    expect(describeRevisionValue('suitability', 'dont_go')).toBe('dont go');
    expect(describeRevisionValue('skateStartTime', 'not a time')).toBeNull();
  });

  /** Snow and the weather block have no formatter of their own; their set fields are the reading. */
  it('reads an object block as its set fields, in a stable order', () => {
    expect(
      describeRevisionValue('snow', { coverage: 'patches', depthCm: 5, impediment: undefined }),
    ).toBe('coverage: patches, depth cm: 5');
    expect(describeRevisionValue('snow', {})).toBeNull();
  });

  it('reads the thin-ice answers as readers see them (D502)', () => {
    expect(
      describeRevisionValue('thinIceContext', {
        reach: 'near_shore',
        gear: ['ice_claws', 'throw_rope'],
        company: 'with_others',
      }),
    ).toBe('Stayed near shore · with others · had ice claws, throw rope');
    expect(describeRevisionValue('thinIceContext', { gear: [] })).toBeNull();
    // What they had with them says nothing about the ice, so changing it is not a changed claim.
    expect(
      diffContentBlocks({ thinIceContext: { reach: 'stepped_on' } }, { thinIceContext: undefined }),
    ).toEqual([
      expect.objectContaining({
        label: 'How they were out there',
        before: 'Stepped on it',
        claim: false,
      }),
    ]);
  });

  it('leaves the author’s own prose alone — the underscores are the enums’, not the writing’s', () => {
    expect(describeRevisionValue('notes', 'the plank_by the ramp')).toBe('the plank_by the ramp');
    expect(describeRevisionValue('title', 'Crystal_Lake 12/6')).toBe('Crystal_Lake 12/6');
    // …and an edit that only opened one out is still an edit, not a no-op.
    expect(diffContentBlocks({ title: 'Crystal_Lake' }, { title: 'Crystal Lake' })).toHaveLength(1);
  });

  it('is null for what was never said, and for an empty string', () => {
    expect(describeRevisionValue('notes', undefined)).toBeNull();
    expect(describeRevisionValue('notes', '   ')).toBeNull();
    expect(describeRevisionValue('iceTypes', [])).toBeNull();
  });

  it('reads a time in the body’s zone, not the reader’s', () => {
    const at = Date.UTC(2026, 0, 10, 1); // 8 pm the previous day in New York
    expect(describeRevisionValue('skateEndTime', at, { timeZone: TZ })).toContain('Jan 9');
    expect(describeRevisionValue('skateEndTime', at, { timeZone: 'UTC' })).toContain('Jan 10');
  });
});

describe('diffContentBlocks', () => {
  it('lists only what moved, in the sheet’s order, with claims marked', () => {
    const changes = diffContentBlocks(
      { notes: 'Glass.', skateQuality: 'fair', suitability: 'dont_go' },
      { notes: 'Glass all over.', skateQuality: 'good', suitability: 'dont_go' },
    );
    expect(changes.map((c) => c.field)).toEqual(['skateQuality', 'notes']);
    expect(changes[0]).toMatchObject({
      label: 'How was it?',
      before: 'fair',
      after: 'good',
      claim: true,
    });
    // A reworded note is a change, but not a claim — that is the whole point of the mark.
    expect(changes[1]?.claim).toBe(false);
  });

  it('shows a field that was added, and one that was cleared', () => {
    const changes = diffContentBlocks({ notes: 'Thin by the inlet.' }, { skateQuality: 'good' });
    expect(changes).toEqual([
      { field: 'skateQuality', label: 'How was it?', before: null, after: 'good', claim: true },
      {
        field: 'notes',
        label: 'The note about this lake',
        before: 'Thin by the inlet.',
        after: null,
        claim: false,
      },
    ]);
  });

  it('ignores a field neither block carries', () => {
    expect(diffContentBlocks({ notes: 'a' }, { notes: 'a' })).toEqual([]);
  });

  /** A rewrite that lands on the same words is not an edit worth a moderator's attention. */
  it('a value that reads the same is not a change, however it is stored', () => {
    expect(
      diffContentBlocks({ iceTypes: ['black_ice'] }, { iceTypes: [{ type: 'black_ice' }] }),
    ).toEqual([]);
  });

  /** A snapshot from before D210 against the backfilled row: the sighting was never edited. */
  it('reads a pre-D210 single sighting as the list it became, so an untouched one is no change', () => {
    const steps = revisionHistory(
      [{ replacedAt: NOW, snapshot: { sighting: 'open', notes: 'a' } }],
      { sightings: [{ type: 'open' }], notes: 'b' },
    );
    expect(steps[0]?.changes.map((c) => c.field)).toEqual(['notes']);
    expect(touchedAClaim(steps)).toBe(false);
    expect(diffContentBlocks({ sighting: 'open' }, { sightings: [{ type: 'frozen' }] })).toEqual([
      {
        field: 'sightings',
        label: 'What did you see?',
        before: 'open',
        after: 'frozen',
        claim: true,
      },
    ]);
    // A block holding both keeps its list.
    expect(
      diffContentBlocks(
        { sighting: 'open', sightings: [{ type: 'skim' }] },
        { sightings: [{ type: 'skim' }] },
      ),
    ).toEqual([]);
  });

  it('shows open water that became the whole lake, or stopped being it (D695)', () => {
    const before = { sightings: [{ type: 'open' }] };
    const after = { sightings: [{ type: 'open', where: { extent: 'whole' } }] };
    expect(diffContentBlocks(before, after)).toMatchObject([
      { before: 'open', after: 'open (the whole lake)' },
    ]);
    // Nothing else is seen over the whole of it, whatever the reading of somebody's words kept.
    const frozen = (where?: object) => ({
      sightings: [{ type: 'frozen', ...(where && { where }) }],
    });
    expect(diffContentBlocks(frozen(), frozen({ extent: 'whole' }))).toEqual([]);
  });
});

describe('a hazard that was moved or redrawn', () => {
  const spot = (lat: number, over = {}) => ({
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [-72.1, lat] },
    radiusMeters: 30.48,
    ...over,
  });
  const lines = (before: object, after: object) =>
    diffContentBlocks(before as never, after as never).map((c) => [c.label, c.before, c.after]);

  it('says how far, and where from and to', () => {
    expect(lines(spot(43.6), spot(43.601))).toEqual([
      ['Where it is', '43.60000, -72.10000', '43.60100, -72.10000 (moved about 365 ft)'],
    ]);
    expect(lines(spot(43.6), spot(43.6, { radiusMeters: 15.24 }))).toEqual([
      ['Out from its middle', 'about 100 ft', 'about 50 ft'],
    ]);
    expect(lines(spot(43.6), spot(43.6))).toEqual([]);
  });

  it('is read in the reader’s units, and a small change of size is never rounded away', () => {
    const read = (before: object, after: object) =>
      diffContentBlocks(before as never, after as never, { units: 'metric' }).map((c) => c.after);
    expect(read(spot(43.6), spot(43.601))).toEqual(['43.60100, -72.10000 (moved about 110 m)']);
    expect(read(spot(43.6), spot(43.63))).toEqual([
      '43.63000, -72.10000 (moved about 3.3 kilometers)',
    ]);
    expect(read(spot(43.6, { radiusMeters: 50 }), spot(43.6, { radiusMeters: 51 }))).toEqual([
      'about 51 m',
    ]);
  });

  it('counts a drawing’s points, and says one bent about its own middle was redrawn', () => {
    const area = (corners: number[][]) => ({
      geometryKind: 'polygon',
      geometry: { type: 'Polygon', coordinates: [[...corners, corners[0]]] },
    });
    const square = area([
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
    ]);
    const cut = area([
      [0, 0],
      [0, 1],
      [0.5, 0.5],
      [1, 1],
      [1, 0],
    ]);
    const [was] = lines(square, spot(43.6));
    expect(was?.[1]).toMatch(/, through 4 points$/);
    const diff = diffContentBlocks(square as never, cut as never);
    expect(diff).toHaveLength(1);
    expect(diff[0]?.after).toMatch(/through 5 points/);
    expect(diff[0]?.claim).toBe(true);

    const drawn = (points: number[][]) => ({
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: points },
      bufferMeters: 3.048,
    });
    const [bent] = lines(
      drawn([
        [0, 0],
        [0.001, 0],
      ]),
      drawn([
        [0.001, 0],
        [0, 0],
      ]),
    );
    expect(bent?.[2]).toMatch(/through 2 points \(redrawn in place\)$/);
  });

  it('says a line was moved only when all of it was', () => {
    const drawn = (...points: number[][]) => ({
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: points },
    });
    const was = drawn([-72.1, 43.6], [-72.1, 43.603]);
    const now = (after: object) => lines(was, after)[0]?.[2];
    expect(now(drawn([-72.1, 43.601], [-72.1, 43.604]))).toMatch(/\(moved about 365 ft\)$/);
    // One end pulled out, and one more point: its middle is elsewhere, and most of it isn't.
    const redrawn = /\(redrawn, its middle about [\d,]+ ft from before\)$/;
    expect(now(drawn([-72.1, 43.6], [-72.1, 43.609]))).toMatch(redrawn);
    expect(now(drawn([-72.1, 43.601], [-72.1, 43.602], [-72.1, 43.604]))).toMatch(redrawn);
  });

  it('names what it was drawn as, and reads what can’t be read as nothing', () => {
    expect(describeRevisionValue('geometryKind', 'line')).toBe('a line');
    expect(describeRevisionValue('geometryKind', 'blob')).toBe('blob');
    expect(describeRevisionValue('geometry', { type: 'Nothing' })).toBeNull();
    expect(describeRevisionValue('radiusMeters', 'wide')).toBeNull();
    expect(describeRevisionValue('bufferMeters', 3.048)).toBe('about 10 ft');
    expect(describeRevisionValue('bufferMeters', 0)).toBe('none');
    expect(describeRevisionValue('description', 'by the_point')).toBe('by the_point');
    const [gone] = lines(spot(43.6), spot(43.6, { geometry: undefined }));
    expect(gone?.[2]).toBeNull();
  });
});

describe('revisionHistory', () => {
  const live = { skateQuality: 'good', notes: 'Third.' };

  it('compares each snapshot with what replaced it, and the last with the live row', () => {
    const steps = revisionHistory(
      [
        { replacedAt: NOW + 1000, snapshot: { skateQuality: 'good', notes: 'Second.' } },
        { replacedAt: NOW, snapshot: { skateQuality: 'poor', notes: 'First.' } },
      ],
      live,
    );
    // Oldest first, whatever order the rows arrived in — a mis-ordered pair reports backwards.
    expect(steps.map((s) => s.replacedAt)).toEqual([NOW, NOW + 1000]);
    expect(steps[0]?.changes).toEqual([
      { field: 'skateQuality', label: 'How was it?', before: 'poor', after: 'good', claim: true },
      {
        field: 'notes',
        label: 'The note about this lake',
        before: 'First.',
        after: 'Second.',
        claim: false,
      },
    ]);
    expect(steps[1]?.changes.map((c) => c.field)).toEqual(['notes']);
  });

  it('a row that has never been edited has no history', () => {
    expect(revisionHistory([], live)).toEqual([]);
  });

  it('a save that moved nothing the block carries is a step with no changes', () => {
    const steps = revisionHistory([{ replacedAt: NOW, snapshot: live }], live);
    expect(steps).toEqual([{ replacedAt: NOW, changes: [] }]);
  });
});

describe('touchedAClaim', () => {
  it('is true when any edit moved a field that says something about the ice', () => {
    const wording = revisionHistory([{ replacedAt: NOW, snapshot: { notes: 'First.' } }], {
      notes: 'Second.',
    });
    expect(touchedAClaim(wording)).toBe(false);
    const thickness = revisionHistory(
      [
        {
          replacedAt: NOW,
          snapshot: { iceThickness: { readings: [{ method: 'measured', valueCm: 5 }] } },
        },
      ],
      { iceThickness: { readings: [{ method: 'measured', valueCm: 15 }] } },
    );
    expect(touchedAClaim(thickness)).toBe(true);
  });
});

it('shows a moderator what an edit changed under the photos, word for word', () => {
  const before = {
    photoIds: ['a', 'b'],
    photoCaptions: [{ photoId: 'a', caption: 'thin_ice here' }],
  };
  const after = {
    photoIds: ['a', 'b'],
    photoCaptions: [
      { photoId: 'a', caption: 'Good ice' },
      { photoId: 'b', caption: 'The ridge' },
    ],
  };
  expect(diffContentBlocks(before, after)).toEqual([
    {
      field: 'photoCaptions',
      label: 'Under the photos',
      before: '“thin_ice here”',
      after: '“Good ice”, “The ridge”',
      claim: false,
    },
  ]);
  expect(diffContentBlocks({ photoIds: ['a'] }, { photoIds: ['a'] })).toEqual([]);
  expect(describeRevisionValue('photoCaptions', [])).toBeNull();
  expect(describeRevisionValue('photoCaptions', 'odd')).toBeNull();
});
