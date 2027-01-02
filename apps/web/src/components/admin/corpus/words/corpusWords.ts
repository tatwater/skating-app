import {
  CORPUS_DECISION_WORDS,
  type CORPUS_NOT_RECORDED,
  type CorpusPassLaneTab,
  type CorpusPlaceNameTab,
  type CorpusTaskFacet,
  type CorpusTaskLane,
  PASS_NAME,
  type PassLane,
} from '@skating/core';

/**
 * **Every word the Corpus task frame says that no board supplied**, in one module for the copy pass
 * (the boards' own words — the lanes' names, the tabs, *Open in Body →* — are here too, so the
 * frame reads one place). A handler's words are its own (`handlers/<Lane>/`).
 *
 * Nothing here says or implies anything about the ice (D3): a task is a question about the record —
 * which name a body displays, which class it carries — never about conditions.
 */

// ── The lanes (the boards' words) ───────────────────────────────────────────────────────────────────

/** The sidebar group the task lanes sit in. */
export const TASKS_GROUP = 'Tasks';
/**
 * The Pre-Season Pass's group (D301, B01-7d): its three lanes sit under its own kicker — the bracketed
 * card while it waits on a person, the collapsed line at the sidebar's foot once done (D302, amended).
 */
export const PASS_GROUP = PASS_NAME;

/** Each lane's name: the sidebar's, the page word's, the inspector's kicker. */
export const LANE_LABELS: Record<CorpusTaskLane, string> = {
  duplicates: 'Duplicates',
  nameConflicts: 'Name conflicts',
  classConflicts: 'Class conflicts',
  orphanBays: 'Orphan bays',
  chordRefits: 'Chord re-fits',
  placeNames: 'Place names',
  recurrence: 'Recurrence',
  promotion: 'Promotion candidates',
  knownFeatures: 'Known features',
};

/** One task of the lane, the inspector head's kicker ("Name conflict"). */
export const TASK_HEAD: Record<CorpusTaskLane, string> = {
  duplicates: 'Pair',
  nameConflicts: 'Name conflict',
  classConflicts: 'Class conflict',
  orphanBays: 'Orphan bay',
  chordRefits: 'Chord re-fit',
  placeNames: 'Place name',
  // B01-7d's (invented, for the copy pass).
  recurrence: 'Pattern',
  promotion: 'Promotion candidate',
  knownFeatures: 'Known feature',
};

/** The kicker beside the page word: "412 bodies" (every task is on one body). */
export const bodiesCount = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'body' : 'bodies'}`;

/** Duplicates' kicker: "295 pairs" — a task is a pair of bodies, a group its pairs (invented). */
export const pairsCount = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'pair' : 'pairs'}`;

/** Orphan bays' kicker: "61 bays" (the board's). */
export const baysCount = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'bay' : 'bays'}`;

/**
 * Chord re-fits' kicker: "7 waiting" — the board's *7 waiting for a moderator*, shortened to the other
 * lanes' count-and-noun length so it isn't cut at the list's width (the lane's tabs need the room).
 */
export const waitingCount = (n: number) => `${n.toLocaleString('en-US')} waiting`;

/** Place names' kicker: "238 names" (invented, for the copy pass: the board's is *From the community's emails*). */
export const namesCount = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'name' : 'names'}`;

/** Recurrence's kicker: "7 patterns" (invented: the board's is *The last 4 winters · Computed 2 Jul*). */
export const patternsCount = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'pattern' : 'patterns'}`;

/** Promotion candidates' kicker: "3 pins" (invented: the board's is *From winter 2025–26*). */
export const pinsCount = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'pin' : 'pins'}`;

/** Known features' kicker: the board's *12 on 11 bodies*; *12 on the map* when the bodies aren't read. */
export const onTheMapCount = (n: number, bodies?: number) =>
  bodies === undefined
    ? `${n.toLocaleString('en-US')} on the map`
    : `${n.toLocaleString('en-US')} on ${bodies.toLocaleString('en-US')} ${bodies === 1 ? 'body' : 'bodies'}`;

/**
 * Each lane's kicker beside its page word: what one of its tasks counts as (Known features' with
 * the bodies its features sit on, *12 on 11 bodies*).
 */
export const LANE_COUNT: Record<CorpusTaskLane, (n: number, bodies?: number) => string> = {
  duplicates: pairsCount,
  nameConflicts: bodiesCount,
  classConflicts: bodiesCount,
  orphanBays: baysCount,
  chordRefits: waitingCount,
  placeNames: namesCount,
  recurrence: patternsCount,
  promotion: pinsCount,
  knownFeatures: onTheMapCount,
};

/**
 * Each lane's facet tabs, the boards' words, in core's order after *All*. `notRecorded` has no
 * tab: a task whose facts aren't stored reads under *All* only.
 */
export const TAB_LABELS: {
  [L in CorpusTaskLane]: Record<Exclude<CorpusTaskFacet<L>, typeof CORPUS_NOT_RECORDED>, string>;
} = {
  duplicates: {
    nearCertain: 'Near certain',
    suspected: 'Suspected',
    catalogTwice: 'Catalog twice',
  },
  nameConflicts: { different: 'Different', oneLetter: 'One letter', qualifier: 'Qualifier' },
  classConflicts: { wetlandOrLake: 'Wetland or lake', otherPairs: 'Other pairs' },
  orphanBays: { partlyInside: 'Partly inside', outsideEverything: 'Outside everything' },
  chordRefits: { heldBack: 'Re-fit held back', appliedUnseen: 'Re-fit applied unseen' },
  // Place names has no facets: its tabs are its rows' statuses (`PLACE_NAME_TAB_LABELS`).
  placeNames: {},
  // Every open pattern is seen in two or more winters: the lane's first tab (`PASS_FIRST_TAB`).
  recurrence: { twoOrMore: '2 or more winters' },
  promotion: {},
  knownFeatures: {},
};

/**
 * **The pass lanes' first tab** (boards 4.8–4.10): Recurrence's open tasks, *2 or more winters*;
 * Promotion candidates' *To decide*; Known features' *On the map*.
 */
export const PASS_FIRST_TAB: Record<PassLane, string> = {
  recurrence: '2 or more winters',
  promotion: 'To decide',
  knownFeatures: 'On the map',
};

/**
 * **The pass lanes' tabs after the first** (boards 4.8–4.10; B01-7d): Recurrence's read-only tabs
 * (GR40), Promotion candidates' decided tabs, Known features' *Demoted*. None is a facet.
 */
export const PASS_TAB_LABELS: { [L in PassLane]: Record<CorpusPassLaneTab<L>, string> } = {
  recurrence: {
    oneWinter: '1 winter',
    suppressed: 'Suppressed',
    promoted: 'Promoted',
    stale: 'Stale',
  },
  promotion: { promoted: 'Promoted', leftHidden: 'Left hidden' },
  knownFeatures: { demoted: 'Demoted' },
};

/**
 * Place names' tabs (board 4.7): its rows' statuses, *Open* first in *All*'s place, then *Placed* and
 * *Dismissed* — no decided tail under the open list.
 */
export const PLACE_NAME_TAB_LABELS: Record<CorpusPlaceNameTab, string> = {
  open: 'Open',
  placed: 'Placed',
  dismissed: 'Dismissed',
};

/** "2,263", "0.4" — acres as the list's column writes them: a tenth under ten, whole above. */
export function acresFigure(acres: number): string {
  const n = acres < 10 ? Math.round(acres * 10) / 10 : Math.round(acres);
  return n.toLocaleString('en-US');
}

/** "2,263 ac", "0.4 ac" — an area as the boards write it, from the server's acres. */
export function acresText(acres: number): string {
  return `${acresFigure(acres)} ac`;
}

/**
 * The line under each lane's page word, where the board draws one (4.3's): what the lane is, said
 * plainly, since navigation carries no tooltips. `null`: the board draws none.
 */
export const LANE_WHAT: Record<CorpusTaskLane, string | null> = {
  duplicates: null,
  nameConflicts: null,
  classConflicts: 'The catalogs disagree on the kind of water',
  orphanBays: null,
  chordRefits: null,
  placeNames: 'From the community’s emails',
  // B01-7d's (invented, for the copy pass; D3: what was reported, never what forms).
  recurrence: 'What was reported in the same place in more than one winter',
  promotion: 'Last winter’s pins, one at a time',
  knownFeatures: 'Drawn every winter until someone demotes it',
};

/** The search's hint in each lane (the boards' words: names are found by either). */
export const SEARCH_HINT: Record<CorpusTaskLane, string> = {
  duplicates: 'Find a body by name, id or external id',
  nameConflicts: 'Find a body by either name',
  classConflicts: 'Find a body by name, id or external id',
  orphanBays: 'Find a bay by name, id or external id',
  // A re-fit is found by its bay's own names (its task's search text, GR18) or its lake's id: a
  // lake's name isn't in it, so the hint doesn't offer one.
  chordRefits: 'Find a bay by name, or its lake by id',
  placeNames: 'Find a name or a spelling',
  recurrence: 'Find a lake by name, id or external id',
  promotion: 'Find a lake by name, id or external id',
  knownFeatures: 'Find a lake by name',
};
/** The search field's accessible name. */
export const SEARCH_LABEL = 'Find a body';

/**
 * The list's column heads, per lane, in its column set's order (the boards'; the order column is the
 * server's, unsorted). Duplicates' are 4.1's first four at its 448 — the pill's (no head, as the
 * board), *Pair* (the board's *Group*: a task is a pair), *Overlap*, *Acres*; what differs and the
 * reports share a line under the pair.
 */
export const COLUMN_HEADS: Record<CorpusTaskLane, readonly string[]> = {
  duplicates: ['', 'Pair', 'Overlap', 'Acres'],
  nameConflicts: ['Shown / the other', 'Kind', 'Acres'],
  classConflicts: ['Body', 'The catalogs say', 'Acres'],
  orphanBays: ['Bay', 'Held most by', 'Acres'],
  // 4.6 draws no heads: the thumbnail's none, then quiet words (invented). 4.7's, in its order.
  chordRefits: ['', 'Bay', 'Age'],
  placeNames: ['Name', 'Mentions', 'Lake'],
  // B01-7d's: 4.8's *Pattern* and *Seen* on a narrow list (its winters ride in each row's strip; the
  // wide table's heads are `WIDE_COLUMN_HEADS`); 4.9's
  // cards draw no head; 4.10 draws cards, no heads: the thumbnail's none, then a quiet word (S9's;
  // invented).
  recurrence: ['Pattern', 'Seen'],
  promotion: [''],
  knownFeatures: ['', 'Feature'],
};

/**
 * The heads of a lane's wide table, where its list is wide enough (Recurrence in the library's
 * layout, board 4.8's own: *Pattern*, a head a winter — the winters' words are core's — *Seen* and
 * *First reported*).
 */
export const WIDE_COLUMN_HEADS = {
  recurrence: { pattern: 'Pattern', seen: 'Seen', first: 'First reported' },
} as const;

/** The heads row's name, where a head sorts the list (Place names' *Mentions*). */
export const SORT_HEADS = (lane: string) => `${lane} · Sort`;

/** The end tab under every open row: "All 412". */
export const allOf = (n: number) => `All ${n.toLocaleString('en-US')}`;
/** Where a list stopped at the search's bound: more may match (the Inbox's words). */
export const MORE_TO_READ = 'More to read';
/**
 * Where a search stopped at its bound with no next page to read: only a narrower search finds the
 * rest. Invented, for the copy pass.
 */
export const SEARCH_CAPPED = 'More may match: narrow the search';
/** The next page, on its way (the Inbox's words). */
export const LOADING_MORE = 'Loading more';

/** Inbox Zero's Corpus line: "552 open tasks", "Nothing open". */
export const openTasks = (n: number) =>
  n === 0 ? 'Nothing open' : `${n.toLocaleString('en-US')} open ${n === 1 ? 'task' : 'tasks'}`;

/** The tab over every open task of the lane. */
export const TAB_ALL = 'All';
/** The lane's decided tasks, newest first. */
export const TAB_DECIDED = 'Decided';

// ── The list ──────────────────────────────────────────────────────────────────────────────────────────────

export const LANES_LABEL = 'Lanes';
export const LIST_LABEL = 'List';
export const INSPECTOR_LABEL = 'Task';
export const NOTHING_OPEN = 'Nothing open';
export const NOTHING_DECIDED = 'Nothing decided yet';
export const NOTHING_MATCHES = 'Nothing matches';
/**
 * A Pre-Season Pass lane's open list before this season's pass has opened (B01-7d): the truth — the
 * pass hasn't asked anything yet — never an empty list that could read as nothing to report.
 */
export const PASS_NOT_OPENED = 'This season’s Pre-Season Pass hasn’t opened';
/** Known features' first tab, empty: the record, never the ice (D3). */
export const NO_FEATURE_ON_MAP = 'No known feature on the map';
/**
 * A pass lane's tab after the first, empty (B01-7d): what it holds none of — those tabs aren't
 * decisions waiting, so *Nothing decided yet* would misname them. Never a word about the ice (D3).
 */
export const PASS_TAB_EMPTY: { [L in PassLane]: Record<CorpusPassLaneTab<L>, string> } = {
  recurrence: {
    oneWinter: 'No pattern reported in one winter only',
    suppressed: 'No pattern suppressed',
    promoted: 'No pattern promoted',
    stale: 'No stale pattern',
  },
  promotion: { promoted: 'No pin promoted', leftHidden: 'No pin left hidden' },
  knownFeatures: { demoted: 'No known feature demoted' },
};
export const DECIDED_THIS_WEEK = 'Decided lately';
export const LIST_FAILED = 'The list couldn’t be read';
export const TAIL_FAILED = 'The decided tasks couldn’t be read';
export const READ_MORE = 'Read on';
export const COUNTS_FAILED = 'Counts couldn’t be read';
export const BACK_TO_LIST = 'Back to the list';
/** The server is still filing its stored tasks (the backfill): the list may lack some. */
export const LIST_PENDING = 'Still filing the corpus’s tasks: some may be missing.';
/** A class conflict whose catalogs' claims aren't stored yet. */
export const NOT_RECORDED = 'Not recorded';

// ── The inspector ─────────────────────────────────────────────────────────────────────────────────────

export const NOTHING_SELECTED = 'Nothing open: pick a task from the list.';
export const ITEM_FAILED = 'This task couldn’t be read';
export const NO_SUCH_TASK = 'No such task';
export const NO_SUCH_TASK_BODY =
  'Nothing here by that link: the task may have left the lane when its question went away.';
export const ITEM_PENDING = 'Not yet';
export const ITEM_PENDING_BODY =
  'The corpus’s tasks are still being filed. This one may be there once they are.';
/** The pane head's link to the body's console. The link's own face draws its arrow. */
export const OPEN_IN_BODY = 'Open in Body';
/** The lock's link to the body's history. */
export const HISTORY = 'History →';
/** A decider whose profile is gone. */
export const DECIDER_GONE = 'someone no longer here';

/**
 * What each decision is called on the lock's line ("Decided by … · 14:42 · renamed"): core's one map
 * (`CORPUS_DECISION_WORDS`), which the server's lock sentence reads too, so a toast and the lock word a
 * decision alike and no raw token reaches a screen.
 */
export const DECISION_WORDS = CORPUS_DECISION_WORDS;

// The placeholder's facts (a lane whose handler hasn't landed).
export const FACT_LANE = 'Lane';
export const FACT_FILED = 'Filed';
export const FACT_BODY = 'Body';
export const FACT_WHERE = 'Where';
export const FACT_CLASS = 'Class';
export const FACT_ACRES = 'Acres';
export const FACT_NAMES = 'Names';
export const FACT_CLAIMS = 'Catalogs';
// B01-7c's: a re-fit's bay, and a place name's facts (it has no body).
export const FACT_BAY = 'Bay';
export const FACT_STATES = 'States';
export const FACT_MENTIONS = 'Emails';
export const FACT_LAKE = 'Lake';
/** "12 emails", "1 email": how many of the community's emails name a place (invented). */
export const mentionsText = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'email' : 'emails'}`;
/** The placeholder's one line: this lane decides nowhere else yet, so the body's console is the way. */
export const PLACEHOLDER_LINE =
  'This lane’s decisions aren’t drawn here yet. The body’s console holds its record.';
/** A place name's placeholder line: it has no body, so no console to send you to (invented). */
export const PLACEHOLDER_NAME_LINE = 'This lane’s decisions aren’t drawn here yet.';
// B01-7d's: a known feature's and a pattern's (no task; invented, for the copy pass).
export const FACT_TYPE = 'Type';
export const FACT_FAMILY = 'Family';
export const FACT_WINTERS = 'Winters';
export const FACT_PINS = 'Pins';
export const FACT_STATE = 'State';
/** "Seen 3 of 4 winters": what a pattern's record says, never what will form (D3). */
export const wintersSeen = (seen: number, window: number) => `Seen ${seen} of ${window} winters`;
/** A known feature on the map, or taken off it (never a word about the ice). */
export const FEATURE_ON_MAP = 'On the map';
export const FEATURE_DEMOTED = 'Demoted';
