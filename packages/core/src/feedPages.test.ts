import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  askAgain,
  askMore,
  askSmaller,
  FEED_PAGE_MAX_READS,
  firstAsk,
  lostItsPlace,
  type PageAnswer,
  type PageAsks,
  plainAskOf,
  postCardReads,
  postsThatFit,
  readPages,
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

  it('keeps the pages after one post, which ends where it did with or without what’s in it', () => {
    let state = askMore(firstAsk(0, 1), 'a', 20, 1);
    state = askSmaller(state, 0, 2);
    expect(state.asks).toEqual([
      { id: 2, cursor: null, numItems: 1, endCursor: 'a', plain: true },
      { id: 1, cursor: 'a', numItems: 2 },
    ]);
  });

  it('cuts a page in two where the server says, when there are pages after it, and keeps them', () => {
    const split = { id: 9, at: 'm', end: 'a' };
    const two = askMore(firstAsk(0, 20), 'a', 20, 1);
    expect(askSmaller(two, 0, 3, split)).toEqual({
      asks: [
        { id: 3, cursor: null, numItems: 20, endCursor: 'm' },
        { id: 9, cursor: 'm', numItems: 20, endCursor: 'a' },
        { id: 1, cursor: 'a', numItems: 20 },
      ],
      gaveUp: false,
    });
    // With none after it, half of it is enough to show, and the rest is asked for when it's wanted.
    expect(askSmaller(firstAsk(0, 20), 0, 3, split).asks).toEqual([
      { id: 3, cursor: null, numItems: 10 },
    ]);
  });

  it('leaves no gap between its pages, and no post in two, however they are cut', () => {
    // A list of rows by their place in it. A page goes from its cursor to its end, or as far as its size.
    const rows = 40;
    const reads = (ask: PageAsks['asks'][number]) => {
      const from = Number(ask.cursor ?? 0);
      const to = ask.endCursor !== undefined ? Number(ask.endCursor) : from + ask.numItems;
      return { from, to: Math.min(rows, to) };
    };
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(9), fc.nat(3)), { maxLength: 40 }), (steps) => {
        let id = 0;
        let state = firstAsk(id++, 8);
        for (const [pick, what] of steps) {
          const at = pick % state.asks.length;
          const ask = state.asks[at] as PageAsks['asks'][number];
          const { from, to } = reads(ask);
          if (what === 0) {
            const end = reads(state.asks[state.asks.length - 1] as typeof ask).to;
            state = askMore(state, String(end), 8, id++);
          } else if (what === 1) state = askSmaller(state, ask.id, id++);
          else if (what === 2 && to - from > 1) {
            const mid = String(from + Math.floor((to - from) / 2));
            state = askSmaller(state, ask.id, id++, { id: id++, at: mid, end: String(to) });
          } else state = askAgain(state, ask.id, `p${from}`, id++, String(to));
          const spans = state.asks.map(reads);
          expect(spans[0]?.from).toBe(0);
          for (const [i, span] of spans.entries())
            if (i > 0) expect(span.from).toBe(spans[i - 1]?.to);
        }
      }),
    );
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

describe('a post that came without what’s in it', () => {
  const answer = (postId: string, more: Partial<PageAnswer> = {}): PageAnswer => ({
    page: [{ postId }],
    isDone: false,
    continueCursor: 'a',
    ...more,
  });
  const asks: PageAsks = {
    asks: [
      { id: 0, cursor: null, numItems: 1, plain: true },
      { id: 1, cursor: 'a', numItems: 2 },
    ],
    gaveUp: false,
  };

  it('is asked for again whole, in its own place, and as far as its page went', () => {
    expect(askAgain(asks, 0, 'p0', 5, 'a').asks).toEqual([
      { id: 5, cursor: null, numItems: 1, endCursor: 'a', again: 'p0' },
      { id: 1, cursor: 'a', numItems: 2 },
    ]);
    // A page that came whole isn't one.
    expect(askAgain(asks, 1, 'p1', 5, 'b').asks).toEqual(asks.asks);
  });

  it('lets go of a later page that was given up on, and never of itself', () => {
    const gone = { id: 2, cursor: 'b', numItems: 1, plain: true as const };
    const after = askAgain({ asks: [...asks.asks, gone], gaveUp: true }, 0, 'p0', 5, 'a');
    expect(after).toMatchObject({ asks: [{ id: 5 }, { id: 1 }], gaveUp: false });
    const last = { asks: asks.asks.slice(0, 1), gaveUp: true };
    expect(askAgain(last, 0, 'p0', 5, 'a').asks).toHaveLength(1);
  });

  it('is found by the ask that got it, and never by one that came whole', () => {
    const answers = { 0: answer('p0'), 1: answer('p1') };
    expect(plainAskOf(asks.asks, answers, 'p0')).toEqual({ id: 0, end: 'a' });
    expect(plainAskOf(asks.asks, answers, 'p1')).toBeUndefined();
    expect(plainAskOf(asks.asks, {}, 'p0')).toBeUndefined();
    expect(plainAskOf(asks.asks, { 0: new Error('down') }, 'p0')).toBeUndefined();
  });

  it('is never lost by a try, whatever comes of it', () => {
    fc.assert(
      fc.property(fc.boolean(), (better) => {
        const tried = askAgain(asks, 0, 'p0', 5, 'a');
        const after = better ? tried : askSmaller(tried, 5, 6);
        expect(after.gaveUp).toBe(false);
        expect(after.asks.map((a) => a.cursor)).toEqual([null, 'a']);
        // What was posted since is in it as well, and can't take its place.
        expect(after.asks[0]?.endCursor).toBe('a');
      }),
    );
  });

  describe('reading what came back', () => {
    it('takes the pages in order, and the last once all are in', () => {
      const last = answer('p1', { isDone: true });
      expect(readPages(asks.asks, { 0: answer('p0'), 1: last })).toEqual({
        items: [{ postId: 'p0' }, { postId: 'p1' }],
        last,
        refused: null,
      });
      expect(readPages([], {})).toEqual({ items: [], last: undefined, refused: null });
    });

    it('stops at the first that isn’t in, or that can’t be read', () => {
      const first = { items: [{ postId: 'p0' }], last: undefined };
      expect(readPages(asks.asks, { 0: answer('p0') })).toEqual({ ...first, refused: null });
      const error = new Error('timed out');
      expect(readPages(asks.asks, { 0: answer('p0'), 1: error })).toEqual({
        ...first,
        refused: { ask: asks.asks[1], error, split: null },
      });
      const split = answer('p1', { pageStatus: 'SplitRequired' });
      expect(readPages(asks.asks, { 0: answer('p0'), 1: split })).toEqual({
        ...first,
        refused: { ask: asks.asks[1], error: null, split: null },
      });
      const cut = answer('p1', { pageStatus: 'SplitRequired', splitCursor: 'm' });
      expect(readPages(asks.asks, { 0: answer('p0'), 1: cut }).refused?.split).toEqual({
        at: 'm',
        end: 'a',
      });
    });

    it('knows a place in a list that’s gone', () => {
      expect(lostItsPlace(new Error('InvalidCursor: gone'))).toBe(true);
      // As production says it, with the message taken out.
      const redacted = (data: unknown) => Object.assign(new Error('Server Error'), { data });
      const system = { isConvexSystemError: true, paginationError: 'InvalidCursor' };
      expect(lostItsPlace(redacted(system))).toBe(true);
      expect(lostItsPlace(redacted({ ...system, paginationError: 'Other' }))).toBe(false);
      expect(lostItsPlace(redacted({ paginationError: 'InvalidCursor' }))).toBe(false);
      expect(lostItsPlace(redacted('InvalidCursor'))).toBe(false);
      expect(lostItsPlace(redacted(null))).toBe(false);
      expect(lostItsPlace(new Error('timed out'))).toBe(false);
      expect(lostItsPlace(null)).toBe(false);
    });
  });
});
