import { api } from '@skating/convex/api';
import {
  answersElsewhere,
  deselectEveryPlace,
  formatSnow,
  humanizeEnum,
  ICE_TYPES,
  type IceType,
  lakeAxis,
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
  SUITABILITY_LABELS,
  SURFACE_TAGS,
  type SurfaceTag,
  sectionSummary,
  seenQuestion,
  selectedChips,
  selectedValues,
  setAsideWords,
  sheetQualityChoices,
  sheetQualityReason,
  sheetReducer,
  sheetTakenOffByVantage,
  sightingAllowedFrom,
  sightingPinHints,
  updateReport,
  whereCardsFor,
  whereLineWords,
  whereMarkText,
  wholeLakeSaid,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Text, XStack, YStack } from 'tamagui';
import { updateSheet } from '../../lib/sheetStore';
import { audienceOptions, audienceReason } from '../../lib/thinIceSheet';
import { useUnits } from '../../lib/unitsStore';
import { useMinuteTick } from '../../lib/useMinuteTick';
import { TextArea } from '../ThemedInputs';
import { AccessSection } from './AccessSection';
import { AccidentSection } from './AccidentSection';
import { useCanPin } from './AccidentSpot';
import { EndTimeSection } from './EndTimeSection';
import { HazardsSection } from './HazardsSection';
import { NoteNudges } from './NoteNudges';
import { PhotosSection } from './PhotosSection';
import { ChipRow, SheetChip } from './SheetChip';
import { SheetHint, SheetSection, SubLabel } from './SheetSection';
import type { DispatchOpts, SectionProps } from './sectionProps';
import { ThicknessSection } from './ThicknessSection';
import { type SheetBody, useSheetBody } from './useSheetBody';
import { toAnswer, type WhereCard, WhereCards } from './WhereCards';

/**
 * One Report's sections, in the order that never changes (D187): *How was it?* first, then how it
 * was seen, when, the ice, snow, thickness, hazards, access, photos, a note. Every section reads
 * and writes the core reducer through `dispatch`; nothing here holds report state of its own.
 */
export function ReportSections({
  report,
  gaps,
  accidentNeeded,
  editing,
  keptLine,
}: {
  report: SheetReport;
  gaps: SectionProps['gaps'];
  /** *Post* wants to know who went in (D503). The section is outside the counted ones, and so is this. */
  accidentNeeded: boolean;
  editing: boolean;
  keptLine?: SectionProps['keptLine'];
}) {
  const body = useSheetBody(report.sheet.waterBodyId);
  const timeZone = body?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const id = report.id;
  const dispatch = useCallback(
    (action: SheetAction, opts?: DispatchOpts) =>
      updateSheet((post) =>
        updateReport(post, id, (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }), opts),
      ),
    [id],
  );
  const setReport = useCallback(
    (update: (r: SheetReport) => SheetReport, opts?: DispatchOpts) =>
      updateSheet((post) => updateReport(post, id, update, opts)),
    [id],
  );
  const props: SectionProps = {
    report,
    body,
    dispatch,
    setReport,
    gaps,
    editing,
    keptLine,
    timeZone,
  };

  // Other skaters' recent reports on the body, as ghosts (§4.4 / D188) — offered once per body.
  usePeerGhosts(props, body);

  return (
    <YStack>
      <HowWasIt {...props} />
      <AccidentSection {...props} needed={accidentNeeded} />
      <ObservedFromSection {...props} />
      <EndTimeSection {...props} />
      <IceAndSurface {...props} />
      <Snow {...props} />
      <ThicknessSection {...props} />
      <HazardsSection {...props} />
      <AccessSection {...props} />
      <PhotosSection {...props} />
      <Note {...props} />
    </YStack>
  );
}

// ── How was it? (D190) ───────────────────────────────────────────────────────────────────────────

function HowWasIt({ report, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const reason = audienceReason(sheet, useUnits());
  const qualityReason = sheetQualityReason(sheet);
  return (
    <SheetSection
      label="How was it?"
      summary={sectionSummary(sheet, 'howWasIt', timeZone)}
      collapsed={sheet.collapsed.howWasIt}
      onToggle={() =>
        dispatch({
          type: 'setCollapsed',
          section: 'howWasIt',
          collapsed: !sheet.collapsed.howWasIt,
        })
      }
      gap={gaps.has('howWasIt')}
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
      <SubLabel>Who is it for?</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {audienceOptions(sheet).map((option) => (
          <SheetChip
            key={option.value}
            label={SUITABILITY_LABELS[option.value]}
            tier={option.tier}
            danger={option.value === 'dont_go'}
            disabled={!option.available}
            assumed={option.assumed}
            onPress={() => {
              if (option.action) dispatch(option.action);
            }}
          />
        ))}
      </XStack>
      {reason !== null ? <SheetHint>{reason}</SheetHint> : null}
    </SheetSection>
  );
}

// ── How did you see it? (D191) ───────────────────────────────────────────────────────────────────

function ObservedFromSection({ report, body, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const [from] = selectedValues(sheet, 'observedFrom');
  // Sightings are located like the ice chips (D210). From the ice a sighting *needs* its where — it
  // is the part of the lake the author saw but did not skate — so a tap from the ice opens the where
  // question at once, the one place a chip tap does; from shore the where is optional, as on ice.
  const [asking, setAsking] = useState(false);
  const [activeCard, setActiveCard] = useState<string | null>(null);
  const units = useUnits();
  const seen = selectedChips(sheet, 'sightings');
  const cards: WhereCard[] = whereCardsFor(
    sheet,
    'sightings',
    dispatch,
    { label: (t) => SIGHTING_LABELS[t as Sighting] },
    body,
  );
  const refused = selectedValues(sheet, 'sightings').some(
    (c) => !sightingAllowedFrom(from, c.where),
  );
  // Something seen, and how taken back or never said: still shown, or nothing says why *Post* won't.
  const unsaid = from === undefined && seen.length > 0;
  const takenOff = sheetTakenOffByVantage(sheet);
  return (
    <SheetSection
      label="How did you see it?"
      summary={sectionSummary(
        sheet,
        'observedFrom',
        timeZone,
        undefined,
        lakeAxis(body?.silhouette),
      )}
      collapsed={sheet.collapsed.observedFrom}
      onToggle={() =>
        dispatch({
          type: 'setCollapsed',
          section: 'observedFrom',
          collapsed: !sheet.collapsed.observedFrom,
        })
      }
      gap={gaps.has('observedFrom')}
    >
      <ChipRow<'observedFrom', ObservedFrom>
        sheet={sheet}
        field="observedFrom"
        options={OBSERVED_FROM}
        label={(v) => OBSERVED_FROM_LABELS[v]}
        onSelect={(v) => dispatch({ type: 'select', field: 'observedFrom', key: v, value: v })}
        onDeselect={(key) => dispatch({ type: 'deselect', field: 'observedFrom', key })}
      />
      {takenOff !== null ? <SheetHint>{takenOff}</SheetHint> : null}
      {unsaid ? <SheetHint>{SIGHTING_NEEDS_VANTAGE_WORDS}</SheetHint> : null}
      {from !== undefined || unsaid ? (
        <>
          <SubLabel>{seenQuestion(from)}</SubLabel>
          {from === 'on_ice' ? (
            <SheetHint>
              Open water down the lake, ice you didn’t reach — each with where it was.
            </SheetHint>
          ) : null}
          <ChipRow<'sightings', Sighting>
            sheet={sheet}
            field="sightings"
            options={SIGHTINGS}
            label={(v) => SIGHTING_LABELS[v]}
            trailing={(key) => <WhereMark text={whereMarkText(sheet, 'sightings', key, body)} />}
            spoken={(v) => (v === 'open' && wholeLakeSaid(sheet) ? 'the whole lake' : undefined)}
            onSelect={(v) => {
              dispatch({ type: 'select', field: 'sightings', key: v, value: { type: v } });
              if (from === 'on_ice') {
                setActiveCard(`sightings:${v}`);
                setAsking(true);
              }
            }}
            onDeselect={(key) => {
              deselectEveryPlace(sheet, 'sightings', key, dispatch);
              if (typeOfCard('sightings', activeCard) === key) setActiveCard(null);
              // The last one gone closes the question, or the next tap — from shore, where
              // nothing asks — would open it again.
              if (seen.every((c) => c.value.type === key)) setAsking(false);
            }}
          />
          {refused && !unsaid ? (
            <SheetHint>{`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`}</SheetHint>
          ) : null}
          <PinHints sheet={sheet} body={body} />
          {reportPinState(report).stranded > 0 ? <SheetHint>{STRANDED_PIN_WORDS}</SheetHint> : null}
          {cards.length > 0 && !asking ? (
            <XStack gap="2" alignItems="center" flexWrap="wrap">
              <SubLabel>Where?</SubLabel>
              <SheetChip
                compact
                label={whereLineWords(cards)}
                onPress={() => {
                  setActiveCard(cards.find(toAnswer)?.id ?? (cards[0] as WhereCard).id);
                  setAsking(true);
                }}
              />
            </XStack>
          ) : null}
          <WhereCards
            report={report}
            cards={cards}
            body={body}
            open={asking && cards.length > 0}
            onClose={() => setAsking(false)}
            activeId={asking ? (activeCard ?? cards[0]?.id ?? null) : null}
            onActivate={setActiveCard}
            elsewhere={asking ? answersElsewhere(sheet, ['sightings'], body, units) : []}
          />
        </>
      ) : null}
    </SheetSection>
  );
}

/**
 * Which of what they saw goes on the map as a hazard, and which doesn't. A beat behind what's pressed: cutting
 * a side out of a big lake's shore takes longer than a press should.
 */
function PinHints({ sheet, body }: { sheet: ReportSheetState; body: SheetBody | null }) {
  const canPin = useCanPin();
  const settled = useDeferredValue(sheet);
  const ground = useMemo(() => pinGroundOf(body), [body]);
  const hints = useMemo(() => {
    const [from] = selectedValues(settled, 'observedFrom');
    // One the report can't be posted without a place for has been told so.
    const said = selectedValues(settled, 'sightings').filter(
      (s) => from !== 'on_ice' || sightingAllowedFrom(from, s.where),
    );
    return sightingPinHints(said, ground, canPin, setAsideWords(settled));
  }, [settled, ground, canPin]);
  return hints.map((hint) => <SheetHint key={hint}>{hint}</SheetHint>);
}

/** The mark a located chip wears: ◇ unanswered, ◆ answered, with the sector when it names one. */
function WhereMark({ text }: { text: string }) {
  return (
    <Text
      color="background"
      fontSize={10}
      opacity={text.startsWith('◆') ? 0.9 : 0.5}
      accessibilityElementsHidden
    >
      {text}
    </Text>
  );
}

/** The chip type a where card is open for in `field` — `sightings:open#2` is the `open` chip. */
function typeOfCard(field: string, cardId: string | null): string | null {
  if (!cardId?.startsWith(`${field}:`)) return null;
  return cardId.slice(field.length + 1).split('#')[0] ?? null;
}

// ── Ice and surface, with where (D193) ───────────────────────────────────────────────────────────

function IceAndSurface({ report, body, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  // The where question: open or not, and which card is up. Never opened by a chip tap alone — a
  // five-chip reporter is not pulled into it five times — but the row's *Where?* chip opens it on
  // the first chip still unanswered (founder call 2026-09-23).
  const [asking, setAsking] = useState(false);
  const [activeCard, setActiveCard] = useState<string | null>(null);
  const units = useUnits();
  // By the minute, and by the reader's clock: a sheet open past midnight says yesterday.
  const now = useMinuteTick();
  const peers = usePeers(body, now);
  const clock = { now, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const iceLine = peers ? peerLine(peers, 'iceTypes', clock) : null;
  const surfaceLine = peers ? peerLine(peers, 'surfaceTags', clock) : null;
  const cards: WhereCard[] = [
    ...whereCardsFor(sheet, 'iceTypes', dispatch, { label: humanizeEnum }, body),
    ...whereCardsFor(sheet, 'surfaceTags', dispatch, { label: humanizeEnum }, body),
  ];
  const whereMark = (field: 'iceTypes' | 'surfaceTags') => (key: string) => (
    <WhereMark text={whereMarkText(sheet, field, key, body)} />
  );

  return (
    <SheetSection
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
      <ChipRow<'iceTypes', IceType>
        sheet={sheet}
        field="iceTypes"
        options={ICE_TYPES}
        label={humanizeEnum}
        trailing={whereMark('iceTypes')}
        onSelect={(t) =>
          dispatch({ type: 'select', field: 'iceTypes', key: t, value: { type: t } })
        }
        onDeselect={(key) => {
          deselectEveryPlace(sheet, 'iceTypes', key, dispatch);
          if (typeOfCard('iceTypes', activeCard) === key) setActiveCard(null);
        }}
      />
      <SubLabel>Surface</SubLabel>
      {surfaceLine ? <SheetHint>{surfaceLine}</SheetHint> : null}
      <ChipRow<'surfaceTags', SurfaceTag>
        sheet={sheet}
        field="surfaceTags"
        options={SURFACE_TAGS}
        label={humanizeEnum}
        trailing={whereMark('surfaceTags')}
        onSelect={(t) =>
          dispatch({ type: 'select', field: 'surfaceTags', key: t, value: { type: t } })
        }
        onDeselect={(key) => {
          deselectEveryPlace(sheet, 'surfaceTags', key, dispatch);
          if (typeOfCard('surfaceTags', activeCard) === key) setActiveCard(null);
        }}
      />
      {cards.length > 0 && !asking ? (
        <XStack gap="2" alignItems="center" flexWrap="wrap">
          <SubLabel>Where?</SubLabel>
          <SheetChip
            compact
            label={whereLineWords(cards)}
            onPress={() => {
              setActiveCard(cards.find(toAnswer)?.id ?? (cards[0] as WhereCard).id);
              setAsking(true);
            }}
          />
        </XStack>
      ) : null}
      <WhereCards
        report={report}
        cards={cards}
        body={body}
        open={asking && cards.length > 0}
        onClose={() => setAsking(false)}
        activeId={asking ? (activeCard ?? cards[0]?.id ?? null) : null}
        onActivate={setActiveCard}
        elsewhere={asking ? answersElsewhere(sheet, ['iceTypes', 'surfaceTags'], body, units) : []}
      />
    </SheetSection>
  );
}

// ── Snow (D194) ──────────────────────────────────────────────────────────────────────────────────

const DEPTH_INCHES = [1, 2, 4, 6, 8, 12] as const;

function Snow({ report, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const [coverage] = selectedValues(sheet, 'snowCoverage');
  const depth = sheet.scalars.snowDepthCm;
  const none = coverage === 'none';
  const units = useUnits();
  return (
    <SheetSection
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
          <XStack gap={6} flexWrap="wrap">
            <SheetChip
              compact
              label="A dusting"
              tier={depth === SNOW_DUSTING_CM ? 'solid' : undefined}
              onPress={() =>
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
                  tier={depth === cm ? 'solid' : undefined}
                  onPress={() =>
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
              tier={sheet.scalars.plowedPath ? 'solid' : undefined}
              onPress={() =>
                dispatch({
                  type: 'setScalar',
                  key: 'plowedPath',
                  value: sheet.scalars.plowedPath ? undefined : true,
                })
              }
            />
          </XStack>
        </>
      ) : null}
    </SheetSection>
  );
}

// ── A note about this lake ───────────────────────────────────────────────────────────────────────

function Note({ report, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  return (
    <SheetSection
      label="Anything else about this lake"
      summary={sectionSummary(sheet, 'writing', timeZone)}
      collapsed={sheet.collapsed.writing}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'writing', collapsed: !sheet.collapsed.writing })
      }
      gap={gaps.has('writing')}
    >
      <TextArea
        value={sheet.scalars.notes}
        onChangeText={(notes) => dispatch({ type: 'setScalar', key: 'notes', value: notes })}
        placeholder="A line the lake's page shows on its own — the story goes up top."
        numberOfLines={3}
      />
      <NoteNudges
        text={sheet.scalars.notes}
        scope={report.id}
        figureFor={sheet}
        onAddFigure={dispatch}
      />
    </SheetSection>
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

/** Offer the peers' values as ghosts (D188), once per body — a tap makes one solid; nothing else does. */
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
  // Once per (body, set of reporters): a re-render with the same peers offers nothing new.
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
