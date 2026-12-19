/**
 * **The commands Machinery prints for the laptop** (B01-8d-1, D353): *Your machine* under a corpus
 * campaign — the passes to finish it from the one it stopped at, filled from the campaign's id and
 * its recorded flags, then the by-hand passes not yet run — and *Afterwards*' two commands to copy
 * (region stats and catalog coverage). The console runs none of them; it prints what to type.
 *
 * Pure, as `corpusRunPlan` is: the campaign page's passes (the server's `PassRowView`s) go in, text
 * comes out. `run-corpus.sh` has no resume flag (Ma58), so a resume is every remaining pass typed
 * out, each exactly as the script would run it under the campaign's flags; a guard in
 * `packages/guards` (`runCorpusCommands.test.ts`) reads the script and holds every command here to
 * it. A campaign run with `--prod` (B07-5) gets `--prod` on every command, the by-hand passes
 * included, so a pasted one reaches the deployment the campaign did — and, like the script, proves it
 * before its first write; one without it reaches dev, proven the same way.
 *
 * **Offered only on the console of the deployment the campaign ran on** (D474). A console reads its
 * own deployment's rows, but those can be another's: dev is refreshed from production, and the
 * cutover seeds production from dev. A command copied from a page showing another deployment's
 * campaign would resume it there, so the builders take the console's own tier
 * ({@link ConsoleTier}) and, when it and the campaign's ({@link corpusCampaignTier}) differ, print
 * nothing and say where it ran instead.
 *
 * **Every command is pasted into a terminal**, so shell safety is part of being right: a word is
 * quoted unless it is plain ({@link shellWord}), a campaign id or run id must be plain outright, and
 * anything that can't be made safe (a control character or non-ASCII byte in a flag, a flag the
 * script doesn't know, a relative `--mentions=` whose base was the shell the script ran from) yields
 * no command and a reason — never a best effort. {@link pasteWords} is the strict check every
 * emitted command passes.
 */

import { CORPUS_HAND_PASSES, CORPUS_SCRIPT_PASSES, type CorpusPassName } from './corpusRunPlan';

/** One command to copy, with the one-line comment printed above it (`# …`). */
export interface CopyCommand {
  /** Says whether a rerun is safe, or why the order matters; no leading `#`. */
  comment: string;
  /** A whole shell line, as typed from the repo's root. */
  command: string;
}

/**
 * A pass's state on the campaign page — the server's `PassRowView['state']`, verbatim (core can't
 * import the Convex package; a type test there holds the two together).
 */
export type CorpusPassState =
  | 'done'
  | 'running'
  | 'late'
  | 'stalled'
  | 'waiting'
  | 'failed'
  | 'skipped'
  | 'notRun'
  | 'required'
  | 'dryRun';

/** What {@link corpusResumeCommands} reads of a pass: a `PassRowView` is one as it stands. */
export interface CorpusResumePass {
  /** `corpusRunPlan`'s name; an unknown name (a newer script's) is passed over, never guessed. */
  pass: string;
  by: 'script' | 'hand';
  state: CorpusPassState;
  /** Why the script skipped it, when it did. */
  skipped: string | null;
}

/** What {@link corpusResumeCommands} reads of the campaign: its id, and its flags when recorded. */
export interface CorpusResumeCampaign {
  campaignId: string;
  /**
   * The flags `run-corpus.sh` was given (`importRuns.campaign.flags`); `null` for a reconstructed
   * campaign (D341's backfill), whose flags were never recorded — no script pass that reads a flag
   * is then filled in (a guessed `--actor=` or `--mentions=` would be a different campaign), and the
   * reason says so.
   */
  flags: readonly string[] | null;
  /**
   * The campaign's own `importRuns` row (`CampaignView.row.id`). With it, a resumed script pass runs
   * with `RUN_CORPUS_PARENT` set to it, as the script sets it, so the pass's row joins the
   * campaign's (`importRuns.parentRunId`) instead of listing beside it. Without it the pass still
   * records under the campaign's id (`--campaign=`) and names itself (`RUN_CORPUS_PASS`), but lists
   * on its own.
   */
  runId?: string;
}

export interface CorpusResumeCommands {
  /**
   * In the order to run them: the script's remaining passes (or the whole script again, when the
   * campaign stopped at or before its merge), then the by-hand ones. Empty when nothing is left, or
   * when {@link reason} says why nothing can be printed.
   */
  commands: CopyCommand[];
  /** false: the campaign's flags weren't recorded (*This campaign's flags weren't recorded*). */
  flagsRecorded: boolean;
  /**
   * Why script passes that are left aren't among {@link commands}: the flags weren't recorded, a pass
   * is still running, or a value can't be made safe to paste. `null` when nothing is held back.
   */
  reason: string | null;
  /** true: the script passes printed carry `RUN_CORPUS_PARENT` and rejoin the campaign's row. */
  rejoins: boolean;
}

/** *Run it again*'s command, or why there is none. */
export type CorpusPassCommand =
  | { command: CopyCommand; reason: null }
  | { command: null; reason: string };

// ── Where it ran, and where this console is ──────────────────────────────────────────────────────

/**
 * The deployment the console itself is on, as it answers `deployment:current` (the website's
 * `deploymentTier.ts`); `unknown` when it gave no answer it can trust.
 */
export type ConsoleTier = 'production' | 'dev' | 'unknown';

/**
 * Where a campaign ran, as its recorded flags say: `--prod` is production; anything else is dev, and
 * so is a campaign with no record (`null`: rebuilt from its runs, before `--prod` existed).
 */
export function corpusCampaignTier(flags: readonly string[] | null): 'production' | 'dev' {
  return flags?.includes('--prod') === true ? 'production' : 'dev';
}

/**
 * **The flags a by-hand pass's line reads, for a row whose campaign's flags aren't at hand**: `--prod`
 * on production, none on dev (`null`, as a campaign whose flags weren't recorded). A by-hand pass
 * reads no flag but `--prod` (its line is the campaign's id and that alone), so these are all its
 * campaign's flags would give it, and {@link corpusCampaignTier} reads them back as `tier`. Health
 * reads a campaign row's own this way, and a by-hand pass's page its own row's `isProd`: the script
 * sets no `RUN_CORPUS_PARENT` for a by-hand pass, so its row has no campaign row over it.
 */
export function corpusTierFlags(tier: 'production' | 'dev'): readonly string[] | null {
  return tier === 'production' ? ['--prod'] : null;
}

/**
 * What a pass ran under, for *Run it again*: its campaign, or, for a pass run on its own outside one,
 * the deployment its own row recorded on (`importRuns.isProd`, which `importRuns.start` stamps from
 * the deployment's own tier).
 */
export type CorpusPassUnder = CorpusResumeCampaign | 'production' | 'dev';

/** Where a pass ran: its campaign's, by {@link corpusCampaignTier}, or its own row's. */
export function corpusPassTier(under: CorpusPassUnder): 'production' | 'dev' {
  return typeof under === 'string' ? under : corpusCampaignTier(under.flags);
}

/**
 * Why this console offers no command for what ran on `ran`, or `null` when it does: only when the
 * two agree. `what` names the thing: a campaign is resumed, a pass or an enrichment step is run
 * again.
 */
export function corpusElsewhere(
  ran: 'production' | 'dev',
  consoleTier: ConsoleTier,
  what: 'campaign' | 'pass' | 'step',
): string | null {
  if (consoleTier === 'unknown') {
    return 'This console can’t tell which deployment it’s on, so it offers no commands to copy.';
  }
  if (consoleTier === ran) return null;
  return what === 'campaign'
    ? `This campaign ran on ${ran}, so you’ll resume it from ${ran}’s console.`
    : `This ${what} ran on ${ran}, so you’ll run it again from ${ran}’s console.`;
}

// ── What the script runs ──────────────────────────────────────────────────────────────────────────

/**
 * The environment `run-corpus.sh` exports to every pass: the campaign row's id and the pass's name,
 * read by `@skating/run-log`'s `RunLogger` (`PARENT_ENV`, `PASS_ENV`). The guard holds this to every
 * `export` in the script and to the run log's names.
 */
export const CORPUS_PASS_ENV = { parent: 'RUN_CORPUS_PARENT', pass: 'RUN_CORPUS_PASS' } as const;

/** Each pass's tool: the workspace package (`pnpm --filter`) and its script. */
export const CORPUS_PASS_TOOLS: Readonly<Record<CorpusPassName, { filter: string; verb: string }>> =
  {
    'build-region': { filter: '@skating/admin-areas', verb: 'build-region' },
    merge: { filter: '@skating/etl', verb: 'merge' },
    load: { filter: '@skating/etl', verb: 'load' },
    'load-sub-areas': { filter: '@skating/etl', verb: 'load-sub-areas' },
    landmarks: { filter: '@skating/etl', verb: 'landmarks' },
    'load-landmarks': { filter: '@skating/etl', verb: 'load-landmarks' },
    'load-landmark-names': { filter: '@skating/etl', verb: 'load-landmark-names' },
    'backfill-cells': { filter: '@skating/etl', verb: 'backfill-cells' },
    'prune-floor': { filter: '@skating/etl', verb: 'prune-floor' },
    'seed-standing': { filter: '@skating/seed-destinations', verb: 'seed-standing' },
    'retire-absorbed': { filter: '@skating/etl', verb: 'retire-absorbed' },
  };

/** The script, from the repo's root (it `cd`s to its own directory first, so this is the same). */
export const RUN_CORPUS_SCRIPT = 'scripts/etl/run-corpus.sh';

/** Where the script's passes read the merge's output: relative to `scripts/etl`, the package. */
export const CORPUS_SCRATCH = '.scratch/merge';

/**
 * The corpus inventory the landmark match reads when the script is given no `--mentions=`
 * (repo-relative; the script writes it absolute).
 */
export const DEFAULT_MENTIONS = 'training_data/google_group/mentions/mentions.csv';

/** The gazetteer `seed-standing` keeps bodies by (repo-relative), as the script's closing hint names. */
export const STANDING_GAZETTEER = 'training_data/google_group/gazetteer.csv';

/**
 * A repo-relative path as `pnpm --filter` hands it to a tool: every package here sits two levels
 * down (`scripts/<package>`), and `pnpm` runs a package's script from the package's directory.
 */
const fromPackage = (repoPath: string) => `../../${repoPath}`;

/**
 * Every flag `run-corpus.sh` accepts, and the passes whose command it changes. The guard derives
 * the same from the script (flipping each flag and watching which commands move) and fails on any
 * difference, and on a flag the script accepts that is neither here nor in
 * {@link CORPUS_FLAGS_WITHOUT_COMMANDS}.
 */
export const CORPUS_FLAG_EFFECTS: Readonly<Record<string, readonly CorpusPassName[]>> = {
  '--refresh': ['merge', 'landmarks'],
  '--apply-sub-areas': ['load-sub-areas'],
  '--actor=': ['load-sub-areas'],
  '--mentions=': ['landmarks'],
  '--without-corpus': ['landmarks', 'load-landmarks', 'load-landmark-names'],
  '--skip-landmarks': ['landmarks', 'load-landmarks', 'load-landmark-names'],
  // Every pass's command (and the by-hand passes', which aren't mapped here: they read no other flag).
  '--prod': [...CORPUS_SCRIPT_PASSES],
};

/** Flags the script accepts that change no pass's command. None today. */
export const CORPUS_FLAGS_WITHOUT_COMMANDS: readonly string[] = [];

/** The script's flags, read as its argument loop reads them: the last of each wins. */
export interface CorpusFlags {
  refresh: boolean;
  applySubAreas: boolean;
  /** `--actor=`'s value; `null` when not given. */
  actor: string | null;
  /** `--mentions=`'s value, absolute; `null` for the default inventory. */
  mentions: string | null;
  withoutCorpus: boolean;
  skipLandmarks: boolean;
  /** `--prod`: every pass reaches production, proven first (B07-5). */
  prod: boolean;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Printable ASCII only: no newline, tab, escape, or byte a terminal might render differently. */
const PRINTABLE = /^[\x20-\x7e]*$/;

/**
 * The flags as `run-corpus.sh`'s argument loop reads them, or why they can't be printed: a flag it
 * doesn't know (it would have refused to start), `--apply-sub-areas` with no actor (refused too), an
 * empty `--actor=` or `--mentions=`, a relative `--mentions=` (the script resolved it against the
 * shell it was started from, which the record doesn't hold), or a character no terminal line should
 * carry.
 */
export function parseCorpusFlags(flags: readonly string[]): Parsed<CorpusFlags> {
  const out: CorpusFlags = {
    refresh: false,
    applySubAreas: false,
    actor: null,
    mentions: null,
    withoutCorpus: false,
    skipLandmarks: false,
    prod: false,
  };
  for (const flag of flags) {
    if (!PRINTABLE.test(flag)) {
      return { ok: false, reason: 'One of its flags holds a character that isn’t safe to paste.' };
    }
    if (flag === '--refresh') out.refresh = true;
    else if (flag === '--apply-sub-areas') out.applySubAreas = true;
    else if (flag === '--without-corpus') out.withoutCorpus = true;
    else if (flag === '--skip-landmarks') out.skipLandmarks = true;
    else if (flag === '--prod') out.prod = true;
    else if (flag.startsWith('--actor=')) out.actor = flag.slice('--actor='.length);
    else if (flag.startsWith('--mentions=')) out.mentions = flag.slice('--mentions='.length);
    else return { ok: false, reason: `The script doesn’t know its flag ${shellWord(flag)}.` };
  }
  if (out.actor === '') return { ok: false, reason: 'Its --actor= was empty.' };
  if (out.applySubAreas && out.actor === null) {
    return { ok: false, reason: 'It asked for --apply-sub-areas with no --actor=.' };
  }
  if (out.mentions === '') return { ok: false, reason: 'Its --mentions= was empty.' };
  if (out.mentions !== null && !out.mentions.startsWith('/')) {
    return {
      ok: false,
      reason:
        'Its --mentions= path was relative to wherever the script was started, which isn’t recorded.',
    };
  }
  return { ok: true, value: out };
}

/**
 * Why the script skips a pass under these flags, or `null` when it runs it — the same rules as its
 * plan (`--skipped=`) and its steps. The one runtime skip (the merge emitted no sub-areas) can't be
 * known from the flags; `load-sub-areas`' comment says so.
 */
export function corpusSkipOf(pass: CorpusPassName, flags: CorpusFlags): string | null {
  if (pass === 'load-sub-areas' && flags.actor === null) return 'no --actor given';
  if (pass === 'landmarks' || pass === 'load-landmarks' || pass === 'load-landmark-names') {
    if (flags.skipLandmarks) return '--skip-landmarks';
  }
  if (pass === 'load-landmark-names' && flags.withoutCorpus) return 'built without the corpus';
  return null;
}

/**
 * A pass's arguments after `pnpm --filter <package> <verb>`, as the script passes them;
 * `campaignId` `null` for a pass run on its own. `--prod` last, as the script appends it.
 */
export function corpusPassArgs(
  pass: CorpusPassName,
  flags: CorpusFlags,
  campaignId: string | null,
): string[] {
  return [...passArgs(pass, flags, campaignId), ...(flags.prod ? ['--prod'] : [])];
}

function passArgs(pass: CorpusPassName, flags: CorpusFlags, campaignId: string | null): string[] {
  const campaign = campaignId === null ? [] : [`--campaign=${campaignId}`];
  const refresh = flags.refresh ? ['--refresh'] : [];
  switch (pass) {
    case 'build-region':
      return [...campaign];
    case 'merge':
      return [...campaign, ...refresh];
    case 'load':
      return [`${CORPUS_SCRATCH}/bodies.ndjson`, ...campaign];
    case 'load-sub-areas':
      return [
        `${CORPUS_SCRATCH}/sub-areas.ndjson`,
        ...campaign,
        // The script never runs it without one (it skips the pass); nor is one made up here.
        ...(flags.actor === null ? [] : [`--actor=${flags.actor}`]),
        ...(flags.applySubAreas ? ['--apply'] : []),
      ];
    case 'landmarks':
      return [
        '--refresh-bodies',
        ...refresh,
        flags.withoutCorpus
          ? '--without-corpus'
          : `--mentions=${flags.mentions ?? fromPackage(DEFAULT_MENTIONS)}`,
        ...campaign,
      ];
    case 'load-landmarks':
      return [...campaign, '--apply', ...(flags.withoutCorpus ? ['--without-corpus'] : [])];
    case 'load-landmark-names':
      return [...campaign, '--apply'];
    case 'backfill-cells':
    case 'prune-floor':
    case 'retire-absorbed':
      return [...campaign];
    case 'seed-standing':
      return [...campaign, `--gazetteer=${fromPackage(STANDING_GAZETTEER)}`];
  }
}

// ── Shell safety ──────────────────────────────────────────────────────────────────────────────────

/**
 * Characters a word may hold unquoted in bash and zsh: nothing that globs (`* ? [ ]`), expands
 * (`$ ~ { } !`, zsh's `^`), separates (`; & | < > ( )`, space), quotes, or comments (`#`).
 */
const BARE = /^[A-Za-z0-9_@%+=:,./-]+$/;

/**
 * A word as typed: bare when it is plain (and doesn't start with `=`, which zsh expands to a
 * command's path), else single-quoted with each `'` written `'\''`. Callers pass printable ASCII
 * only (flags are checked by {@link parseCorpusFlags}, ids by their patterns); {@link pasteWords}
 * refuses anything else.
 */
export function shellWord(word: string): string {
  if (BARE.test(word) && !word.startsWith('=')) return word;
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/** A campaign id must need no quoting at all: it is also a file name and a URL part. */
const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** A Convex id, by the script's own test (`*[!a-z0-9]*` is not a row to point the passes at). */
const RUN_ID = /^[a-z0-9]{1,64}$/;

/**
 * The words a pasted command line means, or `null` when it isn't strictly safe to paste: printable
 * ASCII only, words separated by single spaces, each word bare characters, single-quoted runs with
 * no `'` inside, and `\'`. Nothing else — no `$`, backtick, glob, `;`, `&`, `|`, redirection,
 * comment or newline outside quotes, no leading `=` or `~`. The test every command here passes.
 */
export function pasteWords(line: string): string[] | null {
  if (line.length === 0 || !PRINTABLE.test(line)) return null;
  const words: string[] = [];
  let i = 0;
  while (i <= line.length) {
    // One word: segments until an unquoted space or the end. An empty word (a leading, trailing or
    // doubled space) is refused.
    let word = '';
    const start = i;
    while (i < line.length && line[i] !== ' ') {
      if (line[i] === "'") {
        const end = line.indexOf("'", i + 1);
        if (end === -1) return null;
        word += line.slice(i + 1, end);
        i = end + 1;
      } else if (line[i] === '\\') {
        if (line[i + 1] !== "'") return null;
        word += "'";
        i += 2;
      } else {
        let j = i;
        while (j < line.length && line[j] !== ' ' && line[j] !== "'" && line[j] !== '\\') j++;
        const bare = line.slice(i, j);
        if (!BARE.test(bare) || (i === start && bare.startsWith('='))) return null;
        word += bare;
        i = j;
      }
    }
    if (i === start) return null;
    words.push(word);
    i += 1;
  }
  return words;
}

// ── The commands ──────────────────────────────────────────────────────────────────────────────────

/**
 * The last check before a command leaves core, whatever built it: every line passes
 * {@link pasteWords}. The builders below make only such lines by construction (their property tests
 * say so); this holds it at run time too, so a later change that slips can only ever print nothing.
 */
export function pasteSafe(commands: readonly CopyCommand[]): boolean {
  return commands.every((c) => pasteWords(c.command) !== null);
}

/** What a builder says when its own last check refuses a line. */
const NOT_PASTE_SAFE = 'A command came out that isn’t safe to paste, so none is shown.';

/** Each pass's comment: whether a rerun is safe, or why the order matters. */
function commentOf(pass: CorpusPassName, flags: CorpusFlags, required: boolean): string {
  switch (pass) {
    case 'build-region':
      return 'Rebuilds the region masks. Safe to rerun.';
    case 'merge':
      return 'Merges the three catalogs again. Every pass after it reads what it writes.';
    case 'load':
      return 'Loads the bodies from the last merge on this machine. An upsert, safe to rerun.';
    case 'load-sub-areas':
      return flags.applySubAreas
        ? 'Bays after their lakes, audited to the actor. Safe to rerun; skip it if the merge emitted no sub-areas.'
        : 'A dry run of the bays (the campaign didn’t pass --apply-sub-areas). Skip it if the merge emitted no sub-areas.';
    case 'landmarks':
      return 'Matches OSM and GNIS names to the bodies just loaded. Writes files only, safe to rerun.';
    case 'load-landmarks':
      return 'Loads the matched landmarks. Safe to rerun: a moderator’s edits and removals survive it.';
    case 'load-landmark-names':
      return 'Queues the unplaced names for review. Safe to rerun: a decided name never reopens.';
    case 'backfill-cells':
      return 'Restores each body’s prominence, which the load reset. Safe to rerun.';
    case 'prune-floor':
      return 'A dry run. Add --apply to move rows the floor refuses to dormant (never deleted).';
    case 'seed-standing':
      return 'A dry run. Add --apply to shelve new bodies with no sign anyone uses them.';
    case 'retire-absorbed':
      return required
        ? 'Needed: the merge folded duplicates the load can’t remove. A dry run; add --apply to fold them.'
        : 'A dry run. Add --apply to fold the duplicates the merge absorbed.';
  }
}

const isScriptPass = (pass: string): pass is CorpusPassName =>
  (CORPUS_SCRIPT_PASSES as readonly string[]).includes(pass);
const isHandPass = (pass: string): pass is CorpusPassName =>
  (CORPUS_HAND_PASSES as readonly string[]).includes(pass);

/** The line for one pass: the env that rejoins the campaign (script passes), the tool, the args. */
function passLine(
  pass: CorpusPassName,
  flags: CorpusFlags,
  campaignId: string | null,
  runId: string | undefined,
): string {
  const env = isScriptPass(pass)
    ? [
        ...(runId === undefined ? [] : [`${CORPUS_PASS_ENV.parent}=${runId}`]),
        `${CORPUS_PASS_ENV.pass}=${pass}`,
      ]
    : [];
  const { filter, verb } = CORPUS_PASS_TOOLS[pass];
  return [...env, 'pnpm', '--filter', filter, verb, ...corpusPassArgs(pass, flags, campaignId)]
    .map(shellWord)
    .join(' ');
}

/** No flags: what a by-hand pass, or a script pass that reads none, is run with. */
const NO_FLAGS: CorpusFlags = {
  refresh: false,
  applySubAreas: false,
  actor: null,
  mentions: null,
  withoutCorpus: false,
  skipLandmarks: false,
  prod: false,
};

/**
 * A by-hand pass reads no flag but `--prod`: the campaign's, so it reaches the same deployment. A
 * record with no flags predates `--prod` (B07-5), so its campaign was dev's.
 */
const handFlags = (flags: readonly string[] | null): CorpusFlags => ({
  ...NO_FLAGS,
  prod: flags?.includes('--prod') === true,
});

/**
 * The passes whose command reads no flag: they can be printed for a reconstructed campaign. `--prod`
 * doesn't count: a reconstructed campaign's flags were never recorded, which predates `--prod`
 * (B07-5), so it ran on dev and its commands carry none.
 */
const FLAG_FREE: ReadonlySet<CorpusPassName> = new Set(
  [...CORPUS_SCRIPT_PASSES, ...CORPUS_HAND_PASSES].filter(
    (p) =>
      !Object.entries(CORPUS_FLAG_EFFECTS).some(
        ([flag, passes]) => flag !== '--prod' && passes.includes(p),
      ),
  ),
);

const NOT_RECORDED = 'This campaign’s flags weren’t recorded, so its passes can’t be filled in.';

/** Why an id can't be printed, or `null`. */
function idProblem(campaignId: string, runId: string | undefined): string | null {
  if (!PLAIN_ID.test(campaignId)) return 'Its campaign id isn’t safe to paste into a terminal.';
  if (runId !== undefined && !RUN_ID.test(runId)) return 'Its run id isn’t a Convex id.';
  return null;
}

/**
 * The commands to finish a campaign (board 6.2's *Your machine*). From the first script pass not
 * done (failed, marked, stalled, never started), in the plan's order, every script pass not done
 * and not skipped under the campaign's flags, each as the script would run it; a stop at or before
 * the merge is the whole script again instead (the merge writes its manifest last, so nothing after
 * it may run on a half merge). Then the by-hand passes not yet done, *retire-absorbed* first while
 * it is required. While a pass is running (or late, which nothing says died) nothing is printed:
 * a second copy of a running load is the one mistake here. A finished campaign with every by-hand
 * pass done prints nothing. On a console of another deployment than the campaign's, nothing either,
 * and the reason says where it ran ({@link corpusElsewhere}).
 */
export function corpusResumeCommands(
  campaign: CorpusResumeCampaign,
  passes: readonly CorpusResumePass[],
  consoleTier: ConsoleTier,
): CorpusResumeCommands {
  const flagsRecorded = campaign.flags !== null;
  const none = (reason: string): CorpusResumeCommands => ({
    commands: [],
    flagsRecorded,
    reason,
    rejoins: false,
  });

  const elsewhere = corpusElsewhere(corpusCampaignTier(campaign.flags), consoleTier, 'campaign');
  if (elsewhere !== null) return none(elsewhere);
  const idIssue = idProblem(campaign.campaignId, campaign.runId);
  if (idIssue !== null) return none(idIssue);
  if (passes.some((p) => p.state === 'running' || p.state === 'late')) {
    return none('A pass is still running. Its commands show once the campaign stops.');
  }

  const byName = new Map<string, CorpusResumePass>();
  for (const p of passes) byName.set(p.pass, p);
  const stateOf = (pass: CorpusPassName) => byName.get(pass)?.state;

  const given = campaign.flags ?? [];
  const parsed = campaign.flags === null ? null : parseCorpusFlags(campaign.flags);
  const flags = parsed?.ok === true ? parsed.value : null;
  const remaining = CORPUS_SCRIPT_PASSES.filter((pass) => {
    const s = stateOf(pass);
    if (s === 'done' || s === 'dryRun' || s === 'skipped') return false;
    return flags === null || corpusSkipOf(pass, flags) === null;
  });

  // The script's passes: the plan's order, from the first not done.
  let script: CopyCommand[] = [];
  let reason: string | null = null;
  if (remaining.length > 0) {
    if (parsed === null) reason = NOT_RECORDED;
    else if (!parsed.ok) reason = parsed.reason;
    else {
      const stop = remaining[0];
      script =
        stop === 'build-region' || stop === 'merge'
          ? [
              {
                comment:
                  stop === 'merge'
                    ? 'The merge starts over: run the whole script again. It writes its manifest last, so nothing after it may run on a half merge.'
                    : 'It stopped before the merge: run the whole script again.',
                command: [RUN_CORPUS_SCRIPT, campaign.campaignId, ...given]
                  .map(shellWord)
                  .join(' '),
              },
            ]
          : remaining.map((pass) => ({
              comment: commentOf(pass, parsed.value, false),
              command: passLine(pass, parsed.value, campaign.campaignId, campaign.runId),
            }));
    }
  }
  const wholeScript = script[0]?.command.startsWith(RUN_CORPUS_SCRIPT) === true;
  const rejoins = campaign.runId !== undefined && script.length > 0 && !wholeScript;

  // The by-hand passes not yet done: what the script's last lines print (`handPassesLeft`).
  const required = (pass: CorpusPassName) => stateOf(pass) === 'required';
  const handWith = handFlags(campaign.flags);
  const hand = handPassesLeft(passes).map((pass) => ({
    comment: commentOf(pass, handWith, required(pass)),
    command: passLine(pass, handWith, campaign.campaignId, undefined),
  }));

  const commands = [...script, ...hand];
  if (!pasteSafe(commands)) return none(NOT_PASTE_SAFE);
  return { commands, flagsRecorded, reason, rejoins };
}

/**
 * The by-hand passes not yet done, in the order to run them: *retire-absorbed* first while it is
 * required, then the plan's order. A pass done, skipped, stalled (it may still be running on the
 * laptop, so it isn't offered twice) or waiting isn't left; one never run, failed, dry-run or
 * required is. The by-hand half of {@link corpusResumeCommands}, and all of {@link corpusPassesOwed}
 * once the campaign has stopped. A name given twice reads its last.
 */
function handPassesLeft(passes: readonly CorpusResumePass[]): CorpusPassName[] {
  const byName = new Map<string, CorpusPassState>();
  for (const p of passes) byName.set(p.pass, p.state);
  const left = CORPUS_HAND_PASSES.filter((pass) => {
    const s = byName.get(pass);
    return s !== 'done' && s !== 'skipped' && s !== 'stalled' && s !== 'waiting';
  });
  const required = (pass: CorpusPassName) => byName.get(pass) === 'required';
  return [...left.filter(required), ...left.filter((p) => !required(p))];
}

/** What {@link corpusCampaignStopped} reads of a campaign: its row's status, mark and liveness. */
export interface CorpusCampaignStop {
  /** The campaign row's `importRuns.status`. */
  status: string;
  /** It was marked failed in the console. */
  marked: boolean;
  /** Its liveness's state (core's `campaignLiveness`) at the reader's clock. */
  liveness: string;
}

/**
 * **Whether a campaign has stopped** — ended, marked failed, or stalled — so what is left of it is
 * offered. While it runs, on time or late, nothing is: a pass may still be running.
 */
export function corpusCampaignStopped(c: CorpusCampaignStop): boolean {
  return c.status !== 'running' || c.marked || c.liveness === 'stalled';
}

/**
 * **The by-hand passes a campaign still owes** — one rule for the campaign page, whose *Your machine*
 * prints their commands ({@link corpusResumeCommands}), and Health's *On your machine*, which names
 * them and links that page. None until the campaign has stopped ({@link corpusCampaignStopped}), nor
 * while any pass is running or late; then every by-hand pass not yet done, *retire-absorbed* first
 * while it is required.
 */
export function corpusPassesOwed(
  campaign: CorpusCampaignStop,
  passes: readonly CorpusResumePass[],
): CorpusPassName[] {
  if (!corpusCampaignStopped(campaign)) return [];
  if (passes.some((p) => p.state === 'running' || p.state === 'late')) return [];
  return handPassesLeft(passes);
}

/**
 * *Run it again* under a single pass's page: that pass's command, with its campaign's id and flags
 * when it ran under one, or, for a pass run on its own (as `run-canonical.sh`'s loads are), the
 * deployment its row recorded on ({@link CorpusPassUnder}). A pass whose command reads a flag the
 * record doesn't hold (a reconstructed campaign), or that the campaign's flags skip, or whose values
 * can't be made safe, has none, and the reason says why. So has one on a console of another
 * deployment than the one it ran on ({@link corpusElsewhere}), by the one rule
 * ({@link corpusPassTier}) whether it ran under a campaign or not; on its own deployment's console it
 * carries `--prod` there on production's, as a campaign's does.
 */
export function corpusPassCommand(
  pass: CorpusPassName,
  under: CorpusPassUnder,
  consoleTier: ConsoleTier,
): CorpusPassCommand {
  const refuse = (reason: string): CorpusPassCommand => ({ command: null, reason });
  if (!isScriptPass(pass) && !isHandPass(pass)) return refuse('The plan has no such pass.');
  const elsewhere = corpusElsewhere(corpusPassTier(under), consoleTier, 'pass');
  if (elsewhere !== null) return refuse(elsewhere);
  if (typeof under === 'string') {
    if (pass === 'load-sub-areas') {
      return refuse('It needs the --actor= its campaign gave it: every sub-area write is audited.');
    }
    const alone: CorpusFlags = { ...NO_FLAGS, prod: under === 'production' };
    const command = {
      comment: commentOf(pass, alone, false),
      command: passLine(pass, alone, null, undefined),
    };
    return pasteSafe([command]) ? { command, reason: null } : refuse(NOT_PASTE_SAFE);
  }
  const campaign = under;
  const idIssue = idProblem(campaign.campaignId, campaign.runId);
  if (idIssue !== null) return refuse(idIssue);
  let flags = NO_FLAGS;
  if (isHandPass(pass)) {
    // A by-hand pass reads no flag but the campaign's `--prod`: its id is all else it needs.
    flags = handFlags(campaign.flags);
  } else if (campaign.flags === null) {
    if (!FLAG_FREE.has(pass)) return refuse(NOT_RECORDED);
  } else {
    const parsed = parseCorpusFlags(campaign.flags);
    if (!parsed.ok) return refuse(parsed.reason);
    flags = parsed.value;
    const skip = corpusSkipOf(pass, flags);
    if (skip !== null) return refuse(`The campaign skipped it (${skip}).`);
  }
  const command = {
    comment: commentOf(pass, flags, false),
    command: passLine(pass, flags, campaign.campaignId, campaign.runId),
  };
  return pasteSafe([command]) ? { command, reason: null } : refuse(NOT_PASTE_SAFE);
}

/**
 * The text *Copy* puts on the clipboard for a block of commands: the commands alone, joined so a
 * failing one stops the rest (the script's `set -e`), one per line. No `#` comments: zsh, macOS's
 * shell, runs a pasted `# …` line as a command unless `interactivecomments` is set.
 */
export function corpusCopyText(commands: readonly CopyCommand[]): string {
  return commands.map((c) => c.command).join(' && \\\n');
}

/**
 * *Afterwards*' region stats line (D353) on a console of `tier`: the console has no button for it
 * (the founder, fork 2 (c)); the page shows when it last ran and this, to copy. An internal action on
 * Convex, run from the laptop through run-log's pinned `call` (D473), which proves the deployment
 * before it calls: `--prod` on production's console, none on dev's. A console that can't tell which
 * it is on gets no line at all (D474): the caller has no tier to pass. It pages the whole
 * `waterBodies` table (Ma60).
 */
export function regionStatsCommand(tier: 'production' | 'dev'): string {
  return `pnpm --filter @skating/run-log call${tier === 'production' ? ' --prod' : ''} regionStats:recompute`;
}

/** {@link regionStatsCommand} on dev's console. */
export const REGION_STATS_COMMAND = regionStatsCommand('dev');

/**
 * *Afterwards*' catalog coverage line on a console of `tier`: a laptop command that queries USGS's
 * 3DHP service and records a `catalog_edh_coverage` snapshot on the deployment it proves first
 * (`--prod` on production's console, none on dev's; none at all on a console that can't tell, as
 * {@link regionStatsCommand}); nothing of it runs on Convex.
 */
export function catalogCoverageCommand(tier: 'production' | 'dev'): string {
  return `pnpm --filter @skating/etl measure-3dhp${tier === 'production' ? ' --prod' : ''}`;
}

/** {@link catalogCoverageCommand} on dev's console. */
export const CATALOG_COVERAGE_COMMAND = catalogCoverageCommand('dev');
