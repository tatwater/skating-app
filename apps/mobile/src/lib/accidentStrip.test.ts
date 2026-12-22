import type { FeedCardData } from '@skating/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = vi.hoisted(() => ({ rows: new Map<string, string>(), broken: false }));
vi.mock('./prefsDb', () => ({
  readPref: (key: string) => {
    if (prefs.broken) throw new Error('disk');
    return prefs.rows.get(key);
  },
  writePref: (key: string, value: string) => {
    if (prefs.broken) throw new Error('disk');
    prefs.rows.set(key, value);
  },
}));

import { parseHidden, recommendedBesideStrip, stripCards, withHidden } from './accidentStrip';

const card = (reportId: string, waterBodyId = 'pond') =>
  ({ reportId, waterBodyId }) as FeedCardData;

describe('the strip above Latest', () => {
  it('shows what the server sent but the cards put away here', () => {
    const cards = [card('a'), card('b', 'lake')];
    expect(stripCards(cards, [])).toEqual(cards);
    expect(stripCards(cards, ['a'])).toEqual([cards[1]]);
    expect(stripCards(undefined, [])).toEqual([]);
  });

  it('keeps its lakes out of Recommended, a hidden card’s too', () => {
    const recommended = [{ waterBodyId: 'pond' }, { waterBodyId: 'lake' }];
    expect(recommendedBesideStrip(recommended, [card('a')])).toEqual([{ waterBodyId: 'lake' }]);
    expect(recommendedBesideStrip(recommended, undefined)).toEqual(recommended);
    expect(recommendedBesideStrip(undefined, [])).toEqual([]);
  });

  it('remembers each card once, and the newest of very many', () => {
    expect(withHidden(['a', 'b'], 'a')).toEqual(['b', 'a']);
    const many = Array.from({ length: 80 }, (_, i) => `r${i}`).reduce(withHidden, [] as string[]);
    expect(many).toHaveLength(50);
    expect(many.at(-1)).toBe('r79');
  });

  it('reads anything it can’t make sense of as nothing hidden', () => {
    expect(parseHidden(undefined)).toEqual([]);
    expect(parseHidden('{')).toEqual([]);
    expect(parseHidden('{"a":1}')).toEqual([]);
    expect(parseHidden('["a",2]')).toEqual(['a']);
  });
});

describe('what this phone keeps', () => {
  beforeEach(() => {
    vi.resetModules();
    prefs.rows.clear();
    prefs.broken = false;
  });

  it('is still hidden after a restart', async () => {
    const { hideFromAccidentStrip } = await import('./accidentStripStore');
    hideFromAccidentStrip('a');
    vi.resetModules();
    const again = await import('./accidentStripStore');
    again.hideFromAccidentStrip('b');
    expect(parseHidden(prefs.rows.get('accident-strip-hidden'))).toEqual(['a', 'b']);
  });

  it('hides for this run when the phone can’t keep it', async () => {
    prefs.broken = true;
    const { hideFromAccidentStrip } = await import('./accidentStripStore');
    expect(() => hideFromAccidentStrip('a')).not.toThrow();
  });
});
