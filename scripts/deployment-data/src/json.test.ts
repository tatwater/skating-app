import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  canonical,
  isRawNumber,
  mapEveryString,
  mapStringsAt,
  parseLossless,
  parseRow,
  stringifyRow,
  valuesAt,
} from './json';
import { Stop } from './stop';

describe('rows read and written back', () => {
  test('a float written 2.0 stays 2.0 through a lossless parse; an int64 stays 2', () => {
    const line =
      '{"_id":"x","f":2.0,"i":2,"e":1e-7,"big":12345678901234567890,"n":[1.50,{"k":-0.0}]}';
    const row = parseLossless(line, 't');
    expect(stringifyRow(row)).toBe(line);
    expect(isRawNumber(row.f)).toBe(true);
    // The plain parse loses the lexeme, which is why a changed row is never written from it.
    expect(JSON.stringify(parseRow(line, 't'))).not.toBe(line);
  });

  test('any JSON the export could write round-trips through the lossless parse', () => {
    fc.assert(
      fc.property(fc.json(), (text) => {
        const wrapped = `{"v":${text}}`;
        // fc.json writes through JSON.stringify, so its text is already the normal form.
        return stringifyRow(parseLossless(wrapped, 't')) === wrapped;
      }),
    );
    fc.assert(
      fc.property(fc.array(fc.double({ noNaN: true, noDefaultInfinity: true })), (xs) => {
        const lexemes = xs.map((x) => (/^-?\d+$/.test(String(x)) ? `${x}.0` : String(x)));
        const line = `{"xs":[${lexemes.join(',')}]}`;
        return stringifyRow(parseLossless(line, 't')) === line;
      }),
    );
  });

  test('a bad line stops without repeating it', () => {
    for (const bad of ['{"name":"Jane Doe"', '[1,2]', '"x"', 'null']) {
      let message = '';
      try {
        parseRow(bad, 'profiles');
      } catch (error) {
        expect(error).toBeInstanceOf(Stop);
        message = (error as Error).message;
      }
      expect(message).toMatch(/^profiles: a line isn't/);
      expect(message).not.toContain('Jane');
      expect(() => parseLossless(bad, 'profiles')).toThrow(Stop);
    }
  });

  test('canonical text ignores key order, keeps lexemes', () => {
    const a = parseLossless('{"b":1,"a":{"y":2.0,"x":[3,null,"s"]}}', 't');
    const b = parseLossless('{"a":{"x":[3,null,"s"],"y":2.0},"b":1}', 't');
    const c = parseLossless('{"a":{"x":[3,null,"s"],"y":2},"b":1}', 't');
    expect(canonical(a)).toBe(canonical(b));
    expect(canonical(a)).not.toBe(canonical(c));
  });
});

describe('field paths', () => {
  const row = () => ({
    a: 'x',
    nested: { b: 'y', none: null },
    list: [{ c: 'p' }, { c: 'q' }, { d: 'r' }],
    rec: { k1: { e: 's' }, k2: { e: 't' } },
    notList: { c: 'z' },
  });

  test('values at a path, through objects, arrays and records', () => {
    expect(valuesAt(row(), 'a')).toEqual(['x']);
    expect(valuesAt(row(), 'nested.b')).toEqual(['y']);
    expect(valuesAt(row(), 'nested.none')).toEqual([]);
    expect(valuesAt(row(), 'list[].c')).toEqual(['p', 'q']);
    expect(valuesAt(row(), 'rec{}.e')).toEqual(['s', 't']);
    expect(valuesAt(row(), 'missing.b')).toEqual([]);
    expect(valuesAt(row(), 'notList[].c')).toEqual([]);
    expect(valuesAt(row(), 'list{}')).toEqual([]);
    expect(valuesAt({ list: [['a']] }, 'list[].x')).toEqual([]);
  });

  test('strings at a path are replaced in place, and only strings', () => {
    const r = row();
    expect(mapStringsAt(r, 'list[].c', (v) => (v === 'p' ? 'P' : v))).toBe(1);
    expect(r.list).toEqual([{ c: 'P' }, { c: 'q' }, { d: 'r' }]);
    expect(mapStringsAt(r, 'rec{}.e', (v) => v.toUpperCase())).toBe(2);
    expect(r.rec).toEqual({ k1: { e: 'S' }, k2: { e: 'T' } });
    expect(mapStringsAt(r, 'nested', () => 'no')).toBe(0);
    expect(mapStringsAt(r, 'list{}', () => 'no')).toBe(0);
    expect(mapStringsAt(r, 'notList[].c', () => 'no')).toBe(0);
    expect(mapStringsAt(r, '', () => 'no')).toBe(0);
  });

  test('every string in a value, keys included, and nothing rebuilt that did not change', () => {
    const value = parseLossless('{"id1":["id1",{"k":"id2","n":2.0}],"other":"x"}', 't');
    const same = mapEveryString(value, (s) => s);
    expect(same).toBe(value);
    const mapped = mapEveryString(value, (s) => (s.startsWith('id') ? `new-${s}` : s));
    expect(stringifyRow(mapped)).toBe(
      '{"new-id1":["new-id1",{"k":"new-id2","n":2.0}],"other":"x"}',
    );
    expect(mapEveryString(null, () => 'x')).toBeNull();
    expect(mapEveryString(3, () => 'x')).toBe(3);
  });
});
