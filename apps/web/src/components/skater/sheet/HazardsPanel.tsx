import { api } from '@skating/convex/api';
import {
  bundledIds,
  drawnHazardOf,
  earlierAnswerLine,
  givenAnswerNote,
  type HazardVerdict,
  hazardAnswers,
  hazardDetailLine,
  hazardTags,
  hazardTypeLabel,
  howFarOff,
  type NearPlace,
  NO_KNOWN_HAZARDS,
  type OfferedFrom,
  offeredOrderWords,
  optOutsFromSavedRefs,
  PASSED_VERDICTS,
  type PassedHazard,
  type PassedTrackPoint,
  type PassedVerdict,
  passedHazards,
  passedVerdictLabel,
  sectionSummary,
  selectedValues,
  TAKEN_BACK_SIGHTING_HINT,
  theRestWords,
  toggleBundleOptOut,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useCallback, useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import { HazardBundlePrompt } from '@/components/HazardBundlePrompt';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { useSheet } from '@/lib/sheetStore';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { useUnits } from '@/lib/units';
import { cn } from '@/lib/utils';
import { dayInSentence, hazardSentence } from '../panels/panelTime';
import { useConsoleMode } from './ConsoleMode';
import { MapButton } from './MapButton';
import { SheetChip } from './SheetChip';
import { SheetHazards, useReportHazards } from './SheetHazards';
import { SheetHint, SheetPanel, SubLabel } from './SheetPanel';
import type { SectionProps } from './sectionProps';
import { ReportHazardButton } from './sheetSlots';
import { tellSheetHazards } from './tellSheetHazards';
import { useUnfinishedHazard } from './unfinishedHazard';
import { useAimedElsewhere } from './useAimedElsewhere';
import { useNearBay } from './useBayBehind';
import { useEarlierAnswers } from './useEarlierAnswers';
import { STAYS_PUT } from './useHoldStill';
import { useTakenBackSightings } from './useMovedSightings';
import { useOfferedHazards } from './useOfferedHazards';
import { UNNAMED_LAUNCH } from './useSheetBody';

/**
 * *Hazards* (A10 §6), the console's half. Top to bottom: the ones this report has put on the map
 * (`SheetHazards`), *mark one here*, the tick-through — **you skated past these** when the Report is linked
 * to a track, else **did you see any of these?** over the body's active hazards nearest the chosen put-in —
 * and the author's own hazards to bundle (D55, pre-checked). Each answer is one of D52's three verdicts or
 * *didn't look*, and silence is never a vote: only an answer files a confirmation, at Post. One press gives
 * one, and the same press takes it back.
 *
 * **Its rows never change places under anybody** (D612, core's `offeredHazards`): one press on a row answers
 * for somebody else's hazard, and *Access* below it is where a launch is chosen. **And nothing that comes in
 * over them moves them** (D617). They wait for everything over them and in them to be known, and what comes in
 * later comes in under them, as the author's own do when they give a time; or, being theirs to put up and
 * take back, over them, with the rows held where they are on the screen (`useHoldStill`). A track brings words
 * into the rows themselves, and those have their room from the start.
 *
 * **Marking one is a hand-off, as it is on the phone.** Drawing a hazard needs the real map — the
 * drag, the shore snap, the duplicate nudge — and the console is a full-screen route beside it,
 * not inside it. So the link goes to the lake's drawer with the hazard form open, and the Post
 * waits in the store meanwhile; the new pin comes back as a D55 bundle candidate on its own,
 * through the same window query the prompt already makes.
 */
export function HazardsPanel({
  report,
  body,
  dispatch,
  setReport,
  gaps,
  editing,
  timeZone,
}: SectionProps) {
  const sheet = report.sheet;
  const [end] = selectedValues(sheet, 'endTime');
  const me = useQuery(api.profiles.current, {});

  // A server activity's points, when one is linked (an imported track, A10-4's GPX door).
  const mine = useQuery(api.gpsActivities.listMine, report.activityId !== undefined ? {} : 'skip');
  const track = useMemo<PassedTrackPoint[]>(() => {
    if (report.activityId === undefined) return [];
    const activity = mine?.find((a) => a.activityId === report.activityId);
    const path = activity?.path;
    if (path?.type !== 'LineString') return [];
    const start = activity?.startTime ?? 0;
    return (path.coordinates as [number, number][]).map(([lng, lat]) => ({
      lat,
      lng,
      timestamp: start,
    }));
  }, [report.activityId, mine]);

  // Never ask about the author's own pins — bundling is their door (D55). Nothing is offered until
  // the viewer is known: a list that briefly included their own hazards would ask them to confirm
  // a pin they drew, and a tick-through that reshuffles a beat later is worse than one that waits.
  const myId = me?._id;
  const others = useMemo(
    () =>
      me === undefined
        ? []
        : (body?.hazards ?? []).filter((h) => myId === undefined || h.createdByUserId !== myId),
    [body?.hazards, me, myId],
  );
  const passed = useMemo<PassedHazard[]>(
    () => (track.length > 0 ? passedHazards(track, others) : []),
    [track, others],
  );
  const putIn = body?.putIns.find((p) => p.id === sheet.scalars.putInId);
  const spot = sheet.scalars.point;
  const bay = useNearBay(body);
  const anchor: NearPlace | undefined = spot ?? putIn?.coord ?? bay ?? body?.frame?.origin;
  // A launch that's chosen puts the spot where it is.
  const atLaunch =
    putIn !== undefined &&
    (spot === undefined || (spot.lat === putIn.coord.lat && spot.lng === putIn.coord.lng));
  const from: OfferedFrom = atLaunch
    ? { is: 'launch', ...(putIn.name !== UNNAMED_LAUNCH ? { name: putIn.name } : {}) }
    : spot !== undefined
      ? { is: 'spot' }
      : bay !== undefined
        ? { is: 'bay', name: bay.name }
        : { is: 'middle' };
  // One they said a sighting of theirs is, too: it goes with the report as *still there*.
  const answers = useMemo(() => hazardAnswers(sheet), [sheet]);
  // An edit sets out from what the report said when it was posted, until it's answered again here.
  const mode = useSheet()?.mode;
  const posted = useQuery(
    api.hazardAnswers.inReport,
    useSignedInArgs(editing && mode?.kind === 'edit' ? { reportId: mode.reportId } : 'skip'),
  );
  const given = useMemo(
    (): Record<string, HazardVerdict> =>
      // One answered about again elsewhere since is an earlier answer here, and not this report's.
      Object.fromEntries(
        (posted ?? []).filter((h) => h.againAt === undefined).map((h) => [h.id, h.verdict]),
      ),
    [posted],
  );
  const verdicts = useMemo(
    (): Record<string, PassedVerdict | HazardVerdict> => ({ ...given, ...answers }),
    [given, answers],
  );
  const up = (body?.hazards ?? []).map((h) => h.id);
  // What they've said of these before, given anywhere: an answer here is instead of that one.
  const earlier = useEarlierAnswers(up);
  const own = useReportHazards(report, editing);
  const gone = useTakenBackSightings();
  const waiting =
    me === undefined ||
    body?.loading === true ||
    own.loading ||
    // Their track says which of these they went past.
    (report.activityId !== undefined && mine === undefined) ||
    // And what the report says already isn't an earlier answer, nor one to take back.
    (editing && mode?.kind === 'edit' && posted === undefined) ||
    others.some((h) => !earlier.has(h.id));
  const listed = useOfferedHazards(`${report.id}:${report.idempotencyKey}:${body?.waterBodyId}`, {
    ready: !waiting,
    open: !sheet.collapsed.hazards,
    up,
    // One that goes up from now on comes in with what they've said of it, once that's known.
    hazards: others.filter((h) => earlier.has(h.id)),
    passed: passed.map((p) => p.hazardId),
    // One answered for from its own question (*Confirm that one*) is shown with its answer, however far off
    // it is, and theirs or not: an answer that goes with the report is never out of sight.
    answered: Object.keys(verdicts),
    near: anchor,
    from,
  });
  const offered = listed.rows.flatMap((id) => {
    const hazard = body?.hazards.find((h) => h.id === id);
    return hazard ? [{ hazard, passed: passed.find((p) => p.hazardId === id) }] : [];
  });

  // Two of a kind read the same, so each says where it is and is shown on the map, beside or over.
  const { look } = useConsoleMode();
  const units = useUnits();
  const told = useMemo(() => tellSheetHazards(body, units), [body, units]);
  const now = Date.now();

  const bundle = bundledIds(report);
  const onCandidates = useCallback(
    (ids: string[]) =>
      setReport(
        (r) => {
          // The same set again is no change at all — returned as is, so the store sees nothing
          // (no write, no persist, no re-render).
          if (sameIds(r.bundleCandidateIds, ids)) return r;
          const applySaved =
            r.savedHazardRefs !== undefined && r.bundleCandidateIds.length === 0 && ids.length > 0;
          return {
            ...r,
            bundleCandidateIds: ids,
            ...(applySaved
              ? { unbundledHazardIds: optOutsFromSavedRefs(ids, r.savedHazardRefs ?? []) }
              : {}),
          };
        },
        // The candidates arriving is the prompt's doing, not an edit.
        { quiet: true },
      ),
    [setReport],
  );

  const unfinished = useUnfinishedHazard(body?.waterBodyId);
  const list = useRef<HTMLDivElement>(null);
  const aimedElsewhere = useAimedElsewhere(list, { rows: true });
  const showTheRest = () => {
    const had = list.current?.querySelectorAll('fieldset').length ?? 0;
    flushSync(listed.showTheRest);
    // The button has gone, so the keyboard goes on from the first of what it brought.
    list.current?.querySelectorAll<HTMLElement>('fieldset')[had]?.focus({ preventScroll: true });
  };

  const said = {
    ...sheet,
    scalars: {
      ...sheet.scalars,
      passedVerdicts: { ...passable(given), ...sheet.scalars.passedVerdicts },
    },
  };
  const summaryBase = sectionSummary(said, 'hazards', timeZone);
  const summary = [summaryBase, bundle.length > 0 ? `${bundle.length} of yours` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <SheetPanel
      label="Hazards"
      summary={summary}
      collapsed={sheet.collapsed.hazards}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'hazards', collapsed: !sheet.collapsed.hazards })
      }
      gap={gaps.has('hazards')}
      unfinished={unfinished !== null ? 'One not posted yet' : undefined}
    >
      <SheetHazards own={own} body={body} editing={editing} setReport={setReport} />
      {body ? (
        // One element with the note or without it: the form opened from the button is the button's,
        // and the note comes up behind it with the first thing they fill in.
        <div
          data-slot={unfinished !== null ? 'unfinished-hazard' : undefined}
          className={cn(
            'flex flex-col gap-(--space-3)',
            unfinished !== null &&
              'border border-warn-line border-solid bg-warn-wash p-(--space-3)',
          )}
        >
          {unfinished !== null ? (
            <p className="m-0 text-assist leading-body text-fg1 [text-wrap:pretty]">
              <strong className="font-semibold">{unfinished.label}</strong>: you started this one
              and haven’t posted it.{' '}
              {editing ? 'Saving won’t post it.' : 'It won’t go up with this report.'}
            </p>
          ) : null}
          <ReportHazardButton
            waterBodyId={body.waterBodyId}
            reportId={report.id}
            resume={unfinished !== null}
          />
        </div>
      ) : null}
      {offered.length > 0 ? (
        <div
          ref={list}
          data-slot="offered-hazards"
          {...aimedElsewhere}
          className="flex flex-col gap-2.5"
        >
          <SubLabel tip="Only what you answer is sent. Not answering is not a vote.">
            {offered.every((o) => o.passed) ? 'You skated past these' : 'Did you see any of these?'}
          </SubLabel>
          {listed.order !== undefined ? (
            <p data-slot="offered-order" className="m-0 text-assist text-fg2 [text-wrap:pretty]">
              {offeredOrderWords(listed.order, anchor)}
            </p>
          ) : null}
          {offered.map(({ hazard, passed: p }) => {
            const verdict = verdicts[hazard.id];
            const one = told.get(hazard.id);
            const called = one?.called ?? hazardTypeLabel(hazard.type);
            // This report's own answer isn't an earlier one.
            const before = given[hazard.id] === undefined ? earlier.get(hazard.id) : undefined;
            return (
              <fieldset
                key={hazard.id}
                data-hazard={hazard.id}
                aria-label={called}
                tabIndex={-1}
                className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0 outline-none focus-visible:shadow-focus"
              >
                <div className="flex items-start justify-between gap-(--space-3)">
                  <p className="font-semibold text-foreground text-sm">
                    {hazardTypeLabel(hazard.type)}
                    {hazardTags(hazard).map((tag) => (
                      <Badge key={tag} variant="outline" className="ml-(--space-1_5)">
                        {tag}
                      </Badge>
                    ))}
                    <span className="block font-normal text-assist text-fg2 [text-wrap:pretty]">
                      {hazardDetailLine(
                        one,
                        hazard.seen ? hazardSentence(hazard.seen, now) : undefined,
                      )}
                    </span>
                  </p>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <MapButton
                      size="xs"
                      className="self-auto"
                      data-attr="hazard-on-map"
                      aria-label={`See on map: ${called}`}
                      onClick={() => look(hazard.id, hazardTypeLabel(hazard.type))}
                    >
                      See on map
                    </MapButton>
                    {/* What their track says of it: its line is there before the track is, and no wider than
                        the button, so that the words coming in, or going, move no row. */}
                    <span
                      data-slot="track-says"
                      className="h-4 w-0 min-w-full whitespace-nowrap text-right text-fg2 text-xs"
                    >
                      {p === undefined
                        ? null
                        : p.how === 'entered'
                          ? 'you were in it'
                          : p.how === 'crossed'
                            ? 'you crossed it'
                            : howFarOff(p.nearestMeters, units)}
                    </span>
                  </div>
                </div>
                {before ? (
                  <p data-slot="earlier-answer" className="m-0 text-assist text-fg2">
                    {earlierAnswerLine(before.verdict, hazard.type, dayInSentence(before.at, now))}
                  </p>
                ) : null}
                <div {...{ [STAYS_PUT]: '' }} className="flex flex-wrap gap-1.5">
                  {/* One the posted report gave can be changed, but saying they didn't look wouldn't undo it. */}
                  {PASSED_VERDICTS.filter(
                    (v) => v !== 'didnt_look' || given[hazard.id] === undefined,
                  ).map((v) => (
                    <SheetChip
                      key={v}
                      compact
                      label={passedVerdictLabel(v, hazard.type)}
                      {...(verdict === v ? { tier: 'solid' as const } : {})}
                      onClick={() =>
                        // What the report says already isn't taken back by not saying it again.
                        verdict !== v || answers[hazard.id] === undefined
                          ? dispatch({ type: 'answerPassed', hazardId: hazard.id, verdict: v })
                          : dispatch({ type: 'unanswerPassed', hazardId: hazard.id })
                      }
                    />
                  ))}
                </div>
                {/* Under them, so that an answer moves none of what it was pressed among. */}
                {verdict !== undefined ? (
                  <p data-slot="answer-given" className="m-0 text-assist text-fg2">
                    {givenAnswerNote(verdict, {
                      editing,
                      posted: answers[hazard.id] === undefined,
                    })}
                  </p>
                ) : null}
              </fieldset>
            );
          })}
        </div>
      ) : waiting && (me === undefined ? (body?.hazards ?? []) : others).length > 0 ? (
        // There are some, and on a slow connection a report could be posted before they're asked about.
        <SheetHint>Looking up the hazards here…</SheetHint>
      ) : body && body.hazards.length === 0 && body.loading !== true ? (
        // An empty list is where silence would read as an all-clear (D3): the shared sentence says
        // what it means — nobody has reported one — and what it doesn't.
        <SheetHint>{NO_KNOWN_HAZARDS}</SheetHint>
      ) : null}
      {/* Outside the list, so a second press on it lands on none of the rows it brings in. */}
      {offered.length > 0 && listed.more > 0 ? (
        <Button
          size="sm"
          data-attr="show-other-hazards"
          className="self-start"
          onClick={showTheRest}
        >
          {theRestWords(listed.more)}
        </Button>
      ) : null}
      {/* Under them: it comes and goes with the time they give, and each time it's changed. */}
      {body && !editing && end !== undefined ? (
        <HazardBundlePrompt
          waterBodyId={body.waterBodyId}
          skateEndTime={end.ms}
          {...(sheet.scalars.skateStartTime !== undefined
            ? { skateStartTime: sheet.scalars.skateStartTime }
            : {})}
          selectedIds={bundle}
          onToggle={(hazardId, checked) =>
            setReport((r) => ({
              ...r,
              unbundledHazardIds: toggleBundleOptOut(r.unbundledHazardIds, hazardId, checked),
            }))
          }
          onCandidates={onCandidates}
          place={body}
          told={told}
          onLook={look}
        />
      ) : null}
      {/* Last, as the prompt is: it's looked up, and nothing that comes in later moves what's over it. */}
      {[...gone].some((key) => key !== null && drawnHazardOf(key) !== undefined) ? (
        <SheetHint>{TAKEN_BACK_SIGHTING_HINT}</SheetHint>
      ) : null}
    </SheetPanel>
  );
}

/** The answers the sheet has a chip for: *never there* is given on the hazard's own page alone. */
const passable = (given: Readonly<Record<string, HazardVerdict>>) =>
  Object.fromEntries(
    Object.entries(given).filter(
      (entry): entry is [string, Exclude<HazardVerdict, 'never_existed'>] =>
        entry[1] !== 'never_existed',
    ),
  );

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
