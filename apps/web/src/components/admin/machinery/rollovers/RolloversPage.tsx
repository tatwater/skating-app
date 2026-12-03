import type { ReactNode } from 'react';
import type { RolloverSeasonsRead } from './rolloversModel';
import type { RolloversSearch, RolloversSelection } from './rolloversSearch';

/**
 * **The Rollovers page's contract** (B01-8h-2): what the route (W-A, `RolloversRoute`) hands the page,
 * and the slot W-B fills from `season/` — the selected season's (or *By hand* walk's) detail body. The
 * page (W-A) owns the frame and head (its stat tiles from the summary, `seasons` and core's
 * constants), the two job rows (*Corpus standing*, *Hazard recurrence*: the countdown, the expected
 * duration and its bar, live while a walk runs, the last daily check, the runs drawer), the *By
 * season* list (Next · Past · By hand), the detail's head (season, date, badge) and the action bar;
 * it draws `seasonDetail` under the detail's head. The two presses (*Dry run now*, *Resume the pass*)
 * are W-B's, drawn inside `seasonDetail` and on the job rows through `presses`.
 *
 * `seasons` is `undefined` while loading and `null` when the read failed (its toast already raised):
 * nothing it held is drawn as current. `now` is the page's clock (Machinery's read clock), so every
 * liveness and countdown is judged once per render on the same instant.
 *
 * The seams: the props are the contract; the body draws nothing until W-A.
 */
export type RolloversPageProps = {
  search: RolloversSearch;
  selection: RolloversSelection;
  now: number;
  seasons: RolloverSeasonsRead | null | undefined;
  /** Select a row of the list (the URL's `season` or `walk`). */
  onSelect: (selection: RolloversSelection) => void;
  /** Open (or close, with `null`) the runs drawer on a cron (the URL's `job`, `run`). */
  onRuns: (job: RolloversSearch['job'] | null, run?: string) => void;
  /** The selected season's or walk's detail body: W-B's `season/SeasonDetail`. */
  seasonDetail: ReactNode;
  /**
   * The presses for a job row's action cell, by job key: W-B's (`season/RolloverPresses`) —
   * `standing` *Dry run now*, `recurrence` *Resume the pass* (drawn only while the pass is stopped).
   */
  presses: { standing: ReactNode; recurrence: ReactNode };
};

export function RolloversPage(_props: RolloversPageProps): ReactNode {
  return null;
}
