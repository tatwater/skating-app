/**
 * **The corpus campaign's own row** (D341, B01-8a) — `scripts/etl/run-corpus.sh` opens it before its
 * first pass, beats it between passes, and closes it with its exit status, so Machinery can draw the
 * campaign whole: what it was asked (its flags), what it planned (the passes in order, a skipped one
 * with why), where it is, and how it ended. Each pass's own row points at it (`RUN_CORPUS_PARENT`).
 *
 * Each verb takes `--prod` (before any `--`) to reach production, and proves its target first.
 *
 *   pnpm --silent --filter @skating/run-log campaign open <campaignId> --plan=<pass,…> \
 *       [--hand=<pass,…>] [--skipped=<pass>:<why>]… [-- <the script's flags>…]
 *       → prints the new row's id on stdout, and nothing else
 *   pnpm --silent --filter @skating/run-log campaign pass <runId> <pass>
 *       → a heartbeat and a "starting" line; prints `stop` when the console asked the campaign to stop
 *   pnpm --silent --filter @skating/run-log campaign skip <runId> <pass> <why…>
 *   pnpm --silent --filter @skating/run-log campaign close <runId> --exit=<code> [--last-pass=<pass>]
 *
 * **Every verb exits 0 whatever Convex says once its target is proven**: a campaign must never
 * fail because its row couldn't be written. A deployment that predates the campaign row refuses the
 * open; the CLI says so on stderr, prints nothing, and the script carries on with no campaign row (its
 * passes then list on their own). A malformed command line exits 2, and a target that isn't proven
 * exits 1, said on stderr, except under a campaign that has proven its own ({@link campaignMain}).
 * Through `pnpm --filter … campaign` a shell sees either as 1 (pnpm reports any failing script so);
 * `run-corpus.sh` reads only zero or not.
 */

import type { DeploymentTarget } from './deployment';
import type { ConvexRunner } from './deploymentTier';
import type { ConvexCaller, RunEventLine } from './runLogger';

import process from 'node:process';
import { convexRun } from './convexRun';
import { resolveTarget, TARGET_TIER_VARIABLE } from './deploymentTier';
import { eventText, RUN_LOG_CALL_TIMEOUT_MS, readDirectives } from './runLogger';

/** A planned pass, as the campaign row stores it. */
export interface PlannedPass {
  pass: string;
  by: 'script' | 'hand';
  skipped?: string;
}

/** What the CLI needs from the world — injectable, so every verb is tested without a deployment. */
export interface CampaignDeps {
  call: ConvexCaller;
  target: () => DeploymentTarget;
  /** stdout: the run id from `open`, `stop` from `pass`. */
  out: (text: string) => void;
  /** stderr. */
  warn: (text: string) => void;
  now?: () => number;
}

const USAGE = [
  'usage: campaign open <campaignId> --plan=<pass,…> [--hand=<pass,…>] [--skipped=<pass>:<why>]… [-- <flags>…]',
  '       campaign pass <runId> <pass>',
  '       campaign skip <runId> <pass> <why…>',
  '       campaign close <runId> --exit=<code> [--last-pass=<pass>]',
].join('\n');

/** `--name=value`'s value, the last one given. */
function option(args: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  return [...args]
    .reverse()
    .find((a) => a.startsWith(prefix))
    ?.slice(prefix.length);
}

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/**
 * The plan from the command line: the script's passes in order, then the by-hand ones, each skipped
 * pass with its reason. A skip naming a pass that isn't planned is dropped — the plan is the list.
 */
export function planOf(args: readonly string[]): PlannedPass[] {
  const skipped = new Map<string, string>();
  for (const arg of args) {
    if (!arg.startsWith('--skipped=')) continue;
    const value = arg.slice('--skipped='.length);
    const at = value.indexOf(':');
    if (at <= 0) continue;
    skipped.set(value.slice(0, at), value.slice(at + 1).trim() || 'skipped');
  }
  const entry = (pass: string, by: PlannedPass['by']): PlannedPass => {
    const why = skipped.get(pass);
    return why === undefined ? { pass, by } : { pass, by, skipped: why };
  };
  return [
    ...list(option(args, 'plan')).map((p) => entry(p, 'script')),
    ...list(option(args, 'hand')).map((p) => entry(p, 'hand')),
  ];
}

/** The error a campaign that ended non-zero closes with. */
export function stoppedAt(exitCode: number, lastPass: string | undefined): string {
  return lastPass
    ? `Stopped at ${lastPass} (exit ${exitCode})`
    : `Stopped before its first pass (exit ${exitCode})`;
}

export function campaignFromCommandLine(args: readonly string[], deps: CampaignDeps): number {
  const [verb, subject, ...rest] = args;
  const now = deps.now ?? Date.now;
  const line = (kind: RunEventLine['kind'], text: string): RunEventLine => ({
    kind,
    text: eventText(text),
    loggedAt: now(),
  });
  /** Bookkeeping never breaks the campaign: a refused write is a warning, never an exit status. */
  const attempt = <T>(what: string, fn: () => T): T | undefined => {
    try {
      return fn();
    } catch (err) {
      deps.warn(
        `[run-log] campaign ${what} failed (the campaign itself is unaffected): ${
          err instanceof Error ? err.message : String(err)
        }\n`,
      );
      return undefined;
    }
  };
  /**
   * Every call is bookkeeping, so it is bounded as the run logger's are (D369): one beat, then given
   * up with a warning. A verb makes at most four — the proof of its target (`campaignMain`, bounded
   * the same) and up to three of its own (the close: its finish, a finish without the exit code
   * should the first be refused, its log line) — and the script's own limit on the open and the
   * close is a backstop past all four (`run-corpus.sh`'s `RUN_CORPUS_CAMPAIGN_CALL_LIMIT`).
   */
  const call = <T>(fn: string, args: unknown): T =>
    deps.call<T>(fn, args, { timeoutMs: RUN_LOG_CALL_TIMEOUT_MS });
  const append = (runId: string, events: RunEventLine[]) =>
    attempt('log', () => call('runEvents:append', { runId, events }));

  if (subject === undefined || subject.length === 0) {
    deps.warn(`${USAGE}\n`);
    return 2;
  }

  switch (verb) {
    case 'open': {
      const dash = rest.indexOf('--');
      const options = dash === -1 ? rest : rest.slice(0, dash);
      const flags = dash === -1 ? [] : rest.slice(dash + 1);
      const plan = planOf(options);
      if (plan.length === 0) {
        deps.warn(`${USAGE}\n`);
        return 2;
      }
      const target = deps.target();
      const runId = attempt('open', () =>
        call<string>('importRuns:start', {
          kind: 'corpus_campaign',
          label: `Corpus campaign ${subject}`,
          campaignId: subject,
          deployment: target.label,
          isProd: target.isProd,
          stages: [],
          // A campaign's intent is always the whole corpus; what it achieved is its passes' rows.
          scope: { pass: 'full-canonical', complete: true },
          campaign: { flags, plan },
        }),
      );
      if (typeof runId !== 'string' || runId.length === 0) return 0;
      // The id first, the moment the row exists: a script that gives up on the open later (its log
      // line below hung) still learns the row it made, and closes it.
      deps.out(`${runId}\n`);
      const script = plan.filter((p) => p.by === 'script');
      const skips = script.filter((p) => p.skipped !== undefined);
      append(runId, [
        line(
          'start',
          `Campaign started · ${flags.length > 0 ? flags.join(' ') : 'no flags'} · ` +
            `${script.length} passes planned${skips.length > 0 ? `, ${skips.length} to skip` : ''}`,
        ),
        ...skips.map((p) => line('stage', `Pass ${p.pass} will be skipped: ${p.skipped}`)),
      ]);
      return 0;
    }
    case 'pass': {
      const pass = rest[0];
      if (pass === undefined) break;
      attempt('heartbeat', () => call('importRuns:progress', { runId: subject }));
      const answer = append(subject, [line('stage', `Pass ${pass} starting`)]);
      if (readDirectives(answer).stop) {
        append(subject, [
          line('warn', `Asked to stop in the console: stopping before pass ${pass}`),
        ]);
        deps.out('stop\n');
      }
      return 0;
    }
    case 'skip': {
      const [pass, ...why] = rest;
      if (pass === undefined) break;
      append(subject, [
        line('stage', `Pass ${pass} skipped${why.length > 0 ? `: ${why.join(' ')}` : ''}`),
      ]);
      return 0;
    }
    case 'close': {
      const exitText = option(rest, 'exit');
      const exitCode = Number(exitText);
      if (exitText === undefined || !Number.isInteger(exitCode)) break;
      const lastPass = option(rest, 'last-pass') || undefined;
      const status = exitCode === 0 ? 'succeeded' : 'failed';
      const error = exitCode === 0 ? undefined : stoppedAt(exitCode, lastPass);
      const base = { runId: subject, status, ...(error !== undefined && { error }) };
      const campaign = { exitCode, ...(lastPass !== undefined && { lastPass }) };
      const closed = attempt('close', () => {
        call('importRuns:finish', { ...base, campaign });
        return true;
      });
      // A finish that refused the exit code still closes the row with its status.
      if (closed === undefined) attempt('close', () => call('importRuns:finish', base));
      append(subject, [line('close', error === undefined ? 'Succeeded' : `Failed: ${error}`)]);
      return 0;
    }
  }
  deps.warn(`${USAGE}\n`);
  return 2;
}

/**
 * The command line's own `--prod` (before any `--`: what follows is the campaign's flags, which may
 * carry one too), and the rest.
 */
export function ownProd(args: readonly string[]): { prod: boolean; rest: string[] } {
  const cut = args.indexOf('--');
  const own = cut < 0 ? [...args] : args.slice(0, cut);
  const tail = cut < 0 ? [] : args.slice(cut);
  return { prod: own.includes('--prod'), rest: [...own.filter((a) => a !== '--prod'), ...tail] };
}

/**
 * **The command line as run**: its own `--prod`, the target opened and proven, then the verb. A
 * refusal is never silent (B07-6): it says why on stderr and exits 1, unless the caller is a
 * campaign that has already proven its own target (`RUN_TARGET_TIER` set by `run-corpus.sh`'s
 * `confirm-target`): its passes each prove theirs and record their own rows, so the campaign row
 * missing is said and the campaign goes on (exit 0).
 */
export function campaignMain(
  argv: readonly string[],
  run: ConvexRunner = convexRun,
  env: Readonly<Record<string, string | undefined>> = process.env,
  out: (text: string) => void = (text) => process.stdout.write(text),
  warn: (text: string) => void = (text) => process.stderr.write(text),
): number {
  const { prod, rest } = ownProd(argv);
  // The proof is bookkeeping too: bounded as the verb's own calls are (below), so it can't outlast
  // the shell's limit on the verb and leave the row open.
  const opened = resolveTarget(run, prod, { env, proofTimeoutMs: RUN_LOG_CALL_TIMEOUT_MS });
  if (!opened.ok) {
    const proven = (env[TARGET_TIER_VARIABLE] ?? '') !== '';
    warn(
      proven
        ? `[run-log] campaign: the campaign's own row was not written: ${opened.why}. Its passes prove their own target and keep their own rows.\n`
        : `[run-log] campaign: ${opened.why}.\n`,
    );
    return proven ? 0 : 1;
  }
  return campaignFromCommandLine(rest, {
    call: opened.opened.call,
    target: () => opened.opened.target,
    out,
    warn,
  });
}

if (import.meta.main) process.exitCode = campaignMain(process.argv.slice(2));
