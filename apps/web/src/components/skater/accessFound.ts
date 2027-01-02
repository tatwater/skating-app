import type { api } from '@skating/convex/api';
import {
  ACCESS_AT_HIDDEN_SPOT,
  ACCESS_AT_HIDDEN_SPOT_STAFF,
  ACCESS_KEPT_BACK_STAFF,
  ACCESS_REASON_LABELS,
  type AccessReason,
  ONE_LOT,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

type ReportAccess = NonNullable<FunctionReturnType<typeof api.accessAlerts.forReport>>;

/** A launch or lot, and what a report's author found there: "Icy lot · Snowed in". */
export interface AccessFound {
  place: string;
  found: string;
  /** Who else sees it, where a moderator has hidden the place since. */
  onlySeenBy?: string;
}

/**
 * The lot they parked at, when they said nothing of how it was. Just that they parked there: a lot
 * with nothing said of it isn't one with nothing wrong (D3).
 */
export function parkedLine({ parkedAt }: Pick<ReportAccess, 'parkedAt'>): string | null {
  if (parkedAt === undefined) return null;
  if (parkedAt.name === ONE_LOT) return 'Parked at the parking lot';
  return `Parked at ${parkedAt.name ?? 'one of the lake’s lots'}`;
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
  return ACCESS_KEPT_BACK_STAFF;
}

/** A report's conditions in words, by place (`accessAlerts.forReport`). */
export function accessFound(view: Pick<ReportAccess, 'places'>, isOwn: boolean): AccessFound[] {
  return view.places.map(({ name, reasons, hidden }) => ({
    place: name,
    found: reasons
      .map((reason) => ACCESS_REASON_LABELS[reason as AccessReason] ?? 'Access problem')
      .join(' · '),
    ...(hidden ? { onlySeenBy: isOwn ? ACCESS_AT_HIDDEN_SPOT : ACCESS_AT_HIDDEN_SPOT_STAFF } : {}),
  }));
}
