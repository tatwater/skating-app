/**
 * **Which lakes a search shows, and in what order** (`waterBodies.searchByName`, behind every search
 * box). Pure: the server reads candidates from its search indexes, which find a row by any word it
 * shares with what was typed, and {@link rankLakes} says which of them were meant.
 *
 * What's typed is a name ("Silver Lake"), a name with where it is, either way round ("Silver Lake
 * Barnard", "NH Pleasant Lake"), or a town ("Barnard"). Nobody marks which part is which, so every
 * split of the words is tried against each lake's names, towns and states.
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

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');

/** Whether there are typed words, and each starts one of `words`. */
function startsEach(typed: readonly string[], words: readonly string[]): boolean {
  return typed.length > 0 && typed.every((t) => words.some((w) => w.startsWith(t)));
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
  return { text: term.trim().toLowerCase(), words, splits };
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
  if (own === text) return 'exact';
  if (own.includes(text)) return 'named';
  const its = wordsOf(own);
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
    word === typed || (nameLast && i === named.length - 1 && word.startsWith(typed));
  if (!named.every((t, i) => own.some((w) => is(t, i, w)))) return null;
  if (!own.some((w) => !isWaterWord(w) && named.some((t, i) => is(t, i, w)))) return null;
  const all = own.every(
    (w) => named.some((t, i) => is(t, i, w)) || (!typedWater && isWaterWord(w)),
  );
  return all ? 'exact' : 'named';
}

/** Where a candidate is. */
type Where = Pick<LakeCandidate<unknown>, 'states' | 'towns' | 'townsKnown'>;

/** A town's words without what tells it from a namesake: "Plattsburgh (city)" is typed "Plattsburgh". */
const bareTown = (town: string) => wordsOf(town.replace(/[(,].*$/, '')).join(' ');

/**
 * Whether a place typed beside a name is one of the lake's towns, or its state, whole. "Lincoln" is not
 * Lincolnville, nor "York" New York: such a lake is only on the way to what was typed.
 */
function wholePlace(place: readonly string[], where: Where): boolean {
  const states = typedStateNames(where.states);
  const text = place.join(' ');
  if (states.some((state) => state.toLowerCase() === text)) return true;
  return (
    startsEach(place, wordsOf([...where.towns, ...states].join(' '))) &&
    where.towns.some((town) => ` ${text} `.includes(` ${bareTown(town)} `))
  );
}

/** Whether the words are one of its towns, their state beside them or not: "York" is, "New York" isn't. */
function isItsTown(words: readonly string[], where: Where): boolean {
  const text = withoutState(words).words.join(' ');
  return where.towns.some((town) => bareTown(town) === text);
}

/** How closely one name of a lake matches what was typed, alone or with where the lake is. */
function nameTier(name: string, typed: Typed, where: Where, places: readonly string[]): number {
  const alone = nameMatch(name, typed.text, typed.words);
  if (alone !== null) return TIER[alone];
  const own = wordsOf(name);
  const ownText = own.join(' ');
  let best: number = TIER.guess;
  for (const split of typed.splits) {
    const { named, place } = split;
    // A single letter is no place yet: "Long P" is a name half typed.
    if (!place.some((w) => w.length < 2) && startsEach(place, places)) {
      const match = nameMatch(ownText, named.join(' '), named);
      if (match !== null) {
        best = Math.min(best, match === 'exact' ? TIER.placedExact : TIER.placed);
        continue;
      }
    }
    const part = partMatch(own, split);
    if (part === null) continue;
    const states = statesIn(place);
    const otherState =
      states.length > 0 && where.states.length > 0 && !states.some((s) => where.states.includes(s));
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
  const state = wordsOf(typedStateNames(where.states).join(' '));
  // A state alone is most of the corpus, and says nothing about which lake.
  if (startsEach(typed.words, state) && !isItsTown(typed.words, where)) return null;
  const inIt = where.towns.filter((town) => startsEach(typed.words, [...wordsOf(town), ...state]));
  if (inIt.length === 0) return null;
  // Without what tells it from a namesake: "Plattsburgh (city)" is typed "Plattsburgh".
  const whole = inIt.some((town) => {
    const bare = wordsOf(town.replace(/[(,].*$/, '')).join(' ');
    return ` ${typed.words.join(' ')} `.includes(` ${bare} `);
  });
  return whole ? 'whole' : 'part';
}

function tierOf(candidate: LakeCandidate<unknown>, typed: Typed): number {
  const places = wordsOf([...candidate.towns, ...typedStateNames(candidate.states)].join(' '));
  const byName = Math.min(
    ...candidate.names.map((name) => nameTier(name, typed, candidate, places)),
  );
  if (byName === TIER.exact) return byName;
  const town = townMatch(typed, candidate);
  if (town === 'whole') return byName <= TIER.placed ? TIER.townNamed : TIER.inTown;
  return town === 'part' ? Math.min(byName, TIER.nearTown) : byName;
}

/**
 * How near a candidate comes within its tier: a lake whose place was only half typed comes after both
 * kinds of match by a place typed whole ({@link wholePlace}).
 */
function closenessOf(candidate: LakeCandidate<unknown>, typed: Typed, tier: number): number {
  if (tier !== TIER.placedExact && tier !== TIER.placed) return tier;
  const names = candidate.names.map((name) => wordsOf(name).join(' '));
  const matches = typed.splits
    .filter(({ place }) => wholePlace(place, candidate))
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
 * lakes first. So an exact match on a dormant pond still beats a guess at a live lake.
 *
 * *What's left out*:
 * - Once a lake is found in the town or state typed, a lake of the name somewhere else, and every guess.
 *   One whose towns we can't say stays, under what's proven: it may be the one meant.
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
  const found = candidates
    .map((c) => ({
      hit: c.hit,
      tier: tierOf(c, typed),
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
  const places = wordsOf([...where.towns, ...typedStateNames(where.states)].join(' '));
  const tiers = names.map((name) => ({ name, tier: nameTier(name, typed, where, places) }));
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
