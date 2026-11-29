import { HEALTH_WORD_TONE, type HealthTone, PASS_NAME } from '@skating/core';
import type { ComponentProps } from 'react';

import { StatusDot, type StatusDotTone } from '@/components/kit/status-dot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { shortAge } from '@/lib/ages';

import { HEALTH_WORD_TAIL, needsHandWords, retryingWords } from '../machinery/words/machineryWords';
import { CountCard, CountFoot, CountRow, RowLink, SectionNote } from './CountCard';
import {
  type CorpusCardData,
  INBOX_LANE_LABEL,
  INBOX_LANES,
  type InboxCardData,
  inboxFootAges,
  inboxTotal,
  type JobRow,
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

/** A word's square and ink, by its tone: red needs a person, amber retries, the rest quiet. */
const LOOK: Record<HealthTone, { dot: StatusDotTone; tone: ValueTone }> = {
  red: { dot: 'bad', tone: 'bad' },
  amber: { dot: 'warn', tone: 'warn' },
  live: { dot: 'quiet', tone: 'default' },
  ok: { dot: 'quiet', tone: 'dim' },
  quiet: { dot: 'hollow', tone: 'dim' },
};

/** A row's word: the one table every Machinery page reads, lower case as a row's status is. */
export const jobWord = (job: Pick<JobRow, 'state'>): string => HEALTH_WORD_TAIL[job.state];

/**
 * The card's two counts at the rule's end — how many need a hand (red: a person has to step in) and
 * how many are retrying (amber: failed, and will try again on their own); nothing when both are 0.
 */
function MachineryCounts({ counts }: { counts: MachineryCardData['counts'] }) {
  if (counts.needsHand === 0 && counts.retrying === 0) return null;
  return (
    <SectionNote data-slot="machinery-counts">
      {counts.needsHand > 0 && <span className="text-bad">{needsHandWords(counts.needsHand)}</span>}
      {counts.needsHand > 0 && counts.retrying > 0 && ' · '}
      {counts.retrying > 0 && <span className="text-warn">{retryingWords(counts.retrying)}</span>}
    </SectionNote>
  );
}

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
    return <CountCard title="Machinery" columns={columns} loadingRows={6} {...props} />;
  // Nothing recorded to read yet: say so, with no link to a health page that doesn't exist.
  if (data === null) {
    return (
      <CountCard title="Machinery" columns={columns} {...props}>
        <CountFoot data-slot="machinery-absent">Not recorded yet</CountFoot>
      </CountCard>
    );
  }
  return (
    <CountCard
      title="Machinery"
      columns={columns}
      end={<MachineryCounts counts={data.counts} />}
      {...props}
    >
      {data.jobs.map((job) => {
        const look = LOOK[HEALTH_WORD_TONE[job.state]];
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
            // A laptop run's row opens its run in Machinery; a cron's, where that cron is looked
            // after (its family's page, else Health's runs drawer on it).
            {...(job.runId !== undefined
              ? { to: { kind: 'machinery', run: job.runId, listedIn: job.listedIn ?? null } }
              : job.job !== undefined && { to: { kind: 'cron', job: job.job } })}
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
