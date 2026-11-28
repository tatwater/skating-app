import type { ComponentProps, ReactElement, ReactNode, RefObject } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { CompareTable } from '@/components/kit/compare-table';
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import { LinkChip } from '../../../inbox/blocks/LinkChip';
import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import type { PairSide } from '../../map/pairMapScene';
import {
  alsoRows,
  bodyLine,
  compareRows,
  type DuplicatesItem,
  type DuplicateVerb,
  differWords,
  foldedRows,
  keptLine,
  leversOf,
  raisedAgainNote,
  refusalsSaid,
  sideName,
  sourceTag,
  whyWords,
} from './duplicatesModel';
import { DUPLICATE_WORDS as W } from './duplicateWords';

/**
 * **Board 4.1, drawn from props** — the Duplicates inspector inside the shared frame:
 *
 * - **Head**: *Pair* (a flagged body alone, or one catalog's feature twice, says so), the task's
 *   body, and *Open A in Body* — the side on top, as the board's link follows its switch.
 * - **The map** (a pair): `OutlinePair` — both outlines, *A on top / B on top*, a legend naming each
 *   side's catalog and acres, the overlap as flagged.
 * - **Why they are one body**: the flag's reason and the server's words (core's `pairWhy`).
 * - **Side by side**: `CompareTable` over the fields the server compared, *2 of 14 fields differ*,
 *   what hangs on each side, then *Kept either way* (the merge's own rule).
 * - **Also on this body**: its open asks and the campaign that queued it.
 * - **Catalog twice** and **a solo body**: the body, what the merge folded in (or not recorded), and
 *   only *Looks right*.
 * - **The bar**: *Keep A* (A), *Keep B* (B), *Not duplicates* (N), *Looks right* (L) — each drawn
 *   only where the item's `can` allows it; a refusal is said once in the body, never a button.
 *
 * No reads, no writes: the container binds them. A refusal from the write is the shell's toast
 * (D268).
 */

export type DuplicatesInspectorProps = {
  item: DuplicatesItem;
  locked: DecidedState | null;
  now: number;
  /** The pair's map (`CorpusPairMap` in the app, a still in a story); `null` draws none. */
  map: ReactNode;
  /** Which side is on top (the map's switch, and the head's link). */
  top: PairSide;
  /** *Open A in Body* for the side on top: an anchor element (the router's link), unstyled. */
  bodyLink: ReactElement;
  onDecide: (verb: DuplicateVerb) => Promise<boolean>;
  pending: DuplicateVerb | null;
  /** The inspector pane: the bar's keys act only while focus is inside it. */
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
};

/** The map band's height across the inspector. */
export const DUPLICATES_MAP_HEIGHT = 360;

const MICRO =
  'text-kick leading-none font-medium tracking-kick uppercase text-fg2 truncate min-w-0';
const KICK = 'text-kick leading-none font-semibold tracking-kick uppercase text-fg3';

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

/** A compare head: the side's letter and its catalog. */
const sideHead = (letter: 'A' | 'B', tag: string | null) =>
  tag === null ? letter : `${letter} · ${tag}`;

export function DuplicatesInspector({
  item,
  locked,
  now: _now,
  map,
  top,
  bodyLink,
  onDecide,
  pending,
  pane,
  timeZone,
}: DuplicatesInspectorProps) {
  const decided = locked !== null || item.decided !== null;
  const levers = decided ? [] : leversOf(item);
  const busy = pending !== null;
  const again = raisedAgainNote(item, timeZone);
  const refused = refusalsSaid(item);
  const pair = item.b !== null;
  const why = whyWords(item);
  const kept = keptLine(item);
  const folded = item.shape === 'sameSource' ? foldedRows(item) : null;
  const side = top === 'a' ? 'A' : 'B';

  const head = (
    <>
      <InspectorHeadTitle>{W.title[item.shape]}</InspectorHeadTitle>
      <span data-slot="duplicates-head-line" className={MICRO}>
        {pair ? sideName(item.a) : bodyLine(item.body)}
      </span>
      <InspectorHeadEnd>
        <LinkChip
          link={bodyLink}
          label={pair ? W.openInBody(side) : W.openBody}
          slot="open-in-body"
        />
      </InspectorHeadEnd>
    </>
  );

  const actions =
    levers.length === 0 ? null : (
      <ActionBar
        data-slot="duplicates-actions"
        aria-label={W.bar}
        pane={pane}
        groups={[
          {
            id: 'duplicate',
            items: levers.map((l) => ({
              id: l.verb,
              label: l.label,
              hotkey: l.hotkey,
              what: l.what,
              onPress: () => {
                if (!busy) void onDecide(l.verb);
              },
              loading: pending === l.verb,
              disabled: busy,
            })),
          },
        ]}
      />
    );

  return (
    <InspectorFrame head={head} actions={actions} locked={locked}>
      <div data-slot="duplicates-handler" className="@container">
        {pair && (
          <div
            data-slot="duplicates-map"
            className="min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line empty:hidden"
          >
            {map}
          </div>
        )}
        {(again !== null || refused.length > 0) && (
          <Part className="flex flex-col gap-(--space-2)">
            {again !== null && <Note data-slot="duplicates-raised-again">{again}</Note>}
            {refused.map((r) => (
              <Note key={r} data-slot="duplicates-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        {pair ? (
          <>
            <Part>
              <Section title={W.why} data-slot="duplicates-why">
                <div className="flex flex-col gap-(--space-2)">
                  {why.kicker !== null && (
                    <span data-slot="duplicates-why-reason" className={KICK}>
                      {why.kicker}
                    </span>
                  )}
                  <p className="m-0 text-row leading-snug text-fg1">{why.words}</p>
                </div>
              </Section>
            </Part>
            <Part>
              <Section
                title={W.sideBySide}
                data-slot="duplicates-side-by-side"
                end={
                  <span data-slot="duplicates-differ" className={KICK}>
                    {differWords(item)}
                  </span>
                }
              >
                <CompareTable
                  aria-label={W.sideBySide}
                  columns={[
                    { label: sideHead('A', sourceTag(item.a.source)), tone: 'lit' },
                    {
                      label: sideHead('B', item.b === null ? null : sourceTag(item.b.source)),
                      tone: 'lit',
                    },
                  ]}
                  rows={compareRows(item)}
                />
                {kept !== null && (
                  <p data-slot="duplicates-kept" className="m-0 text-assist leading-list text-fg2">
                    {kept}
                  </p>
                )}
              </Section>
            </Part>
          </>
        ) : (
          <Part>
            <Section title={W.title[item.shape]} data-slot="duplicates-lone">
              <div className="flex flex-col gap-(--space-3)">
                <p className="m-0 text-row leading-snug text-fg1">
                  {item.shape === 'sameSource' ? W.sameSourceLine : W.soloLine}
                </p>
                {item.shape === 'sameSource' && (
                  <div className="flex flex-col gap-(--space-2)" data-slot="duplicates-folded">
                    <span className={KICK}>{W.foldedIn}</span>
                    {folded === null ? (
                      <p className="m-0 text-row text-fg2">{W.foldedInNotRecorded}</p>
                    ) : (
                      <FactList rows={folded} />
                    )}
                  </div>
                )}
              </div>
            </Section>
          </Part>
        )}
        <Part>
          <Section title={W.alsoOnThisBody} data-slot="duplicates-also">
            <FactList rows={alsoRows(item, timeZone)} />
          </Section>
        </Part>
      </div>
    </InspectorFrame>
  );
}
