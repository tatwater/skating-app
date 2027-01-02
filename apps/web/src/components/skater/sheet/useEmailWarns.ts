import { api } from '@skating/convex/api';
import {
  type SheetReport,
  SIGHTING_HAZARD_TYPE,
  saidSame,
  selectedValues,
  sheetSightingKey,
  sheetThinIce,
  sightingsMakePins,
  type Where,
} from '@skating/core';
import { type RequestForQueries, useQueries } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useMemo } from 'react';
import { useSignedInQueries } from '@/lib/signedInArgs';
import { useHeldRead } from '@/lib/useHeldRead';

type Own = FunctionReturnType<typeof api.hazards.listOwn>;

/**
 * A place without a landmark picked by its name, which puts nothing on the map (D202). One that has moved
 * since does go up, and the report's page says so once it's posted.
 */
function withoutNamed({ point, ...rest }: Where): Where {
  return point === undefined || point.byName === true ? rest : { ...rest, point };
}

/** Does this report answer with thin ice at a place, which goes on the map as its author's mark (D210)? */
export function marksThinIce({ sheet }: SheetReport): boolean {
  // One they said is a hazard already up puts nothing new there, and that one may be somebody else's.
  const same = new Set(saidSame(sheet).map((s) => s.sighting));
  return selectedValues(sheet, 'sightings').some(
    (s) =>
      SIGHTING_HAZARD_TYPE[s.type] === 'thin_ice' &&
      s.where !== undefined &&
      sightingsMakePins([{ ...s, where: withoutNamed(s.where) }]) &&
      !same.has(sheetSightingKey(s) ?? ''),
  );
}

/**
 * Will the group's email warn of thin ice, as far as the sheet can tell before it's posted: a thin reading,
 * thin ice drawn on the map from here, or an answer that will put it there (D502, D718). A mark they put up
 * earlier that day, apart from the report, is only found once it's posted, and the report's page says then.
 */
export function useEmailWarns(
  reports: readonly SheetReport[],
  { offered, canPin }: { offered: boolean; canPin: boolean },
): boolean {
  const told = reports.some((r) => sheetThinIce(r.sheet) !== null || (canPin && marksThinIce(r)));
  // Each report's own: the server answers for as many as one report holds.
  const drawn = JSON.stringify(
    reports.map((r) => r.sheet.scalars.hazardIds).filter((ids) => ids.length > 0),
  );
  const skip = !offered || told || drawn === '[]';
  const queries = useMemo(
    (): RequestForQueries =>
      skip
        ? {}
        : Object.fromEntries(
            (JSON.parse(drawn) as string[][]).map((hazardIds, i) => [
              String(i),
              { query: api.hazards.listOwn, args: { hazardIds } },
            ]),
          ),
    [skip, drawn],
  );
  const answers: (Own | Error | undefined)[] = Object.values(
    useQueries(useSignedInQueries(queries)),
  );
  const thin = answers.some(
    (own) => own && !(own instanceof Error) && own.hazards.some((h) => h.type === 'thin_ice'),
  );
  // Held while another one drawn is read, or the note would blink out and back.
  const all = thin || answers.every((own) => own !== undefined) ? thin : undefined;
  const held = useHeldRead(all, skip);
  return told || (held ?? false);
}
