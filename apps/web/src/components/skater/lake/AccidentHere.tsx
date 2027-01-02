import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { ACCIDENT_READ, accidentHereLine } from '@skating/core';
import { useConvexAuth, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useMemo } from 'react';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { ACCIDENT_LINK, AccidentLine } from '../accident/AccidentLine';
import { panelTriggerProps } from '../panels/panelNavigation';
import type { HeaderLink } from './LakeHeader';

/** The newest accident on this lake while it's still news, as `accidents.forBody` answers. */
export type AccidentHereData = NonNullable<FunctionReturnType<typeof api.accidents.forBody>>;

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

/**
 * The accident this page tells of: `null` with none, and `undefined` until that's known. Nobody signed out is told of
 * one (B07), so for them it's none, and nothing waits for it.
 */
export function useAccidentHere(waterBodyId: string): AccidentHereData | null | undefined {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const accident = useQuery(
    api.accidents.forBody,
    useSignedInArgs({ waterBodyId: waterBodyId as Id<'waterBodies'> }),
  );
  return isAuthenticated || isLoading ? accident : null;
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
