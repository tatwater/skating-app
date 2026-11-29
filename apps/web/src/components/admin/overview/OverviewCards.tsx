import { PASS_NAME } from '@skating/core';
import type { ComponentProps } from 'react';

import { StatusDot, type StatusDotTone } from '@/components/kit/status-dot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { shortAge } from '@/lib/ages';

import { CountCard, CountFoot, CountRow, RowLink, SectionNote } from './CountCard';
import {
  type CorpusCardData,
  INBOX_LANE_LABEL,
  INBOX_LANES,
  type InboxCardData,
  inboxFootAges,
  inboxTotal,
  type JobRow,
  type JobState,
  jobWhen,
  type MachineryCardData,
  type PeopleCardData,
  suspensionDetail,
} from './overviewData';
import { countText, countTone, dayMonth, sumCounts, type ValueTone } from './overviewModel';

/**
 * Home's four count cards: Inbox by lane, Corpus by task, Machinery by job, People. Each takes its
 * view model, or `undefined` while it loads (the rows hold their place).
 */

type CardProps<T> = Omit<ComponentProps<'section'>, 'title' | 'children'> & { data: T | undefined };

// ── Inbox ────────────────────────────────────────────────────────────────────────────────────

export function InboxCard({ data, now, ...props }: CardProps<InboxCardData> & { now: number }) {
  if (data === undefined) return <CountCard title="Inbox" loadingRows={7} {...props} />;
  // The items' backfill not yet concluded: a count may be short, so none is drawn — never a number
  // (the People card's rule).
  if (data.pending) {
    return (
      <CountCard title="Inbox" {...props}>
        <CountRow label="Still being prepared" value="" tone="dim" to={{ kind: 'inbox' }} />
      </CountCard>
    );
  }
  const total = inboxTotal(data);
  const ages = inboxFootAges(data, now);
  return (
    <CountCard title="Inbox" end={<SectionNote>{countText(total)} open</SectionNote>} {...props}>
      {INBOX_LANES.map((lane) => {
        const count = data.lanes[lane];
        // A lane the viewer can't open isn't drawn at all — no "admin" mark, no empty row.
        if (count === null) return null;
        return (
          <CountRow
            key={lane}
            label={INBOX_LANE_LABEL[lane]}
            value={countText(count)}
            // Safety is red the moment anything waits in it.
            tone={countTone(count, lane === 'safety' ? 'bad' : 'default')}
            to={{ kind: 'inbox', lane }}
          />
        );
      })}
      {ages !== null && (
        <CountFoot>
          Oldest open {shortAge(ages.oldestMs)}
          {ages.medianMs !== null && <> · median age {shortAge(ages.medianMs)}</>}
        </CountFoot>
      )}
    </CountCard>
  );
}

// ── Corpus ───────────────────────────────────────────────────────────────────────────────────

export function CorpusCard({ data, ...props }: CardProps<CorpusCardData>) {
  if (data === undefined) return <CountCard title="Corpus" loadingRows={9} {...props} />;
  const pass = data.preIcePass;
  return (
    <CountCard
      title="Corpus"
      end={
        data.campaignAt !== null ? (
          <SectionNote>Campaign {dayMonth(data.campaignAt)}</SectionNote>
        ) : undefined
      }
      {...props}
    >
      <CountRow
        label="Duplicates"
        value={countText(data.duplicates)}
        tone={countTone(data.duplicates)}
        to={{ kind: 'corpus', task: 'duplicates' }}
      />
      <CountRow
        label="Name conflicts"
        value={countText(data.nameConflicts)}
        tone={countTone(data.nameConflicts)}
        to={{ kind: 'corpus', task: 'nameConflicts' }}
      />
      <CountRow
        label={
          <Tooltip>
            <TooltipTrigger variant="text" render={<span />}>
              Class conflicts
            </TooltipTrigger>
            <TooltipContent>The catalogs disagree on what kind of water it is</TooltipContent>
          </Tooltip>
        }
        value={countText(data.classConflicts)}
        tone={countTone(data.classConflicts)}
        to={{ kind: 'corpus', task: 'classConflicts' }}
      />
      <CountRow
        label={
          <Tooltip>
            <TooltipTrigger variant="text" render={<span />}>
              Contested as water
            </TooltipTrigger>
            <TooltipContent>A catalog says it isn’t a lake or pond at all</TooltipContent>
          </Tooltip>
        }
        value={countText(data.contested)}
        tone={countTone(data.contested)}
        to={{ kind: 'corpus', task: 'contested' }}
      />
      <CountRow
        label="Orphan bays"
        value={countText(data.orphanBays)}
        tone={countTone(data.orphanBays)}
        to={{ kind: 'corpus', task: 'orphanBays' }}
      />
      {data.chordRefits !== null && (
        <CountRow
          label="Chord re-fits"
          value={countText(data.chordRefits)}
          // A re-fit waits on a person.
          tone={countTone(data.chordRefits, 'warn')}
          to={{ kind: 'corpus', task: 'chordRefits' }}
        />
      )}
      {data.placeNames !== null && (
        <CountRow
          label="Place names from the emails"
          value={countText(data.placeNames)}
          tone={countTone(data.placeNames)}
          to={{ kind: 'corpus', task: 'placeNames' }}
        />
      )}
      {pass !== null && (
        <CountRow
          label={PASS_NAME}
          value={pass.value}
          tone={pass.tone}
          to={{
            kind: 'corpus',
            task: 'preIcePass',
            lane: pass.lane,
            ...(pass.tab !== null && { tab: pass.tab }),
          }}
        />
      )}
      {data.enrichment !== null && (
        <CountRow
          label="Awaiting enrichment"
          value={countText(data.enrichment)}
          tone={countTone(data.enrichment)}
          to={{ kind: 'corpus', task: 'enrichment' }}
        />
      )}
    </CountCard>
  );
}

// ── Machinery ────────────────────────────────────────────────────────────────────────────────

const JOB: Record<JobState, { dot: StatusDotTone; tone: ValueTone; word: string }> = {
  stalled: { dot: 'bad', tone: 'bad', word: 'stalled' },
  failed: { dot: 'bad', tone: 'bad', word: 'failed' },
  late: { dot: 'warn', tone: 'warn', word: 'late' },
  retried: { dot: 'warn', tone: 'warn', word: 'retried' },
  running: { dot: 'quiet', tone: 'default', word: 'running' },
  ok: { dot: 'quiet', tone: 'dim', word: 'ok' },
  never: { dot: 'hollow', tone: 'dim', word: 'not run' },
};

/**
 * The rows read from the cron backbone (`machinery.ts`' `IMAGERY_CARD_JOBS` and `WEATHER_CARD_JOBS`): with no tick recorded
 * yet they say so (*not recorded yet*), never *not run* — the cron may well have run before the
 * recording began. The other rows keep their own *not run*.
 */
const CRON_ROW_IDS: ReadonlySet<string> = new Set([
  'imagery-poll',
  'imagery-pump',
  'imagery-index',
  'weather-nws',
  'weather-hazards',
  'weather-append',
  'weather-bays',
  'weather-repair',
  'weather-registry',
  'season-watch',
]);
const NOT_RECORDED_YET = 'not recorded yet';

/** A row's word: its state's, but a backbone cron's `never` is *not recorded yet*. */
export const jobWord = (job: Pick<JobRow, 'id' | 'state'>): string =>
  job.state === 'never' && CRON_ROW_IDS.has(job.id) ? NOT_RECORDED_YET : JOB[job.state].word;

export function MachineryCard({
  data,
  now,
  ...props
}: Omit<CardProps<MachineryCardData>, 'data'> & {
  data: MachineryCardData | null | undefined;
  /** The instant each job's time is written against, in the reader's zone. */
  now: number;
}) {
  // The status is a column of its own, right-aligned; the time a fixed column after it, wide
  // enough for a weekday and a time ("Sat 22:14").
  const columns = 'minmax(0, 1fr) auto 4.75rem';
  if (data === undefined)
    return <CountCard title="Machinery" columns={columns} loadingRows={8} {...props} />;
  // No read serves the jobs yet: say so, with no link to a health page that doesn't exist.
  if (data === null) {
    return (
      <CountCard title="Machinery" columns={columns} {...props}>
        <CountFoot data-slot="machinery-absent">Not recorded yet</CountFoot>
      </CountCard>
    );
  }
  return (
    <CountCard title="Machinery" columns={columns} {...props}>
      {data.jobs.map((job) => {
        const look = JOB[job.state];
        return (
          <CountRow
            key={job.id}
            data-state={job.state}
            mark={<StatusDot tone={look.dot} />}
            label={job.name}
            detail={jobWord(job)}
            detailTone={look.tone}
            value={jobWhen(job.at, now)}
            tone="dim"
            // The corpus import row opens its run in Machinery.
            {...(job.runId !== undefined && { to: { kind: 'machinery', run: job.runId } })}
          />
        );
      })}
      <CountFoot action={<RowLink to={{ kind: 'machinery' }}>Health</RowLink>}>
        {data.more > 0
          ? `And ${data.more} more${data.moreAllOk ? ', all ok' : ''}`
          : 'Every job is listed'}
      </CountFoot>
    </CountCard>
  );
}

// ── People ───────────────────────────────────────────────────────────────────────────────────

export function PeopleCard({ data, ...props }: CardProps<PeopleCardData>) {
  if (data === undefined) return <CountCard title="People" loadingRows={7} {...props} />;
  const staff = sumCounts([data.admins, data.moderators]);
  const suspension = suspensionDetail(data.suspended, data.nextSuspensionEnds, dayMonth);
  const end =
    data.totalUsers != null ? (
      <SectionNote>{countText(data.totalUsers)} users</SectionNote>
    ) : undefined;
  // A backfill not yet finished: the figures resting on it may be wrong, so none is drawn — never a
  // number. Every figure rests on the rows; only Flagged people rests on the flags' subjects too (as
  // the People lanes' own counts say it).
  const flagsPending = data.pending.includes('flagSubjects');
  if (data.pending.includes('rows')) {
    return (
      <CountCard title="People" end={end} {...props}>
        <CountRow label="Still being prepared" value="" tone="dim" to={{ kind: 'people' }} />
      </CountCard>
    );
  }
  return (
    <CountCard title="People" end={end} {...props}>
      <CountRow
        label="Staff"
        detail={`${countText(data.admins)} admin · ${countText(data.moderators)} mod`}
        value={countText(staff)}
        tone={countTone(staff)}
        to={{ kind: 'people', list: 'staff' }}
      />
      <CountRow
        label="New this week"
        value={countText(data.newThisWeek)}
        tone={countTone(data.newThisWeek)}
        to={{ kind: 'people', list: 'new' }}
      />
      <CountRow
        label="Suspended"
        detail={suspension ?? undefined}
        value={countText(data.suspended)}
        tone={countTone(data.suspended, 'warn')}
        to={{ kind: 'people', list: 'suspended' }}
      />
      <CountRow
        label="Banned"
        value={countText(data.banned)}
        tone={countTone(data.banned)}
        to={{ kind: 'people', list: 'banned' }}
      />
      <CountRow
        label="Flagged people"
        detail={
          flagsPending ? (
            'Still being prepared'
          ) : (
            <RowLink to={{ kind: 'inbox', lane: 'contentFlags' }}>Inbox</RowLink>
          )
        }
        value={flagsPending ? '' : countText(data.flaggedPeople)}
        tone={flagsPending ? 'dim' : countTone(data.flaggedPeople)}
      />
      {data.appealsOpen !== null && (
        <CountRow
          label="Appeals open"
          detail={<RowLink to={{ kind: 'inbox', lane: 'support' }}>Support</RowLink>}
          value={countText(data.appealsOpen)}
          tone={countTone(data.appealsOpen)}
        />
      )}
      <CountRow
        label="Leaving · 30-day window"
        value={countText(data.leaving)}
        tone={countTone(data.leaving)}
        to={{ kind: 'people', list: 'leaving' }}
      />
    </CountCard>
  );
}
