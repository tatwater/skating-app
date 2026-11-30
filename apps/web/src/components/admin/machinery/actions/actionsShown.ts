import type { LivenessView, RunStatus } from '../runs/runViews';

/**
 * **Whether *Stop* is drawn — the one switch.** The server builds the request to stop and its
 * withdrawal (`machineryWrites.requestRunStop` / `withdrawRunStop`), and the run logger honors it;
 * the founder ruled it built and hidden while the campaign runs on his laptop, where Ctrl-C in the
 * terminal is in reach and quicker. Flipping this to `true` draws *Stop* on every running run's
 * action bar (from its first beat, not only once late), with its receipt and undo already wired.
 * Nothing else in the console draws a stop.
 */
export const STOP_DRAWN = false;

/**
 * How long a run of a kind held to no pace (the elevation and wind fetches, core's `RUN_QUIET_MS`
 * names no gap for them) may be quiet before *Mark failed* is offered on it. Such a run is never
 * called late or stalled — the console can't tell slow from stuck — so without this a loader killed
 * mid-fetch could never be closed from the console. An hour is far past any beat these loaders keep
 * (elevation flushes every 250 readings, wind at its checkpoints); provisional, tuned with Ma1.
 */
export const UNPACED_MARK_AFTER_MS = 60 * 60_000;

/** What a run's action bar holds. */
export type RunActionsShown = {
  /** The bar is drawn at all. */
  bar: boolean;
  markFailed: boolean;
  /** *Mark the campaign failed too*, after its pass was marked. */
  campaignToo: boolean;
  wait: boolean;
  stop: boolean;
};

/**
 * Which actions a run offers, by its state at the page's clock:
 *
 * - **The bar appears once a running run is late** — late, stalled, held by a wait, or with no
 *   heartbeat recorded at all (a row from before heartbeats, left running by a killed loader).
 *   An on-time run, a finished one and a run already marked draw no bar.
 * - ***Mark failed*** on every such run, and on a run of a kind with no set pace once it has been
 *   quiet {@link UNPACED_MARK_AFTER_MS} — it is never called late, so this is the only way to close
 *   one whose loader died (no *Wait*: nothing calls it stalled).
 * - ***Wait 30 minutes*** only while stalled and not already held.
 * - ***Stop*** only when the switch above is on, on any running run not already asked.
 * - ***Mark the campaign failed too*** whenever the server says its offer holds (`campaignToo`,
 *   core's `offersCampaignMark`: the campaign still open, its newest pass the one marked, nothing
 *   after the mark), on the campaign's page and on that pass's own. Not a clock reading: the read
 *   moves when a later pass opens, the campaign closes, or a mark is undone. While it shows, the
 *   campaign's own *Mark failed* is not drawn beside it: both would send the same mark.
 * - **An abandoned summer aerial run** (`abandoned`: left open, a later run of its stage finished
 *   after it went quiet; core's `aerialAbandoned`) offers ***Mark failed*** alone, whatever its quiet,
 *   so it can be tidied — never *Wait* (its quiet is history, not a stall to hold). The page asks
 *   this only for a run a person picked: an abandoned run raises no bar by itself.
 */
export function runActions(
  run: {
    status: RunStatus;
    liveness: LivenessView;
    marked: boolean;
    stopAsked?: boolean;
    campaignToo?: boolean;
    abandoned?: boolean;
  },
  { stopDrawn = STOP_DRAWN }: { stopDrawn?: boolean } = {},
): RunActionsShown {
  const running = run.status === 'running' && !run.marked;
  if (run.abandoned === true) {
    return { bar: running, markFailed: running, campaignToo: false, wait: false, stop: false };
  }
  const state = run.liveness.state;
  const quiet =
    running &&
    (state === 'late' || state === 'stalled' || state === 'waiting' || state === 'notRecorded');
  const unpacedQuiet =
    running &&
    run.liveness.state === 'running' &&
    run.liveness.expectedMs === null &&
    run.liveness.quietMs >= UNPACED_MARK_AFTER_MS;
  const stop = stopDrawn && running && state !== 'finished' && run.stopAsked !== true;
  const campaignToo = run.campaignToo === true;
  return {
    bar: quiet || unpacedQuiet || stop || campaignToo,
    markFailed: (quiet || unpacedQuiet) && !campaignToo,
    campaignToo,
    wait: quiet && state === 'stalled',
    stop,
  };
}
