import { describe, expect, it } from 'vitest';
import {
  idsOfSources,
  type MasterLine,
  PAIRS_PER_CALL,
  pairsFromMaster,
  parseMasterLines,
  parsePairIous,
} from './pairDuplicates';

/** Fixture lines in `master.ndjson`'s shape (never the real file): invented bodies. */
const LINES = [
  {
    key: 'osm:way/100',
    name: 'Example Pond',
    cls: 'lakePond',
    sources: ['osm:way/100', 'nhd:abc-1', '3dhp:XYZ1'],
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: ['osm:relation/200'],
  },
  {
    key: 'osm:relation/200',
    name: 'Example Pond',
    sources: ['osm:relation/200'],
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: ['osm:way/100'],
  },
  { key: 'nhd:300', name: '', sources: ['nhd:300'], duplicateOf: ['nhd:missing'] },
  { key: 'osm:way/400', name: 'Lone Pond', sources: ['osm:way/400'] },
];
const TEXT = `${LINES.map((l) => JSON.stringify(l)).join('\n')}\n\n`;

describe('parseMasterLines', () => {
  it('reads each kept body’s key, name, sources and partners; skips blank lines', () => {
    const lines = parseMasterLines(TEXT);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toEqual({
      key: 'osm:way/100',
      name: 'Example Pond',
      sources: ['osm:way/100', 'nhd:abc-1', '3dhp:XYZ1'],
      duplicateOf: ['osm:relation/200'],
    });
    expect(lines[3]).toMatchObject({ name: 'Lone Pond', duplicateOf: [] });
  });

  it('names the line that isn’t a kept body', () => {
    expect(() => parseMasterLines('{"key":"a","sources":[]}\nnot json')).toThrow('line 2');
    expect(() => parseMasterLines('{"name":"x"}')).toThrow('line 1 has no key or sources');
  });

  it('reads a missing name as unnamed and drops what isn’t a string', () => {
    const [line] = parseMasterLines('{"key":"a","sources":["osm:way/1",7],"duplicateOf":[1,"b"]}');
    expect(line).toEqual({ key: 'a', name: '', sources: ['osm:way/1'], duplicateOf: ['b'] });
  });
});

describe('idsOfSources', () => {
  it('splits at the first colon, keeping the id’s own', () => {
    expect(idsOfSources(['osm:way/1', 'nhd:9:9', '3dhp:K', 'gnis:5', 'bad', 'osm:'])).toEqual([
      { source: 'osm', id: 'way/1' },
      { source: 'nhd', id: '9:9' },
      { source: '3dhp', id: 'K' },
    ]);
  });
});

describe('pairsFromMaster', () => {
  const lines: MasterLine[] = parseMasterLines(TEXT);

  it('pairs each overlap once, both halves’ catalog ids, the lesser key first', () => {
    const { pairs, dangling } = pairsFromMaster(lines);
    expect(pairs).toEqual([
      {
        a: { name: 'Example Pond', ids: [{ source: 'osm', id: 'relation/200' }] },
        b: {
          name: 'Example Pond',
          ids: [
            { source: 'osm', id: 'way/100' },
            { source: 'nhd', id: 'abc-1' },
            { source: '3dhp', id: 'XYZ1' },
          ],
        },
      },
    ]);
    expect(dangling).toEqual(['nhd:300 → nhd:missing']);
  });

  it('carries the merge’s IoU where duplicate-pairs.ndjson has it, either way round', () => {
    const ious = parsePairIous(
      [
        JSON.stringify({ a: 'osm:way/100', b: 'osm:relation/200', iou: 0.42 }),
        'not json',
        JSON.stringify({ a: 'x', b: 'y' }),
        '',
      ].join('\n'),
    );
    expect(ious.size).toBe(1);
    expect(pairsFromMaster(lines, ious).pairs[0]?.iou).toBe(0.42);
  });

  it('ignores a body naming itself', () => {
    const self = parseMasterLines('{"key":"a","sources":["osm:a"],"duplicateOf":["a"]}');
    expect(pairsFromMaster(self)).toEqual({ pairs: [], dangling: [] });
  });

  it('sends a chunk well inside the argument cap', () => {
    // Each pair is a handful of array items; a chunk stays far under Convex's 8,192.
    expect(PAIRS_PER_CALL * 8).toBeLessThan(8_192);
  });
});
