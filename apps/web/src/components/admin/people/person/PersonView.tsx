import { ROLE_RANK } from '@skating/core';
import type { ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { ListEnd } from '@/components/kit/list-end';
import { Note } from '@/components/kit/note';
import { PersonLockup } from '@/components/kit/person-lockup';
import { SkeletonBlock, SkeletonText } from '@/components/kit/skeleton';
import { cn } from '@/lib/utils';

import { isFailed, type Loadable, readState } from '../../reads/consoleReads';
import { ReadNote } from '../../reads/ReadNote';
import type { RecordPresence } from '../record/recordModel';
import { FACT_WORDS } from './factWords';
import { SectionLevel } from './headingLevel';
import { LeverBlock } from './LeverBlock';
import { accountRows, canDoRows, type LeverRow, type PersonAction } from './levers';
import {
  DecisionsBlock,
  defaultLinkTo,
  GoLink,
  HistoryBlock,
  type LinkTo,
  OpenAbout,
} from './PersonFeeds';
import { SkaterStrip, StaffStrip } from './PersonStrips';
import {
  type ActionRow,
  countText,
  type DecisionsAnswer,
  dateWords,
  type HistoryRead,
  momentWords,
  type PersonRead,
  personName,
  type StaffSeasonRead,
  type StaffStatsRead,
  shownName,
  statusNoteWords,
  TRUST_WORDS,
  type TrendRead,
} from './personModel';
import { WORDS } from './personWords';
import { useActing } from './useActing';

/**
 * **The person page** (boards 8.1, 8.2, 8.5, 8.6): one person — a skater, or staff — as the detail
 * pane. Props only: `PersonPane` runs the reads and the writes and hands their states here.
 *
 * - **The head**: the face, the name with the handle under it, the trust class, and *Public profile*
 *   (a new tab) when the profile opens for this viewer — the profile read's own rule
 *   (`publicProfile`: not deleted, not leaving, not blocked either way), *Private profile* when it
 *   opens to their name and picture only. A status note under it for a suspension or a ban (who,
 *   when, why, when it lifts), or for an account on its way out.
 * - **The strips**: the skater's, then — on a staff page — the staffer's.
 * - **Two columns**: *Can do*, then what is open about them (only when something is), then on a staff
 *   page their History; on the right *Account*, then their History (a skater) or their Decisions
 *   (staff). A staff page is a skater's page plus the staff rows.
 * - **Every read states itself** in its own block; a person that failed to read says so with *Try
 *   again* while the History beside it stays up. No such person — an id of the wrong shape, or one
 *   with no account — says so, with the way back.
 */
export type PersonViewProps = {
  /** `null`: no such person. */
  person: Loadable<PersonRead | null>;
  trend: Loadable<TrendRead | null>;
  /** `'not-shown'` for a viewer who can't read the audit. */
  history: Loadable<HistoryRead | null> | 'not-shown';
  staffStats: Loadable<StaffStatsRead | null>;
  staffSeason: Loadable<StaffSeasonRead | null>;
  /**
   * `'not-shown'` for a viewer who can't read the audit; `null`: not staff, or no such person (the
   * server follow-up's answer) — no feed.
   */
  decisions: Loadable<DecisionsAnswer> | 'not-shown';
  /** The clock every time on the page is read against. */
  now: number;
  /** The zone times are written in; the reader's own when absent. */
  timeZone?: string;
  /** Who is looking: their own page has no levers on themselves. */
  viewerId: string | null;
  /** The router's link for each target; a plain `<a>` when absent. */
  linkTo?: LinkTo;
  /** Runs a write; resolves whether it landed (a refusal is a toast naming the person). */
  onAct: (action: PersonAction) => Promise<boolean>;
  /** A History or Decisions row's Undo. */
  onUndo: (row: ActionRow) => void;
  /** Asks for more decisions, while the read says there are more. */
  onMoreDecisions?: () => void;
  /** Whether Deleted and Reversed hold anything (`contentRecord.recordPresence`), for its row. */
  recordPresence?: Loadable<RecordPresence | null>;
  /** *On the record*'s *Review*: opens the record sheet. */
  onReviewRecord?: () => void;
  /** The Strava gate's row (D481, `stravaInvite.ts`), last in *Can do*; absent for a moderator. */
  stravaRow?: LeverRow | null;
  /** The watch makers' invitation rows (`watchInvite.ts`), after Strava's; none for a moderator. */
  watchRows?: readonly LeverRow[];
  className?: string;
};

/** The record's presence read, for its row: its value, `'failed'`, or nothing yet / nothing. */
function presenceOf(
  read: Loadable<RecordPresence | null> | undefined,
): RecordPresence | 'failed' | null {
  const state = readState(read);
  return state.kind === 'value' ? state.value : state.kind === 'failed' ? 'failed' : null;
}

export function PersonView({
  person,
  trend,
  history,
  staffStats,
  staffSeason,
  decisions,
  now,
  timeZone,
  viewerId,
  linkTo = defaultLinkTo,
  onAct,
  onUndo,
  onMoreDecisions,
  recordPresence,
  onReviewRecord,
  stravaRow = null,
  watchRows = [],
  className,
}: PersonViewProps) {
  const acting = useActing(onAct);
  const tz = timeZone !== undefined ? { timeZone } : {};

  let body: ReactNode;
  if (person === null) {
    body = (
      <div
        data-slot="no-such-person"
        className="flex flex-col items-start gap-(--space-3) pt-(--space-5)"
      >
        <ListEnd>{WORDS.noSuchPerson}</ListEnd>
        <GoLink to={{ kind: 'people' }} linkTo={linkTo}>
          People
        </GoLink>
      </div>
    );
  } else if (person === undefined) {
    body = <PersonSkeleton />;
  } else if (isFailed(person)) {
    // The failure's words are the note above the body (mounted always); the History stays up.
    body = <HistoryBlock history={history} now={now} {...tz} onUndo={onUndo} />;
  } else {
    const p = person as PersonRead;
    const staff = ROLE_RANK[p.role] >= ROLE_RANK.moderator;
    const self = viewerId !== null && viewerId === p.userId;
    const historyBlock = <HistoryBlock history={history} now={now} {...tz} onUndo={onUndo} />;
    const statsValue = staffStats === undefined || isFailed(staffStats) ? null : staffStats;
    body = (
      <SectionLevel.Provider value={3}>
        <PersonHead person={p} />
        <StatusNoteBlock person={p} now={now} {...tz} />
        <SkaterStrip person={p} trend={trend} />
        {staff && (
          <StaffStrip person={p} stats={staffStats} season={staffSeason} now={now} {...tz} />
        )}
        <div
          data-slot="person-columns"
          className="grid grid-cols-1 items-start gap-x-(--space-8) @2xl:grid-cols-2"
        >
          <div data-slot="person-left" className="flex min-w-0 flex-col">
            <LeverBlock
              title="Can do"
              rows={[
                ...canDoRows(p, { now, ...tz }),
                ...(stravaRow !== null ? [stravaRow] : []),
                ...watchRows,
              ]}
              person={p}
              acting={acting}
              now={now}
              {...tz}
            />
            <OpenAbout person={p} now={now} linkTo={linkTo} />
            {staff && historyBlock}
          </div>
          <div data-slot="person-right" className="flex min-w-0 flex-col">
            <LeverBlock
              title="Account"
              rows={accountRows(p, {
                now,
                ...tz,
                self,
                // On its way adds nothing; failed is never drawn as nothing (`readState`).
                presence: presenceOf(recordPresence),
              })}
              person={p}
              acting={acting}
              now={now}
              {...tz}
              {...(onReviewRecord !== undefined && { onReview: onReviewRecord })}
            />
            {staff
              ? decisions !== 'not-shown' &&
                decisions !== null && (
                  <DecisionsBlock
                    decisions={decisions}
                    thisWeek={
                      statsValue === null
                        ? null
                        : `${countText(statsValue.decisions.thisWeek)} this week`
                    }
                    now={now}
                    {...tz}
                    onUndo={onUndo}
                    onMore={onMoreDecisions}
                  />
                )
              : historyBlock}
          </div>
        </div>
      </SectionLevel.Provider>
    );
  }

  return (
    <article
      data-slot="person-pane"
      aria-busy={person === undefined || undefined}
      className={cn('@container flex h-full min-h-0 flex-col', className)}
    >
      <div
        data-slot="person-scroll"
        className="min-h-0 flex-1 overflow-y-auto px-(--space-5) pb-(--space-14)"
      >
        {/* Mounted in every state, as the kit's note asks: its words are announced when a failure
            puts them in, and when the read recovers and they go, focus on *Try again* stays in
            the region rather than dropping to the page with the unmounted button. */}
        <ReadNote reads={[person]} data-slot="person-error" className="pt-(--space-5) empty:p-0">
          {WORDS.personFailed}
        </ReadNote>
        {body}
      </div>
    </article>
  );
}

// ── The head ─────────────────────────────────────────────────────────────────────────────────

function PersonHead({ person }: { person: PersonRead }) {
  return (
    <header
      data-slot="person-head"
      // Its chips wrap under the name on a narrow pane rather than run over it.
      className="flex flex-wrap items-center gap-x-(--space-3_5) gap-y-(--space-2_5) border-0 border-b border-solid border-line py-(--space-3_5)"
    >
      <PersonLockup
        size="head"
        nameAs="h2"
        name={shownName(person)}
        handle={person.username}
        src={person.profileImageUrl}
      />
      <span className="ms-auto flex shrink-0 items-center gap-(--space-2_5)">
        {person.trustClass !== null && (
          <Badge variant="outline" tone="lit" data-slot="trust-class">
            {TRUST_WORDS[person.trustClass]}
          </Badge>
        )}
        {/* Whether it opens is the profile read's own rule, for this viewer (`publicProfile`). */}
        {person.publicProfile.opens && (
          <Button
            variant="link"
            size="xs"
            external
            data-slot="public-profile"
            data-private={person.publicProfile.private ? '' : undefined}
            nativeButton={false}
            render={<a href={person.publicProfile.path} target="_blank" rel="noreferrer" />}
          >
            {person.publicProfile.private ? FACT_WORDS.privateProfile : 'Public profile'}
          </Button>
        )}
      </span>
    </header>
  );
}

// ── The status note ──────────────────────────────────────────────────────────────────────────

function StatusNoteBlock({
  person,
  now,
  timeZone,
}: {
  person: PersonRead;
  now: number;
  timeZone?: string;
}) {
  if (person.status === 'deleted') {
    return (
      <Note data-slot="status-note" className="mt-(--space-3_5)">
        <strong>{WORDS.deleted}</strong>
        {person.deletedAt !== null ? ` · ${dateWords(person.deletedAt, now, timeZone)}` : ''}
      </Note>
    );
  }
  if (person.leavingUntil !== null) {
    return (
      <Note data-slot="status-note" className="mt-(--space-3_5)">
        <strong>{WORDS.leaving}</strong> ·{' '}
        {WORDS.deletedOn(momentWords(person.leavingUntil, now, timeZone))}
      </Note>
    );
  }
  const note = person.statusNote;
  if (note === null) return null;
  const w = statusNoteWords(note, now, timeZone);
  // A name still being prepared is words, never a face drawn from its initials.
  const unnamed = note.by !== null && personName(note.by) === null;
  return (
    <Note
      data-slot="status-note"
      tone={w.tone}
      className="mt-(--space-3_5) flex flex-col gap-(--space-2)"
    >
      <span className="flex flex-wrap items-center gap-(--space-2_5)">
        <Badge tone={w.tone} data-slot="status-badge">
          {w.badge}
        </Badge>
        <span data-slot="status-reason">
          Reason:{' '}
          {w.reason !== null ? (
            <strong className="font-regular">“{w.reason}”</strong>
          ) : (
            WORDS.notRecorded
          )}
        </span>
      </span>
      <span
        data-slot="status-by"
        className="flex flex-wrap items-center gap-(--space-2_5) text-assist text-fg3"
      >
        {w.by === null ? (
          // The start lies past the rows the read walked (`atCapped`): "can't say", not "not recorded".
          <span>{note.atCapped ? WORDS.whoAndWhenTooOld : WORDS.whoAndWhenUnrecorded}</span>
        ) : (
          <>
            <span className="inline-flex items-center gap-(--space-1_5) text-fg1">
              {w.by === 'system' ? (
                WORDS.system
              ) : unnamed ? (
                w.by.name
              ) : (
                <PersonLockup size="sm" name={w.by.name} src={w.by.src} />
              )}
              {w.by !== 'system' && w.by.via !== null && (
                <>
                  {' via '}
                  <span className="font-(family-name:--family-mono) text-mono-sm">{w.by.via}</span>
                </>
              )}
            </span>
            <span>{w.when ?? WORDS.whenUnrecorded}</span>
          </>
        )}
      </span>
      {w.lifts !== null && (
        <span data-slot="status-lifts" className="text-assist text-fg3">
          {w.lifts}
        </span>
      )}
    </Note>
  );
}

// ── Loading ──────────────────────────────────────────────────────────────────────────────────

function PersonSkeleton() {
  return (
    <div data-slot="person-loading" className="flex flex-col gap-(--space-4) pt-(--space-3_5)">
      <span className="flex items-center gap-(--space-2_5)">
        <SkeletonBlock className="size-avatar-xl rounded-full" />
        <SkeletonText className="w-[12rem] text-logo" />
      </span>
      <SkeletonBlock className="h-(--space-14)" />
      <SkeletonBlock className="h-[12rem]" />
    </div>
  );
}
