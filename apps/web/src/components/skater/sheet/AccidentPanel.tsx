import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLocationDot } from '@fortawesome/sharp-regular-svg-icons';
import {
  ACCIDENT_EXIT_LABELS,
  ACCIDENT_EXITS,
  ACCIDENT_NOTE_MAX_CHARS,
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_OUTCOMES,
  ACCIDENT_QUESTIONS,
  ACCIDENT_REASON_LABELS,
  ACCIDENT_REASONS,
  ACCIDENT_RESCUE_MAX_CHARS,
  ACCIDENT_WAIT,
  ACCIDENT_WHO,
  ACCIDENT_WHO_LABELS,
  type AccidentInput,
  isGraveOutcome,
  reportEndMs,
  type SheetReport,
  sheetReducer,
  THIN_ICE_GEAR,
  THIN_ICE_GEAR_LABELS,
  THIN_ICE_QUESTIONS,
} from '@skating/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { Note } from '@/components/kit/note';
import { Textarea } from '@/components/kit/textarea';
import { dropUnsentSpot, spotOf } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { useAnalytics } from '@/lib/analytics';
import { timeInputToMinuteOfDay, toTimeInput } from '@/lib/reportForm';
import { addAccident } from '@/lib/sheetDoors';
import { cn } from '@/lib/utils';
import { AnswerRow } from './AnswerRow';
import {
  accidentInstant,
  movedWithEnd,
  patchAccident,
  patchThinIceContext,
  togglePick,
} from './accidentModel';
import { bringTo } from './firstGap';
import { SheetChip } from './SheetChip';
import { SheetHint, StatusSquare, SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import type { AccidentSpotActions } from './useAccidentSpot';

export interface AccidentPanelProps {
  report: SheetReport;
  setReport: SectionProps['setReport'];
  dispatch: SectionProps['dispatch'];
  timeZone: string;
  spot: AccidentSpotActions;
  /** A refused *Post* needs who went in (D189). */
  needsWho: boolean;
  /** Moving a spot that's on the map already, or why it stays (D563): its own read, so handed in. */
  movePin?: (hazardId: string) => ReactNode;
  /** An author whose hazards staff turned off isn't asked for a spot they can't put down. */
  canPin: boolean;
}

/**
 * *Someone went through the ice* (D503): one quiet row between *Thickness* and *Hazards*, not one of the counted
 * sections, so a report without it looks as it always did. Added, it is the section. Only who went
 * in is ever needed; every other answer can be skipped or come later, and nothing here holds a Post.
 */
export function AccidentPanel(props: AccidentPanelProps) {
  const { report, setReport } = props;
  const { capture } = useAnalytics();
  const accident = report.sheet.scalars.accident;
  // Pressing Add puts the author in the section; opening a sheet that already has one doesn't.
  const [added, setAdded] = useState(false);
  if (accident === undefined) {
    return (
      <AccidentRow
        onAdd={() => {
          setAdded(true);
          capture('accident_section_added', { entry: 'report_sheet' });
          setReport((r) => ({ ...r, sheet: addAccident(r.sheet) }));
        }}
        pinStays={spotOf(report)?.hazardId !== undefined}
      />
    );
  }
  return <AccidentSection {...props} accident={accident} lead={added} />;
}

/** The row before anything is added. */
export function AccidentRow({
  onAdd,
  pinStays = false,
}: {
  onAdd: () => void;
  /** The section was taken off after its spot went on the map. */
  pinStays?: boolean;
}) {
  return (
    <div
      data-slot="accident-row"
      className="flex flex-col justify-center border-0 border-b border-solid border-line"
    >
      <div className="flex min-h-11 items-center gap-(--space-3) py-(--space-1)">
        <span className="min-w-0 flex-1 text-row leading-body text-fg1 [text-wrap:balance]">
          {ACCIDENT_WEB_WORDS.row}
        </span>
        <Button
          size="xs"
          className="shrink-0"
          data-attr="accident-add"
          aria-label={`${ACCIDENT_WEB_WORDS.add}: ${ACCIDENT_WEB_WORDS.row}`}
          onClick={onAdd}
        >
          {ACCIDENT_WEB_WORDS.add}
        </Button>
      </div>
      {pinStays ? (
        <div className="pb-(--space-3)">
          <SheetHint>{ACCIDENT_WEB_WORDS.pinStays}</SheetHint>
        </div>
      ) : null}
    </div>
  );
}

/** First, before any question: Gli can't send help. */
function Emergency() {
  return (
    <p
      data-slot="accident-emergency"
      className="m-0 bg-warn-wash px-(--space-3) py-(--space-2_5) text-row leading-body font-medium text-fg [text-wrap:pretty]"
    >
      {ACCIDENT_QUESTIONS.emergency}
    </p>
  );
}

function AccidentSection({
  report,
  setReport,
  dispatch,
  timeZone,
  spot,
  needsWho,
  lead,
  canPin,
  movePin,
  accident,
}: AccidentPanelProps & {
  accident: AccidentInput;
  /** *Add* was just pressed: start here. */
  lead: boolean;
}) {
  const titleId = useId();
  const outcomeHintId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const who = useRef<HTMLDivElement>(null);
  const set = (patch: Parameters<typeof patchAccident>[1]) =>
    dispatch({ type: 'setScalar', key: 'accident', value: patchAccident(accident, patch) });

  const outThere = report.sheet.scalars.thinIceContext;

  // To the section they just added, and to what a refused *Post* needs.
  useEffect(() => {
    if (lead) bringTo(title.current);
  }, [lead]);
  useEffect(() => {
    if (needsWho) bringTo(who.current?.querySelector('button') ?? null);
  }, [needsWho]);

  return (
    <section
      aria-labelledby={titleId}
      data-slot="accident-section"
      data-gap={needsWho ? '' : undefined}
      // What someone says here is never read by analytics, the chips' own labels included.
      className="ph-no-capture border-0 border-b border-solid border-line pt-(--space-4) pb-(--space-5)"
    >
      <div className="flex flex-col gap-(--space-4) border-0 border-s-(length:--stroke-note) border-solid border-warn ps-(--space-3)">
        <div className="flex items-center gap-(--space-3)">
          <h3
            ref={title}
            id={titleId}
            tabIndex={-1}
            className="m-0 min-w-0 flex-1 scroll-mt-(--space-4) text-row leading-body font-semibold text-fg outline-none"
          >
            {ACCIDENT_QUESTIONS.row}
          </h3>
          <Button
            size="xs"
            data-attr="accident-remove"
            aria-label={`${ACCIDENT_QUESTIONS.remove}: ${ACCIDENT_QUESTIONS.row}`}
            onClick={() =>
              setReport((r) => ({
                ...dropUnsentSpot(r),
                sheet: sheetReducer(r.sheet, {
                  type: 'setScalar',
                  key: 'accident',
                  value: undefined,
                }),
              }))
            }
          >
            {ACCIDENT_QUESTIONS.remove}
          </Button>
        </div>
        <Emergency />

        <div ref={who} data-slot="accident-who" className="flex flex-col gap-(--space-2)">
          <AnswerRow
            question={ACCIDENT_QUESTIONS.who}
            options={ACCIDENT_WHO}
            labels={ACCIDENT_WHO_LABELS}
            chosen={(w) => accident.who.includes(w)}
            onPick={(w) => set({ who: togglePick(accident.who, w) ?? [] })}
          />
          {needsWho && accident.who.length === 0 ? (
            <span className="font-(family-name:--family-mono) text-mono-sm text-warn">Needed</span>
          ) : null}
          {accident.who.includes('companion') ? (
            <SheetHint>{ACCIDENT_QUESTIONS.companion}</SheetHint>
          ) : null}
        </div>

        <AccidentTime
          accident={accident}
          endMs={reportEndMs(report)}
          timeZone={timeZone}
          onChange={(at, opts) =>
            dispatch(
              { type: 'setScalar', key: 'accident', value: patchAccident(accident, { at }) },
              opts,
            )
          }
        />

        <div className="flex flex-col gap-(--space-2)">
          <AnswerRow
            question={ACCIDENT_QUESTIONS.outcome}
            options={ACCIDENT_OUTCOMES}
            labels={ACCIDENT_OUTCOME_LABELS}
            chosen={(o) => accident.outcome === o}
            onPick={(o) => set({ outcome: accident.outcome === o ? undefined : o })}
            describedBy={outcomeHintId}
          />
          <p id={outcomeHintId} className="m-0 text-assist leading-body text-fg3">
            {ACCIDENT_QUESTIONS.outcomeHint}
          </p>
          {isGraveOutcome(accident.outcome) ? (
            <WaitNote canPin={canPin} className="mt-(--space-1)" />
          ) : null}
        </div>

        {canPin ? (
          // biome-ignore lint/a11y/useSemanticElements: as the chip rows beside it, a named group.
          <div
            role="group"
            aria-label={ACCIDENT_QUESTIONS.where}
            className="flex flex-col gap-(--space-2)"
          >
            <SubLabel>{ACCIDENT_QUESTIONS.where}</SubLabel>
            <SpotActions
              report={report}
              spot={spot}
              offerNow={isGraveOutcome(accident.outcome)}
              movePin={movePin}
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-(--space-2)">
          <AnswerRow
            question={ACCIDENT_QUESTIONS.why}
            options={ACCIDENT_REASONS}
            labels={ACCIDENT_REASON_LABELS}
            chosen={(r) => accident.whyWeak?.includes(r) === true}
            onPick={(r) => set({ whyWeak: togglePick(accident.whyWeak, r) })}
          />
          <Words
            label={ACCIDENT_QUESTIONS.whyNote}
            value={accident.whyNote}
            onChange={(whyNote) => set({ whyNote })}
          />
        </div>

        {/* What the next person learns most from, and the same answer *Thickness* asks for on thin ice. */}
        <AnswerRow
          question={THIN_ICE_QUESTIONS.gear}
          options={THIN_ICE_GEAR}
          labels={THIN_ICE_GEAR_LABELS}
          chosen={(g) => outThere?.gear?.includes(g) === true}
          onPick={(g) =>
            dispatch({
              type: 'setScalar',
              key: 'thinIceContext',
              value: patchThinIceContext(outThere, { gear: togglePick(outThere?.gear, g) }),
            })
          }
        />

        <div className="flex flex-col gap-(--space-2)">
          <AnswerRow
            question={ACCIDENT_QUESTIONS.out}
            options={ACCIDENT_EXITS}
            labels={ACCIDENT_EXIT_LABELS}
            chosen={(e) => accident.gotOut?.includes(e) === true}
            onPick={(e) => set({ gotOut: togglePick(accident.gotOut, e) })}
          />
          <Words
            label={ACCIDENT_QUESTIONS.outNote}
            value={accident.gotOutNote}
            onChange={(gotOutNote) => set({ gotOutNote })}
          />
        </div>

        <div className="flex flex-col gap-(--space-2)">
          <SubLabel>{ACCIDENT_QUESTIONS.rescue}</SubLabel>
          <Words
            label={ACCIDENT_QUESTIONS.rescue}
            placeholder=""
            maxLength={ACCIDENT_RESCUE_MAX_CHARS}
            value={accident.rescue}
            onChange={(rescue) => set({ rescue })}
          />
          <SheetHint>{ACCIDENT_QUESTIONS.rescueHint}</SheetHint>
          <SheetHint>{ACCIDENT_QUESTIONS.rescueThanks}</SheetHint>
        </div>

        <p className="m-0 text-assist leading-body text-fg1">{ACCIDENT_QUESTIONS.foot}</p>
      </div>
    </section>
  );
}

/** The author's own words, the question in the box until they start. */
function Words({
  label,
  placeholder = label,
  value,
  rows = 2,
  maxLength = ACCIDENT_NOTE_MAX_CHARS,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string | undefined;
  rows?: number;
  maxLength?: number;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Textarea
      aria-label={label}
      placeholder={placeholder}
      rows={rows}
      maxLength={maxLength}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
    />
  );
}

/**
 * *About when?* — a clock and nothing else: its day is the report's, so none is asked for or shown. With
 * no end time given it stands for that too (core `toReportInput`), so one time is enough, and *When* says
 * which day that makes the report's.
 */
function AccidentTime({
  accident,
  endMs,
  timeZone,
  onChange,
}: {
  accident: AccidentInput;
  endMs: number | undefined;
  timeZone: string;
  onChange: (at: number | undefined, opts?: { quiet?: boolean }) => void;
}) {
  const [unsure, setUnsure] = useState(false);
  const { at } = accident;
  // The end time went to another day: this one's clock goes with it. The sheet's doing, not theirs.
  const moved = movedWithEnd(at, endMs, timeZone);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `onChange` is a new closure each render; the move is the trigger.
  useEffect(() => {
    if (moved !== null) onChange(moved, { quiet: true });
  }, [moved]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: as the chip rows beside it, a named group.
    <div role="group" aria-label={ACCIDENT_QUESTIONS.at} className="flex flex-col gap-(--space-2)">
      <SubLabel>{ACCIDENT_QUESTIONS.at}</SubLabel>
      <div className="flex flex-wrap items-center gap-(--space-2)">
        <Input
          type="time"
          className="max-w-36"
          aria-label={ACCIDENT_QUESTIONS.at}
          value={at !== undefined ? toTimeInput(at, timeZone) : ''}
          onChange={(e) => {
            const minute = timeInputToMinuteOfDay(e.target.value);
            if (!Number.isFinite(minute)) {
              onChange(undefined);
              return;
            }
            setUnsure(false);
            onChange(accidentInstant(minute, endMs, Date.now(), timeZone));
          }}
        />
        <SheetChip
          compact
          label={ACCIDENT_QUESTIONS.atUnsure}
          {...(unsure && at === undefined ? { tier: 'solid' as const } : {})}
          onClick={() => {
            setUnsure((was) => at !== undefined || !was);
            if (at !== undefined) onChange(undefined);
          }}
        />
      </div>
      <SheetHint>{ACCIDENT_QUESTIONS.atHint}</SheetHint>
    </div>
  );
}

/**
 * The spot: picked on its own map, then on its way with the report. `offerNow` adds putting it up by
 * itself, for a report whose author is asked to think about waiting: warning people is what can't wait.
 */
export function SpotActions({
  report,
  spot,
  offerNow,
  movePin,
}: {
  report: SheetReport;
  offerNow: boolean;
  movePin?: AccidentPanelProps['movePin'];
  spot: Pick<AccidentSpotActions, 'pick' | 'pinNow' | 'pinning' | 'checking'>;
}) {
  const placed = spotOf(report);
  if (placed?.hazardId !== undefined) {
    return (
      <>
        <p
          role="status"
          className="m-0 flex items-center gap-(--space-2) text-row leading-body text-fg"
        >
          <StatusSquare state="ice" />
          {ACCIDENT_QUESTIONS.pinned}
        </p>
        {movePin?.(placed.hazardId)}
      </>
    );
  }
  return (
    <>
      <SheetHint>
        {placed === undefined
          ? ACCIDENT_QUESTIONS.whereHint
          : offerNow
            ? ACCIDENT_QUESTIONS.spotPickedNow
            : ACCIDENT_QUESTIONS.spotPicked}
      </SheetHint>
      <div className="flex flex-wrap gap-(--space-2)">
        {placed !== undefined && offerNow ? (
          <Button
            size="sm"
            data-attr="accident-pin-now"
            loading={spot.pinning}
            onClick={() => void spot.pinNow(report)}
          >
            {ACCIDENT_QUESTIONS.pinNow}
          </Button>
        ) : null}
        <Button
          size="sm"
          data-attr="accident-pick-spot"
          disabled={spot.pinning || (placed !== undefined && spot.checking)}
          onClick={() => spot.pick(report.id)}
        >
          <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" />
          {placed === undefined ? ACCIDENT_WEB_WORDS.pickSpot : ACCIDENT_WEB_WORDS.moveSpot}
        </Button>
      </div>
    </>
  );
}

/** *You might want to wait a little*: said, never enforced (the founder, 2026-12-22). */
export function WaitNote({
  heading = true,
  canPin,
  className,
}: {
  /** The dialog has the heading as its own title. */
  heading?: boolean;
  /** Offers the spot only to someone who can put one down. */
  canPin: boolean;
  className?: string;
}) {
  return (
    <Note
      tone="warn"
      data-slot="accident-wait"
      className={cn('flex flex-col gap-(--space-2) text-fg1', className)}
    >
      <span>{ACCIDENT_WAIT.sorry}</span>
      {heading ? <strong>{ACCIDENT_WAIT.title}</strong> : null}
      <ul className="m-0 flex list-disc flex-col gap-(--space-1_5) ps-(--space-4)">
        {ACCIDENT_WAIT.reminders.map((line) => (
          <li key={line} className="[text-wrap:pretty]">
            {line}
          </li>
        ))}
      </ul>
      {canPin ? <span className="[text-wrap:pretty]">{ACCIDENT_WAIT.spot}</span> : null}
    </Note>
  );
}
