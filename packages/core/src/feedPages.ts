/**
 * Pages of Latest that fit (D705). A card reads every report of its post, with its lake, its photos and its
 * hazards, and one read may take only so long and so much. So a page is twenty posts only while they're
 * ordinary ones: the server sends back one that holds too much, and a page that still can't be read is asked
 * for again at half the size, down to one post, which then comes with its name and its link alone.
 *
 * All of it but the asking itself is here, so the web and the phone app do the same (`usePagesThatFit` in each).
 */

/**
 * What a report's card costs to read besides its photos, at the most: itself, its lake, its bay's outline, its
 * lake's clock, its track, its launch, its two tallies, two ranges of its author's hazards, and under a filter
 * its bay's name and its weather.
 */
const REPORT_READS = 12;

/**
 * The most a page's cards may cost, in reads. Twenty posts of a report and a few photos come to 300. Three posts of
 * twenty reports with every photo they may have come to just under this. Nine of those are where one read runs out
 * of lookups (4,096), and where each report has a long track too, five can be more than its second.
 */
export const FEED_PAGE_MAX_READS = 1_700;

/** What a post's card costs to read, known from the post alone. */
export function postCardReads(post: {
  reportIds: readonly unknown[];
  photoIds: readonly unknown[];
}): number {
  return REPORT_READS * post.reportIds.length + post.photoIds.length;
}

/** How many of these posts, from the first, one read should build cards for. Never none. */
export function postsThatFit(
  posts: readonly { reportIds: readonly unknown[]; photoIds: readonly unknown[] }[],
): number {
  let reads = 0;
  for (const [i, post] of posts.entries()) {
    reads += postCardReads(post);
    if (reads > FEED_PAGE_MAX_READS) return Math.max(1, i);
  }
  return posts.length;
}

// ── Asking ──────────────────────────────────────────────────────────────────────────────────────

/** One page of a list, as asked for. */
export interface PageAsk {
  /** This ask's own number: no two are alike, so asking again is a new read. */
  id: number;
  cursor: string | null;
  numItems: number;
  /** One post, without what's in it: what's asked for once the post alone couldn't be read. */
  plain?: true;
  /** The post a reader asked to have tried again, whole. */
  again?: string;
}

/** The pages asked for, in order, and whether the last was given up on. */
export interface PageAsks {
  asks: readonly PageAsk[];
  gaveUp: boolean;
}

export const firstAsk = (id: number, numItems: number): PageAsks => ({
  asks: [{ id, cursor: null, numItems }],
  gaveUp: false,
});

/**
 * After a page couldn't be read: the same place asked for again at half the size, then one post without
 * what's in it, then no more. Every step is smaller than the last, so it ends. The pages after a shorter one
 * go: they started where the longer one ended, and are reached again by the usual way. One post ends in the
 * same place with or without what's in it, so what came after it stays.
 */
export function askSmaller(state: PageAsks, refused: number, id: number): PageAsks {
  const at = state.asks.findIndex((ask) => ask.id === refused);
  const ask = state.asks[at];
  if (ask === undefined) return state;
  if (ask.plain === true) return { asks: state.asks.slice(0, at + 1), gaveUp: true };
  const { cursor, numItems } = ask;
  return {
    asks: [
      ...state.asks.slice(0, at),
      ...(numItems > 1
        ? [{ id, cursor, numItems: Math.floor(numItems / 2) }]
        : [{ id, cursor, numItems: 1, plain: true as const }, ...state.asks.slice(at + 1)]),
    ],
    gaveUp: false,
  };
}

/**
 * The next page, when the reader asks for more. After a page that had to be cut down it's at most twice
 * what worked, so a run of very large posts isn't asked for at full size each time. After one that was
 * given up on, that one again.
 */
export function askMore(state: PageAsks, cursor: string, numItems: number, id: number): PageAsks {
  const last = state.asks[state.asks.length - 1];
  if (last === undefined) return firstAsk(id, numItems);
  if (state.gaveUp) {
    return {
      asks: [...state.asks.slice(0, -1), { id, cursor: last.cursor, numItems: 1 }],
      gaveUp: false,
    };
  }
  const next = { id, cursor, numItems: Math.min(numItems, last.numItems * 2) };
  return { asks: [...state.asks, next], gaveUp: false };
}

/** A post that came without what's in it, asked for whole again, in its own place: what's after it stays. */
export function askAgain(state: PageAsks, plain: number, postId: string, id: number): PageAsks {
  return {
    ...state,
    asks: state.asks.map((ask) =>
      ask.id === plain && ask.plain === true
        ? { id, cursor: ask.cursor, numItems: 1, again: postId }
        : ask,
    ),
  };
}

// ── What came back ──────────────────────────────────────────────────────────────────────────────

/** One page as the server answers it, of what this reads. */
export interface PageAnswer {
  page: unknown[];
  isDone: boolean;
  continueCursor: string;
  pageStatus?: string | null;
}
/** By the ask's number. Nothing yet, or what went wrong. */
export type PageAnswers = Readonly<Record<string, PageAnswer | Error | undefined>>;

export interface PagesRead {
  items: unknown[];
  /** The last page, once every page asked for is in. */
  last: PageAnswer | undefined;
  /** The first that can't be read as it was asked for. With no error, the server sent it back to be split. */
  refused: { ask: PageAsk; error: Error | null } | null;
}

/** The pages that are in, in order, up to the first that isn't. */
export function readPages(asks: readonly PageAsk[], answers: PageAnswers): PagesRead {
  const items: unknown[] = [];
  let last: PageAnswer | undefined;
  for (const ask of asks) {
    const answer = answers[String(ask.id)];
    if (answer === undefined) return { items, last: undefined, refused: null };
    const error = answer instanceof Error ? answer : null;
    if (answer instanceof Error || answer.pageStatus === 'SplitRequired')
      return { items, last: undefined, refused: { ask, error } };
    items.push(...answer.page);
    last = answer;
  }
  return { items, last, refused: null };
}

/** The ask that got this post without what's in it, if one did. */
export const plainAskOf = (
  asks: readonly PageAsk[],
  answers: PageAnswers,
  postId: string,
): PageAsk | undefined =>
  asks.find((ask) => {
    const answer = ask.plain === true ? answers[String(ask.id)] : undefined;
    return (
      answer !== undefined &&
      !(answer instanceof Error) &&
      answer.page.some((post) => (post as { postId?: unknown }).postId === postId)
    );
  });

/** A cursor that's no longer good is a place in a list that's changed: from the top again, as Convex's own does. */
export const lostItsPlace = (error: Error | null): boolean =>
  error?.message.includes('InvalidCursor') === true;

// ── The words ───────────────────────────────────────────────────────────────────────────────────

/** What the card of a post that came without its reports says (D705): that its warnings aren't showing, never that there are none. */
export const POST_NOT_LOADED_WORDS =
  'This one didn’t load here, so any warnings in it aren’t showing. Open it to read it.';
/** Its way to ask again, and what a try that did no better says. */
export const POST_TRY_AGAIN = 'Try again';
export const POST_STILL_NOT_LOADED = 'That one still didn’t load. You can open it to read it.';
