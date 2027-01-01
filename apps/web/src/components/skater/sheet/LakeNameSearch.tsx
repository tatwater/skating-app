import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLocationDot, faMagnifyingGlass } from '@fortawesome/sharp-light-svg-icons';
import { faSpinnerThird } from '@fortawesome/sharp-regular-svg-icons';
import { api } from '@skating/convex/api';
import {
  type LakeHitWords,
  type LatLng,
  lakeHitSections,
  lakeHitWords,
  lakePlace,
  nearestLakesFirst,
  waterBodyDisplayName,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Input, InputGroup, InputGroupIcon, InputGroupKbd } from '@/components/kit/input';
import { SearchSpinner } from '@/components/kit/search-parts';
import { toast } from '@/components/kit/toast';
import { mediaQueryStore } from '@/lib/mediaQuery';
import { useUnits } from '@/lib/units';
import { cn } from '@/lib/utils';
import { useLakeHere } from './useLakeHere';

export const NAME_SEARCH_DEBOUNCE_MS = 200;
const MAX_ROWS = 6;
/** Every one the search will give, once the first few weren't it: most common names have fewer. */
const ALL_ROWS = 20;
/** The height of `MAX_ROWS` rows, a phone's of two lines, and *Show more*, held while there's something to look for. */
const RESULTS_HEIGHT = 'min-h-[17.875rem] in-data-phone:min-h-[25.875rem]';

/** The rows for the lake they're at. */
const HERE_ROW =
  'flex w-full cursor-pointer items-baseline gap-(--space-2) rounded-control border-0 bg-transparent px-(--space-2) py-(--space-2_5) text-left text-row text-fg1 outline-none hover:bg-lift-08 focus-visible:shadow-focus';

const reducedMotion = mediaQueryStore('(prefers-reduced-motion: reduce)');

/** A lake the search found — a body, or a bay standing for its body. */
export interface PickedLake {
  waterBodyId: string;
  name: string;
  /** The bay it was found by, when it was one. */
  bayId?: string;
}

/**
 * The lake by its name (5.2), in *From a search*'s card: the bounded name search
 * (`waterBodies.searchByName`, lakes and their bays). A bay picks its lake — a report is about a water
 * body; where on it is the where questions' — and is where the report's map then opens. `/` focuses it while the sheet is open.
 *
 * A lake's row says what the search plate's says, in the same words (`lakeHitWords`): where it is,
 * then how big, then what it is where there's room. A bay's says its lake and where that is. The
 * dormant lakes are a list of their own under the active ones, as on the plate (D575), with a label
 * that says what each row's badge said; but one whose whole name was typed is never under a lake that
 * only shares a word with it, so Enter picks the lake that was typed (`lakeHitSections`). Beside other
 * lakes in the post, those near them lead among names that match alike.
 *
 * What it finds is in the flow, under the field. From the second letter it holds the height of a full
 * list, so the card grows once and then stays put while the author types, however many match; and it
 * brings itself into view then, since on a laptop it opens at the foot of the page. Past the first
 * six, *Show more* (or the down arrow, off the end) gives the rest.
 *
 * Before anything is typed it offers to look up the lake they're at. Only that press reads where they
 * are (`useLakeHere`), and the lake it finds is a row under it, to be picked like any other.
 */
export function LakeNameSearch({
  onPick,
  near = [],
}: {
  onPick: (picked: PickedLake) => void;
  /** Where the post's other lakes are. */
  near?: readonly LatLng[];
}) {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  // The row the keyboard is on, by its lake and not its place in the list: the wider read puts more
  // active lakes over the dormant ones, and the keyboard stays on the lake it was on. None: the first.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const units = useUnits();
  const here = useLakeHere((words) =>
    toast({ title: words, description: 'Search for the lake by name instead.', tone: 'bad' }),
  );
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
  // One past the first rows says whether there are more, and the wider read waits to be asked for.
  const few = useQuery(
    api.waterBodies.searchByName,
    open ? { query: term, limit: MAX_ROWS + 1, towns: true } : 'skip',
  );
  const many = useQuery(
    api.waterBodies.searchByName,
    open && all ? { query: term, limit: ALL_ROWS, towns: true } : 'skip',
  );
  const inOrder = (found: typeof few) => nearestLakesFirst(found ?? [], term, near);
  const first = inOrder(few).slice(0, MAX_ROWS);
  // The rest go under the ones already up, which hold still while they're being read: each under the
  // ones that match as it does.
  const up = new Set(first.map((hit) => hit._id));
  const sections = lakeHitSections(
    [...first, ...inOrder(many).filter((hit) => !up.has(hit._id))].slice(0, ALL_ROWS),
    term,
  );
  const rows = sections.flatMap((section) => section.hits);
  const active = Math.max(
    rows.findIndex((hit) => hit._id === activeId),
    0,
  );
  const more = !all && (few?.length ?? 0) > MAX_ROWS;
  // Until the search catches up with the field, the rows up are for what was typed before: they stay
  // to be read and pressed, and the keyboard, which may be ahead of the eye, picks none of them.
  const typing = text.trim() !== term;
  const pick = (i: number) => {
    const hit = rows[i];
    if (hit === undefined) return;
    onPick({
      waterBodyId: hit.waterBodyId,
      name: hit.kind === 'subArea' ? (hit.parentName ?? hit.name) : hit.name,
      ...(hit.kind === 'subArea' ? { bayId: hit._id } : {}),
    });
  };

  const row = (hit: (typeof rows)[number], i: number) => (
    <li key={hit._id} className="border-0 border-b border-solid border-line last:border-b-0">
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
          'in-data-phone:flex-col in-data-phone:items-stretch in-data-phone:gap-(--space-0_5)',
          'hover:bg-lift-08 focus-visible:shadow-focus',
          i === active && 'bg-lift-08 text-fg',
        )}
      >
        {hit.kind === 'subArea' ? (
          <ResultWords name={hit.name} lake={hit.parentName} words={bayWords(hit)} />
        ) : (
          // A lake with no name on file is called what the plate calls it. That is for
          // the eye: what's picked is still the lake's own name.
          <ResultWords
            name={waterBodyDisplayName(hit.name)}
            words={lakeHitWords(hit, units, { underLabel: true })}
          />
        )}
      </button>
    </li>
  );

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
          placeholder="Search by lake or town…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActiveId(null);
            setAll(false);
            here.forget();
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
            e.preventDefault();
            if (typing) return;
            if (e.key === 'ArrowDown') {
              if (more && active === rows.length - 1) setAll(true);
              setActiveId(rows[Math.min(active + 1, rows.length - 1)]?._id ?? null);
            } else if (e.key === 'ArrowUp') {
              setActiveId(rows[Math.max(active - 1, 0)]?._id ?? null);
            } else {
              pick(active);
            }
          }}
        />
        <SearchSpinner
          patient
          loading={
            text.trim().length >= 2 && (typing || few === undefined || (all && many === undefined))
          }
          className="text-row"
        />
        <InputGroupKbd>/</InputGroupKbd>
      </InputGroup>
      {open ? (
        <div id={listId} data-slot="lake-name-results" className={RESULTS_HEIGHT}>
          {rows.length > 0 ? (
            sections.map(({ label, hits }, n) => {
              const from = sections.slice(0, n).reduce((sum, above) => sum + above.hits.length, 0);
              const labelId = `${listId}-${n}`;
              return (
                <Fragment key={label}>
                  {label !== null ? (
                    <p
                      id={labelId}
                      data-slot="lake-name-section"
                      className={cn(
                        'm-0 px-(--space-2) pt-(--space-3) pb-(--space-1) text-assist font-medium text-fg3',
                        n > 0 && 'border-0 border-t border-solid border-line',
                      )}
                    >
                      {label}
                    </p>
                  ) : null}
                  <ul
                    {...(label === null
                      ? { 'aria-label': 'Lakes' }
                      : { 'aria-labelledby': labelId })}
                    className="m-0 flex list-none flex-col p-0"
                  >
                    {hits.map((hit, i) => row(hit, from + i))}
                  </ul>
                </Fragment>
              );
            })
          ) : few !== undefined && !typing ? (
            <p className="m-0 py-(--space-2_5) text-assist text-fg3">
              No lake by that name. Try another spelling, or drop a photo from the water.
            </p>
          ) : null}
          {more && !typing ? (
            <Button
              size="sm"
              data-attr="which-lake-more"
              className="mt-(--space-1)"
              onClick={() => {
                setAll(true);
                // The button goes as the rows come: the keyboard is back where it picks them.
                inputRef.current?.focus({ preventScroll: true });
              }}
            >
              Show more lakes
            </Button>
          ) : null}
          {rows.length === ALL_ROWS && !typing ? (
            <p className="m-0 px-(--space-2) py-(--space-2_5) text-assist text-fg3">
              Not here? Add its town or state, like “Long Pond Greensboro”.
            </p>
          ) : null}
        </div>
      ) : here.offered && text.trim() === '' ? (
        <div data-slot="lake-here" className="mt-(--space-2)">
          <button
            type="button"
            data-attr="which-lake-here"
            aria-disabled={here.finding || undefined}
            onClick={here.find}
            className={HERE_ROW}
          >
            <FontAwesomeIcon
              icon={here.finding ? faSpinnerThird : faLocationDot}
              fixedWidth
              className={cn(
                'shrink-0 self-center text-fg2',
                here.finding && 'motion-safe:animate-spin',
              )}
            />
            {here.finding ? 'Finding the lake you’re at…' : 'Use the lake I’m at'}
          </button>
          <div aria-live="polite">
            {here.found ? (
              <button
                type="button"
                data-attr="which-lake-here-found"
                onClick={() => {
                  if (here.found) onPick(here.found);
                }}
                className={HERE_ROW}
              >
                <span className="min-w-0 truncate font-medium">{here.found.name}</span>
                <span className="flex-none text-assist text-fg3">Right by you</span>
              </button>
            ) : here.found === null ? (
              <p className="m-0 px-(--space-2) py-(--space-2_5) text-assist text-fg3">
                We couldn’t find a lake where you are. Search by name instead.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A row's parts give way in turn, not together. Shrinking is shared out by these weights, so a part
 * a million times lighter gives up less than a browser can lay out until the heavier one is gone. The
 * name is the lightest.
 */
const GIVES_WAY_BEFORE_THE_NAME = 'shrink-[1000000]';
const GIVES_WAY_FIRST = 'shrink-[1000000000000]';

/** A bay's row: where its lake is. The size on file is the bay's own, which says nothing of the lake. */
function bayWords(hit: { towns?: string[]; counties?: string[]; states: string[] }): LakeHitWords {
  const { where, states } = lakePlace(hit.towns ?? [], hit.states, hit.counties ?? []);
  if (where === null) return { where: '', rest: states };
  return { where, rest: states === '' ? '' : `, ${states}` };
}

/**
 * A result's words. What tells two lakes of one name apart is the place and the size, so the states and
 * the size are never cut. The name is what they typed, and the last to be: on a lake's row the place gives
 * way before it, and what the lake is before that; on a bay's its towns give way first, and then its lake.
 *
 * On a card they're one line. On a phone the name has a line to itself and the rest is under it (D713), as
 * on the search plate: two bays of one lake were the same row there, each cut off before it said which.
 * What the lake is isn't said on a phone.
 */
function ResultWords({
  name,
  lake,
  words,
}: {
  name: string;
  /** A bay's lake. */
  lake?: string | undefined;
  words: LakeHitWords;
}) {
  const { where, rest, kind } = words;
  return (
    <>
      <span data-slot="lake-name-name" className="min-w-0 truncate font-medium">
        {name}
      </span>
      <span
        data-slot="lake-name-about"
        className="contents in-data-phone:flex in-data-phone:min-w-0 in-data-phone:items-baseline in-data-phone:gap-(--space-2)"
      >
        {lake !== undefined ? (
          <span
            data-slot="lake-name-lake"
            className={cn('min-w-0 truncate text-assist text-fg3', GIVES_WAY_BEFORE_THE_NAME)}
          >
            {lake}
          </span>
        ) : null}
        {where !== '' ? (
          <span
            data-slot="lake-name-where"
            className={cn(
              'min-w-0 truncate text-assist text-fg3',
              lake !== undefined
                ? cn('-ml-(--space-1)', GIVES_WAY_FIRST)
                : GIVES_WAY_BEFORE_THE_NAME,
            )}
          >
            {lake !== undefined ? '· ' : ''}
            {where}
          </span>
        ) : null}
        {rest !== '' ? (
          <span
            data-slot="lake-name-keep"
            className={cn(
              'flex-none text-assist whitespace-pre text-fg3',
              // Right behind the place, or after the bay's lake.
              where !== '' ? '-ml-(--space-2)' : lake !== undefined && '-ml-(--space-1)',
            )}
          >
            {where === '' && lake !== undefined ? '· ' : ''}
            {rest}
          </span>
        ) : null}
        {kind !== undefined ? (
          <span
            data-slot="lake-name-kind"
            className={cn(
              '-ml-(--space-2) min-w-0 overflow-hidden text-assist text-ellipsis whitespace-pre text-fg3 in-data-phone:hidden',
              GIVES_WAY_FIRST,
            )}
          >
            {' · '}
            {kind}
          </span>
        ) : null}
      </span>
    </>
  );
}
