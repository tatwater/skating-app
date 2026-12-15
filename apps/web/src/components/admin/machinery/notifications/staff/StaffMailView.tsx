import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { MiddleList, type MiddleListItem } from '@/components/kit/middle-list';
import { Section } from '@/components/kit/section-slug';
import { StatRow, StatTile } from '@/components/kit/stat-tile';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { useColumnsFit } from '../../../shell/columnsFit';
import type { StaffEmailRow, StaffMailRead } from '../notificationsModel';
import {
  audienceOf,
  badgeOf,
  kindWordsOf,
  rowViewOf,
  type StaffLink,
  type StaffMailRowView,
  shownOf,
  staffLinkOf,
  statsOf,
  testStateOf,
} from './staffMailModel';
import * as W from './staffWords';

/**
 * ***To staff*, drawn** (B01-8g-2, N6 (b), D390; board 6.6 | Staff): the list of staff email of the
 * last 30 UTC days beside the selected one's detail — what the wired pane (`StaffMailPane`) reads, or
 * a story's fixtures.
 *
 * - **The list** (the kit's `MiddleList`): *Last 30 days*, newest first; each row its kind's tag, the
 *   kind in words, its time in the viewer's clock (the clock today, else *Tue 13 Oct*) and who it was
 *   for (*Every active staff member · 3 of 3*, *Founder’s address*, a test's sends). *The newest 100 ·
 *   there were more* when the window held more.
 * - **The detail**: the kind in words, who it was for and a badge (*Sent · 2 of 3* amber when someone
 *   missed it; never red); *Sent*, *People* N of M (or a test's *Push* and *Email*), *Sent by*; a test
 *   still sending says so, and one done with nothing taken says that plainly; *Where it points* with
 *   its link, where the reference names an Inbox item or a page.
 * - **Counts and kinds only (N2)**: no name, address, subject or body is drawn, and the reference
 *   itself never is — it only picks a link.
 * - **A read that failed** (`status: 'failed'`; its toast is the wired pane's): the list's head alone,
 *   never a list that claims nothing went out.
 * - **Narrow** (the console's rule, `useColumnsFit`): below the list's and the detail's widths, one at
 *   a time — a row chosen takes the pane, with *Back to the list*.
 */
export type StaffMailViewProps = {
  status: 'loading' | 'failed' | 'view';
  read: StaffMailRead | undefined;
  /** The URL's `mail`, or none: the newest. */
  selected: string | undefined;
  /**
   * The selected record's own read hasn't answered — loading, or failed (its toast is the wired
   * pane's): a selected record the list doesn't hold isn't called missing, and the detail stays
   * blank, until that read says it found none.
   */
  recordPending?: boolean;
  onSelect: (id: string) => void;
  /** A link pressed (the wired pane navigates). */
  onLink: (link: StaffLink) => void;
  now: number;
  timeZone?: string;
  className?: string;
};

const COLUMNS = ['--size-list', '--size-inspector'] as const;

const BADGE_TONE = { default: 'default', warn: 'warn', dim: 'dim', lit: 'lit' } as const;

function itemOf(row: StaffMailRowView): MiddleListItem {
  return {
    id: row.id,
    title: row.title,
    chips: (
      <Badge variant="outline" data-slot="staff-tag" data-kind={row.kind}>
        {row.tag}
      </Badge>
    ),
    sub: (
      <span data-slot="staff-row-sub" data-pending={row.pending ? '' : undefined}>
        {row.sub}
      </span>
    ),
    meta: (
      <span
        data-slot="staff-row-when"
        className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg3"
      >
        {row.when}
      </span>
    ),
  };
}

export function StaffMailView({
  status,
  read,
  selected,
  recordPending = false,
  onSelect,
  onLink,
  now,
  timeZone,
  className,
}: StaffMailViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  // On a narrow pane the detail shows only once a row is chosen (or the URL named one).
  const [chosen, setChosen] = useState(selected !== undefined);
  // A record named later (a test just sent opens *To staff* on it) opens its detail too.
  const [named, setNamed] = useState(selected);
  // A selection cleared (the browser's Back to the list) closes it again.
  if (selected !== named) {
    setNamed(selected);
    setChosen(selected !== undefined);
  }
  const mail = status === 'view' ? (read?.mail ?? []) : [];
  const rows = useMemo(() => mail.map((m) => rowViewOf(m, now, timeZone)), [mail, now, timeZone]);
  const shown = shownOf(mail, selected);
  const pick = shown.row?.id ?? null;
  const open = narrow && chosen;
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (!focusDetail.current) return;
    if (narrow && !open) return;
    focusDetail.current = false;
    detailRef.current?.focus({ preventScroll: true });
  });
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const back = () => {
    if (narrow) setChosen(false);
    // The list draws again first on a narrow pane; focus it once it is there.
    requestAnimationFrame(focusList);
  };

  const more = read?.more === true;
  return (
    <div
      ref={root}
      data-slot="staff-mail"
      data-status={status}
      data-narrow={narrow ? '' : undefined}
      className={cn(
        'h-full min-h-0 min-w-0 [--size-list:22.5rem]',
        narrow ? 'flex flex-col' : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
        className,
      )}
    >
      <section
        ref={listBox as RefObject<HTMLDivElement>}
        data-pane="middle"
        aria-label={W.LIST_LABEL}
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('flex-1', open && 'hidden') : 'border-r',
        )}
      >
        <div className="flex shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter pt-(--space-3) pb-(--space-2_5)">
          <span data-slot="staff-list-title" className="text-row leading-none font-medium text-fg">
            {W.LIST_TITLE}
          </span>
          <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
            {W.LIST_KICKER}
          </span>
        </div>
        {status !== 'failed' && (
          <MiddleList
            label={W.LIST_LABEL}
            items={rows.map(itemOf)}
            emptyLabel={W.EMPTY}
            endLabel={more ? W.moreThanListed(rows.length) : W.allListed(rows.length)}
            selectedId={pick}
            loading={status === 'loading'}
            onOpen={(id) => {
              focusDetail.current = true;
              setChosen(true);
              onSelect(id);
            }}
            className="flex-1"
          />
        )}
      </section>
      <section
        ref={detailRef}
        data-pane="detail"
        aria-label={W.DETAIL_LABEL}
        tabIndex={-1}
        onKeyDown={(event) => {
          const isBack =
            !event.repeat && (event.key === 'Escape' || (event.key === 'Enter' && event.shiftKey));
          if (
            !isBack ||
            event.defaultPrevented ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            isTextEntry(event.target as Element)
          ) {
            return;
          }
          event.preventDefault();
          back();
        }}
        className={cn(
          'relative flex min-h-0 min-w-0 flex-col overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]',
          narrow && (open ? 'flex-1' : 'hidden'),
        )}
      >
        {narrow && open && (
          <div className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)">
            <Button size="xs" data-slot="staff-back" onClick={back}>
              {W.BACK_TO_LIST}
            </Button>
          </div>
        )}
        {status !== 'view' || (shown.missing && recordPending) ? null : shown.missing ? (
          <Nothing title={W.NOT_IN_LIST} hint={W.NOT_IN_LIST_HINT} />
        ) : shown.row === null ? (
          <Nothing title={W.NOTHING_OPEN} />
        ) : (
          <StaffMailDetail row={shown.row} onLink={onLink} timeZone={timeZone} />
        )}
      </section>
    </div>
  );
}

function Nothing({ title, hint }: { title: string; hint?: string }) {
  return (
    <div
      data-slot="staff-none"
      className="flex flex-col gap-(--space-1_5) px-gutter pt-(--space-7)"
    >
      <p className="m-0 text-body leading-body text-fg2">{title}</p>
      {hint !== undefined && <p className="m-0 text-assist leading-list text-fg3">{hint}</p>}
    </div>
  );
}

const AUDIENCE_HEAD = {
  founder: W.FOUNDER_ADDRESS,
  staff: W.EVERY_STAFF,
  admins: W.ADMINS,
  presser: W.PRESSER,
} as const;

/** One staff email: its head, its tiles, a test's note, and where it points. */
export function StaffMailDetail({
  row,
  onLink,
  timeZone,
}: {
  row: StaffEmailRow;
  onLink: (link: StaffLink) => void;
  timeZone?: string | undefined;
}) {
  const badge = badgeOf(row);
  const stats = statsOf(row, timeZone);
  const link = staffLinkOf(row);
  const test = row.kind === 'test' ? testStateOf(row) : null;
  return (
    <div data-slot="staff-detail" data-kind={row.kind} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)">
        <h2
          data-slot="staff-detail-title"
          className="m-0 min-w-[min(100%,14rem)] flex-1 truncate text-kick leading-none font-medium tracking-kick text-fg uppercase"
        >
          {kindWordsOf(row)}
        </h2>
        <span
          data-slot="staff-detail-audience"
          className="shrink-0 font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
        >
          {AUDIENCE_HEAD[audienceOf(row)]}
        </span>
        <Badge
          data-slot="staff-detail-badge"
          data-tone={badge.tone}
          variant="solid"
          tone={BADGE_TONE[badge.tone]}
        >
          {badge.text}
        </Badge>
      </div>
      <div
        data-slot="staff-detail-scroll"
        className="flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-gutter pb-[calc(var(--space-20)_+_var(--space-8))]"
      >
        <StatRow
          data-slot="staff-detail-stats"
          inset="tight"
          className="shrink-0 border-0 border-b border-solid border-line pt-(--space-3_5) pb-(--space-3)"
        >
          {stats.map((s) => (
            <StatTile
              key={s.key}
              data-slot={`stat-${s.key}`}
              label={s.label}
              value={s.value}
              wrap
              {...(s.unit !== undefined && { unit: s.unit })}
              {...(s.tone !== undefined && s.tone !== 'default' && { tone: s.tone })}
              {...(s.sub !== undefined && { sub: s.sub })}
            />
          ))}
        </StatRow>
        {(test === 'sending' || test === 'nothing') && (
          <p
            data-slot="staff-test-note"
            data-state={test}
            className="m-0 text-row leading-list text-fg2"
          >
            {test === 'sending' ? W.SENDING_NOTE : W.NOTHING_NOTE}
          </p>
        )}
        {link !== null && (
          <Section
            data-slot="staff-points"
            title={W.POINTS_TO}
            end={
              <Button
                variant="link"
                size="xs"
                data-slot="staff-link"
                data-to={link.to}
                onClick={() => onLink(link)}
              >
                {link.label}
              </Button>
            }
          >
            <p className="m-0 text-trim text-row leading-list text-fg2">{link.what}</p>
          </Section>
        )}
      </div>
    </div>
  );
}
