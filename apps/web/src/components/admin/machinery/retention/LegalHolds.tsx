import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';
import type { ReactNode } from 'react';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';
import { dayTime } from '../../inbox/handlers/Flag/flagFormat';
import * as R from './retentionWords';

/** `supportHold.list`'s answer: `null` to anyone not an admin. */
export type LegalHoldsRead = FunctionReturnType<typeof api.supportHold.list>;
type HoldList = NonNullable<LegalHoldsRead>['standing'];
type HoldRow = HoldList['rows'][number];

/**
 * **Legal holds**, under the support clear-out (an admin's): every standing hold on a support
 * conversation, newest first, then **Lifted holds**, the most recently lifted whose records aren't
 * cleared yet, drawn only when there are some. Each says who placed it and when, the note saying why,
 * whether its account is gone, who lifted it and when (and whether that erased it), and *Open →* the
 * conversation while it still exists. Each list is read to its own bound, its count "50+" past it, so
 * a standing hold never drops off behind lifted ones. Drawn only from an answer (`null` to anyone
 * else draws nothing); the notes are staff's own words and never leave the page.
 */
export function LegalHolds({
  view,
  linkOf,
  timeZone,
  className,
}: {
  view: NonNullable<LegalHoldsRead>;
  /** *Open →*, the router's link to the conversation's Inbox item. */
  linkOf: (ticketId: string) => ReactNode;
  timeZone?: string | undefined;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-(--space-6)', className)}>
      <Section
        data-slot="legal-holds"
        title={R.LEGAL_HOLDS}
        count={{ count: view.standing.rows.length, capped: view.standing.capped }}
      >
        {view.standing.rows.length === 0 ? (
          <p data-slot="legal-holds-none" className="m-0 text-assist text-fg3">
            {R.LEGAL_HOLDS_NONE}
          </p>
        ) : (
          <HoldLines list={view.standing} linkOf={linkOf} timeZone={timeZone} />
        )}
      </Section>
      {view.lifted.rows.length > 0 && (
        <Section
          data-slot="lifted-holds"
          title={R.LIFTED_HOLDS}
          count={{ count: view.lifted.rows.length, capped: view.lifted.capped }}
        >
          <HoldLines list={view.lifted} linkOf={linkOf} timeZone={timeZone} />
        </Section>
      )}
    </div>
  );
}

function HoldLines({
  list,
  linkOf,
  timeZone,
}: {
  list: HoldList;
  linkOf: (ticketId: string) => ReactNode;
  timeZone?: string | undefined;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-(--space-3) p-0">
      {list.rows.map((row) => (
        <HoldLine key={row.holdId} row={row} linkOf={linkOf} timeZone={timeZone} />
      ))}
    </ul>
  );
}

function HoldLine({
  row,
  linkOf,
  timeZone,
}: {
  row: HoldRow;
  linkOf: (ticketId: string) => ReactNode;
  timeZone?: string | undefined;
}) {
  const lifted = row.liftedAt !== null;
  return (
    <li
      data-slot="legal-hold"
      data-state={lifted ? 'lifted' : 'standing'}
      className={cn(
        'flex min-w-0 flex-col gap-(--space-1) border-0 border-b border-solid border-line pb-(--space-3)',
      )}
    >
      <div className="flex min-w-0 items-baseline justify-between gap-(--space-3)">
        <span className="text-body text-fg1">
          {R.holdPlaced(row.placedBy, dayTime(row.placedAt, timeZone))}
        </span>
        {row.ticketId !== null && <span className="shrink-0">{linkOf(row.ticketId)}</span>}
      </div>
      <p className="m-0 whitespace-pre-wrap break-words text-assist text-fg2">{row.note}</p>
      {row.accountGoneAt !== null && (
        <span className="text-assist text-fg3">
          {R.holdAccountGone(dayTime(row.accountGoneAt, timeZone))}
        </span>
      )}
      {row.liftedAt !== null && (
        <span className="text-assist text-fg3">
          {R.holdLifted(row.liftedBy, dayTime(row.liftedAt, timeZone), row.erasedOnLift)}
        </span>
      )}
    </li>
  );
}
