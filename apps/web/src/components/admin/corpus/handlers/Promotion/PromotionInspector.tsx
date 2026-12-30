import {
  AUDIT_REASON_MAX,
  BODY_FEATURE_TYPES,
  type BodyFeatureType,
  MAX_BODY_FEATURE_NOTE_LENGTH,
  waterBodyDisplayName,
} from '@skating/core';
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useRef,
  useState,
} from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { Badge } from '@/components/kit/badge';
import { FactList } from '@/components/kit/fact-list';
import { Field, FieldLabel, Input } from '@/components/kit/input';
import { Note } from '@/components/kit/note';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';
import { cn } from '@/lib/utils';

import { LinkChip } from '../../../inbox/blocks/LinkChip';
import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import {
  lastWinterFacts,
  offered,
  type PromotionDecision,
  type PromotionItem,
  type PromotionVerb,
  refusalsSaid,
  seasonLineView,
  shapeText,
  typeWords,
} from './promotionModel';
import { PROMOTION_WORDS as W } from './promotionWords';
import { FittedSeasonLine, SeasonLineKey } from './SeasonLine';

/**
 * **Board 4.9, drawn from props** — the Promotion candidates inspector inside the shared frame:
 *
 * - **Head**: the pin's lake and place, and the way to the lake's Hazards tab on the Body console.
 * - **The map** (the caller's): the pin's shape over its lake and the aerial.
 * - **Last winter**: who reported it, when, how often it was confirmed and the last time, the near
 *   landmark (GR42), its description, and its season line with the line's key.
 * - **The pattern holding it** (GR37): *Reported here in 2 of the last 4 winters…* and *Recurrence →*.
 * - **Becomes** (an open task only): the type — *Suggested* on what it would become
 *   (`promotionTargetFor`, Review 11 rule 3) — the shape as its author drew it, the note, the reason.
 * - **The bar**: *Promote* (P) and *Leave hidden* (L), each only where `can` allows it; a refusal is
 *   said once in the body, never a disabled button. A promotion needs a reason (GR45); leaving it
 *   hidden takes nothing away, so its reason is optional.
 *
 * No reads, no writes: the container binds them. A refusal from a write is the shell's toast (D268).
 */

export type PromotionInspectorProps = {
  item: PromotionItem;
  locked: DecidedState | null;
  now: number;
  map: (height: number) => ReactNode;
  bodyLink: ReactElement;
  /** The pattern holding the pin, in Recurrence (GR37), or none. */
  patternLink?: ReactElement;
  onDecide: (decision: PromotionDecision) => Promise<boolean>;
  pending: PromotionVerb | null;
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
};

export const PROMOTION_MAP_HEIGHT = 320;

const MICRO =
  'text-kick leading-none font-medium tracking-kick uppercase text-fg2 truncate min-w-0';
const KICK = 'text-kick leading-none font-semibold tracking-kick uppercase text-fg3';

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

export function PromotionInspector({
  item,
  locked,
  now: _now,
  map,
  bodyLink,
  patternLink,
  onDecide,
  pending,
  pane,
  timeZone,
}: PromotionInspectorProps) {
  const open = locked === null && item.decided === null;
  const [draft, setDraft] = useState<{
    task: string;
    type: BodyFeatureType | null;
    note: string;
    reason: string;
    missing: boolean;
  } | null>(null);
  const mine = draft !== null && draft.task === item.taskId ? draft : null;
  const type = mine?.type ?? item.becomes;
  const note = mine?.note ?? '';
  const reason = mine?.reason ?? '';
  const missing = mine?.missing ?? false;
  const set = (
    patch: Partial<{ type: BodyFeatureType; note: string; reason: string; missing: boolean }>,
  ) => setDraft({ task: item.taskId, type, note, reason, missing, ...patch });
  const reasonRef = useRef<HTMLInputElement | null>(null);
  const busy = pending !== null;
  const canPromote = open && offered(item, 'promoteCandidate');
  const canLeave = open && offered(item, 'leaveHidden');
  // *Reopen* is a decision on a decided task: `can` alone says when (a pin left hidden this pass).
  const canReopen = offered(item, 'reopenCandidate');

  const promote = () => {
    if (busy) return;
    const r = reason.trim();
    if (r === '') {
      set({ missing: true });
      reasonRef.current?.focus();
      return;
    }
    void onDecide({ verb: 'promoteCandidate', type, note: note.trim(), reason: r });
  };
  const leave = () => {
    if (!busy) void onDecide({ verb: 'leaveHidden', reason: reason.trim() });
  };

  const facts = lastWinterFacts(item, timeZone);
  const refused = refusalsSaid(item);
  const line = seasonLineView(item, timeZone);
  const shape = W.asDrawnBy(shapeText(item.shape), facts.by);

  const head = (
    <>
      <InspectorHeadTitle>{waterBodyDisplayName(item.lake)}</InspectorHeadTitle>
      {item.place !== null && (
        <span data-slot="promotion-head-place" className={MICRO}>
          {item.place}
        </span>
      )}
      <InspectorHeadEnd>
        <LinkChip link={bodyLink} label={W.openInBody} slot="open-in-body" />
      </InspectorHeadEnd>
    </>
  );

  const items = [
    ...(canPromote
      ? [
          {
            id: 'promote',
            label: W.promote,
            hotkey: 'P' as const,
            what: W.whatPromote,
            onPress: promote,
            loading: pending === 'promoteCandidate',
            disabled: busy,
          },
        ]
      : []),
    ...(canLeave
      ? [
          {
            id: 'leaveHidden',
            label: W.leaveHidden,
            hotkey: 'L' as const,
            what: W.whatLeaveHidden,
            onPress: leave,
            loading: pending === 'leaveHidden',
            disabled: busy,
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
            onPress: () => {
              if (!busy) void onDecide({ verb: 'reopenCandidate' });
            },
            loading: pending === 'reopenCandidate',
            disabled: busy,
          },
        ]
      : []),
  ];
  const actions =
    items.length === 0 ? null : (
      <ActionBar
        data-slot="promotion-actions"
        aria-label={W.bar}
        pane={pane}
        groups={[{ id: 'candidate', items }]}
      />
    );

  return (
    // A pin left hidden holds *Reopen* in its bar: the frame's lock is a decision made while it was
    // open here, or one *Reopen* can't take back.
    <InspectorFrame head={head} actions={actions} locked={canReopen ? null : locked}>
      <div data-slot="promotion-handler" className="@container">
        <div
          data-slot="promotion-map"
          className="min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line"
        >
          {map(PROMOTION_MAP_HEIGHT)}
        </div>
        {refused.length > 0 && (
          <Part className="flex flex-col gap-(--space-2)">
            {refused.map((r) => (
              <Note key={r} data-slot="promotion-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        <Part>
          <Section
            title={W.lastWinter}
            data-slot="promotion-last-winter"
            end={<span className={KICK}>{facts.winter}</span>}
          >
            <div className="flex flex-col gap-(--space-3)">
              <FactList
                rows={[
                  ...(facts.by === null
                    ? []
                    : [
                        {
                          label: W.user,
                          value: (
                            <PersonLockup
                              name={facts.by}
                              src={item.reported.by?.profileImageUrl}
                              size="md"
                            />
                          ),
                        },
                      ]),
                  { label: W.reported, value: facts.reported },
                  { label: W.confirmedFact, value: facts.confirmed },
                  ...(item.nearLandmark === null
                    ? []
                    : [{ label: W.where, value: W.near(item.nearLandmark) }]),
                ]}
              />
              {item.description !== null && item.description !== '' && (
                <blockquote
                  data-slot="promotion-description"
                  className="m-0 border-0 border-l border-solid border-fg3 py-(--space-0_5) ps-(--space-3) text-row leading-snug text-fg2 italic"
                >
                  {item.description}
                </blockquote>
              )}
              <div className="flex flex-col gap-(--space-2)">
                <SeasonLineKey />
                <FittedSeasonLine line={line} />
              </div>
            </div>
          </Section>
        </Part>
        {item.alsoPattern !== null && (
          <Part>
            <div
              data-slot="promotion-steer"
              className="flex items-center gap-(--space-3) border border-solid border-line2 px-(--space-3) py-(--space-2_5)"
            >
              <p className="m-0 min-w-0 flex-1 text-row leading-snug text-fg2">
                {W.steer(item.alsoPattern.seen, item.alsoPattern.window)}
              </p>
              {patternLink !== undefined && (
                <LinkChip link={patternLink} label={W.toRecurrence} slot="promotion-to-pattern" />
              )}
            </div>
          </Part>
        )}
        {canPromote && (
          <Part>
            <Section title={W.becomes} data-slot="promotion-becomes">
              <div className="flex flex-col gap-(--space-3)">
                <div className="grid grid-cols-1 gap-(--space-4) @md:grid-cols-2">
                  <Field>
                    <FieldLabel>{W.type}</FieldLabel>
                    <div className="flex min-w-0 items-center gap-(--space-2)">
                      <Select
                        value={type}
                        onValueChange={(v) => {
                          if (v !== null) set({ type: v as BodyFeatureType });
                        }}
                      >
                        <SelectTrigger aria-label={W.type} data-slot="promotion-type">
                          <SelectValue>{(v: BodyFeatureType) => typeWords(v)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {BODY_FEATURE_TYPES.map((t) => (
                            <SelectItem key={t} value={t}>
                              {typeWords(t)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {type === item.becomes && (
                        <Badge variant="outline" data-slot="promotion-suggested">
                          {W.suggested}
                        </Badge>
                      )}
                    </div>
                  </Field>
                  <div className="flex min-w-0 flex-col gap-(--space-2)">
                    <span className={KICK}>{W.shape}</span>
                    <span
                      data-slot="promotion-shape"
                      className="border-0 border-b border-dotted border-line pb-(--space-1_5) text-row leading-snug text-fg2"
                    >
                      {shape}
                    </span>
                  </div>
                </div>
                <Field>
                  <FieldLabel>{W.noteLabel}</FieldLabel>
                  <Input
                    data-slot="promotion-note"
                    value={note}
                    placeholder={W.notePlaceholder}
                    maxLength={MAX_BODY_FEATURE_NOTE_LENGTH}
                    onChange={(e) => set({ note: e.target.value })}
                  />
                </Field>
                <p className="m-0 text-assist leading-list text-fg3">{W.becomesAssist(facts.by)}</p>
              </div>
            </Section>
          </Part>
        )}
        {(canPromote || canLeave) && (
          <Part>
            <Field data-slot="promotion-reason" invalid={missing}>
              <FieldLabel>{W.reasonLabel}</FieldLabel>
              <Input
                ref={reasonRef}
                value={reason}
                placeholder={W.reasonPlaceholder}
                maxLength={AUDIT_REASON_MAX}
                aria-invalid={missing || undefined}
                onChange={(e) => set({ reason: e.target.value, missing: false })}
              />
              {missing && (
                <p
                  data-slot="promotion-reason-needed"
                  className="m-0 text-assist leading-list text-bad"
                >
                  {W.reasonNeeded}
                </p>
              )}
            </Field>
          </Part>
        )}
      </div>
    </InspectorFrame>
  );
}
