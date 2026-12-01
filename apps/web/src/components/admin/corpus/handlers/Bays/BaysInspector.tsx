import { type WaterBodyClass, waterBodyClassLabel, waterBodyDisplayName } from '@skating/core';
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useState,
} from 'react';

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
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { RetryNote } from '@/components/kit/retry-note';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import { ToolbarItem } from '@/components/kit/toolbar';
import { cn } from '@/lib/utils';

import { LinkChip } from '../../../inbox/blocks/LinkChip';
import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import { isFailed, type Loadable } from '../../../reads/consoleReads';
import type { BayParentsView } from '../../corpusTypes';
import {
  asABayRows,
  BAR_TICK,
  type BayLever,
  type BaysItem,
  type BayVerb,
  type Candidate,
  candidateRows,
  defaultParent,
  headLine,
  holderRows,
  leversOf,
  notABayClasses,
  notABayOffered,
  otherWaysRows,
  parentRefusalsSaid,
  pickable,
  raisedAgainNote,
  refusalsSaid,
} from './baysModel';
import { BAY_WORDS as W } from './bayWords';
import { HolderRows } from './HolderRows';

/**
 * **Board 4.5, drawn from props** — the Orphan bays inspector inside the shared frame:
 *
 * - **Head**: *Orphan bay*, the bay (name, place, acres), *Open in Body →*.
 * - **The map** (the caller's): the bay dashed over the candidate picked (the shore) and the others.
 * - **Who could hold it** (`HolderRows`, from `bayParents`): each candidate's share against the
 *   half a parent needs, what the clip keeps, *Suggested* on the best — the default pick — and the
 *   bodies that can't hold it quiet, with why. Once decided, the holders the measure found, read only.
 * - **As a bay of …** (the pick): what it keeps and drops, how it reads, the reports that move.
 * - **The other ways out**: a landmark, not a bay — and the fold into a bay the lake already holds
 *   (D323), where the pick offers one.
 * - **The bar**: *Make a bay of <the pick>* (M), *Fold into <lake>'s <bay>* (F, where offered),
 *   *Demote to landmark* (D), *Not a bay ▾* (a class menu) — each drawn only where the answers allow
 *   it; a refusal is said once in the body, never a button.
 *
 * No reads, no writes: the container binds them. A refusal from the write is the shell's toast
 * (D268).
 */

/**
 * *Not a bay*'s pick, with the class and the task's evidence the menu was drawn against (`shown`,
 * `evidence`: the write refuses once either moves, Co38, Co40).
 */
export type BayDecision =
  | BayLever
  | { verb: 'notABay'; bodyClass: WaterBodyClass; shown: WaterBodyClass; evidence: string };

export type BaysInspectorProps = {
  item: BaysItem;
  locked: DecidedState | null;
  now: number;
  /** `bayParents`' answer: loading (`undefined`), failed, or the candidates. Not read once decided. */
  parents: Loadable<BayParentsView>;
  onRetryParents?: () => void;
  /** The map band, from the candidate picked; `null` draws none. */
  map: (picked: Candidate | null) => ReactNode;
  bodyLink: ReactElement;
  onDecide: (decision: BayDecision) => Promise<boolean>;
  pending: BayVerb | null;
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
};

/** The map band's height (the board's 288 px). */
export const BAYS_MAP_HEIGHT = 288;

const MICRO =
  'text-kick leading-none font-medium tracking-kick uppercase text-fg2 truncate min-w-0';

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

/**
 * *Not a bay ▾*: the classes a body of its own may take, one press each. `onOpen` tells the
 * inspector the menu opened, so it holds the class the pick is drawn against (`shown`): the bar may
 * remount its controls, so the menu holds nothing of its own.
 */
function NotABayMenu({
  classes,
  busy,
  onOpen,
  onPick,
}: {
  classes: readonly WaterBodyClass[];
  busy: boolean;
  onOpen: () => void;
  onPick: (cls: WaterBodyClass) => void;
}) {
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) onOpen();
      }}
    >
      <ToolbarItem
        aria-label={W.notABayMenu}
        data-slot="bays-not-a-bay"
        render={
          <DropdownMenuTrigger render={<Button loading={busy} disabled={busy} />}>
            {W.notABay}
            <DropdownMenuCaret />
          </DropdownMenuTrigger>
        }
      />
      <DropdownMenuContent align="end" data-slot="bays-not-a-bay-menu">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{W.notABayMenu}</DropdownMenuLabel>
          {classes.map((cls) => (
            <DropdownMenuItem key={cls} data-class={cls} onClick={() => onPick(cls)}>
              {waterBodyClassLabel(cls)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function BaysInspector({
  item,
  locked,
  now: _now,
  parents,
  onRetryParents,
  map,
  bodyLink,
  onDecide,
  pending,
  pane,
  timeZone,
}: BaysInspectorProps) {
  const decided = locked !== null || item.decided !== null;
  const candidates =
    parents === undefined || isFailed(parents) ? null : (parents as BayParentsView).candidates;
  // The pick is this task's: another task opens on its own default.
  const [picked, setPicked] = useState<{ task: string; id: string } | null>(null);
  // The class and evidence *Not a bay ▾* opened on: its pick's `shown` and `evidence`, so a reclass
  // or a refresh while it is open is refused.
  const drawnOn = () => ({ shown: item.body.cls, evidence: item.evidence ?? '' });
  const [menuOn, setMenuOn] = useState(drawnOn);
  const own =
    candidates === null
      ? null
      : picked !== null && picked.task === item.taskId
        ? // A pick a fresh read no longer allows falls back to the default, never to nothing.
          (candidates.find((c) => c.id === picked.id && pickable(item, c)) ??
          defaultParent(item, candidates))
        : defaultParent(item, candidates);
  const parent = decided ? null : own;
  const levers = decided ? [] : leversOf(item, parent);
  const notABay = !decided && notABayOffered(item);
  const busy = pending !== null;
  const again = raisedAgainNote(item, timeZone);
  // Said once the candidates are in (or the read failed): before, a lever may still come.
  const refused =
    decided || candidates === null
      ? []
      : [...refusalsSaid(item, levers.length), ...parentRefusalsSaid(item, parent, levers.length)];

  const head = (
    <>
      <InspectorHeadTitle>{W.title}</InspectorHeadTitle>
      <span data-slot="bays-head-line" className={MICRO}>
        {headLine(item)}
      </span>
      <InspectorHeadEnd>
        <LinkChip link={bodyLink} label={W.openInBody} slot="open-in-body" />
      </InspectorHeadEnd>
    </>
  );

  const actions =
    levers.length === 0 && !notABay ? null : (
      <ActionBar
        data-slot="bays-actions"
        aria-label={W.bar}
        pane={pane}
        groups={[
          {
            id: 'bay',
            items: [
              ...levers.map((l) => ({
                id: l.verb,
                label: l.label,
                hotkey: l.hotkey,
                what: l.what,
                danger: l.verb === 'bayToLandmark',
                onPress: () => {
                  if (!busy) void onDecide(l);
                },
                loading: pending === l.verb,
                disabled: busy,
              })),
              ...(notABay
                ? [
                    {
                      kind: 'control' as const,
                      id: 'notABay',
                      control: (
                        <NotABayMenu
                          classes={notABayClasses(item)}
                          busy={pending === 'notABay'}
                          onOpen={() => setMenuOn(drawnOn())}
                          onPick={(bodyClass) => {
                            if (!busy) void onDecide({ verb: 'notABay', bodyClass, ...menuOn });
                          }}
                        />
                      ),
                    },
                  ]
                : []),
            ],
          },
        ]}
      />
    );

  const who = (() => {
    if (decided) {
      const rows = holderRows(item);
      return rows.length === 0 ? (
        <p className="m-0 text-row text-fg2">
          {item.holders === null ? W.beingMeasured : W.noneHeld}
        </p>
      ) : (
        <HolderRows
          aria-label={W.heldBy}
          rows={rows}
          value={null}
          readOnly
          threshold={BAR_TICK}
          heads={{
            body: W.body,
            bar: W.floor,
            barTitle: W.floorOverlap,
            share: W.holds,
            kept: '',
          }}
        />
      );
    }
    if (parents === undefined) {
      return (
        <div data-slot="bays-candidates-loading" role="status" aria-label={W.candidatesLoading}>
          <SkeletonText width="70%" />
        </div>
      );
    }
    if (isFailed(parents)) {
      return (
        <RetryNote data-slot="bays-candidates-failed" onRetry={onRetryParents}>
          {W.candidatesFailed}
        </RetryNote>
      );
    }
    const view = parents as BayParentsView;
    if (view.candidates.length === 0) {
      return <p className="m-0 text-row text-fg2">{W.noCandidates}</p>;
    }
    return (
      <div className="flex flex-col gap-(--space-2)">
        <HolderRows
          aria-label={W.pickAParent}
          rows={candidateRows(item, view.candidates)}
          value={parent?.id ?? null}
          onValueChange={(id) => setPicked({ task: item.taskId, id })}
          threshold={BAR_TICK}
          heads={{
            body: W.body,
            bar: W.floor,
            barTitle: W.floorOverlap,
            share: W.holds,
            kept: W.keepsClipped,
          }}
          suggestedLabel={W.suggested}
        />
        {view.capped && <p className="m-0 text-assist text-fg3">{W.moreCandidates}</p>}
      </div>
    );
  })();

  return (
    <InspectorFrame head={head} actions={actions} locked={locked}>
      <div data-slot="bays-handler" className="@container">
        <div
          data-slot="bays-map"
          className="min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line empty:hidden"
        >
          {map(parent)}
        </div>
        {(again !== null || refused.length > 0) && (
          <Part className="flex flex-col gap-(--space-2)">
            {again !== null && <Note data-slot="bays-raised-again">{again}</Note>}
            {refused.map((r) => (
              <Note key={r} data-slot="bays-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        <Part>
          <Section title={decided ? W.heldBy : W.whoCouldHoldIt} data-slot="bays-who">
            {who}
          </Section>
        </Part>
        <Part className="grid grid-cols-1 gap-x-(--space-7) gap-y-(--space-5_5) @[40rem]:grid-cols-2">
          {/* What it would be as a bay: only for a lake that could hold it (one it only touches
              takes it as a landmark, never a bay, D329). */}
          {parent !== null && (parent.share > 0 || parent.makeBay === null) && (
            <Section
              title={W.asABayOf(waterBodyDisplayName(parent.name))}
              data-slot="bays-as-a-bay"
            >
              <FactList rows={asABayRows(item, parent)} />
            </Section>
          )}
          {!decided && (
            <Section title={W.otherWaysOut} data-slot="bays-other-ways">
              <FactList rows={otherWaysRows(parent)} />
            </Section>
          )}
        </Part>
      </div>
    </InspectorFrame>
  );
}
