import { api } from '@skating/convex/api';
import {
  bundledIds,
  describeSighting,
  duplicateNudge,
  hazardTypeLabel,
  type LocatedSighting,
  lakeAxis,
  landmarkPointsOf,
  type ReportSheetState,
  type SheetAction,
  type SheetReport,
  selectedValues,
  sheetSightingKey,
  sightingsMakePins,
} from '@skating/core';
import { type RequestForQueries, useQueries } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useMemo } from 'react';
import { useSignedInQueries } from '@/lib/signedInArgs';
import { useHeldRead } from '@/lib/useHeldRead';
import { dayInSentence } from '../panels/panelTime';
import { useConsoleMode } from './ConsoleMode';
import { MapButton } from './MapButton';
import { SheetChip } from './SheetChip';
import { SheetHint } from './SheetPanel';
import type { SheetBody, SheetHazard } from './useSheetBody';

/** What each answer does, said under it; the first is what happens if they answer nothing. */
export const SAME_HAZARD_WORDS = {
  ask: 'Is that the one you mean?',
  yes: 'Yes, that one',
  no: 'No, a different one',
  unanswered: 'If you’re not sure, skip this. Yours goes on the map as its own hazard.',
  same: 'Your report will say it’s still there.',
  different: 'Yours goes on the map as its own hazard.',
} as const;

/** A sighting on the sheet, and the hazard already on the map that it lies on. */
export interface SameHazardQuestion {
  sighting: string;
  /** What they said, to tell two questions apart. */
  said: string;
  hazard: Pick<SheetHazard, 'id' | 'type' | 'firstReportedAt'>;
}

/**
 * **"Is that the one you mean?"**, for each sighting in this report that lies on a hazard already on the
 * map. What someone says here is never taken as word of another skater's hazard unless they say it is:
 * *yes* is their "still there" about that one, and anything else puts theirs on the map as its own.
 */
export function SameHazard({
  report,
  body,
  dispatch,
  editing,
}: {
  report: SheetReport;
  body: SheetBody | null;
  dispatch: (action: SheetAction) => void;
  editing: boolean;
}) {
  const questions = useSameHazardQuestions(report, body, editing);
  const { look } = useConsoleMode();
  return (
    <SameHazardView
      questions={questions}
      answers={report.sheet.scalars.sameAs ?? {}}
      onAnswer={(sighting, hazardId) => dispatch({ type: 'answerSame', sighting, hazardId })}
      now={Date.now()}
      onLook={({ id, type }) => look(id, hazardTypeLabel(type))}
    />
  );
}

/** As the map needs them and no more, so naming the spot isn't a new question to ask the server. */
function placesOf(sheet: ReportSheetState, body: SheetBody | null): LocatedSighting[] {
  const points = landmarkPointsOf(
    body ? { landmarks: body.landmarks.map((l) => ({ _id: l._id, point: l.point })) } : null,
  );
  return selectedValues(sheet, 'sightings')
    .filter((s) => sightingsMakePins([s], points))
    .map(({ type, where }) => {
      if (where?.point === undefined) return { type, ...(where ? { where } : {}) };
      const { name: _name, ...point } = where.point;
      return { type, where: { ...where, point } };
    });
}

type Asked = FunctionReturnType<typeof api.sightingMatches.toAskAbout>;

function useSameHazardQuestions(
  report: SheetReport,
  body: SheetBody | null,
  editing: boolean,
): SameHazardQuestion[] {
  const sightings = placesOf(report.sheet, body);
  const waterBodyId = sightings.length === 0 ? undefined : body?.waterBodyId;
  // By what they say, or each render would subscribe again.
  const asks = JSON.stringify({
    sightings,
    own: [...report.sheet.scalars.hazardIds, ...bundledIds(report)],
    ...(editing ? { posted: report.id } : {}),
  });
  const queries = useMemo(
    (): RequestForQueries =>
      waterBodyId === undefined
        ? {}
        : {
            asked: {
              query: api.sightingMatches.toAskAbout,
              args: { waterBodyId, ...JSON.parse(asks) },
            },
          },
    [waterBodyId, asks],
  );
  // With `useQueries`, whose errors are values: a question that couldn't be asked is one they weren't
  // asked, and theirs goes up as its own. It mustn't take the report down with it.
  const answer: Asked | Error | undefined = useQueries(useSignedInQueries(queries)).asked;
  const read = answer instanceof Error ? [] : answer;
  const bayNames = Object.fromEntries((body?.bays ?? []).map((b) => [b.id, b.name]));
  const axis = lakeAxis(body?.silhouette);
  const up = (id: string | null | undefined) => body?.hazards.find((h) => h.id === id);
  // Held while a new sighting is asked about, or each one added would take the questions away and back.
  const asked = new Map<string, string>(
    (useHeldRead(read, waterBodyId === undefined) ?? []).map((q) => [q.sighting, q.hazardId]),
  );
  return selectedValues(report.sheet, 'sightings').flatMap((s) => {
    const sighting = sheetSightingKey(s);
    if (sighting === null) return [];
    // The one they said it was, while it's up, though a closer one has gone up since: their word on it is
    // what the report sends.
    const hazard = up(report.sheet.scalars.sameAs?.[sighting]) ?? up(asked.get(sighting));
    return hazard === undefined
      ? []
      : [{ sighting, said: describeSighting(s, bayNames, axis), hazard }];
  });
}

export function SameHazardView({
  questions,
  answers,
  onAnswer,
  now,
  onLook,
}: {
  questions: readonly SameHazardQuestion[];
  /** By the sighting: the hazard they meant, `null` for a different one, absent for no answer. */
  answers: Readonly<Record<string, string | null>>;
  onAnswer: (sighting: string, hazardId: string | null) => void;
  now: number;
  onLook: (hazard: SameHazardQuestion['hazard']) => void;
}) {
  return questions.map(({ sighting, said, hazard }) => {
    const answer = answers[sighting];
    // An answer about another hazard, one since taken down, isn't an answer to this.
    const same = answer === hazard.id;
    const different = answer === null;
    return (
      <fieldset
        key={sighting}
        data-slot="same-hazard"
        aria-label={`${said}: ${SAME_HAZARD_WORDS.ask}`}
        className="m-0 flex min-w-0 flex-col gap-(--space-2) border border-line2 border-solid bg-panel p-(--space-3)"
      >
        <p className="m-0 text-assist leading-body text-fg1 [text-wrap:pretty]">
          {questions.length > 1 ? <strong className="font-semibold">{`${said}. `}</strong> : null}
          {duplicateNudge(hazard.type, {
            reportedAgo:
              hazard.firstReportedAt === undefined
                ? 'earlier'
                : dayInSentence(hazard.firstReportedAt, now),
          })}{' '}
          {SAME_HAZARD_WORDS.ask}
        </p>
        <div className="flex flex-wrap items-center gap-(--space-1_5)">
          <SheetChip
            compact
            label={SAME_HAZARD_WORDS.yes}
            {...(same ? { tier: 'solid' as const } : {})}
            onClick={() => onAnswer(sighting, hazard.id)}
          />
          <SheetChip
            compact
            label={SAME_HAZARD_WORDS.no}
            {...(different ? { tier: 'solid' as const } : {})}
            onClick={() => onAnswer(sighting, null)}
          />
          <MapButton
            size="xs"
            className="self-auto"
            data-attr="same-hazard-on-map"
            aria-label={`See on map: ${hazardTypeLabel(hazard.type)}`}
            onClick={() => onLook(hazard)}
          >
            See on map
          </MapButton>
        </div>
        <SheetHint>
          {same
            ? SAME_HAZARD_WORDS.same
            : different
              ? SAME_HAZARD_WORDS.different
              : SAME_HAZARD_WORDS.unanswered}
        </SheetHint>
      </fieldset>
    );
  });
}
