import { api } from '@skating/convex/api';
import {
  bundledIds,
  describeSighting,
  duplicateNudge,
  type HazardTold,
  hazardDetailLine,
  hazardTypeLabel,
  type LatLng,
  type LocatedSighting,
  lakeAxis,
  landmarkPointsOf,
  pickedPlace,
  type ReportSheetState,
  type SheetAction,
  type SheetReport,
  selectedValues,
  sheetSightingKey,
  sightingsMakePins,
  TAKE_BACK_WORDS,
  whichOfAlike,
} from '@skating/core';
import { type RequestForQueries, useQueries } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { type MouseEvent, type RefObject, useMemo, useRef, useState } from 'react';
import { useSignedInQueries } from '@/lib/signedInArgs';
import { useUnits } from '@/lib/units';
import { useHeldRead } from '@/lib/useHeldRead';
import { cn } from '@/lib/utils';
import { dayInSentence } from '../panels/panelTime';
import { useConsoleMode } from './ConsoleMode';
import { MapButton } from './MapButton';
import { SheetChip } from './SheetChip';
import { SheetHint } from './SheetPanel';
import { tellSheetHazards } from './tellSheetHazards';
import { useComesIntoView } from './useComesIntoView';
import type { SheetBody, SheetHazard } from './useSheetBody';

/** What each answer does, said under it; the first is what happens if they answer nothing. */
export const SAME_HAZARD_WORDS = {
  ask: 'Is that the one you mean?',
  yes: 'Yes, that one',
  no: 'No, a different one',
  unanswered: 'If you’re not sure, skip this. Yours goes on the map as its own hazard.',
  same: `Your report will say it’s still there. ${TAKE_BACK_WORDS}`,
  different: `Yours goes on the map as its own hazard. ${TAKE_BACK_WORDS}`,
} as const;

/** A sighting on the sheet, and the hazard already on the map that it lies on. */
export interface SameHazardQuestion {
  sighting: string;
  /** What they said and where, in words that are only this one's: "Still open, north end, the east one". */
  said: string;
  hazard: Pick<SheetHazard, 'id' | 'type' | 'seen'>;
  /** Which hazard it is among the lake's, and where. */
  told?: HazardTold;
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
  // A draft opened again, or this section, has its questions where they were left.
  const [before] = useState<ReadonlySet<string | null>>(
    () => new Set(selectedValues(report.sheet, 'sightings').map(sheetSightingKey)),
  );
  return (
    <SameHazardView
      questions={questions}
      before={before}
      answers={report.sheet.scalars.sameAs ?? {}}
      onAnswer={(sighting, hazardId) =>
        dispatch(
          hazardId === undefined
            ? { type: 'unanswerSame', sighting }
            : { type: 'answerSame', sighting, hazardId },
        )
      }
      now={Date.now()}
      onLook={({ id, type }) => look(id, hazardTypeLabel(type))}
    />
  );
}

/** As the map needs them and no more, so naming the spot, or words typed beside it, isn't a new question to ask the server. */
function placesOf(sheet: ReportSheetState, body: SheetBody | null): LocatedSighting[] {
  const points = landmarkPointsOf(
    body ? { landmarks: body.landmarks.map((l) => ({ _id: l._id, point: l.point })) } : null,
  );
  return selectedValues(sheet, 'sightings')
    .filter((s) => sightingsMakePins([s], points))
    .map(({ type, where: said }) => {
      const where = pickedPlace(said);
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
  const units = useUnits();
  const told = useMemo(() => tellSheetHazards(body, units), [body, units]);
  const seen = selectedValues(report.sheet, 'sightings').map((s) => ({
    s,
    words: describeSighting(s, bayNames, axis),
    coord: s.where?.point?.coord,
  }));
  // Two marked in one place are said the same: each says which of them it is.
  const saidOf = (one: (typeof seen)[number]) => {
    const alike = seen.filter(
      (each): each is typeof each & { coord: LatLng } =>
        each.words === one.words && each.coord !== undefined,
    );
    return one.coord === undefined || alike.length < 2
      ? one.words
      : `${one.words}, ${whichOfAlike(one as (typeof alike)[number], alike)}`;
  };
  return seen.flatMap((one) => {
    const sighting = sheetSightingKey(one.s);
    if (sighting === null) return [];
    // The one they said it was, while it's up, though a closer one has gone up since: their word on it is
    // what the report sends.
    const hazard = up(report.sheet.scalars.sameAs?.[sighting]) ?? up(asked.get(sighting));
    return hazard === undefined
      ? []
      : [
          {
            sighting,
            said: saidOf(one),
            hazard,
            ...(told.has(hazard.id) ? { told: told.get(hazard.id) as HazardTold } : {}),
          },
        ];
  });
}

const wordsOf = ({ said, hazard }: SameHazardQuestion, now: number) =>
  `${said}. ${duplicateNudge(hazard.type, {
    reportedAgo:
      hazard.seen === undefined ? 'earlier' : dayInSentence(hazard.seen.firstReportedAt, now),
  })} ${SAME_HAZARD_WORDS.ask}`;

const NONE: ReadonlySet<string | null> = new Set();

export function SameHazardView({
  questions,
  before = NONE,
  answers,
  onAnswer,
  now,
  onLook,
}: {
  questions: readonly SameHazardQuestion[];
  /** The sightings that were on the sheet when it came up: what's asked of those is nothing new. */
  before?: ReadonlySet<string | null>;
  /** By the sighting: the hazard they meant, `null` for a different one, absent for no answer. */
  answers: Readonly<Record<string, string | null>>;
  /** With no hazard and no `null`, the answer is taken back. */
  onAnswer: (sighting: string, hazardId: string | null | undefined) => void;
  now: number;
  onLook: (hazard: SameHazardQuestion['hazard']) => void;
}) {
  const came = useNewlyAsked(questions.filter(({ sighting }) => !before.has(sighting)));
  const waiting = questions.filter(
    (q) => came.includes(idOf(q)) && answers[q.sighting] === undefined,
  );
  const box = useRef<HTMLFieldSetElement>(null);
  const notYet = useComesIntoView(box, came.join() || null);
  return (
    <>
      {/* Always here, so that what it comes to say is read out. */}
      <p role="status" data-slot="same-hazard-asked" className="sr-only">
        {waiting.map((q) => wordsOf(q, now)).join(' ')}
      </p>
      {questions.map((question) => (
        <Question
          key={question.sighting}
          question={question}
          answer={answers[question.sighting]}
          onAnswer={onAnswer}
          now={now}
          onLook={onLook}
          {...(idOf(question) === came[0] ? { box } : {})}
          {...(came.includes(idOf(question)) ? { onClickCapture: notYet } : {})}
        />
      ))}
    </>
  );
}

const idOf = ({ sighting, hazard }: SameHazardQuestion) => `${sighting}:${hazard.id}`;

/** The questions that came up last, by {@link idOf}: more than one when one press brought them. */
function useNewlyAsked(questions: readonly SameHazardQuestion[]): readonly string[] {
  const [asked, setAsked] = useState<{ ids: readonly string[]; came: readonly string[] }>({
    ids: [],
    came: [],
  });
  const ids = questions.map(idOf);
  if (ids.join() === asked.ids.join()) return asked.came;
  const added = ids.filter((id) => !asked.ids.includes(id));
  const came = added.length > 0 ? added : asked.came.filter((id) => ids.includes(id));
  setAsked({ ids, came });
  return came;
}

function Question({
  question,
  answer,
  onAnswer,
  now,
  onLook,
  box,
  onClickCapture,
}: {
  question: SameHazardQuestion;
  answer: string | null | undefined;
  onAnswer: (sighting: string, hazardId: string | null | undefined) => void;
  now: number;
  onLook: (hazard: SameHazardQuestion['hazard']) => void;
  box?: RefObject<HTMLFieldSetElement | null>;
  onClickCapture?: (e: MouseEvent) => void;
}) {
  const { sighting, said, hazard, told } = question;
  // An answer about another hazard, one since taken down, isn't an answer to this.
  const same = answer === hazard.id;
  const different = answer === null;
  return (
    <fieldset
      ref={box}
      onClickCapture={onClickCapture}
      data-slot="same-hazard"
      aria-label={`${said}: ${SAME_HAZARD_WORDS.ask}`}
      className="m-0 flex min-w-0 flex-col gap-(--space-2) border border-line2 border-solid bg-panel p-(--space-3)"
    >
      <p className="m-0 text-assist leading-body text-fg1 [text-wrap:pretty]">
        <strong className="font-semibold">{`${said}. `}</strong>
        {wordsOf(question, now).slice(said.length + 2)}
      </p>
      {told?.where !== undefined || told?.drawn !== undefined ? (
        <p data-slot="same-hazard-which" className="m-0 text-assist text-fg2 [text-wrap:pretty]">
          {`The one on the map: ${hazardDetailLine(told)}`}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-(--space-1_5)">
        <SheetChip
          compact
          label={SAME_HAZARD_WORDS.yes}
          {...(same ? { tier: 'solid' as const } : {})}
          onClick={() => onAnswer(sighting, same ? undefined : hazard.id)}
        />
        <SheetChip
          compact
          label={SAME_HAZARD_WORDS.no}
          {...(different ? { tier: 'solid' as const } : {})}
          onClick={() => onAnswer(sighting, different ? undefined : null)}
        />
        <MapButton
          size="xs"
          className="self-auto"
          data-attr="same-hazard-on-map"
          aria-label={`See on map: ${told?.called ?? hazardTypeLabel(hazard.type)}`}
          onClick={() => onLook(hazard)}
        >
          See on map
        </MapButton>
      </div>
      {/* Room for the longest of them, so an answer moves nothing under it. */}
      <div className="grid *:[grid-area:1/1]">
        {(['unanswered', 'same', 'different'] as const).map((each) => {
          const on = each === (same ? 'same' : different ? 'different' : 'unanswered');
          return (
            <div key={each} className={cn(!on && 'invisible')} aria-hidden={!on}>
              <SheetHint>{SAME_HAZARD_WORDS[each]}</SheetHint>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
