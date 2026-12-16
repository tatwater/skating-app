import { describe, expect, it } from 'vitest';
import { KNOWN_STATE_CODES } from './regions';
import {
  googleGroupAddress,
  googleGroupUrl,
  listIdKey,
  listIdOf,
  SKATING_GROUP_NAME_MAX,
  SKATING_GROUPS,
  SKATING_GROUPS_MAX,
  skatingGroupFields,
} from './skatingGroups';

describe('SKATING_GROUPS', () => {
  it('holds the four groups the founder named, Maine’s the Google Group, New York the Adirondacks', () => {
    expect(SKATING_GROUPS.map((g) => googleGroupAddress(g.slug))).toEqual([
      'vtnordicskating@googlegroups.com',
      'nhnordicskating@googlegroups.com',
      'adknordicskating@googlegroups.com',
      'menordicskating@googlegroups.com',
    ]);
    expect(SKATING_GROUPS.map((g) => g.states)).toEqual([['VT'], ['NH'], ['NY'], ['ME']]);
  });

  it('is a list the console would take as it is', () => {
    expect(SKATING_GROUPS.length).toBeLessThanOrEqual(SKATING_GROUPS_MAX);
    for (const g of SKATING_GROUPS) {
      const checked = skatingGroupFields({
        name: g.name,
        address: googleGroupAddress(g.slug),
        states: g.states,
      });
      expect(checked).toEqual({
        ok: true,
        fields: { name: g.name, address: googleGroupAddress(g.slug), states: [...g.states] },
      });
    }
  });

  it('builds a group’s page', () => {
    expect(googleGroupUrl('vtnordicskating')).toBe('https://groups.google.com/g/vtnordicskating');
  });
});

describe('skatingGroupFields', () => {
  const ok = { name: 'Test group', address: 'Test-Group@GoogleGroups.com', states: ['VT', 'NH'] };

  it('stores the name trimmed, the address lowercased and the states sorted, once each', () => {
    expect(
      skatingGroupFields({ ...ok, name: '  Test \n group ', states: ['VT', 'NH', 'VT'] }),
    ).toEqual({
      ok: true,
      fields: { name: 'Test group', address: 'test-group@googlegroups.com', states: ['NH', 'VT'] },
    });
  });

  it('refuses a missing or long name in one sentence', () => {
    expect(skatingGroupFields({ ...ok, name: '   ' })).toEqual({
      ok: false,
      why: 'A group needs a name.',
    });
    expect(skatingGroupFields({ ...ok, name: 'x'.repeat(SKATING_GROUP_NAME_MAX) }).ok).toBe(true);
    expect(skatingGroupFields({ ...ok, name: 'x'.repeat(SKATING_GROUP_NAME_MAX + 1) })).toEqual({
      ok: false,
      why: `A group's name is at most ${SKATING_GROUP_NAME_MAX} characters.`,
    });
  });

  it('refuses anything but one plain address', () => {
    for (const address of ['', 'nope', 'Group <g@x.test>', '<g@x.test>', 'a@x.test, b@x.test']) {
      expect(skatingGroupFields({ ...ok, address })).toEqual({
        ok: false,
        why: 'That isn’t an email address. Write it as name@example.com.',
      });
    }
  });

  it('refuses no states and a state the region doesn’t know', () => {
    expect(skatingGroupFields({ ...ok, states: [] })).toEqual({
      ok: false,
      why: 'A group needs at least one state.',
    });
    expect(skatingGroupFields({ ...ok, states: ['VT', 'CT'] })).toEqual({
      ok: false,
      why: `A group's states are among ${KNOWN_STATE_CODES.join(', ')}.`,
    });
    expect(skatingGroupFields({ ...ok, states: 'VT' as unknown as string[] })).toMatchObject({
      ok: false,
    });
  });

  it('takes a missing input calmly', () => {
    expect(skatingGroupFields(undefined as never)).toMatchObject({ ok: false });
  });
});

describe('List-Id matching', () => {
  it('turns a group address into the List-Id its mail carries', () => {
    expect(listIdOf('vtnordicskating@googlegroups.com')).toBe('vtnordicskating.googlegroups.com');
    expect(listIdOf('My.Group@Example.org')).toBe('my.group.example.org');
    expect(listIdOf('nope')).toBeNull();
    expect(listIdOf(undefined as unknown as string)).toBeNull();
  });

  it('reads the id out of a List-Id header, with or without its brackets and name', () => {
    expect(listIdKey('<vtnordicskating.googlegroups.com>')).toBe(
      'vtnordicskating.googlegroups.com',
    );
    expect(listIdKey('VT Nordic <VTNordicSkating.GoogleGroups.com>')).toBe(
      'vtnordicskating.googlegroups.com',
    );
    expect(listIdKey('  vtnordicskating.googlegroups.com ')).toBe(
      'vtnordicskating.googlegroups.com',
    );
  });

  it('reads no id from nothing, from spaces, or from a header past its cap', () => {
    expect(listIdKey(null)).toBeNull();
    expect(listIdKey(undefined)).toBeNull();
    expect(listIdKey('<>')).toBeNull();
    expect(listIdKey('two words')).toBeNull();
    expect(listIdKey(`<${'a'.repeat(2_000)}>`)).toBeNull();
  });
});
