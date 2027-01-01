import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  askMore,
  askSmaller,
  FEED_PAGE_MAX_READS,
  firstAsk,
  type PageAsks,
  postCardReads,
  postsThatFit,
} from './feedPages';
import { POST_MAX_PHOTOS, POST_MAX_REPORTS } from './post';

const post = (reports: number, photos: number) => ({
  reportIds: Array.from({ length: reports }, (_, i) => i),
  photoIds: Array.from({ length: photos }, (_, i) => i),
});

describe('how many posts a page builds cards for', () => {
  it('takes all twenty of an ordinary page', () => {
    expect(postsThatFit(Array.from({ length: 20 }, () => post(1, 3)))).toBe(20);
    expect(postsThatFit(Array.from({ length: 20 }, () => post(3, 12)))).toBe(20);
  });

  it('takes three posts at their largest', () => {
    const largest = post(POST_MAX_REPORTS, POST_MAX_PHOTOS);
    expect(postsThatFit(Array.from({ length: 20 }, () => largest))).toBe(3);
  });

  it('takes one at least, and never more than fit beside each other', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(POST_MAX_REPORTS), fc.nat(2000)), { minLength: 1, maxLength: 30 }),
        (sizes) => {
          const posts = sizes.map(([r, p]) => post(r, p));
          const n = postsThatFit(posts);
          expect(n).toBeGreaterThanOrEqual(1);
          const reads = posts.slice(0, n).reduce((sum, p) => sum + postCardReads(p), 0);
          if (n > 1) expect(reads).toBeLessThanOrEqual(FEED_PAGE_MAX_READS);
        },
      ),
    );
    expect(postsThatFit([])).toBe(0);
  });
});

describe('asking again for a smaller page', () => {
  /** Every size asked for, from `n`, when nothing can ever be read. */
  const sizes = (n: number) => {
    let state: PageAsks = firstAsk(0, n);
    const asked: string[] = [];
    for (let id = 1; !state.gaveUp; id++) {
      const ask = state.asks[0] as PageAsks['asks'][number];
      asked.push(ask.plain === true ? 'plain' : String(ask.numItems));
      state = askSmaller(state, ask.id, id);
    }
    return asked;
  };

  it('halves down to one post, then that post on its own, then stops', () => {
    expect(sizes(20)).toEqual(['20', '10', '5', '2', '1', 'plain']);
    expect(sizes(1)).toEqual(['1', 'plain']);
  });

  it('always stops', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000 }), (n) => {
        expect(sizes(n).length).toBeLessThanOrEqual(Math.ceil(Math.log2(n)) + 2);
      }),
    );
  });

  it('keeps the pages before it, and its place', () => {
    let state = askMore(firstAsk(0, 20), 'a', 20, 1);
    state = askMore(state, 'b', 20, 2);
    expect(askSmaller(state, 1, 3).asks).toEqual([
      { id: 0, cursor: null, numItems: 20 },
      { id: 3, cursor: 'a', numItems: 10 },
    ]);
  });

  it('leaves everything alone for a page it no longer asks for', () => {
    const state = firstAsk(0, 20);
    expect(askSmaller(state, 9, 1)).toBe(state);
  });
});

describe('asking for more', () => {
  it('asks for what it was told to after a page that was read whole', () => {
    expect(askMore(firstAsk(0, 20), 'a', 20, 1).asks[1]).toEqual({
      id: 1,
      cursor: 'a',
      numItems: 20,
    });
  });

  it('grows back by doubling after a page that was cut down', () => {
    const cut = askSmaller(askSmaller(firstAsk(0, 20), 0, 1), 1, 2);
    const next = askMore(cut, 'a', 20, 3);
    expect(next.asks.map((a) => a.numItems)).toEqual([5, 10]);
    expect(askMore(next, 'b', 20, 4).asks.at(-1)?.numItems).toBe(20);
  });

  it('asks again for the post it gave up on', () => {
    let state = askSmaller(firstAsk(0, 1), 0, 1);
    state = askSmaller(state, 1, 2);
    expect(state.gaveUp).toBe(true);
    expect(askMore(state, '', 20, 3)).toEqual({
      asks: [{ id: 3, cursor: null, numItems: 1 }],
      gaveUp: false,
    });
  });

  it('starts from the top when nothing was asked for yet', () => {
    expect(askMore({ asks: [], gaveUp: false }, 'a', 20, 1)).toEqual(firstAsk(1, 20));
  });
});
