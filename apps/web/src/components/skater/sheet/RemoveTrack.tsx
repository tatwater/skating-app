import type { SheetReport } from '@skating/core';
import { useState } from 'react';
import { Button } from '@/components/kit/button';
import { getSheet, updateSheet, useSheetAttempt } from '@/lib/sheetStore';
import { LeaveQuestion } from './LeaveQuestion';
import { answersGiven, placesThatGo } from './offItsLake';
import { reportPinsOut } from './sheetHostModel';
import { useSheetContainer } from './sheetSlots';
import { reportWithoutTrack, tookItsLake, withoutTrack } from './trackRemoval';

/** Said where the lake is the track's: what stays on that lake's map whatever becomes of the report. */
export const pinsStayWords = (lake: string) =>
  `What you’ve already put on the map at ${lake} stays there, under your name. You can take a hazard back from its own page.`;

/**
 * *Remove track*, where *Add your GPS track* was: for the wrong file on a report. It asks first, and says
 * what goes with the track, since that isn't the same for a lake they picked and one the track brought.
 */
export function RemoveTrack({ report }: { report: SheetReport }) {
  const container = useSheetContainer();
  const attempt = useSheetAttempt();
  const [asking, setAsking] = useState(false);
  const itsLake = tookItsLake(report);
  const lake = report.bodyName ?? 'that lake';
  const remove = () => {
    setAsking(false);
    updateSheet((post) => withoutTrack(post, report.id, () => crypto.randomUUID()));
    if (getSheet()?.reports.find((r) => r.id === report.id)?.activityId !== undefined) return;
    // The button is gone with the track: on to what's offered in its place, once it's drawn.
    requestAnimationFrame(() =>
      (container ?? document)
        .querySelector<HTMLElement>(
          itsLake ? '[data-attr="which-lake-search"]' : '[data-attr="gpx-add-track"]',
        )
        ?.focus({ preventScroll: true }),
    );
  };
  return (
    <>
      <Button size="xs" data-attr="remove-track" onClick={() => setAsking(true)}>
        Remove track
      </Button>
      <LeaveQuestion
        open={asking}
        title="Remove this track?"
        leave="Remove track"
        keep="Keep it"
        container={container}
        onKeep={() => setAsking(false)}
        onLeave={remove}
      >
        <p className="m-0 text-row text-fg1">{removalWords(report)}</p>
        {itsLake && reportPinsOut(report, attempt) ? (
          <p className="m-0 mt-2 text-row text-fg1">{pinsStayWords(lake)}</p>
        ) : null}
      </LeaveQuestion>
    </>
  );
}

/** What goes, and what stays, for this Report's track: only what's there of each. */
export function removalWords(report: SheetReport): string {
  const times = report.sheet.fields.endTime.chips.some((c) => c.key === 'gps');
  const photos = report.photos.some((p) => p.placement === 'track' && p.placeOnMap);
  const also = [
    ...(times ? ['the times it filled in'] : []),
    ...(photos ? ['the places it gave your photos'] : []),
  ];
  const line = `Its line comes off the map${also.length > 0 ? `, along with ${also.join(' and ')}` : ''}.`;
  // What's theirs, with what the track gave already off.
  const left = reportWithoutTrack(report);
  const answers = answersGiven(left).length > 0;
  const places = placesThatGo(left);
  if (!tookItsLake(report))
    return `${line} The lake stays${answers || places !== null ? ', and so do your answers' : ''}.`;
  return [
    line,
    `It also picked ${report.bodyName ?? 'the lake'}, so you’ll choose the lake again.`,
    ...(places !== null ? [places] : []),
    ...(answers ? [places !== null ? 'The rest of your answers stay.' : 'Your answers stay.'] : []),
  ].join(' ');
}
