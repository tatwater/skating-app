import { passOfRun } from '@skating/core';

import type { LogLine } from '@/components/kit/log';
import type { CronRunRow } from '../crons/cronViews';
import { causeWords, RUN_OUTCOME_WORDS } from '../crons/cronWords';
import type { AttemptView, GranuleView } from '../imagery/imageryModel';
import { whatToCheck as imageryChecks, VERDICT_WORDS } from '../imagery/imageryWords';
import { PASS_STATE_WORDS, TAIL_WORDS, RUN_WORDS as W } from '../words/runWords';
import { DIAGNOSIS_FAILURES, type DiagnosisFacts } from './diagnosisPrompt';
import { clock, humanize } from './runFormat';
import { headBadge } from './runModel';
import type { CampaignView, LivenessView, PassRowView, RunView } from './runViews';

/**
 * **What each page tells the diagnosis prompt about its run** (B01-8d-1) — one small builder per
 * log: a Corpus run (a pass, or a run listed on its own), a Corpus campaign (the run its tail shows),
 * an Imagery attempt, a cron run (Weather's, and every cron's runs drawer). Every mapping from the
 * read shapes to the prompt is here, so the integrator adjusts one file when a read changes.
 *
 * **People are left out by construction**: a mark or a wait reads *an admin*, never the person's
 * name, and its typed reason is left out (free text, it may name someone); a cron run pressed by
 * hand reads *pressed by an admin* (from the row's trigger, never its `by`). The lines a person's
 * action wrote into a corpus run's log name them (`machineryWrites`: *Marked failed by …*), so
 * {@link corpusPromptLine} rewrites by the line's kind, never by looking for a name: the loader's
 * own kinds pass, the console's (`mark`, `wait`, `stop`) are rewritten by role, and **any other kind
 * — one added later — is left out whole**, so a new line a person writes can't reach the prompt
 * before someone decides it may. Cron and attempt lines have no person writer (the recorder, the
 * cutter, Fly, the pump); a press is the row's `byUserId`, which no builder here reads.
 */

/** The prompt's own words, where no page word fits. */
export const DIAGNOSIS_WORDS = {
  laptop: (deployment: string, isProd: boolean) =>
    `my laptop (scripts/etl), recording to the ${isProd ? 'production' : deployment} deployment`,
  laptopUnknown: 'my laptop (scripts/etl)',
  convex: 'a scheduled job on Convex',
  fly: (machine: string) => `a Fly Machine (${machine}), started by a pump on Convex`,
  markedByAdmin: (at: string) => `marked failed by an admin at ${at}`,
  waitingByAdmin: (until: string) =>
    `an admin asked to wait until ${until} before calling it stalled`,
  started: (at: string) => `started ${at}`,
  finished: (at: string) => `ended ${at}`,
  campaign: (title: string, scope: string) => `the corpus campaign ${title} (${scope})`,
  thisPass: (state: string) => `this pass: ${state}`,
  theCampaign: (state: string) => `the campaign: ${state}`,
  passOf: (pass: string, title: string) => `the ${pass} pass of the corpus campaign ${title}`,
  run: (label: string) => `the corpus run "${label}"`,
  dryRun: 'a dry run',
  cut: (granule: string, attempt: number) =>
    `the imagery cut of granule ${granule}, attempt ${attempt}`,
  exit: (code: number) => `exit code ${code}`,
  outOfMemory: 'out of memory',
  cron: (job: string) => `the scheduled job ${job}`,
  pressed: 'pressed by an admin',
  chainOpen: (open: number) => `still running (${open} open)`,
  // The lines a person's action wrote into a run's log, by role.
  markLine: 'An admin marked the run failed (their reason is left out here)',
  reopenLine: 'An admin reopened the run',
  waitLine: 'An admin asked to wait 30 minutes before calling it stalled',
  stopWaitLine: 'An admin stopped waiting',
  stopLine: 'An admin asked the run to stop at its next flush',
  withdrawLine: 'An admin withdrew the request to stop',
  stopHandedLine: 'The console told the run to stop, as an admin asked',
  otherLine: 'A line the console wrote (left out here)',
} as const;

const D = DIAGNOSIS_WORDS;

/** The words the loader's own kinds wear in the tail (`logLineOf`): the lines no person wrote. */
const MACHINE_WORDS: ReadonlySet<string> = new Set([
  ...(['start', 'stage', 'flush', 'beat', 'warn', 'fail', 'close', 'cap'] as const).map(
    (k) => TAIL_WORDS.kind[k] ?? k,
  ),
  'line',
]);

/** The server's own stop line, handed to the run (`runEvents.RUN_STOP_HANDED_TEXT`): no person. */
const STOP_HANDED = /^Told the run to stop\b/;

/**
 * A corpus log line, as the prompt may carry it. The loader's kinds and the page's own quiet line
 * pass as they are; a line the console wrote for a person (the server's `markRunFailed`,
 * `waitOnRun`, `requestRunStop` and their inverses: *Marked failed by Teagan Atwater: …*) is
 * rewritten by role, its text dropped whole (the name and the typed reason with it); any other kind
 * is left out. The verb picks which role sentence, never a name.
 */
export function corpusPromptLine(line: LogLine): LogLine {
  if (line.id === 'quiet') return line;
  const t = line.text;
  switch (line.word) {
    case TAIL_WORDS.kind.mark:
      return { ...line, text: /^Reopened\b/.test(t) ? D.reopenLine : D.markLine };
    case TAIL_WORDS.kind.wait:
      return { ...line, text: /stopped waiting\s*$/.test(t) ? D.stopWaitLine : D.waitLine };
    case TAIL_WORDS.kind.stop:
      return {
        ...line,
        text: STOP_HANDED.test(t)
          ? D.stopHandedLine
          : /\bwithdrew\b/.test(t)
            ? D.withdrawLine
            : D.stopLine,
      };
    default:
      return line.word !== undefined && MACHINE_WORDS.has(line.word)
        ? line
        : { ...line, text: D.otherLine };
  }
}

/** The head's state words, a mark by role, and when it started (and ended): a laptop run's, either page's. */
export function corpusState(
  liveness: LivenessView,
  status: 'running' | 'succeeded' | 'failed',
  marked: { at: number } | null,
  waiting: { until: number } | null,
  startedAt: number,
  finishedAt: number | null,
  timeZone: string | undefined,
): string {
  const parts = [
    marked !== null
      ? D.markedByAdmin(clock(marked.at, timeZone))
      : headBadge(liveness, status, null, timeZone).words.toLowerCase(),
  ];
  if (marked === null && waiting !== null && liveness.state === 'waiting') {
    parts.push(D.waitingByAdmin(clock(waiting.until, timeZone)));
  }
  parts.push(D.started(clock(startedAt, timeZone)));
  if (finishedAt !== null) parts.push(D.finished(clock(finishedAt, timeZone)));
  return parts.join(' · ');
}

/** *What to check* on a quiet corpus run: the three rows the page draws. */
function quietChecks(campaignId: string | null): string[] {
  return [
    `${W.checkTerminal}: ${W.checkTerminalBody}`,
    `${W.checkLogFile}: ${W.checkLogFileBody} ${
      campaignId === null ? W.logPathUnknown : W.logPath(campaignId)
    }`,
    `${W.checkConvex}: ${W.checkConvexBody}`,
  ];
}

const isQuiet = (l: LivenessView) =>
  l.state === 'late' || l.state === 'stalled' || l.state === 'waiting' || l.state === 'notRecorded';

/** A corpus run's page (a pass, or a run listed on its own) — `RunView`'s facts. */
export function corpusRunFacts(
  view: RunView,
  liveness: LivenessView,
  timeZone?: string,
): DiagnosisFacts {
  const { doc } = view;
  const pass = passOfRun(doc);
  const ended = doc.status !== 'running' || view.marked !== null;
  const what =
    view.parent !== null && pass !== null
      ? D.passOf(pass, view.parent.title)
      : D.run(doc.campaignPass ?? doc.label);
  return {
    what: view.dryRun === true ? `${what}, ${D.dryRun}` : what,
    where: D.laptop(doc.deployment, doc.isProd),
    state: corpusState(
      liveness,
      doc.status,
      view.marked,
      view.waiting,
      doc.startedAt,
      doc.finishedAt ?? null,
      timeZone,
    ),
    error: doc.error ?? null,
    failures: doc.failures
      .slice(0, DIAGNOSIS_FAILURES)
      .map((f) => ({ key: f.key ?? null, reason: `${f.stage}: ${f.reason}` })),
    failuresTotal: doc.failuresTotal,
    counts: doc.counts.map((c) => ({ name: humanize(c.name), value: c.value })),
    check: !ended && isQuiet(liveness) ? quietChecks(doc.campaignId ?? null) : [],
  };
}

/**
 * A campaign's page: the campaign, and the run its tail shows (its running pass, a pass picked in
 * the table, or the campaign's own row). The counts and the failure keys are the current pass's,
 * as *Outcome so far* draws them; the reasons live on the pass's own page.
 *
 * **A pass picked in the table that isn't the current one** (an earlier merge, say, while the load
 * is stalled) is described by its own row: its state, its times, its in / up and failed figures,
 * then the campaign's state as context. The log is that pass's, so a prompt that gave it the
 * campaign's state (*stalled*) or the current pass's counts would point an assistant at the wrong
 * run.
 */
export function corpusCampaignFacts(
  view: CampaignView,
  liveness: LivenessView,
  shown: { pass: PassRowView | undefined },
  timeZone?: string,
): DiagnosisFacts {
  const row = view.row;
  const scope = row.scope === null ? W.scopeNotRecorded.toLowerCase() : W.scope(row.scope.pass);
  const campaign = D.campaign(row.title, scope);
  const what = shown.pass === undefined ? campaign : `${D.passOf(shown.pass.pass, row.title)}`;
  const current = view.current;
  const passes = `passes: ${view.passes
    .map(
      (p) =>
        `${p.pass} (${p.by === 'hand' ? 'by hand' : 'script'}): ${PASS_STATE_WORDS[p.state] ?? p.state}`,
    )
    .join(', ')}`;
  const ended = row.status !== 'running' || view.marked !== null;
  const campaignState = corpusState(
    liveness,
    row.status,
    view.marked,
    view.waiting,
    row.startedAt,
    row.finishedAt,
    timeZone,
  );
  const base = {
    what: row.dryRun ? `${what}, ${D.dryRun}` : what,
    where:
      view.deployment === undefined
        ? D.laptopUnknown
        : D.laptop(view.deployment, view.isProd === true),
    error: null,
  };
  const picked = shown.pass;
  if (picked !== undefined && (current === null || picked.run?.id !== current.runId)) {
    const run = picked.run;
    const own: string[] = [PASS_STATE_WORDS[picked.state] ?? picked.state];
    if (run !== null) {
      own.push(D.started(clock(run.startedAt, timeZone)));
      if (run.finishedAt !== null) own.push(D.finished(clock(run.finishedAt, timeZone)));
    }
    return {
      ...base,
      state: [D.thisPass(own.join(' · ')), D.theCampaign(campaignState), passes].join(' · '),
      failures: [],
      failuresTotal: run?.failed ?? 0,
      counts:
        run === null || run.inUp === null
          ? []
          : [
              { name: `${picked.pass}: in`, value: run.inUp.in },
              { name: `${picked.pass}: up`, value: run.inUp.up },
            ],
      check: [],
    };
  }
  return {
    ...base,
    state: [campaignState, passes].join(' · '),
    failures:
      current === null
        ? []
        : current.failures.keys
            .slice(0, DIAGNOSIS_FAILURES)
            .map((key) => ({ key, reason: `in the ${current.pass} pass` })),
    failuresTotal: current?.failures.total ?? 0,
    counts:
      current === null
        ? []
        : current.counts.map((c) => ({
            name: `${current.pass}: ${humanize(c.name)}`,
            value: c.value,
          })),
    check: !ended && isQuiet(liveness) ? quietChecks(row.campaignId) : [],
  };
}

/** An imagery attempt's machine log (board 6.4): the granule, the attempt, and its verdict. */
export function imageryAttemptFacts(
  granule: GranuleView,
  attempt: AttemptView,
  timeZone?: string,
): DiagnosisFacts {
  const state = [VERDICT_WORDS[attempt.verdict].words];
  if (attempt.exitCode !== null) state.push(D.exit(attempt.exitCode));
  if (attempt.oomKilled === true) state.push(D.outOfMemory);
  state.push(D.started(clock(attempt.startedAt ?? attempt.spawnedAt, timeZone)));
  if (attempt.exitedAt !== null) state.push(D.finished(clock(attempt.exitedAt, timeZone)));
  const counts = [
    { name: 'attempts on this granule', value: granule.row.attempts },
    { name: 'times Fly turned it down', value: granule.row.refusals },
    ...(attempt.machineMs === null
      ? []
      : [{ name: 'machine seconds', value: Math.round(attempt.machineMs / 1000) }]),
  ];
  return {
    what: `${D.cut(granule.row.granuleId, attempt.attempt)} (${granule.row.mission}, captured ${granule.row.capturedAt})`,
    where: D.fly(attempt.machineName),
    state: state.join(' · '),
    error: attempt.error ?? granule.row.lastError,
    failures: [],
    failuresTotal: 0,
    counts,
    check: imageryChecks(granule.attempts, granule.row.refusals).map(
      (c) => `${c.label}: ${c.body}`,
    ),
  };
}

/** A cron run's log (Weather's pane, and every cron's runs drawer). */
export function cronRunFacts(run: CronRunRow, timeZone?: string): DiagnosisFacts {
  const open = run.chain !== null && run.chain.open > 0;
  const state = [
    open ? D.chainOpen(run.chain?.open ?? 0) : RUN_OUTCOME_WORDS[run.outcome].toLowerCase(),
    D.started(clock(run.startedAt, timeZone)),
    ...(open ? [] : [D.finished(clock(run.finishedAt, timeZone))]),
    ...(run.trigger === 'manual' ? [D.pressed] : []),
    ...(run.detail === null ? [] : [run.detail]),
  ];
  const causes = run.causes;
  return {
    what: run.season === null ? D.cron(run.job) : `${D.cron(run.job)}, season ${run.season}`,
    where: D.convex,
    state: state.join(' · '),
    error: run.error,
    failures: causes.slice(0, DIAGNOSIS_FAILURES).map((c) => ({
      key: c.sampleKey ?? null,
      reason: `${causeWords[c.cause]} (${c.count.toLocaleString('en-US')}): ${c.sampleText}`,
    })),
    // One line a cause, its own count inside: the total is of causes, so the list is never short.
    failuresTotal: causes.length,
    counts: Object.entries(run.counts ?? {}).map(([name, value]) => ({
      name: humanize(name),
      value,
    })),
    check: [],
  };
}
