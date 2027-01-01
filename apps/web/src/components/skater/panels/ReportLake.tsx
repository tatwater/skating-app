import { ACCIDENT_READ } from '@skating/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { ACCIDENT_LINK, AccidentLine } from '../accident/AccidentLine';
import { LAKE_TAB_LABELS, type LakeTab } from '../lake/lakeSearch';
import { markWaterBodyOpenSource } from '../lake/openSource';
import { panelTriggerProps } from './panelNavigation';

/** What the lake under a report has now (D655), and the way to its page (D656). */
export interface ReportLakeData {
  bodyId: string;
  /** The one bay the report is about: its links open there, with the whole lake a press away. */
  subAreaId?: string;
  /** "4 more known hazards on Lake Morey", or `null` with none: which is never said (D3). */
  others: string | null;
  /** Someone went through the ice on it lately, as another report tells. Names nobody. */
  accident: { line: string; reportId: string } | null;
}

const QUIET_LINK =
  'text-fg2 underline decoration-line2 underline-offset-[3px] outline-none hover:text-fg hover:decoration-fg focus-visible:text-fg focus-visible:shadow-focus pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center';

/** A step from the report to its lake's page. Back comes to the report again: the step is an entry of its own. */
export function ToReportLake({
  lake,
  tab,
  children,
  className,
  attr,
}: {
  lake: Pick<ReportLakeData, 'bodyId' | 'subAreaId'>;
  tab?: LakeTab;
  children: ReactNode;
  className?: string;
  attr: string;
}) {
  const { bodyId, subAreaId } = lake;
  return (
    <Link
      to="/water/$id"
      params={{ id: bodyId }}
      search={{
        ...(tab !== undefined ? { tab } : {}),
        ...(subAreaId !== undefined ? { sub: subAreaId } : {}),
      }}
      onClick={() => markWaterBodyOpenSource('report', `/water/${bodyId}`)}
      data-attr={attr}
      className={className}
    >
      {children}
    </Link>
  );
}

/** What a reader wants next, in the order of the lake page's own tabs. */
const NEXT = [
  { tab: 'reports', label: 'More reports' },
  { tab: 'weather', label: LAKE_TAB_LABELS.weather },
  { tab: 'access', label: LAKE_TAB_LABELS.access },
] as const satisfies readonly { tab: LakeTab; label: string }[];

/**
 * **The lake a report is about**, straight under its head and ruled off from everything its author said:
 * what's here is the lake's as it is now, and Gli's to say. Its last row leads on to the lake's page.
 */
export function ReportLake({ lake }: { lake: ReportLakeData }) {
  const { bodyId, others, accident } = lake;
  return (
    <section
      data-slot="report-lake"
      aria-label="This lake now"
      // Against the head's own rule, so the two read as one block about the place.
      className="-mx-(--card-pad) -mt-(--space-5_5) flex flex-col border-0 border-b border-solid border-line"
    >
      {accident !== null && (
        <AccidentLine
          line={accident.line}
          className="ps-[calc(var(--card-pad)-var(--stroke-note))] pe-(--card-pad)"
        >
          <Link
            to="/report/$id"
            params={{ id: accident.reportId }}
            data-attr="report-lake-accident"
            {...panelTriggerProps('report', accident.reportId)}
            className={ACCIDENT_LINK}
          >
            {ACCIDENT_READ}
          </Link>
        </AccidentLine>
      )}
      <div className="flex flex-col gap-(--space-2_5) px-(--card-pad) py-(--space-3) text-assist pointer-coarse:gap-0 pointer-coarse:py-0">
        {others !== null && (
          // The whole lake's, as they were counted.
          <ToReportLake
            lake={{ bodyId }}
            attr="report-lake-hazards"
            className={cn(QUIET_LINK, 'self-start text-fg1')}
          >
            {others}
          </ToReportLake>
        )}
        <nav aria-label="More about this lake" className="flex flex-wrap gap-x-(--space-4_5)">
          {NEXT.map(({ tab, label }) => (
            <ToReportLake
              key={tab}
              lake={lake}
              tab={tab}
              attr={`report-lake-${tab}`}
              className={QUIET_LINK}
            >
              {label}
            </ToReportLake>
          ))}
        </nav>
      </div>
    </section>
  );
}
