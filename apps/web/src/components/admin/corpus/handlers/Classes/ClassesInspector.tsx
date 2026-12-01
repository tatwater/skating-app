import { type WaterBodyClass, waterBodyClassLabel } from '@skating/core';
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useRef,
  useState,
} from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { ToolbarKeyButton } from '@/components/kit/toolbar';
import { usePaneKeys } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { LinkChip } from '../../../inbox/blocks/LinkChip';
import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import { ConsequenceLadder } from '../ConsequenceLadder';
import { type DrawnOn, movedUnder, REFRESHED_PICK_AGAIN } from '../drawnOn';
import { attachedWords } from '../taskFacts';
import {
  type ClassesItem,
  type ClassLever,
  type ClassRung,
  catalogColumns,
  catalogRows,
  consequenceParts,
  defaultPick,
  depthWords,
  headLine,
  leverOf,
  NOT_RECORDED,
  nameWords,
  nearestWords,
  pickable,
  raisedAgainNote,
  refusalSaid,
  rungMarks,
  tagOf,
} from './classesModel';
import { CLASS_WORDS as W } from './classWords';

/**
 * **Board 4.3, drawn from props** — the Class conflicts inspector inside the shared frame:
 *
 * - **Head**: *Class conflict*, the body (name, place, acres), *Open in Body →*.
 * - **The map**: a band across the inspector over the body's outline, its legend naming whose
 *   drawing it is.
 * - **What each class would do** (`ConsequenceLadder`): every class a person may choose, *Now* on
 *   the body's, *Suggested* only where the item says so, each catalog's token in its column, and
 *   what choosing it does (the server's words, a refusal's lead words bright). Before the campaign
 *   that records the claims the ladder draws without catalog columns.
 * - **The catalogs** (each claim's class, token and acres, or *not recorded*) and **The body**.
 * - **The bar**: one button naming the pick (*Set as Wetland*, *Keep as Lake or pond*), ⏎ in the
 *   pane; drawn only where the item's `can` allows the pick's verb.
 *
 * No reads, no writes: the container binds them. A refusal is the shell's toast (D268).
 */

export type ClassesInspectorProps = {
  item: ClassesItem;
  locked: DecidedState | null;
  now: number;
  /** The map band: `CorpusHeadMap` in the app, a still in a story; `null` draws none. */
  map: ReactNode;
  bodyLink: ReactElement;
  onDecide: (lever: ClassLever) => Promise<boolean>;
  pending: ClassLever['verb'] | null;
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
};

/** The map band's height (the board's 250 px). */
export const CLASSES_MAP_HEIGHT = 250;

const MICRO =
  'text-kick leading-none font-medium tracking-kick uppercase text-fg2 truncate min-w-0';

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

/** A rung's consequence: a refusal's lead words in the bright ink (the board's *Leaves the corpus*). */
function Consequence({ consequence }: { consequence: ClassRung['consequence'] }) {
  const { lead, rest } = consequenceParts(consequence);
  if (lead === null) return rest;
  return (
    <>
      <b data-slot="rung-lead" className="font-medium text-fg">
        {lead}
      </b>
      {rest}
    </>
  );
}

export function ClassesInspector({
  item,
  locked,
  now: _now,
  map,
  bodyLink,
  onDecide,
  pending,
  pane,
  timeZone,
}: ClassesInspectorProps) {
  // What this task was drawn on — first drawn, or reopened (`decided` held with it) — and the
  // person's pick (`value`; `null`: the default). The body reclassed since, under the default or a
  // pick, draws no lever until a new pick (`moved`), so ⏎ never lands a decision on a class they
  // didn't see; the pick is dropped, not hidden, so the class moving back doesn't revive it.
  // The task's evidence and the pick it opens on are held too (Co40): new catalog evidence draws no
  // lever until a new pick (`refreshed`).
  const decided = locked !== null || item.decided !== null;
  const drawnNow: DrawnOn<WaterBodyClass> = {
    value: item.body.cls,
    evidence: item.evidence ?? null,
    opensOn: defaultPick(item),
  };
  const [held, setHeld] = useState<{
    task: string;
    decided: boolean;
    against: DrawnOn<WaterBodyClass>;
    value: WaterBodyClass | null;
  }>(() => ({ task: item.taskId, decided, against: drawnNow, value: null }));
  const fresh = { task: item.taskId, decided, against: drawnNow, value: null };
  const current = held.task === item.taskId && held.decided === decided;
  if (!current) setHeld(fresh);
  const own = current ? held : fresh;
  const under = decided ? null : movedUnder(own.against, drawnNow, own.value !== null);
  const moved = under !== null;
  if (moved && current && held.value !== null) setHeld({ ...held, value: null });
  const ownPick = moved ? null : (own.value ?? defaultPick(item));
  const pick = decided ? null : ownPick;
  const lever = decided ? null : leverOf(item, pick);
  const busy = pending !== null;
  const apply = () => {
    if (lever !== null && !busy) void onDecide(lever);
  };
  const unbound = useRef<HTMLElement | null>(null);
  usePaneKeys(pane ?? unbound, [
    {
      key: 'Enter',
      run: apply,
      enabled: pane !== undefined && lever !== null && !busy,
      label: lever?.label,
    },
  ]);

  const again = raisedAgainNote(item, timeZone);
  const refused = refusalSaid(item);
  const columns = catalogColumns(item);
  const catalogs = catalogRows(item.claims);

  const head = (
    <>
      <InspectorHeadTitle>{W.title}</InspectorHeadTitle>
      <span data-slot="classes-head-line" className={MICRO}>
        {headLine(item.body)}
      </span>
      <InspectorHeadEnd>
        <LinkChip link={bodyLink} label={W.openInBody} slot="open-in-body" />
      </InspectorHeadEnd>
    </>
  );

  const actions =
    lever === null ? null : (
      <ActionBar
        data-slot="classes-actions"
        aria-label={W.bar}
        groups={[
          {
            id: 'class',
            items: [
              {
                kind: 'control',
                id: 'apply',
                control: (
                  <ToolbarKeyButton
                    data-bar-item="apply"
                    className="w-full"
                    label={lever.label}
                    hotkey="⏎"
                    what={lever.verb === 'keepClass' ? W.whatKeep : W.whatSet}
                    loading={pending !== null}
                    disabled={busy}
                    onClick={apply}
                  />
                ),
              },
            ],
          },
        ]}
      />
    );

  return (
    <InspectorFrame head={head} actions={actions} locked={locked}>
      <div data-slot="classes-handler" className="@container">
        <div
          data-slot="classes-map"
          className="min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line empty:hidden"
        >
          {map}
        </div>
        {(again !== null || refused !== null || moved) && (
          <Part className="flex flex-col gap-(--space-2)">
            {again !== null && <Note data-slot="classes-raised-again">{again}</Note>}
            {refused !== null && <Note data-slot="classes-refusal">{refused}</Note>}
            {moved && (
              <Note data-slot="classes-moved">
                {under === 'value'
                  ? W.movedUnderPick(waterBodyClassLabel(item.body.cls))
                  : REFRESHED_PICK_AGAIN}
              </Note>
            )}
          </Part>
        )}
        <Part>
          <Section title={W.ladder} data-slot="classes-ladder">
            <ConsequenceLadder
              aria-label={W.pickAClass}
              valueHead={W.classHead}
              consequenceHead={W.consequenceHead}
              nowLabel={W.now}
              suggestedLabel={W.suggested}
              value={pick}
              readOnly={decided}
              onValueChange={(value) =>
                setHeld({ task: item.taskId, decided, against: drawnNow, value })
              }
              columns={columns.map((s) => ({ key: s, label: tagOf(s) }))}
              rungs={item.ladder.map((r) => ({
                value: r.cls,
                label: waterBodyClassLabel(r.cls),
                now: r.now,
                suggested: r.suggested,
                disabled: !decided && !pickable(item, r),
                marks: rungMarks(r),
                consequence: <Consequence consequence={r.consequence} />,
              }))}
            />
          </Section>
        </Part>
        <Part className="grid grid-cols-1 gap-x-(--space-7) gap-y-(--space-5_5) @[40rem]:grid-cols-2">
          <Section title={W.theCatalogs} data-slot="classes-catalogs">
            {catalogs === null ? (
              <p data-slot="classes-not-recorded" className="m-0 text-row leading-snug text-fg2">
                {NOT_RECORDED}
              </p>
            ) : (
              <FactList rows={catalogs} />
            )}
          </Section>
          <Section title={W.theBody} data-slot="classes-body">
            <FactList
              rows={[
                { label: W.name, value: nameWords(item.body) },
                { label: W.depth, value: depthWords(item.depth) },
                { label: W.attached, value: attachedWords(item.attached) },
                { label: W.nearest, value: nearestWords(item.neighbors) },
              ]}
            />
          </Section>
        </Part>
      </div>
    </InspectorFrame>
  );
}
