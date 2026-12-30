import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMagnifyingGlass } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import { type LakePlace, lakePlace } from '@skating/core';
import { useQuery } from 'convex/react';
import { useEffect, useId, useRef, useState } from 'react';
import { Input, InputGroup, InputGroupIcon, InputGroupKbd } from '@/components/kit/input';
import { SearchSpinner } from '@/components/kit/search-parts';
import { mediaQueryStore } from '@/lib/mediaQuery';
import { cn } from '@/lib/utils';

export const NAME_SEARCH_DEBOUNCE_MS = 200;
const MAX_ROWS = 6;
/** The height of `MAX_ROWS` rows, one line each, held while there's something to look for. */
const RESULTS_HEIGHT = 'min-h-[15.75rem]';

const reducedMotion = mediaQueryStore('(prefers-reduced-motion: reduce)');

/** A lake the search found — a body, or a bay standing for its body. */
export interface PickedLake {
  waterBodyId: string;
  name: string;
}

/**
 * The lake by its name (5.2), in *From a search*'s card: the bounded name search
 * (`waterBodies.searchByName`, lakes and their bays). A bay picks its lake — a report is about a water
 * body; where on it is the where questions'. `/` focuses it while the sheet is open.
 *
 * What it finds is in the flow, under the field. From the second letter it holds the height of a full
 * list, so the card grows once and then stays put while the author types, however many match; and it
 * brings itself into view then, since on a laptop it opens at the foot of the page.
 */
export function LakeNameSearch({ onPick }: { onPick: (picked: PickedLake) => void }) {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), NAME_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const open = term.length >= 2;
  useEffect(() => {
    if (!open) return;
    // Where it's taller than the room there is, this keeps the field in view over the list's end.
    rootRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: reducedMotion.getSnapshot() ? 'auto' : 'smooth',
    });
  }, [open]);
  const hits = useQuery(
    api.waterBodies.searchByName,
    open ? { query: term, limit: MAX_ROWS, towns: true } : 'skip',
  );
  const rows = (hits ?? []).slice(0, MAX_ROWS);
  // Until the search catches up with the field, the rows up are for what was typed before: they stay
  // to be read and pressed, and the keyboard, which may be ahead of the eye, picks none of them.
  const typing = text.trim() !== term;
  const pick = (i: number) => {
    const hit = rows[i];
    if (hit === undefined) return;
    onPick({
      waterBodyId: hit.waterBodyId,
      name: hit.kind === 'subArea' ? (hit.parentName ?? hit.name) : hit.name,
    });
  };

  return (
    <div
      ref={rootRef}
      data-slot="lake-name-search"
      className="flex scroll-mt-(--space-4) scroll-mb-[calc(var(--space-5)+var(--space-8))] flex-col"
    >
      <InputGroup>
        <InputGroupIcon>
          <FontAwesomeIcon icon={faMagnifyingGlass} />
        </InputGroupIcon>
        <Input
          ref={inputRef}
          type="search"
          aria-controls={listId}
          aria-label="Find a lake by name"
          data-attr="which-lake-search"
          placeholder="Search by lake name…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
            e.preventDefault();
            if (typing) return;
            if (e.key === 'ArrowDown') {
              setActive((a) => Math.min(a + 1, Math.max(rows.length - 1, 0)));
            } else if (e.key === 'ArrowUp') {
              setActive((a) => Math.max(a - 1, 0));
            } else {
              pick(active);
            }
          }}
        />
        <SearchSpinner
          patient
          loading={text.trim().length >= 2 && (typing || hits === undefined)}
          className="text-row"
        />
        <InputGroupKbd>/</InputGroupKbd>
      </InputGroup>
      {open ? (
        <div id={listId} data-slot="lake-name-results" className={RESULTS_HEIGHT}>
          {rows.length > 0 ? (
            <ul aria-label="Lakes" className="m-0 flex list-none flex-col p-0">
              {rows.map((hit, i) => (
                <li
                  key={hit._id}
                  className="border-0 border-b border-solid border-line last:border-b-0"
                >
                  <button
                    type="button"
                    data-attr="which-lake-result"
                    data-active={i === active ? '' : undefined}
                    // A key's click on a button counts no presses (`detail` 0).
                    onClick={(e) => {
                      if (!typing || e.detail > 0) pick(i);
                    }}
                    className={cn(
                      'flex w-full cursor-pointer items-baseline gap-(--space-2) rounded-control border-0 bg-transparent px-(--space-2) py-(--space-2_5) text-left text-row text-fg1 outline-none',
                      'hover:bg-lift-08 focus-visible:shadow-focus',
                      i === active && 'bg-lift-08 text-fg',
                    )}
                  >
                    <ResultWords
                      name={hit.name}
                      lake={hit.kind === 'subArea' ? hit.parentName : undefined}
                      place={lakePlace(hit.towns ?? [], hit.states)}
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : hits !== undefined && !typing ? (
            <p className="m-0 py-(--space-2_5) text-assist text-fg3">
              No lake by that name. Try another spelling, or drop a photo from the water.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A result's words, on one line however long its names: the lake's, a bay's and the towns' shorten
 * together, and the state never does. The place is what tells two lakes of one name apart.
 */
function ResultWords({
  name,
  lake,
  place,
}: {
  name: string;
  /** A bay's lake. */
  lake: string | undefined;
  place: LakePlace;
}) {
  const { towns, states } = place;
  return (
    <>
      <span className="min-w-0 truncate font-medium">{name}</span>
      {lake !== undefined ? (
        <span className="min-w-0 truncate text-assist text-fg3">{lake}</span>
      ) : null}
      {towns !== null ? (
        <span
          className={cn(
            'min-w-0 truncate text-assist text-fg3',
            lake !== undefined && '-ml-(--space-1)',
          )}
        >
          {lake !== undefined ? '· ' : ''}
          {towns}
        </span>
      ) : null}
      {states !== '' ? (
        <span
          className={cn(
            'flex-none text-assist whitespace-pre text-fg3',
            // Right behind the town, or after the bay's lake.
            towns !== null ? '-ml-(--space-2)' : lake !== undefined && '-ml-(--space-1)',
          )}
        >
          {towns !== null ? ', ' : lake !== undefined ? '· ' : ''}
          {states}
        </span>
      ) : null}
    </>
  );
}
