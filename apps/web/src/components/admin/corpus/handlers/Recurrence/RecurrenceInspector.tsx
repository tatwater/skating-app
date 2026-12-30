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
import { Button } from '@/components/kit/button';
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
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { Table, TableCell, TableHead, TableRow } from '@/components/kit/table';
import { cn } from '@/lib/utils';

import { LinkChip } from '../../../inbox/blocks/LinkChip';
import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import { dayMonth } from '../../../shell/consoleTime';
import { isTaskView } from '../../corpusTypes';
import {
  defaultType,
  isOpenTask,
  offered,
  pinRows,
  type RecurrenceDecision,
  type RecurrenceItem,
  type RecurrenceVerb,
  refusalsSaid,
  shapeLine,
  statsOf,
  typeWords,
} from './recurrenceModel';
import { RECURRENCE_WORDS as W } from './recurrenceWords';

/**
 * **Board 4.8, drawn from props** — the Recurrence inspector inside the shared frame:
 *
 * - **Head**: the lake, the pattern's place, when the run computed it (the run's act, never a
 *   person's: Review 11 rule 7), *Recompute this lake* where `can` allows it, and the way to the
 *   Body console (a task's: a read-only tab's pattern carries no body).
 * - **The map** (the caller's): the shape it would keep over the lake and the aerial.
 * - **The stats**: *Seen 3 / 4 winters* (the winters with no pin named), *Pins 7 · From 4 people*,
 *   *First reported* (the middle half of the first reports).
 * - **Pins**: each member — winter, reported, who, confirms — the one its shape is taken from marked
 *   (at most 50, said when there are more).
 * - **Becomes** (an open task only): the type (*Suggested* where the pattern suggests one — Review 11
 *   rule 3), the shape it keeps, the note skaters see with it (GR50's placeholder), the reason.
 * - **The bar**: *Promote* (P), *Suppress* (S) — or, on the Suppressed tab, *Unsuppress* (U) — each
 *   only where `can` allows it; a refusal is said once in the body, never a disabled button. A
 *   decision needs a reason (GR45): pressed without one, the reason field says so and takes focus.
 *
 * No reads, no writes: the container binds them. A refusal from a write is the shell's toast (D268).
 */

export type RecurrenceInspectorProps = {
  item: RecurrenceItem;
  locked: DecidedState | null;
  now: number;
  /** The head map, at the band's height. */
  map: (height: number) => ReactNode;
  /** The way into the Body console (a task's), or none. */
  bodyLink?: ReactElement;
  bodyLinkLabel?: string;
  onDecide: (decision: RecurrenceDecision) => Promise<boolean>;
  pending: RecurrenceVerb | null;
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
};

/** The map band's height across the inspector. */
export const RECURRENCE_MAP_HEIGHT = 320;

const MICRO =
  'text-kick leading-none font-medium tracking-kick uppercase text-fg2 truncate min-w-0';
const KICK = 'text-kick leading-none font-semibold tracking-kick uppercase text-fg3';

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

/** The *Pins* table: winter, reported, who, confirms; the representative pin marked. */
function PinsTable({ item, timeZone }: { item: RecurrenceItem; timeZone?: string }) {
  const rows = pinRows(item, timeZone);
  return (
    <Table data-slot="recurrence-pins" aria-label={W.pinsTable} className="table-fixed">
      <colgroup>
        <col style={{ width: '6.5rem' }} />
        <col style={{ width: '5rem' }} />
        <col />
        <col style={{ width: '5.5rem' }} />
      </colgroup>
      <thead>
        <tr>
          <TableHead sticky={false}>{W.winterHead}</TableHead>
          <TableHead sticky={false}>{W.reportedHead}</TableHead>
          <TableHead sticky={false}>{W.userHead}</TableHead>
          <TableHead sticky={false} align="end">
            {W.confirmsHead}
          </TableHead>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <TableRow key={r.id} data-representative={r.representative ? '' : undefined}>
            <TableCell mono>
              <span className="inline-flex items-center gap-(--space-1_5)">
                {r.representative && (
                  <span
                    role="img"
                    aria-label={W.representative}
                    data-slot="recurrence-representative"
                    className="inline-block size-[0.4375rem] bg-bad"
                  />
                )}
                <span className={cn('whitespace-nowrap', r.representative && 'text-fg')}>
                  {r.winter}
                </span>
              </span>
            </TableCell>
            <TableCell>{r.reported}</TableCell>
            <TableCell className="min-w-0">
              <PersonLockup name={r.by} src={r.bySrc} size="sm" />
            </TableCell>
            <TableCell mono align="end">
              {r.confirms}
            </TableCell>
          </TableRow>
        ))}
      </tbody>
    </Table>
  );
}

/** One field's reason: its words, its value, and whether a press found it empty. */
function ReasonField({
  label,
  placeholder,
  value,
  onChange,
  missing,
  missingWords,
  inputRef,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  missing: boolean;
  missingWords: string;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <Field data-slot="recurrence-reason" invalid={missing}>
      <FieldLabel>{label}</FieldLabel>
      <Input
        ref={inputRef}
        value={value}
        placeholder={placeholder}
        maxLength={AUDIT_REASON_MAX}
        aria-invalid={missing || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {missing && (
        <p data-slot="recurrence-reason-needed" className="m-0 text-assist leading-list text-bad">
          {missingWords}
        </p>
      )}
    </Field>
  );
}

export function RecurrenceInspector({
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
}: RecurrenceInspectorProps) {
  const task = isTaskView(item);
  const open = isOpenTask(item, locked !== null);
  const ref = isTaskView(item) ? item.taskId : item.ref;
  // The draft is this pattern's: another opens on its own defaults.
  const [draft, setDraft] = useState<{
    ref: string;
    type: BodyFeatureType | null;
    note: string;
    reason: string;
    missing: boolean;
  } | null>(null);
  const mine = draft !== null && draft.ref === ref ? draft : null;
  const type = mine?.type ?? defaultType(item, BODY_FEATURE_TYPES);
  const note = mine?.note ?? '';
  const reason = mine?.reason ?? '';
  const missing = mine?.missing ?? false;
  const set = (
    patch: Partial<{ type: BodyFeatureType; note: string; reason: string; missing: boolean }>,
  ) => setDraft({ ref, type, note, reason, missing, ...patch });
  const reasonRef = useRef<HTMLInputElement | null>(null);
  const busy = pending !== null;
  const canPromote = open && offered(item, 'promotePattern');
  const canSuppress = open && offered(item, 'suppressPattern');
  const canUnsuppress = !task && item.tab === 'suppressed' && offered(item, 'unsuppressPattern');
  const canRecompute = task && offered(item, 'recompute');
  const asksReason = canPromote || canSuppress || canUnsuppress;

  /** A decision that needs a reason: sent with it, or the field says so and takes focus. */
  const withReason = (send: (reason: string) => RecurrenceDecision) => {
    if (busy) return;
    const r = reason.trim();
    if (r === '') {
      set({ missing: true });
      reasonRef.current?.focus();
      return;
    }
    void onDecide(send(r));
  };

  const stats = statsOf(item);
  const refused = refusalsSaid(item);
  const shape = shapeLine(item);

  const head = (
    <>
      <InspectorHeadTitle>{waterBodyDisplayName(item.lake)}</InspectorHeadTitle>
      {item.place !== null && (
        <span data-slot="recurrence-head-place" className={MICRO}>
          {item.place}
        </span>
      )}
      <InspectorHeadEnd>
        <span data-slot="recurrence-computed" className={cn(MICRO, 'text-fg3')}>
          {W.computed(dayMonth(item.computedAt, timeZone))}
        </span>
        {canRecompute && (
          <Button
            size="xs"
            variant="outline"
            data-slot="recurrence-recompute"
            loading={pending === 'recompute'}
            disabled={busy}
            onClick={() => {
              if (!busy) void onDecide({ verb: 'recompute' });
            }}
          >
            {W.recompute}
          </Button>
        )}
        {bodyLink !== undefined && (
          <LinkChip link={bodyLink} label={bodyLinkLabel ?? ''} slot="open-in-body" />
        )}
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
            onPress: () =>
              withReason((r) => ({
                verb: 'promotePattern',
                type,
                note: note.trim(),
                reason: r,
              })),
            loading: pending === 'promotePattern',
            disabled: busy,
          },
        ]
      : []),
    ...(canSuppress
      ? [
          {
            id: 'suppress',
            label: W.suppress,
            hotkey: 'S' as const,
            what: W.whatSuppress,
            onPress: () => withReason((r) => ({ verb: 'suppressPattern', reason: r })),
            loading: pending === 'suppressPattern',
            disabled: busy,
          },
        ]
      : []),
    ...(canUnsuppress
      ? [
          {
            id: 'unsuppress',
            label: W.unsuppress,
            hotkey: 'U' as const,
            what: W.whatUnsuppress,
            onPress: () => withReason((r) => ({ verb: 'unsuppressPattern', reason: r })),
            loading: pending === 'unsuppressPattern',
            disabled: busy,
          },
        ]
      : []),
  ];
  const actions =
    items.length === 0 ? null : (
      <ActionBar
        data-slot="recurrence-actions"
        aria-label={W.bar}
        pane={pane}
        groups={[{ id: 'pattern', items }]}
      />
    );

  return (
    <InspectorFrame head={head} actions={actions} locked={locked}>
      <div data-slot="recurrence-handler" className="@container">
        <div
          data-slot="recurrence-map"
          className="min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line"
        >
          {map(RECURRENCE_MAP_HEIGHT)}
        </div>
        <StatGrid
          data-slot="recurrence-stats"
          columns={3}
          className="border-0 border-b border-dotted border-line px-(--space-5) py-(--space-3)"
          // Thirds where there is room; *Seen*'s figure and unit (*3 / 4 winters*) never wrap, so at
          // the library's inspector width its column takes what they need and the other two share
          // the rest — thirds there would run it into *Pins*.
          style={{ gridTemplateColumns: 'minmax(min-content, 1fr) minmax(0, 1fr) minmax(0, 1fr)' }}
        >
          <StatTile label={W.seen} value={stats.seen.value} unit={W.winters} sub={stats.seen.sub} />
          <StatTile label={W.pins} value={stats.pins.value} sub={stats.pins.sub} />
          <StatTile
            label={W.firstReported}
            // Words, not a figure: the board's sans value, wrapping rather than cut.
            value={
              <span
                data-slot="recurrence-first-reported"
                className="inline-block font-(family-name:--family-sans) text-body leading-snug tracking-normal whitespace-normal"
              >
                {stats.first.value}
              </span>
            }
            sub={stats.first.sub}
          />
        </StatGrid>
        {(refused.length > 0 || !task || item.nearLandmark !== null) && (
          <Part className="flex flex-col gap-(--space-2)">
            {item.nearLandmark !== null && (
              <p data-slot="recurrence-near" className="m-0 text-row leading-snug text-fg1">
                {W.near(item.nearLandmark)}
              </p>
            )}
            {!task && <Note data-slot="recurrence-read-only">{W.readOnlyNote[item.tab]}</Note>}
            {refused.map((r) => (
              <Note key={r} data-slot="recurrence-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        <Part>
          <Section title={W.pins} data-slot="recurrence-pins-section">
            <div className="flex flex-col gap-(--space-2)">
              <PinsTable item={item} {...(timeZone !== undefined && { timeZone })} />
              {item.membersCapped && (
                <p className="m-0 text-assist leading-list text-fg3">
                  {W.membersCapped(item.members.length)}
                </p>
              )}
            </div>
          </Section>
        </Part>
        {canPromote && (
          <Part>
            <Section title={W.becomes} data-slot="recurrence-becomes">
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
                        <SelectTrigger aria-label={W.type} data-slot="recurrence-type">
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
                      {item.suggestedType !== null && type === item.suggestedType && (
                        <Badge variant="outline" data-slot="recurrence-suggested">
                          {W.suggested}
                        </Badge>
                      )}
                    </div>
                  </Field>
                  <div className="flex min-w-0 flex-col gap-(--space-2)">
                    <span className={KICK}>{W.shape}</span>
                    <span
                      data-slot="recurrence-shape"
                      className="border-0 border-b border-dotted border-line pb-(--space-1_5) text-row leading-snug text-fg2"
                    >
                      {shape ?? W.notRecorded}
                    </span>
                  </div>
                </div>
                <Field>
                  <FieldLabel>{W.noteLabel}</FieldLabel>
                  <Input
                    data-slot="recurrence-note"
                    value={note}
                    placeholder={W.notePlaceholder}
                    maxLength={MAX_BODY_FEATURE_NOTE_LENGTH}
                    onChange={(e) => set({ note: e.target.value })}
                  />
                </Field>
                <p className="m-0 text-assist leading-list text-fg3">{W.becomesAssist}</p>
              </div>
            </Section>
          </Part>
        )}
        {asksReason && (
          <Part>
            <ReasonField
              label={canUnsuppress ? W.unsuppressReasonLabel : W.reasonLabel}
              placeholder={canUnsuppress ? W.unsuppressReasonPlaceholder : W.reasonPlaceholder}
              value={reason}
              onChange={(v) => set({ reason: v, missing: false })}
              missing={missing}
              missingWords={canUnsuppress ? W.unsuppressReasonNeeded : W.reasonNeeded}
              inputRef={reasonRef}
            />
          </Part>
        )}
      </div>
    </InspectorFrame>
  );
}
