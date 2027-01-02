import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMagnifyingGlass } from '@fortawesome/sharp-regular-svg-icons';
import type { CorpusNameDismissReason } from '@skating/core';
import { type ComponentProps, type ReactNode, type RefObject, useRef, useState } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { Button } from '@/components/kit/button';
import {
  DropdownMenu,
  DropdownMenuCaret,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/kit/dropdown-menu';
import { Input, InputGroup, InputGroupIcon } from '@/components/kit/input';
import { Kbd } from '@/components/kit/kbd';
import { ListEnd } from '@/components/kit/list-end';
import { Note } from '@/components/kit/note';
import { RetryNote } from '@/components/kit/retry-note';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { ToolbarItem } from '@/components/kit/toolbar';
import { usePaneKeys } from '@/lib/keys';
import { cn } from '@/lib/utils';

import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import { isFailed, type Loadable } from '../../../reads/consoleReads';
import { LakeCards } from './LakeCards';
import {
  DISMISS_REASONS,
  defaultLake,
  emailsStat,
  type LakeChoice,
  lakeChoices,
  offered,
  type PlaceNameItem,
  type PlaceNameVerb,
  refusalsSaid,
  type SpellingsChange,
  seenInStat,
  setLakeLever,
  spellingChips,
} from './placeNamesModel';
import { PLACE_NAME_WORDS as W } from './placeNameWords';
import { SpellingChips } from './SpellingChips';

/**
 * **Board 4.7, drawn from props** — the Place names inspector inside the shared frame:
 *
 * - **Head**: the name, and the way to the Body console where it has a lake (the caller's).
 * - **The stats**: *Emails* (how many, how many on skating days) and *Seen in* (its states).
 * - **Spellings** (`SpellingChips`): each with its email count, the name marked, *Suggested* on the
 *   one the emails use most; a dot makes a spelling the name, × removes one, *Add a spelling* adds
 *   one — each a write of its own, drawn only where `setSpellings` is allowed.
 * - **Which lake** (`LakeCards`): the lakes it met, each with its outline; *Now* on the lake it is on,
 *   *Suggested* on the lake the emails named — the default pick (Review 11 rule 3); and *Another lake*,
 *   a search over every body, its pick a card of its own.
 * - **The bar**: *Set <the pick>* (S), *Dismiss* (D, a menu of the five reasons) on an open name;
 *   *Reopen* (R) on a dismissed one — each only where `can` allows it; a refusal said once.
 *
 * No reads, no writes: the container binds them. A refusal from a write is the shell's toast (D268).
 */

/** A body found by *Another lake*. */
export type FoundLake = { id: string; name: string; states: string[] };

export type LakeSearch = {
  query: string;
  onQueryChange: (q: string) => void;
  /** `null`: nothing asked yet (under two letters). */
  hits: Loadable<FoundLake[]> | null;
  onRetry?: () => void;
};

export type PlaceNameDecision =
  | { verb: 'setLake'; lakeId: string; lake: string }
  | { verb: 'dismissPlaceName'; reason: CorpusNameDismissReason }
  | { verb: 'reopenPlaceName' }
  | { verb: 'setSpellings'; change: SpellingsChange };

export type PlaceNamesInspectorProps = {
  item: PlaceNameItem;
  locked: DecidedState | null;
  now: number;
  /** Each lake's outline, for its card. */
  outlineOf: (id: string) => Loadable<GeoJSON.Polygon | GeoJSON.MultiPolygon | null>;
  search: LakeSearch;
  /** Told the lake *Another lake* found, so the caller can read its card's outline. */
  onFind?: (lake: FoundLake) => void;
  /** The head's way into the Body console (drawn only with a lake), or none. */
  bodyLink?: ReactNode;
  onDecide: (decision: PlaceNameDecision) => Promise<boolean>;
  pending: PlaceNameVerb | null;
  pane?: RefObject<HTMLElement | null>;
};

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

const KICK = 'text-kick leading-none font-semibold tracking-kick uppercase text-fg3';

/** *Dismiss ▾*: the five reasons, one press each. */
function DismissMenu({
  open,
  onOpenChange,
  busy,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  onPick: (reason: CorpusNameDismissReason) => void;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <ToolbarItem
        aria-label={W.dismiss}
        aria-keyshortcuts="D"
        data-slot="place-names-dismiss"
        render={
          <DropdownMenuTrigger render={<Button loading={busy} disabled={busy} />}>
            {W.dismiss}
            <Kbd>D</Kbd>
            <DropdownMenuCaret />
          </DropdownMenuTrigger>
        }
      />
      <DropdownMenuContent align="end" data-slot="place-names-dismiss-menu">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{W.dismissAs}</DropdownMenuLabel>
          {DISMISS_REASONS.map((r) => (
            <DropdownMenuItem
              key={r.reason}
              data-reason={r.reason}
              onClick={() => onPick(r.reason)}
            >
              {r.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** *Another lake*: the search over every body, and its hits to pick from. */
export function AnotherLake({
  search,
  picked,
  onPick,
}: {
  search: LakeSearch;
  picked: string | null;
  onPick: (lake: FoundLake) => void;
}) {
  const { hits } = search;
  return (
    <div data-slot="place-names-another" className="flex flex-col gap-(--space-2)">
      <span className={KICK}>{W.anotherLake}</span>
      <InputGroup>
        <InputGroupIcon>
          <FontAwesomeIcon icon={faMagnifyingGlass} />
        </InputGroupIcon>
        <Input
          type="search"
          aria-label={W.searchAnyBody}
          placeholder={W.searchAnyBody}
          value={search.query}
          onChange={(e) => search.onQueryChange(e.currentTarget.value)}
        />
      </InputGroup>
      {hits === null ? null : hits === undefined ? (
        <div role="status" aria-label={W.searching}>
          <SkeletonText width="60%" />
        </div>
      ) : isFailed(hits) ? (
        <RetryNote onRetry={search.onRetry}>{W.searchFailed}</RetryNote>
      ) : hits.length === 0 ? (
        <ListEnd>{W.searchNone}</ListEnd>
      ) : (
        <ul data-slot="place-names-hits" className="m-0 flex list-none flex-col p-0">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                aria-pressed={picked === h.id}
                onClick={() => onPick(h)}
                className={cn(
                  'flex w-full cursor-pointer items-baseline gap-(--space-2) border-0 border-b border-dotted border-line bg-transparent px-(--space-1) py-(--space-1_5) text-start',
                  'text-row text-fg1 hover:bg-lift-05 aria-pressed:bg-lift-05 aria-pressed:text-fg',
                )}
              >
                <span className="min-w-0 truncate">{h.name}</span>
                {h.states.length > 0 && (
                  <span className="shrink-0 font-(family-name:--family-mono) text-mono-sm text-fg3">
                    {h.states.join(' · ')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PlaceNamesInspector({
  item,
  locked,
  now: _now,
  outlineOf,
  search,
  onFind,
  bodyLink,
  onDecide,
  pending,
  pane,
}: PlaceNamesInspectorProps) {
  const decided = locked !== null || item.status !== 'open' || item.decided !== null;
  // The pick and a lake found are this name's: another name opens on its own default.
  const [picked, setPicked] = useState<{ name: string; id: string } | null>(null);
  const [found, setFound] = useState<{ name: string; lake: FoundLake } | null>(null);
  const [dismissOpen, setDismissOpen] = useState(false);
  const own = found !== null && found.name === item.id ? found.lake : null;
  const choices: LakeChoice[] = lakeChoices(item, own);
  const pickId =
    picked !== null && picked.name === item.id && choices.some((c) => c.id === picked.id)
      ? picked.id
      : defaultLake(choices);
  const pick = decided ? null : (choices.find((c) => c.id === pickId) ?? null);
  const setLever = decided ? null : setLakeLever(item, pick);
  const canDismiss = !decided && offered(item, 'dismissPlaceName');
  const canReopen = offered(item, 'reopenPlaceName');
  const canSpell = !decided && offered(item, 'setSpellings');
  const busy = pending !== null;
  const send = (d: PlaceNameDecision) => {
    if (!busy) void onDecide(d);
  };
  const unbound = useRef<HTMLElement | null>(null);
  usePaneKeys(pane ?? unbound, [
    {
      key: 'D',
      run: () => setDismissOpen(true),
      enabled: pane !== undefined && canDismiss && !busy,
      label: W.dismiss,
    },
  ]);
  const refused = refusalsSaid(item);
  const emails = emailsStat(item);
  const seen = seenInStat(item);

  const head = (
    <>
      <InspectorHeadTitle>{item.name}</InspectorHeadTitle>
      {bodyLink != null && <InspectorHeadEnd>{bodyLink}</InspectorHeadEnd>}
    </>
  );

  const items = [
    ...(setLever === null
      ? []
      : [
          {
            id: 'setLake',
            label: setLever.label,
            hotkey: 'S' as const,
            what: W.whatSet,
            onPress: () => send({ verb: 'setLake', lakeId: setLever.lakeId, lake: setLever.lake }),
            loading: pending === 'setLake',
            disabled: busy,
          },
        ]),
    ...(canDismiss
      ? [
          {
            kind: 'control' as const,
            id: 'dismiss',
            control: (
              <DismissMenu
                open={dismissOpen}
                onOpenChange={setDismissOpen}
                busy={pending === 'dismissPlaceName'}
                onPick={(reason) => send({ verb: 'dismissPlaceName', reason })}
              />
            ),
          },
        ]
      : []),
    ...(canReopen
      ? [
          {
            id: 'reopen',
            label: W.reopen,
            hotkey: 'R' as const,
            what: W.whatReopen,
            onPress: () => send({ verb: 'reopenPlaceName' }),
            loading: pending === 'reopenPlaceName',
            disabled: busy,
          },
        ]
      : []),
  ];
  const actions =
    items.length === 0 ? null : (
      <ActionBar
        data-slot="place-names-actions"
        aria-label={W.bar}
        pane={pane}
        groups={[{ id: 'placeName', items }]}
      />
    );

  return (
    // A dismissed name's bar holds *Reopen*: the frame's lock is only a placed name's, or a decision
    // made while it was open here.
    <InspectorFrame head={head} actions={actions} locked={canReopen ? null : locked}>
      <div data-slot="place-names-handler" className="@container">
        <StatGrid
          data-slot="place-names-stats"
          columns={2}
          className="border-0 border-b border-dotted border-line px-(--space-5) py-(--space-3)"
        >
          <StatTile label={W.emails} value={emails.value} sub={emails.sub} />
          <StatTile label={W.seenIn} value={seen.value} sub={seen.sub} />
        </StatGrid>
        {(refused.length > 0 || item.dismissed !== null) && (
          <Part className="flex flex-col gap-(--space-2)">
            {item.dismissed !== null && (
              <Note data-slot="place-names-dismissed">
                {[W.dismissedAs(W.reasons[item.dismissed.reason]), item.dismissed.note]
                  .filter((p): p is string => p !== null && p !== '')
                  .join(': ')}
              </Note>
            )}
            {refused.map((r) => (
              <Note key={r} data-slot="place-names-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        <Part>
          <Section title={W.spellings} data-slot="place-names-spellings">
            <div className="flex flex-col gap-(--space-2_5)">
              <SpellingChips
                chips={spellingChips(item)}
                editable={canSpell}
                pending={busy}
                onChange={(change) => send({ verb: 'setSpellings', change })}
              />
              <p className="m-0 text-assist leading-list text-fg3">{W.spellingsAssist}</p>
            </div>
          </Section>
        </Part>
        <Part>
          <Section
            title={W.whichLake}
            data-slot="place-names-lakes"
            end={choices.length > 0 ? <span className={KICK}>{W.theLakesItMet}</span> : undefined}
          >
            <div className="flex flex-col gap-(--space-4)">
              {choices.length > 0 && (
                <LakeCards
                  choices={choices}
                  value={decided ? null : pickId}
                  readOnly={decided}
                  onValueChange={(id) => setPicked({ name: item.id, id })}
                  outlineOf={outlineOf}
                />
              )}
              {!decided && offered(item, 'setLake') && (
                <AnotherLake
                  search={search}
                  picked={own?.id ?? null}
                  onPick={(lake) => {
                    setFound({ name: item.id, lake });
                    setPicked({ name: item.id, id: lake.id });
                    onFind?.(lake);
                  }}
                />
              )}
            </div>
          </Section>
        </Part>
      </div>
    </InspectorFrame>
  );
}
