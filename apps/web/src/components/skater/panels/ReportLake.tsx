import { ACCIDENT_READ } from '@skating/core';
import { Link } from '@tanstack/react-router';

import { ACCIDENT_LINK, AccidentLine } from '../accident/AccidentLine';
import { panelTriggerProps } from './panelNavigation';

/** What the lake under a report has now (D655). */
export interface ReportLakeData {
  bodyId: string;
  /** "4 more known hazards on Lake Morey", or `null` with none: which is never said (D3). */
  others: string | null;
  /** Someone went through the ice on it lately, as another report tells. Names nobody. */
  accident: { line: string; reportId: string } | null;
}

/**
 * **The lake a report is about**, straight under its head and ruled off from everything its author said:
 * what's here is the lake's as it is now, and Gli's to say. A lake with nothing to tell draws nothing.
 */
export function ReportLake({ lake }: { lake: ReportLakeData }) {
  const { bodyId, others, accident } = lake;
  if (others === null && accident === null) return null;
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
      {others !== null && (
        <p className="m-0 px-(--card-pad) py-(--space-3) text-assist">
          <Link
            to="/water/$id"
            params={{ id: bodyId }}
            data-attr="report-lake-hazards"
            className="font-medium text-fg1 underline decoration-line2 underline-offset-[3px] outline-none hover:decoration-fg2 focus-visible:shadow-focus"
          >
            {others}
          </Link>
        </p>
      )}
    </section>
  );
}
