/**
 * **The email mention counts, read back** (B01-7c, GR27, FQ3 (b), D325) — counts only: the stored
 * rows (`mentionCounts`, one per spelling key, parent key, state and winter) are tied to a body or a
 * place name **at read**, never at load, and only where the spelling can name one thing.
 *
 * - **The load** ({@link mentionLoadOf}): the newest applied `mention_counts` run that finished — its
 *   first and last winter (the loader's `firstWinter` / `lastWinter` counts) and when it was loaded.
 *   With none, every email fact reads `null`: there is nothing to say.
 * - **A Name conflict's names** ({@link nameEmailsOf}): each claim's rows with no parent, or with the
 *   body itself as parent (any of its claimed names), in the body's states. A state where another
 *   listed body goes by the spelling's folded key (`bodyNameKeys`: its shown name, a claim or an
 *   alias, by the counts' own `mentionKey`) can't say which body its emails mean: a claim with
 *   emails there reads `{ unattributed: true }`, and every claim does until the keys' backfill is
 *   done (`nameKeysPending`). Otherwise its total and the last winter with one. *Suggested* is the
 *   attributed claim with strictly the most (core's `suggestedSpelling`).
 * - **A place name's spellings** ({@link placeNameSpellingCounts}): each spelling's rows under the
 *   place name's parent in its states, summed over winters; *Suggested* on a strict lead.
 *
 * No count by winter leaves the server. A count is never `reviewEvidence`: only a new load changes a
 * count or a suggestion, and no load re-asks a settled name (D306). Every read is an `eq` range on
 * `by_key` with a cap ({@link WINTERS_READ}); nothing here says or implies anything about the ice (D3).
 */

import { mentionKey, NAME_SOURCE_RANK, type NameClaim, suggestedSpelling } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { isDryRunRow } from '../importRuns';
import { nameKeysPending } from './bodyNameKeys';

/** A key's rows in one state read at most: one a winter, and the inventory holds three. */
export const WINTERS_READ = 40;
/** The parent keys a claim's rows are read under: none, and the body's own names. */
export const PARENT_KEYS_CAP = 8;
/** The states a body's or a place name's rows are read in. */
export const STATES_CAP = 6;
/** Key rows read for a claim in a state: past this many, the state is ambiguous, never unique. */
export const NAMESAKES_READ = 52;

/** The load's span, for *Never, in the 3 winters the emails cover*. */
export type MentionLoadSpan = { firstWinter: number; lastWinter: number; loadedAt: number };

/** A run's named count, or `null`. */
const countOf = (run: Doc<'importRuns'>, name: string): number | null =>
  run.counts.find((c) => c.name === name)?.value ?? null;

/**
 * **The last load of the mention counts**: the newest `mention_counts` run that succeeded, applied
 * (not a dry run) and recorded its span; `null` with none. Read newest first until one is found, so
 * no run of dry runs, failures or unfinished loads after it hides the counts it stored.
 */
export async function mentionLoadOf(ctx: QueryCtx): Promise<MentionLoadSpan | null> {
  const runs = ctx.db
    .query('importRuns')
    .withIndex('by_kind_started', (q) => q.eq('kind', 'mention_counts'))
    .order('desc');
  for await (const run of runs) {
    if (run.status !== 'succeeded' || run.markedFailed !== undefined || isDryRunRow(run)) continue;
    const firstWinter = countOf(run, 'firstWinter');
    const lastWinter = countOf(run, 'lastWinter');
    if (firstWinter === null || lastWinter === null) continue;
    return { firstWinter, lastWinter, loadedAt: run.finishedAt ?? run.startedAt };
  }
  return null;
}

/** One spelling's total and its last winter with a mention (`null` with none). */
export type SpellingTotal = { total: number; lastWinter: number | null };

/** A spelling's rows under each parent key in each state: the total and the last winter. */
async function totalOf(
  ctx: QueryCtx,
  spellingKey: string,
  parentKeys: readonly string[],
  states: readonly string[],
): Promise<SpellingTotal> {
  let total = 0;
  let lastWinter: number | null = null;
  if (spellingKey === '') return { total, lastWinter };
  for (const parentKey of parentKeys) {
    for (const state of states) {
      const rows = await ctx.db
        .query('mentionCounts')
        .withIndex('by_key', (q) =>
          q.eq('spellingKey', spellingKey).eq('parentKey', parentKey).eq('state', state),
        )
        .take(WINTERS_READ);
      for (const row of rows) {
        total += row.messages;
        if (lastWinter === null || row.winter > lastWinter) lastWinter = row.winter;
      }
    }
  }
  return { total, lastWinter };
}

/** Each distinct value once, in order, held to `cap`. */
const distinct = (values: readonly string[], cap: number) => [...new Set(values)].slice(0, cap);

/** What a Name conflict's claim says of the emails, and whether it wears *Suggested*. */
export type NameEmails = {
  emails: SpellingTotal | { unattributed: true } | null;
  suggested: boolean;
};

/**
 * The states where another listed body goes by `value`'s folded key (`mentionKey`, the key the counts
 * are stored under) — by its shown name, a claim or an alias (`bodyNameKeys`, B01-7c, D325 amended),
 * a removed or rejected body passed over — and every state of the body's when a state's read is past
 * its cap (never "unique" on a read cut short). The body's own keys don't count against it; a bay
 * that is a body of its own, named as its lake is, does: GR27's "no other listed body in that state".
 */
async function namesakeStates(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  value: string,
  states: readonly string[],
): Promise<Set<string>> {
  const key = mentionKey(value);
  const out = new Set<string>();
  if (key === '') return out;
  for (const state of states) {
    const rows = await ctx.db
      .query('bodyNameKeys')
      .withIndex('by_key_state', (q) => q.eq('key', key).eq('state', state))
      .take(NAMESAKES_READ);
    if (rows.length >= NAMESAKES_READ || rows.some((r) => r.waterBodyId !== body._id)) {
      out.add(state);
    }
  }
  return out;
}

/**
 * **Each name's email facts, for a Name conflict** (GR27): keyed by the claim's value as the item
 * draws it, in `values`' order. `null` emails on every name before any load, and on a body with no
 * state on file: every row is a state's, so nothing could be counted — never a *Never*.
 */
export async function nameEmailsOf(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  values: readonly string[],
  load: MentionLoadSpan | null,
): Promise<Map<string, NameEmails>> {
  const out = new Map<string, NameEmails>();
  const states = distinct(body.states ?? [], STATES_CAP);
  if (load === null || states.length === 0) {
    for (const value of values) out.set(value, { emails: null, suggested: false });
    return out;
  }
  // Until every body's keys are written, no namesake read can be trusted: the emails can't tell
  // (never a credit on keys not yet backfilled), and nothing is suggested.
  if (await nameKeysPending(ctx)) {
    for (const value of values)
      out.set(value, { emails: { unattributed: true }, suggested: false });
    return out;
  }
  // The body as its own parent, under any name it is claimed by (the shown one first).
  const claimKeys = [
    body.name,
    ...((body.nameClaims ?? []) as NameClaim[])
      .slice()
      .sort((a, b) => NAME_SOURCE_RANK[a.source] - NAME_SOURCE_RANK[b.source])
      .map((c) => c.value),
  ]
    .map(mentionKey)
    .filter((k) => k !== '');
  const attributed: { spelling: string; messages: number }[] = [];
  for (const value of values) {
    const key = mentionKey(value);
    const parents = distinct(['', ...claimKeys.filter((k) => k !== key)], PARENT_KEYS_CAP);
    const ambiguous = await namesakeStates(ctx, body, value, states);
    const clear = states.filter((s) => !ambiguous.has(s));
    const unsure = states.filter((s) => ambiguous.has(s));
    const there = unsure.length > 0 ? await totalOf(ctx, key, parents, unsure) : { total: 0 };
    if (there.total > 0) {
      out.set(value, { emails: { unattributed: true }, suggested: false });
      continue;
    }
    const mine = await totalOf(ctx, key, parents, clear);
    out.set(value, { emails: mine, suggested: false });
    attributed.push({ spelling: value, messages: mine.total });
  }
  const lead = suggestedSpelling(attributed);
  if (lead !== null) {
    const held = out.get(lead);
    if (held !== undefined) out.set(lead, { ...held, suggested: true });
  }
  return out;
}

/** One spelling of a place name with its emails, and whether it wears *Suggested*. */
export type SpellingCount = { value: string; emails: number | null; suggested: boolean };

/**
 * **A place name's spellings with their emails** (GR27): each spelling's rows under the place name's
 * parent (`parentName`; none when it names the spelling itself) in its states, summed over winters;
 * *Suggested* on the one with strictly the most. `emails: null` on every spelling before any load,
 * and on a name with no state on file (every row is a state's: nothing could be counted, never 0).
 */
export async function placeNameSpellingCounts(
  ctx: QueryCtx,
  row: Pick<Doc<'corpusPlaceNames'>, 'name' | 'aliases' | 'parentName' | 'states'>,
  load: MentionLoadSpan | null,
): Promise<SpellingCount[]> {
  const spellings = [row.name, ...row.aliases];
  const states = distinct(row.states, STATES_CAP);
  if (load === null || states.length === 0) {
    return spellings.map((value) => ({ value, emails: null, suggested: false }));
  }
  const parent = mentionKey(row.parentName ?? '');
  const counts: { spelling: string; messages: number }[] = [];
  for (const value of spellings) {
    const key = mentionKey(value);
    const { total } = await totalOf(ctx, key, [parent === key ? '' : parent], states);
    counts.push({ spelling: value, messages: total });
  }
  const lead = suggestedSpelling(counts);
  return counts.map((c) => ({
    value: c.spelling,
    emails: c.messages,
    suggested: c.spelling === lead,
  }));
}
