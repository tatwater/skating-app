/**
 * **Which lakes a search shows, and in what order** (`waterBodies.searchByName`, behind every search
 * box). Pure: the server reads candidates from its search indexes, which find a row by any word it
 * shares with what was typed, and {@link rankLakes} says which of them were meant.
 *
 * What's typed is a name ("Silver Lake"), a name with where it is, either way round ("Silver Lake
 * Barnard", "NH Pleasant Lake", "Long Pond Kennebec County"), or a town ("Barnard"). Nobody marks
 * which part is which, so every split of the words is tried against each lake's names, towns,
 * counties and states.
 */

import { STATE_NAMES, typedStateNames } from './lakeCaption';

/** One lake or bay a search index offered, as the ranking reads it. */
export interface LakeCandidate<T> {
  readonly hit: T;
  /** The shown name first, then every other it goes by. */
  readonly names: readonly string[];
  readonly states: readonly string[];
  /** The towns it's in; empty with `townsKnown` false where nobody has worked them out yet. */
  readonly towns: readonly string[];
  /** Whether `towns` is the answer. When it isn't, a town that was typed is neither proven nor ruled out. */
  readonly townsKnown: boolean;
  /**
   * The counties it's in, as they're stored ("Kennebec County"). A county is a place beside a name
   * ("Long Pond Kennebec") and never a search of its own: it holds hundreds of lakes.
   */
  readonly counties?: readonly string[];
  /**
   * False where `counties` isn't the answer, because they aren't on file. Once some lake is found by
   * a county that was typed, such a lake isn't ruled out by its towns: it may be in that county.
   */
  readonly countiesKnown?: boolean;
  readonly areaSqM?: number | undefined;
  /** A dormant lake. */
  readonly inactive?: boolean;
  /** A named bay, not a lake. */
  readonly bay?: boolean;
  /** Only a read of the places offered it: where nothing matches, it's in the right state and no more. */
  readonly placeOnly?: boolean;
}

/**
 * How closely a candidate matches what was typed, closest first.
 *
 * A town typed whole beats a name that only holds the word: "Barnard" is asked by someone who wants
 * the lakes in Barnard, before a Barnard Pond two states away. Half typed it proves little ("Mil" is
 * Milton, and Mill Pond), so then the names lead.
 */
const TIER = {
  /** The whole name. */
  exact: 0,
  /** In the town typed, and named for it. */
  townNamed: 1,
  /** In the town typed. */
  inTown: 2,
  /** The name holds what was typed. */
  named: 3,
  /** The whole name, and where it is. */
  placedExact: 4,
  /** Part of the name, and where it is. */
  placed: 5,
  /** In a town that starts with what was typed. */
  nearTown: 6,
  /** The name, with a place that can't be checked, because its towns aren't known. */
  unplacedExact: 7,
  unplaced: 8,
  /** The name, with a place it isn't in. */
  elsewhereExact: 9,
  elsewhere: 10,
  /** The index's guess: a word in common. */
  guess: 11,
} as const;

/** What nearly every name ends or starts with, and so what says least about which lake is meant. */
const WATER_WORDS: ReadonlySet<string> = new Set([
  'lake',
  'lakes',
  'pond',
  'ponds',
  'reservoir',
  'flowage',
  'river',
  'stream',
  'brook',
  'creek',
  'bay',
  'cove',
  'harbor',
  'sea',
  'marsh',
  'swamp',
  'bog',
]);
const isWaterWord = (word: string) => WATER_WORDS.has(word);
/** A water word, whole or still being typed: "po" on its way to "pond". */
const startsWaterWord = (word: string) => [...WATER_WORDS].some((water) => water.startsWith(word));

/** "Joe's" is one word, and "Joes" as most people type it. Nobody's words are split by an *s*. */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/['’](?=s(?![\p{L}\p{N}]))/gu, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');

/**
 * The words names are written with short and in full. Most of ours have them in full ("Saint Regis",
 * "Mount Hope") and most towns' don't ("St. Johnsbury"), and people type either for both.
 */
const IN_FULL: ReadonlyMap<string, string> = new Map([
  ['st', 'saint'],
  ['mt', 'mount'],
  ['ft', 'fort'],
]);
const inFull = (word: string): string => IN_FULL.get(word) ?? word;
/** A text's words, every short one in full: how two whole names are compared. */
const fullText = (words: readonly string[]): string => words.map(inFull).join(' ');

/** A name as it's compared with another, whichever way each was written: "St. Regis" is "saint regis". */
export const nameInFull = (name: string): string => fullText(wordsOf(name));

const SHORT: ReadonlyMap<string, string> = new Map(
  [...IN_FULL].map(([short, full]) => [full, short]),
);
/** Convex reads this many words of a search, and drops the rest. */
const MAX_SEARCH_WORDS = 16;

/**
 * **What to ask a search index for, from what was typed** (D712): the same words, and in front of them
 * the other way of writing each one that has two. "Ft Pond" asks for "fort ft pond", and "Fort Pond"
 * for "ft fort pond".
 *
 * An index knows nothing of short words. "Ft" finds no "Fort", so "Ft Pond" came back as a page of every
 * other pond, and the ranking can only order what it's given. Both spellings are asked in the one read, so
 * it costs nothing more.
 *
 * They go in front because the index takes the last word as one still being typed. A last "st" is left
 * alone for the same reason: it may be on its way to Stowe. Past {@link MAX_SEARCH_WORDS} nothing is
 * added, since it would push out a word that was typed.
 */
export function inBothSpellings(text: string): string {
  const words: string[] = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const typing = /[\p{L}\p{N}]$/u.test(text) ? words.length - 1 : -1;
  const others = new Set<string>();
  words.forEach((word, i) => {
    const other = IN_FULL.get(word) ?? SHORT.get(word);
    if (other === undefined || words.includes(other) || (word === 'st' && i === typing)) return;
    if (words.length + others.size < MAX_SEARCH_WORDS) others.add(other);
  });
  return [...others, text].join(' ');
}

/** Whether a typed word starts a word, or is it written short: "st" starts Stone, and is Saint. */
const starts = (typed: string, word: string): boolean =>
  word.startsWith(typed) || inFull(word).startsWith(typed) || inFull(word) === inFull(typed);

/** Whether there are typed words, and each starts one of `words`. */
function startsEach(typed: readonly string[], words: readonly string[]): boolean {
  return typed.length > 0 && typed.every((t) => words.some((w) => starts(t, w)));
}

/** One way of reading what was typed as a name and a place, the place after the name or before it. */
interface Split {
  readonly named: readonly string[];
  readonly place: readonly string[];
  /** The name ends what was typed, so its last word may still be being typed. */
  readonly nameLast: boolean;
}

/** What was typed, read once for every candidate. */
interface Typed {
  readonly text: string;
  readonly words: readonly string[];
  readonly splits: readonly Split[];
  /**
   * The states it starts or ends with, typed whole beside something else ({@link statesIn}). None
   * when a state is all of it: "Maine" alone may as well be the town of that name.
   */
  readonly states: readonly string[];
}

function readTyped(term: string): Typed {
  const words = wordsOf(term);
  const splits: Split[] = [];
  for (let cut = 1; cut < words.length; cut++) {
    const front = words.slice(0, cut);
    const back = words.slice(cut);
    splits.push({ named: front, place: back, nameLast: false });
    splits.push({ named: back, place: front, nameLast: true });
  }
  const all = words.join(' ');
  const states = statesIn(words).filter((code) =>
    typedStateNames([code]).every((state) => state.toLowerCase() !== all),
  );
  return { text: term.trim().toLowerCase(), words, splits, states };
}

/**
 * Whether a state typed whole is one the lake isn't in. It is that state, and the start of nothing
 * else: "MA" is not Maine, whose name it starts, nor a town, a county or a name that starts so in
 * another state.
 */
function inAnotherState(states: readonly string[], where: Pick<Where, 'states'>): boolean {
  return (
    states.length > 0 && where.states.length > 0 && !states.some((s) => where.states.includes(s))
  );
}

/** The states a run of words starts or ends with, typed whole: "NH", "New Hampshire". */
function statesIn(words: readonly string[]): string[] {
  const text = ` ${words.join(' ')} `;
  return Object.entries(STATE_NAMES)
    .filter(([code, name]) =>
      [code, name].some((typed) => {
        const state = ` ${typed.toLowerCase()} `;
        return text.startsWith(state) || text.endsWith(state);
      }),
    )
    .map(([code]) => code);
}

/**
 * How closely one name matches the words: `exact`; `named`, it holds the text, or a word starting
 * with each typed word in any order (*morey lake* is Lake Morey); `null`, it doesn't.
 */
function nameMatch(name: string, text: string, words: readonly string[]): 'exact' | 'named' | null {
  const own = name.toLowerCase();
  const its = wordsOf(own);
  if (own === text || (words.length > 0 && fullText(its) === fullText(words))) return 'exact';
  if (own.includes(text)) return 'named';
  // More words than the name has say something more: "York Pond York" is the York Pond in York.
  return words.length <= its.length && startsEach(words, its) ? 'named' : null;
}

/**
 * How closely a name matches part of what was typed, whatever the rest turns out to be: `exact`, it's
 * all of the name; `named`, some of it. Stricter than {@link nameMatch}, since the rest is unproven: a
 * typed word is a whole word of the name, unless it's still being typed, and a word like "lake" in
 * common is no match.
 */
function partMatch(own: readonly string[], split: Split): 'exact' | 'named' | null {
  const { named, place, nameLast } = split;
  const typedWater = named.some(isWaterWord);
  // "Pleasant" of "Pleasant Lake" isn't a name with the place "Lake" after it.
  if (!typedWater && place.some(isWaterWord)) return null;
  const is = (typed: string, i: number, word: string) =>
    inFull(word) === inFull(typed) || (nameLast && i === named.length - 1 && starts(typed, word));
  if (!named.every((t, i) => own.some((w) => is(t, i, w)))) return null;
  if (!own.some((w) => !isWaterWord(w) && named.some((t, i) => is(t, i, w)))) return null;
  const all = own.every(
    (w) => named.some((t, i) => is(t, i, w)) || (!typedWater && isWaterWord(w)),
  );
  return all ? 'exact' : 'named';
}

/** Where a candidate is. */
type Where = Pick<
  LakeCandidate<unknown>,
  'states' | 'towns' | 'townsKnown' | 'counties' | 'countiesKnown'
>;

/** Whether the words typed beside a name (`place`) are where a lake is, and `named` is a name at all. */
type Placed = (place: readonly string[], named: readonly string[]) => boolean;

/** What every county's name ends in: typed or not, it says nothing about which. */
const COUNTY_WORD = 'county';

/**
 * How a lake's place is typed: by its towns and states, and by those or its counties.
 *
 * A county is typed by its name, with "county" or its state beside it or not: "Kennebec", "Kennebec
 * County", "Kennebec ME". At least one word has to start the county's own name, so "Long Pond Co",
 * on its way to Colchester, isn't every Long Pond that has a county.
 *
 * What's beside the county has to be a name. More of the county's own words, "county" or its state
 * are the county again, and a county alone is no search: "Kennebec ME" would be every lake there
 * with "me" in its name, and "St Lawrence" every one with "st". Nor is a word for water a name:
 * "Lincoln Pond" is not the ponds of Lincoln County, and "Grand Lake" is not Lake Champlain for
 * lying in Grand Isle County. A town's few ponds are listed so; a county's hundreds are not.
 */
function placedBy(where: Where): { town: Placed; county: Placed | null; any: Placed } {
  const state = wordsOf(typedStateNames(where.states).join(' '));
  const sure = [...wordsOf(where.towns.join(' ')), ...state];
  const town: Placed = (place) => startsEach(place, sure);
  const names = wordsOf((where.counties ?? []).join(' ')).filter((w) => w !== COUNTY_WORD);
  if (names.length === 0) return { town, county: null, any: town };
  const all = [...sure, ...names, COUNTY_WORD];
  const itself = [...names, COUNTY_WORD, ...state];
  const county: Placed = (place, named) =>
    place.some((t) => names.some((w) => w.startsWith(t))) &&
    startsEach(place, all) &&
    !startsEach(named, itself) &&
    !named.every(startsWaterWord);
  return { town, county, any: (place, named) => town(place, named) || county(place, named) };
}

/** A town's words without what tells it from a namesake: "Plattsburgh (city)" is typed "Plattsburgh". */
const bareTown = (town: string) => fullText(wordsOf(town.replace(/[(,].*$/, '')));

/**
 * Whether a place typed beside a name is one of the lake's towns, or its state, whole. "Lincoln" is not
 * Lincolnville, nor "York" New York: such a lake is only on the way to what was typed.
 */
function wholePlace(place: readonly string[], where: Where): boolean {
  const states = typedStateNames(where.states);
  const text = fullText(place);
  if (states.some((state) => state.toLowerCase() === text)) return true;
  return (
    startsEach(place, wordsOf([...where.towns, ...states].join(' '))) &&
    where.towns.some((town) => ` ${text} `.includes(` ${bareTown(town)} `))
  );
}

/** Whether a county typed beside a name is one of the lake's, whole: "Oxford", "Oxford County ME". */
function wholeCounty({ place, named }: Split, where: Where): boolean {
  const text = ` ${fullText(place)} `;
  return (
    placedBy(where).county?.(place, named) === true &&
    (where.counties ?? []).some((county) => {
      const name = wordsOf(county).filter((w) => w !== COUNTY_WORD);
      return name.length > 0 && text.includes(` ${fullText(name)} `);
    })
  );
}

/** Whether the words are one of its towns, their state beside them or not: "York" is, "New York" isn't. */
function isItsTown(words: readonly string[], where: Where): boolean {
  const text = fullText(withoutState(words).words);
  return where.towns.some((town) => bareTown(town) === text);
}

/** How closely one name of a lake matches what was typed, alone or with where the lake is. */
function nameTier(name: string, typed: Typed, where: Where, placed: Placed): number {
  const alone = nameMatch(name, typed.text, typed.words);
  if (alone !== null) return TIER[alone];
  const own = wordsOf(name);
  const ownText = own.join(' ');
  let best: number = TIER.guess;
  // In "Long Pond MA" the state is not Maine's, nor Madison County's; in "Franklin MA" it is not the
  // start of a name in some Franklin County.
  const away = inAnotherState(typed.states, where);
  for (const split of typed.splits) {
    const { named, place } = split;
    const otherState = away || inAnotherState(statesIn(place), where);
    // A single letter is no place yet: "Long P" is a name half typed.
    if (!otherState && !place.some((w) => w.length < 2) && placed(place, named)) {
      const match = nameMatch(ownText, named.join(' '), named);
      if (match !== null) {
        best = Math.min(best, match === 'exact' ? TIER.placedExact : TIER.placed);
        continue;
      }
    }
    const part = partMatch(own, split);
    if (part === null) continue;
    const ruledOut = where.townsKnown || otherState;
    const [whole, some] = ruledOut
      ? [TIER.elsewhereExact, TIER.elsewhere]
      : [TIER.unplacedExact, TIER.unplaced];
    best = Math.min(best, part === 'exact' ? whole : some);
  }
  return best;
}

/** Whether what was typed is a town of the lake's, its state beside it or not, and typed whole. */
function townMatch(typed: Typed, where: Where): 'whole' | 'part' | null {
  // "Winthrop MA" is not Winthrop, Maine, though "ma" starts its state's name.
  if (inAnotherState(typed.states, where)) return null;
  const state = wordsOf(typedStateNames(where.states).join(' '));
  // A state alone is most of the corpus, and says nothing about which lake.
  if (startsEach(typed.words, state) && !isItsTown(typed.words, where)) return null;
  const inIt = where.towns.filter((town) => startsEach(typed.words, [...wordsOf(town), ...state]));
  if (inIt.length === 0) return null;
  const whole = inIt.some((town) => ` ${fullText(typed.words)} `.includes(` ${bareTown(town)} `));
  return whole ? 'whole' : 'part';
}

/**
 * A candidate's tier, with two things about its county.
 *
 * - `inCounty`: the place typed is a county of the lake's, whatever else it is. The pond in the town
 *   of Oxford is in Oxford County too, and "Long Pond Oxford" may have meant either.
 * - `byCounty`: it is placed by its county alone, the place typed being no town or state of its own.
 *   Such a match comes under one placed by a town in the same tier, since "Long Pond Oxford" is
 *   asked first by someone who means the town.
 */
function tierOf(
  candidate: LakeCandidate<unknown>,
  typed: Typed,
): { tier: number; byCounty: boolean; inCounty: boolean } {
  const { town: byTown, county, any } = placedBy(candidate);
  const best = (placed: Placed) =>
    Math.min(...candidate.names.map((name) => nameTier(name, typed, candidate, placed)));
  const placed = (tier: number) => tier === TIER.placedExact || tier === TIER.placed;
  const byName = best(any);
  if (byName === TIER.exact) return { tier: byName, byCounty: false, inCounty: false };
  const town = townMatch(typed, candidate);
  if (town === 'whole') {
    const tier = byName <= TIER.placed ? TIER.townNamed : TIER.inTown;
    return { tier, byCounty: false, inCounty: false };
  }
  const inCounty = county !== null && placed(byName) && placed(best(county));
  const byCounty = inCounty && best(byTown) > byName;
  return { tier: town === 'part' ? Math.min(byName, TIER.nearTown) : byName, byCounty, inCounty };
}

/**
 * How near a candidate comes within its tier: a lake whose place was only half typed comes after both
 * kinds of match by a place typed whole ({@link wholePlace}, {@link wholeCounty}).
 */
function closenessOf(candidate: LakeCandidate<unknown>, typed: Typed, tier: number): number {
  if (tier !== TIER.placedExact && tier !== TIER.placed) return tier;
  const names = candidate.names.map((name) => wordsOf(name).join(' '));
  const matches = typed.splits
    .filter((split) => wholePlace(split.place, candidate) || wholeCounty(split, candidate))
    .flatMap(({ named }) => names.map((name) => nameMatch(name, named.join(' '), named)));
  if (matches.includes('exact')) return TIER.placedExact;
  if (matches.includes('named')) return TIER.placed;
  return TIER.placed + (tier === TIER.placedExact ? 0.1 : 0.2);
}

/** Of two equal matches the larger lake leads, an unknown area last; a guess keeps the index's order. */
function largerFirst(tier: number, a: number | undefined, b: number | undefined): number {
  return tier === TIER.guess ? 0 : (b ?? -1) - (a ?? -1);
}

/**
 * **The page, from the lakes and bays found**: at most `max`, best first.
 *
 * *Order*: the closer match first ({@link TIER}), whichever table holds it. Convex scores each index
 * on its own, so ordering by table once put *Inland Sea*, the arm of Lake Champlain, eighth under Dead
 * Sea and Billington Sea. Among equal matches: active lakes, then bays, then dormant lakes; larger
 * lakes first. So an exact match on a dormant pond still beats a guess at a live lake. Of the active
 * lakes of a tier, one placed by its county comes under those placed by a town: "Long Pond Oxford"
 * lists the pond in the town of Oxford, then the ponds of Oxford County, and a dormant one after both.
 *
 * *What's left out*:
 * - Once a lake is found in the town or state typed, a lake of the name somewhere else, and every guess.
 *   One whose towns we can't say stays, under what's proven: it may be the one meant. So does one
 *   whose counties we can't say, when it was a county that was typed.
 * - Guesses, once some lake goes by the name part of what was typed. A Broad Lake is no answer to
 *   "Silver Lake Barnard" while there are Silver Lakes to show.
 *
 * *Room*, when more was found than fits:
 * - A bay whose name matches keeps up to half the page: bays are rare and asked for by name.
 * - An active lake whose name matches is never crowded out by dormant ones. Dormant ponds matching as
 *   closely as any lake does keep up to half of what the active ones that close leave, because typing
 *   more can't narrow to them; every other dormant match waits for the active ones.
 * - A town typed whole is asked for its lakes, so there its dormant ones come before an active lake that
 *   is only named like it (D605). A town of many lakes leaves those a quarter.
 * - What's unproven takes what is left, bays up to half of the guesses.
 */
export function rankLakes<T>(
  candidates: readonly LakeCandidate<T>[],
  term: string,
  max: number,
): T[] {
  const typed = readTyped(term);
  const tiered = candidates.map((c) => ({ c, ...tierOf(c, typed) }));
  // Some lake's county was typed. One whose counties aren't on file is in none of its towns' names,
  // which no longer says it's somewhere else: it is read again as a lake whose towns aren't known.
  // A lake in a town of the county's name counts: what was typed may be the county all the same.
  const countyTyped = tiered.some((f) => f.inCounty);
  const unsure = (c: LakeCandidate<T>, tier: number) =>
    countyTyped &&
    c.townsKnown &&
    c.countiesKnown === false &&
    (tier === TIER.elsewhereExact || tier === TIER.elsewhere);
  const found = tiered
    .map(({ c, tier, byCounty }) => ({
      hit: c.hit,
      tier: unsure(c, tier) ? tierOf({ ...c, townsKnown: false }, typed).tier : tier,
      byCounty,
      bay: c.bay ?? false,
      inactive: c.inactive ?? false,
      areaSqM: c.areaSqM,
      placeOnly: c.placeOnly ?? false,
    }))
    .map((f, i) => ({
      ...f,
      closeness: closenessOf(candidates[i] as LakeCandidate<T>, typed, f.tier),
    }))
    .filter((f) => !(f.placeOnly && f.tier === TIER.guess))
    .sort(
      (a, b) =>
        a.closeness - b.closeness ||
        Number(a.inactive) - Number(b.inactive) ||
        Number(a.bay) - Number(b.bay) ||
        Number(a.byCounty) - Number(b.byCounty) ||
        (a.bay ? 0 : largerFirst(a.tier, a.areaSqM, b.areaSqM)),
    );
  type Found = (typeof found)[number];

  const proven = found.filter((f) => f.tier <= TIER.nearTown);
  const inTown = proven.some((f) => f.tier === TIER.townNamed || f.tier === TIER.inTown);
  const byNameAlone = proven.some((f) => f.tier === TIER.exact || f.tier === TIER.named);
  const placed = !byNameAlone && proven.length > 0;
  const partly = found.filter((f) => f.tier > TIER.nearTown && f.tier < TIER.guess);
  const possible = partly.filter((f) => (inTown ? false : placed ? f.tier <= TIER.unplaced : true));
  const guesses =
    inTown || placed || (!byNameAlone && partly.length > 0)
      ? []
      : found.filter((f) => f.tier === TIER.guess);

  const kept = new Set<Found>();
  const keep = (from: readonly Found[], room: number) => {
    for (const f of from.filter((x) => !kept.has(x)).slice(0, Math.max(0, room))) kept.add(f);
  };
  const left = () => max - kept.size;

  const lakes = proven.filter((f) => !f.bay);
  const active = lakes.filter((f) => !f.inactive);
  // A whole name typed with its place is as exact as a name can be, unless a name alone matched.
  const closest = byNameAlone ? TIER.exact : Math.min(...proven.map((f) => f.closeness));
  const exact = (f: Found) => f.closeness === closest;
  keep(
    proven.filter((f) => f.bay),
    Math.floor(max / 2),
  );
  keep(active.filter(exact), left());
  keep(
    lakes.filter((f) => f.inactive && exact(f)),
    Math.floor(left() / 2),
  );
  if (inTown) {
    keep(
      active.filter((f) => f.tier === TIER.named),
      Math.floor(left() / 4),
    );
    keep(
      active.filter((f) => f.tier <= TIER.inTown),
      left(),
    );
    keep(
      lakes.filter((f) => f.tier <= TIER.inTown),
      left(),
    );
  }
  keep(active, left());
  keep(proven, left());
  keep(possible, left());
  keep(
    guesses.filter((f) => f.bay),
    Math.ceil(left() / 2),
  );
  keep(guesses, left());
  return found.filter((f) => kept.has(f)).map((f) => f.hit);
}

/** The tiers of a lake whose whole name was typed, alone or with a place. */
const WHOLE_NAMES: ReadonlySet<number> = new Set([
  TIER.exact,
  TIER.placedExact,
  TIER.unplacedExact,
  TIER.elsewhereExact,
]);

/** How a lake already found matches what was typed ({@link lakeMatcher}). */
export interface LakeMatch {
  /** How closely, the closest first. Equal for two lakes told apart only by standing and size. */
  readonly closeness: number;
  /** Its whole name was typed, alone or with a place. */
  readonly whole: boolean;
  /** It shares a word with what was typed, and which one isn't known. */
  readonly guess: boolean;
}

/**
 * How each lake of a page matches what was typed, for the list that lays the page out: the ranking's own
 * reading of its names and its place, from what the page says of them.
 */
export function lakeMatcher(
  term: string,
): (lake: Where & { names: readonly string[] }) => LakeMatch {
  const typed = readTyped(term);
  return ({ names, ...where }) => {
    const candidate = { ...where, names, hit: null };
    const { tier, byCounty } = tierOf(candidate, typed);
    return {
      closeness: closenessOf(candidate, typed, tier) + (byCounty ? 0.01 : 0),
      whole: WHOLE_NAMES.has(tier),
      guess: tier === TIER.guess,
    };
  };
}

/**
 * The other name that matched what was typed, when the shown one doesn't, or only in part and less
 * closely. A guess names none: the index doesn't say which word it matched, and a wrong label is worse
 * than none.
 */
export function matchedAliasOf(
  names: readonly string[],
  where: Where,
  term: string,
): string | undefined {
  const typed = readTyped(term);
  const { any } = placedBy(where);
  const tiers = names.map((name) => ({ name, tier: nameTier(name, typed, where, any) }));
  const [shown, ...others] = tiers;
  if (shown === undefined || shown.tier <= TIER.nearTown) return undefined;
  return others.filter((o) => o.tier < shown.tier).sort((a, b) => a.tier - b.tier)[0]?.name;
}

/** What was typed without the state before or after it, and that state: the words as they are with none. */
function withoutState(typed: readonly string[]): { words: string[]; state: string | null } {
  let words = [...typed];
  let state: string | null = null;
  for (const code of statesIn(words)) {
    for (const name of typedStateNames([code]).map(wordsOf)) {
      if (words.length <= name.length) continue;
      const text = words.join(' ');
      if (text.endsWith(` ${name.join(' ')}`)) words = words.slice(0, -name.length);
      else if (text.startsWith(`${name.join(' ')} `)) words = words.slice(name.length);
      else continue;
      state = code;
    }
  }
  return { words, state };
}

/**
 * **The parts of what was typed that may be the town**, to be asked for on their own: at most two.
 *
 * A search index matches any word, best score first, and gives back so many rows. The lake meant shares
 * every word and nearly always scores high enough, but a lake in many towns has a long text and scores
 * low, and dozens of Silver Lakes can come before it. The lakes of one town are few, so asking for the
 * town alone reaches it.
 *
 * The word for the water is what tells the parts apart: "Silver Lake | Barnard", "Barnard | Lake Morey".
 * At the end of what was typed ("Barnard Silver Lake") the name has at least the word before it, and
 * at the start ("Lake Morey Fairlee") the word after it. With no such word, or nothing past a name of
 * one word, there is nothing more to ask.
 */
export function placeAsks(term: string): string[] {
  // Its state is no help here: a fifth of the corpus shares it.
  const { words } = withoutState(wordsOf(term));
  const at = words.findIndex(isWaterWord);
  if (at < 0) return [];
  const before = words.slice(0, at);
  const after = words.slice(at + 1);
  // One letter is no place yet, and starts most of them.
  if (after.length === 1 && after[0]?.length === 1) return [];
  const asks =
    before.length === 0
      ? [after.slice(1)]
      : after.length === 0
        ? [before.slice(0, -1)]
        : [after, before];
  return asks.map((ask) => ask.join(' ')).filter((ask) => ask.length > 1);
}

/** One read of the places: the words, in one state's lakes or in all of them. */
export interface PlaceRead {
  readonly text: string;
  readonly state: string | null;
}

/**
 * **What to ask the places for**: all of what was typed, then each part that may be the town
 * ({@link placeAsks}).
 *
 * - A state typed with it is where to look, and not a word to look for: a fifth of the lakes have it.
 *   Alone it asks nothing.
 * - A town whose name is in a state's is asked for in each of the other states as well. "York" is in the
 *   text of every lake in New York, so a read of all the places comes back full of them and never
 *   reaches the lakes of York, Maine.
 */
export function placeReads(term: string): PlaceRead[] {
  const { words, state } = withoutState(wordsOf(term));
  const text = words.join(' ');
  if (text === '' || STATE_WORDS.some((s) => s.names.includes(text))) return [];
  return [text, ...placeAsks(term)].flatMap((ask) => {
    if (state !== null) return [{ text: ask, state }];
    const asked = wordsOf(ask);
    const holds = (s: (typeof STATE_WORDS)[number]) => asked.every((w) => s.words.includes(w));
    const others = STATE_WORDS.some(holds) ? STATE_WORDS.filter((s) => !holds(s)) : [];
    return [{ text: ask, state: null }, ...others.map((s) => ({ text: ask, state: s.code }))];
  });
}

/** Each state as it's typed, code and name, and the words of them. */
const STATE_WORDS = Object.keys(STATE_NAMES).map((code) => {
  const names = typedStateNames([code]).map((name) => name.toLowerCase());
  return { code, names, words: wordsOf(names.join(' ')) };
});
