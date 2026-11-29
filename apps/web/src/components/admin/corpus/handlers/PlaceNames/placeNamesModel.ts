import { CORPUS_NAME_DISMISS_REASONS, type CorpusNameDismissReason } from '@skating/core';

import type { CorpusItemOf, CorpusRowOf } from '../../corpusTypes';
import { PLACE_NAME_WORDS as W } from './placeNameWords';

/**
 * **Board 4.7's facts, from the row or the item alone** — pure, so every rule is tested without a
 * page. A place name is no task (GR23): its own row of the community's emails (`corpusPlaceNames`),
 * open, placed or dismissed, with a lake or not — 121 of dev's 238 have neither a lake nor a lake
 * they met. Every verb is read from the item's `can` (absent: not this name's; a sentence: refused,
 * said once, never a button; `null`: allowed). Counts only, never what anyone wrote (L5a).
 */

export type PlaceNameItem = CorpusItemOf<'placeNames'>;
export type PlaceNameRow = CorpusRowOf<'placeNames'>;
export type PlaceNameVerb = 'setLake' | 'dismissPlaceName' | 'reopenPlaceName' | 'setSpellings';

const VERB_LABEL: Record<PlaceNameVerb, string> = {
  setLake: W.pickALake,
  dismissPlaceName: W.dismiss,
  reopenPlaceName: W.reopen,
  setSpellings: W.theSpellings,
};

/** A name in quotes, as the board sets it: “the Narrows”. */
export const quoted = (name: string): string => `“${name}”`;

const isOpen = (item: Pick<PlaceNameItem, 'status' | 'decided'>) =>
  item.status === 'open' && item.decided === null;

/** Whether `verb` may be drawn: the name in the state it asks, and `can` allows it. */
export function offered(
  item: Pick<PlaceNameItem, 'status' | 'decided' | 'can'>,
  verb: PlaceNameVerb,
): boolean {
  if (item.can[verb] !== null) return false;
  if (verb === 'reopenPlaceName') return item.status === 'dismissed';
  return isOpen(item);
}

/**
 * What the name refuses, said once in the body so an absent button is never a mystery: each verb its
 * state would draw, with a sentence, grouped by it (one line when they share one).
 */
export function refusalsSaid(item: Pick<PlaceNameItem, 'status' | 'decided' | 'can'>): string[] {
  const verbs: PlaceNameVerb[] =
    item.status === 'dismissed'
      ? ['reopenPlaceName']
      : isOpen(item)
        ? ['setLake', 'dismissPlaceName', 'setSpellings']
        : [];
  const byWhy = new Map<string, string[]>();
  for (const verb of verbs) {
    const answer = item.can[verb];
    if (typeof answer !== 'string') continue;
    byWhy.set(answer, [...(byWhy.get(answer) ?? []), VERB_LABEL[verb]]);
  }
  if (byWhy.size === 1) return [...byWhy.keys()];
  return [...byWhy].map(([why, verbs]) => W.refused(verbs.join(', '), why));
}

// ── The row ──────────────────────────────────────────────────────────────────────────────────────────

/** The lake column: what the name is on, or what it waits for. */
export type LakeCell = { label: string; sub: string | null; tone: 'default' | 'warn' | 'quiet' };

/** A lake's name as the row says it: the stored label's name, before its states (`Mascoma Lake · NH`). */
export const lakeName = (label: string): string => label.split(' · ')[0] ?? label;

/**
 * The lake column (4.7): a dismissed name's reason; a placed name's lake and who placed it; an open
 * name's lake and who set it (*From the emails* when the load did); else *Already named* (on the lakes
 * stored, GR28), or *Pick a lake* (amber: it waits on a person) with the lakes the emails met.
 */
export function lakeCell(
  row: Pick<PlaceNameRow, 'status' | 'lake' | 'candidates' | 'alreadyNamed' | 'decided'> & {
    /** A dismissed name's reason, where the read serves it (the item does; the row doesn't yet). */
    dismissed?: { reason: CorpusNameDismissReason } | null;
  },
): LakeCell {
  const by = row.decided?.by?.displayName ?? W.someone;
  if (row.status === 'dismissed') {
    const reason = row.dismissed?.reason;
    return {
      label: W.dismissed,
      sub: reason === undefined ? W.dismissedBy(by) : W.reasons[reason],
      tone: 'quiet',
    };
  }
  if (row.status === 'placed') {
    return {
      label: row.lake === null ? W.placed : lakeName(row.lake.label),
      sub: row.decided === null ? null : W.placedBy(by),
      tone: 'default',
    };
  }
  if (row.lake !== null) {
    return {
      label: lakeName(row.lake.label),
      sub: row.lake.setBy === null ? W.fromTheEmails : W.setBy(row.lake.setBy.displayName),
      tone: 'default',
    };
  }
  if (row.alreadyNamed) {
    return {
      label: W.alreadyNamed,
      sub: row.candidates > 0 ? W.onLakes(row.candidates) : null,
      tone: 'quiet',
    };
  }
  return {
    label: W.pickALake,
    sub: row.candidates > 0 ? W.met(row.candidates) : W.noLakeMet,
    tone: 'warn',
  };
}

/** Under the name: its states, then how many other spellings it goes by ("NH · 2 other spellings"). */
export function nameSub(row: Pick<PlaceNameRow, 'states' | 'aliases'>): string {
  return [
    row.states.length === 0 ? W.noStates : row.states.join(' · '),
    row.aliases.length === 0 ? null : W.otherSpellings(row.aliases.length),
  ]
    .filter((p): p is string => p !== null)
    .join(' · ');
}

/** The most emails the mentions bar scales to: a name past it fills the bar. */
export const MENTIONS_SCALE = 64;

/**
 * The mentions bar's two shares — every email and the skated ones — on one scale for every page and
 * order: a square root of the count against {@link MENTIONS_SCALE}, so a name one email used still
 * shows and twelve reads as clearly more (the board scales to the busiest row on its page; a list read
 * in pages and both orders has no busiest row to scale to).
 */
export function mentionsShares(messages: number, skated: number): { all: number; skated: number } {
  const share = (n: number) => Math.min(1, Math.sqrt(Math.max(0, n) / MENTIONS_SCALE));
  return { all: share(messages), skated: share(Math.min(skated, messages)) };
}

// ── The item ─────────────────────────────────────────────────────────────────────────────────────────

/** *Emails*: the count, and how many of them were on skating days. */
export function emailsStat(item: Pick<PlaceNameItem, 'messages' | 'skatedMessages'>): {
  value: string;
  sub: string;
} {
  const n = item.messages;
  const skated = Math.min(item.skatedMessages, n);
  return {
    value: n.toLocaleString('en-US'),
    sub:
      skated === 0
        ? W.noneOnSkatingDays
        : skated === n
          ? W.allOnSkatingDays
          : W.onSkatingDays(skated),
  };
}

/** *Seen in*: the states, and how many. */
export function seenInStat(item: Pick<PlaceNameItem, 'states'>): { value: string; sub: string } {
  return item.states.length === 0
    ? { value: '—', sub: W.noStates }
    : { value: item.states.join(' · '), sub: W.states(item.states.length) };
}

/** A spelling chip: the spelling, its emails, whether it is the name, and *Suggested*. */
export type SpellingChip = {
  value: string;
  /** The emails that use it (GR27); `null` where no count is served. */
  emails: number | null;
  /** The name the landmark takes (the rest become its aliases). */
  name: boolean;
  suggested: boolean;
};

const key = (s: string) => s.trim().toLocaleLowerCase();

/**
 * The spelling chips, the name first: each spelling the item counts (GR27), and any of the row's
 * spellings the counts don't hold (no count drawn) — so a spelling is never lost from the chips.
 */
export function spellingChips(
  item: Pick<PlaceNameItem, 'name' | 'aliases' | 'spellings'>,
): SpellingChip[] {
  const counted = new Map(item.spellings.map((s) => [key(s.value), s]));
  return [item.name, ...item.aliases].map((value) => {
    const c = counted.get(key(value));
    return {
      value,
      emails: c === undefined ? null : c.emails,
      name: value === item.name,
      suggested: c?.suggested ?? false,
    };
  });
}

/** The spellings a change sends: the name and its aliases, after one of the three moves. */
export type SpellingsChange =
  | { kind: 'name'; spelling: string }
  | { kind: 'remove'; spelling: string }
  | { kind: 'add'; spelling: string };

/**
 * What `setSpellings` is sent for a change: a spelling made the name (the old name joins the
 * aliases, in its place), one removed, or one added — `null` where nothing would change (a blank, one
 * already there, the name removed).
 */
export function spellingsAfter(
  item: Pick<PlaceNameItem, 'name' | 'aliases'>,
  change: SpellingsChange,
): { name: string; aliases: string[] } | null {
  const spelling = change.spelling.trim();
  if (spelling === '') return null;
  switch (change.kind) {
    case 'name': {
      if (key(spelling) === key(item.name)) return null;
      if (!item.aliases.some((a) => key(a) === key(spelling))) return null;
      return {
        name: spelling,
        aliases: item.aliases.map((a) => (key(a) === key(spelling) ? item.name : a)),
      };
    }
    case 'remove': {
      if (key(spelling) === key(item.name)) return null;
      const aliases = item.aliases.filter((a) => key(a) !== key(spelling));
      return aliases.length === item.aliases.length ? null : { name: item.name, aliases };
    }
    case 'add': {
      const all = [item.name, ...item.aliases].map(key);
      if (all.includes(key(spelling))) return null;
      return { name: item.name, aliases: [...item.aliases, spelling] };
    }
  }
}

/** A lake card: the lake, its states, and its marks. */
export type LakeChoice = {
  id: string;
  name: string;
  states: string[];
  /** The lake the name is on now: wears *Now*. */
  now: boolean;
  /** The lake the emails named: wears *Suggested*. */
  suggested: boolean;
};

/**
 * *Which lake*: the lakes it met, the one it is on first where that isn't among them, and a lake
 * found by *Another lake* last — each wearing *Now* and *Suggested* as the item says (Review 11
 * rule 3).
 */
export function lakeChoices(
  item: Pick<PlaceNameItem, 'lake' | 'lakes'>,
  found: { id: string; name: string; states: string[] } | null = null,
): LakeChoice[] {
  const nowId = item.lake?.id ?? null;
  const out: LakeChoice[] = item.lakes.map((l) => ({
    id: l.id,
    name: l.name,
    states: l.states,
    now: l.id === nowId,
    suggested: l.suggested,
  }));
  if (item.lake !== null && !out.some((l) => l.id === nowId)) {
    out.unshift({
      id: item.lake.id,
      name: lakeName(item.lake.label),
      states: [],
      now: true,
      suggested: false,
    });
  }
  if (found !== null && !out.some((l) => l.id === found.id)) {
    out.push({ ...found, now: false, suggested: false });
  }
  return out;
}

/**
 * The lake a name opens on (Review 11 rule 3): the suggestion, else the lake it is on — `null` where
 * it has neither (the moderator picks one, or finds one).
 */
export function defaultLake(choices: readonly LakeChoice[]): string | null {
  return choices.find((c) => c.suggested)?.id ?? choices.find((c) => c.now)?.id ?? null;
}

/** *Set <lake>*: drawn for a pick that isn't the lake already, where `setLake` is allowed. */
export function setLakeLever(
  item: Pick<PlaceNameItem, 'status' | 'decided' | 'can' | 'lake'>,
  pick: LakeChoice | null,
): { label: string; lakeId: string; lake: string } | null {
  if (pick === null || !offered(item, 'setLake') || pick.id === item.lake?.id) return null;
  return { label: W.set(pick.name), lakeId: pick.id, lake: pick.name };
}

/** The reasons a name is dismissed with, the menu's order and words. */
export const DISMISS_REASONS: readonly { reason: CorpusNameDismissReason; label: string }[] =
  CORPUS_NAME_DISMISS_REASONS.map((reason) => ({ reason, label: W.reasons[reason] }));

/**
 * Where *Place it in Body →* goes (B01-7c, D326): the name's lake on the Body console's Places tab,
 * the name lit among the emailed names asked of it (`?lit=placeName:<id>`), where its landmark is
 * dropped — `null` for a name with no lake, or one no longer open (nothing to place).
 */
export function placeItPath(item: Pick<PlaceNameItem, 'id' | 'lake' | 'status'>): string | null {
  if (item.lake === null || item.status !== 'open') return null;
  const params = new URLSearchParams({ tab: 'places', lit: `placeName:${item.id}` });
  return `/admin/body/${encodeURIComponent(item.lake.id)}?${params.toString()}`;
}
