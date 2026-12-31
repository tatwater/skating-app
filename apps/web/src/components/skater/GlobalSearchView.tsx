import { Autocomplete } from '@base-ui/react/autocomplete';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLocationDot, faMagnifyingGlass } from '@fortawesome/sharp-light-svg-icons';
import { ringsToPath, silhouetteProjection } from '@skating/core';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { useBackToClose, useOverlaysClose } from '@/lib/useBackToClose';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';

import { Avatar } from '../kit/avatar';
import { Kbd } from '../kit/kbd';
import {
  FootKey,
  holdKeys,
  SearchGroupLabel,
  SearchSpinner,
  SearchStatus,
} from '../kit/search-parts';
import { Skeleton } from '../kit/skeleton';
import { SearchTrigger } from '../kit/top-bar-parts';
import { type SearchGroup, type SearchRow, splitMatch } from './searchModel';
import { PLATE } from './styles';

/**
 * Global search (boards 3.17–3.20), props only. Closed, it's the kit's `SearchTrigger` — a button
 * dressed as the underline input, wearing `/`. Open, the same place is the real input, and the
 * plate hangs **centered under it** (Review 3): Recent with no query; Lakes, Bays and Skaters for
 * one; "click it on the map" when nothing matches.
 *
 * The plate is Base UI Autocomplete's own popup, anchored to the field — the kit's Popover would
 * trap focus in a dialog, and search's focus belongs in the field while ↑↓ walk the rows.
 */
export interface GlobalSearchViewProps {
  open: boolean;
  /** The trigger was pressed (`true`), or the plate was dismissed (`false`). */
  onOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  /** The groups to draw: Recent, or Lakes · Bays · Skaters. */
  groups: readonly SearchGroup[];
  /** A search is in flight; earlier results stay up meanwhile. */
  loading?: boolean;
  /** The groups aren't an answer to the query: the keyboard picks none of them (`holdKeys`). */
  keysHeld?: boolean;
  /**
   * And the rows up are the recents, or about to be, under something typed that they don't answer: no
   * row reads as chosen, and the foot offers no key for one. Not for each wait between two answers,
   * which would blink the light at every letter.
   */
  noneLit?: boolean;
  /** The query came back empty: the "click it on the map" note, naming what was typed. */
  noResultsFor?: string | null;
  onPick: (row: SearchRow) => void;
  /** Scope the plate to a container (stories: each theme quad holds its own). */
  container?: HTMLElement | null;
  className?: string;
}

export const SEARCH_LABEL = 'Search lakes, bays, and skaters';

/** Close reasons that mean the person dismissed the plate; typing it empty is not one of them. */
const DISMISS = new Set(['escape-key', 'outside-press', 'focus-out', 'item-press', 'close-press']);

export function GlobalSearchView({
  open,
  onOpenChange,
  query,
  onQueryChange,
  groups,
  loading = false,
  keysHeld = false,
  noneLit = false,
  noResultsFor = null,
  onPick,
  container,
  className,
}: GlobalSearchViewProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The plate centers under the whole field (Review 3), not under the bare <input> inside it.
  const anchorRef = useRef<HTMLDivElement>(null);
  // Set while the field holds focus as it closes, so focus returns to the trigger — but not when
  // the close came from a press somewhere else, which takes focus where it was pressed.
  const refocus = useRef(false);
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    triggerRef.current?.focus();
  }, [open]);

  // On a tablet, or a phone turned on its side. The list is its field's own popup, not a kit overlay.
  useBackToClose({ open, onClose: () => onOpenChange(false), enabled: useOverlaysClose() });

  const count = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div
      ref={anchorRef}
      data-slot="global-search"
      className={cn('relative flex w-full max-w-search min-w-0 justify-center', className)}
    >
      <Autocomplete.Root
        open={open}
        onOpenChange={(next, details) => {
          if (!next && DISMISS.has(details.reason)) onOpenChange(false);
        }}
        mode="none"
        items={groups}
        value={query}
        onValueChange={(next, details) => {
          // Choosing a row would write its name into the field; the query stays what was typed.
          if (details.reason !== 'item-press') onQueryChange(next);
        }}
        itemToStringValue={(row: SearchRow) => row.name}
        autoHighlight="always"
        keepHighlight
        // Held for the pointer too: a row it crosses would keep its place in the next answer.
        highlightItemOnHover={!keysHeld}
        openOnInputClick={false}
      >
        {open ? (
          <SearchField
            refocus={refocus}
            loading={loading && count > 0}
            keysHeld={keysHeld}
            noneLit={noneLit}
          />
        ) : (
          <SearchTrigger
            ref={triggerRef}
            data-attr="search"
            label={SEARCH_LABEL}
            shortcut="/"
            keyshortcuts="/"
            aria-label={SEARCH_LABEL}
            onClick={() => onOpenChange(true)}
            className="w-full"
          />
        )}
        <Autocomplete.Portal container={container}>
          <Autocomplete.Positioner
            anchor={anchorRef}
            align="center"
            sideOffset={12}
            className="isolate z-[calc(var(--z-toast)+1)] outline-none"
          >
            <Autocomplete.Popup
              data-slot="global-search-plate"
              // Search text, lake and people's names: never autocaptured (D240).
              className={cn(
                PLATE,
                'ph-no-capture flex max-h-(--available-height) w-[32.5rem] max-w-(--available-width) flex-col overflow-hidden pt-(--space-1_5)',
                'transition-opacity duration-(--duration-fast) ease-standard data-starting-style:opacity-0',
              )}
            >
              <Autocomplete.List
                data-slot="global-search-list"
                className="min-h-0 overflow-y-auto outline-none"
              >
                {(group: SearchGroup) => (
                  <Autocomplete.Group
                    key={group.id}
                    items={group.items}
                    data-slot="global-search-group"
                  >
                    <SearchGroupLabel data-slot="global-search-group-label">
                      {group.label}
                    </SearchGroupLabel>
                    <Autocomplete.Collection>
                      {(row: SearchRow) => (
                        <ResultRow
                          key={row.key}
                          row={row}
                          query={query}
                          onPick={onPick}
                          noneLit={noneLit}
                        />
                      )}
                    </Autocomplete.Collection>
                  </Autocomplete.Group>
                )}
              </Autocomplete.List>
              {count === 0 && <EmptyNote noResultsFor={noResultsFor} loading={loading} />}
              <div
                data-slot="global-search-foot"
                // All keys: with none to press (a touch screen) the plate ends on its rows.
                className="pointer-coarse:hidden mt-(--space-1_5) flex h-[2.375rem] shrink-0 items-center gap-(--space-4_5) border-0 border-t border-solid border-line px-(--space-4) text-assist leading-none text-fg3"
              >
                {count > 0 && (
                  // Hidden in place, so Esc doesn't move.
                  <span className={cn('contents', noneLit && 'invisible')}>
                    <FootKey keys={['↑', '↓']}>Move</FootKey>
                    <FootKey keys={['↵']}>Open</FootKey>
                  </span>
                )}
                <FootKey keys={['Esc']}>Close</FootKey>
              </div>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
    </div>
  );
}

/** The open field: the trigger's metrics with the rule lit, the query, and Esc at the end. */
function SearchField({
  refocus,
  loading,
  keysHeld,
  noneLit,
}: {
  refocus: { current: boolean };
  loading: boolean;
  keysHeld: boolean;
  noneLit: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = inputRef.current;
    input?.focus();
    // Runs before the field leaves the DOM: is focus still in it?
    return () => {
      refocus.current = document.activeElement === input;
    };
  }, [refocus]);
  return (
    <div
      data-slot="global-search-field"
      className={cn(
        'flex h-btn-sm w-full min-w-0 items-center gap-(--space-2) px-0 pb-(--space-0_5)',
        'border-0 border-b border-solid border-fg shadow-[0_1px_0_0_var(--fg)]',
        'text-assist leading-none text-fg',
      )}
    >
      <FontAwesomeIcon
        icon={faMagnifyingGlass}
        aria-hidden="true"
        className="h-[1em] shrink-0 text-fg2"
      />
      <Autocomplete.Input
        ref={inputRef}
        onKeyDown={holdKeys(keysHeld)}
        {...(noneLit ? { 'aria-activedescendant': undefined } : {})}
        aria-label={SEARCH_LABEL}
        placeholder={SEARCH_LABEL}
        className="ph-no-capture min-w-0 flex-1 bg-transparent p-0 text-assist leading-none text-fg caret-fg outline-none placeholder:text-fg3"
      />
      <SearchSpinner loading={loading} />
      <Kbd variant="dim" aria-hidden="true">
        Esc
      </Kbd>
    </div>
  );
}

export function ResultRow({
  row,
  query,
  onPick,
  noneLit,
}: {
  row: SearchRow;
  query: string;
  onPick: (row: SearchRow) => void;
} & Required<Pick<GlobalSearchViewProps, 'noneLit'>>) {
  const hit = splitMatch(row.name, query);
  return (
    <Autocomplete.Item
      value={row}
      data-slot="global-search-row"
      data-kind={row.kind}
      onClick={() => onPick(row)}
      className={cn(
        'flex h-12 cursor-pointer items-center gap-(--space-3) rounded-control px-(--space-4) text-fg1 outline-none select-none',
        'transition-colors duration-(--duration-instant) ease-standard',
        // With none lit, a press still opens the row under the pointer, so that one shows.
        noneLit ? 'hover:bg-raise' : 'data-highlighted:bg-raise',
      )}
    >
      <RowMark row={row} />
      <span className="flex min-w-0 flex-col gap-(--space-0_5)">
        <span
          data-slot="global-search-name"
          className="truncate text-row leading-(--lead-snug) text-fg"
        >
          {hit ? (
            <>
              {hit.before}
              <b className="font-semibold underline decoration-fg3 underline-offset-[3px]">
                {hit.match}
              </b>
              {hit.after}
            </>
          ) : (
            row.name
          )}
        </span>
        <span
          data-slot="global-search-sub"
          className={cn(
            'flex min-w-0 overflow-hidden text-assist leading-(--lead-snug) text-fg2',
            row.kind === 'skater' && 'font-(family-name:--family-mono) text-mono-sm',
          )}
        >
          {/* A lake's towns are cut short before its state and size, which never are (D573). */}
          {row.sub !== '' && <span className="min-w-0 truncate">{row.sub}</span>}
          {row.subKeep !== undefined && (
            <span data-slot="global-search-sub-keep" className="flex-none whitespace-pre">
              {row.subKeep}
            </span>
          )}
          {row.subWide !== undefined && (
            // What the lake is, for the plate with room, and the first to give way there: the
            // phone's list hides it.
            <span
              data-slot="global-search-sub-wide"
              className="min-w-0 shrink-[999] overflow-hidden text-ellipsis whitespace-pre"
            >
              {' · '}
              {row.subWide}
            </span>
          )}
        </span>
      </span>
      {row.meta !== undefined && (
        <span
          data-slot="global-search-meta"
          className="ml-auto shrink-0 text-assist leading-none whitespace-nowrap text-fg2"
        >
          {row.meta}
        </span>
      )}
    </Autocomplete.Item>
  );
}

/**
 * The leading slot, {@link MARK_W} × {@link MARK_H}: a lake's or a bay's outline, a pin, or the
 * person's circle. The outline has nearly the row's whole height (D576): the row is 48 tall.
 */
const MARK_W = 44;
const MARK_H = 40;
const MARK_BOX = 'h-10 w-11 shrink-0';

function RowMark({ row }: { row: SearchRow }) {
  if (row.kind === 'skater') {
    return (
      <span className="flex w-11 shrink-0 justify-center">
        <Avatar
          name={row.name}
          {...(row.imageUrl ? { src: row.imageUrl } : {})}
          aria-hidden="true"
        />
      </span>
    );
  }
  if (row.silhouette) return <Outline rings={row.silhouette.rings} bbox={row.silhouette.bbox} />;
  // Its outline is on the way: the slot shows it is loading, in the box the shape will take, rather
  // than flash a pin.
  if (row.outlineAsked) {
    return <Skeleton data-slot="global-search-mark-wait" className={MARK_BOX} />;
  }
  return (
    <span
      data-slot="global-search-pin"
      className={cn(MARK_BOX, 'flex items-center justify-center text-fg2')}
    >
      <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" className="h-[0.9375rem]" />
    </span>
  );
}

/** A lake's shape, small: the outline only, never anyone's track or put-in. */
function Outline({ rings, bbox }: NonNullable<SearchRow['silhouette']>) {
  const W = MARK_W;
  const H = MARK_H;
  const p = silhouetteProjection(bbox, W, H, 2);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden="true"
      data-slot="global-search-outline"
      className={MARK_BOX}
    >
      <path
        d={ringsToPath(rings, p)}
        fillRule="evenodd"
        className="fill-raise stroke-fg2"
        strokeWidth={0.8}
      />
    </svg>
  );
}

export function EmptyNote({
  noResultsFor,
  loading,
}: {
  noResultsFor: string | null;
  loading: boolean;
}) {
  const press = useCoarsePointer() ? 'Tap' : 'Click';
  if (loading) return <SearchStatus loading className="h-12" />;
  return (
    <div
      role="status"
      data-slot="global-search-empty"
      className="flex flex-col gap-(--space-1_5) px-(--space-4) pt-(--space-4_5) pb-(--space-5)"
    >
      {noResultsFor !== null ? (
        <>
          <span className="text-row text-fg">
            No lakes, bays, or skaters match “{noResultsFor}”.
          </span>
          <span className="text-assist leading-body text-fg2">
            Know water we don’t have? {press} it on the Explore map to ask the moderators to add it.
          </span>
        </>
      ) : (
        <span className="text-assist leading-body text-fg2">
          Type the name of a lake, a bay, or a skater.
        </span>
      )}
    </div>
  );
}
