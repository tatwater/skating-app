import { api } from '@skating/convex/api';
import {
  answersElsewhere,
  deselectEveryPlace,
  formatSnow,
  humanizeEnum,
  ICE_TYPES,
  type IceType,
  lakeAxis,
  MOVED_SIGHTING_HINT,
  OBSERVED_FROM,
  OBSERVED_FROM_LABELS,
  type ObservedFrom,
  type PeerSuggestions,
  peerLine,
  peerSuggestions,
  pinGroundOf,
  type ReportSheetState,
  reportPinState,
  type SheetAction,
  type SheetFieldKey,
  type SheetReport,
  SIGHTING_FROM_ICE_MESSAGE,
  SIGHTING_LABELS,
  SIGHTING_NEEDS_VANTAGE_WORDS,
  SIGHTINGS,
  type Sighting,
  SKATE_QUALITY_LABELS,
  type SkateQuality,
  SNOW_COVERAGE_LABELS,
  SNOW_COVERAGES,
  SNOW_DRIFT_LABELS,
  SNOW_DRIFTS,
  SNOW_DUSTING_CM,
  SNOW_IMPEDIMENT_LABELS,
  SNOW_IMPEDIMENTS,
  type SnowCoverage,
  type SnowDrift,
  type SnowImpediment,
  STRANDED_PIN_WORDS,
  SUITABILITIES,
  SUITABILITY_LABELS,
  SURFACE_TAGS,
  type Suitability,
  type SurfaceTag,
  saidSame,
  sectionSummary,
  seenQuestion,
  selectedChips,
  selectedValues,
  setAsideWords,
  sheetAudience,
  sheetAudienceChoices,
  sheetAudienceReason,
  sheetAudienceSet,
  sheetAudienceUnpicked,
  sheetQuality,
  sheetQualityChoices,
  sheetQualityReason,
  sheetReducer,
  sheetSeenOffIce,
  sheetSightingKey,
  sheetSkateStart,
  sheetTakenOffByVantage,
  sightingAllowedFrom,
  sightingPinHints,
  TAKEN_BACK_SIGHTING_HINT,
  type TopQuestion,
  topQuestionGaps,
  toReportInput,
  updateReport,
  whereCardsFor,
  whereLineWords,
  whereMarkText,
  wholeLakeSaid,
} from '@skating/core';
import { useQuery } from 'convex/react';
import {
  type MouseEvent,
  type RefObject,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Textarea } from '@/components/kit/textarea';
import { updateSheet, useSheetAttempt } from '@/lib/sheetStore';
import { useUnits } from '@/lib/units';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { cn } from '@/lib/utils';
import { AccessPanel } from './AccessPanel';
import { AccidentPanel, type AccidentPanelProps } from './AccidentPanel';
import { EndTimePanel } from './EndTimePanel';
import { HazardsPanel } from './HazardsPanel';
import { SameHazard } from './SameHazard';
import { ChipRow, SheetChip } from './SheetChip';
import { SheetHint, SheetPanel, SheetQuestion, SubLabel } from './SheetPanel';
import type { DispatchOpts, SectionProps } from './sectionProps';
import { ThicknessPanel } from './ThicknessPanel';
import { useComesIntoView } from './useComesIntoView';
import { useHoldStill } from './useHoldStill';
import { useMovedSightings, useTakenBackSightings } from './useMovedSightings';
import type { SheetBody } from './useSheetBody';
import { toAnswer, type WhereCard, WhereCards } from './WhereCards';
import { WritingNudges } from './WritingNudges';

/**
 * One Report's panels, in the order that never changes (D187, as D784 has it): the three questions that
 * are always open (how it was seen, how it was, who it's for), an accident, when, thickness, hazards, the
 * ice, snow, access, a note. How it was seen is first because it changes what the two under it offer. Every
 * panel reads and writes the core reducer through `dispatch`; nothing here holds report state of its own.
 *
 * This is mobile's `ReportSections` in web's clothes: the same sections, the same sub-labels and the same
 * conditional rows, because the sheet is one thing with two compositions (§10.1). The phone still has them
 * in the order they were in, and asks for either of *How was it?* and *Who is it for?*.
 */
export function ReportPanels({
  report,
  body,
  gaps,
  topGaps,
  editing,
  accessKept = false,
  keptLine,
  accident,
  photoEnd,
}: {
  report: SheetReport;
  /** The Report's lake, read once by the console and handed down (one body, one subscription set). */
  body: SheetBody | null;
  gaps: SectionProps['gaps'];
  topGaps?: SectionProps['topGaps'];
  editing: boolean;
  accessKept?: SectionProps['accessKept'];
  keptLine?: SectionProps['keptLine'];
  /** What the accident section needs from the sheet around it (D503). */
  accident: Pick<AccidentPanelProps, 'spot' | 'needsWho' | 'canPin' | 'movePin'>;
  photoEnd?: SectionProps['photoEnd'];
}) {
  const timeZone = body?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const id = report.id;
  const dispatch = useCallback(
    (action: SheetAction, asked?: DispatchOpts) => {
      // Opening a question to look at it writes nothing, so leaving afterward loses nothing.
      const opts = action.type === 'setCollapsed' ? { quiet: true } : asked;
      updateSheet(
        (post) =>
          updateReport(post, id, (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }), opts),
        opts,
      );
    },
    [id],
  );
  const setReport = useCallback(
    (update: (r: SheetReport) => SheetReport, opts?: DispatchOpts) =>
      updateSheet((post) => updateReport(post, id, update, opts), opts),
    [id],
  );
  const props: SectionProps = {
    report,
    body,
    dispatch,
    setReport,
    gaps,
    ...(topGaps !== undefined ? { topGaps } : {}),
    editing,
    accessKept,
    keptLine,
    canPin: accident.canPin,
    timeZone,
  };

  // A look has no start, so what it's offered of their own hazards is the day's before it, and not only
  // those since a start given before they said they'd looked.
  const asSeen = useMemo(() => {
    const { skateStartTime, ...scalars } = report.sheet.scalars;
    return skateStartTime === sheetSkateStart(report.sheet)
      ? report
      : { ...report, sheet: { ...report.sheet, scalars } };
  }, [report]);

  // Other skaters' recent reports on the body, as ghosts (§4.4 / D188) — offered once per body.
  usePeerGhosts(props, body);

  const sections = useRef<HTMLDivElement>(null);
  useHoldStill(sections);

  return (
    <div ref={sections} data-slot="sheet-sections" className="flex flex-col">
      <div
        data-slot="sheet-top-questions"
        className="flex flex-col border-0 border-b border-solid border-line"
      >
        <ObservedFromPanel {...props} />
        <HowWasIt {...props} />
      </div>
      <EndTimePanel {...props} photoEnd={photoEnd} />
      <ThicknessPanel {...props} />
      <AccidentPanel
        report={report}
        setReport={setReport}
        dispatch={dispatch}
        timeZone={timeZone}
        {...accident}
      />
      <HazardsPanel {...props} report={asSeen} />
      <IceAndSurface {...props} />
      <Snow {...props} />
      <AccessPanel {...props} />
      <Note {...props} />
    </div>
  );
}

// ── How was it? and Who is it for? (D190) ────────────────────────────────────────────────────────

/** What one of the three at the top says of itself: answered, needed before they post, or refused for. */
function topQuestion(
  { report, topGaps, editing }: Pick<SectionProps, 'report' | 'topGaps' | 'editing'>,
  question: TopQuestion,
): { wanted: boolean; gap: boolean } {
  return {
    // A report that's up was posted without it, and is never held to it.
    wanted: !editing && topQuestionGaps(toReportInput(report.sheet)).includes(question),
    gap: topGaps?.has(question) === true,
  };
}

export function HowWasIt(props: SectionProps) {
  const { report, dispatch } = props;
  const sheet = report.sheet;
  const qualityReason = sheetQualityReason(sheet);
  return (
    <>
      <SheetQuestion
        id="section-how"
        label="How was it?"
        filled={sheetQuality(sheet) !== undefined}
        {...topQuestion(props, 'quality')}
      >
        <ChipRow<'quality', SkateQuality>
          sheet={sheet}
          field="quality"
          options={sheetQualityChoices(sheet)}
          label={(q) => SKATE_QUALITY_LABELS[q]}
          onSelect={(q) => dispatch({ type: 'select', field: 'quality', key: q, value: q })}
          onDeselect={(key) => dispatch({ type: 'deselect', field: 'quality', key })}
        />
        {qualityReason !== null ? <SheetHint>{qualityReason}</SheetHint> : null}
      </SheetQuestion>
      <SheetQuestion
        id="section-who"
        label="Who is it for?"
        filled={sheetAudience(sheet) !== undefined}
        {...topQuestion(props, 'audience')}
      >
        <Audience sheet={sheet} dispatch={dispatch} />
      </SheetQuestion>
    </>
  );
}

/**
 * *Who is it for?* With nothing over 2″ it is *Experienced only* or *Don't go* (D502), and after
 * someone went through it is anything but *Beginner friendly* (D503): the rest are drawn unavailable
 * with the reason under them, and what will be posted is what is lit. The author's own answer stays
 * in the sheet, so correcting the reading (or taking the section off) gives it back. Somebody who wasn't
 * on the ice is offered *Don't go* alone (D629). *How good it was* is theirs whatever the ice did, if they
 * were out on it (D703).
 */
function Audience({
  sheet,
  dispatch,
}: {
  sheet: ReportSheetState;
  dispatch: SectionProps['dispatch'];
}) {
  const reasonId = useId();
  const units = useUnits();
  const choices = sheetAudienceChoices(sheet);
  const held = choices.length < SUITABILITIES.length;
  const select = (s: Suitability) =>
    dispatch({ type: 'select', field: 'suitability', key: s, value: s });
  const deselect = (key: string) => dispatch({ type: 'deselect', field: 'suitability', key });
  if (!held) {
    return (
      <ChipRow<'suitability', Suitability>
        sheet={sheet}
        field="suitability"
        options={SUITABILITIES}
        label={(s) => SUITABILITY_LABELS[s]}
        onSelect={select}
        onDeselect={deselect}
      />
    );
  }
  const audience = sheetAudience(sheet);
  // Lit without their asking, so it looks and says so: never as though they had picked it.
  const assumed = sheetAudienceSet(sheet);
  // From shore, or told of it, *Don't go* is the one that's offered, and the rest aren't drawn.
  const offered = sheetSeenOffIce(sheet) ? choices : SUITABILITIES;
  return (
    <div className="flex flex-col gap-(--space-2)">
      <div className="flex flex-wrap gap-(--space-1_5)">
        {offered.map((s) => {
          const lit = audience === s;
          return (
            <SheetChip
              key={s}
              label={SUITABILITY_LABELS[s]}
              {...(lit ? { tier: 'solid' as const } : {})}
              {...(lit && assumed ? { assumed: true, describedBy: reasonId } : {})}
              {...(choices.includes(s) ? {} : { unavailable: true, describedBy: reasonId })}
              // Where *Experienced only* is what it rests on, there's nothing to take back under it.
              // After an accident nothing is assumed, and each answer goes as it came.
              onClick={() => {
                if (!lit || s === sheetAudienceUnpicked(sheet)) return select(s);
                for (const own of selectedValues(sheet, 'suitability')) deselect(own);
              }}
            />
          );
        })}
      </div>
      <p id={reasonId} className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">
        {sheetAudienceReason(sheet, units)}
      </p>
    </div>
  );
}

// ── How did you see it? (D191) ───────────────────────────────────────────────────────────────────

export function ObservedFromPanel({
  report,
  body,
  dispatch,
  topGaps,
  editing,
  canPin = true,
}: SectionProps) {
  // A sighting whose pin a failed send already put on the map, changed or removed since (B07).
  const attempt = useSheetAttempt();
  const sentReport = attempt?.reports.find((r) => r.id === report.id);
  const stranded =
    sentReport !== undefined && reportPinState({ ...sentReport, sheet: report.sheet }).stranded > 0;
  const sheet = report.sheet;
  const [from] = selectedValues(sheet, 'observedFrom');
  // Sightings are located like the ice chips (D210). From the ice a sighting *needs* its where — it
  // is the part of the lake the author saw but did not skate — so a click from the ice opens the
  // where question at once, the one place a chip click does; from shore the where is optional.
  const [asking, setAsking] = useState(false);
  const [activeCard, setActiveCard] = useState<string | null>(null);
  // The last one chosen here: *Where?* comes into view for it.
  const [chose, setChose] = useState<string | null>(null);
  const line = useRef<HTMLDivElement>(null);
  const notYet = useComesIntoView(line, chose, { stays: true });
  const seen = selectedChips(sheet, 'sightings');
  const moved = useMovedSightings();
  const gone = useTakenBackSightings();
  const seenKeys = seen.map((c) => sheetSightingKey(c.value));
  const cards: WhereCard[] = whereCardsFor(
    sheet,
    'sightings',
    dispatch,
    { label: (t) => SIGHTING_LABELS[t as Sighting] },
    body,
  );
  const openOn = (id: string) => {
    setActiveCard(id);
    setAsking(true);
    setChose(null);
  };
  const activeKey = asking ? (activeCard ?? cards[0]?.id ?? null) : null;
  const units = useUnits();
  const refused = selectedValues(sheet, 'sightings').some(
    (c) => !sightingAllowedFrom(from, c.where),
  );
  // Something seen, and how taken back or never said: still shown, or nothing says why *Post* won't.
  const unsaid = from === undefined && seen.length > 0;
  const takenOff = sheetTakenOffByVantage(sheet);
  return (
    <SheetQuestion
      id="section-seen"
      label="How did you see it?"
      filled={from !== undefined}
      {...topQuestion({ report, editing, ...(topGaps ? { topGaps } : {}) }, 'howSeen')}
    >
      {/* Where *Post* goes when what they saw can't be taken without it (`firstGap`). */}
      <div {...(unsaid ? { 'data-to-fix': '' } : {})}>
        <ChipRow<'observedFrom', ObservedFrom>
          sheet={sheet}
          field="observedFrom"
          options={OBSERVED_FROM}
          label={(v) => OBSERVED_FROM_LABELS[v]}
          onSelect={(v) => dispatch({ type: 'select', field: 'observedFrom', key: v, value: v })}
          onDeselect={(key) => dispatch({ type: 'deselect', field: 'observedFrom', key })}
        />
      </div>
      {takenOff !== null ? <SheetHint>{takenOff}</SheetHint> : null}
      {unsaid ? <SheetHint>{SIGHTING_NEEDS_VANTAGE_WORDS}</SheetHint> : null}
      {from !== undefined || unsaid ? (
        <>
          <SubLabel
            {...(from === 'on_ice'
              ? { tip: 'Open water down the lake, ice you didn’t reach — each with where it was.' }
              : {})}
          >
            {seenQuestion(from)}
          </SubLabel>
          <ChipRow<'sightings', Sighting>
            sheet={sheet}
            field="sightings"
            options={SIGHTINGS}
            label={(v) => SIGHTING_LABELS[v]}
            trailing={(key) => <WhereMark text={whereMarkText(sheet, 'sightings', key, body)} />}
            spoken={(v) => (v === 'open' && wholeLakeSaid(sheet) ? 'the whole lake' : undefined)}
            emphasisKey={emphasisIn('sightings', activeKey)}
            onSelect={(v) => {
              dispatch({ type: 'select', field: 'sightings', key: v, value: { type: v } });
              setChose(v);
              if (from === 'on_ice') openOn(`sightings:${v}`);
            }}
            onDeselect={(key) => {
              deselectEveryPlace(sheet, 'sightings', key, dispatch);
              setChose(null);
              if (emphasisIn('sightings', activeCard) === key) setActiveCard(null);
              // The last one gone closes the question, or the next click — from shore, where
              // nothing asks — would open it again.
              if (seen.every((c) => c.value.type === key)) setAsking(false);
            }}
          />
          {cards.length > 0 && !asking ? (
            <WhereLine
              ref={line}
              onClickCapture={notYet}
              cards={cards}
              toFix={refused && !unsaid}
              unsaid={seenKeys.some((key) => gone.has(key))}
              onOpen={openOn}
            />
          ) : null}
          <WhereCards
            cards={cards}
            body={body}
            open={asking && cards.length > 0}
            onClose={() => setAsking(false)}
            activeId={activeKey}
            onActivate={setActiveCard}
            elsewhere={asking ? answersElsewhere(sheet, ['sightings'], body, units) : []}
          />
          {/* Under the cards, all of it: what an answer brings up or takes away moves nothing they
              are about to press. The hint is last, as one of the answers takes it away. */}
          {refused && !unsaid ? (
            <SheetHint>{`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`}</SheetHint>
          ) : null}
          {stranded ? <SheetHint>{STRANDED_PIN_WORDS}</SheetHint> : null}
          <SameHazard report={report} body={body} dispatch={dispatch} editing={editing} />
          <PinHints sheet={sheet} body={body} canPin={canPin} moved={moved} />
          {seenKeys.some((key) => moved.has(key) && !gone.has(key)) ? (
            <SheetHint>{MOVED_SIGHTING_HINT}</SheetHint>
          ) : null}
          {seenKeys.some((key) => gone.has(key)) ? (
            <SheetHint>{TAKEN_BACK_SIGHTING_HINT}</SheetHint>
          ) : null}
        </>
      ) : null}
    </SheetQuestion>
  );
}

/**
 * Which of what they saw goes on the map as a hazard, and which doesn't. A beat behind what's pressed: cutting
 * a side out of a big lake's shore takes longer than a press should.
 */
function PinHints({
  sheet,
  body,
  canPin,
  moved,
}: {
  sheet: ReportSheetState;
  body: SheetBody | null;
  canPin: boolean;
  /** The ones whose hazard has been moved since, and maybe taken off: what's said here puts up nothing new. */
  moved: ReadonlySet<string | null>;
}) {
  const settled = useDeferredValue(sheet);
  const ground = useMemo(() => pinGroundOf(body), [body]);
  const hints = useMemo(() => {
    const [from] = selectedValues(settled, 'observedFrom');
    // The ones they've said are hazards already up go on the map as nothing new.
    const upAlready = new Set<string | null>(saidSame(settled).map((s) => s.sighting));
    const said = selectedValues(settled, 'sightings').filter(
      // One the report can't be posted without a place for has been told so.
      (s) =>
        (from !== 'on_ice' || sightingAllowedFrom(from, s.where)) &&
        !upAlready.has(sheetSightingKey(s)) &&
        !moved.has(sheetSightingKey(s)),
    );
    return sightingPinHints(said, ground, canPin, setAsideWords(settled));
  }, [settled, ground, canPin, moved]);
  return hints.map((hint) => <SheetHint key={hint}>{hint}</SheetHint>);
}

/**
 * The mark a selected located chip wears: ◆ with its sector once it has a where, ◇ until it does. It
 * is read by the row's *Where?* chip, which opens the cards — a mark inside a button is not one.
 */
function WhereMark({ text }: { text: string }) {
  return (
    <span
      aria-hidden
      className={cn('text-[10px]', text.startsWith('◆') ? 'opacity-90' : 'opacity-50')}
    >
      {text}
    </span>
  );
}

/** The chip type a where card is open for in `field` — `sightings:open#2` is the `open` chip. */
function emphasisIn(field: string, cardId: string | null): string | null {
  if (!cardId?.startsWith(`${field}:`)) return null;
  return cardId.slice(field.length + 1).split('#')[0] ?? null;
}

// ── Ice and surface, with where (D193) ───────────────────────────────────────────────────────────

/** The surfaces the folded row always offers (board 5.9): the four skaters report most. */
const FEATURED_SURFACES: readonly SurfaceTag[] = ['glass', 'smooth', 'bumpy', 'rough'];

/** A chip on the sheet in any tier — chosen, read from the writing, or offered by a peer. */
function inPlay(sheet: ReportSheetState, field: 'iceTypes' | 'surfaceTags', key: string): boolean {
  return (sheet.fields[field] as { chips: readonly { key: string }[] }).chips.some(
    (c) => c.key === key,
  );
}

/** The fold's own control: "More" opens the whole vocabulary, "Fewer" folds it back. */
function FoldChip({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      data-attr="sheet-ice-more"
      onClick={onClick}
      className={cn(
        'inline-flex h-7.5 in-data-phone:h-10 pointer-coarse:h-10 cursor-pointer items-center self-start rounded-control border border-dashed border-line2 bg-transparent px-(--space-2_5) text-row text-fg2 outline-none',
        'transition-colors duration-(--duration-fast) ease-standard hover:bg-lift-08 focus-visible:shadow-focus',
      )}
    >
      {open ? 'Fewer' : 'More'}
    </button>
  );
}

/**
 * *Where?*, with how many of what they've chosen haven't got one. Under the chips, so one chosen near the foot
 * of the column brought it up out of sight: `ref` and `onClickCapture` are for bringing it into view.
 */
function WhereLine({
  cards,
  toFix = false,
  unsaid = false,
  onOpen,
  ...box
}: {
  cards: readonly WhereCard[];
  /** *Post* won't take the report without one. */
  toFix?: boolean;
  /** The line under these says the report doesn't say where one was, so this doesn't say it's placed. */
  unsaid?: boolean;
  onOpen: (id: string) => void;
  ref: RefObject<HTMLDivElement | null>;
  onClickCapture: (e: MouseEvent) => void;
}) {
  const left = cards.filter(toAnswer);
  return (
    <div
      {...box}
      data-slot="where-line"
      {...(toFix ? { 'data-to-fix': '' } : {})}
      className="flex flex-wrap items-center gap-2"
    >
      <SubLabel>Where?</SubLabel>
      <SheetChip
        compact
        label={whereLineWords(cards, unsaid)}
        onClick={() => onOpen((left[0] ?? (cards[0] as WhereCard)).id)}
      />
    </div>
  );
}

function IceAndSurface({ report, body, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  // The where question: open or not, and which card is up. Never opened by a chip click alone — a
  // five-chip reporter is not pulled into it five times — but a chip's *where* mark opens it on
  // that chip (founder call 2026-09-23).
  const [asking, setAsking] = useState(false);
  const [activeCard, setActiveCard] = useState<string | null>(null);
  // The last one chosen here: *Where?* comes into view for it.
  const [chose, setChose] = useState<string | null>(null);
  const line = useRef<HTMLDivElement>(null);
  const notYet = useComesIntoView(line, chose, { stays: true });
  // By the minute, and by the reader's clock: a sheet open past midnight says yesterday.
  const now = useMinuteNow();
  const peers = usePeers(body, now);
  const clock = { now, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const iceLine = peers ? peerLine(peers, 'iceTypes', clock) : null;
  const surfaceLine = peers ? peerLine(peers, 'surfaceTags', clock) : null;
  const cards: WhereCard[] = [
    ...whereCardsFor(sheet, 'iceTypes', dispatch, { label: humanizeEnum }, body),
    ...whereCardsFor(sheet, 'surfaceTags', dispatch, { label: humanizeEnum }, body),
  ];
  const openOn = (id: string) => {
    setActiveCard(id);
    setAsking(true);
    setChose(null);
  };
  const activeKey = asking ? (activeCard ?? cards[0]?.id ?? null) : null;
  const units = useUnits();
  const whereMark = (field: 'iceTypes' | 'surfaceTags') => (key: string) => (
    <WhereMark text={whereMarkText(sheet, field, key, body)} />
  );
  // Folded by default (board 5.9); the whole vocabulary is under More. The model never changes.
  const [more, setMore] = useState(false);
  const iceRow = {
    sheet,
    field: 'iceTypes' as const,
    label: humanizeEnum,
    trailing: whereMark('iceTypes'),
    emphasisKey: emphasisIn('iceTypes', activeKey),
    onSelect: (t: IceType) => {
      dispatch({ type: 'select', field: 'iceTypes', key: t, value: { type: t } });
      setChose(t);
    },
    onDeselect: (key: string) => {
      deselectEveryPlace(sheet, 'iceTypes', key, dispatch);
      setChose(null);
      if (emphasisIn('iceTypes', activeCard) === key) setActiveCard(null);
    },
  };
  const surfaceRow = {
    sheet,
    field: 'surfaceTags' as const,
    label: humanizeEnum,
    trailing: whereMark('surfaceTags'),
    emphasisKey: emphasisIn('surfaceTags', activeKey),
    onSelect: (t: SurfaceTag) => {
      dispatch({ type: 'select', field: 'surfaceTags', key: t, value: { type: t } });
      setChose(t);
    },
    onDeselect: (key: string) => {
      deselectEveryPlace(sheet, 'surfaceTags', key, dispatch);
      setChose(null);
      if (emphasisIn('surfaceTags', activeCard) === key) setActiveCard(null);
    },
  };

  return (
    <SheetPanel
      id="section-ice"
      label="Ice and surface"
      summary={sectionSummary(
        sheet,
        'iceAndSurface',
        timeZone,
        undefined,
        lakeAxis(body?.silhouette),
      )}
      collapsed={sheet.collapsed.iceAndSurface}
      onToggle={() =>
        dispatch({
          type: 'setCollapsed',
          section: 'iceAndSurface',
          collapsed: !sheet.collapsed.iceAndSurface,
        })
      }
      gap={gaps.has('iceAndSurface')}
    >
      {iceLine ? <SheetHint>{iceLine}</SheetHint> : null}
      {more ? (
        <>
          <ChipRow<'iceTypes', IceType> {...iceRow} options={ICE_TYPES} />
          <SubLabel>Surface</SubLabel>
          {surfaceLine ? <SheetHint>{surfaceLine}</SheetHint> : null}
          <ChipRow<'surfaceTags', SurfaceTag> {...surfaceRow} options={SURFACE_TAGS} />
          <FoldChip open onClick={() => setMore(false)} />
        </>
      ) : (
        <>
          {surfaceLine ? <SheetHint>{surfaceLine}</SheetHint> : null}
          {/* Board 5.9: one row — what's chosen (or offered), the four surfaces most reported, More. */}
          <div className="flex flex-wrap gap-(--space-1_5)">
            <ChipRow<'iceTypes', IceType>
              {...iceRow}
              options={ICE_TYPES.filter((t) => inPlay(sheet, 'iceTypes', t))}
              bare
            />
            <ChipRow<'surfaceTags', SurfaceTag>
              {...surfaceRow}
              options={SURFACE_TAGS.filter(
                (t) => FEATURED_SURFACES.includes(t) || inPlay(sheet, 'surfaceTags', t),
              )}
              bare
            />
            <FoldChip open={false} onClick={() => setMore(true)} />
          </div>
        </>
      )}
      {cards.length > 0 && !asking ? (
        <WhereLine ref={line} onClickCapture={notYet} cards={cards} onOpen={openOn} />
      ) : null}
      <WhereCards
        cards={cards}
        body={body}
        open={asking && cards.length > 0}
        onClose={() => setAsking(false)}
        activeId={activeKey}
        onActivate={setActiveCard}
        elsewhere={asking ? answersElsewhere(sheet, ['iceTypes', 'surfaceTags'], body, units) : []}
      />
    </SheetPanel>
  );
}

// ── Snow (D194) ──────────────────────────────────────────────────────────────────────────────────

const DEPTH_INCHES = [1, 2, 4, 6, 8, 12] as const;

export function Snow({ report, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const units = useUnits();
  const [coverage] = selectedValues(sheet, 'snowCoverage');
  const depth = sheet.scalars.snowDepthCm;
  const none = coverage === 'none';
  return (
    <SheetPanel
      id="section-snow"
      label="Snow"
      summary={sectionSummary(sheet, 'snow', timeZone, units)}
      collapsed={sheet.collapsed.snow}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'snow', collapsed: !sheet.collapsed.snow })
      }
      gap={gaps.has('snow')}
    >
      <ChipRow<'snowCoverage', SnowCoverage>
        sheet={sheet}
        field="snowCoverage"
        options={SNOW_COVERAGES}
        label={(v) => SNOW_COVERAGE_LABELS[v]}
        onSelect={(v) => dispatch({ type: 'select', field: 'snowCoverage', key: v, value: v })}
        onDeselect={(key) => dispatch({ type: 'deselect', field: 'snowCoverage', key })}
      />
      {coverage !== undefined && !none ? (
        <>
          <SubLabel>Did it get in the way?</SubLabel>
          <ChipRow<'snowImpediment', SnowImpediment>
            sheet={sheet}
            field="snowImpediment"
            options={SNOW_IMPEDIMENTS}
            label={(v) => SNOW_IMPEDIMENT_LABELS[v]}
            onSelect={(v) =>
              dispatch({ type: 'select', field: 'snowImpediment', key: v, value: v })
            }
            onDeselect={(key) => dispatch({ type: 'deselect', field: 'snowImpediment', key })}
          />
          <SubLabel>Drifts</SubLabel>
          <ChipRow<'snowDrifts', SnowDrift>
            sheet={sheet}
            field="snowDrifts"
            options={SNOW_DRIFTS}
            label={(v) => SNOW_DRIFT_LABELS[v]}
            onSelect={(v) => dispatch({ type: 'select', field: 'snowDrifts', key: v, value: v })}
            onDeselect={(key) => dispatch({ type: 'deselect', field: 'snowDrifts', key })}
          />
          <SubLabel>How deep?</SubLabel>
          <div className="flex flex-wrap gap-1.5">
            <SheetChip
              compact
              label="A dusting"
              {...(depth === SNOW_DUSTING_CM ? { tier: 'solid' as const } : {})}
              onClick={() =>
                dispatch({
                  type: 'setScalar',
                  key: 'snowDepthCm',
                  value: depth === SNOW_DUSTING_CM ? undefined : SNOW_DUSTING_CM,
                })
              }
            />
            {DEPTH_INCHES.map((inches) => {
              const cm = Math.round(inches * 2.54 * 10) / 10;
              return (
                <SheetChip
                  key={inches}
                  compact
                  label={units === 'metric' ? `~${formatSnow(cm, units, 'eyed')}` : `~${inches}"`}
                  {...(depth === cm ? { tier: 'solid' as const } : {})}
                  onClick={() =>
                    dispatch({
                      type: 'setScalar',
                      key: 'snowDepthCm',
                      value: depth === cm ? undefined : cm,
                    })
                  }
                />
              );
            })}
            <SheetChip
              compact
              label="Plowed path"
              {...(sheet.scalars.plowedPath ? { tier: 'solid' as const } : {})}
              onClick={() =>
                dispatch({
                  type: 'setScalar',
                  key: 'plowedPath',
                  value: sheet.scalars.plowedPath ? undefined : true,
                })
              }
            />
          </div>
        </>
      ) : null}
    </SheetPanel>
  );
}

// ── A note about this lake ───────────────────────────────────────────────────────────────────────

export function Note({ report, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const field = useRef<HTMLInputElement>(null);
  return (
    <SheetPanel
      id="section-note"
      label="Anything else"
      summary={sectionSummary(sheet, 'writing', timeZone)}
      collapsed={sheet.collapsed.writing}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'writing', collapsed: !sheet.collapsed.writing })
      }
      gap={gaps.has('writing')}
    >
      <div className="ph-no-capture">
        <Textarea
          ref={field}
          aria-label="Anything else about this lake"
          data-attr="sheet-notes"
          value={sheet.scalars.notes}
          onChange={(e) => dispatch({ type: 'setScalar', key: 'notes', value: e.target.value })}
          placeholder="A line the lake's page shows on its own — the story goes up top."
          rows={3}
        />
        <WritingNudges
          reportId={report.id}
          sheet={sheet}
          text={sheet.scalars.notes}
          dispatch={dispatch}
          field={field}
        />
      </div>
    </SheetPanel>
  );
}

// ── Peers (§4.4) ─────────────────────────────────────────────────────────────────────────────────

/** What others have said of it, as of `now`: the minute they're read, unless the caller's clock moves. */
function usePeers(body: SheetBody | null, now?: number): PeerSuggestions | null {
  const me = useQuery(api.profiles.current, {});
  return useMemo(() => {
    if (!body || body.recentCards.length === 0) return null;
    return peerSuggestions(body.recentCards, {
      now: now ?? Date.now(),
      ...(me?.username !== undefined ? { authorUsername: me.username } : {}),
    });
  }, [body, me?.username, now]);
}

/** Offer the peers' values as ghosts (D188), once per body — a click makes one solid; nothing else does. */
function usePeerGhosts({ dispatch, report }: SectionProps, body: SheetBody | null) {
  const peers = usePeers(body);
  const batches = useMemo<SheetAction[]>(() => {
    if (!peers || peers.reporters === 0) return [];
    const suggest = (
      field: SheetFieldKey,
      values: { key: string; value: unknown }[],
    ): SheetAction[] =>
      values.length > 0 ? [{ type: 'suggest', field, source: 'peer', values }] : [];
    return [
      ...suggest(
        'iceTypes',
        peers.iceTypes.map((v) => ({ key: v.key, value: { type: v.key } })),
      ),
      ...suggest(
        'surfaceTags',
        peers.surfaceTags.map((v) => ({ key: v.key, value: { type: v.key } })),
      ),
      ...suggest(
        'quality',
        peers.quality.map((v) => ({ key: v.key, value: v.key })),
      ),
      ...suggest(
        'suitability',
        peers.suitability.map((v) => ({ key: v.key, value: v.key })),
      ),
    ];
  }, [peers]);
  // Once per (body, set of reporters): a re-render with the same peers offers nothing new. The
  // console keys `ReportPanels` by the Report, so this ref is one leg's memory — two legs on the
  // same lake (*+ an earlier visit*) each get the offer, which a body-only key would deny the
  // second of.
  const key = `${report.sheet.waterBodyId ?? ''}:${peers?.reporters ?? 0}`;
  const batchesRef = useRef(batches);
  batchesRef.current = batches;
  const offered = useRef<string | null>(null);
  useEffect(() => {
    if (offered.current === key) return;
    offered.current = key;
    // Quiet: an offer is the sheet's, and must not make an untouched sheet read as the author's work.
    for (const action of batchesRef.current) dispatch(action, { quiet: true });
  });
}
