import type { ReactElement } from 'react';

import { Button } from '@/components/kit/button';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';
import type { OpensRow, RecordLink } from './recordLinks';
import { RECORD_WORDS as W } from './recordWords';

/** A console link as the router draws it (an `<a>` carrying the page's path), unstyled. */
export type RecordLinkTo = (to: RecordLink) => ReactElement;

/**
 * **Opens** (board 8.10): under the decision, where the item opens — a row a place, its kicker on the
 * left (*Lake*, *Report*, *On*, *Author*, *Hazard*, *Flags*), what it is (and a line under it), and
 * its link at the right: *Open in … →* to a console page, in place (`linkTo`, the router's link); *Open
 * the … ↗* to a page of the skater app, in a new tab. A row with nothing to open keeps its words, and
 * an erased item's own row stays dimmed. On a phone the link sits under the words.
 */
export function RecordOpens({
  rows,
  linkTo,
  narrow,
}: {
  rows: readonly OpensRow[];
  linkTo: RecordLinkTo;
  narrow: boolean;
}) {
  return (
    <Section title={W.opens.title} level={3} data-slot="record-opens">
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((row) => (
          <li
            key={row.key}
            data-slot="record-opens-row"
            data-key={row.key}
            data-off={row.off ? '' : undefined}
            className={cn(
              'grid items-center gap-x-(--space-2_5) border-0 border-b-(length:--stroke-hair) border-dotted border-line py-(--space-2) last:border-b-0',
              narrow
                ? 'grid-cols-[4.75rem_minmax(0,1fr)] gap-y-(--space-1_5)'
                : 'grid-cols-[4.75rem_minmax(0,1fr)_auto]',
            )}
          >
            <span className="text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
              {row.label}
            </span>
            <span className="flex min-w-0 flex-col gap-(--space-1)">
              {row.person !== undefined ? (
                <PersonLockup
                  size="sm"
                  className="text-fg1"
                  name={row.person.name}
                  src={row.person.src}
                />
              ) : (
                <span
                  data-slot="record-opens-title"
                  className={cn(
                    'line-clamp-2 text-row leading-snug',
                    row.off ? 'text-fg3' : 'text-fg1',
                  )}
                >
                  {row.title}
                </span>
              )}
              {row.sub !== null && (
                <span data-slot="record-opens-sub" className="text-assist leading-list text-fg3">
                  {row.sub}
                </span>
              )}
            </span>
            {row.go !== null && (
              <span className={cn('flex', narrow ? 'col-start-2' : 'justify-end')}>
                <Go go={row.go} linkTo={linkTo} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Go({ go, linkTo }: { go: NonNullable<OpensRow['go']>; linkTo: RecordLinkTo }) {
  if (go.kind === 'app') {
    return (
      <Button
        variant="link"
        size="xs"
        external
        data-slot="record-opens-app"
        nativeButton={false}
        render={<a href={go.href} target="_blank" rel="noopener noreferrer" />}
      >
        {go.label}
      </Button>
    );
  }
  return (
    <Button
      variant="link"
      size="xs"
      data-slot="record-opens-console"
      data-to={go.to.kind}
      nativeButton={false}
      render={linkTo(go.to)}
    >
      {go.label}
    </Button>
  );
}
