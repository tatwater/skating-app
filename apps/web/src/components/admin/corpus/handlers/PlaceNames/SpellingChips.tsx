import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlus, faXmark } from '@fortawesome/sharp-regular-svg-icons';
import { useState } from 'react';

import { Badge } from '@/components/kit/badge';
import { Input } from '@/components/kit/input';
import { cn } from '@/lib/utils';

import type { SpellingChip, SpellingsChange } from './placeNamesModel';
import { PLACE_NAME_WORDS as W } from './placeNameWords';

/**
 * **Spelling chips** — a kit candidate (B01-7c; board 4.7's *Spellings*): the community's spellings of
 * one place, each a chip with its email count, the name marked (its dot filled), *Suggested* on the
 * spelling the emails use most. Where the spellings can be changed: a chip's dot makes it the name, its
 * × removes it (never the name's), and *Add a spelling* opens a field (⏎ adds, Esc closes). Each change
 * is the caller's write; read only, the chips are facts.
 */
export function SpellingChips({
  chips,
  editable,
  pending,
  onChange,
}: {
  chips: readonly SpellingChip[];
  editable: boolean;
  /** A change on its way: the chips wait. */
  pending: boolean;
  onChange: (change: SpellingsChange) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const chip =
    'inline-flex h-(--size-pill) items-center gap-(--space-1_5) px-(--space-2) inset-ring';
  return (
    <div data-slot="spelling-chips" className="flex flex-wrap items-center gap-(--space-1_5)">
      {chips.map((c) => (
        <span
          key={c.value}
          data-slot="spelling-chip"
          data-name={c.name ? '' : undefined}
          className={cn(
            chip,
            'text-row leading-none',
            c.name ? 'bg-lift-05 text-fg inset-ring-fg' : 'text-fg1 inset-ring-line2',
          )}
        >
          {editable && !c.name ? (
            <button
              type="button"
              aria-label={W.makeTheName(c.value)}
              disabled={pending}
              onClick={() => onChange({ kind: 'name', spelling: c.value })}
              className="size-[0.7rem] shrink-0 cursor-pointer rounded-full border border-solid border-fg3 bg-transparent p-0 hover:border-fg"
            />
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                'size-[0.7rem] shrink-0 rounded-full border border-solid',
                c.name ? 'border-fg bg-fg shadow-[inset_0_0_0_2px_var(--color-bg)]' : 'border-fg3',
              )}
            />
          )}
          <span className={cn(c.name && 'font-medium')}>
            {c.value}
            {c.name && <span className="sr-only">, {W.theName}</span>}
          </span>
          {c.emails !== null && (
            <span
              data-slot="spelling-emails"
              title={W.emailCount(c.emails)}
              className="font-(family-name:--family-mono) text-mono-sm text-fg3"
            >
              <span aria-hidden="true">{c.emails.toLocaleString('en-US')}</span>
              <span className="sr-only">{W.emailCount(c.emails)}</span>
            </span>
          )}
          {c.suggested && (
            <Badge variant="outline" data-slot="spelling-suggested">
              {W.suggested}
            </Badge>
          )}
          {editable && !c.name && (
            <button
              type="button"
              aria-label={W.removeSpelling(c.value)}
              disabled={pending}
              onClick={() => onChange({ kind: 'remove', spelling: c.value })}
              className="-me-(--space-1) inline-flex size-(--space-4) cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-assist text-fg2 hover:text-fg"
            >
              <FontAwesomeIcon icon={faXmark} />
            </button>
          )}
        </span>
      ))}
      {editable &&
        (adding ? (
          <Input
            autoFocus
            data-slot="spelling-new"
            aria-label={W.newSpelling}
            placeholder={W.newSpelling}
            value={text}
            disabled={pending}
            className="h-(--size-pill) w-48"
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setAdding(false);
                setText('');
              }
              if (e.key === 'Enter' && text.trim() !== '') {
                e.preventDefault();
                e.stopPropagation();
                onChange({ kind: 'add', spelling: text });
                setAdding(false);
                setText('');
              }
            }}
          />
        ) : (
          <button
            type="button"
            data-slot="spelling-add"
            disabled={pending}
            onClick={() => setAdding(true)}
            className={cn(
              chip,
              'cursor-pointer border-0 bg-transparent text-row leading-none text-fg2 inset-ring-line2 [--tw-inset-ring-style:dashed] hover:text-fg',
              'outline-dashed outline-1 -outline-offset-1 outline-line2 inset-ring-0',
            )}
          >
            <FontAwesomeIcon icon={faPlus} className="text-assist" />
            {W.addASpelling}
          </button>
        ))}
    </div>
  );
}
