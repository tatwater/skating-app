/**
 * The report sheet's own small rules, pure (B03 §5): what a refused *Post* marks, what the meter
 * shows, how a lake is set and removed, and what the status line says. The Post model itself is
 * core's (`postSheet`); this is only the web sheet's reading of it.
 */

import {
  addLake,
  type DraftPhoto,
  type MinimumSetTerm,
  type Mint,
  openReport,
  type PostSheet,
  type ReportRefusal,
  type ReportSheetState,
  removeReport,
  reportsInTimeOrder,
  SHEET_SECTION_COUNT,
  SHEET_SECTIONS,
  type SheetReport,
  type SheetSection,
  sectionFilled,
  sheetReducer,
  unplacedByTheApp,
  updateReport,
} from '@skating/core';
import { withSpot } from '@/lib/accidentSpot';

/** The questions the sheet keeps open by default (5.1): how it was, and what you saw. */
export const OPEN_BY_DEFAULT: ReadonlySet<SheetSection> = new Set(['howWasIt', 'iceAndSurface']);

/**
 * The board's default fold: core opens every section; the web sheet keeps the minimum-set questions
 * open and folds the rest to a line each. Only a sheet nothing has folded yet is folded — once the
 * author (or this) has folded anything, their choice stands. `null` when there is nothing to do.
 */
export function defaultFold(sheet: ReportSheetState): ReportSheetState | null {
  if (SHEET_SECTIONS.some((s) => sheet.collapsed[s])) return null;
  return {
    ...sheet,
    collapsed: Object.fromEntries(
      SHEET_SECTIONS.map((s) => [s, !OPEN_BY_DEFAULT.has(s)]),
    ) as ReportSheetState['collapsed'],
  };
}

/** Open the sections a refusal marks, so the author lands on what is needed. */
export function openGaps(
  sheet: ReportSheetState,
  gaps: ReadonlySet<SheetSection>,
): ReportSheetState {
  if (![...gaps].some((s) => sheet.collapsed[s])) return sheet;
  return {
    ...sheet,
    collapsed: { ...sheet.collapsed, ...Object.fromEntries([...gaps].map((s) => [s, false])) },
  };
}

/** Which section a minimum-set term points at, for the *needed* mark (D189). */
export const TERM_SECTION: Record<MinimumSetTerm, SheetSection | null> = {
  body: null,
  endTime: 'endTime',
  // The accident section sits outside the sheet's counted ones (D503).
  accidentWho: null,
  howWasIt: 'howWasIt',
  observation: 'iceAndSurface',
};

/** The sections a refusal marks on one Report. */
export function gapsFor(refusals: readonly ReportRefusal[], reportId: string): Set<SheetSection> {
  const set = new Set<SheetSection>();
  for (const r of refusals) {
    if (r.reportId !== reportId) continue;
    for (const term of r.gaps) {
      const section = TERM_SECTION[term];
      if (section !== null) set.add(section);
    }
  }
  return set;
}

/** The sections a refused *Post* opens on one Report: the marked ones, and one with something to put right. */
export function sectionsToOpen(
  refusals: readonly ReportRefusal[],
  reportId: string,
): Set<SheetSection> {
  const set = gapsFor(refusals, reportId);
  for (const r of refusals)
    if (r.reportId === reportId && r.section !== undefined) set.add(r.section);
  return set;
}

/**
 * What a refused *Post* said that still holds, as it stands now: each Report's refusal while it wants
 * one of the same things, in today's words, and nothing the *Post* never brought up. `standing` is
 * what a *Post* would be refused for now (`postRefusals`).
 */
export function stillRefused(
  said: readonly ReportRefusal[],
  standing: readonly ReportRefusal[],
): ReportRefusal[] {
  return standing.filter((now) =>
    said.some(
      (was) =>
        was.reportId === now.reportId &&
        (was.gaps.length === 0
          ? now.gaps.length === 0 && was.section === now.section
          : was.gaps.some((term) => now.gaps.includes(term))),
    ),
  );
}

/** Does a refusal need to know who went in (D503)? Its section isn't one of the counted ones. */
export function needsAccidentWho(refusals: readonly ReportRefusal[], reportId: string): boolean {
  return refusals.some((r) => r.reportId === reportId && r.gaps.includes('accidentWho'));
}

/** `report_sheet_refused`'s count: every gap term across the Post, or one for a refusal with none. */
export function missingCount(refusals: readonly ReportRefusal[]): number {
  return refusals.reduce((n, r) => n + Math.max(r.gaps.length, 1), 0);
}

/** The foot's line for a refusal: the first one, naming its lake when the Post has several. */
export function refusalMessage(refusals: readonly ReportRefusal[], reportCount: number): string {
  const first = refusals[0];
  if (first === undefined) return '';
  return first.bodyName !== undefined && reportCount > 1
    ? `${first.bodyName}: ${first.message}`
    : first.message;
}

/**
 * The tab's meter (5.1, 5.23): ten cells, the answered ones lit, then — while a refused *Post* says
 * so — the ones it still needs in amber. It counts; it never says "ready" (D3).
 */
export function meterCells(answered: number, needed: number): Array<'on' | 'need' | 'off'> {
  const on = Math.min(Math.max(answered, 0), SHEET_SECTION_COUNT);
  const need = Math.min(Math.max(needed, 0), SHEET_SECTION_COUNT - on);
  return Array.from({ length: SHEET_SECTION_COUNT }, (_, i) =>
    i < on ? 'on' : i < on + need ? 'need' : 'off',
  );
}

export function meterLabel(answered: number): string {
  return `${answered} of ${SHEET_SECTION_COUNT} questions answered`;
}

/**
 * A Report's photos with no placement: a pin is only ever vouched for by the lake it was made on
 * (D42), so when the lake goes or changes the pins go with it and the author places again. Each is
 * marked as the app's doing (`unplacedByTheApp`), so a return to the lake it was on can place it
 * again; one the author had taken off stays off.
 */
export function unplaced(photos: readonly DraftPhoto[]): DraftPhoto[] {
  return photos.map(unplacedByTheApp);
}

/**
 * A lake picked for a Report (Which lake?): through the reducer, so another lake's ghosts go — and a
 * different lake un-places the Report's photos, so a pin made on the last one never posts on this one.
 */
export function setReportBody(
  post: PostSheet,
  reportId: string,
  picked: { waterBodyId: string; name: string },
): PostSheet {
  return updateReport(post, reportId, (r) => {
    const same = r.sheet.waterBodyId === picked.waterBodyId;
    return {
      // Where someone went through was on the other lake too (D503).
      ...(same ? r : withSpot(r, undefined)),
      bodyName: picked.name,
      sheet: sheetReducer(r.sheet, { type: 'setBody', waterBodyId: picked.waterBodyId }),
      coord: undefined,
      photos: same ? r.photos : unplaced(r.photos),
    };
  });
}

/**
 * Is the Report on the lake its track is on? Then the lake isn't a choice, and it isn't changed: only
 * the Report as a whole can be taken off a Post. A track on no lake we know leaves the lake to be
 * picked, and picked again.
 */
export function lakeIsTracks(report: SheetReport): boolean {
  return report.trackBodyId !== undefined && report.trackBodyId === report.sheet.waterBodyId;
}

/** The lakes a Post is about, by name, in the order its tabs have them. */
export function lakesOf(post: PostSheet): string[] {
  const names = new Map<string, string>();
  for (const { sheet, bodyName } of reportsInTimeOrder(post)) {
    if (sheet.waterBodyId !== undefined) names.set(sheet.waterBodyId, bodyName ?? 'another lake');
  }
  return [...names.values()];
}

/** The Report a Post has on this lake: the latest visit, when there are several. */
export function reportOnLake(post: PostSheet, waterBodyId: string): SheetReport | undefined {
  return reportsInTimeOrder(post)
    .filter((r) => r.sheet.waterBodyId === waterBodyId)
    .at(-1);
}

/**
 * Put a lake on a Post being written. A Report still waiting for its lake takes it, with whatever it
 * says already; else the lake is another stop, beside the ones there.
 */
export function withLake(
  post: PostSheet,
  lake: { waterBodyId: string; name: string },
  now: number,
  mint: Mint,
): PostSheet {
  const waiting = post.reports.find(
    (r) => r.sheet.waterBodyId === undefined && r.coord === undefined,
  );
  return waiting !== undefined
    ? setReportBody(post, waiting.id, lake)
    : addLake(post, { waterBodyId: lake.waterBodyId, bodyName: lake.name }, now, mint);
}

/**
 * Take an id that is no lake's off the Reports on it (a mistyped address, kept in a draft): back to
 * *Which lake?*, with everything the author said about the day still there for the lake they pick.
 */
export function withoutNoLake(post: PostSheet, waterBodyId: string): PostSheet {
  if (!post.reports.some((r) => r.sheet.waterBodyId === waterBodyId)) return post;
  return {
    ...post,
    reports: post.reports.map((r) => {
      if (r.sheet.waterBodyId !== waterBodyId) return r;
      const { bodyName: _name, coord: _coord, ...report } = withSpot(r, undefined);
      const { waterBodyId: _id, ...sheet } = report.sheet;
      return { ...report, sheet, photos: unplaced(report.photos) };
    }),
  };
}

/**
 * Remove a lake (5.4.1): its answers go with it; the Post's words and photos stay. With other lakes
 * the Report goes and its photos wait in the Post's pool, un-placed, for the day (or the author) to
 * put them on another; as the only one it starts over on *Which lake?*, keeping its photos, un-placed.
 */
export function removeLake(post: PostSheet, reportId: string, now: number, mint: Mint): PostSheet {
  const report = post.reports.find((r) => r.id === reportId);
  if (report === undefined) return post;
  if (post.reports.length > 1) {
    const without = removeReport(post, reportId);
    if (report.photos.length === 0) return without;
    return { ...without, photos: [...(post.photos ?? []), ...unplaced(report.photos)] };
  }
  const showPutIn = report.sheet.scalars.showPutIn;
  const fresh = openReport({ ...(showPutIn !== undefined ? { showPutIn } : {}) }, now, mint);
  // The photos stay, but not their pins: the fresh Report has no lake for them to be on.
  return { ...post, reports: [{ ...fresh, photos: unplaced(report.photos) }], dirty: true };
}

/** Has the Report an answer that goes with its lake? Its photos and the Post's words are no lake's. */
function answered(report: SheetReport): boolean {
  const { sheet } = report;
  return (
    SHEET_SECTIONS.some((s) => s !== 'photos' && s !== 'writing' && sectionFilled(sheet, s)) ||
    sheet.scalars.accident !== undefined ||
    sheet.typedThickness !== undefined
  );
}

/** What goes with a lake taken off the Post (`removeLake`), and what stays. As the only one it's a change. */
export function lakeRemovalWords(post: PostSheet, report: SheetReport): string {
  const only = post.reports.length === 1;
  const photos = report.photos.length > 0;
  const answers = 'how it was, the ice, when, where you got on, and the hazards you answered. ';
  return [
    only ? 'You’ll start again on the lake you pick. ' : '',
    !answered(report)
      ? ''
      : only
        ? `The answers for ${report.bodyName ?? 'this one'} go: ${answers}`
        : `Its answers go with it: ${answers}`,
    report.activityId !== undefined ? 'Its GPS track leaves this post too. ' : '',
    'Your words stay.',
    photos && !only
      ? ' Its photos stay in this post: one taken during another lake’s visit moves there, and the rest wait for you to put them on a lake or leave them out before you post.'
      : photos
        ? ' Its photos stay, for the lake you pick next.'
        : only && (post.photos ?? []).length > 0
          ? ' Your photos stay.'
          : '',
  ].join('');
}

/**
 * The status line at the sheet's top right (5.1, 5.25–5.27). `short` is what a phone's one row has
 * room for; `null` where the title beside it already says it.
 */
export interface SavedState {
  tone: 'hollow' | 'solid' | 'warn';
  text: string;
  short: string | null;
}

export function savedState(input: {
  editing: boolean;
  persistedAt: number | null;
  online: boolean;
  now: number;
}): SavedState {
  if (input.editing) return { tone: 'hollow', text: 'Editing the published report', short: null };
  if (input.persistedAt === null)
    return { tone: 'hollow', text: 'Not saved yet', short: 'Not saved yet' };
  if (!input.online) {
    return { tone: 'warn', text: 'Offline · saved on this device', short: 'Offline' };
  }
  return {
    tone: 'solid',
    text: `Saved on this device · ${ago(input.persistedAt, input.now)}`,
    short: 'Saved',
  };
}

export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 30) return 'just now';
  if (s < 90) return '1 min ago';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h === 1 ? '1 hr ago' : `${h} hr ago`;
}
