import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClock, faMagnifyingGlass } from '@fortawesome/sharp-light-svg-icons';
import { faPlus } from '@fortawesome/sharp-regular-svg-icons';
import { type Mint, openReport, type PostSheet, startedWith } from '@skating/core';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/kit/dropdown-menu';
import { updateSheet, useSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { deviceZone } from './deviceZone';
import { FOCUS_INSIDE } from './LakeTabs';
import { roomInPost } from './postLimit';
import type { AnotherReportSlotProps } from './sheetSlots';

/**
 * *Another report* (5.16/5.17): the same lake at another time, inserted after the Report it is about
 * (the tabs sort by time once it has one), or a different lake — a fresh Report on the same full
 * *Which lake?* the top bar opens. Either starts with how the Report before it was seen and that one's day
 * (`startedWith`). Pure over the Post, so the two adds are unit-tested.
 *
 * A post holds only so many: as it fills, the note beside this says how many it has (`LimitNote`), and
 * once it's full there's no button at all.
 */
export function addAnotherVisit(
  post: PostSheet,
  afterId: string,
  now: number,
  mint: Mint,
): { post: PostSheet; reportId: string } | null {
  const at = post.reports.findIndex((r) => r.id === afterId);
  const source = post.reports[at];
  if (source === undefined || source.sheet.waterBodyId === undefined) return null;
  const showPutIn = source.sheet.scalars.showPutIn;
  const report = openReport(
    {
      waterBodyId: source.sheet.waterBodyId,
      ...(source.bodyName !== undefined ? { bodyName: source.bodyName } : {}),
      ...(showPutIn !== undefined ? { showPutIn } : {}),
      startsWith: startedWith(source.sheet, deviceZone()),
    },
    now,
    mint,
  );
  // The same lake, so its map opens where the first one's did.
  const visit = source.bayId === undefined ? report : { ...report, bayId: source.bayId };
  const reports = [...post.reports.slice(0, at + 1), visit, ...post.reports.slice(at + 1)];
  return { post: { ...post, reports, dirty: true }, reportId: report.id };
}

export function addDifferentLake(
  post: PostSheet,
  now: number,
  mint: Mint,
): { post: PostSheet; reportId: string } {
  const last = post.reports.at(-1)?.sheet;
  const showPutIn = last?.scalars.showPutIn;
  const report = openReport(
    {
      ...(showPutIn !== undefined ? { showPutIn } : {}),
      startsWith: startedWith(last, deviceZone()),
    },
    now,
    mint,
  );
  return {
    post: { ...post, reports: [...post.reports, report], dirty: true },
    reportId: report.id,
  };
}

const mint: Mint = () => crypto.randomUUID();

/** The `anotherReport` slot: the menu at the end of the tabs, or on a phone where they leave it. */
export function AnotherReport({
  activeReportId,
  onAdded,
  variant = 'tab',
  besideNote = false,
}: AnotherReportSlotProps) {
  const post = useSheet();
  const active = post?.reports.find((r) => r.id === activeReportId);
  const lake = active?.sheet.waterBodyId !== undefined ? (active.bodyName ?? 'This lake') : null;
  const add = (make: (p: PostSheet) => { post: PostSheet; reportId: string } | null) => {
    let added: string | null = null;
    updateSheet((p) => {
      // Photos or a track may have taken the last of the room since the menu opened.
      const made = roomInPost(p) > 0 ? make(p) : null;
      if (made === null) return p;
      added = made.reportId;
      return made.post;
    });
    if (added !== null) onAdded(added);
  };
  if (post !== null && roomInPost(post) <= 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-attr="sheet-another-report"
        {...(variant === 'icon' ? { 'aria-label': 'Another report' } : {})}
        className={cn(
          'flex cursor-pointer items-center gap-(--space-2) border-solid border-line bg-transparent text-kick leading-none font-semibold tracking-head text-fg2 uppercase outline-none hover:text-fg data-popup-open:bg-panel data-popup-open:text-fg',
          variant === 'button' ? 'focus-visible:shadow-focus' : FOCUS_INSIDE,
          variant === 'tab' && 'h-full border-0 border-r px-(--space-4_5)',
          variant === 'icon' && 'h-full w-12 shrink-0 justify-center border-0 border-l',
          variant === 'button' &&
            'h-11 w-full justify-center rounded-control border border-dashed border-line2',
        )}
      >
        <FontAwesomeIcon icon={faPlus} aria-hidden="true" />
        {variant === 'icon' ? null : (
          // A tablet's or a small laptop's row needs the width for the note more than for the words.
          <span className={cn(besideNote && 'max-xl:sr-only')}>Another report</span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-82.5 max-w-(--available-width)">
        <DropdownMenuItem
          data-attr="another-report-same-lake"
          disabled={lake === null}
          icon={<FontAwesomeIcon icon={faClock} />}
          label={lake !== null ? `${lake}, another time` : 'This lake, another time'}
          className="h-auto py-(--space-2_5)"
          onClick={() => add((p) => addAnotherVisit(p, activeReportId, Date.now(), mint))}
        >
          <MenuLines
            title={lake !== null ? `${lake}, another time` : 'This lake, another time'}
            sub="A second visit to the lake this report is about"
          />
        </DropdownMenuItem>
        <DropdownMenuItem
          data-attr="another-report-different-lake"
          icon={<FontAwesomeIcon icon={faMagnifyingGlass} />}
          label="A different lake"
          className="h-auto py-(--space-2_5)"
          onClick={() => add((p) => addDifferentLake(p, Date.now(), mint))}
        >
          <MenuLines title="A different lake" sub="From your devices, your photos, or a search" />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MenuLines({ title, sub }: { title: string; sub: string }) {
  return (
    <span className="flex flex-col gap-(--space-1) whitespace-normal">
      <span className="text-row leading-snug text-fg">{title}</span>
      <span className="text-assist leading-snug font-regular text-fg2">{sub}</span>
    </span>
  );
}
