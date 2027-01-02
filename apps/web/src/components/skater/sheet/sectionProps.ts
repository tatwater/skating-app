import type { SheetAction, SheetReport, SheetSection, TopQuestion } from '@skating/core';
import type { SheetBody } from './useSheetBody';

/**
 * `quiet` marks the sheet's own doing — a peer ghost offered, the pinned minute preselected —
 * which applies without making the sheet `dirty` and without disarming a Post waiting to resend:
 * only the author's hand makes a Post worth a leave prompt, or half of an edit.
 */
export interface DispatchOpts {
  quiet?: boolean;
}

/** What every panel of one Report is handed. Mirrors mobile's `SectionProps`. */
export interface SectionProps {
  report: SheetReport;
  body: SheetBody | null;
  /** Advance this Report's reducer. */
  dispatch: (action: SheetAction, opts?: DispatchOpts) => void;
  /** Change what rides beside the reducer (photos, the bundle choice). */
  setReport: (update: (report: SheetReport) => SheetReport, opts?: DispatchOpts) => void;
  /** The sections a *Post* attempt found wanting (D189), to mark. */
  gaps: ReadonlySet<SheetSection>;
  /** Which of the three at the top a *Post* attempt found wanting (D783). */
  topGaps?: ReadonlySet<TopQuestion>;
  /** Is this an edit of a published Report? A few affordances differ (no bundle, kept photos). */
  editing: boolean;
  /** An edit that doesn't know what was filed at the launch, so it leaves that alone (`SheetMode.access`). */
  accessKept?: boolean;
  /** In an edit, the line the report had about a spot placed by hand (`gettingOnNoteLeft`). */
  keptLine?: string | undefined;
  /** Whether what they mark can go on the map as a hazard (`profiles.canPostHazards`); absent, yes. */
  canPin?: boolean;
  timeZone: string;
  /** What this Report's photos say of when it ended (`endFromPhotos`). */
  photoEnd?: number | null | undefined;
}
