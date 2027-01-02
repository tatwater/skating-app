/**
 * The report sheet's own small rules, pure (B03 §5): what a refused *Post* marks, what the meter
 * shows, how a lake is set and removed, and what the status line says. The Post model itself is
 * core's (`postSheet`); this is only the web sheet's reading of it.
 */

import {
  addLake,
  type Mint,
  type PostSheet,
  type ReportRefusal,
  type ReportSheetState,
  removeReport,
  reportsInTimeOrder,
  SHEET_SECTION_COUNT,
  SHEET_SECTIONS,
  type SheetReport,
  type SheetSection,
  type SheetTerm,
  sheetReducer,
  sheetRefusals,
  sheetTermGaps,
  TOP_QUESTIONS,
  type TopQuestion,
  toReportInput,
  updateReport,
} from '@skating/core';
import { withSpot } from '@/lib/accidentSpot';
import { deviceZone } from './deviceZone';
import type { PickedLake } from './LakeNameSearch';
import { lakeChangeWords, reportRemovalWords, unplaced, withoutLake } from './offItsLake';
import { roomInPost } from './postLimit';

/** Why this sheet can't post yet. It asks for all three of the questions at its top (D783). */
export type SheetRefusal = ReportRefusal<SheetTerm>;

/** What the sheet has open by default (5.1): the three at the top, which never fold, and the ice. */
export const OPEN_BY_DEFAULT: ReadonlySet<SheetSection> = new Set([
  'observedFrom',
  'howWasIt',
  'iceAndSurface',
]);

/**
 * The board's default fold: core opens every section; the web sheet keeps those (`OPEN_BY_DEFAULT`)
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
export const TERM_SECTION: Record<SheetTerm, SheetSection | null> = {
  body: null,
  endTime: 'endTime',
  // The accident section sits outside the sheet's counted ones (D503).
  accidentWho: null,
  howWasIt: 'howWasIt',
  howSeen: 'observedFrom',
  quality: 'howWasIt',
  audience: 'howWasIt',
  observation: 'iceAndSurface',
};

/** The sections a refusal marks on one Report. */
export function gapsFor(refusals: readonly SheetRefusal[], reportId: string): Set<SheetSection> {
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

/** Which of the three at the top a refusal marks on one Report: two of them are one section's. */
export function topGapsFor(refusals: readonly SheetRefusal[], reportId: string): Set<TopQuestion> {
  const terms = refusals.flatMap((r) => (r.reportId === reportId ? r.gaps : []));
  return new Set(TOP_QUESTIONS.filter((question) => terms.includes(question)));
}

/** The sections a refused *Post* opens on one Report: the marked ones, and one with something to put right. */
export function sectionsToOpen(
  refusals: readonly SheetRefusal[],
  reportId: string,
): Set<SheetSection> {
  const set = gapsFor(refusals, reportId);
  for (const r of refusals)
    if (r.reportId === reportId) for (const section of r.sections ?? []) set.add(section);
  return set;
}

/**
 * What a refused *Post* said that still holds, as it stands now: each Report's refusal while it wants
 * one of the same things, in today's words, and nothing the *Post* never brought up. `standing` is
 * what a *Post* would be refused for now (`sheetRefusals`).
 */
export function stillRefused(
  said: readonly SheetRefusal[],
  standing: readonly SheetRefusal[],
): SheetRefusal[] {
  return standing.filter((now) =>
    said.some(
      (was) =>
        was.reportId === now.reportId &&
        (was.gaps.length === 0
          ? now.gaps.length === 0 && samePlace(was.sections, now.sections)
          : was.gaps.some((term) => now.gaps.includes(term))),
    ),
  );
}

/** Do two refusals ask about one of the same sections, or neither about any? */
const samePlace = (was: readonly SheetSection[] = [], now: readonly SheetSection[] = []) =>
  was.length === 0 ? now.length === 0 : was.some((section) => now.includes(section));

/** Does a refusal need to know who went in (D503)? Its section isn't one of the counted ones. */
export function needsAccidentWho(refusals: readonly SheetRefusal[], reportId: string): boolean {
  return refusals.some((r) => r.reportId === reportId && r.gaps.includes('accidentWho'));
}

/** `report_sheet_refused`'s count: every gap term across the Post, or one for a refusal with none. */
export function missingCount(refusals: readonly SheetRefusal[]): number {
  return refusals.reduce((n, r) => n + Math.max(r.gaps.length, 1), 0);
}

/**
 * What *Post* would refuse now, for the tabs to count: a Report with no lake is refused for that alone, and
 * the rest it needs is counted with it, so the number never goes up as it's answered.
 */
export function standingRefusals(post: PostSheet, now: number): SheetRefusal[] {
  return sheetRefusals(post, now).map((refusal) => {
    const report = post.reports.find((r) => r.id === refusal.reportId);
    return report === undefined || !refusal.gaps.includes('body')
      ? refusal
      : { ...refusal, gaps: sheetTermGaps(toReportInput(report.sheet), 0) };
  });
}

/** How many answers one Report still needs, or 1 where it's something to put right instead. */
export function answersNeeded(refusals: readonly SheetRefusal[], reportId: string): number {
  return missingCount(refusals.filter((r) => r.reportId === reportId));
}

/** Refusals as the tabs stand, the photos' first: the one that's said is the leftmost lake's. */
export function inTabOrder(
  refusals: readonly SheetRefusal[],
  ordered: readonly Pick<SheetReport, 'id'>[],
): SheetRefusal[] {
  const at = new Map(ordered.map((r, i) => [r.id, i]));
  const place = (r: SheetRefusal) => at.get(r.reportId) ?? -1;
  return [...refusals].sort((a, b) => place(a) - place(b));
}

/**
 * The foot's line for a refusal: the first one, naming its lake when the Post has several, after how
 * many reports there's something to say of when it isn't the only one.
 */
export function refusalMessage(refusals: readonly SheetRefusal[], reportCount: number): string {
  const first = refusals[0];
  if (first === undefined) return '';
  const short = new Set(refusals.flatMap((r) => (r.reportId === '' ? [] : [r.reportId]))).size;
  const count = short > 1 ? `${short} reports still need something. ` : '';
  const lake = first.bodyName !== undefined && reportCount > 1 ? `${first.bodyName}: ` : '';
  return `${count}${lake}${first.message}`;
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
 * A lake picked for a Report (Which lake?): through the reducer, so another lake's ghosts go — and a
 * different lake un-places the Report's photos, so a pin made on the last one never posts on this one.
 */
export function setReportBody(post: PostSheet, reportId: string, picked: PickedLake): PostSheet {
  return updateReport(post, reportId, (r) => {
    const same = r.sheet.waterBodyId === picked.waterBodyId;
    const { bayId: _bay, ...rest } = same ? r : withSpot(r, undefined);
    return {
      // Where someone went through was on the other lake too (D503).
      ...rest,
      bodyName: picked.name,
      ...(picked.bayId !== undefined ? { bayId: picked.bayId } : {}),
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

/** A Report on the Post still waiting for its lake, and with no place of its own. */
export const waitingForLake = (post: PostSheet): SheetReport | undefined =>
  post.reports.find((r) => r.sheet.waterBodyId === undefined && r.coord === undefined);

/**
 * Put a lake on a Post being written. A Report still waiting for its lake takes it, with whatever it
 * says already; else the lake is another stop, beside the ones there, where the Post has room for one.
 */
export function withLake(
  post: PostSheet,
  lake: { waterBodyId: string; name: string },
  now: number,
  mint: Mint,
): PostSheet {
  const waiting = waitingForLake(post);
  return waiting !== undefined
    ? setReportBody(post, waiting.id, lake)
    : roomInPost(post) <= 0
      ? post
      : addLake(
          post,
          { waterBodyId: lake.waterBodyId, bodyName: lake.name },
          now,
          mint,
          deviceZone(),
        );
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
      const { bodyName: _name, bayId: _bay, coord: _coord, ...report } = withSpot(r, undefined);
      const { waterBodyId: _id, ...sheet } = report.sheet;
      return { ...report, sheet, photos: unplaced(report.photos) };
    }),
  };
}

/**
 * Take a lake off a Post (5.4.1). With other lakes the Report goes, its answers with it, and its photos
 * wait in the Post's pool, un-placed, for the day (or the author) to put them on another. As the only
 * one it's the lake that was wrong, not the skate: back to *Which lake?* with everything they said of
 * the day still there, and only what was about places on that lake gone (`withoutLake`).
 */
export function removeLake(post: PostSheet, reportId: string, mint: Mint): PostSheet {
  const report = post.reports.find((r) => r.id === reportId);
  if (report === undefined) return post;
  if (post.reports.length > 1) {
    const without = removeReport(post, reportId);
    if (report.photos.length === 0) return without;
    return { ...without, photos: [...(post.photos ?? []), ...unplaced(report.photos)] };
  }
  // A Report of its own, so nothing an earlier send did for the last lake is taken for this one's.
  return { ...post, reports: [{ ...withoutLake(report, mint()), id: mint() }], dirty: true };
}

/** What goes with a lake taken off the Post (`removeLake`), and what stays. As the only one it's a change. */
export function lakeRemovalWords(post: PostSheet, report: SheetReport): string {
  return post.reports.length === 1
    ? lakeChangeWords(post, report)
    : reportRemovalWords(post, report);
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
