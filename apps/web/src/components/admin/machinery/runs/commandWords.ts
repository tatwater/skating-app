/**
 * **The words of *Your machine*, *Run it again* and *Afterwards on Convex*** (B01-8d-1) — every word
 * no board supplied, in the console's plain voice. Nothing here speaks of ice or conditions: these
 * are a data pipeline's chores.
 */

import { BY_HAND_CONSOLE_UNKNOWN } from '../analytics/tracking/trackingWords';

export const MACHINE_WORDS = {
  title: 'Your machine',
  again: 'Run it again',
  copy: 'Copy',
  lead: {
    resume:
      'To finish this campaign, run these in order from the repo’s root on your machine. They pick it up where it stopped.',
    byHand:
      'The script is done. These by-hand passes are still to run, from the repo’s root on your machine.',
    // The script's passes are left but held back (the reason says why): never *the script is done*.
    handOnly: 'These by-hand passes can still run, from the repo’s root on your machine.',
    again: 'To run this pass again, run this from the repo’s root on your machine.',
    restart:
      'It stopped at or before the merge, which has to start over: run the whole script again from the repo’s root on your machine.',
  },
  notLinked:
    'This run isn’t tied to a recorded campaign, so there’s no safe way to rebuild its command: it may have read a different file.',
  nothingLeft: 'Nothing left to run: the script finished and every by-hand pass is done.',
  noId: 'Nothing to copy here: this campaign has no id to resume it by.',
  noteWholeScript: 'Running the whole script again opens a new campaign row under the same id.',
  noteMergeOutput:
    'The load reads whatever the merge output on your laptop holds now, so leave that folder as it is.',
  noteNoStop:
    'A stop pressed here isn’t picked up between these passes. To stop, use Ctrl-C in the terminal.',
  noteOwnRows: 'These runs will list on their own, not under this campaign.',
} as const;

export const AFTER_WORDS = {
  title: 'Afterwards on Convex',
  assist: 'A finished or marked load asks for the weather-cell sync on its own.',
  cells: 'Weather cells',
  catalog: 'Catalog coverage',
  regionStats: 'Region stats',
  loading: 'Checking what’s happened since',
  readFailed: 'Couldn’t read what’s happened since this run',
  // Weather cells.
  synced: 'Synced after this load',
  waiting: 'Waiting on the walk',
  asked: (when: string) => `Asked ${when}`,
  notAskedFailed: 'Not asked: the load failed',
  notAskedNothing: 'Not asked: the load changed no bodies',
  asksAtClose: 'Asks for the sync when this load closes',
  weekly: 'The weekly sync runs either way',
  notNeeded: 'Not needed after this kind of run',
  lastWalk: (when: string) => `Last walk ${when}`,
  noWalk: 'No walk recorded yet',
  // Catalog coverage.
  measured: (when: string) => `Last measured ${when}`,
  neverMeasured: 'Never measured',
  catalogHow:
    'Runs on your machine from the repo’s root: it asks USGS’s 3DHP service and records a snapshot.',
  chart: 'See its chart',
  // Region stats.
  neverRun: 'Never run',
  started: (when: string) => `started ${when}`,
  finished: (when: string) => `Finished ${when}`,
  failed: (when: string) => `Failed ${when}`,
  states: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'state' : 'states'} written`,
  regionHow:
    'Run it from the repo’s root on your machine. One run reads every body, about 84 MB of the plan’s monthly database reads, so it’s worth running after a load rather than often.',
  // A console that can't tell which deployment it is on (D474): the by-hand commands' own line.
  consoleUnknown: BY_HAND_CONSOLE_UNKNOWN,
} as const;
