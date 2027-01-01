/**
 * `run-corpus.sh`'s log (B01-7a): every line stamped, every pass carrying the campaign id, and the
 * exit status still the script's own — the `| tee` trap its header records is the one this must not
 * reopen. The script runs for real, from a copy in a temp directory, against a `pnpm` on `PATH`
 * that records its arguments and fails the pass it is told to.
 *
 * And its campaign row (B01-8a, D341): opened with the flags and the plan, beaten before each pass,
 * closed with the real exit status on every path — success, a failing pass, a refused merge, a stop
 * asked in the console, a Ctrl-C, a SIGTERM, a hang-up — and never able to change that status, even
 * when the campaign CLI fails or is missing. The fake `pnpm` answers the campaign CLI's verbs as the
 * real one would.
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../run-corpus.sh', import.meta.url));

/** ISO 8601 to the second, with its offset, then one space. */
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4} /;

/**
 * Stands in for `pnpm`. The campaign CLI (`--silent --filter @skating/run-log campaign …`) is
 * recorded to `$CAMPAIGN_CALLS` and answered per `$CAMPAIGN_MODE`; every other call is a pass:
 * recorded to `$CALLS` (and the pass's environment to `$ENVS`), writing the merge's manifest unless
 * `$NO_MANIFEST`, failing `$FAIL_ON`, sleeping in `$SLEEP_ON` (for the interrupt). `confirm-target` is
 * recorded to `$CONFIRMS` and answers the tier `--prod` asks for and a name, or refuses under
 * `$TARGET_MODE=none` (or answers no name under `$TARGET_MODE=nameless`, and nothing, a launcher's
 * line or a tier alone under `empty`, `garbage`, `tierOnly`); each pass's
 * `RUN_TARGET_TIER` and `RUN_TARGET_NAME` go to `$TIERS`.
 */
const FAKE_PNPM = `#!/usr/bin/env bash
if [ "$1" = "--silent" ] && [ "$3" = "@skating/run-log" ] && [ "$4" = "confirm-target" ]; then
  shift 4
  printf 'confirm-target %s\\n' "$*" >> "$CONFIRMS"
  if [ "\${TARGET_MODE:-}" = none ]; then
    echo "[confirm-target] refusing: the deployment that answered states no tier (DEPLOYMENT_TIER is unset)" >&2
    exit 1
  fi
  if [ "\${TARGET_MODE:-}" = nameless ]; then
    if [ "$1" = --prod ]; then echo "production -"; else echo "dev -"; fi
    exit 0
  fi
  case "\${TARGET_MODE:-}" in
    empty) exit 0 ;;
    garbage) echo "> @skating/run-log confirm-target"; exit 0 ;;
    tierOnly) echo "dev"; exit 0 ;;
  esac
  if [ "$1" = --prod ]; then echo "production diligent-guanaco-965"; else echo "dev agile-bee-397"; fi
  exit 0
fi
if [ "$1" = "--silent" ] && [ "$3" = "@skating/run-log" ] && [ "$4" = "campaign" ]; then
  shift 4
  printf '%s\\n' "$*" >> "$CAMPAIGN_CALLS"
  # The CLI's own --prod (before any --), recorded above; the verb follows it.
  if [ "$1" = --prod ]; then shift; fi
  if [ "$1" = close ] && [ -n "\${CLOSE_DETACHED:-}" ]; then
    # The CLI's tee, as it is: Node, its convex command in a group of its own, a signal passed on.
    exec node "$(dirname "$0")/tee-like.cjs" "$FAKE_GROUPS"
  fi
  case "\${CAMPAIGN_MODE:-ok}" in
    missing) echo "ERR_PNPM_NO_SCRIPT Missing script: campaign" >&2; exit 1 ;;
    garbage) if [ "$1" = open ] && [ -z "\${GARBAGE_EMPTY:-}" ]; then echo "> @skating/run-log campaign"; fi; exit 0 ;;
    failing) echo "[run-log] campaign $1 failed (the campaign itself is unaffected)" >&2; exit 1 ;;
  esac
  case "$1" in
    open|close)
      # A slow open or close: the row's call under way, its group noted for the suite's cleanup.
      slow="$(printf '%s' "$1" | tr a-z A-Z)_SLEEP"
      if [ -n "\${!slow:-}" ]; then
        ps -o pgid= -p $$ >> "$FAKE_GROUPS"
        echo "$1 under way" >&2
        sleep "\${!slow}"
        echo "landed $1" >> "$CAMPAIGN_CALLS"
      fi
      ;;
  esac
  case "$1" in
    open)
      echo "run123"
      # The CLI prints the id the moment the row exists; its log line after it may hang.
      if [ -n "\${OPEN_HANGS_AFTER_ID:-}" ]; then
        ps -o pgid= -p $$ >> "$FAKE_GROUPS"
        sleep 30
      fi
      ;;
    close) if [ -n "\${CLOSE_FAILS:-}" ]; then exit 9; fi ;;
    pass) if [ -n "\${STOP_BEFORE:-}" ] && [ "$3" = "\${STOP_BEFORE}" ]; then echo stop; fi ;;
  esac
  exit 0
fi
echo "$*" >> "$CALLS"
echo "$3 tier=\${RUN_TARGET_TIER:-} name=\${RUN_TARGET_NAME:-}" >> "$TIERS"
echo "$3 pass=\${RUN_CORPUS_PASS:-} parent=\${RUN_CORPUS_PARENT:-}" >> "$ENVS"
for arg in "$@"; do
  if [ "$arg" = "merge" ] && [ -z "\${NO_MANIFEST:-}" ]; then
    mkdir -p .scratch/merge; echo '{}' > .scratch/merge/merge-manifest.json
  fi
  if [ -n "\${SLEEP_ON:-}" ] && [ "$arg" = "$SLEEP_ON" ]; then
    if [ -n "\${ZERO_ON_SIGNAL:-}" ]; then
      # The laptop's launcher, as measured: the pass is interrupted and \`pnpm\` reports 0.
      sleep 30 >/dev/null 2>&1 &
      sleeper=$!
      trap 'kill "$sleeper" 2>/dev/null; exit 0' INT TERM HUP
      echo "sleeping in $SLEEP_ON"
      wait "$sleeper"
      exit 0
    fi
    echo "sleeping in $SLEEP_ON"
    sleep 30
  fi
  if [ -n "\${FAIL_ON:-}" ] && [ "$arg" = "$FAIL_ON" ]; then
    echo "boom: $FAIL_ON failed" >&2
    printf 'last words, no newline' >&2
    exit 3
  fi
done
echo "ran $*"
`;

/**
 * Stands in for the campaign CLI's tee (`run-log`'s `tee.ts`): Node, so it hears a signal the shell
 * ignored (Node resets them), its command started in a group of its own (noted for the cleanup), and
 * a SIGINT, SIGTERM or SIGHUP passed on to that group before it exits. A SIGKILL of it leaves the
 * command running, as it would the real one.
 */
const TEE_LIKE = `
const { spawn } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const command = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
appendFileSync(process.argv[2], command.pid + '\\n');
process.stderr.write('close under way\\n');
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    try { process.kill(-command.pid, signal); } catch {}
    process.exit(1);
  });
}
command.on('exit', () => process.exit(0));
`;

const dirs: string[] = [];
/** The process groups a slow open or close ran in: a call the script failed to end is ended here. */
const groupsOf = (dir: string) => {
  const file = join(dir, 'groups.txt');
  return existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .map((l) => Number(l.trim()))
        .filter((n) => Number.isInteger(n) && n > 1)
    : [];
};
const alive = (group: number) => {
  try {
    process.kill(-group, 0);
    return true;
  } catch {
    return false;
  }
};
/** This suite's own group, never killed in cleanup (a call left in it would be a script's bug). */
const OWN_GROUP = Number(
  spawnSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout.trim(),
);
/** Whether a group is gone within a few seconds (a signaled process takes a moment to be reaped). */
async function gone(group: number): Promise<boolean> {
  const deadline = Date.now() + 3_000;
  while (alive(group) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  return !alive(group);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    for (const group of groupsOf(dir)) {
      if (group === OWN_GROUP) continue;
      try {
        process.kill(-group, 'SIGKILL');
      } catch {
        // Already gone: the usual case.
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

type Env = Record<string, string>;

/** A temp copy of the script with the fake `pnpm` first on `PATH`. */
function harness(env: Env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'run-corpus-'));
  dirs.push(dir);
  const etl = join(dir, 'etl');
  const bin = join(dir, 'bin');
  spawnSync('mkdir', ['-p', etl, bin]);
  copyFileSync(SCRIPT, join(etl, 'run-corpus.sh'));
  writeFileSync(join(bin, 'pnpm'), FAKE_PNPM);
  writeFileSync(join(bin, 'tee-like.cjs'), TEE_LIKE);
  chmodSync(join(bin, 'pnpm'), 0o755);
  const files = {
    CALLS: join(dir, 'calls.txt'),
    CAMPAIGN_CALLS: join(dir, 'campaign.txt'),
    ENVS: join(dir, 'envs.txt'),
    CONFIRMS: join(dir, 'confirms.txt'),
    TIERS: join(dir, 'tiers.txt'),
    FAKE_GROUPS: join(dir, 'groups.txt'),
  };
  for (const file of Object.values(files)) writeFileSync(file, '');
  const childEnv: Env = {
    ...(process.env as Env),
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    ...files,
    ...env,
  };
  // The suite's own environment must not leak a campaign into the script's passes.
  delete childEnv.RUN_CORPUS_PASS;
  delete childEnv.RUN_CORPUS_PARENT;
  delete childEnv.RUN_TARGET_TIER;
  delete childEnv.RUN_TARGET_NAME;
  const lines = (file: string) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.length > 0);
  const read = (campaignId: string, status: number | null, stdout: string) => {
    const logFile = join(etl, '.scratch', 'merge', `run-${campaignId}.log`);
    const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    return {
      status,
      stdout,
      log,
      logLines: log.split('\n').filter((l) => l.length > 0),
      calls: lines(files.CALLS),
      campaign: lines(files.CAMPAIGN_CALLS),
      envs: lines(files.ENVS),
      confirms: lines(files.CONFIRMS),
      tiers: lines(files.TIERS),
    };
  };
  return { dir, script: join(etl, 'run-corpus.sh'), env: childEnv, read };
}

/**
 * Runs the script in its own process group, as a terminal gives it, and at each step waits for the
 * step's marker in its output, then sends the step's signal to the whole group (so it reaches every
 * process the terminal's would). The exit is bounded inside the test's own limit, and the group is
 * killed after, so a script that outlives its signals fails here and still reaches the cleanup.
 */
async function signaled(
  h: ReturnType<typeof harness>,
  args: string[],
  steps: readonly { after: string; signal: NodeJS.Signals }[],
) {
  const child = spawn('bash', [h.script, ...args], {
    env: h.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let spawnError = '';
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk);
  });
  child.on('error', (err) => {
    spawnError = String(err);
  });
  const exited = new Promise<number | null>((resolve) =>
    child.on('exit', (status) => resolve(status)),
  );
  let status: number | null;
  try {
    for (const step of steps) {
      const deadline = Date.now() + 15_000;
      while (!stdout.includes(step.after) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(stdout, spawnError || stdout).toContain(step.after);
      process.kill(-(child.pid as number), step.signal);
    }
    let timer: NodeJS.Timeout | undefined;
    status = await Promise.race([
      exited,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`run-corpus.sh outlived its signals by 15 s: ${stdout}`)),
          15_000,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  } finally {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    } catch {
      // The group is already gone: the usual case.
    }
  }
  return h.read(args[0] as string, status, stdout);
}

function runCorpus(args: string[], env: Env = {}) {
  const h = harness(env);
  const result = spawnSync('bash', [h.script, ...args], { encoding: 'utf8', env: h.env });
  return h.read(args[0] as string, result.status, result.stdout);
}

/** The pass names the fake saw, in order — the third word of each call. */
const passes = (calls: string[]) => calls.map((c) => c.split(' ')[2]);

describe('run-corpus.sh', () => {
  it('stamps every line of its log and its terminal, and gives every pass the campaign', () => {
    const run = runCorpus(['c-ok', '--without-corpus']);

    expect(run.status).toBe(0);
    expect(run.logLines.length).toBeGreaterThan(10);
    for (const line of run.logLines) expect(line).toMatch(STAMP);
    for (const line of run.stdout.split('\n').filter((l) => l.length > 0)) {
      expect(line).toMatch(STAMP);
    }
    // The passes' own output is stamped as it passes through, not only the script's headings.
    expect(run.log).toMatch(/T\d{2}:\d{2}:\d{2}[+-]\d{4} ran --filter @skating\/etl merge/);

    // The masks and the landmark match join the campaign, as the merge and the loads always did.
    expect(run.calls).toEqual([
      '--filter @skating/admin-areas build-region --campaign=c-ok',
      '--filter @skating/etl merge --campaign=c-ok',
      '--filter @skating/etl load .scratch/merge/bodies.ndjson --campaign=c-ok',
      '--filter @skating/etl landmarks --refresh-bodies --without-corpus --campaign=c-ok',
      '--filter @skating/etl load-landmarks --campaign=c-ok --apply --without-corpus',
      // The prominence restore, last (B01-7b, D332): a pass of its own now, not a printed step.
      '--filter @skating/etl backfill-cells --campaign=c-ok',
    ]);
    // And the by-hand passes it prints are worded to join it too.
    expect(run.log).toContain('prune-floor --campaign=c-ok');
    expect(run.log).toContain('seed-standing --campaign=c-ok');
    expect(run.log).toContain('retire-absorbed \\');
    expect(run.log).not.toContain('waterBodies:backfillCells');
    // The bodies the campaign stopped emitting (B01-7b): a dry run, its apply form beside it.
    // Each of its calls goes through run-log's pinned route, proven again and held to the
    // deployment this campaign proved: never a bare `convex run`.
    expect(run.log).toContain(
      'out=$(RUN_TARGET_TIER="$tier" RUN_TARGET_NAME="$name" pnpm --silent --filter @skating/run-log call $prod waterBodies:pruneNotInCampaign "$args") || break',
    );
    expect(run.log).not.toContain('convex run');
    expect(run.log).toContain("prod=''");
    expect(run.log).toContain("tier='dev'");
    expect(run.log).toContain("name='agile-bee-397'");
    expect(run.log).toContain(`args='{"campaignId":"c-ok","apply":false}'`);
    // No trailing comment on a line meant to be pasted (zsh reads one as words).
    expect(run.log).not.toMatch(/args='[^\n]*'\s+#/);
  });

  it('exits with the failing pass’s own status, its last words logged and stamped', () => {
    const run = runCorpus(['c-fail', '--skip-landmarks'], { FAIL_ON: 'load' });

    // The status is the pass's, not tee's 0 and not the stamper's.
    expect(run.status).toBe(3);
    // Nothing after the failure ran, and nothing claims the campaign completed.
    expect(passes(run.calls)).toEqual(['build-region', 'merge', 'load']);
    expect(run.log).not.toContain('complete');
    // The lines a failing run most needs kept — the last ones, the very last with no newline.
    const tail = run.logLines.slice(-2);
    expect(tail[0]).toMatch(STAMP);
    expect(tail[0]).toContain('boom: load failed');
    expect(tail[1]).toMatch(STAMP);
    expect(tail[1]).toContain('last words, no newline');
  });

  it('fails a pipeline inside it on any stage, not only the last (pipefail)', () => {
    // The script's own `set -euo pipefail` line, held to: a failing producer piped into a consumer
    // that succeeds must still stop the run.
    const flags = readFileSync(SCRIPT, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('set '));
    expect(flags).toEqual(['set -euo pipefail']);
    const probe = spawnSync('bash', ['-c', `${flags[0]}; false | cat; echo unreachable`], {
      encoding: 'utf8',
    });
    expect(probe.status).toBe(1);
    expect(probe.stdout).not.toContain('unreachable');
  });

  describe('which deployment (B07-5)', () => {
    it('proves dev before anything runs, and holds every pass to it', () => {
      const run = runCorpus(['c-dev', '--without-corpus']);
      expect(run.status).toBe(0);
      expect(run.confirms).toEqual(['confirm-target ']);
      expect(run.tiers.length).toBe(run.calls.length);
      for (const t of run.tiers) expect(t).toMatch(/ tier=dev name=agile-bee-397$/);
      for (const c of [...run.calls, ...run.campaign]) expect(c).not.toContain('--prod');
      expect(run.log).toContain('on dev (agile-bee-397) — watch it at');
    });

    it('with --prod: production proven first, and --prod on every pass and every row call', () => {
      const run = runCorpus(['c-prod', '--without-corpus', '--prod']);
      expect(run.status).toBe(0);
      expect(run.confirms).toEqual(['confirm-target --prod']);
      expect(run.calls.length).toBeGreaterThan(5);
      for (const c of run.calls) expect(c.split(' ')).toContain('--prod');
      for (const t of run.tiers) expect(t).toMatch(/ tier=production name=diligent-guanaco-965$/);
      expect(run.campaign.length).toBeGreaterThan(2);
      for (const c of run.campaign) expect(c).toMatch(/^--prod /);
      // The printed by-hand steps carry it too, so a pasted one reaches the same deployment.
      expect(run.log).toContain('prune-floor --campaign=c-prod --prod');
      expect(run.log).toContain('gazetteer.csv --prod');
      expect(run.log).toContain("prod='--prod'");
      expect(run.log).toContain("name='diligent-guanaco-965'");
    });

    it('a deployment that gives no name holds the passes to its tier alone', () => {
      const run = runCorpus(['c-old', '--without-corpus'], { TARGET_MODE: 'nameless' });
      expect(run.status).toBe(0);
      for (const t of run.tiers) expect(t).toMatch(/ tier=dev name=$/);
      expect(run.log).toContain('on dev — watch it at');
      expect(run.log).toContain("name=''");
    });

    it.each([
      ['empty', []],
      ['garbage', []],
      ['tierOnly', []],
      ['nameless', ['--prod']],
    ])(
      'refuses an answer that is no tier and name (%s): the hold never turns off',
      (mode, flags) => {
        const run = runCorpus(['c-bad', '--without-corpus', ...flags], { TARGET_MODE: mode });
        expect(run.status).toBe(1);
        expect(run.calls).toEqual([]);
        expect(run.campaign).toEqual([]);
        expect(run.log).toBe('');
      },
    );

    it('refuses a deployment that states no tier before the log, the row or any pass', () => {
      const run = runCorpus(['c-none', '--without-corpus'], { TARGET_MODE: 'none' });
      expect(run.status).toBe(1);
      expect(run.calls).toEqual([]);
      expect(run.campaign).toEqual([]);
      expect(run.log).toBe('');
    });
  });

  describe('the campaign’s own row (D341)', () => {
    it('opens with the flags and the plan, beats each pass, and closes with exit 0', () => {
      const run = runCorpus(['c-row', '--without-corpus', '--refresh']);

      expect(run.status).toBe(0);
      expect(run.campaign).toEqual([
        'open c-row --plan=build-region,merge,load,load-sub-areas,landmarks,load-landmarks,load-landmark-names,backfill-cells ' +
          '--hand=prune-floor,seed-standing,retire-absorbed ' +
          '--skipped=load-sub-areas:no --actor given ' +
          '--skipped=load-landmark-names:built without the corpus ' +
          '-- --without-corpus --refresh',
        'pass run123 build-region',
        'pass run123 merge',
        'pass run123 load',
        // The fake merge wrote no sub-areas: skipped at run time, with why.
        'skip run123 load-sub-areas the merge emitted no sub-areas',
        'pass run123 landmarks',
        'pass run123 load-landmarks',
        'pass run123 backfill-cells',
        'close run123 --exit=0 --last-pass=backfill-cells',
      ]);
      // Each pass runs under its own name and its campaign's row.
      expect(run.envs).toEqual([
        'build-region pass=build-region parent=run123',
        'merge pass=merge parent=run123',
        'load pass=load parent=run123',
        'landmarks pass=landmarks parent=run123',
        'load-landmarks pass=load-landmarks parent=run123',
        'backfill-cells pass=backfill-cells parent=run123',
      ]);
      // The console's URL first, and again at the end.
      const watch = run.logLines.findIndex((l) =>
        l.includes('watch it at /admin/machinery/corpus?campaign=c-row'),
      );
      const firstPass = run.logLines.findIndex((l) => l.includes('══ region masks'));
      expect(watch).toBeGreaterThan(-1);
      expect(watch).toBeLessThan(firstPass);
      expect(run.log).toMatch(
        /complete — its record is at \/admin\/machinery\/corpus\?campaign=c-row/,
      );
      // The retired imports page (escaped: only its redirect may spell the path, oldImportsPage guard).
      expect(run.log).not.toMatch(/\/admin\/imports/);
    });

    it('plans every landmark pass as skipped under --skip-landmarks, and none with an actor', () => {
      const run = runCorpus(['c-skip', '--skip-landmarks', '--actor=p1']);
      expect(run.campaign[0]).toContain('--skipped=landmarks:--skip-landmarks');
      expect(run.campaign[0]).toContain('--skipped=load-landmarks:--skip-landmarks');
      expect(run.campaign[0]).toContain('--skipped=load-landmark-names:--skip-landmarks');
      expect(run.campaign[0]).not.toContain('load-sub-areas:');
      expect(run.campaign[0]?.endsWith('-- --skip-landmarks --actor=p1')).toBe(true);
    });

    it('closes failed with the failing pass and its exit code, and still exits with that code', () => {
      const run = runCorpus(['c-fail', '--skip-landmarks'], { FAIL_ON: 'load' });
      expect(run.status).toBe(3);
      expect(run.campaign.at(-1)).toBe('close run123 --exit=3 --last-pass=load');
    });

    it('closes failed on a refused merge — no manifest, no load', () => {
      const run = runCorpus(['c-nomanifest', '--skip-landmarks'], { NO_MANIFEST: '1' });
      expect(run.status).toBe(1);
      expect(passes(run.calls)).toEqual(['build-region', 'merge']);
      expect(run.log).toContain('refusing to load a corpus it did not finish producing');
      expect(run.campaign.at(-1)).toBe('close run123 --exit=1 --last-pass=merge');
    });

    it('stops between passes when the console asks, exiting 130 before the next pass runs', () => {
      const run = runCorpus(['c-stop', '--skip-landmarks'], { STOP_BEFORE: 'load' });
      expect(run.status).toBe(130);
      expect(passes(run.calls)).toEqual(['build-region', 'merge']);
      expect(run.log).toContain('asked to stop in the console — stopping before load');
      // The last pass that ran is the one it stopped after.
      expect(run.campaign.at(-1)).toBe('close run123 --exit=130 --last-pass=merge');
    });

    it.each([
      ['the campaign CLI fails every call', { CAMPAIGN_MODE: 'failing' }],
      ['the campaign CLI is missing', { CAMPAIGN_MODE: 'missing' }],
      ['the open answers something that is not a row', { CAMPAIGN_MODE: 'garbage' }],
      ['the open answers nothing', { CAMPAIGN_MODE: 'garbage', GARBAGE_EMPTY: '1' }],
    ])('when %s, the campaign runs as before and its status is unchanged', (_, env) => {
      const ok = runCorpus(['c-cli', '--without-corpus'], env);
      expect(ok.status).toBe(0);
      expect(passes(ok.calls)).toEqual([
        'build-region',
        'merge',
        'load',
        'landmarks',
        'load-landmarks',
        'backfill-cells',
      ]);
      // No row: the passes list on their own, and nothing is beaten or closed.
      for (const e of ok.envs) expect(e).toMatch(/parent=$/);
      expect(ok.campaign).toHaveLength(1);
      expect(ok.log).toContain('could not be opened');

      const failing = runCorpus(['c-cli-fail', '--skip-landmarks'], { ...env, FAIL_ON: 'merge' });
      expect(failing.status).toBe(3);
    });

    it('re-raises a failing pass’s status when the close itself fails', () => {
      const run = runCorpus(['c-close', '--skip-landmarks'], { FAIL_ON: 'load', CLOSE_FAILS: '1' });
      expect(run.campaign.at(-1)).toBe('close run123 --exit=3 --last-pass=load');
      expect(run.status).toBe(3);
      const ok = runCorpus(['c-close-ok', '--skip-landmarks'], { CLOSE_FAILS: '1' });
      expect(ok.status).toBe(0);
    });

    /**
     * A signal during a pass stops the campaign there (D369): a Ctrl-C, a `kill` of the job and a
     * closed terminal, each through the `pnpm` this suite stands in and through one that reports 0
     * for the interrupted pass, as the laptop's launcher was measured doing. Before 2026-11-30 only
     * the Ctrl-C was trapped: a SIGTERM or a hang-up closed the campaign's row `--exit=0` (succeeded)
     * and killed the log's writer.
     */
    it.each([
      ['a Ctrl-C', 'SIGINT', 130, false, 'load'],
      ['a Ctrl-C, through a pnpm that reports 0', 'SIGINT', 130, true, 'load'],
      ['a Ctrl-C during the merge, through a pnpm that reports 0', 'SIGINT', 130, true, 'merge'],
      ['a SIGTERM to the job', 'SIGTERM', 143, false, 'load'],
      ['a SIGTERM to the job, through a pnpm that reports 0', 'SIGTERM', 143, true, 'load'],
      ['a hang-up', 'SIGHUP', 129, false, 'load'],
      ['a hang-up, through a pnpm that reports 0', 'SIGHUP', 129, true, 'load'],
    ] as const)(
      '%s: stops at the pass with the signal’s status, its row closed so, nothing after it, its log kept',
      async (_, signal, code, zero, pass) => {
        const h = harness({ SLEEP_ON: pass, ...(zero && { ZERO_ON_SIGNAL: '1' }) });
        const run = await signaled(
          h,
          ['c-int', '--skip-landmarks'],
          [{ after: `sleeping in ${pass}`, signal }],
        );

        expect(run.status, run.log).toBe(code);
        expect(run.campaign.at(-1)).toBe(`close run123 --exit=${code} --last-pass=${pass}`);
        // Nothing after the interrupted pass started.
        const ran = ['build-region', 'merge', 'load'];
        expect(passes(run.calls)).toEqual(ran.slice(0, ran.indexOf(pass) + 1));
        // The logger outlived the signal, so the log holds what the run last said, and the stop.
        expect(run.log).toContain(`sleeping in ${pass}`);
        expect(run.log).toContain(
          `══ stopped by a signal (status ${code}), the last pass begun ${pass}: nothing after it runs`,
        );
        expect(run.log).not.toContain('complete —');
      },
      30_000,
    );

    /**
     * **A signal pressed again while the row closes** (D369, amended): the operator's usual answer to
     * a stop that seems slow. Until 2026-11-30 the close ran in the terminal's group with the traps
     * reset, so the second signal killed it and the row stayed open. The close is slow here, so the
     * second signal lands while it runs; the close must still land, and the status stay the first's.
     */
    it.each([
      ['a second Ctrl-C', 'SIGINT', 130],
      ['a second SIGTERM to the job', 'SIGTERM', 143],
      ['a second hang-up', 'SIGHUP', 129],
    ] as const)(
      '%s while the row closes: the close still lands, and the status is the first signal’s',
      async (_, signal, code) => {
        const h = harness({ SLEEP_ON: 'load', CLOSE_SLEEP: '2' });
        const run = await signaled(
          h,
          ['c-twice', '--skip-landmarks'],
          [
            { after: 'sleeping in load', signal },
            { after: 'close under way', signal },
          ],
        );
        expect(run.status, run.log).toBe(code);
        expect(run.campaign.slice(-2)).toEqual([
          `close run123 --exit=${code} --last-pass=load`,
          'landed close',
        ]);
        expect(passes(run.calls)).toEqual(['build-region', 'merge', 'load']);
        expect(run.log).toContain(
          `══ stopped by a signal (status ${code}), the last pass begun load: nothing after it runs`,
        );
        // Said once: the second signal is taken and dropped, never a second stop.
        expect(run.log.split('══ stopped by a signal').length).toBe(2);
      },
      30_000,
    );

    /**
     * **A signal during the open** (D369, amended): Convex may have made the row before its id came
     * back. Until 2026-11-30 the signal killed the open there, and the row stayed open under an id the
     * script never learned. Now the open runs shielded, the signal waits for the id, and the row it
     * made is closed with the signal's status; no pass starts.
     */
    it.each([
      ['a Ctrl-C', 'SIGINT', 130],
      ['a SIGTERM to the job', 'SIGTERM', 143],
      ['a hang-up', 'SIGHUP', 129],
    ] as const)(
      '%s during the open: the open lands, the row closes with the signal’s status, no pass runs',
      async (_, signal, code) => {
        const h = harness({ OPEN_SLEEP: '2' });
        // Signaled twice: the second, pressed while the first is held, changes nothing.
        const run = await signaled(
          h,
          ['c-open', '--skip-landmarks'],
          [
            { after: 'open under way', signal },
            { after: 'stopping as soon as the campaign', signal },
          ],
        );
        expect(run.status, run.log).toBe(code);
        expect(run.campaign.slice(1)).toEqual([
          'landed open',
          `close run123 --exit=${code} --last-pass=`,
        ]);
        expect(run.calls).toEqual([]);
        expect(run.log).toContain(
          `══ stopped by a signal (status ${code}), the last pass begun none: nothing after it runs`,
        );
        // The hold is said once, so a slow open never looks like a hang.
        expect(run.log.split("stopping as soon as the campaign's row is open").length).toBe(2);
      },
      30_000,
    );

    /**
     * **Each shielded call is bounded**: a deployment that never answers can't hold the terminal. A
     * hung close is given up at its limit, its whole group killed, and the status stays the
     * campaign's; a hung open is given up too, and the campaign runs as it does with no row.
     */
    it('gives a hung close up at its limit, its group killed, the status unchanged', async () => {
      const h = harness({ CLOSE_SLEEP: '30', RUN_CORPUS_CAMPAIGN_CALL_LIMIT: '1' });
      const began = Date.now();
      // No signal: run to its end in its own group, bounded inside the test's limit.
      const run = await signaled(h, ['c-hung', '--skip-landmarks'], []);
      expect(run.status, run.log).toBe(0);
      expect(Date.now() - began).toBeLessThan(15_000);
      expect(run.campaign.at(-1)).toBe('close run123 --exit=0 --last-pass=backfill-cells');
      expect(run.log).toContain(
        "the campaign's row: close gave no answer in 1 s, so it was given up",
      );
      const groups = groupsOf(h.dir);
      expect(groups).toHaveLength(1);
      for (const group of groups) expect(await gone(group), `group ${group}`).toBe(true);
    }, 30_000);

    it('keeps the row of an open given up after its id was printed, and closes it', async () => {
      const h = harness({ OPEN_HANGS_AFTER_ID: '1', RUN_CORPUS_CAMPAIGN_CALL_LIMIT: '1' });
      const run = await signaled(h, ['c-late-open', '--skip-landmarks'], []);
      expect(run.status, run.log).toBe(0);
      expect(run.log).toContain(
        "the campaign's row: open gave no answer in 1 s, so it was given up",
      );
      expect(run.log).not.toContain('could not be opened');
      for (const e of run.envs) expect(e).toMatch(/parent=run123$/);
      expect(run.campaign.at(-1)).toBe('close run123 --exit=0 --last-pass=backfill-cells');
      for (const group of groupsOf(h.dir)) expect(await gone(group), `group ${group}`).toBe(true);
    }, 30_000);

    it('ends the command the CLI’s tee started in a group of its own, when it gives the close up', async () => {
      const h = harness({ CLOSE_DETACHED: '1', RUN_CORPUS_CAMPAIGN_CALL_LIMIT: '1' });
      const run = await signaled(h, ['c-tee', '--skip-landmarks'], []);
      expect(run.status, run.log).toBe(0);
      expect(run.log).toContain('close under way');
      expect(run.log).toContain(
        "the campaign's row: close gave no answer in 1 s, so it was given up",
      );
      // A SIGKILL alone would end the tee and leave its command running, orphaned.
      const groups = groupsOf(h.dir);
      expect(groups).toHaveLength(1);
      for (const group of groups) expect(await gone(group), `group ${group}`).toBe(true);
    }, 30_000);

    it('gives a hung open up at its limit, and runs the campaign with no row', async () => {
      const h = harness({ OPEN_SLEEP: '30', RUN_CORPUS_CAMPAIGN_CALL_LIMIT: '1' });
      const run = await signaled(h, ['c-hung-open', '--skip-landmarks'], []);
      expect(run.status, run.log).toBe(0);
      expect(run.log).toContain(
        "the campaign's row: open gave no answer in 1 s, so it was given up",
      );
      expect(run.log).toContain('could not be opened');
      expect(passes(run.calls)).toEqual(['build-region', 'merge', 'load', 'backfill-cells']);
      // No row, so nothing is beaten or closed.
      expect(run.campaign).toHaveLength(1);
      for (const group of groupsOf(h.dir)) expect(await gone(group), `group ${group}`).toBe(true);
    }, 30_000);
  });
});
