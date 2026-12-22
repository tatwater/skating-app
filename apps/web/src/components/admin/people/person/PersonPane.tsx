import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useOptionalShell } from '@/components/kit/app-shell';
import { routerTarget } from '@/lib/routerTarget';
import { useRole } from '@/lib/useRole';
import { viewerZone } from '@/lib/viewerZone';
import { PersonHistoryControls } from '../../history/useHistoryPages';
import { isFailed, read, readState, useConsoleReadSet } from '../../reads/consoleReads';
import { ID_SHAPE, useClockFor } from '../../reads/readArgs';
import { actionLabel } from '../../shell/actionLabels';
import { useHeldRead, useMinuteNow } from '../../shell/presence';
import { useUndo } from '../../shell/undo';
import type { RecordLinkTo } from '../record/RecordOpens';
import { RecordSheet, type RecordSheetProps } from '../record/RecordSheet';
import type { RecordSitting } from '../record/recordFollow';
import { consoleHref } from '../record/recordLinks';
import { type LinkTo, personHref } from './PersonFeeds';
import { PersonView } from './PersonView';
import { type PersonRead, shownName } from './personModel';
import { stravaInviteRow } from './stravaInvite';
import { usePersonHistoryControls } from './usePersonHistoryControls';
import { usePersonWrites } from './usePersonWrites';
import { watchInviteRows } from './watchInvite';

/**
 * **The person page, wired** — the detail pane for one person, standing alone in its route or beside
 * the People list. It takes the person's id and the path back to the list, runs the page's reads
 * through the console's one read layer (each loading, failed or answered on its own; one retry
 * registry; Sentry once per failure) and its writes through one action hook, and hands both to
 * `PersonView`.
 *
 * - **Reads**: `people.person` and `people.reportTrend` (`people.read`); `people.history`,
 *   `people.staffStats`, `people.staffSeason` and `people.decisions` (`audit.read`, skipped
 *   without it). Every one is asked at once — none waits on another's answer — and the two staff
 *   reads answer `null` for a skater, so the page never depends on the order they land in.
 * - **The clock**: the reads are asked at the minute the person was opened, held while the page
 *   stays open (a new minute never restarts a subscription); the words on the page ("1 day left")
 *   read the live minute.
 * - **Each person is a fresh mount**: a refusal, a busy lever, an open dialog, the decisions asked
 *   for and the held minute belong to the person they were for — the router keeps a route's
 *   component across a change of params, and the list swaps the id in place.
 * - **An id of the wrong shape** never reaches a query: it is *No such person* at once.
 */
export type PersonPaneProps = {
  /** The person's id, from the route. */
  userId: string;
  /** Where the page's way back goes (the People list, with its lane). */
  returnTo?: string;
  className?: string;
  /** The record sheet's sitting the page opens on: Back from a link the sheet followed. */
  recordSitting?: RecordSitting | null;
  /** A console link the record sheet followed in place (the route keeps the sitting, then goes). */
  onFollowRecord?: RecordSheetProps['onFollow'];
  /**
   * The operator closed the record sheet, or the item its sitting names isn't this person's (the
   * route drops a kept sitting from the address).
   */
  onRecordClosed?: () => void;
};

/** How many decisions a page asks for first, and the most a page may hold. */
const DECISIONS_FIRST = 25;
const DECISIONS_MOST = 100;
/** History's rows (the read's default). */
const HISTORY_ROWS = 50;

export function PersonPane(props: PersonPaneProps) {
  return <PersonPage key={props.userId} {...props} />;
}

function PersonPage({
  userId,
  returnTo,
  className,
  recordSitting = null,
  onFollowRecord,
  onRecordClosed,
}: PersonPaneProps) {
  const { can, userId: viewerId } = useRole();
  const live = useMinuteNow();
  // The minute this person was opened, held while the page stays open.
  const held = useClockFor(userId);
  const [decisionRows, setDecisionRows] = useState(DECISIONS_FIRST);
  const valid = ID_SHAPE.test(userId);
  const id = userId as Id<'profiles'>;
  const audit = can('audit.read');
  const people = can('people.read');
  // The reader's zone: the trend's months and the staff weeks are counted in their own days.
  const timeZone = viewerZone();

  const { reads } = useConsoleReadSet({
    person: valid && people ? read(api.people.person, { userId: id, now: held }) : null,
    // The trend's months are the reader's own (the zone only re-labels the rows the read takes).
    trend:
      valid && people ? read(api.people.reportTrend, { userId: id, now: held, timeZone }) : null,
    history: valid && audit ? read(api.people.history, { userId: id, limit: HISTORY_ROWS }) : null,
    staffStats:
      valid && audit ? read(api.people.staffStats, { userId: id, now: held, timeZone }) : null,
    staffSeason: valid && audit ? read(api.people.staffSeason, { userId: id, now: held }) : null,
    decisions:
      valid && audit ? read(api.people.decisions, { userId: id, limit: decisionRows }) : null,
    // Whether the record's other two lists hold anything, for the *On the record* row — cheap, so
    // it stays live; the counts are the sheet's, read once it opens.
    recordPresence: valid && people ? read(api.contentRecord.recordPresence, { userId: id }) : null,
    // The Strava gate's row (D481): an admin's alone.
    strava: valid && can('people.strava') ? read(api.stravaGate.forPerson, { userId: id }) : null,
    // The watch makers' invitation rows: an admin's alone, as Strava's.
    watch: valid && can('people.watch') ? read(api.watchGate.forPerson, { userId: id }) : null,
  });
  // Open as the page opens when it came back to a sitting a followed link left.
  const [recordOpen, setRecordOpen] = useState(recordSitting !== null);
  const shell = useOptionalShell();
  // History's filter and its Older pages (board 5.4 Body | History | Filters), for its block.
  const historyControls = usePersonHistoryControls(
    userId,
    HISTORY_ROWS,
    valid && audit ? reads.history : null,
  );

  // *Show more* asks a larger page, a new subscription: the rows already drawn hold while it loads,
  // so the list (and the button holding focus) never blanks into a skeleton.
  const heldDecisions = useHeldRead(
    isFailed(reads.decisions) ? undefined : reads.decisions,
    !valid || !audit,
  );
  const decisions = reads.decisions === undefined ? heldDecisions : reads.decisions;

  const person = reads.person;
  const loaded =
    person === undefined || person === null || isFailed(person) ? null : (person as PersonRead);
  // The write path's person, rebuilt only when what it names changes (not on every render).
  const targetId = loaded?.userId ?? null;
  // The receipts name them as the page does: the handle for an account with no name on it.
  const targetName = loaded === null ? null : shownName(loaded);
  const targetDefault = loaded?.rights.defaultBountyLimit ?? null;
  const target = useMemo(
    () =>
      targetId === null || targetName === null || targetDefault === null
        ? null
        : { userId: targetId, displayName: targetName, defaultBountyLimit: targetDefault },
    [targetId, targetName, targetDefault],
  );
  const onAct = usePersonWrites(target, live);
  const { undo } = useUndo();
  const back = returnTo ?? personHref({ kind: 'people' });
  const linkTo: LinkTo = (to) => (
    // The way back carries the list's lane and search as its query.
    <Link {...routerTarget(to.kind === 'people' ? back : personHref(to))} />
  );
  // The record sheet's *Opens* (8.10): the console pages this viewer may open, through the router.
  const opensCan = useMemo(
    () => ({ body: can('body.read'), people: can('people.read'), inbox: can('inbox.read') }),
    [can],
  );
  const recordLinkTo: RecordLinkTo = (to) => <Link {...routerTarget(consoleHref(to))} />;

  // A secondary read: its value, or nothing to add while on its way, failed or empty (`readState`).
  const presenceState = readState(reads.recordPresence);
  const presence = presenceState.kind === 'value' ? presenceState.value : null;
  // The Strava row is a secondary read too: no row while on its way or failed.
  const stravaState = readState(reads.strava);
  const strava = stravaState.kind === 'value' ? stravaState.value : null;
  const watchState = readState(reads.watch);
  const watch = watchState.kind === 'value' ? watchState.value : null;
  // The person the record sheet is about, held through a blink of the person read (a failure, a
  // retry): an open sitting never unmounts under the operator, taking its open item and every row
  // restored in it along. The page is keyed on the person, so what is held is always theirs.
  const sheetPerson = useHeldRead(loaded ?? undefined, !valid || !people);
  // The record sheet's subject, rebuilt only when what it names changes: the sheet's item view and
  // its write path key on it.
  const subjectId = sheetPerson?.userId ?? null;
  const subjectName = sheetPerson?.displayName ?? null;
  const subjectHandle = sheetPerson?.username ?? null;
  const subjectImage = sheetPerson?.profileImageUrl ?? null;
  const subject = useMemo(
    () =>
      subjectId === null
        ? null
        : {
            userId: subjectId,
            displayName: subjectName,
            username: subjectHandle,
            profileImageUrl: subjectImage,
          },
    [subjectId, subjectName, subjectHandle, subjectImage],
  );
  return (
    <PersonHistoryControls.Provider value={historyControls}>
      <PersonView
        // A malformed id, or a viewer without the read, is no such person to this page.
        person={!valid || !people ? null : person}
        trend={reads.trend}
        history={audit ? reads.history : 'not-shown'}
        // Without the audit read the staff reads aren't asked: no strip, no Decisions — never a
        // skeleton waiting on a read that will not come.
        staffStats={audit ? reads.staffStats : null}
        staffSeason={audit ? reads.staffSeason : null}
        decisions={audit ? decisions : 'not-shown'}
        now={live}
        viewerId={viewerId ?? null}
        linkTo={linkTo}
        onAct={onAct}
        onUndo={(row) =>
          undo({
            actionId: row.id,
            needsReason: row.undo.state === 'available' && row.undo.needsReason,
            what: actionLabel(row.action, row.targetType),
          })
        }
        {...(decisionRows < DECISIONS_MOST && {
          onMoreDecisions: () => setDecisionRows((n) => Math.min(DECISIONS_MOST, n * 2)),
        })}
        recordPresence={reads.recordPresence}
        onReviewRecord={() => setRecordOpen(true)}
        stravaRow={stravaInviteRow(strava)}
        watchRows={watchInviteRows(watch)}
        {...(className !== undefined && { className })}
      />
      {sheetPerson !== undefined && subject !== null && (
        <RecordSheet
          open={recordOpen}
          onOpenChange={(open) => {
            setRecordOpen(open);
            if (!open) onRecordClosed?.();
          }}
          opensCan={opensCan}
          linkTo={recordLinkTo}
          initial={recordSitting}
          {...(onRecordClosed !== undefined && { onInitialRefused: onRecordClosed })}
          {...(onFollowRecord !== undefined && {
            onFollow: (follow) => {
              setRecordOpen(false);
              // This person's own page is where the sheet already sits: closing it is the whole
              // way there, and the sitting goes with it (no page to come Back from).
              if (follow.to.kind === 'person' && follow.to.userId === id) {
                onRecordClosed?.();
                return;
              }
              // Closed for the page it leaves to — the sitting stays in the address for Back.
              onFollowRecord(follow);
            },
          })}
          subject={subject}
          standing={sheetPerson.hidden}
          pending={sheetPerson.pending.includes('verdicts') || (presence?.pending.length ?? 0) > 0}
          container={shell?.main ?? null}
        />
      )}
    </PersonHistoryControls.Provider>
  );
}
