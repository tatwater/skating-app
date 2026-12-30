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
 * with nothing said of it isn't one with nothing wrong (D3).
 */
export function parkedLine(view: Pick<ReportAccess, 'parkedAt'>): string | null {
  if (view.parkedAt === undefined) return null;
  return `Parked at ${view.parkedAt.name ?? 'one of the lake’s lots'}`;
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
