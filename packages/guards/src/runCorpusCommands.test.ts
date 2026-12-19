/**
 * **The console's corpus commands are the script's** (B01-8d-1). Machinery's *Your machine* prints
 * the commands that finish a stopped campaign (`@skating/core`'s `corpusResumeCommands` and
 * `corpusPassCommand`), and a pasted command that differs from what `scripts/etl/run-corpus.sh`
 * runs is a campaign that silently isn't the one recorded. The script has no resume flag (Ma58), so
 * core types every pass out; this guard holds each one to the script.
 *
 * It reads the script **as text** and never runs it (running it, even dry, would overwrite the
 * merge's only output). A small reader understands exactly the shell the script's argument loop and
 * passes are written in — `VAR="…"` defaults, the `case` arms, `if`/`elif`/`else`/`fi` over
 * `[ -n | -z | ! -f | ! -s "…" ]`, `begin_pass`, `skip_pass`, `echo`, `exit`, and `pnpm` lines with
 * their `\` continuations — and refuses any other line, so a script reshaped past it fails here
 * rather than being half-read. For every combination of the script's flags it then compares, pass
 * by pass: which passes run, each one's `pnpm --filter <package> <verb>` and arguments, and the
 * environment that joins it to its campaign; the flags the script accepts against core's map of
 * what each changes (derived by flipping each flag); the plan and the by-hand hints.
 *
 * Read off disk, so it lives here (D236): the script is in another package.
 */

import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import {
  CORPUS_FLAG_EFFECTS,
  CORPUS_FLAGS_WITHOUT_COMMANDS,
  CORPUS_HAND_PASSES,
  CORPUS_PASS_ENV,
  CORPUS_PASS_TOOLS,
  CORPUS_SCRIPT_PASSES,
  type CorpusPassName,
  corpusCampaignTier,
  corpusPassCommand,
  corpusResumeCommands,
  pasteWords,
  RUN_CORPUS_SCRIPT,
} from '@skating/core';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const SCRIPT = readFileSync(resolve(REPO, RUN_CORPUS_SCRIPT), 'utf8');
const RUN_LOGGER = readFileSync(resolve(REPO, 'scripts/run-log/src/runLogger.ts'), 'utf8');
/** The script's own directory, repo-relative: it `cd`s there before anything else. */
const SCRIPT_DIR = posix.dirname(RUN_CORPUS_SCRIPT);

/** Where the sim stands: the repo root marker the script computes with `$(cd ../.. && pwd)`. */
const ROOT = '/<repo>';
const CAMPAIGN = 'c1';
const CAMPAIGN_RUN = 'k1run';
/** The script's `${NAME}`, spelled as text: these are shell lines, not templates. */
const sh = (name: string) => `$${'{'}${name}}`;
/** The line that ends the script's passes and starts its closing hints. */
const COMPLETE_LINE = `echo "campaign ${sh('CAMPAIGN')} complete`;

/** The script is shaped past what the guard reads. */
class Unreadable extends Error {}

// ── Reading the script ────────────────────────────────────────────────────────────────────────────

/** The script's lines, with `\`-continued lines joined (and their line number kept). */
function logicalLines(text: string): { line: string; at: number }[] {
  const raw = text.split('\n');
  const out: { line: string; at: number }[] = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i] as string;
    const at = i + 1;
    // A `\` ending a line outside an echo's quotes continues it (an echo's `\\"` is inside them).
    while (/[^\\]\\$/.test(line) && !/^\s*echo /.test(line) && i + 1 < raw.length) {
      line = `${line.slice(0, -1)} ${(raw[++i] as string).trim()}`;
    }
    out.push({ line, at });
  }
  return out;
}

/** Expand `$NAME` and `${NAME}` (nothing else) against `vars`; an unknown name is unreadable. */
function expand(text: string, vars: Record<string, string>, at: number): string {
  return text.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined)
      throw new Unreadable(`line ${at}: $${name} is not a variable the guard knows`);
    return value;
  });
}

/** Shell words of a command line: double quotes keep a word whole; an unquoted empty value vanishes. */
function words(line: string, vars: Record<string, string>, at: number): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|([^\s"]+)/g;
  // Words are runs of quoted and unquoted parts with no space between them.
  for (const token of line.trim().match(/(?:"[^"]*"|[^\s"]+)+/g) ?? []) {
    let word = '';
    let quoted = false;
    for (const m of token.matchAll(re)) {
      if (m[1] !== undefined) {
        quoted = true;
        word += expand(m[1], vars, at);
      } else word += expand(m[2] as string, vars, at);
    }
    if (word.length > 0 || quoted) out.push(word);
  }
  return out;
}

/** The script's flag loop: its defaults and its arms. */
interface FlagRules {
  defaults: Record<string, string>;
  arms: {
    flag: string;
    takesValue: boolean;
    set: string;
    value: 'arg' | 'suffix' | string;
    relativeTo?: string;
  }[];
}

function flagRules(text: string): FlagRules {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith('FLAGS=('));
  const loop = lines.findIndex((l) => l.startsWith('for arg in "$@"; do'));
  const end = lines.findIndex((l, i) => i > loop && l === 'done');
  if (from === -1 || loop === -1 || end === -1)
    throw new Unreadable('the flag loop is not where the guard reads it');
  const defaults: Record<string, string> = {};
  for (const [i, raw] of lines.slice(from + 1, loop).entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = /^([A-Z_]+)="(.*)"$/.exec(line);
    if (m === null)
      throw new Unreadable(`line ${from + 2 + i}: a default the guard can't read: ${line}`);
    defaults[m[1] as string] = (m[2] as string).replace('$(cd ../.. && pwd)', ROOT);
  }
  const arms: FlagRules['arms'] = [];
  const body = lines.slice(loop + 1, end).map((l) => l.trim());
  for (let i = 0; i < body.length; i++) {
    const line = body[i] as string;
    const at = loop + 2 + i;
    if (line === '' || line.startsWith('#') || line === 'case "$arg" in' || line === 'esac')
      continue;
    if (line.startsWith('*) echo "unknown argument')) continue;
    let m = /^(--[a-z-]+)\) ([A-Z_]+)="([^"$]*)" ;;$/.exec(line);
    if (m !== null) {
      arms.push({
        flag: m[1] as string,
        takesValue: false,
        set: m[2] as string,
        value: m[3] as string,
      });
      continue;
    }
    m = /^(--[a-z-]+=)\*\) ([A-Z_]+)="\$arg" ;;$/.exec(line);
    if (m !== null) {
      arms.push({ flag: m[1] as string, takesValue: true, set: m[2] as string, value: 'arg' });
      continue;
    }
    m = /^(--[a-z-]+=)\*\)$/.exec(line);
    if (m !== null) {
      const flag = m[1] as string;
      const assign = /^([A-Z_]+)="\$\{arg#(--[a-z-]+=)\}"$/.exec(body[i + 1] ?? '');
      if (assign === null || assign[2] !== flag) {
        throw new Unreadable(`line ${at + 1}: ${flag}'s arm sets something the guard can't read`);
      }
      const name = assign[1] as string;
      const relative = `case "$${name}" in /*) ;; *) ${name}="\${CALLER_PWD}/\${${name}}" ;; esac`;
      let next = i + 2;
      let relativeTo: string | undefined;
      if (body[next] === relative) {
        relativeTo = 'CALLER_PWD';
        next++;
      }
      if (body[next] !== ';;')
        throw new Unreadable(`line ${at + next - i}: ${flag}'s arm does more than the guard reads`);
      arms.push({
        flag,
        takesValue: true,
        set: name,
        value: 'suffix',
        ...(relativeTo && { relativeTo }),
      });
      i = next;
      continue;
    }
    throw new Unreadable(`line ${at}: a flag arm the guard can't read: ${line}`);
  }
  return { defaults, arms };
}

/** One pass as the script runs it. */
interface ScriptPass {
  pass: string;
  env: Record<string, string>;
  words: string[];
}

/** The passes the script runs under `flags`, read from its text (the merge emitted sub-areas). */
function simulate(text: string, flags: readonly string[]): ScriptPass[] {
  const rules = flagRules(text);
  const vars: Record<string, string> = {
    ...rules.defaults,
    CAMPAIGN,
    CAMPAIGN_RUN,
    CALLER_PWD: '/caller',
  };
  for (const flag of flags) {
    const arm = rules.arms.find((a) => (a.takesValue ? flag.startsWith(a.flag) : flag === a.flag));
    if (arm === undefined) throw new Error(`the script refuses ${flag}`);
    if (arm.value === 'arg') vars[arm.set] = flag;
    else if (arm.value === 'suffix') {
      const v = flag.slice(arm.flag.length);
      vars[arm.set] =
        arm.relativeTo !== undefined && !v.startsWith('/') ? `${vars[arm.relativeTo]}/${v}` : v;
    } else vars[arm.set] = arm.value;
  }
  const scratch = /^SCRATCH="([^"$]+)"$/m.exec(text);
  const manifest = /^MANIFEST="([^"]+)"$/m.exec(text);
  if (scratch === null || manifest === null) throw new Unreadable('SCRATCH or MANIFEST moved');
  vars.SCRATCH = scratch[1] as string;
  vars.MANIFEST = expand(manifest[1] as string, vars, 0);

  // The exports a pass inherits: the campaign row's id (set once) and the pass's name (per pass).
  const parentExport = new RegExp(`^export ${CORPUS_PASS_ENV.parent}="\\$CAMPAIGN_RUN"$`, 'm');
  const passExport = new RegExp(`^\\s+export ${CORPUS_PASS_ENV.pass}="\\$1"$`, 'm');
  const env: Record<string, string> = {};
  if (parentExport.test(text)) env[CORPUS_PASS_ENV.parent] = CAMPAIGN_RUN;

  const lines = logicalLines(text);
  const from = lines.findIndex((l) => /^begin_pass /.test(l.line));
  const to = lines.findIndex((l) => l.line.startsWith(COMPLETE_LINE));
  if (from === -1 || to === -1)
    throw new Unreadable('the passes are not where the guard reads them');

  const out: ScriptPass[] = [];
  const stack: { active: boolean; taken: boolean }[] = [];
  const active = () => stack.every((f) => f.active);
  const test = (cond: string, at: number): boolean => {
    const m = /^\[ (! )?-([nzfs]) "([^"]+)" \]$/.exec(cond);
    if (m === null) throw new Unreadable(`line ${at}: a condition the guard can't read: ${cond}`);
    const [, not, op, arg] = m;
    const value = expand(arg as string, vars, at);
    let result: boolean;
    if (op === 'n') result = value !== '';
    else if (op === 'z') result = value === '';
    else if (op === 'f' && value === vars.MANIFEST)
      result = true; // the merge finished
    else if (op === 's' && value === `${vars.SCRATCH}/sub-areas.ndjson`) result = true;
    else throw new Unreadable(`line ${at}: a file test the guard can't answer: ${cond}`);
    return not ? !result : result;
  };
  let current: string | null = null;
  for (const { line: raw, at } of lines.slice(from, to)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    let m = /^if (.+); then$/.exec(line);
    if (m !== null) {
      const taken = active() && test(m[1] as string, at);
      stack.push({ active: taken, taken });
      continue;
    }
    m = /^elif (.+); then$/.exec(line);
    if (m !== null) {
      const frame = stack.at(-1);
      if (frame === undefined) throw new Unreadable(`line ${at}: elif outside an if`);
      const outer = stack.slice(0, -1).every((f) => f.active);
      const take = !frame.taken && outer && test(m[1] as string, at);
      frame.active = take;
      frame.taken ||= take;
      continue;
    }
    if (line === 'else') {
      const frame = stack.at(-1);
      if (frame === undefined) throw new Unreadable(`line ${at}: else outside an if`);
      frame.active = !frame.taken;
      frame.taken = true;
      continue;
    }
    if (line === 'fi') {
      if (stack.pop() === undefined) throw new Unreadable(`line ${at}: fi outside an if`);
      continue;
    }
    if (/^echo( |$)/.test(line)) continue;
    m = /^begin_pass ([a-z-]+)$/.exec(line);
    if (m !== null) {
      if (!active()) continue;
      current = m[1] as string;
      if (!passExport.test(text))
        throw new Unreadable(`begin_pass no longer exports ${CORPUS_PASS_ENV.pass}`);
      out.push({ pass: current, env: { ...env, [CORPUS_PASS_ENV.pass]: current }, words: [] });
      continue;
    }
    if (/^skip_pass [a-z-]+ "[^"]*"$/.test(line)) continue;
    if (/^exit \d+$/.test(line)) {
      if (active()) break;
      continue;
    }
    if (line.startsWith('pnpm ')) {
      if (!active()) continue;
      const pass = out.at(-1);
      if (pass === undefined || pass.pass !== current)
        throw new Unreadable(`line ${at}: a pnpm line before any pass`);
      if (pass.words.length > 0) throw new Unreadable(`line ${at}: ${pass.pass} runs two commands`);
      pass.words = words(line, vars, at);
      continue;
    }
    throw new Unreadable(`line ${at}: a line the guard can't read: ${line}`);
  }
  for (const p of out) if (p.words.length === 0) throw new Unreadable(`${p.pass} runs no command`);
  return out;
}

/**
 * The by-hand commands the script prints at its end (`echo "  pnpm …"`, `\\` continuing a line), as
 * a campaign run with `--prod` (`prod`) or without it prints them (`${PROD:+ $PROD}`).
 */
function handHints(text: string, prod = false): { verb: string; words: string[] }[] {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith(COMPLETE_LINE));
  const echoed = lines
    .slice(from)
    .map((l) => /^echo "(.*)"$/.exec(l)?.[1])
    .filter((l): l is string => l !== undefined);
  const out: { verb: string; words: string[] }[] = [];
  for (let i = 0; i < echoed.length; i++) {
    let line = echoed[i] as string;
    if (!line.trim().startsWith('pnpm ')) continue;
    while (line.endsWith('\\\\') && i + 1 < echoed.length)
      line = `${line.slice(0, -2)} ${echoed[++i]}`;
    const command = line
      .replace(/#.*$/, '')
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the script's own bash expansion.
      .replaceAll('${PROD:+ $PROD}', prod ? ' --prod' : '')
      .trim()
      .replaceAll(sh('CAMPAIGN'), CAMPAIGN);
    const w = command.split(/\s+/);
    out.push({ verb: w[3] as string, words: w });
  }
  return out;
}

// ── Comparing ─────────────────────────────────────────────────────────────────────────────────────

/** The workspace package a `pnpm --filter` names, repo-relative, with its scripts. */
function packageOf(filter: string): { dir: string; scripts: Record<string, string> } {
  for (const dir of [
    'scripts/etl',
    'scripts/admin-areas',
    'scripts/seed-destinations',
    'scripts/run-log',
  ]) {
    const pkg = JSON.parse(readFileSync(resolve(REPO, dir, 'package.json'), 'utf8')) as {
      name: string;
      scripts: Record<string, string>;
    };
    if (pkg.name === filter) return { dir, scripts: pkg.scripts };
  }
  throw new Error(`no package named ${filter}`);
}

/**
 * Path-valued words made repo-relative, so the script's absolute default and core's
 * package-relative one compare: `--mentions=` and `--gazetteer=` (relative to `base`).
 */
function normalized(w: readonly string[], base: string): string[] {
  return w.map((word) => {
    const m = /^(--(?:mentions|gazetteer)=)(.*)$/.exec(word);
    if (m === null) return word;
    const path = m[2] as string;
    if (path.startsWith(`${ROOT}/`)) return `${m[1]}${path.slice(ROOT.length + 1)}`;
    if (path.startsWith('/')) return word;
    return `${m[1]}${posix.normalize(posix.join(base, path))}`;
  });
}

/** Core's line for a pass, split into its environment and its words (env first). */
function coreLine(pass: CorpusPassName, flags: readonly string[]) {
  const made = corpusPassCommand(
    pass,
    { campaignId: CAMPAIGN, flags, runId: CAMPAIGN_RUN },
    corpusCampaignTier(flags),
  );
  if (made.command === null) return null;
  const all = pasteWords(made.command.command);
  if (all === null)
    throw new Error(`${pass}: core's command isn't safe to paste: ${made.command.command}`);
  const env: Record<string, string> = {};
  let i = 0;
  for (; /^[A-Z_]+=/.test(all[i] as string); i++) {
    const [k, ...v] = (all[i] as string).split('=');
    env[k as string] = v.join('=');
  }
  return { env, words: all.slice(i) };
}

/** The flag combinations the script can be run with (it refuses `--apply-sub-areas` alone). */
function flagCombos(): string[][] {
  const out: string[][] = [];
  for (const refresh of [false, true])
    for (const sub of ['none', 'actor', 'apply'] as const)
      for (const mentions of [false, true])
        for (const without of [false, true])
          for (const skip of [false, true])
            for (const prod of [false, true]) {
              out.push([
                ...(refresh ? ['--refresh'] : []),
                ...(sub === 'none' ? [] : ['--actor=p1']),
                ...(sub === 'apply' ? ['--apply-sub-areas'] : []),
                ...(mentions ? ['--mentions=/data/m.csv'] : []),
                ...(without ? ['--without-corpus'] : []),
                ...(skip ? ['--skip-landmarks'] : []),
                ...(prod ? ['--prod'] : []),
              ]);
            }
  return out;
}

const said = (flags: readonly string[]) => (flags.length > 0 ? flags.join(' ') : 'no flags');

/** Every way the console's commands differ from the script's text, each naming its pass or flag. */
function driftOf(text: string): string[] {
  const drift: string[] = [];
  try {
    // The plan the script opens its campaign with.
    const plan = /--plan=([a-z,-]+)/.exec(text)?.[1]?.split(',');
    const hand = /--hand=([a-z,-]+)/.exec(text)?.[1]?.split(',');
    if (JSON.stringify(plan) !== JSON.stringify(CORPUS_SCRIPT_PASSES)) {
      drift.push(`the script's --plan= (${plan}) is not corpusRunPlan's (${CORPUS_SCRIPT_PASSES})`);
    }
    if (JSON.stringify(hand) !== JSON.stringify(CORPUS_HAND_PASSES)) {
      drift.push(`the script's --hand= (${hand}) is not corpusRunPlan's (${CORPUS_HAND_PASSES})`);
    }

    // The environment: every variable the script exports reaches a pass, and core sets each.
    const exported = [...text.matchAll(/^\s*export ([A-Z_]+)=/gm)].map((m) => m[1]).sort();
    const ours = Object.values(CORPUS_PASS_ENV).sort();
    if (JSON.stringify(exported) !== JSON.stringify(ours)) {
      drift.push(
        `the script exports ${exported.join(', ')} to its passes; core sets ${ours.join(', ')}`,
      );
    }

    // The flags it accepts, and what each changes.
    const arms = flagRules(text).arms.map((a) => a.flag);
    for (const flag of arms) {
      if (!(flag in CORPUS_FLAG_EFFECTS) && !CORPUS_FLAGS_WITHOUT_COMMANDS.includes(flag)) {
        drift.push(
          `flag ${flag}: the script accepts it, and core neither maps it nor lists it as changing nothing`,
        );
      }
    }
    for (const flag of [...Object.keys(CORPUS_FLAG_EFFECTS), ...CORPUS_FLAGS_WITHOUT_COMMANDS]) {
      if (!arms.includes(flag))
        drift.push(`flag ${flag}: core maps it, and the script no longer accepts it`);
    }

    // Every pass, under every combination: run or skipped alike, and the same line.
    // A combination using a flag the script no longer accepts is reported above, not simulated.
    const accepted = (flag: string) =>
      arms.some((a) => (a.endsWith('=') ? flag.startsWith(a) : flag === a));
    const combos = flagCombos().filter((flags) => flags.every(accepted));
    const runs = new Map(combos.map((flags) => [flags.join(' '), simulate(text, flags)]));
    for (const flags of combos) {
      const script = runs.get(flags.join(' ')) as ScriptPass[];
      const order = script.map((p) => p.pass);
      const expected = CORPUS_SCRIPT_PASSES.filter(
        (p) =>
          corpusPassCommand(p, { campaignId: CAMPAIGN, flags }, corpusCampaignTier(flags))
            .command !== null,
      );
      if (JSON.stringify(order) !== JSON.stringify(expected)) {
        const at = expected.findIndex((p, i) => order[i] !== p);
        const pass = expected[at] ?? order[at];
        drift.push(
          `${pass}: under ${said(flags)}, the script runs ${order.join(', ')}; core prints ${expected.join(', ')}`,
        );
        continue;
      }
      for (const run of script) {
        const pass = run.pass as CorpusPassName;
        const core = coreLine(pass, flags);
        if (core === null) continue;
        const tool = CORPUS_PASS_TOOLS[pass];
        const base = packageOf(tool.filter).dir;
        const theirs = normalized(run.words, SCRIPT_DIR);
        const mine = normalized(core.words, base);
        if (JSON.stringify(theirs) !== JSON.stringify(mine)) {
          drift.push(
            `${pass}: under ${said(flags)}, the script runs \`${theirs.join(' ')}\`; core prints \`${mine.join(' ')}\``,
          );
        }
        if (JSON.stringify(run.env) !== JSON.stringify(core.env)) {
          drift.push(
            `${pass}: the script runs it with ${JSON.stringify(run.env)}; core with ${JSON.stringify(core.env)}`,
          );
        }
      }
      // A resume from the first pass after the merge prints exactly the rest of the script's run.
      const resumed = corpusResumeCommands(
        { campaignId: CAMPAIGN, flags, runId: CAMPAIGN_RUN },
        [...CORPUS_SCRIPT_PASSES, ...CORPUS_HAND_PASSES].map((pass) => ({
          pass,
          by: (CORPUS_HAND_PASSES as readonly string[]).includes(pass)
            ? ('hand' as const)
            : ('script' as const),
          state:
            pass === 'build-region' ||
            pass === 'merge' ||
            (CORPUS_HAND_PASSES as readonly string[]).includes(pass)
              ? ('done' as const)
              : ('notRun' as const),
          skipped: null,
        })),
        corpusCampaignTier(flags),
      );
      const resumedPasses = resumed.commands.map(
        (c) => /RUN_CORPUS_PASS=([a-z-]+)/.exec(c.command)?.[1],
      );
      const rest = order.filter((p) => p !== 'build-region' && p !== 'merge');
      if (JSON.stringify(resumedPasses) !== JSON.stringify(rest)) {
        drift.push(
          `under ${said(flags)}, a resume after the merge prints ${resumedPasses.join(', ')}; the script would run ${rest.join(', ')}`,
        );
      }
    }

    // What each flag changes, derived: flip it and see which passes' lines move.
    const derived = new Map<string, Set<string>>();
    const lineOf = (flags: string[]) =>
      new Map(
        (runs.get(flags.join(' ')) ?? simulate(text, flags)).map((p) => [
          p.pass,
          JSON.stringify(p.words),
        ]),
      );
    for (const flags of combos) {
      const variants: [string, string[]][] = [
        ['--refresh', flags.includes('--refresh') ? flags : ['--refresh', ...flags]],
        [
          '--without-corpus',
          flags.includes('--without-corpus') ? flags : [...flags, '--without-corpus'],
        ],
        [
          '--skip-landmarks',
          flags.includes('--skip-landmarks') ? flags : [...flags, '--skip-landmarks'],
        ],
        [
          '--mentions=',
          flags.includes('--mentions=/data/m.csv') ? flags : [...flags, '--mentions=/data/m.csv'],
        ],
        [
          '--actor=',
          flags.includes('--actor=p1')
            ? flags.map((f) => (f === '--actor=p1' ? '--actor=p2' : f))
            : ['--actor=p1', ...flags],
        ],
        ['--prod', flags.includes('--prod') ? flags : [...flags, '--prod']],
        [
          '--apply-sub-areas',
          flags.includes('--actor=p1') && !flags.includes('--apply-sub-areas')
            ? [...flags, '--apply-sub-areas']
            : flags,
        ],
      ];
      const a = lineOf(flags);
      for (const [flag, other] of variants) {
        if (!other.every(accepted)) continue;
        const b = lineOf(other);
        const moved = derived.get(flag) ?? new Set<string>();
        for (const pass of new Set([...a.keys(), ...b.keys()]))
          if (a.get(pass) !== b.get(pass)) moved.add(pass);
        derived.set(flag, moved);
      }
    }
    for (const [flag, moved] of derived) {
      if (!arms.includes(flag)) continue;
      const mapped = [...(CORPUS_FLAG_EFFECTS[flag] ?? [])].sort();
      const seen = [...moved].sort();
      if (JSON.stringify(mapped) !== JSON.stringify(seen)) {
        drift.push(
          `flag ${flag}: in the script it changes ${seen.join(', ') || 'nothing'}; core maps ${mapped.join(', ') || 'nothing'}`,
        );
      }
    }

    // The by-hand passes: the script's closing hints, against core's lines, with and without --prod.
    for (const prod of [false, true]) {
      const hints = handHints(text, prod);
      for (const pass of CORPUS_HAND_PASSES) {
        const tool = CORPUS_PASS_TOOLS[pass];
        const hint = hints.find((h) => h.verb === tool.verb && h.words[2] === tool.filter);
        if (hint === undefined) {
          drift.push(
            `${pass}: the script's closing lines no longer print \`pnpm --filter ${tool.filter} ${tool.verb}\``,
          );
          continue;
        }
        const core = coreLine(pass, prod ? ['--prod'] : []);
        // The hint is read from the repo's root (its gazetteer path is repo-relative).
        const theirs = normalized(hint.words, '.');
        const mine = normalized(core?.words ?? [], packageOf(tool.filter).dir);
        if (JSON.stringify(theirs) !== JSON.stringify(mine)) {
          drift.push(
            `${pass}: the script prints \`${theirs.join(' ')}\`; core prints \`${mine.join(' ')}\``,
          );
        }
      }
      if (hints.length !== CORPUS_HAND_PASSES.length) {
        drift.push(
          `the script's closing lines print ${hints.length} by-hand commands; the plan has ${CORPUS_HAND_PASSES.length}`,
        );
      }
    }
  } catch (err) {
    if (err instanceof Unreadable) drift.push(`the guard can't read run-corpus.sh: ${err.message}`);
    else throw err;
  }
  return drift;
}

// ── The guard ─────────────────────────────────────────────────────────────────────────────────────

describe('run-corpus.sh and the console’s commands', () => {
  it('agree on every pass, under every combination of flags', () => {
    expect(driftOf(SCRIPT)).toEqual([]);
  });

  it('every tool core names is a script of that package', () => {
    for (const [pass, { filter, verb }] of Object.entries(CORPUS_PASS_TOOLS)) {
      expect(
        packageOf(filter).scripts[verb],
        `${pass}: ${filter} has no script ${verb}`,
      ).toBeDefined();
      // fromPackage's `../../`: every package sits two levels down.
      expect(packageOf(filter).dir.split('/')).toHaveLength(2);
    }
  });

  it('core’s environment names are the run log’s', () => {
    expect(RUN_LOGGER).toContain(`export const PASS_ENV = '${CORPUS_PASS_ENV.pass}';`);
    expect(RUN_LOGGER).toContain(`export const PARENT_ENV = '${CORPUS_PASS_ENV.parent}';`);
  });

  it('the script’s default inventory is the one core defaults to', () => {
    const run = simulate(SCRIPT, []).find((p) => p.pass === 'landmarks');
    expect(run?.words).toContain(
      `--mentions=${ROOT}/training_data/google_group/mentions/mentions.csv`,
    );
  });

  it('the script still takes the campaign id first, so the whole-script line is its usage', () => {
    expect(SCRIPT).toMatch(/^CAMPAIGN="\$\{1:\?usage: \.\/run-corpus\.sh <campaign-id>/m);
  });

  it('a campaign’s commands are offered only on its own deployment’s console (D474)', () => {
    // The script's own `--prod` is what the console reads the campaign's deployment from.
    expect(SCRIPT).toMatch(/--prod\) PROD="--prod"/);
    for (const flags of [[], ['--prod']]) {
      const own = corpusCampaignTier(flags);
      const other = own === 'production' ? 'dev' : 'production';
      const campaign = { campaignId: CAMPAIGN, flags, runId: CAMPAIGN_RUN };
      const stopped = [...CORPUS_SCRIPT_PASSES, ...CORPUS_HAND_PASSES].map((pass) => ({
        pass,
        by: (CORPUS_HAND_PASSES as readonly string[]).includes(pass)
          ? ('hand' as const)
          : ('script' as const),
        state: pass === 'load' ? ('failed' as const) : ('done' as const),
        skipped: null,
      }));
      const here = corpusResumeCommands(campaign, stopped, own).commands;
      expect(here.length).toBeGreaterThan(0);
      for (const c of here) {
        expect(pasteWords(c.command)?.includes('--prod')).toBe(own === 'production');
      }
      for (const consoleTier of [other, 'unknown'] as const) {
        expect(corpusResumeCommands(campaign, stopped, consoleTier).commands).toEqual([]);
        for (const pass of [...CORPUS_SCRIPT_PASSES, ...CORPUS_HAND_PASSES]) {
          expect(corpusPassCommand(pass, campaign, consoleTier).command).toBeNull();
        }
      }
    }
  });
});

/** A copy of the script with one drift; the guard must name it. */
const MUTATIONS: [string, (s: string) => string, RegExp][] = [
  [
    'a pass loses its campaign id',
    (s) =>
      s.replace(
        `load "${sh('SCRATCH')}/bodies.ndjson" --campaign="$CAMPAIGN"`,
        `load "${sh('SCRATCH')}/bodies.ndjson"`,
      ),
    /^load: under/,
  ],
  [
    'a pass renames its verb',
    (s) =>
      s.replace(
        'etl load-landmarks --campaign="$CAMPAIGN"',
        'etl load-landmark --campaign="$CAMPAIGN"',
      ),
    /^load-landmarks: under/,
  ],
  [
    'a pass gains an argument',
    (s) =>
      s.replace(
        'load-landmark-names --campaign="$CAMPAIGN" --apply',
        'load-landmark-names --campaign="$CAMPAIGN" --apply --accept-mass-drop',
      ),
    /^load-landmark-names: under/,
  ],
  [
    'a flag stops reaching a pass',
    (s) => s.replace('merge --campaign="$CAMPAIGN" $REFRESH', 'merge --campaign="$CAMPAIGN"'),
    /^merge: under --refresh/,
  ],
  [
    'a pass moves to another package',
    (s) =>
      s.replace(
        'pnpm --filter @skating/admin-areas build-region',
        'pnpm --filter @skating/etl build-region',
      ),
    /^build-region: under/,
  ],
  [
    'two passes swap order',
    (s) =>
      s
        .replace('begin_pass landmarks\n', 'begin_pass __L\n')
        .replace('begin_pass load-landmarks\n', 'begin_pass landmarks\n')
        .replace('begin_pass __L\n', 'begin_pass load-landmarks\n'),
    /^landmarks: under|^load-landmarks: under/,
  ],
  [
    'a new flag nobody mapped',
    (s) =>
      s.replace(
        '    --refresh) REFRESH="--refresh" ;;',
        '    --refresh) REFRESH="--refresh" ;;\n    --fast) FAST="1" ;;',
      ),
    /^flag --fast: the script accepts it/,
  ],
  [
    'a flag the script drops',
    (s) => s.replace('    --skip-landmarks) SKIP_LANDMARKS="1" ;;\n', ''),
    /^flag --skip-landmarks: core maps it/,
  ],
  [
    'a skip rule changes',
    (s) =>
      s.replace(
        '  if [ -n "$WITHOUT_CORPUS" ]; then\n    echo "══ place-names queue',
        '  if [ -n "$SKIP_LANDMARKS" ]; then\n    echo "══ place-names queue',
      ),
    /under --without-corpus.*the script runs .*load-landmark-names/,
  ],
  [
    'the pass env is renamed',
    (s) => s.replace('export RUN_CORPUS_PASS="$1"', 'export RUN_CORPUS_STEP="$1"'),
    /exports RUN_CORPUS_PARENT, RUN_CORPUS_STEP/,
  ],
  [
    'a new variable is exported to the passes',
    (s) =>
      s.replace(
        'export RUN_CORPUS_PARENT="$CAMPAIGN_RUN"',
        'export RUN_CORPUS_PARENT="$CAMPAIGN_RUN"\nexport RUN_CORPUS_ID="$CAMPAIGN"',
      ),
    /exports RUN_CORPUS_ID, RUN_CORPUS_PARENT, RUN_CORPUS_PASS/,
  ],
  [
    'the parent is no longer exported',
    (s) =>
      s.replace('export RUN_CORPUS_PARENT="$CAMPAIGN_RUN"', 'RUN_CORPUS_PARENT="$CAMPAIGN_RUN"'),
    /^build-region: the script runs it with/,
  ],
  [
    'the plan gains a pass',
    (s) => s.replace('--plan=build-region,merge,', '--plan=build-region,dedup,merge,'),
    /--plan= .* is not corpusRunPlan's/,
  ],
  [
    'a by-hand hint changes its verb',
    (s) =>
      s.replace(
        'pnpm --filter @skating/etl prune-floor --campaign',
        'pnpm --filter @skating/etl prune --campaign',
      ),
    /^prune-floor: the script's closing lines/,
  ],
  [
    'a by-hand hint changes its gazetteer',
    (s) =>
      s.replace(
        '--gazetteer=training_data/google_group/gazetteer.csv',
        '--gazetteer=training_data/gazetteer-v2.csv',
      ),
    /^seed-standing: the script prints/,
  ],
  [
    'a construct the guard does not read',
    (s) => s.replace('begin_pass load\n', 'begin_pass load\nwhile false; do :; done\n'),
    /can't read run-corpus\.sh: line \d+: a line the guard can't read: while/,
  ],
  [
    'the landmark default inventory moves',
    (s) =>
      s.replace(
        '/training_data/google_group/mentions/mentions.csv"',
        '/training_data/mentions.csv"',
      ),
    /^landmarks: under no flags/,
  ],
];

describe('the guard bites', () => {
  it.each(MUTATIONS)('%s', (_, mutate, message) => {
    const mutated = mutate(SCRIPT);
    expect(mutated, 'the mutation changed nothing').not.toBe(SCRIPT);
    const drift = driftOf(mutated);
    expect(
      drift.some((d) => message.test(d)),
      drift.join('\n'),
    ).toBe(true);
  });
});
