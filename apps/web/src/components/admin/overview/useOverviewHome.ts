import { api } from '@skating/convex/api';
import {
  type Capability,
  MACHINERY_READ_CLOCK_MS,
  machineryReadClock,
  metricDay,
  metricDayStart,
  SENTINEL_LOWS_CAPABILITY,
  seasonOf,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useMemo, useState } from 'react';

import { seasonFromSummary } from '@/components/admin/season/seasonFacts';
import { lowsState } from '@/components/admin/season/sentinelLowsModel';

import { useFailureToast } from '../machinery/crons/CronRunsDrawer';
import { CRON_WORDS } from '../machinery/crons/cronWords';
import { usePacedRead } from '../machinery/readClock';
import { isFailed, type Loadable, loaded, read, useConsoleReads } from '../reads/consoleReads';

import { minuteOf } from '../reads/readArgs';
import { useHeldRead } from '../shell/presence';
import type { OverviewHomeData } from './OverviewHome';
import {
  corpusExtrasFrom,
  corpusFromReviewCounts,
  feedFromActions,
  feedFromSystem,
  type HealthSummary,
  inboxFromOverview,
  machineryFromSummary,
  mergeFeed,
  peopleFromOverview,
  preIcePassOf,
} from './overviewData';

/** How many feed rows Home reads: more than a tall screen shows, well under the server's cap. */
export const FEED_LIMIT = 50;

/**
 * How long the Machinery card's read rests after each answer that moved: Machinery's read clock (ten
 * minutes), so the card costs at most about one execution per ten minutes however often a heartbeat
 * is patched.
 */
export const MACHINERY_PACE_MS = MACHINERY_READ_CLOCK_MS;

/**
 * Two summaries are the same answer when nothing in them moved — a cheap whole comparison, so any
 * new answer the server sends lets the read rest for the pace.
 */
export const sameSummary = (a: HealthSummary, b: HealthSummary) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** The Home blocks the reads serve: everything but cost, which no read serves yet. */
export type HomeReads = Omit<OverviewHomeData, 'cost'>;

/**
 * Home's reads: the Inbox and People counts (`console.overview`), the Corpus tasks
 * (`waterBodies.reviewQueueCounts` and `console.corpusCounts`), Machinery
 * (`machineryHealth.summary`: every cron by the one state rule, on Machinery's ten-minute read
 * clock and paced to ten minutes — never a live subscription re-run by every heartbeat; a failure
 * is a toast with *Try again*), the season's four (`seasonWatch.homeSummary`), the sentinels' lows
 * (`sentinelLows.forSeason`, through the console's read layer: four answers) and the audit trail —
 * people's actions (`moderation.listActions`) and the machine's (`console.systemFeed`) in time
 * order.
 *
 * Each read is asked for only when the viewer holds its capability (`can`, the map the server gates
 * on); Machinery, which only an admin reads, is `'withheld'` from anyone else — the card is left
 * out, as support's lane is — rather than requested and refused. A block is `undefined` while its
 * read loads, and a server `null` stays `null` — *Not recorded yet*, never a zero.
 */
export function useOverviewHome({
  season,
  now,
  can,
}: {
  /** The season the season tiles read. */
  season: number;
  /**
   * The page's clock. Machinery reads it on its ten-minute read clock (core's `machineryReadClock`),
   * the Corpus task lanes rounded to the minute, and the season tiles rounded to the UTC day: a job
   * falling late, or a new day the first-skate look ranges through, is the clock moving, not a row,
   * so the argument is what re-runs the read.
   */
  now: number;
  can: (capability: Capability) => boolean;
}): HomeReads {
  const canCorpus = can('corpus.read');
  const canMachinery = can('machinery.read');
  const canSeason = can('season.summary');
  const canAudit = can('audit.read');

  const overview = useQuery(api.console.overview, can('inbox.read') ? {} : 'skip');
  const reviewCounts = useQuery(api.waterBodies.reviewQueueCounts, canCorpus ? {} : 'skip');
  const corpusCounts = useQuery(api.console.corpusCounts, canCorpus ? {} : 'skip');
  const minute = minuteOf(now);
  // The built task lanes count from their tasks — the figures the Corpus sidebar draws. Held through
  // each minute's new subscription, as Machinery is.
  const taskLanes = useHeldRead(
    useQuery(api.corpusTasks.lanes, canCorpus ? { now: minute } : 'skip'),
    !canCorpus,
  );
  // Machinery: the summary on the ten-minute read clock, paced — each answer that moved lets the read
  // go for ten minutes, then one execution asks again — so a heartbeat patched every few minutes runs
  // no execution for this tab meanwhile. The answer drawn is held through the clock's turn and the
  // pace's rests; a failure is a toast with Try again, and the card keeps what it drew.
  const [askMachinery, setAskMachinery] = useState(true);
  const { machinery: machineryAsked } = useConsoleReads({
    machinery:
      canMachinery && askMachinery
        ? read(api.machineryHealth.summary, { now: machineryReadClock(now), corpus: true })
        : null,
  });
  const pacedMachinery = usePacedRead(
    loaded(machineryAsked as Loadable<HealthSummary>),
    MACHINERY_PACE_MS,
    sameSummary,
  );
  if (pacedMachinery.ask !== askMachinery) setAskMachinery(pacedMachinery.ask);
  useFailureToast(
    isFailed(machineryAsked) ? machineryAsked : null,
    CRON_WORDS.readFailed.jobs,
    'overview-machinery',
  );
  const healthSummary = canMachinery ? pacedMachinery.value : undefined;
  // Held through the day's turn, as Machinery is through the minute's — but only for the season
  // asked for: a season just chosen loads, it never shows the last one's tiles meanwhile.
  const heldSummary = useHeldRead(
    useQuery(
      api.seasonWatch.homeSummary,
      canSeason ? { season, now: metricDayStart(metricDay(now)) } : 'skip',
    ),
    !canSeason,
  );
  const summary = heldSummary?.season === season ? heldSummary : undefined;
  // The sentinels' lows, through the console's read layer so a failure is its own answer. Asked only
  // of a viewer the read's capability admits (D275); for anyone else the row is left out.
  const canLows = can(SENTINEL_LOWS_CAPABILITY);
  const { lows: lowsAsked } = useConsoleReads({
    lows: canLows
      ? read(api.sentinelLows.forSeason, { season, now: metricDayStart(metricDay(now)) })
      : null,
  });
  // Held through the day's turn as the season tiles are, and only for the season asked for — but
  // never across a failure: a failed read is said at once, and its Try again loads afresh.
  const lowsFailed = isFailed(lowsAsked);
  const heldLows = useHeldRead(lowsFailed ? undefined : lowsAsked, !canLows || lowsFailed);
  const lowsRead = lowsFailed ? lowsAsked : heldLows?.season === season ? heldLows : undefined;
  const actions = useQuery(api.moderation.listActions, canAudit ? { limit: FEED_LIMIT } : 'skip');
  const system = useQuery(api.console.systemFeed, canAudit ? { limit: FEED_LIMIT } : 'skip');

  // Its own memo: the feed is a new array only when its rows change, so the live mark's *Last
  // checked* (which moves when the feed does) isn't moved by Machinery's minute or any other read.
  const feed = useMemo(
    () =>
      // The feed waits for people's rows; the machine's join them as soon as they land.
      actions
        ? mergeFeed(feedFromActions(actions), system ? feedFromSystem(system) : [], FEED_LIMIT)
        : undefined,
    [actions, system],
  );

  // A chosen season that is over: its tiles never waited.
  const past = season < seasonOf(now);

  return useMemo(() => {
    const facts = summary ? seasonFromSummary(summary, past) : undefined;
    // Every console viewer holds `season.summary`; were one not to, the tiles say *Not recorded yet*.
    const tile = <T>(value: T | undefined): T | undefined | null => (canSeason ? value : null);
    return {
      inbox: overview ? inboxFromOverview(overview.inbox) : undefined,
      people: overview ? peopleFromOverview(overview.people) : undefined,
      // The intake rows lead; the Corpus counts and the task lanes fill in what they carry. Held
      // until every read lands: drawn from the intake rows alone, a built lane would jump from its
      // reason's rows to its tasks (Duplicates from bodies to pairs).
      // While the server is still filing its tasks (`pending`: the backfill) their counts are
      // short — zero before it starts — so the lanes read their reasons' rows until it is done,
      // as the sidebar and Inbox Zero draw no task count then.
      corpus:
        reviewCounts && corpusCounts && taskLanes
          ? corpusFromReviewCounts(
              reviewCounts,
              {
                ...corpusExtrasFrom(corpusCounts),
                // The season's Pre-Season Pass (B01-7d): the lanes read's, as the sidebar draws it.
                preIcePass: preIcePassOf(
                  taskLanes.pass,
                  {
                    recurrence: taskLanes.lanes.recurrence.open,
                    promotion: taskLanes.lanes.promotion.open,
                  },
                  minute,
                ),
              },
              taskLanes.pending
                ? null
                : {
                    duplicates: taskLanes.lanes.duplicates.open,
                    nameConflicts: taskLanes.lanes.nameConflicts.open,
                    classConflicts: taskLanes.lanes.classConflicts.open,
                    orphanBays: taskLanes.lanes.orphanBays.open,
                    chordRefits: taskLanes.lanes.chordRefits.open,
                    placeNames: taskLanes.lanes.placeNames.open,
                  },
            )
          : undefined,
      machinery: !canMachinery
        ? 'withheld'
        : healthSummary === undefined
          ? undefined
          : machineryFromSummary(healthSummary),
      watch: tile(facts?.watch),
      winter: tile(facts?.winter),
      imagery: tile(facts?.imagery),
      firstSkate: tile(facts?.firstSkate),
      lows: canLows ? lowsState(lowsRead) : 'withheld',
      feed,
    };
  }, [
    minute,
    overview,
    reviewCounts,
    corpusCounts,
    taskLanes,
    healthSummary,
    summary,
    feed,
    canMachinery,
    canSeason,
    past,
    canLows,
    lowsRead,
  ]);
}
