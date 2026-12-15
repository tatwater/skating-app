import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMagnifyingGlass, faXmark } from '@fortawesome/sharp-regular-svg-icons';
import type { KeyboardEvent, ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { FactList } from '@/components/kit/fact-list';
import { Input, InputGroup, InputGroupIcon, InputGroupKbd } from '@/components/kit/input';
import { POPOVER_PLATE } from '@/components/kit/popover';
import { SkeletonText } from '@/components/kit/skeleton';
import { cn } from '@/lib/utils';

import type { RefBoxView, RefCardView, RefLink } from './refLookupModel';
import * as R from './refWords';

/**
 * **The REF box, drawn** (B08): a compact search field — paste the REF off an email, press Find or
 * ⏎ — and under it a card on the menu plate (the kit popover's own, `POPOVER_PLATE`), over what the
 * page shows rather than pushing it down. The card holds each email the code names, or one calm
 * line: *That doesn't look like a REF*, *No email with that REF*. Never a toast for those: it is a
 * search box (a failed read is the wired pane's toast, and draws no card).
 *
 * Esc, or the card's close, puts the card away and leaves what was typed; typing again does too.
 */
export type RefLookupViewProps = {
  text: string;
  onText: (text: string) => void;
  onFind: () => void;
  onClose: () => void;
  box: RefBoxView;
  onLink: (link: RefLink) => void;
  className?: string;
};

export function RefLookupView({
  text,
  onText,
  onFind,
  onClose,
  box,
  onLink,
  className,
}: RefLookupViewProps): ReactNode {
  const open = box.state !== 'closed';
  // Esc in the field or the card puts the card away; with nothing open it is left to the page.
  const closeOnEsc = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open || event.defaultPrevented) return;
    event.preventDefault();
    onClose();
  };
  return (
    <search
      data-slot="ref-lookup"
      data-state={box.state}
      aria-label={R.BOX_LABEL}
      className={cn('relative block w-[22rem] max-w-full', className)}
    >
      <form
        className="flex items-center gap-(--space-2_5)"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim() !== '') onFind();
        }}
      >
        <InputGroup className="flex-1">
          <InputGroupIcon>
            <FontAwesomeIcon icon={faMagnifyingGlass} />
          </InputGroupIcon>
          <Input
            data-slot="ref-input"
            aria-label={R.BOX_LABEL}
            placeholder={R.PLACEHOLDER}
            value={text}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onText(event.currentTarget.value)}
            onKeyDown={closeOnEsc}
          />
          <InputGroupKbd>⏎</InputGroupKbd>
        </InputGroup>
        <Button type="submit" size="xs" data-slot="ref-find" disabled={text.trim() === ''}>
          {R.FIND}
        </Button>
      </form>
      <span className="sr-only" aria-live="polite" data-slot="ref-status">
        {statusOf(box)}
      </span>
      {open && (
        <section
          data-slot="ref-card"
          aria-label={R.CARD_LABEL}
          onKeyDown={closeOnEsc}
          className={cn(
            POPOVER_PLATE,
            'absolute inset-x-0 top-full z-(--z-icard) mt-(--space-1_5) flex max-h-[min(32rem,70vh)] flex-col overflow-hidden',
          )}
        >
          <div className="flex shrink-0 items-center gap-(--space-2_5) border-0 border-b border-solid border-line py-(--space-1_5) ps-(--space-3_5) pe-(--space-1_5)">
            <span
              data-slot="ref-head"
              className="min-w-0 flex-1 truncate font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg uppercase"
            >
              {R.refHead(box.state === 'none' || box.state === 'found' ? box.code : null)}
            </span>
            <Button
              variant="bare"
              size="icon-xs"
              data-slot="ref-close"
              aria-label={R.CLOSE}
              onClick={onClose}
            >
              <FontAwesomeIcon icon={faXmark} />
            </Button>
          </div>
          <div className="flex min-h-0 flex-col overflow-y-auto">
            <CardBody box={box} onLink={onLink} />
          </div>
        </section>
      )}
    </search>
  );
}

/** What a reader hears when the card changes. */
function statusOf(box: RefBoxView): string {
  switch (box.state) {
    case 'looking':
      return R.LOOKING;
    case 'notARef':
      return R.NOT_A_REF;
    case 'none':
      return R.NOT_FOUND;
    case 'found':
      return box.cards.map((c) => c.title).join(', ');
    default:
      return '';
  }
}

function CardBody({ box, onLink }: { box: RefBoxView; onLink: (link: RefLink) => void }) {
  switch (box.state) {
    case 'looking':
      return (
        <div aria-busy="true" className="flex flex-col gap-(--space-2_5) p-(--space-3_5)">
          <SkeletonText className="text-row" width="55%" />
          <SkeletonText className="text-row" width="80%" />
        </div>
      );
    case 'notARef':
      return <Calm line={R.NOT_A_REF} hint={R.NOT_A_REF_HINT} slot="ref-not-a-ref" />;
    case 'none':
      return <Calm line={R.NOT_FOUND} hint={R.NOT_FOUND_HINT} slot="ref-none" />;
    case 'found':
      return (
        <>
          {box.cards.length > 1 && (
            <p
              data-slot="ref-clash"
              className="m-0 px-(--space-3_5) pt-(--space-3) text-assist leading-snug text-fg3"
            >
              {R.matchesNote(box.cards.length)}
            </p>
          )}
          {box.cards.map((card, i) => (
            <RefMatchCard key={card.key} card={card} onLink={onLink} ruled={i > 0} />
          ))}
        </>
      );
    default:
      return null;
  }
}

/** A calm line and its hint: what was asked found nothing, and why that may be. */
function Calm({ line, hint, slot }: { line: string; hint: string; slot: string }) {
  return (
    <div data-slot={slot} className="flex flex-col gap-(--space-1_5) p-(--space-3_5)">
      <p className="m-0 text-row leading-snug text-fg1">{line}</p>
      <p className="m-0 text-assist leading-snug text-fg3">{hint}</p>
    </div>
  );
}

function RefMatchCard({
  card,
  onLink,
  ruled,
}: {
  card: RefCardView;
  onLink: (link: RefLink) => void;
  ruled: boolean;
}) {
  return (
    <article
      data-slot="ref-match"
      data-log={card.log}
      aria-label={card.title}
      className={cn(
        'flex flex-col gap-(--space-3) p-(--space-3_5)',
        ruled && 'border-0 border-t border-dotted border-line',
      )}
    >
      <div className="flex min-w-0 items-baseline gap-(--space-3)">
        <h3
          data-slot="ref-match-title"
          className="m-0 min-w-0 flex-1 truncate text-row leading-snug font-medium text-fg"
        >
          {card.title}
        </h3>
        <span
          data-slot="ref-match-audience"
          className="shrink-0 font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
        >
          {card.audience}
        </span>
      </div>
      <FactList
        data-slot="ref-facts"
        rows={card.facts.map((f) => ({
          key: f.key,
          label: f.label,
          value: (
            <span
              data-slot={`ref-fact-${f.key}`}
              className={cn(
                f.mono && 'font-(family-name:--family-mono) text-mono-sm break-all',
                f.warn && 'text-warn',
              )}
            >
              {f.value}
            </span>
          ),
        }))}
      />
      {card.links.length > 0 && (
        <div className="flex flex-wrap gap-x-(--space-4) gap-y-(--space-1_5)">
          {card.links.map((link) => (
            <Button
              key={link.to}
              variant="link"
              size="xs"
              data-slot="ref-link"
              data-to={link.to}
              onClick={() => onLink(link)}
            >
              {link.label}
            </Button>
          ))}
        </div>
      )}
    </article>
  );
}
