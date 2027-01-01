import type { api } from '@skating/convex/api';
import { ACCESS_REASON_LABELS, type AccessReason } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

type ReportAccess = NonNullable<FunctionReturnType<typeof api.accessAlerts.forReport>>;

/** A launch or lot, and what a report's author found there: "Icy lot · Snowed in". */
export interface AccessFound {
  place: string;
  found: string;
}

/**
 * The lot they parked at, when they said nothing of how it was. Just that they parked there: a lot
 * with nothing said of it isn't one with nothing wrong (D3). One with no name is told by
 * where it is (`lotSpot`), as it was when they picked it.
 */
export function parkedLine(
  view: Pick<ReportAccess, 'parkedAt'>,
  spot: string | null = null,
): string | null {
  if (view.parkedAt === undefined) return null;
  const { name } = view.parkedAt;
  if (name === null && spot !== null) return `Parked at the lot ${spot}`;
  return `Parked at ${name ?? 'one of the lake’s lots'}`;
}

/** The launch they got on at, by its name. */
export function gotOnLine(view: Pick<ReportAccess, 'gotOnAt'>): string | null {
  if (view.gotOnAt === undefined) return null;
  return `Got on at ${view.gotOnAt.name ?? 'one of the lake’s launches'}`;
}

/** Said to staff when the skater keeps this off their report. The author has their own words for it (`ACCESS_KEPT_BACK`). */
export function hiddenAccessLine(
  view: Pick<ReportAccess, 'hidden'>,
  isOwn: boolean,
): string | null {
  if (view.hidden !== true || isOwn) return null;
  return 'The skater keeps this off their report. Only staff see it.';
}

/** A report's conditions in words, by place (`accessAlerts.forReport`). */
export function accessFound(view: Pick<ReportAccess, 'places'>): AccessFound[] {
  return view.places.map(({ name, reasons }) => ({
    place: name,
    found: reasons
      .map((reason) => ACCESS_REASON_LABELS[reason as AccessReason] ?? 'Access problem')
      .join(' · '),
  }));
}
