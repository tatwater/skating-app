import type { api } from '@skating/convex/api';
import { ACCESS_REASON_LABELS, type AccessReason } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

type ReportAccess = NonNullable<FunctionReturnType<typeof api.accessAlerts.forReport>>;

/** A launch or lot, and what a report's author found there: "Icy lot · Snowed in". */
export interface AccessFound {
  place: string;
  found: string;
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
