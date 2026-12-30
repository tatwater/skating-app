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
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { usePaneKeys } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { LinkChip } from '../../../inbox/blocks/LinkChip';
import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import { dayMonth } from '../../../shell/consoleTime';
import { RefitMapBar } from '../../map/RefitMap';
import type { RefitShow } from '../../map/refitScene';
import { RefitViewer } from './RefitViewer';
import { dayMonthYear, MAP_WORDS, OutlineChoices, RefitButton } from './refitParts';
import {
  campaignProse,
  defaultPick,
  drewBy,
  leverOf,
  type OutlinePick,
  type RefitLever,
  type RefitsItem,
  type RefitVerb,
  refusalsSaid,
  statsOf,
} from './refitsModel';
import { REFIT_WORDS as W } from './refitWords';

/**
 * **Board 4.6, drawn from props** — the Chord re-fits inspector inside the shared frame:
 *
 * - **Head**: the bay, its lake, and the way to the Body console.
 * - **The map** (the caller's, from the switch): the bay's two outlines and their mouths over its
 *   lake, under the board's bar — *As drawn | Re-fit | Both* and *Expand*, which opens the viewer
 *   (`RefitViewer`: the map large, the campaign's act and the choice beside it).
 * - **The stats**: *Area* (amber past the bound the campaign asks at), *Overlap*, *Mouth moved* —
 *   each only where the campaign recorded it.
 * - **What the campaign did**: its act and its date, worded as the campaign's (Review 11 rule 7);
 *   who drew the bay and when.
 * - **The two outlines** (`ChoiceRows`): what each holds; *Now* on the outline the bay has, *Suggested*
 *   on a kept review's re-fit — the default pick (Review 11 rule 3). A refitted review's drawing is
 *   drawn for comparison, never offered (D10).
 * - **The bar**: one button naming what it keeps (*Take the re-fit*, *Keep as drawn*, *Keep the
 *   re-fit*, *Keep the re-clipped outline*, *Keep as it is*), ⏎ in the pane — drawn only where the
 *   item's `can` allows it; a refusal is said once in the body, never a button.
 *
 * No reads, no writes: the container binds them. A refusal from the write is the shell's toast
 * (D268).
 */

export type RefitsInspectorProps = {
  item: RefitsItem;
  locked: DecidedState | null;
  now: number;
  /** The map for what the switch shows, at a height (the band's, or the viewer's stage). */
  map: (show: RefitShow, height: number) => ReactNode;
  /** The way into the Body console: an anchor element (the router's link), unstyled. */
  bodyLink: ReactElement;
  /** Its words (*Redraw in Body*: the bay's lake, the mouth tool armed, D326). */
  bodyLinkLabel: string;
  onDecide: (lever: RefitLever) => Promise<boolean>;
  pending: RefitVerb | null;
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
  /** Open on the viewer (a story of `?map=1`'s board). */
  initiallyExpanded?: boolean;
};

/** The map band's height across the inspector. */
export const REFITS_MAP_HEIGHT = 360;

const MICRO =
  'text-kick leading-none font-medium tracking-kick uppercase text-fg2 truncate min-w-0';
const DAY = 'font-(family-name:--family-mono) text-mono-sm leading-none text-fg2';

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

export function RefitsInspector({
  item,
  locked,
  now: _now,
  map,
  bodyLink,
  bodyLinkLabel,
  onDecide,
  pending,
  pane,
  timeZone,
  initiallyExpanded = false,
}: RefitsInspectorProps) {
  const decided = locked !== null || item.decided !== null;
  // The pick and the switch are this task's: another task opens on its own default.
  const [picked, setPicked] = useState<{ task: string; pick: OutlinePick } | null>(null);
  const [shown, setShown] = useState<{ task: string; show: RefitShow } | null>(null);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const pick = decided
    ? null
    : picked !== null && picked.task === item.taskId
      ? picked.pick
      : defaultPick(item);
  const show: RefitShow = shown !== null && shown.task === item.taskId ? shown.show : 'both';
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
      enabled: pane !== undefined && lever !== null && !busy && !expanded,
      label: lever?.label,
    },
  ]);
  const refused = refusalsSaid(item);
  const stats = statsOf(item);
  const hasRefit = item.refitOutline !== null && item.drawnOutline !== null;
  const onPick = (next: OutlinePick) => setPicked({ task: item.taskId, pick: next });
  const onShow = (next: RefitShow) => setShown({ task: item.taskId, show: next });

  const head = (
    <>
      <InspectorHeadTitle>{item.bay.name}</InspectorHeadTitle>
      <span data-slot="refits-head-line" className={MICRO}>
        {item.lake}
      </span>
      <InspectorHeadEnd>
        <LinkChip link={bodyLink} label={bodyLinkLabel} slot="open-in-body" />
      </InspectorHeadEnd>
    </>
  );

  const actions =
    lever === null ? null : (
      <ActionBar
        data-slot="refits-actions"
        aria-label={W.bar}
        groups={[
          {
            id: 'refit',
            items: [
              {
                kind: 'control',
                id: 'apply',
                control: (
                  <RefitButton
                    lever={lever}
                    pending={pending !== null}
                    onPress={apply}
                    className="w-full"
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
      <div data-slot="refits-handler" className="@container">
        <div
          data-slot="refits-map"
          className="min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line"
        >
          <RefitMapBar
            show={show}
            onShowChange={onShow}
            onExpand={() => setExpanded(true)}
            hasRefit={hasRefit}
            words={MAP_WORDS}
          />
          {map(show, REFITS_MAP_HEIGHT)}
        </div>
        {stats.length > 0 && (
          <StatGrid
            data-slot="refits-stats"
            columns={stats.length}
            className="border-0 border-b border-dotted border-line px-(--space-5) py-(--space-3)"
          >
            {stats.map((s) => (
              <StatTile
                key={s.key}
                data-stat={s.key}
                label={s.label}
                value={s.value}
                {...(s.unit !== undefined && { unit: s.unit })}
                tone={s.tone}
                sub={s.sub}
              />
            ))}
          </StatGrid>
        )}
        {refused.length > 0 && (
          <Part className="flex flex-col gap-(--space-2)">
            {refused.map((r) => (
              <Note key={r} data-slot="refits-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        <Part>
          <Section
            title={W.whatTheCampaignDid}
            data-slot="refits-campaign"
            end={
              item.cause === null ? undefined : (
                <span className={DAY}>{dayMonth(item.cause.at, timeZone)}</span>
              )
            }
          >
            <div className="flex flex-col gap-(--space-3)">
              <p data-slot="refits-prose" className="m-0 text-row leading-snug text-fg1">
                {campaignProse(item)}
              </p>
              <FactList
                rows={[
                  { label: W.drawn, value: dayMonthYear(item.drew.at, timeZone) },
                  {
                    label: W.user,
                    value: (
                      <PersonLockup
                        name={drewBy(item)}
                        src={item.drew.by?.profileImageUrl}
                        size="md"
                      />
                    ),
                  },
                ]}
              />
            </div>
          </Section>
        </Part>
        <Part>
          <Section title={W.theTwoOutlines} data-slot="refits-outlines">
            <OutlineChoices item={item} pick={pick} onPick={onPick} readOnly={decided} />
          </Section>
        </Part>
      </div>
      <RefitViewer
        open={expanded}
        onOpenChange={setExpanded}
        item={item}
        show={show}
        onShowChange={onShow}
        map={map}
        bodyLink={bodyLink}
        bodyLinkLabel={bodyLinkLabel}
        pick={pick}
        onPick={onPick}
        decided={decided}
        lever={lever}
        pending={pending !== null}
        onApply={apply}
        {...(timeZone !== undefined ? { timeZone } : {})}
      />
    </InspectorFrame>
  );
}
