import type { ReactNode } from 'react';
import { RunError } from '@/components/kit/log';
import { Note } from '@/components/kit/note';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import { StatRow, StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { PersonName } from '@/components/PersonName';
import { cn } from '@/lib/utils';
import { dayClock } from '../crons/cronFormat';
import { type FamilyStatView, totalWords } from '../family/familyModel';
import { ParkedTable, ReadFailedSection } from '../family/ParkedTable';
import type {
  ClerkTallyView,
  ClerkTroubleView,
  ParkedLockupView,
  ParkedPersonView,
  PersonView,
  ResetRowView,
  TallySide,
} from './peopleModel';
import * as P from './peopleWords';

/** A lockup's sentence as `RunError`'s prop: the model's words, never an error object's. */
const messageOf = ({ message }: { message: string }) => ({ message });

/**
 * **Machinery › People's own sections** (B01-8i, board 6.13): the head's five numbers with *People →*
 * (the spec's band), *Reset this week* (each person a circle and their name, *Open in People →*), the
 * parked note and its error lockup, *Parked* (the shared table), the Clerk check's *What it found* (a
 * tally both ways, counts only) and its trouble with the retry ladder, and *What had drifted*. People
 * are named only on the suspension resets, every name masked from analytics (`PersonName`).
 */

const KICK =
  'text-kick leading-none font-medium tracking-kick whitespace-nowrap text-fg3 uppercase';

/** The head's numbers on the kit's ruled row, *People →* at its end. */
export function PeopleHead({
  stats,
  peopleLink,
}: {
  stats: readonly FamilyStatView[];
  peopleLink: ReactNode;
}) {
  return (
    <div
      data-slot="people-head"
      className="flex items-start gap-(--space-4) px-gutter pt-(--space-3_5) pb-(--space-3_5)"
    >
      <StatRow className="min-w-0 flex-1">
        {stats.map((s) => (
          <StatTile
            key={s.key}
            data-slot={`head-${s.key}`}
            label={s.label}
            value={s.value}
            {...(s.unit !== undefined && { unit: s.unit })}
            {...(s.tone !== undefined && s.tone !== 'default' && { tone: s.tone })}
            {...(s.sub !== undefined && { sub: s.sub })}
          />
        ))}
      </StatRow>
      <span className="shrink-0">{peopleLink}</span>
    </div>
  );
}

/** A column drawn only where the pane is wide enough for it (inside an `@container`). */
const WIDE_ONLY = '@max-[32rem]:hidden';

/**
 * A person on a reset's row: their circle and name for a viewer who may see people, else *Someone*;
 * the handle wraps under the name in a narrow cell. `narrowSub` is what the hidden columns said, drawn
 * under the person only where they're hidden.
 */
function Person({ person, narrowSub }: { person: PersonView; narrowSub?: string }) {
  const named = person.name ?? person.handle;
  return (
    <span className="flex min-w-0 flex-col gap-(--space-1)">
      {named === null ? (
        <span data-slot="person-unnamed" className="text-fg3">
          {P.SOMEONE}
        </span>
      ) : (
        <PersonLockup
          data-slot="reset-person"
          className="flex-wrap whitespace-normal"
          name={named}
          handle={person.name === null ? undefined : (person.handle ?? undefined)}
          src={person.imageUrl}
        />
      )}
      {narrowSub !== undefined && (
        <span
          data-slot="reset-narrow-times"
          className="hidden font-(family-name:--family-mono) text-mono-sm leading-tight text-fg3 @max-[32rem]:block"
        >
          {narrowSub}
        </span>
      )}
    </span>
  );
}

/** *Open in People →* for a person this viewer may see; nothing otherwise. */
type OpenPerson = (userId: string) => ReactNode;

/**
 * **Reset this week**: the sweep's history rows of the last seven days, newest first — who, when the
 * suspension ended, when it was reset, and *Open in People →*; the assist under it says what the
 * history row reads. Nothing while the read isn't in (its toast said if it failed).
 */
export function ResetThisWeek({
  rows,
  count,
  scanCapped,
  openPerson,
}: {
  rows: readonly ResetRowView[];
  count: { n: number; capped: boolean };
  /** The week held more history than the read looks at: the count is a floor, none is not nobody. */
  scanCapped: boolean;
  openPerson: OpenPerson;
}) {
  const short = [
    ...(count.capped ? [P.moreThanListed(rows.length)] : []),
    ...(scanCapped && rows.length > 0 ? [P.NEWEST_HISTORY_READ] : []),
  ];
  return (
    <Section
      data-slot="people-resets"
      title={P.RESET_THIS_WEEK}
      count={{ count: count.n, capped: count.capped || scanCapped }}
    >
      {rows.length === 0 ? (
        <p data-slot="people-resets-empty" className="m-0 text-assist leading-list text-fg3">
          {scanCapped ? P.NONE_IN_NEWEST : P.NOBODY_RESET}
        </p>
      ) : (
        // A narrow pane (a phone) folds the two times under the person, so nothing scrolls sideways.
        <div className="@container">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{P.USER}</TableHead>
                <TableHead className={WIDE_ONLY}>{P.SUSPENDED_UNTIL}</TableHead>
                <TableHead className={WIDE_ONLY}>{P.RESET_AT}</TableHead>
                <TableHead>
                  <span className="sr-only">{P.OPEN_IN_PEOPLE}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key} data-slot="reset-row">
                  <TableCell className="align-top whitespace-normal">
                    <Person
                      person={r}
                      narrowSub={`${P.SUSPENDED_UNTIL} ${r.until} · ${P.RESET_AT} ${r.resetAt}`}
                    />
                  </TableCell>
                  <TableCell mono className={cn('align-top', WIDE_ONLY)}>
                    {r.until}
                  </TableCell>
                  <TableCell mono className={cn('align-top', WIDE_ONLY)}>
                    {r.resetAt}
                  </TableCell>
                  <TableCell align="end" className="align-top">
                    {r.userId === null ? null : openPerson(r.userId)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {short.length > 0 && (
        <p
          data-slot="people-resets-short"
          className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3"
        >
          {short.join(' ')}
        </p>
      )}
      <p
        data-slot="people-resets-assist"
        className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3"
      >
        {P.RESET_ASSIST}
      </p>
    </Section>
  );
}

/**
 * **What parked means for the person**, a plain note (nothing here is irreversible): they can already
 * use the app — a suspension that ran its course ends the moment it's read — and what's stuck is the
 * stored status the People lists read. The one parked person by first name (masked), else *They*.
 */
export function ParkedNote({ name }: { name: string | null }) {
  return (
    <Note data-slot="people-parked-note">
      {name === null ? P.THEY : <PersonName>{name}</PersonName>} {P.CAN_ALREADY}{' '}
      {P.PARKED_NOTE_TAIL} {name === null ? P.THEM : <PersonName>{name}</PersonName>}{' '}
      {P.AS_SUSPENDED}
    </Note>
  );
}

const STEP_TONE: Record<'done' | 'fail' | 'skip' | 'now', string> = {
  done: 'text-fg2',
  fail: 'text-bad',
  now: 'text-warn',
  skip: 'text-fg3',
};

/** A run's steps under its error, one line each: what it was, then what happened. */
function Steps({
  steps,
}: {
  steps: readonly {
    key: string;
    tone: 'done' | 'fail' | 'skip' | 'now';
    title: string;
    sub: string;
  }[];
}) {
  return (
    <ol
      data-slot="run-steps"
      className="m-0 flex list-none flex-wrap gap-x-(--space-5) gap-y-(--space-2) p-0"
    >
      {steps.map((s) => (
        <li
          key={s.key}
          data-slot="run-step"
          data-tone={s.tone}
          className="flex min-w-0 flex-col gap-(--space-1)"
        >
          <span className={cn(KICK, STEP_TONE[s.tone])}>{s.title}</span>
          <span className="text-assist leading-list text-fg3">{s.sub}</span>
        </li>
      ))}
    </ol>
  );
}

/** The oldest parked reset's error lockup: when it parked, its tries spent, its error and its steps. */
export function ParkedLockup({ lockup }: { lockup: ParkedLockupView }) {
  return (
    <RunError
      data-slot="people-parked-error"
      title={lockup.title}
      aside={lockup.aside}
      {...messageOf(lockup)}
      trace={[lockup.trace]}
      note={P.PARKED_ASSIST}
    >
      <Steps steps={P.PARKED_STEPS} />
    </RunError>
  );
}

/**
 * *Parked*: the shared table, each person with *Open in People →*; while the read isn't in, nothing;
 * when it failed, its title and *Try again* (the toast already said).
 */
export function ParkedSection({
  rows,
  count,
  failure,
  openPerson,
}: {
  rows: readonly ParkedPersonView[] | undefined;
  count: { n: number; capped: boolean } | undefined;
  failure: { retry: () => void } | null;
  openPerson: OpenPerson;
}) {
  if (failure !== null) return <ReadFailedSection title={P.PARKED} onRetry={failure.retry} />;
  if (rows === undefined || count === undefined || rows.length === 0) return null;
  return (
    <ParkedTable
      itemHead={P.USER}
      count={{ count: count.n, capped: count.capped }}
      rows={rows.map((r) => ({
        key: r.key,
        item: <Person person={r} />,
        ...(r.itemSub !== undefined && { itemSub: r.itemSub }),
        tries: r.tries,
        error: r.error,
        parkedAt: r.parkedAt,
        retry: r.retry,
        ...(r.userId !== null && { action: openPerson(r.userId) }),
      }))}
    />
  );
}

/** One side of the tally: its title, then each count, lit where it's above zero. */
function TallyColumn({ side, slot }: { side: TallySide; slot: string }) {
  return (
    <Table data-slot={slot}>
      <TableHeader>
        <TableRow>
          <TableHead className="whitespace-normal">{side.title}</TableHead>
          <TableHead align="end">
            <span className="sr-only">{side.title}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {side.rows.map((r) => (
          <TableRow key={r.key} data-slot="tally-row" data-key={r.key}>
            <TableCell lead={r.n > 0} className="whitespace-normal">
              {r.label}
            </TableCell>
            <TableCell align="end" mono>
              {r.n.toLocaleString('en-US')}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * **What it found**: the Clerk check's tally both ways — banned here and checked in Clerk, locked in
 * Clerk and checked here — from its last kept run, and what went over the repair limit. Counts only:
 * the reconcile never records a name.
 */
export function ClerkTally({
  tally,
  now,
  timeZone,
}: {
  tally: ClerkTallyView;
  now: number;
  timeZone?: string;
}) {
  return (
    <Section
      data-slot="people-clerk-tally"
      title={P.WHAT_IT_FOUND}
      end={<span className={KICK}>{dayClock(tally.at, now, timeZone)}</span>}
    >
      {/* Two columns where the pane is wide enough; stacked on a phone. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-(--space-5) @min-[32rem]:grid-cols-2">
          <TallyColumn side={tally.banned} slot="tally-banned" />
          <TallyColumn side={tally.locked} slot="tally-locked" />
        </div>
      </div>
      <p
        data-slot="tally-over-cap"
        className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3"
      >
        {P.overCap(tally.overCap)}
      </p>
    </Section>
  );
}

/**
 * **The Clerk check's trouble**, on the kit's error lockup: amber while a read waits on its retry
 * (with the ladder: turned down, waiting, not reached, then the mail) or at a limit; red once it
 * stopped and the operator was emailed.
 */
export function ClerkTrouble({ trouble }: { trouble: ClerkTroubleView }) {
  const warn = trouble.tone === 'warn';
  return (
    <RunError
      data-slot="people-clerk-trouble"
      data-tone={trouble.tone}
      className={cn(warn && 'border-warn bg-warn-wash [&_h3]:text-warn')}
      title={trouble.title}
      aside={trouble.aside}
      {...messageOf(trouble)}
      {...(trouble.trace !== null && { trace: [trouble.trace] })}
      note={trouble.note}
    >
      {trouble.ladder !== null && <Steps steps={trouble.ladder} />}
    </RunError>
  );
}

/**
 * **What had drifted** over the last 30 UTC days: each kind a People row was behind its profile on,
 * and how many rows (one row can count under several); the assist says what a drifted row means.
 */
export function DriftKinds({
  kinds,
}: {
  kinds: { floor: boolean; rows: readonly { key: string; label: string; n: number }[] };
}) {
  return (
    <Section
      data-slot="people-drift"
      title={P.WHAT_HAD_DRIFTED}
      end={<span className={KICK}>{P.LAST_30_UTC_DAYS}</span>}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="whitespace-normal">{P.BEHIND_ITS_PROFILE}</TableHead>
            <TableHead align="end">{P.ROWS_HEAD}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {kinds.rows.map((r) => (
            <TableRow key={r.key} data-slot="drift-row" data-kind={r.key}>
              <TableCell lead={r.n > 0} className="whitespace-normal">
                {r.label}
              </TableCell>
              <TableCell align="end" mono>
                {totalWords(r.n, kinds.floor)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p
        data-slot="people-drift-assist"
        className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3"
      >
        {P.DRIFT_ASSIST}
      </p>
    </Section>
  );
}
