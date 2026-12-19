import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';

import { CommandBlock } from '@/components/kit/command-block';
import { FactList } from '@/components/kit/fact-list';
import { CellLoader } from '@/components/kit/meter';
import { Section } from '@/components/kit/section-slug';
import { useRole } from '@/lib/useRole';
import { cn } from '@/lib/utils';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { useMachineryReadClock } from '../readClock';
import {
  type AfterLine,
  type AfterwardsModel,
  type AfterwardsView,
  afterwardsModel,
} from './afterwardsModel';
import { AFTER_WORDS as W } from './commandWords';
import { copyCommand } from './diagnosisPrompt';

/**
 * **Afterwards on Convex** (board 6.2, after *Path*; Enrichment's run page too in B01-8d-2): the
 * three things left to happen after a load, each a line — what happened and when — and, for the two
 * the founder runs himself, the command to copy. **No button on any of them** (D353): the board's
 * three presses are drawn as status and commands, an accepted difference. On a console that can't
 * tell which deployment it is on there are no commands, and one line says why (D474).
 */

const TONE: Record<AfterLine['tone'], string> = {
  live: 'text-fg',
  warn: 'text-warn',
  bad: 'text-bad',
  quiet: 'text-fg1',
  dim: 'text-fg2',
};

function Line({ line, slot }: { line: AfterLine; slot: string }) {
  return (
    <span
      data-slot={slot}
      data-tone={line.tone}
      className="flex min-w-0 flex-col gap-(--space-0_5)"
    >
      <span className={cn('text-row', TONE[line.tone])}>{line.words}</span>
      {line.sub !== null && (
        <span data-slot={`${slot}-sub`} className="text-assist leading-(--lead-list) text-fg3">
          {line.sub}
        </span>
      )}
    </span>
  );
}

export type AfterwardsProps = {
  /** The lines at the page's clock; `undefined` while the read lands. */
  model: AfterwardsModel | undefined;
  /** Where a command's copy goes (a story's own); the clipboard otherwise. */
  onCopy?: (text: string) => Promise<boolean> | boolean | undefined;
  /** The catalog chart's page, while `/admin/dashboard` stands (Ma68); none drawn without it. */
  chartHref?: string;
  className?: string;
};

export function Afterwards({ model, onCopy, chartHref, className }: AfterwardsProps) {
  const copy = { onCopy: onCopy ?? copyCommand };
  return (
    <Section data-slot="afterwards" title={W.title} level={3} className={className}>
      {model === undefined ? (
        <CellLoader label={W.loading} />
      ) : (
        <div className="flex flex-col gap-(--space-3)">
          <FactList
            className="grid-cols-[7.5rem_minmax(0,1fr)]"
            rows={[
              {
                key: 'cells',
                label: W.cells,
                value: <Line line={model.cells} slot="after-cells" />,
              },
            ]}
          />
          <div className="flex flex-col gap-(--space-2)">
            <FactList
              className="grid-cols-[7.5rem_minmax(0,1fr)]"
              rows={[
                {
                  key: 'catalog',
                  label: W.catalog,
                  value: (
                    <span className="flex min-w-0 flex-col gap-(--space-0_5)">
                      <Line line={{ ...model.catalog, sub: null }} slot="after-catalog" />
                      {chartHref !== undefined && (
                        <a
                          data-slot="after-catalog-chart"
                          href={chartHref}
                          className="self-start text-assist text-fg2"
                        >
                          {W.chart}
                        </a>
                      )}
                    </span>
                  ),
                },
              ]}
            />
            {model.catalog.command !== null && (
              <CommandBlock
                data-slot="after-catalog-command"
                lines={[{ comment: model.catalog.sub ?? '', command: model.catalog.command }]}
                {...copy}
              />
            )}
          </div>
          <div className="flex flex-col gap-(--space-2)">
            <FactList
              className="grid-cols-[7.5rem_minmax(0,1fr)]"
              rows={[
                {
                  key: 'region',
                  label: W.regionStats,
                  value: <Line line={model.regionStats} slot="after-region" />,
                },
              ]}
            />
            {model.regionStats.command !== null && (
              <CommandBlock
                data-slot="after-region-command"
                lines={[{ comment: W.regionHow, command: model.regionStats.command }]}
                {...copy}
              />
            )}
          </div>
          {(model.catalog.command === null || model.regionStats.command === null) && (
            <p
              data-slot="after-no-command"
              className="m-0 text-assist leading-(--lead-list) text-fg2"
            >
              {W.consoleUnknown}
            </p>
          )}
          <p
            data-slot="afterwards-assist"
            className="m-0 text-assist leading-(--lead-list) text-fg3"
          >
            {W.assist}
          </p>
        </div>
      )}
    </Section>
  );
}

/**
 * *Afterwards*, read: `machineryEnrichment.afterwards` on Machinery's ten-minute read clock (never a
 * minute's), its lines re-read on the page's `now`. **The run is named only once it has closed**: a
 * running load's row changes at every flush, and a read naming it would re-run about once a minute,
 * so while it is open the read is the page-head form (region stats and catalog coverage alone) and
 * the cells line reads *asks when it closes*. A failed read is a toast with *Try again* (D268).
 */
export function LiveAfterwards({
  runId,
  open,
  now,
  timeZone,
  className,
}: {
  runId: Id<'importRuns'>;
  /** The run is still open (running, not marked). */
  open: boolean;
  now: number;
  timeZone?: string;
  className?: string;
}) {
  const { can } = useRole();
  const readAt = useMachineryReadClock();
  const { reads } = useConsoleReadSet({
    after: can('machinery.read')
      ? read(api.machineryEnrichment.afterwards, open ? { now: readAt } : { runId, now: readAt })
      : null,
  });
  const value = reads.after as Loadable<AfterwardsView>;
  useFailureToast(isFailed(value) ? value : null, W.readFailed, `afterwards:${runId}`);
  const model =
    value === undefined || isFailed(value)
      ? undefined
      : afterwardsModel(value, readAt, now, timeZone, undefined, open);
  return (
    <Afterwards
      model={model}
      chartHref="/admin/dashboard"
      {...(className !== undefined && { className })}
    />
  );
}
