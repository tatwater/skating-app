import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);

import { pageItem, useNewReportHere } from './newReportHere';

const here = (pathname: string, search = '') =>
  renderHook(() => useNewReportHere(pathname, search)).result.current;
const lake = (id: string) => ({ available: true, body: { _id: id, name: 'Mascoma Lake' } });

beforeEach(() => {
  resetFakes();
  fakes.queries.set('waterBodies:get', (a: unknown) =>
    lake((a as { waterBodyId: string }).waterBodyId),
  );
});

describe('pageItem', () => {
  it('reads the lake or card a path shows, and the report open over Latest', () => {
    expect(pageItem('/water/w1', '?tab=weather')).toEqual({ kind: 'water', id: 'w1' });
    expect(pageItem('/bounty/b1/', '')).toEqual({ kind: 'bounty', id: 'b1' });
    expect(pageItem('/latest', '?report=r1')).toEqual({ kind: 'report', id: 'r1' });
  });

  it('is nothing on every other page', () => {
    for (const path of ['/', '/latest', '/settings/account', '/u/kd', '/water', '/about']) {
      expect(pageItem(path, '')).toBeNull();
    }
    // Only Latest opens a report from its query.
    expect(pageItem('/u/kd', '?report=r1')).toBeNull();
  });
});

describe('useNewReportHere', () => {
  it('starts on the lake a lake’s page is about', () => {
    expect(here('/water/w1', '?tab=weather')).toBe('/water/w1?tab=weather&post=new&postBody=w1');
  });

  it('starts on the lake of the report, hazard or bounty on screen', () => {
    fakes.queries.set('reports:get', { waterBodyId: 'w1' });
    fakes.queries.set('hazards:get', { waterBodyId: 'w2' });
    fakes.queries.set('bounties:getDetail', { waterBody: { _id: 'w3' } });
    expect(here('/report/r1')).toBe('/report/r1?post=new&postBody=w1');
    expect(here('/latest', '?report=r1')).toBe('/latest?report=r1&post=new&postBody=w1');
    expect(here('/hazard/h1')).toBe('/hazard/h1?post=new&postBody=w2');
    expect(here('/bounty/b1')).toBe('/bounty/b1?post=new&postBody=w3');
  });

  it('starts blank on a page about no lake, and drops a lake left in its address', () => {
    expect(here('/latest')).toBe('/latest?post=new');
    expect(here('/', '?postBody=w1')).toBe('/?post=new');
    expect(fakes.calls).toEqual([]);
  });

  it('starts on the lake a merged one became', () => {
    fakes.queries.set('waterBodies:get', lake('survivor'));
    expect(here('/water/gone')).toBe('/water/gone?post=new&postBody=survivor');
  });

  it('starts blank for a lake that is hidden, gone or still loading, and an id Convex refuses', () => {
    for (const answer of [{ available: false }, null, undefined, new Error('not an id')]) {
      fakes.queries.set('waterBodies:get', answer);
      expect(here('/water/w1')).toBe('/water/w1?post=new');
    }
    fakes.queries.set('reports:get', new Error('not an id'));
    expect(here('/report/nonsense')).toBe('/report/nonsense?post=new');
  });

  it('asks nothing until the caller is signed in', () => {
    fakes.isAuthenticated = false;
    expect(here('/water/w1')).toBe('/water/w1?post=new');
    expect(fakes.calls).toEqual([]);
  });

  it('hands Convex the same record on every render', () => {
    fakes.queries.set('reports:get', { waterBodyId: 'w1' });
    const { rerender } = renderHook(() => useNewReportHere('/report/r1', ''));
    rerender();
    rerender();
    expect(fakes.unstableQueries).toBe(0);
  });
});
