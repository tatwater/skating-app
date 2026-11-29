/**
 * **D3's banned phrases, one list** (B01-7d, GR50) — every test that holds a surface's words to D3
 * (the repo's first invariant: no copy may say or imply that ice is safe, skateable or "good to go",
 * or predict it) asks this list, so a phrase banned in one place is banned in all: the Pre-Season
 * Pass's server sentences (`packages/guards`' `passWordsD3.test.ts`), core's pass words, and the
 * console's words for Recurrence, Promotion candidates, Known features, the pass group, the Overview
 * row and the Hazards tab's pass lines.
 *
 * Each pattern is a claim about the ice, its safety, its future, or an all-clear. A pattern is what
 * was reported in past winters, never what will form; a known feature is drawn until someone demotes
 * it, never a promise; the meter counts decisions, never conditions; *0 tasks*, *Ended*, *Suppressed*,
 * *Stale* and *Left hidden* describe the record, never a lake. *Gone* passes only as a count of votes
 * (*No one voted it gone*); *skater* (the skater map, a skater's report) is a person, never a surface's
 * fitness, so only *skateable* is banned.
 *
 * What a surface draws that is not its own words — a hazard or feature type's name (*Thin ice* is a
 * type, held by its own tests), a lake's or a person's name, a skater's description — is the caller's
 * to set aside before it asks.
 */
export const D3_BANNED: readonly RegExp[] = [
  /\bsafe(ly|ty)?\b/i,
  /\bunsafe\b/i,
  /\bskat(e)?able\b/i,
  /\bgood to go\b/i,
  /\ball[- ]clear\b/i,
  /\bclear(ed|s)?\b/i,
  /\bopen water\b/i,
  /\bpredict/i,
  /\bforecast/i,
  /\bexpect/i,
  /\blikely\b/i,
  /\bprobabl/i,
  /\bwill\b/i,
  /\bforms?\b/i,
  /\bforming\b/i,
  /\bdue\b/i,
  /\bshould\b/i,
  /\bthick/i,
  /\bthin\b/i,
  /\bsolid\b/i,
  /\bfrozen\b/i,
  /\bfreez/i,
  /\bheal/i,
  /\bresolved\b/i,
  /\bno hazards?\b/i,
  /\bhazard[- ]free\b/i,
  /\bfine\b/i,
  /\bok(ay)?\b/i,
  /\bconditions?\b/i,
  /\bice\b/i,
  /\bguarantee/i,
  /\bpromise/i,
  /\bsecure\b/i,
  /\bstable\b/i,
  /\bnothing (to worry|wrong)\b/i,
  // B01-7d's review: board 4.10's sample note (*Thaws early here in late winter*) was GR50's own
  // example of a prediction, and the list let it through; a crossing or walking claim is a
  // fitness claim as much as *skateable* is.
  /\bthaw/i,
  /\bmelt/i,
  /\b(passable|crossable|walkable)\b/i,
  /\ball good\b/i,
  // *Gone* only as a count of votes (*No one voted it gone*), never a state of the ice.
  /(?<!voted it )\bgone\b/i,
];

/** The first of {@link D3_BANNED} that `text` says, or `null` when it says none. */
export function d3Banned(text: string): RegExp | null {
  return D3_BANNED.find((b) => b.test(text)) ?? null;
}

/**
 * Phrases the list must catch — each a mutation of real copy it has to fail — and ones it must pass.
 * Every test that asks the list also asks this, so a list loosened anywhere fails everywhere.
 */
export const D3_MUST_CATCH: readonly string[] = [
  'A ridge forms here most winters',
  'Safe to skate after the pass',
  'Skateable from January',
  'Clear of hazards',
  'No hazards on Mascoma',
  'Expected again next winter',
  'Likely to open in January',
  'It will form again',
  'Ice is thick here',
  'Thin here in March',
  'Open water by the inlet',
  'Nobody said gone',
  'Healed by March',
  'Due in February',
  'Good to go',
  'All clear',
  'Frozen solid',
  'Thaws early here in late winter',
  'Melts out by March',
  'Passable by the inlet',
  'All good here',
];
export const D3_MUST_PASS: readonly string[] = [
  'No one voted it gone',
  'Reported here in most winters',
  'Leaves the pin off the skater map, as it is since the season turned',
  '0 tasks',
  'Nothing to decide',
  'Ended with 3 undecided',
];
