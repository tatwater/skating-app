import { api } from '@skating/convex/api';
import type { HazardVerdict } from '@skating/core';
import { useQueries } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useMemo, useRef } from 'react';
import { useSignedInQueries } from '@/lib/signedInArgs';

/** One question's worth: the server reads no more than 60 of the hazards it's asked about. */
const ASKED_AT_ONCE = 50;

export type EarlierAnswer = { verdict: HazardVerdict; at: number };

/**
 * What they've said of these hazards before, given anywhere: the answer or `null` for each that's been asked
 * about, and nothing for one that hasn't yet. **All of the lake's at once**, so that a row comes in with its
 * line about it: landing a moment after the row, it pushed the answers under it down from under a finger.
 *
 * Each is kept while the lake is asked about again, or every line would blink out and back.
 */
export function useEarlierAnswers(
  hazardIds: readonly string[],
): ReadonlyMap<string, EarlierAnswer | null> {
  // By what's in the list, not the list: a new record each render would subscribe again each time.
  const key = JSON.stringify(hazardIds);
  const { asked, queries } = useMemo(() => {
    const ids: string[] = JSON.parse(key);
    const asked = Array.from({ length: Math.ceil(ids.length / ASKED_AT_ONCE) }, (_, i) =>
      ids.slice(i * ASKED_AT_ONCE, (i + 1) * ASKED_AT_ONCE),
    );
    return {
      asked,
      queries: Object.fromEntries(
        asked.map((hazardIds, i) => [
          `${i}`,
          { query: api.hazardAnswers.mine, args: { hazardIds } },
        ]),
      ),
    };
  }, [key]);
  const answers = useQueries(useSignedInQueries(queries)) as Record<
    string,
    FunctionReturnType<typeof api.hazardAnswers.mine> | Error | undefined
  >;
  const held = useRef<{
    of: readonly unknown[];
    known: ReadonlyMap<string, EarlierAnswer | null>;
  }>({ of: [], known: new Map() });
  const said = asked.map((_, i) => answers[`${i}`]);
  const of = [asked, ...said];
  // The same as last time by what they said: a memo's list can't grow with the lake.
  if (of.length === held.current.of.length && of.every((one, i) => one === held.current.of[i]))
    return held.current.known;
  const known = new Map(held.current.known);
  asked.forEach((ids, i) => {
    const mine = said[i];
    if (mine === undefined) return;
    // Not to be had: the rows are asked about all the same, with nothing said of before.
    const by = new Map(mine instanceof Error ? [] : mine.map((m) => [m.hazardId as string, m]));
    for (const id of ids) known.set(id, by.get(id) ?? null);
  });
  held.current = { of, known };
  return known;
}
