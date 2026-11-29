import { api } from '@skating/convex/api';
import {
  type Capability,
  metricDay,
  metricDayStart,
  SENTINEL_LOWS_CAPABILITY,
  seasonOf,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useMemo } from 'react';

import { seasonFromSummary } from '@/components/admin/season/seasonFacts';
import { lowsState } from '@/components/admin/season/sentinelLowsModel';

import { useHealthSummary } from '../machinery/healthSummary';
import { ledgerAccessOf, seesDollars } from '../machinery/ledger/ledgerGates';
import { useLedgerTotalsRead } from '../machinery/ledgerTotals';
import { isFailed, read, useConsoleReads } from '../reads/consoleReads';

import { minuteOf } from '../reads/readArgs';
import { useHeldRead } from '../shell/presence';
import type { OverviewHomeData } from './OverviewHome';
import {
  corpusExtrasFrom,
  corpusFromReviewCounts,
  costOf,
  feedFromActions,
  feedFromSystem,
  inboxFromOverview,
  machineryFromSummary,
  mergeFeed,
  peopleFromOverview,
  preIcePassOf,
} from './overviewData';

/** How many feed rows Home reads: more than a tall screen shows, well under the server's cap. */
export const FEED_LIMIT = 50;

/** The Home blocks the reads serve. */
export type HomeReads = OverviewHomeData;

/**
 * Home's reads: the Inbox and People counts (`console.overview`), the Corpus tasks
 * (`waterBodies.reviewQueueCounts` and `console.corpusCounts`), Machinery (the console's one read
 * of `machineryHealth.summary`, `useHealthSummary`: read once per tab in `ConsoleLayout`, on the
 * ten-minute read clock and paced — this page asks nothing of its own, and a failure is that read's
 * one toast), the season's four (`seasonWatch.homeSummary`), the sentinels' lows
 * (`sentinelLows.forSeason`, through the console's read layer: four answers), the audit trail —
 * people's actions (`moderation.listActions`) and the machine's (`console.systemFeed`) in time
 * order — and the cost block: the Cost ledger's small read (`ledger.totals`, through
 * `useLedgerTotalsRead`, the same paced read Machinery's frame mounts — one per tab, since a tab is on
 * one route or the other; no summary or per-minute read of its own). It is asked only of a viewer
 * holding `machinery.read`: anyone else gets the block `'withheld'` — nothing asked, nothing toasted.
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
   * The page's clock. The Corpus task lanes read it rounded to the minute, and the season tiles rounded to the UTC day: a job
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
  // each minute's new subscription.
  const taskLanes = useHeldRead(
    useQuery(api.corpusTasks.lanes, canCorpus ? { now: minute } : 'skip'),
    !canCorpus,
  );
  // Machinery: the console's one summary read (`ConsoleLayout`), never a second subscription here.
  const shared = useHealthSummary().summary;
  const healthSummary = canMachinery ? shared : undefined;
  // Held through the day's turn — but only for the season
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
  // The cost block: the ledger's small read, paced; never asked of a viewer who doesn't see dollars.
  const ledger = useLedgerTotalsRead(seesDollars(ledgerAccessOf(can)));
  // The month the block's *this month* and *By month* end on (a new month re-derives, not a new read).
  const month = new Date(now).toISOString().slice(0, 7);
  const actions = useQuery(api.moderation.listActions, canAudit ? { limit: FEED_LIMIT } : 'skip');
  const system = useQuery(api.console.systemFeed, canAudit ? { limit: FEED_LIMIT } : 'skip');

  // Its own memo: the feed is a new array only when its rows change, so the live mark's *Last
  // checked* (which moves when the feed does) isn't moved by any other read.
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
      cost: costOf(ledger, Date.parse(`${month}-01T00:00:00Z`)),
      feed,
    };
  }, [
    ledger,
    minute,
    month,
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
