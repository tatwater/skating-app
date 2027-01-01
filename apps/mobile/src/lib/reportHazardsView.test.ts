import { describe, expect, it } from 'vitest';

import { markedByFor, reportHazardsView, reportThinIce } from './reportHazardsView';

const at = Date.parse('2026-12-29T17:00:00Z');
const mark = (id: string, over: object = {}) =>
  ({
    id,
    type: 'thin_ice',
    placeLine: 'The Narrows',
    coord: { lat: 43.9, lng: -72.1 },
    geometryKind: 'point_radius',
    firstReportedAt: at,
    createdAt: at,
    retired: false,
    expired: false,
    mayTakeBack: false,
    ...over,
  }) as never;
const around = (over: object = {}) =>
  ({ also: [], thinIceMarked: false, markedToo: [], onLake: [], ...over }) as never;
const IN = { lakeName: 'Lake Morey', units: 'us' as const };

describe('reportHazardsView', () => {
  it('lists its own, then the ones marked apart from it, and counts the rest of the lake’s', () => {
    const view = reportHazardsView(
      [mark('a', { words: 'Creaks.' })],
      around({
        also: [
          mark('a'),
          mark('b', { type: 'open_water', retired: true }),
          mark('c', {
            type: 'ridge_crossing',
            expired: true,
            placeLine: undefined,
            fromLandmark: { name: 'Fox Point', meters: 499, way: 'south' },
          }),
        ],
        markedToo: [{ hazardId: 'b', names: ['Noreen'], others: 0 }],
        onLake: ['a', 'x', 'y'],
      }),
      { name: 'Pat' },
      IN,
    );
    expect(view?.filed).toMatchObject([{ id: 'a', label: 'Thin ice', words: 'Creaks.' }]);
    expect(view?.alsoLabel).toBe('Also marked by Pat');
    expect(view?.also.map((row) => [row.id, row.too])).toEqual([
      ['b', 'Noreen marked it too'],
      ['c', undefined],
    ]);
    expect(view?.also[0]?.detail).toMatch(/^The Narrows · Seen .* · Retired$/);
    expect(view?.also[1]?.detail).toMatch(/^About 1,650 ft south of Fox Point · /);
    expect(view?.others).toBe('2 more known hazards on Lake Morey');
  });

  it('says “marked”, and not “also”, over the only ones it lists', () => {
    const label = (filed: never[], by: Parameters<typeof reportHazardsView>[2]) =>
      reportHazardsView(filed, around({ also: [mark('b')] }), by, IN)?.alsoLabel;
    expect(label([], { name: 'Pat' })).toBe('Marked by Pat');
    expect(label([], { own: true })).toBe('Marked by you');
    expect(label([], { name: null })).toBe('Marked that day');
    expect(label([mark('a')], { name: 'Pat' })).toBe('Also marked by Pat');
  });

  it('lists its own when the rest couldn’t be read, and says there may be more', () => {
    const failed = new Error('Could not find public function');
    const view = reportHazardsView([mark('a')], failed, { name: 'Pat' }, IN);
    expect(view?.filed.map((row) => row.id)).toEqual(['a']);
    expect(view?.also).toEqual([]);
    expect(view?.others).toBe('There may be more known hazards on Lake Morey');
    expect(reportHazardsView([], failed, { name: null }, { ...IN, lakeName: '' })?.others).toBe(
      'There may be known hazards on this lake',
    );
  });

  it('says nothing with none, or before it’s all in', () => {
    expect(reportHazardsView([], around(), { name: null }, IN)?.others).toBeNull();
    expect(reportHazardsView(undefined, around(), { name: null }, IN)).toBeNull();
    expect(reportHazardsView([], undefined, { name: null }, IN)).toBeNull();
    expect(reportHazardsView([], around(), null, IN)).toBeNull();
    const unnamed = reportHazardsView(
      [],
      around({ onLake: ['x'] }),
      { name: null },
      { ...IN, lakeName: '' },
    );
    expect(unnamed?.others).toBe('1 known hazard on this lake');
  });
});

describe('markedByFor', () => {
  const pat = { displayName: 'Pat' };
  const who = { own: false, blocked: false, staff: false, ready: true };
  it('names the author only once it’s known they may be', () => {
    expect(markedByFor(pat, { ...who, ready: false })).toBeNull();
    expect(markedByFor(pat, { ...who, own: true })).toEqual({ own: true });
    expect(markedByFor(pat, who)).toEqual({ name: 'Pat' });
    expect(markedByFor(pat, { ...who, blocked: true })).toEqual({ name: null });
    expect(markedByFor(pat, { ...who, blocked: true, staff: true })).toEqual({ name: 'Pat' });
    expect(markedByFor({ ...pat, deleted: true }, who)).toEqual({ name: null });
    expect(markedByFor(null, who)).toEqual({ name: null });
  });
});

describe('reportThinIce', () => {
  const by = { name: 'Pat' };
  it('is the reading, else the mark, else nothing', () => {
    const reading = { underTwo: true, throughout: true, found: '1.5″' };
    expect(reportThinIce(reading, around({ thinIceMarked: true }), by)).toBe(reading);
    expect(reportThinIce(null, around({ thinIceMarked: true }), by)).toEqual({ markedBy: by });
    expect(reportThinIce(null, around({ thinIceMarked: true }), null)).toBeNull();
    expect(reportThinIce(null, around(), by)).toBeNull();
    expect(reportThinIce(null, undefined, by)).toBeNull();
  });
});
