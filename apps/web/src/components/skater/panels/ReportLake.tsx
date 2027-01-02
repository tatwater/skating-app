import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRight } from '@fortawesome/sharp-solid-svg-icons';
import { ACCIDENT_READ } from '@skating/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';
import { KeptWhole, Sentences } from '../../kit/sentences';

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
  /**
   * What's said with no hazard on the lake's map, where nothing else on the screen says it (`noneLine`): on a
   * phone, whose full map has no words over it. Never beside hazards the report lists, or a count of the lake's.
   */
  none?: string | null;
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

/** Someone went through the ice there lately, as another report tells: a warning, so it's with the report's own. */
export function ReportLakeAccident({ accident }: { accident: ReportLakeData['accident'] }) {
  if (accident === null) return null;
  return (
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
  );
}

/** What else is known on the lake now: Gli's to say and not the author's, so never among their own hazards. */
export function ReportLakeHazards({ lake: { bodyId, others, none } }: { lake: ReportLakeData }) {
  if (others === null)
    return none == null ? null : (
      <section
        data-slot="report-lake"
        aria-label="This lake now"
        className="text-assist leading-snug text-fg2"
      >
        <KeptWhole>
          <Sentences>{none}</Sentences>
        </KeptWhole>
      </section>
    );
  return (
    <section data-slot="report-lake" aria-label="This lake now" className="flex text-assist">
      {/* The whole lake's, as they were counted. */}
      <ToReportLake
        lake={{ bodyId }}
        attr="report-lake-hazards"
        className={cn(QUIET_LINK, 'text-fg1')}
      >
        {others}
      </ToReportLake>
    </section>
  );
}

/** **The ways on from a report**, at its end (D693): the lake's page, and what a reader wants next there. */
export function ReportLakeFoot({ lake }: { lake: ReportLakeData }) {
  return (
    <nav
      data-slot="report-foot"
      aria-label="More about this lake"
      className="-mx-(--card-pad) flex flex-col gap-(--space-2_5) border-0 border-t border-solid border-line px-(--card-pad) pt-(--space-4_5) text-assist pointer-coarse:gap-0 pointer-coarse:pt-(--space-2)"
    >
      <ToReportLake
        lake={lake}
        attr="report-lake-detail"
        className={cn(QUIET_LINK, 'self-start text-row font-medium text-fg')}
      >
        Open lake detail
        <FontAwesomeIcon icon={faArrowRight} aria-hidden="true" className="ms-1.5 h-[0.75em]" />
      </ToReportLake>
      <div className="flex flex-wrap gap-x-(--space-4_5)">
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
      </div>
    </nav>
  );
}
