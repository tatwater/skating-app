import type { ConsoleTier } from '@skating/core';
import type { ReactNode, RefObject } from 'react';

import { CommandBlock, CopyButton } from '@/components/kit/command-block';
import { FactList } from '@/components/kit/fact-list';
import { type LogLine, RunError } from '@/components/kit/log';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import { InspectorFrame } from '../../inspector/InspectorFrame';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { historyWhen } from '../../shell/consoleTime';
import { RunActions } from '../actions/RunActions';
import type { RunWrites } from '../actions/useRunWrites';
import { type AfterwardsFor, ElapsedValue, type TailFor } from '../corpus/CampaignView';
import { corpusPromptLine } from '../runs/diagnosisFacts';
import { copyCommand, diagnosisPrompt } from '../runs/diagnosisPrompt';
import { HeartbeatStat } from '../runs/HeartbeatStat';
import { count, elapsedParts } from '../runs/runFormat';
import {
  CORE_RULE,
  headBadge,
  type LivenessRule,
  runLivenessAt,
  tailState,
} from '../runs/runModel';
import { RunHead, RunNotes } from '../runs/runParts';
import { CoverageSection, FailuresSection, PathSection, TalliesSection } from '../runs/runSections';
import type { RunView as RunData } from '../runs/runViews';
import { RUN_WORDS } from '../words/runWords';
import { DepthLadder } from './DepthLadder';
import {
  checksOf,
  type EnrichmentHeadView,
  type EnrichmentStepsView,
  enrichmentRunFacts,
  type HeadModel,
  ladderModel,
  runAgainModel,
  runStats,
  showsLadder,
  stepOf,
  stepRows,
  tookRange,
} from './enrichmentModel';
import * as W from './enrichmentWords';
import { StepsTable } from './StepsTable';

/** The *Steps* read as the page holds it. */
export type StepsState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'view'; view: EnrichmentStepsView };

export type EnrichmentRunViewProps = {
  view: RunData;
  /** The page's ticking clock. */
  now: number;
  timeZone?: string;
  tail: (t: TailFor) => ReactNode;
  steps: StepsState;
  /** The head's counts, for *Depth on file*'s bodies per source. */
  head: HeadModel;
  bySource: EnrichmentHeadView['depthBySource'] | undefined;
  /** The writes; absent when the viewer can't write (`machinery.enrichment`), so no bar is drawn. */
  writes?: RunWrites | null;
  pane?: RefObject<HTMLElement | null>;
  rule?: LivenessRule;
  afterwards?: (a: AfterwardsFor) => ReactNode;
  /** Where a command's copy goes (a story's own); the clipboard otherwise. */
  onCopyCommand?: (text: string) => Promise<boolean> | boolean | undefined;
  /**
   * This console's own deployment (the root route's tier): *Run it again* and the *Steps* commands
   * are offered only for it, with `--prod` on production's, and none on one that can't tell (D474).
   */
  consoleTier: ConsoleTier;
};

/** A section's end slug, in the kicker's small caps. */
function End({ children }: { children: ReactNode }) {
  return (
    <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
      {children}
    </span>
  );
}

/**
 * **An Enrichment run's page** (board 6.3's right column), from the shared run pieces: the head (the
 * step's name, its topic and deployment, the state badge), the mark or the wait, the step's stats
 * (core's, from the run's counts) with *Took* and *Failures*, the error, **Steps** (the run's
 * pipeline, each step's newest run), **Failures** by the source's key, the log with the diagnosis
 * prompt, **What to check** beside **Depth on file** (a depth run), **Run it again on your
 * machine**, *Afterwards on Convex*, then the record (coverage, tallies, path, notes). *Mark failed*
 * and *Wait* float at the foot from *late* on, for a viewer with `machinery.enrichment`.
 *
 * No region-stats button and no weather-cell button: *Afterwards* says what each did and gives the
 * command (the founder's rulings).
 */
export function EnrichmentRunView({
  view,
  now,
  timeZone,
  tail,
  steps,
  head,
  bySource,
  writes,
  pane,
  rule = CORE_RULE,
  afterwards,
  onCopyCommand,
  consoleTier,
}: EnrichmentRunViewProps) {
  const { doc } = view;
  const step = stepOf(doc);
  const liveness = runLivenessAt(view, now, rule);
  const narrow = useInspectorContext().narrow === true;
  const marked = view.marked !== null;
  const ended = doc.status !== 'running' || marked;
  const title = step?.step ?? doc.label;
  const kicker = [
    W.runKicker(
      step === null ? null : W.PIPELINE_WORDS[step.pipeline],
      doc.isProd ? RUN_WORDS.production : doc.deployment,
    ),
    ...(view.dryRun === true ? [RUN_WORDS.dryRun] : []),
  ].join(' · ');
  const badge = headBadge(liveness, doc.status, view.marked?.at ?? null, timeZone);
  const end = doc.finishedAt ?? (ended ? null : now);
  const elapsed = end === null ? null : elapsedParts(end - doc.startedAt);
  const quiet =
    !ended &&
    (liveness.state === 'late' ||
      liveness.state === 'stalled' ||
      liveness.state === 'waiting' ||
      liveness.state === 'notRecorded');
  const checks = checksOf(doc, step, quiet);
  const ladder = showsLadder(step) ? ladderModel(head, bySource, doc, step) : null;
  const again = runAgainModel(doc, step, consoleTier);
  const stats = runStats(doc, step);

  return (
    <InspectorFrame
      head={<RunHead title={title} kicker={kicker} badge={badge} />}
      actions={
        <RunActions
          target={{ runId: doc._id, title }}
          status={doc.status}
          liveness={liveness}
          marked={marked}
          stopAsked={doc.stopRequest !== undefined}
          campaignToo={null}
          writes={writes}
          {...(pane !== undefined && { pane })}
        />
      }
    >
      <div
        data-slot="enrichment-run-view"
        data-state={liveness.state}
        className="flex flex-col gap-(--gap-section) px-gutter pt-(--space-3_5)"
      >
        <RunNotes
          marked={view.marked}
          waiting={liveness.state === 'waiting' ? view.waiting : null}
          {...(timeZone !== undefined && { timeZone })}
        />
        <StatGrid
          data-slot="run-stats"
          columns={narrow ? 2 : Math.min(4, stats.length + (ended ? 2 : 3))}
        >
          {stats.map((s) => (
            <StatTile
              key={s.key}
              data-slot={`run-stat-${s.key}`}
              label={s.label}
              value={
                s.value === null
                  ? W.NOT_RECORDED
                  : s.of === null
                    ? count(s.value)
                    : `${count(s.value)} / ${count(s.of)}`
              }
              {...(s.value === null && { tone: 'dim' as const })}
              sub={s.sub}
            />
          ))}
          <StatTile
            key="took"
            data-slot="run-stat-took"
            label={ended ? RUN_WORDS.took : RUN_WORDS.elapsed}
            value={elapsed === null ? W.NOT_RECORDED : <ElapsedValue parts={elapsed} />}
            {...(elapsed === null && { tone: 'dim' as const })}
            sub={
              doc.finishedAt === undefined
                ? RUN_WORDS.started(historyWhen(doc.startedAt, now, timeZone))
                : tookRange(doc.startedAt, doc.finishedAt, now, timeZone)
            }
          />
          {!ended && (
            <HeartbeatStat
              key="heartbeat"
              liveness={liveness}
              status={doc.status}
              marked={marked}
              lastHeardAt={doc.progressAt ?? null}
              {...(timeZone !== undefined && { timeZone })}
            />
          )}
          <StatTile
            key="failures"
            data-slot="run-stat-failures"
            label={RUN_WORDS.failures}
            value={count(doc.failures.length)}
            unit={RUN_WORDS.failuresUnit}
            {...(doc.failuresTotal > 0 && {
              tone: doc.status === 'failed' || marked ? 'bad' : 'warn',
            })}
            sub={RUN_WORDS.failuresOf(doc.failuresTotal)}
          />
        </StatGrid>
        {doc.error !== undefined && (
          <RunError data-slot="run-error" title={RUN_WORDS.error} message={doc.error} />
        )}
        <Section
          data-slot="steps"
          title={W.STEPS}
          level={3}
          {...(!narrow &&
            step !== null && {
              end: (
                <End>
                  {step.pipeline === 'regionStats'
                    ? W.STEPS_END_CONVEX
                    : W.stepsEnd(W.PIPELINE_WORDS[step.pipeline])}
                </End>
              ),
            })}
        >
          <StepsBody
            steps={steps}
            view={view}
            liveness={liveness}
            now={now}
            timeZone={timeZone}
            rule={rule}
            onCopy={onCopyCommand}
            consoleTier={consoleTier}
          />
        </Section>
        <FailuresSection failures={doc.failures} total={doc.failuresTotal} />
        <Section data-slot="tail" title={!ended ? RUN_WORDS.liveTail : RUN_WORDS.log} level={3}>
          {tail({
            runId: doc._id,
            state: tailState(doc.status, marked),
            liveness,
            lastHeardAt: doc.progressAt ?? null,
            now,
            diagnosis: (lines: readonly LogLine[]) =>
              diagnosisPrompt(
                enrichmentRunFacts(view, liveness, timeZone),
                lines.map(corpusPromptLine),
              ),
            ...(timeZone !== undefined && { timeZone }),
          })}
        </Section>
        <div
          data-slot="check-and-ladder"
          className={cn(
            'grid gap-(--gap-section)',
            ladder !== null && !narrow && 'grid-cols-2 gap-x-(--space-6)',
          )}
        >
          {checks.length > 0 && (
            <Section
              data-slot="what-to-check"
              title={W.WHAT_TO_CHECK}
              level={3}
              className="min-w-0"
            >
              <FactList
                className="grid-cols-[6.5rem_minmax(0,1fr)]"
                rows={checks.map((c) => ({ key: c.label, label: c.label, value: c.value }))}
              />
            </Section>
          )}
          {ladder !== null && (
            <Section
              data-slot="depth-on-file"
              title={W.DEPTH_ON_FILE}
              level={3}
              className="min-w-0"
              {...(!narrow && { end: <End>{W.LADDER_END}</End> })}
            >
              <DepthLadder model={ladder} />
            </Section>
          )}
        </div>
        <Section
          data-slot="run-again"
          title={W.RUN_AGAIN}
          level={3}
          {...(again.kind === 'command' && {
            end: <CopyButton text={again.command} onCopy={onCopyCommand ?? copyCommand} />,
          })}
        >
          {again.kind === 'none' ? (
            <p data-slot="run-again-none" className="m-0 text-assist text-fg3">
              {again.reason}
            </p>
          ) : (
            <div className="flex flex-col gap-(--space-2)">
              <CommandBlock
                lines={[{ comment: again.comment, command: again.command }]}
                onCopy={onCopyCommand ?? copyCommand}
              />
              {again.notes.map((note) => (
                <Note key={note} data-slot="run-again-note">
                  {note}
                </Note>
              ))}
            </div>
          )}
        </Section>
        {afterwards?.({
          runId: doc._id,
          open: !ended,
          now,
          ...(timeZone !== undefined && { timeZone }),
        })}
        <CoverageSection coverage={doc.coverage} />
        <TalliesSection counts={doc.counts} />
        <PathSection stages={doc.stages} />
        {doc.notes !== undefined && doc.notes.length > 0 && (
          <Section data-slot="notes" title={RUN_WORDS.notes} level={3}>
            <div className="flex flex-col gap-(--space-1_5)">
              {doc.notes.map((note) => (
                <p key={note} className="m-0 text-assist text-fg2">
                  {note}
                </p>
              ))}
            </div>
          </Section>
        )}
      </div>
    </InspectorFrame>
  );
}

function StepsBody({
  steps,
  view,
  liveness,
  now,
  timeZone,
  rule,
  onCopy,
  consoleTier,
}: {
  steps: StepsState;
  view: RunData;
  liveness: ReturnType<typeof runLivenessAt>;
  now: number;
  timeZone: string | undefined;
  rule: LivenessRule;
  onCopy: EnrichmentRunViewProps['onCopyCommand'];
  consoleTier: ConsoleTier;
}) {
  if (steps.kind === 'loading') {
    return (
      <div data-slot="steps-loading" aria-busy="true" className="flex flex-col gap-(--space-2)">
        <span className="sr-only">{W.STEPS_LOADING}</span>
        <SkeletonText className="text-row" width="90%" />
        <SkeletonText className="text-row" width="80%" />
      </div>
    );
  }
  if (steps.kind === 'failed') {
    // The failure is the route's toast, with *Try again* (D268); the section stays empty.
    return (
      <p data-slot="steps-unread" className="m-0 text-assist text-fg3">
        —
      </p>
    );
  }
  if (steps.view.rows.length === 0) {
    return (
      <p data-slot="steps-none" className="m-0 text-assist text-fg3">
        {W.STEPS_NONE}
      </p>
    );
  }
  return (
    <div data-slot="steps-scroll" className="-mx-gutter overflow-x-auto overscroll-x-contain">
      <StepsTable
        rows={stepRows(
          steps.view,
          { doc: view.doc, marked: view.marked !== null, liveness },
          now,
          consoleTier,
          timeZone,
          rule,
        )}
        onCopy={onCopy ?? copyCommand}
      />
    </div>
  );
}
