import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  arrivalSearch,
  BODY_TABS,
  bodyConsoleHref,
  bodyTabOf,
  DEFAULT_RETURN,
  isLit,
  RETURN_PATHS,
  returnPathOf,
  safeReturnPath,
  searchFor,
  validateBodySearch,
} from './bodySearch';

describe('validateBodySearch', () => {
  it('keeps a known tab other than Shape, and writes Shape as no param', () => {
    expect(validateBodySearch({ tab: 'names' })).toEqual({ tab: 'names' });
    expect(validateBodySearch({ tab: 'shape' })).toEqual({});
    expect(validateBodySearch({ tab: 'Shape' })).toEqual({});
    expect(validateBodySearch({ tab: 'nope' })).toEqual({});
    expect(validateBodySearch({ tab: 3 })).toEqual({});
  });

  it('keeps a History kind the body offers, Hazards included, and drops a person’s', () => {
    expect(validateBodySearch({ hwhat: 'access' })).toEqual({ hwhat: 'access' });
    expect(validateBodySearch({ hwhat: 'hazards' })).toEqual({ hwhat: 'hazards' });
    expect(validateBodySearch({ hwhat: 'discipline' })).toEqual({});
  });

  it('keeps a lit address of a kind and an id, and drops anything else', () => {
    expect(validateBodySearch({ lit: 'bay:k57abc' })).toEqual({ lit: 'bay:k57abc' });
    expect(validateBodySearch({ lit: 'landmarkAsk:j9_x-1.2' })).toEqual({
      lit: 'landmarkAsk:j9_x-1.2',
    });
    for (const bad of ['bay', ':id', 'Bay:x', 'bay:', 'bay:<script>', 'bay:a b', 7, null]) {
      expect(validateBodySearch({ lit: bad })).toEqual({});
    }
  });

  it('keeps a return path under the lists, with its own search', () => {
    expect(validateBodySearch({ from: '/admin/corpus?q=mascoma&sort=area' })).toEqual({
      from: '/admin/corpus?q=mascoma&sort=area',
    });
    expect(validateBodySearch({ from: '/admin/water' })).toEqual({ from: '/admin/water' });
    // An Inbox item's way back keeps the lane and the open item.
    const inbox = '/admin/inbox?lane=accessReports&item=access%3Awb_tomhannock';
    expect(validateBodySearch({ from: inbox })).toEqual({ from: inbox });
    expect(returnPathOf({ from: inbox })).toBe(inbox);
    // Only the Inbox itself: a look-alike prefix is not a way back.
    expect(validateBodySearch({ from: '/admin/inboxes' })).toEqual({});
    // A person's record sheet's way back keeps the list's lane and the sheet's sitting.
    const person = '/admin/people/u1?lane=suspended&record=standing.all.report.r1';
    expect(validateBodySearch({ from: person })).toEqual({ from: person });
    expect(validateBodySearch({ from: '/admin/peoples/u1' })).toEqual({});
  });

  it('opens on Shape and goes back to the default list without a param', () => {
    expect(bodyTabOf({})).toBe('shape');
    expect(bodyTabOf({ tab: 'links' })).toBe('links');
    expect(returnPathOf({})).toBe(DEFAULT_RETURN);
    expect(DEFAULT_RETURN).toBe('/admin/corpus');
    expect(returnPathOf({ from: '/admin/corpus?x=1' })).toBe('/admin/corpus?x=1');
  });
});

describe('safeReturnPath', () => {
  it('refuses anything that could leave the console', () => {
    for (const bad of [
      'https://evil.example/admin/corpus',
      '//evil.example/admin/corpus',
      '/\\evil.example',
      'javascript:alert(1)',
      '/admin/corpusx',
      '/admin',
      '/admin/body/abc',
      '/',
      '',
      'admin/corpus',
      // The section's old address: gone, not redirected, so never a way back.
      '/admin/bodies',
      '/admin/bodies?q=m',
      `/admin/corpus?${'x'.repeat(3000)}`,
    ]) {
      expect(safeReturnPath(bad), bad).toBeNull();
    }
  });

  it('normalizes a path that climbs out of the list', () => {
    expect(safeReturnPath('/admin/corpus/../users')).toBeNull();
    expect(safeReturnPath('/admin/corpus/./x')).toBe('/admin/corpus/x');
  });

  it('only ever returns a same-origin path under a list (property)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), fc.webPath(), (junk, path) => {
        for (const candidate of [junk, path, `/admin/corpus${path}`, `/admin/water${junk}`]) {
          const out = safeReturnPath(candidate);
          if (out === null) continue;
          expect(out.startsWith('/')).toBe(true);
          expect(out.startsWith('//')).toBe(false);
          const url = new URL(out, 'https://x.invalid');
          expect(url.origin).toBe('https://x.invalid');
          expect(
            RETURN_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`)),
          ).toBe(true);
        }
      }),
    );
  });
});

describe('searchFor', () => {
  it('drops the lit item when the tab changes, keeps it when it does not', () => {
    const s = { tab: 'places' as const, lit: 'landmark:a', from: '/admin/corpus' };
    expect(searchFor(s, { tab: 'names' })).toEqual({ tab: 'names', from: '/admin/corpus' });
    expect(searchFor(s, {})).toEqual(s);
    expect(searchFor(s, { tab: 'shape', lit: 'bay:b' })).toEqual({
      lit: 'bay:b',
      from: '/admin/corpus',
    });
    expect(searchFor(s, { lit: null })).toEqual({ tab: 'places', from: '/admin/corpus' });
  });

  it('never writes an invalid lit address', () => {
    expect(searchFor({}, { lit: 'not an address' })).toEqual({});
  });

  it('round-trips through the validator for every tab', () => {
    for (const tab of BODY_TABS) {
      const next = searchFor({ from: '/admin/water' }, { tab, lit: 'bay:x1' });
      expect(validateBodySearch(next)).toEqual(next);
    }
  });
});

describe('bodyConsoleHref', () => {
  it('links a body with the list it came from, and drops a return path it would refuse', () => {
    expect(bodyConsoleHref('abc')).toBe('/admin/body/abc');
    expect(bodyConsoleHref('abc', '/admin/corpus?q=m', 'names')).toBe(
      '/admin/body/abc?tab=names&from=%2Fadmin%2Fcorpus%3Fq%3Dm',
    );
    expect(bodyConsoleHref('abc', 'https://evil.example')).toBe('/admin/body/abc');
    expect(bodyConsoleHref('a/b')).toBe('/admin/body/a%2Fb');
  });

  it('is what the validator reads back', () => {
    const href = bodyConsoleHref('abc', '/admin/corpus?q=m&page=2', 'water');
    const params = Object.fromEntries(new URL(href, 'https://x.invalid').searchParams);
    expect(validateBodySearch(params)).toEqual({ tab: 'water', from: '/admin/corpus?q=m&page=2' });
  });
});

describe('isLit', () => {
  it('reads a kind and an id', () => {
    expect(isLit('ask:abc')).toBe(true);
    expect(isLit('ask')).toBe(false);
  });
});

describe('the map tool arrivals (task, promote)', () => {
  it('keeps an id of word characters, and drops anything else', () => {
    expect(validateBodySearch({ task: 'jd7abc_123', promote: 'k9x' })).toEqual({
      task: 'jd7abc_123',
      promote: 'k9x',
    });
    for (const bad of ['', 'a b', '../x', 'a:b', 'x'.repeat(65), 7, null]) {
      expect(validateBodySearch({ task: bad, promote: bad })).toEqual({});
    }
  });

  it('is dropped by any other navigation, so Back never arms it again', () => {
    const s = { task: 'r1', promote: 'l1', from: '/admin/inbox?item=x' };
    expect(searchFor(s, { lit: 'bay:b' })).toEqual({ lit: 'bay:b', from: '/admin/inbox?item=x' });
    expect(searchFor(s, { tab: 'places' })).toEqual({ tab: 'places', from: '/admin/inbox?item=x' });
  });

  it('opens Shape with only the arrival and the way back', () => {
    const s = { tab: 'places' as const, lit: 'landmark:l1', from: '/admin/corpus' };
    expect(arrivalSearch(s, { promote: 'l1' })).toEqual({ promote: 'l1', from: '/admin/corpus' });
    expect(arrivalSearch({}, { task: 'r1' })).toEqual({ task: 'r1' });
    expect(validateBodySearch(arrivalSearch(s, { task: 'r1' }))).toEqual({
      task: 'r1',
      from: '/admin/corpus',
    });
  });

  it('a chord re-fit’s mouth arrives on Shape with its bay lit, validated and dropped as the others are (B01-7c)', () => {
    expect(
      validateBodySearch({ lit: 'bay:sb1', mouth: 'sb1', from: '/admin/corpus?lane=chord-refits' }),
    ).toEqual({
      lit: 'bay:sb1',
      mouth: 'sb1',
      from: '/admin/corpus?lane=chord-refits',
    });
    for (const bad of ['', 'a b', '../x', 'a:b', 7, null]) {
      expect(validateBodySearch({ mouth: bad })).toEqual({});
    }
    // Any other navigation drops it, so Back never arms the mouth tool again.
    expect(searchFor({ lit: 'bay:sb1', mouth: 'sb1' }, { lit: 'bay:sb2' })).toEqual({
      lit: 'bay:sb2',
    });
  });

  it('a landmark ask opens Places, validated and dropped as the others are', () => {
    expect(validateBodySearch({ tab: 'places', landmarkAsk: 'rq_7' })).toEqual({
      tab: 'places',
      landmarkAsk: 'rq_7',
    });
    for (const bad of ['', 'a b', '../x', 7]) {
      expect(validateBodySearch({ landmarkAsk: bad })).toEqual({});
    }
    const from = '/admin/inbox?lane=places&item=rq_7';
    expect(arrivalSearch({ from, lit: 'bay:b' }, { landmarkAsk: 'rq_7' })).toEqual({
      tab: 'places',
      from,
      landmarkAsk: 'rq_7',
    });
    expect(searchFor({ tab: 'places', landmarkAsk: 'rq_7', from }, { lit: 'landmark:l1' })).toEqual(
      { tab: 'places', lit: 'landmark:l1', from },
    );
  });
});
