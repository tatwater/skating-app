import type { ReactNode } from 'react';
import type { RolloverSeasonRow, StandingRunRow } from '../rolloversModel';
import type { RolloversSelection } from '../rolloversSearch';

/**
 * **A season's (or a *By hand* walk's) detail body** (B01-8h-2; W-B), under the head W-A draws:
 *
 * - the stats (*Going dormant* N of N active, *Use counts from* — the first day of the three seasons
 *   the rule reads, *Last dry run* or *The July pass*), each from the season's walk and core;
 * - **Corpus standing** — the walk's split (what kept each active body: a boost, a favorite, use in
 *   the window, a put-in; and going dormant, `carried` among them on a restarted July pass), its notes
 *   (put-ins keep a body; one report brings it back; nothing is deleted), and **the going-dormant
 *   list, whole** (V2 (c)): `dormantPage` read one stored page at a time (the URL's `page`), a lake's
 *   name, states, area and completeness, *page N of N* (pages hold up to 500, fewer at each
 *   continuation: never assume 500 a page), each page largest first, the pages in the order the walk
 *   reached them; and a link to Corpus's dormant lane for what is dormant now (V3 (a)). A failed or
 *   stopped July walk says how far it got and, by core's `standingRetryOf` on the season's window end,
 *   whether the next daily check starts it again or it waits for next July (D419);
 * - **Hazard recurrence** — the pass's run only: whether it opened, is computing, stopped or done,
 *   its steps and bodies stepped over, and a link to Corpus's pass for what it found (V3 (a): no
 *   patterns table here);
 * - **The gates** — each job's window and rule, in the code's words (core's windows, the six-hour
 *   stale rule, the week between dry runs), UTC said plainly;
 * - the presses inside it where the board draws them (W-B's `RolloverPresses`).
 *
 * `row` is `null` for a season the read doesn't hold (asked by URL, outside its range); `walk` is the
 * selected *By hand* walk when `selection.kind` is `walk` (a dry run of a season the read holds, or a
 * standing seed, which the read doesn't carry: its own small read is W-B's call, a seam request).
 *
 * The seams: the props are the contract; the body draws nothing until W-B.
 */
export type SeasonDetailProps = {
  selection: RolloversSelection;
  row: RolloverSeasonRow | null;
  walk: StandingRunRow | null;
  now: number;
  /** The going-dormant list's page in the URL (0 the first), and the way to move it. */
  page: number;
  onPage: (page: number) => void;
};

export function SeasonDetail(_props: SeasonDetailProps): ReactNode {
  return null;
}
