import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMagnifyingGlass } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import {
  INACTIVE_BADGE,
  searchQueryArg,
  waterBodyClassLabel,
  waterBodyDisplayName,
} from '@skating/core';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { holdKeys } from './kit/search-parts';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from './ui/combobox';

/** A search result row from `waterBodies.searchByName` — a lake, or a named bay inside one (D60). */
export type LakeHit = {
  kind: 'body' | 'subArea';
  _id: string;
  /** The page to open. For a bay this is its **parent** — a sub-area is a name on a lake, not a
   *  page of its own — framed on the bay's own bbox. */
  waterBodyId: string;
  name: string;
  /** Set on a bay hit, so the row can say which lake it's part of. */
  parentName?: string;
  type: string;
  centroid: { lat: number; lng: number };
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number };
  states: string[];
  /** The body is dormant (A07b): the row wears the "Inactive" badge. Removed bodies never appear. */
  inactive?: boolean;
};

/**
 * The right-hand meta on a result row: "Lake · NY" for a body, "in Lake Champlain" for a bay.
 *
 * A bay's own type would be its parent's, which tells you nothing you didn't just read — where it
 * *is* does, and it's the disambiguation people need when three lakes have a South Bay.
 */
function hitMeta(hit: LakeHit): string {
  if (hit.kind === 'subArea' && hit.parentName) return `in ${hit.parentName}`;
  const type = waterBodyClassLabel(hit.type);
  const meta = hit.states.length ? `${type} · ${hit.states.join(', ')}` : type;
  return hit.inactive ? `${INACTIVE_BADGE} · ${meta}` : meta;
}

/** Whether the lakes for what's typed are still to come: not asked for yet, or not answered. */
export function awaitingLakes(text: string, asked: string, results: unknown): boolean {
  return text.trim() !== asked.trim() || (text.trim() !== '' && results === undefined);
}

/**
 * Presentational lake-search box on the shadcn/Base-UI `Combobox`. Convex-free so it's testable.
 * Client filtering is disabled (`filter={null}`) so the server's typo-tolerant matches survive.
 * `open` is optional (uncontrolled in the app; forced in tests to render the result list).
 */
export function LakeSearchBox({
  items,
  inputValue,
  onInputValueChange,
  onSelect,
  emptyVisible,
  stale,
  open,
}: {
  items: LakeHit[];
  inputValue: string;
  onInputValueChange: (value: string) => void;
  onSelect: (hit: LakeHit) => void;
  emptyVisible: boolean;
  /** `items` don't answer what's typed (`awaitingLakes`): Enter and the arrows do nothing. */
  stale: boolean;
  open?: boolean;
}) {
  // Enter with no row chosen would close the list and clear the field: it does nothing instead.
  const chosen = useRef(false);
  return (
    <Combobox
      items={items}
      filter={null}
      open={open}
      inputValue={inputValue}
      onInputValueChange={onInputValueChange}
      itemToStringLabel={(hit: LakeHit | null) => hit?.name ?? ''}
      isItemEqualToValue={(a: LakeHit | null, b: LakeHit | null) => a?._id === b?._id}
      onValueChange={(hit: LakeHit | null) => {
        if (hit) onSelect(hit);
      }}
      onItemHighlighted={(hit: LakeHit | undefined) => {
        chosen.current = hit !== undefined;
      }}
    >
      <div className="relative">
        <FontAwesomeIcon
          icon={faMagnifyingGlass}
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <ComboboxInput
          className="pl-8"
          onKeyDown={(e) => holdKeys(stale || (e.key === 'Enter' && !chosen.current))(e)}
          placeholder="Search lakes by name…"
          aria-label="Search lakes by name"
        />
      </div>
      <ComboboxContent>
        <ComboboxList>
          {(hit: LakeHit) => (
            <ComboboxItem key={hit._id} value={hit}>
              <span className="flex-1 truncate">{waterBodyDisplayName(hit.name)}</span>
              <span className="text-xs text-muted-foreground">{hitMeta(hit)}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
        {emptyVisible && !stale ? (
          <div className="px-2 py-4 text-center text-sm text-muted-foreground">No lakes found.</div>
        ) : null}
      </ComboboxContent>
    </Combobox>
  );
}

/**
 * Map search box (Phase 02b). Full-text lake lookup over the regional corpus via
 * `waterBodies.searchByName` (server-side, typo-tolerant); the query is debounced and skipped
 * under 2 chars. Selecting a result navigates to `/water/$id` — the detail drawer opens and flies
 * the map to the lake (reusing the existing fly-to), so search needs no map wiring of its own.
 */
export function LakeSearch() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setDebounced(text), 150);
    return () => clearTimeout(id);
  }, [text]);

  const arg = searchQueryArg(debounced);
  const results = useQuery(api.waterBodies.searchByName, arg);

  return (
    <LakeSearchBox
      items={results ?? []}
      inputValue={text}
      onInputValueChange={setText}
      stale={awaitingLakes(text, debounced, results)}
      emptyVisible={arg !== 'skip' && results !== undefined && results.length === 0}
      onSelect={(hit) => {
        setText('');
        // A bay opens its parent's page. The `sub` param carries which bay, so the map frames the
        // bay's bbox instead of the whole lake (step 8) — searching Malletts shouldn't put you 200 km
        // out on Champlain.
        navigate({
          to: '/water/$id',
          params: { id: hit.waterBodyId },
          ...(hit.kind === 'subArea' ? { search: { sub: hit._id } } : {}),
        });
      }}
    />
  );
}
