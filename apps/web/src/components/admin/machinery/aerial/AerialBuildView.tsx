import { AERIAL_COUNTS, type ConsoleTier } from '@skating/core';
import { type ReactNode, type RefObject, useState } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/kit/collapsible';
import { CommandBlock, CopyIconButton } from '@/components/kit/command-block';
import { FactList } from '@/components/kit/fact-list';
import { Note, Quote } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { InspectorFrame } from '../../inspector/InspectorFrame';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { historyWhen } from '../../shell/consoleTime';
import { RunActions } from '../actions/RunActions';
import type { RunWrites } from '../actions/useRunWrites';
import { ElapsedValue, type TailFor } from '../corpus/CampaignView';
import { StageBar } from '../corpus/StageBar';
import type { AerialBuildPageView, AerialStageRunView, LivenessView } from '../machineryTypes';
import { copyCommand } from '../runs/diagnosisPrompt';
import { HeartbeatStat } from '../runs/HeartbeatStat';
import { clock, count, elapsedParts } from '../runs/runFormat';
import type { HeadBadge } from '../runs/runModel';
import { RunHead, RunNotes, Who } from '../runs/runParts';
import {
  actionTargetOf,
  afterwardsOf,
  badgeOf,
  betweenLineOf,
  buildStateAt,
  checksOf,
  endedWordsOf,
  failureOf,
  flyAppFor,
  flyCommandOf,
  flyLineOf,
  headlineStat,
  imageryBucketFor,
  isOpen,
  kickerOf,
  logPathOf,
  machineOf,
  quietOf,
  reportOf,
  runLivenessAt,
  type StatModel,
  sizeStat,
  spanOf,
  stageRowsOf,
  stageSegmentsOf,
  stagesLine,
  tailRunOf,
  tailStateOf,
  watchOf,
} from './aerialModel';
import * as W from './aerialWords';
import { StagesTable } from './StagesTable';

type Run = AerialStageRunView;

export type AerialBuildViewProps = {
  /** The build's campaign id (`naip-YYYYMMDD`): the head's title even before anything reported. */
  campaignId: string;
  /** The read (`machineryAerial.build`); `null` when nothing has reported under the id yet. */
  view: AerialBuildPageView | null;
  /** The page's ticking clock: every age and every late or stalled mark is read against it. */
  now: number;
  timeZone?: string;
  /** Draws a stage's tail (`(t) => <LiveRunTail {...t} />` on the page; a story's fixture). */
  tail: (t: TailFor) => ReactNode;
  /** The writes; absent when the viewer can't write, so no action bar is drawn. */
  writes?: RunWrites | null;
  /** The pane the action keys act in. */
  pane?: RefObject<HTMLElement | null>;
  /** The stage row a link opened (`?run=`): shown in the tail first. */
  initialRun?: string | null;
  /** Where a command's copy goes (a story's own); the clipboard otherwise. */
  onCopyCommand?: (text: string) => Promise<boolean> | boolean | undefined;
  /**
   * This console's own deployment (the root route's tier; a story's `dev`): a build's commands are
   * offered only on the console of the deployment it recorded on.
   */
  consoleTier: ConsoleTier;
};

/**
 * **A summer aerial build, whole** — one self-contained page that Machinery › Summer aerial mounts
 * in its detail column, and that a later mode of the Imagery page could mount as it is: everything
 * comes in by props (the read, the clock, the tail, the writes), nothing reaches for a route.
 *
 * Laid out as the corpus campaign page, from the same parts: the head (the campaign id, *Summer
 * aerial build · whole region · dev*, the state badge), four stats (*Stages* with the stage bar,
 * the open stage's headline, *Elapsed*, *Heartbeat*), the Fly line, *Stages*, the tail, *What to
 * check* while the open stage is quiet, *What to watch* while tiles or assemble runs, *Outcome so
 * far*, *Your machine*, and once built and checked *Afterwards*. The action bar (*Mark failed*,
 * *Wait 30 minutes*) floats at the foot from late on, on the open stage's row; Stop is never drawn.
 */
export function AerialBuildView({
  campaignId,
  view,
  now,
  timeZone,
  tail,
  writes,
  pane,
  initialRun = null,
  onCopyCommand,
  consoleTier,
}: AerialBuildViewProps) {
  if (view === null) {
    return (
      <NothingYet campaignId={campaignId} onCopyCommand={onCopyCommand} consoleTier={consoleTier} />
    );
  }
  return (
    <BuildPage
      view={view}
      now={now}
      timeZone={timeZone}
      tail={tail}
      writes={writes}
      pane={pane}
      initialRun={initialRun}
      onCopyCommand={onCopyCommand}
      consoleTier={consoleTier}
    />
  );
}

/** Nothing has reported under the id yet (the printed link opened before select's row). */
function NothingYet({
  campaignId,
  onCopyCommand,
  consoleTier,
}: Pick<AerialBuildViewProps, 'campaignId' | 'onCopyCommand' | 'consoleTier'>) {
  const badge: HeadBadge = { words: W.BADGE.nothing, tone: 'quiet' };
  const machine = machineOf(
    { campaignId, pilot: campaignId.startsWith('naip-pilot-'), pilotName: null, stages: [] },
    {
      phase: 'nothing',
      stage: null,
      next: null,
      current: null,
      shown: null,
      liveness: { state: 'finished' },
      stages: [],
      abandoned: [],
    },
    consoleTier,
  );
  return (
    <InspectorFrame head={<RunHead title={campaignId} kicker={W.KICKER_BUILD} badge={badge} />}>
      <div
        data-slot="aerial-build"
        data-phase="nothing"
        className="flex flex-col gap-(--gap-section) px-gutter pt-(--space-3_5)"
      >
        <Note data-slot="aerial-nothing">{W.nothingLine(campaignId)}</Note>
        {machine !== null && (
          <Machine
            commands={machine.commands}
            pilotMissing={machine.pilotMissing}
            narrowed={machine.narrowed}
            elsewhere={machine.elsewhere}
            onCopy={onCopyCommand}
          />
        )}
      </div>
    </InspectorFrame>
  );
}

function BuildPage({
  view,
  now,
  timeZone,
  tail,
  writes,
  pane,
  initialRun,
  onCopyCommand,
  consoleTier,
}: Omit<AerialBuildViewProps, 'campaignId' | 'view'> & { view: AerialBuildPageView }) {
  const narrow = useInspectorContext().narrow === true;
  const state = buildStateAt(view, now);
  const current = state.current;
  const liveness: LivenessView = current === null ? { state: 'finished' } : state.liveness;
  const [picked, setPicked] = useState<string | null>(initialRun ?? null);
  const shownTail = tailRunOf(state, picked as Run['id'] | null);
  const target = actionTargetOf(state, picked as Run['id'] | null);
  // An abandoned run is judged alone (its own quiet); the open row by the build's verdict.
  const targetLiveness: LivenessView =
    target === null
      ? { state: 'finished' }
      : target.abandoned
        ? runLivenessAt(target.run, now)
        : liveness;
  const markedAt = view.marked?.at ?? null;
  const badge = badgeOf(
    state.phase,
    liveness,
    state.phase === 'failed' ? markedAt : null,
    timeZone,
  );
  const fly = flyLineOf(state, now, timeZone);
  const between = betweenLineOf(state, now, timeZone);
  const failure = failureOf(state);
  const quiet = quietOf(state, liveness);
  const flyApp = flyAppFor(view, consoleTier);
  const watch = watchOf(state, view.campaignId, flyApp, imageryBucketFor(view, consoleTier));
  const machine = machineOf(view, state, consoleTier);
  const checks = state.phase === 'checksFailed' ? checksOf(state) : null;
  const report = state.phase === 'checksFailed' ? reportOf(state) : null;
  const afterwards = afterwardsOf(state);
  const rows = stageRowsOf(state, liveness);
  const dryRun = state.shown?.dryRun === true;

  return (
    <InspectorFrame
      head={<RunHead title={view.campaignId} kicker={kickerOf(view, dryRun)} badge={badge} />}
      actions={
        target === null ? undefined : (
          <RunActions
            // A new target is a new bar: a dialog opened for one run never sends for another.
            key={target.run.id}
            target={{ runId: target.run.id, title: target.run.label }}
            status={target.run.status}
            liveness={targetLiveness}
            marked={target.run.marked}
            abandoned={target.abandoned}
            writes={writes}
            what={{ markFailed: W.MARK_FAILED_WHAT }}
            {...(pane !== undefined && { pane })}
          />
        )
      }
    >
      <div
        data-slot="aerial-build"
        data-phase={state.phase}
        data-state={liveness.state}
        className="flex flex-col gap-(--gap-section) px-gutter pt-(--space-3_5)"
      >
        <BuildNotes
          view={view}
          showMark={state.phase === 'failed' && state.shown?.marked === true}
          waiting={liveness.state === 'waiting'}
          timeZone={timeZone}
        />
        <BuildStats
          view={view}
          state={state}
          liveness={liveness}
          now={now}
          timeZone={timeZone}
          columns={narrow ? 1 : 4}
        />
        {between !== null && <Note data-slot="aerial-between">{between}</Note>}
        {fly !== null && <Note data-slot="aerial-fly">{fly}</Note>}
        {failure !== null && (
          <Note data-slot="aerial-failure" tone="bad">
            <div className="flex flex-col gap-(--space-2)">
              <strong>{failure.lead}</strong>
              {/* The stage's own reason, as prose: not a Quote (someone's words), never italic. */}
              <span data-slot="aerial-failure-reason" className="text-row leading-body text-fg1">
                {failure.error}
              </span>
              {failure.tiles !== null && (
                <span data-slot="aerial-never-landed">
                  {failure.tiles} {W.TILES_AGAIN}
                  {flyApp !== null && (
                    <>
                      {' '}
                      {W.MACHINE_LOG} <Code>{W.flyLogs(flyApp)}</Code>
                    </>
                  )}
                </span>
              )}
            </div>
          </Note>
        )}
        <Section
          data-slot="aerial-stages"
          title={W.STAGES_SECTION}
          level={3}
          {...(!narrow && { end: <End>{W.ON_YOUR_MACHINE}</End> })}
        >
          <div
            data-slot="stages-scroll"
            className="-mx-gutter overflow-x-auto overscroll-x-contain"
          >
            <StagesTable
              rows={rows}
              selected={shownTail?.id ?? null}
              onSelect={setPicked}
              {...(timeZone !== undefined && { timeZone })}
            />
          </div>
        </Section>
        {checks !== null && (
          <Section data-slot="aerial-checks" title={W.CHECKS_SECTION} level={3}>
            <FactList
              className="grid-cols-[9rem_minmax(0,1fr)]"
              rows={[
                ...checks.map((c) => ({
                  key: c.label,
                  label: c.label,
                  value: (
                    <span
                      data-slot="aerial-check"
                      data-problems={c.problems ?? undefined}
                      className={
                        c.problems !== null && c.problems > 0 ? 'font-medium text-bad' : 'text-fg2'
                      }
                    >
                      {c.problems === null ? W.CHECK_NOT_RUN : W.problemsWords(c.problems)}
                    </span>
                  ),
                })),
                ...(report === null
                  ? []
                  : [
                      {
                        key: 'report',
                        label: W.THE_REPORT,
                        value: <PathValue path={report} onCopy={onCopyCommand} />,
                      },
                    ]),
              ]}
            />
          </Section>
        )}
        {afterwards !== null && <Afterwards model={afterwards} onCopy={onCopyCommand} />}
        {shownTail !== null && (
          <TailSection
            run={shownTail}
            abandoned={state.abandoned.includes(shownTail)}
            current={current}
            liveness={liveness}
            now={now}
            timeZone={timeZone}
            tail={tail}
          />
        )}
        <div
          data-slot="aerial-sections"
          className="grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] items-start gap-x-(--space-8) gap-y-(--gap-section) empty:hidden"
        >
          {quiet !== null && (
            <WhatToCheck
              campaign={view.campaignId}
              relay={quiet.relay}
              fly={flyCommandOf(view.campaignId, flyApp)}
              onCopy={onCopyCommand}
            />
          )}
          {watch.length > 0 && <WhatToWatch items={watch} onCopy={onCopyCommand} />}
          {shownTail !== null && (
            <Outcome
              run={shownTail}
              abandoned={state.abandoned.includes(shownTail)}
              timeZone={timeZone}
            />
          )}
        </div>
        {view.capped && <Note data-slot="aerial-capped">{W.CAPPED}</Note>}
        {machine !== null && (
          <Machine
            commands={machine.commands}
            pilotMissing={machine.pilotMissing}
            narrowed={machine.narrowed}
            elsewhere={machine.elsewhere}
            onCopy={onCopyCommand}
          />
        )}
      </div>
    </InspectorFrame>
  );
}

function End({ children }: { children: ReactNode }) {
  return (
    <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
      {children}
    </span>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="font-(family-name:--family-mono) text-mono-sm text-fg [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}

/** A path on the laptop with its own copy. */
function PathValue({
  path,
  onCopy,
}: {
  path: string;
  onCopy: AerialBuildViewProps['onCopyCommand'];
}) {
  return (
    <span className="flex min-w-0 items-start gap-(--space-1_5)">
      <span className="min-w-0 flex-1">
        <Code>{path}</Code>
      </span>
      <CopyIconButton text={path} label="Copy this path" onCopy={onCopy ?? copyCommand} />
    </span>
  );
}

// ── The notes under the head ──────────────────────────────────────────────────────────────────

/**
 * The mark (red: who, the reason, the laptop's own close kept beside it, and that the mark stopped
 * nothing on Fly), the wait (amber, the run pages' note) and the laptop's clock when it is off.
 */
function BuildNotes({
  view,
  showMark,
  waiting,
  timeZone,
}: {
  view: AerialBuildPageView;
  showMark: boolean;
  waiting: boolean;
  timeZone: string | undefined;
}) {
  const marked = showMark ? view.marked : null;
  return (
    <>
      {marked !== null && (
        <Note data-slot="aerial-marked" tone="bad">
          <div className="flex flex-col gap-(--space-2)">
            <strong>{W.markedAt(clock(marked.at, timeZone))}</strong>
            <Who person={marked.by} />
            <Quote>{marked.reason}</Quote>
            {marked.loaderFinish != null && (
              <span data-slot="loader-finish">{W.loaderLater(marked.loaderFinish.status)}</span>
            )}
            <span className="text-fg3">{W.MARK_STOPS_NOTHING}</span>
          </div>
        </Note>
      )}
      <RunNotes
        marked={null}
        waiting={waiting ? view.waiting : null}
        clockSkewMs={view.clockSkewMs}
        {...(timeZone !== undefined && { timeZone })}
      />
    </>
  );
}

// ── The stats ─────────────────────────────────────────────────────────────────────────────────

/**
 * A count not written yet, in the value's place: row type, so the words fit a stat's column where
 * the mono figure would run into its neighbor.
 */
function NotYet({ children }: { children: ReactNode }) {
  return (
    <span className="font-(family-name:--family-sans) text-row font-normal tracking-normal whitespace-normal">
      {children}
    </span>
  );
}

function Stat({ stat }: { stat: StatModel }) {
  return (
    <StatTile
      data-slot={`stat-${stat.key}`}
      label={stat.label}
      value={stat.value === W.NOT_REPORTED ? <NotYet>{stat.value}</NotYet> : stat.value}
      tone={stat.tone}
      {...(stat.unit !== undefined && stat.tone !== 'dim' && { unit: stat.unit })}
      {...(stat.sub !== undefined && { sub: stat.sub })}
    />
  );
}

/**
 * The four stats: *Stages* (the stage bar and its line) always; then for a build at work the
 * headline of the stage the build is at, *Elapsed* and *Heartbeat*; for one that ended with verify,
 * *Size*, *Took* and *Checks*.
 */
function BuildStats({
  view,
  state,
  liveness,
  now,
  timeZone,
  columns,
}: {
  view: AerialBuildPageView;
  state: ReturnType<typeof buildStateAt>;
  liveness: LivenessView;
  now: number;
  timeZone: string | undefined;
  columns: number;
}) {
  const line = stagesLine(state, liveness);
  const segments = stageSegmentsOf(state, liveness);
  const span = spanOf(view, state.phase);
  const ended = span.endedAt !== null;
  const end = span.endedAt ?? now;
  const elapsed = span.startedAt === null ? null : elapsedParts(end - span.startedAt);
  const elapsedTile = (
    <StatTile
      key="elapsed"
      data-slot="stat-elapsed"
      label={ended ? W.TOOK : W.ELAPSED}
      value={
        elapsed === null ? <NotYet>{W.NOT_REPORTED}</NotYet> : <ElapsedValue parts={elapsed} />
      }
      {...(elapsed === null && { tone: 'dim' as const })}
      {...(span.startedAt !== null && {
        sub: W.startedAt(historyWhen(span.startedAt, now, timeZone)),
      })}
    />
  );
  const stages = (
    <div key="stages" data-slot="stat-stages" className="flex min-w-0 flex-col gap-(--space-1)">
      <span className="text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
        {W.STAGES}
      </span>
      <StageBar
        label={line}
        className="h-(--type-stat)"
        segments={segments.map((s) => ({ id: s.id, tone: s.tone }))}
      />
      {/* It wraps only between its parts, never inside one ("… · 1 to" over "go"). */}
      <span
        data-slot="stat-stages-line"
        className="text-trim text-assist leading-list text-pretty text-fg3"
      >
        {W.unbroken(line)}
      </span>
    </div>
  );
  const verify = state.stages.find((s) => s.stage === 'verify')?.run ?? null;
  if ((state.phase === 'built' || state.phase === 'checksFailed') && verify !== null) {
    const assemble = state.stages.find((s) => s.stage === 'assemble')?.run ?? null;
    return (
      <StatGrid data-slot="aerial-stats" columns={columns}>
        {stages}
        <Stat key="size" stat={sizeStat(assemble)} />
        {elapsedTile}
        <Stat key="checks" stat={{ ...headlineStat('verify', verify), key: 'checks' }} />
      </StatGrid>
    );
  }
  const stageRun: Run | null = state.current ?? state.shown;
  const shown = state.shown;
  return (
    <StatGrid data-slot="aerial-stats" columns={columns}>
      {stages}
      {stageRun !== null && <Stat key="headline" stat={headlineStat(stageRun.stage, stageRun)} />}
      {elapsedTile}
      <HeartbeatStat
        key="heartbeat"
        liveness={liveness}
        status={state.current?.status ?? shown?.status ?? 'succeeded'}
        marked={state.current === null && shown?.marked === true}
        lastHeardAt={(state.current ?? shown)?.progressAt ?? null}
        endedWords={endedWordsOf(state)}
        {...(timeZone !== undefined && { timeZone })}
      />
    </StatGrid>
  );
}

// ── The tail and *Outcome* ────────────────────────────────────────────────────────────────────

function TailSection({
  run,
  abandoned,
  current,
  liveness,
  now,
  timeZone,
  tail,
}: {
  run: Run;
  /** Left open, let go by a later success of its stage: its log is history, not live. */
  abandoned: boolean;
  current: Run | null;
  liveness: LivenessView;
  now: number;
  timeZone: string | undefined;
  tail: (t: TailFor) => ReactNode;
}) {
  const state = tailStateOf(run, abandoned);
  const live = current !== null && current.id === run.id && isOpen(run);
  return (
    <Section
      data-slot="aerial-tail"
      title={state === 'live' ? W.LIVE_TAIL : W.LOG}
      level={3}
      end={<End>{W.stageWord(run.stage)}</End>}
    >
      {tail({
        runId: run.id,
        state,
        liveness: live ? liveness : runLivenessAt(run, now),
        lastHeardAt: run.progressAt,
        now,
        ...(timeZone !== undefined && { timeZone }),
      })}
    </Section>
  );
}

/** The shown row's counts, humanized, and its failures. */
function Outcome({
  run,
  abandoned,
  timeZone,
}: {
  run: Run;
  abandoned: boolean;
  timeZone: string | undefined;
}) {
  // An abandoned run writes nothing more: what it counted is its outcome, not one so far.
  const open = isOpen(run) && !abandoned;
  return (
    <Section
      data-slot="aerial-outcome"
      title={open ? W.OUTCOME_SO_FAR : W.outcomeOf(run.stage)}
      level={3}
      {...(run.progressAt !== null && {
        end: <End>{W.lastFlush(clock(run.progressAt, timeZone))}</End>,
      })}
    >
      {run.counts.length === 0 && run.failures.total === 0 ? (
        <p className="m-0 text-assist text-fg3">{W.NO_COUNTS}</p>
      ) : (
        <FactList
          className="grid-cols-[9rem_minmax(0,1fr)]"
          rows={[
            ...run.counts.map((c) => ({
              key: c.name,
              label: W.countLabel(c.name),
              // A time, not a count: when Fly's listing last answered, on the laptop's clock.
              value: (
                <Mono>
                  {c.name === AERIAL_COUNTS.machinesUpAt
                    ? clock(c.value, timeZone)
                    : count(c.value)}
                </Mono>
              ),
            })),
            {
              key: 'failures',
              label: W.FAILURES,
              value: (
                <Mono slot="aerial-outcome-failures">
                  {run.failures.total === 0
                    ? W.FAILURES_NONE
                    : W.failuresWords(
                        run.failures.stored,
                        run.failures.keys[0] ?? null,
                        run.failures.total - 1,
                      )}
                </Mono>
              ),
            },
          ]}
        />
      )}
    </Section>
  );
}

function Mono({ children, slot }: { children: ReactNode; slot?: string }) {
  return (
    <span data-slot={slot} className="font-(family-name:--family-mono) text-mono-sm text-fg">
      {children}
    </span>
  );
}

// ── What to check, what to watch, your machine ────────────────────────────────────────────────

function WhatToCheck({
  campaign,
  relay,
  fly,
  onCopy,
}: {
  campaign: string;
  relay: boolean;
  /** Core's *What's up on Fly* line. */
  fly: { comment: string; command: string } | null;
  onCopy: AerialBuildViewProps['onCopyCommand'];
}) {
  const copy = { onCopy: onCopy ?? copyCommand };
  return (
    <Section data-slot="aerial-what-to-check" title={W.WHAT_TO_CHECK} level={3}>
      <div className="flex flex-col gap-(--space-3)">
        <FactList
          className="grid-cols-[7.5rem_minmax(0,1fr)]"
          rows={[
            { label: W.CHECK_TERMINAL, value: W.CHECK_TERMINAL_BODY },
            { label: W.CHECK_LOG, value: <Code>{logPathOf(campaign)}</Code> },
            ...(fly === null
              ? []
              : [
                  {
                    label: W.CHECK_FLY,
                    value: <CommandBlock lines={[{ ...fly, comment: '' }]} {...copy} />,
                  },
                ]),
          ]}
        />
        {relay && <Note data-slot="aerial-relay">{W.CHECK_RELAY}</Note>}
        <Note data-slot="aerial-mark-line">{W.MARK_FAILED_LINE}</Note>
        <p data-slot="aerial-refuses-before" className="m-0 text-assist leading-list text-fg3">
          {W.REFUSES_BEFORE}
        </p>
      </div>
    </Section>
  );
}

function WhatToWatch({
  items,
  onCopy,
}: {
  items: readonly W.WatchItem[];
  onCopy: AerialBuildViewProps['onCopyCommand'];
}) {
  const copy = { onCopy: onCopy ?? copyCommand };
  return (
    <Section data-slot="aerial-what-to-watch" title={W.WHAT_TO_WATCH} level={3}>
      <ul className="m-0 flex list-none flex-col gap-(--space-4) p-0">
        {items.map((item) => (
          <li
            key={item.key}
            data-slot="aerial-watch"
            data-key={item.key}
            className="flex flex-col gap-(--space-2)"
          >
            <span className="text-row leading-snug font-medium text-fg">{item.title}</span>
            <FactList
              rows={[
                { label: W.WATCH_FOR, value: item.watch },
                { label: W.WATCH_TRIPS, value: item.trips },
                { label: W.WATCH_THEN, value: item.act },
              ]}
            />
            {item.commands.length > 0 && <CommandBlock lines={item.commands} {...copy} />}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * ***Your machine***: core's commands, each with its own copy. No *Copy* for all of them: they are
 * alternatives (carry on, one stage again, the log, Fly, stop the Machines), never a sequence, and
 * pasted together they would start the build and stop it.
 */
function Machine({
  commands,
  pilotMissing,
  narrowed = false,
  elsewhere = null,
  onCopy,
}: {
  commands: readonly { comment: string; command: string }[];
  pilotMissing: boolean;
  narrowed?: boolean;
  /** Why the lines that run a stage are left out (another deployment's build, or an unknown one). */
  elsewhere?: string | null;
  onCopy: AerialBuildViewProps['onCopyCommand'];
}) {
  return (
    <Section data-slot="aerial-your-machine" title={W.YOUR_MACHINE} level={3}>
      <div className="flex flex-col gap-(--space-2_5)">
        <p className="m-0 text-assist leading-(--lead-list) text-fg2">{W.YOUR_MACHINE_LEAD}</p>
        {pilotMissing && <Note data-slot="aerial-pilot-missing">{W.PILOT_NEEDS_NAME}</Note>}
        {elsewhere !== null && <Note data-slot="aerial-elsewhere">{elsewhere}</Note>}
        {narrowed && <Note data-slot="aerial-narrowed">{W.NARROWED_NO_SELECT}</Note>}
        <CommandBlock lines={commands} onCopy={onCopy ?? copyCommand} />
      </div>
    </Section>
  );
}

// ── Afterwards ────────────────────────────────────────────────────────────────────────────────

function Afterwards({
  model,
  onCopy,
}: {
  model: NonNullable<ReturnType<typeof afterwardsOf>>;
  onCopy: AerialBuildViewProps['onCopyCommand'];
}) {
  const notReported = <span className="text-fg3">{W.NOT_REPORTED}</span>;
  const num = (n: number | null) => (n === null ? notReported : <Mono>{count(n)}</Mono>);
  const off = model.offSeason;
  return (
    <Section data-slot="aerial-afterwards" title={W.AFTERWARDS} level={3}>
      <div className="flex flex-col gap-(--space-3)">
        <FactList
          className="grid-cols-[7.5rem_minmax(0,1fr)]"
          rows={[
            {
              label: W.ARCHIVE,
              value:
                model.archive === null ? (
                  notReported
                ) : (
                  <span data-slot="aerial-archive">
                    <Code>{model.archive}</Code>
                    {model.sizeBytes !== null && (
                      <span className="text-fg2"> · {W.sizeWords(model.sizeBytes)}</span>
                    )}
                  </span>
                ),
            },
            { label: W.TILES_ADDRESSED, value: num(model.tiles) },
            {
              label: W.FLOWN,
              value:
                model.flown === null ? (
                  notReported
                ) : (
                  <span data-slot="aerial-flown">
                    {W.flownWords(model.flown.first, model.flown.last)}
                  </span>
                ),
            },
            { label: W.CELLS_DATED, value: num(model.cellsDated) },
            {
              label: W.OFF_SEASON,
              value:
                off.total === null ? (
                  notReported
                ) : (
                  <span data-slot="aerial-off-season">
                    {W.offSeasonWords(off.total, off.noLeafOn, off.allTurned)}
                  </span>
                ),
            },
            {
              label: W.THE_REPORT,
              value:
                model.report === null ? (
                  notReported
                ) : (
                  <span className="flex flex-col gap-(--space-1)">
                    <PathValue path={model.report} onCopy={onCopy} />
                    <span className="text-assist text-fg3">{W.REPORT_OPEN}</span>
                  </span>
                ),
            },
          ]}
        />
        {off.total !== null && off.total > 0 && (
          <Collapsible data-slot="aerial-off-season-keys">
            <CollapsibleTrigger count={count(off.keys.reduce((n, k) => n + k.keys.length, 0))}>
              {off.keys.length === 0 ? W.KEYS_NOT_REPORTED : W.OFF_SEASON_KEYS}
            </CollapsibleTrigger>
            <CollapsibleContent>
              {off.keys.map((k) => (
                <div key={k.why} className="mt-(--space-2) flex flex-col gap-(--space-1)">
                  <span className="text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
                    {W.OFF_SEASON_WHY[k.why]}
                  </span>
                  <code className="block bg-panel px-(--space-3) py-(--space-2) font-(family-name:--family-mono) text-mono-sm whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
                    {k.keys.join(' ')}
                  </code>
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}
        <Note data-slot="aerial-maps-not-yet">{W.MAPS_NOT_YET}</Note>
      </div>
    </Section>
  );
}
