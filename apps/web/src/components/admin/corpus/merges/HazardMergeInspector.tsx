import type { Season } from '@skating/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { FactList } from '@/components/kit/fact-list';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import {
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../inspector/InspectorFrame';
import { useInspectorPane } from '../../inspector/inspectorContext';
import {
  canUnmerge,
  dayAndClock,
  drawnBy,
  ifUnmerged,
  isApart,
  isPast,
  lakeName,
  type MergePersonView,
  type MergeView,
  overlapPct,
  pinFacts,
  subAreaOf,
  townOf,
  typeWord,
  unmergeWhat,
} from './mergesModel';
import { MERGES_WORDS as W } from './mergesWords';
import { ReasonBar } from './ReasonBar';

/**
 * **One hazard merge, from props** (the board's inspector): inside the shared frame —
 *
 * - **Head**: *Hazard merge*, where it is (the lake, its sub-area, the town the hazard's center is
 *   in, the winter when it is a past one), and *Open in Body →*.
 * - **The map** (the caller's: its reads, its failure).
 * - **The two pins side by side**, *Kept* and *Folded in*: who drew each (a deleted account by the
 *   tombstone's name), the type each skater chose — on each pin, since pins fold by family and the
 *   two can differ — and its facts: when, its confirms, where it is drawn now. An erased pin says so.
 * - **The merge** (when, whose drawing set it off, the overlap against the bar, the state), and what
 *   unmerging does — or, once apart, who unmerged it, when, and why.
 * - **The bar**: *Unmerge* (U) while the pair is still merged and the viewer may unmerge; pressed, it
 *   opens into the optional reason over *Unmerge* (⌘⏎) and *Cancel* (Esc). No modal (the founder's
 *   ruling). A viewer who can read but not unmerge sees no bar; everything else reads the same.
 *
 * No reads, no writes: the route binds them. A refusal is the shell's toast (D268), and the bar stays
 * open over what was typed.
 */
export type HazardMergeInspectorProps = {
  view: MergeView;
  /** This winter: a merge of an earlier one says its pins left the map on 1 July. */
  current: Season;
  timeZone?: string;
  /** The map band, the route's (its reads and their failure). */
  map: ReactNode;
  /** The viewer may unmerge (`corpus.preIce`). */
  may: boolean;
  /** Send the unmerge with the reason typed (blank: none); resolves whether it landed. */
  onUnmerge: (reason: string) => Promise<boolean>;
  pending: boolean;
  /** *Open in Body →*, the router's link (an anchor in a story). */
  bodyLink?: ReactNode;
  /** A story's seam: the bar drawn open, with this typed. */
  openWith?: string;
};

const MICRO =
  'min-w-0 truncate text-kick leading-none font-medium tracking-kick text-fg2 uppercase';

/** A person as the inspector names them: the circle, the full name, the handle. */
function Person({ person, size = 'md' }: { person: MergePersonView | null; size?: 'sm' | 'md' }) {
  if (person === null) return <span className="text-row text-fg3">{W.nobody}</span>;
  return (
    <PersonLockup
      name={person.name}
      src={person.profileImageUrl}
      size={size}
      data-deleted={person.deleted ? '' : undefined}
      {...(person.handle !== null && size === 'md' && { handle: person.handle })}
    />
  );
}

function PinColumn({
  view,
  which,
  current,
  timeZone,
}: {
  view: MergeView;
  which: 'kept' | 'folded';
  current: Season;
  timeZone?: string;
}) {
  const pin = view[which];
  return (
    <Section
      title={which === 'kept' ? W.kept : W.folded}
      data-slot={`merge-${which}`}
      className={cn(
        'min-w-0 gap-(--space-3)',
        which === 'kept'
          ? 'pe-(--space-6)'
          : 'border-0 border-s border-solid border-line ps-(--space-6)',
      )}
    >
      <div className="flex min-w-0 flex-col gap-(--space-2)">
        {pin === null ? (
          <span data-slot="merge-pin-erased" className="text-row leading-snug text-fg2">
            {W.erased}
          </span>
        ) : (
          <>
            <div className="flex min-h-(--size-badge) items-center">
              <Person person={pin.by} />
            </div>
            <span
              data-slot="merge-pin-type"
              className="text-[1.375rem] leading-tight font-medium text-fg"
            >
              {typeWord(pin.type)}
            </span>
          </>
        )}
      </div>
      <FactList rows={pinFacts(view, which, current, timeZone)} />
    </Section>
  );
}

export function HazardMergeInspector({
  view,
  current,
  timeZone,
  map,
  may,
  onUnmerge,
  pending,
  bodyLink,
  openWith,
}: HazardMergeInspectorProps) {
  // The bar's draft is this merge's: another opens closed.
  const [draft, setDraft] = useState<{ id: string; reason: string } | null>(
    openWith === undefined ? null : { id: view.actionId, reason: openWith },
  );
  const open = draft !== null && draft.id === view.actionId ? draft : null;
  const offered = canUnmerge(view, may);
  // The bar's U binds to the inspector column (the route's provider).
  const pane = useInspectorPane();
  const close = () => {
    setDraft(null);
    // Back to the pane, so its keys (U, Esc to the list) act again.
    pane.current?.focus();
  };
  // The merge drawn now, read when a send answers: another may have been opened meanwhile — in this
  // inspector, or in a new one that replaced it (`null` once this one is gone).
  const shown = useRef<string | null>(view.actionId);
  useEffect(() => {
    shown.current = view.actionId;
    return () => {
      shown.current = null;
    };
  }, [view.actionId]);
  const send = async () => {
    if (open === null) return;
    const sent = open.id;
    // Landed, the bar goes with the merge; refused, it stays open over what was typed. An answer that
    // lands once another merge is open leaves that one's bar and focus alone.
    if ((await onUnmerge(open.reason)) && shown.current === sent) close();
  };

  const pct = overlapPct(view.overlap);
  const where = [
    lakeName(view),
    subAreaOf(view),
    townOf(view),
    isPast(view, current) ? W.season(view.season) : null,
  ].filter((p): p is string => p !== null);
  const state = view.state;

  const head = (
    <>
      <InspectorHeadTitle>{W.kicker}</InspectorHeadTitle>
      <span data-slot="merge-where" className={MICRO}>
        {where.join(' · ')}
      </span>
      {bodyLink !== undefined && <InspectorHeadEnd>{bodyLink}</InspectorHeadEnd>}
    </>
  );

  const actions = !offered ? null : open !== null ? (
    <ReasonBar
      aria-label={W.barLabel}
      label={W.reasonLabel}
      placeholder={W.reasonPlaceholder}
      value={open.reason}
      onChange={(reason) => setDraft({ id: view.actionId, reason })}
      confirm={W.unmerge}
      confirmWhat={unmergeWhat(view, current)}
      onConfirm={() => void send()}
      cancel={W.cancel}
      onCancel={close}
      pending={pending}
    />
  ) : (
    <ActionBar
      aria-label={W.barLabel}
      pane={pane}
      groups={[
        {
          id: 'merge',
          items: [
            {
              id: 'unmerge',
              label: W.unmerge,
              hotkey: 'U',
              what: W.whatOpen(unmergeWhat(view, current)),
              onPress: () => setDraft({ id: view.actionId, reason: '' }),
              loading: pending,
              disabled: pending,
            },
          ],
        },
      ]}
    />
  );

  const mergeFacts = [
    {
      label: W.mergedKey,
      value: (
        <span>
          {dayAndClock(view.mergedAt, timeZone)} <span className="text-fg3">· {drawnBy(view)}</span>
        </span>
      ),
    },
    {
      label: W.overlapKey,
      value:
        pct === null ? (
          <span className="text-fg3">{W.overlapNotRecorded}</span>
        ) : (
          <span>
            {W.overlapValue(pct)} <span className="text-fg3">· {W.foldsAt}</span>
          </span>
        ),
    },
    ...(isApart(view) ? [] : [{ label: W.stateKey, value: W.merged }]),
  ];

  return (
    <InspectorFrame head={head} actions={actions}>
      <div data-slot="merge-map" className="border-0 border-b border-solid border-line">
        {map}
      </div>
      <div className="grid grid-cols-2 px-gutter pt-(--space-5_5)">
        <PinColumn
          view={view}
          which="kept"
          current={current}
          {...(timeZone !== undefined && { timeZone })}
        />
        <PinColumn
          view={view}
          which="folded"
          current={current}
          {...(timeZone !== undefined && { timeZone })}
        />
      </div>
      <div className="grid grid-cols-2 gap-(--space-6) px-gutter pt-(--space-5_5)">
        <Section title={W.theMerge} data-slot="merge-facts" className="gap-(--space-3)">
          <FactList rows={mergeFacts} />
        </Section>
        {state.kind === 'unmerged' ? (
          <Section title={W.unmergedSection} data-slot="merge-unmerged" className="gap-(--space-3)">
            <FactList
              rows={[
                { label: W.byKey, value: <Person person={state.by} size="sm" /> },
                {
                  label: W.whenKey,
                  value: state.at === null ? W.unmergedByUnknown : dayAndClock(state.at, timeZone),
                },
                ...(state.reason === null
                  ? []
                  : [
                      {
                        label: W.reasonKey,
                        value: (
                          <span
                            data-slot="merge-reason"
                            className="block border-0 border-s border-solid border-fg3 px-(--space-3) text-assist leading-snug text-fg2 italic"
                          >
                            {state.reason}
                          </span>
                        ),
                      },
                    ]),
              ]}
            />
          </Section>
        ) : state.kind === 'merged' && view.kept !== null && view.folded !== null ? (
          <Section title={W.ifUnmerged} data-slot="merge-if" className="gap-(--space-3)">
            <FactList rows={ifUnmerged(view, current, timeZone)} />
          </Section>
        ) : null}
      </div>
    </InspectorFrame>
  );
}
