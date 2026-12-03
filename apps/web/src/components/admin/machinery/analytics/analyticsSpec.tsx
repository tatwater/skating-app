import { ANALYTICS_GROUPS, ANALYTICS_ROLLUP_JOB, type AnalyticsJob } from '@skating/core';

import type { FamilyAction, FamilyPageSpec } from '../family/familyModel';
import {
  type AnalyticsStatInputs,
  BAR_COUNT,
  type RollupPartRow,
  runColumnsOf,
  statsOf,
  subLineOf,
} from './analyticsModel';
import * as A from './analyticsWords';
import { RollupParts } from './RollupParts';

/**
 * **Machinery › Analytics, as it hands its crons to the family scaffold** (B01-8h-1, D398–D405): the
 * five in the board's two groups (*Rollups*, *Retention*), each row's sub-line after its schedule,
 * its bars on the change it reports, its runs' columns from what it reports (core's
 * `ANALYTICS_COUNTS`), its stats after the scaffold's, and its bar: *Run now* on the rollup (Health's
 * press: `machinery.crons`, refused as Health refuses it), *Runs on schedule only* with a reason for
 * the other four. The rollup's detail adds its run's parts. Built from the page's own reads, so it is
 * rebuilt when they answer.
 *
 * The page draws *What we track* above these groups and *By hand* below them itself; neither is a
 * cron, so neither is here.
 */
export type AnalyticsSpecInputs = AnalyticsStatInputs & {
  /** The rollup's shown run's parts: `undefined` while not in, `null` before any rollup. */
  parts: readonly RollupPartRow[] | null | undefined;
  /** That run had more parts than the read takes. */
  partsMore: boolean;
  /** The parts table's title: the newest run's, or the older one the URL names. */
  partsTitle: string;
  /** A phone's pane: the parts table folds its columns under each part. */
  narrow?: boolean;
};

/** Each cron's bar: Health's press on the rollup, the reason the other four can't be pressed. */
export function actionOf(job: AnalyticsJob): FamilyAction {
  return job === ANALYTICS_ROLLUP_JOB
    ? { kind: 'runNow', job: ANALYTICS_ROLLUP_JOB, label: A.RUN_NOW }
    : { kind: 'scheduleOnly', reason: A.SCHEDULE_ONLY_REASON[job] };
}

export function analyticsSpecOf(inputs: AnalyticsSpecInputs): FamilyPageSpec<AnalyticsJob> {
  return {
    family: 'analytics',
    title: A.TITLE,
    kicker: A.kicker,
    listTitle: A.LIST_TITLE,
    groups: ANALYTICS_GROUPS.map((g) => ({
      ...g,
      title: A.GROUP_TITLE[g.id as keyof typeof A.GROUP_TITLE] ?? g.id,
    })),
    subLineOf: (job) => subLineOf(job),
    barCountOf: (job) => BAR_COUNT[job],
    statsOf: (job, at) => statsOf(job, at, inputs),
    sectionsOf: (job) =>
      job === ANALYTICS_ROLLUP_JOB ? (
        <RollupParts
          title={inputs.partsTitle}
          rows={inputs.parts}
          more={inputs.partsMore}
          {...(inputs.narrow !== undefined && { narrow: inputs.narrow })}
        />
      ) : null,
    runColumnsOf,
    actionOf,
  };
}
