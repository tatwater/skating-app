import { ACCIDENT_READ, accidentHereLine } from '@skating/core';
import { useMemo } from 'react';
import { ACCIDENT_LINK, AccidentLine } from '../accident/AccidentLine';
import { panelTriggerProps } from '../panels/panelNavigation';
import type { HeaderLink } from './LakeHeader';
import { type AccidentHereData, useAccidentHere } from './useAccidentHere';

/**
 * A lake's line about a recent accident (D503), above the tabs with the weather alerts, for as long as
 * the strip on Latest would show it. Without one it draws nothing: never that nobody has gone in (D3).
 */
export function AccidentHereView({
  accident,
  now,
  link,
}: {
  accident: AccidentHereData;
  now: number;
  link: HeaderLink;
}) {
  return (
    <div
      data-slot="lake-accident"
      className="border-0 border-b border-solid border-line px-gutter py-(--space-4) max-md:px-(--space-5)"
    >
      <AccidentLine line={accidentHereLine(accident, accident.timeZone, now)}>
        <a
          href={link.href}
          onClick={link.onClick}
          data-attr="lake-accident-report"
          {...panelTriggerProps('report', accident.reportId)}
          className={ACCIDENT_LINK}
        >
          {ACCIDENT_READ}
        </a>
      </AccidentLine>
    </div>
  );
}

export function AccidentHere({
  waterBodyId,
  linkTo,
}: {
  waterBodyId: string;
  linkTo: (reportId: string) => HeaderLink;
}) {
  const now = useMemo(() => Date.now(), []);
  const accident = useAccidentHere(waterBodyId);
  if (accident === undefined || accident === null) return null;
  return <AccidentHereView accident={accident} now={now} link={linkTo(accident.reportId)} />;
}
