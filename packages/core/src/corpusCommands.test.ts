import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_COVERAGE_COMMAND,
  CORPUS_FLAG_EFFECTS,
  CORPUS_PASS_ENV,
  CORPUS_PASS_TOOLS,
  type ConsoleTier,
  type CorpusPassState,
  type CorpusPassUnder,
  type CorpusResumeCampaign,
  type CorpusResumePass,
  catalogCoverageCommand,
  corpusCampaignStopped,
  corpusCampaignTier,
  corpusCopyText,
  corpusElsewhere,
  corpusPassArgs,
  corpusPassCommand,
  corpusPassesOwed,
  corpusPassTier,
  corpusResumeCommands,
  corpusSkipOf,
  corpusTierFlags,
  parseCorpusFlags,
  pasteSafe,
  pasteWords,
  REGION_STATS_COMMAND,
  RUN_CORPUS_SCRIPT,
  regionStatsCommand,
  shellWord,
} from './corpusCommands';
import { CORPUS_HAND_PASSES, CORPUS_SCRIPT_PASSES, type CorpusPassName } from './corpusRunPlan';

const RUN = 'k17abc123def';

/**
 * The builders on the console of the deployment the campaign ran on, where they offer commands; a
 * console elsewhere is its own describe, below.
 */
const ownConsole = (under: CorpusPassUnder): ConsoleTier => corpusPassTier(under);
const resume = (c: CorpusResumeCampaign, p: readonly CorpusResumePass[]) =>
  corpusResumeCommands(c, p, ownConsole(c));
const passCommand = (pass: CorpusPassName, under: CorpusPassUnder) =>
  corpusPassCommand(pass, under, ownConsole(under));

const ACTOR = 'j9profile42';

/** The campaign page's passes, every one `done` unless named. */
function passes(states: Partial<Record<CorpusPassName, CorpusPassState>> = {}): CorpusResumePass[] {
  return [
    ...CORPUS_SCRIPT_PASSES.map((pass) => ({
      pass,
      by: 'script' as const,
      state: states[pass] ?? 'done',
      skipped: null,
    })),
    ...CORPUS_HAND_PASSES.map((pass) => ({
      pass,
      by: 'hand' as const,
      state: states[pass] ?? 'done',
      skipped: null,
    })),
  ];
}

const campaign = (
  flags: readonly string[] | null,
  extra: Partial<CorpusResumeCampaign> = {},
): CorpusResumeCampaign => ({ campaignId: 'n7-20260807', flags, runId: RUN, ...extra });

/**
 * The placeholders (`<profileId>`) a pasted line's words carry that its campaign didn't: read from
 * the words the shell would see, so a quoted one counts, and anything the campaign recorded itself
 * is echoed back as it was (`'--actor= <A'` is its actor, one literal word, not a placeholder).
 */
function madeUpPlaceholders(line: string, campaign: CorpusResumeCampaign): string[] {
  const input = JSON.stringify(campaign);
  return (pasteWords(line) ?? [])
    .flatMap((w) => w.match(/<[A-Za-z][\w-]*>/g) ?? [])
    .filter((p) => !input.includes(p));
}

/** The pass a printed line runs: its `RUN_CORPUS_PASS`, or its verb for a by-hand pass. */
function passOfLine(line: string): string {
  const words = pasteWords(line);
  if (words === null) throw new Error(`not safe to paste: ${line}`);
  const env = words.find((w) => w.startsWith(`${CORPUS_PASS_ENV.pass}=`));
  if (env !== undefined) return env.slice(CORPUS_PASS_ENV.pass.length + 1);
  if (words[0] === RUN_CORPUS_SCRIPT) return 'script';
  return words[words.indexOf('pnpm') + 3] as string;
}

describe('corpusResumeCommands', () => {
  it('picks a campaign up at the pass it stopped at, each pass as the script runs it', () => {
    const result = resume(
      campaign(['--refresh', '--apply-sub-areas', `--actor=${ACTOR}`, '--without-corpus']),
      passes({
        load: 'failed',
        'load-sub-areas': 'notRun',
        landmarks: 'notRun',
        'load-landmarks': 'notRun',
        'retire-absorbed': 'required',
        'prune-floor': 'notRun',
        'seed-standing': 'notRun',
      }),
    );
    expect(result.reason).toBeNull();
    expect(result.flagsRecorded).toBe(true);
    expect(result.rejoins).toBe(true);
    expect(result.commands.map((c) => c.command)).toEqual([
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=load pnpm --filter @skating/etl load .scratch/merge/bodies.ndjson --campaign=n7-20260807`,
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=load-sub-areas pnpm --filter @skating/etl load-sub-areas .scratch/merge/sub-areas.ndjson --campaign=n7-20260807 --actor=${ACTOR} --apply`,
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=landmarks pnpm --filter @skating/etl landmarks --refresh-bodies --refresh --without-corpus --campaign=n7-20260807`,
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=load-landmarks pnpm --filter @skating/etl load-landmarks --campaign=n7-20260807 --apply --without-corpus`,
      // retire-absorbed first while it is required; load-landmark-names is skipped (no corpus).
      'pnpm --filter @skating/etl retire-absorbed --campaign=n7-20260807',
      'pnpm --filter @skating/etl prune-floor --campaign=n7-20260807',
      'pnpm --filter @skating/seed-destinations seed-standing --campaign=n7-20260807 --gazetteer=../../training_data/google_group/gazetteer.csv',
    ]);
    expect(result.commands[4]?.comment).toMatch(/^Needed/);
    for (const c of result.commands) expect(c.comment.length).toBeGreaterThan(0);
  });

  it('echoes a recorded actor holding " <A" back as one quoted word, not a placeholder', () => {
    // The counterexample fast-check once found: the placeholder check matched inside the quotes.
    const recorded = campaign(['--actor= <A']);
    const result = resume(recorded, passes({ 'load-sub-areas': 'failed' }));
    const line = result.commands[0]?.command ?? '';
    expect(line).toContain("'--actor= <A'");
    expect(pasteWords(line)).toContain('--actor= <A');
    expect(line).toMatch(/(^| )<[A-Za-z]/); // what the old check, blind to quotes, tripped on
    expect(madeUpPlaceholders(line, recorded)).toEqual([]);
    // A placeholder the builder made up counts, quoted or not; one the campaign recorded doesn't.
    expect(madeUpPlaceholders("pnpm x '--actor=<profileId>'", recorded)).toEqual(['<profileId>']);
    expect(madeUpPlaceholders("pnpm 'a <run>'", recorded)).toEqual(['<run>']);
    expect(madeUpPlaceholders("pnpm '--actor=<me>'", campaign(['--actor=<me>']))).toEqual([]);
  });

  it('reads the default inventory, and a dry sub-area pass, as the script does', () => {
    const result = resume(
      campaign([`--actor=${ACTOR}`, "--mentions=/Users/x/My Data/it's.csv"]),
      passes({ 'load-sub-areas': 'stalled', landmarks: 'notRun', 'load-landmark-names': 'failed' }),
    );
    expect(result.commands.map((c) => c.command)).toEqual([
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=load-sub-areas pnpm --filter @skating/etl load-sub-areas .scratch/merge/sub-areas.ndjson --campaign=n7-20260807 --actor=${ACTOR}`,
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=landmarks pnpm --filter @skating/etl landmarks --refresh-bodies '--mentions=/Users/x/My Data/it'\\''s.csv' --campaign=n7-20260807`,
      `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=load-landmark-names pnpm --filter @skating/etl load-landmark-names --campaign=n7-20260807 --apply`,
    ]);
    expect(result.commands[0]?.comment).toMatch(/dry run/);
    const defaulted = resume(campaign([]), passes({ landmarks: 'failed' }));
    expect(defaulted.commands[0]?.command).toContain(
      '--mentions=../../training_data/google_group/mentions/mentions.csv',
    );
  });

  it('runs the whole script again from a stop at or before the merge', () => {
    const flags = ['--skip-landmarks', '--mentions=/a b/m.csv'];
    const atMerge = resume(campaign(flags), passes({ merge: 'failed', load: 'notRun' }));
    expect(atMerge.commands[0]).toEqual({
      comment: expect.stringMatching(/^The merge starts over/),
      command: `${RUN_CORPUS_SCRIPT} n7-20260807 --skip-landmarks '--mentions=/a b/m.csv'`,
    });
    expect(atMerge.rejoins).toBe(false);
    const atStart = resume(campaign([]), passes({ 'build-region': 'notRun' }));
    expect(atStart.commands).toEqual([
      {
        comment: expect.stringMatching(/before the merge/),
        command: `${RUN_CORPUS_SCRIPT} n7-20260807`,
      },
    ]);
  });

  it('leaves out what the flags skip, and what the page says was skipped', () => {
    const result = resume(
      campaign(['--skip-landmarks']),
      passes({
        load: 'failed',
        'load-sub-areas': 'notRun',
        landmarks: 'notRun',
        'load-landmarks': 'notRun',
      }),
    );
    expect(result.commands.map((c) => passOfLine(c.command))).toEqual(['load']);
    const skippedOnPage = resume(
      campaign([`--actor=${ACTOR}`]),
      passes({ load: 'failed', 'load-sub-areas': 'skipped' }),
    );
    expect(skippedOnPage.commands.map((c) => passOfLine(c.command))).toEqual(['load']);
  });

  it('prints nothing while a pass is running or late', () => {
    for (const state of ['running', 'late'] as const) {
      const result = resume(campaign([]), passes({ load: state, 'prune-floor': 'notRun' }));
      expect(result.commands).toEqual([]);
      expect(result.reason).toMatch(/still running/);
    }
  });

  it('under a finished campaign, the by-hand passes left; then nothing', () => {
    const left = resume(
      campaign([]),
      passes({
        'load-sub-areas': 'skipped',
        'prune-floor': 'dryRun',
        'seed-standing': 'stalled',
        'retire-absorbed': 'failed',
      }),
    );
    expect(left.reason).toBeNull();
    expect(left.rejoins).toBe(false);
    expect(left.commands.map((c) => passOfLine(c.command))).toEqual([
      'prune-floor',
      'retire-absorbed',
    ]);
    expect(left.commands[1]?.comment).not.toMatch(/^Needed/);
    expect(resume(campaign([]), passes())).toEqual({
      commands: [],
      flagsRecorded: true,
      reason: null,
      rejoins: false,
    });
  });

  it('fills no script pass for a reconstructed campaign, and says so', () => {
    const result = resume(
      campaign(null),
      passes({ load: 'failed', 'retire-absorbed': 'required' }),
    );
    expect(result.flagsRecorded).toBe(false);
    expect(result.reason).toMatch(/weren’t recorded/);
    expect(result.commands.map((c) => passOfLine(c.command))).toEqual(['retire-absorbed']);
    // Nothing left in the script: no reason to give.
    expect(resume(campaign(null), passes()).reason).toBeNull();
  });

  it('treats a pass missing from the page as not run, and passes over a name it does not know', () => {
    const page = passes({ load: 'failed' }).filter((p) => p.pass !== 'landmarks');
    page.push({ pass: 'a-newer-pass', by: 'script', state: 'failed', skipped: null });
    const result = resume(campaign([]), page);
    expect(result.commands.map((c) => passOfLine(c.command))).toEqual(['load', 'landmarks']);
  });

  it('without the campaign row, the passes still name themselves but do not rejoin it', () => {
    const result = resume({ campaignId: 'c1', flags: [] }, passes({ landmarks: 'failed' }));
    expect(result.rejoins).toBe(false);
    expect(result.commands[0]?.command).toMatch(/^RUN_CORPUS_PASS=landmarks pnpm /);
  });

  it.each([
    ['a campaign id that needs quoting', { campaignId: 'a b' }, /campaign id/],
    ['a campaign id that starts with a dash', { campaignId: '-rf' }, /campaign id/],
    ['a run id that is not a Convex id', { runId: 'x;rm -rf ~' }, /run id/],
  ])('refuses %s', (_, extra, reason) => {
    const result = resume(campaign([], extra), passes({ load: 'failed', 'prune-floor': 'notRun' }));
    expect(result.commands).toEqual([]);
    expect(result.reason).toMatch(reason);
  });

  it('a --prod campaign: every command reaches production, the by-hand passes too; a dev one none', () => {
    const prod = resume(
      campaign(['--without-corpus', '--prod']),
      passes({ load: 'failed', 'prune-floor': 'notRun', 'retire-absorbed': 'notRun' }),
    );
    expect(prod.reason).toBeNull();
    expect(prod.commands.length).toBeGreaterThan(2);
    for (const c of prod.commands) expect(c.command).toMatch(/ --prod$/);
    const dev = resume(
      campaign(['--without-corpus']),
      passes({ load: 'failed', 'prune-floor': 'notRun' }),
    );
    for (const c of dev.commands) expect(c.command).not.toContain('--prod');
    // A stop at the merge is the whole script again, with the campaign's --prod among its flags.
    const whole = resume(campaign(['--prod']), passes({ merge: 'failed' }));
    expect(whole.commands[0]?.command).toMatch(/^scripts\/etl\/run-corpus\.sh \S+ --prod$/);
  });

  it.each([
    [['--actor=a\nb'], /isn’t safe to paste/],
    [['--actor='], /--actor= was empty/],
    [['--apply-sub-areas'], /no --actor=/],
    [['--mentions='], /--mentions= was empty/],
    [['--mentions=rel/m.csv'], /relative/],
    [['--refresh; rm -rf ~'], /doesn’t know its flag '--refresh; rm -rf ~'/],
  ])('holds the script back for flags %j, still printing the by-hand passes', (flags, reason) => {
    const result = resume(campaign(flags), passes({ load: 'failed', 'prune-floor': 'notRun' }));
    expect(result.reason).toMatch(reason);
    expect(result.commands.map((c) => passOfLine(c.command))).toEqual(['prune-floor']);
  });
});

describe('corpusPassCommand', () => {
  it('is a pass’s own line, under its campaign or on its own', () => {
    expect(passCommand('merge', campaign(['--refresh']))).toEqual({
      command: {
        comment: expect.any(String),
        command: `RUN_CORPUS_PARENT=${RUN} RUN_CORPUS_PASS=merge pnpm --filter @skating/etl merge --campaign=n7-20260807 --refresh`,
      },
      reason: null,
    });
    expect(passCommand('load', 'dev').command?.command).toBe(
      'RUN_CORPUS_PASS=load pnpm --filter @skating/etl load .scratch/merge/bodies.ndjson',
    );
    expect(passCommand('build-region', 'dev').command?.command).toBe(
      'RUN_CORPUS_PASS=build-region pnpm --filter @skating/admin-areas build-region',
    );
    expect(passCommand('prune-floor', campaign([])).command?.command).toBe(
      'pnpm --filter @skating/etl prune-floor --campaign=n7-20260807',
    );
  });

  it('fills a flag-free pass for a reconstructed campaign, and no other', () => {
    expect(passCommand('load', campaign(null)).command?.command).toContain('--campaign=');
    expect(passCommand('retire-absorbed', campaign(null)).reason).toBeNull();
    for (const pass of ['merge', 'landmarks', 'load-sub-areas', 'load-landmarks'] as const) {
      expect(passCommand(pass, campaign(null)).reason).toMatch(/weren’t recorded/);
    }
  });

  it('refuses what it can’t fill faithfully', () => {
    expect(passCommand('load-sub-areas', 'dev').reason).toMatch(/--actor=/);
    expect(passCommand('load-sub-areas', campaign([])).reason).toMatch(
      /skipped it \(no --actor given\)/,
    );
    expect(passCommand('landmarks', campaign(['--skip-landmarks'])).reason).toMatch(/skipped/);
    expect(passCommand('load', campaign(['--nope'])).reason).toMatch(/doesn’t know/);
    expect(passCommand('load', campaign([], { campaignId: '$(id)' })).reason).toMatch(
      /campaign id/,
    );
    expect(passCommand('nope' as CorpusPassName, 'dev').reason).toMatch(/no such pass/);
  });
});

describe('the small pieces', () => {
  it('reads flags as the script’s loop does: the last of each wins', () => {
    const parsed = parseCorpusFlags(['--actor=a', '--actor=b', '--mentions=/x', '--mentions=/y']);
    expect(parsed).toEqual({
      ok: true,
      value: expect.objectContaining({ actor: 'b', mentions: '/y' }),
    });
  });

  it('skips by the script’s rules', () => {
    const flags = (more: Partial<Parameters<typeof corpusSkipOf>[1]>) => ({
      refresh: false,
      applySubAreas: false,
      actor: 'a',
      mentions: null,
      withoutCorpus: false,
      skipLandmarks: false,
      prod: false,
      ...more,
    });
    expect(corpusSkipOf('load-landmark-names', flags({ withoutCorpus: true }))).toMatch(/without/);
    expect(corpusSkipOf('load-landmarks', flags({ withoutCorpus: true }))).toBeNull();
    expect(corpusSkipOf('landmarks', flags({ skipLandmarks: true }))).toBe('--skip-landmarks');
    expect(corpusSkipOf('merge', flags({ skipLandmarks: true, actor: null }))).toBeNull();
  });

  it('never makes up an actor for the sub-area pass', () => {
    const flags = parseCorpusFlags([]);
    if (!flags.ok) throw new Error('no flags parse');
    expect(corpusPassArgs('load-sub-areas', flags.value, 'c1')).toEqual([
      '.scratch/merge/sub-areas.ndjson',
      '--campaign=c1',
    ]);
  });

  it('copies a block as one chain, without comments', () => {
    expect(
      corpusCopyText([
        { comment: 'a', command: 'pnpm a' },
        { comment: 'b', command: 'pnpm b' },
      ]),
    ).toBe('pnpm a && \\\npnpm b');
  });

  it('pasteWords refuses every shell metacharacter outside quotes', () => {
    for (const bad of [
      '',
      'a  b',
      ' a',
      'a $(id)',
      'a $HOME',
      'a x$y',
      'a `id`',
      'a;b',
      'a|b',
      'a&b',
      'a>b',
      'a<b',
      'a #c',
      'a ~/x',
      'a =ls',
      'a *',
      "a 'b",
      'a \\b',
      'a\nb',
      'a\tb',
      'a é',
      'a {b,c}',
      'a !x',
    ]) {
      expect(pasteWords(bad), bad).toBeNull();
    }
    expect(pasteWords("a 'b c'd \\'")).toEqual(['a', 'b cd', "'"]);
  });

  it('the two Afterwards commands are what the docs say to run, and safe to paste', () => {
    expect(pasteWords(REGION_STATS_COMMAND)).toEqual([
      'pnpm',
      '--filter',
      '@skating/run-log',
      'call',
      'regionStats:recompute',
    ]);
    // Production's console: the same, with `--prod` (a console that can't say gets none: its
    // caller has no tier to give, and the type takes none).
    expect(pasteWords(regionStatsCommand('production'))).toEqual([
      'pnpm',
      '--filter',
      '@skating/run-log',
      'call',
      '--prod',
      'regionStats:recompute',
    ]);
    expect(catalogCoverageCommand('production')).toBe(`${CATALOG_COVERAGE_COMMAND} --prod`);
    expect(regionStatsCommand('dev')).toBe(REGION_STATS_COMMAND);
    expect(catalogCoverageCommand('dev')).toBe(CATALOG_COVERAGE_COMMAND);
    // @ts-expect-error: an unknown console has no command, so the builder takes no such tier.
    regionStatsCommand('unknown');
    // @ts-expect-error: the same for catalog coverage.
    catalogCoverageCommand(null);
    expect(pasteWords(CATALOG_COVERAGE_COMMAND)).toEqual([
      'pnpm',
      '--filter',
      '@skating/etl',
      'measure-3dhp',
    ]);
  });

  it('every pass has a tool, and every flag effect names known passes', () => {
    expect(Object.keys(CORPUS_PASS_TOOLS).sort()).toEqual(
      [...CORPUS_SCRIPT_PASSES, ...CORPUS_HAND_PASSES].sort(),
    );
    for (const passes of Object.values(CORPUS_FLAG_EFFECTS)) {
      for (const p of passes) expect(CORPUS_SCRIPT_PASSES as readonly string[]).toContain(p);
    }
  });
});

// ── Properties ────────────────────────────────────────────────────────────────────────────────────

const STATES: readonly CorpusPassState[] = [
  'done',
  'stalled',
  'waiting',
  'failed',
  'skipped',
  'notRun',
  'required',
  'dryRun',
];

/** Any string, hostile ones weighted in. */
const hostile = fc.oneof(
  fc.string({ maxLength: 24 }),
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.constantFrom(
    "a'b",
    'a b',
    '$(rm -rf ~)',
    '`id`',
    ';rm -rf ~',
    'x\ny',
    '-rf',
    '--prod',
    '"q"',
    '\\',
    "'",
    '=ls',
    '~root',
    '',
  ),
);

/** A valid value for `--actor=` / `--mentions=`, or a hostile one. */
const actorValue = fc.oneof(fc.constantFrom(ACTOR, 'k1'), hostile);
const mentionsValue = fc.oneof(
  fc.constantFrom('/Users/x/m.csv', '/a b/c.csv'),
  hostile.map((s) => `/${s}`),
  hostile,
);

const flagList = fc
  .record({
    refresh: fc.boolean(),
    apply: fc.boolean(),
    actor: fc.option(actorValue, { nil: undefined }),
    mentions: fc.option(mentionsValue, { nil: undefined }),
    withoutCorpus: fc.boolean(),
    skipLandmarks: fc.boolean(),
    prod: fc.boolean(),
    extra: fc.option(hostile, { nil: undefined }),
  })
  .chain((r) => {
    const flags = [
      ...(r.refresh ? ['--refresh'] : []),
      ...(r.apply ? ['--apply-sub-areas'] : []),
      ...(r.actor === undefined ? [] : [`--actor=${r.actor}`]),
      ...(r.mentions === undefined ? [] : [`--mentions=${r.mentions}`]),
      ...(r.withoutCorpus ? ['--without-corpus'] : []),
      ...(r.skipLandmarks ? ['--skip-landmarks'] : []),
      ...(r.prod ? ['--prod'] : []),
      ...(r.extra === undefined ? [] : [r.extra]),
    ];
    return fc.shuffledSubarray(flags, { minLength: flags.length }).map((f) => f);
  });

const page = fc
  .tuple(
    fc.array(fc.constantFrom(...STATES), {
      minLength: CORPUS_SCRIPT_PASSES.length,
      maxLength: CORPUS_SCRIPT_PASSES.length,
    }),
    fc.array(fc.constantFrom(...STATES, 'running' as const, 'late' as const), {
      minLength: CORPUS_HAND_PASSES.length,
      maxLength: CORPUS_HAND_PASSES.length,
    }),
    fc.boolean(),
  )
  .map(([script, hand, withRunning]) => {
    const states: Partial<Record<CorpusPassName, CorpusPassState>> = {};
    CORPUS_SCRIPT_PASSES.forEach((p, i) => {
      states[p] = script[i] as CorpusPassState;
    });
    CORPUS_HAND_PASSES.forEach((p, i) => {
      states[p] = (
        withRunning ? hand[i] : hand[i] === 'running' || hand[i] === 'late' ? 'notRun' : hand[i]
      ) as CorpusPassState;
    });
    return passes(states);
  });

const campaignArb = fc.record({
  campaignId: fc.oneof(fc.constantFrom('n7-20260807', 'c1', 'a.b_c'), hostile),
  flags: fc.option(flagList, { nil: null }),
  runId: fc.option(fc.oneof(fc.constantFrom(RUN, 'abc'), hostile), { nil: undefined }),
});

const isFinished = (s: CorpusPassState | undefined) => s === 'done' || s === 'dryRun';

describe('properties', () => {
  it('shellWord round-trips any printable word through the strict paste check', () => {
    fc.assert(
      fc.property(
        fc.string({
          unit: fc.integer({ min: 0x20, max: 0x7e }).map((c) => String.fromCharCode(c)),
          minLength: 1,
        }),
        (w) => {
          expect(pasteWords(`pnpm ${shellWord(w)}`)).toEqual(['pnpm', w]);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('is deterministic, and every command is safe to paste, with --prod only for a --prod campaign', () => {
    fc.assert(
      fc.property(campaignArb, page, (c, p) => {
        const once = resume(c, p);
        expect(resume(c, p)).toEqual(once);
        for (const { command, comment } of once.commands) {
          const words = pasteWords(command);
          expect(words, command).not.toBeNull();
          expect(words?.includes('--prod'), command).toBe(c.flags?.includes('--prod') === true);
          // No placeholder (`<profileId>`) ever stands in for a value.
          expect(madeUpPlaceholders(command, c), command).toEqual([]);
          expect(comment.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 3000 },
    );
  });

  it('never prints a pass before the stop, a pass done, or one the flags skip; in plan order', () => {
    fc.assert(
      fc.property(campaignArb, page, (c, p) => {
        const result = resume(c, p);
        const state = new Map(p.map((x) => [x.pass, x.state]));
        const printed = result.commands.map((x) => passOfLine(x.command));
        const script = printed.filter(
          (x) => x !== 'script' && (CORPUS_SCRIPT_PASSES as readonly string[]).includes(x),
        );
        const parsed = c.flags === null ? null : parseCorpusFlags(c.flags);
        if (parsed === null || !parsed.ok) expect(script).toEqual([]);
        // Plan order, no repeats.
        const order = script.map((x) => (CORPUS_SCRIPT_PASSES as readonly string[]).indexOf(x));
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(new Set(order).size).toBe(order.length);
        for (const pass of script as CorpusPassName[]) {
          expect(isFinished(state.get(pass))).toBe(false);
          expect(state.get(pass)).not.toBe('skipped');
          if (parsed?.ok) expect(corpusSkipOf(pass, parsed.value)).toBeNull();
        }
        // Never a pass before the first one left (the stop): every earlier pass is finished or
        // skipped. And the merge's rule: a stop at or before it is the whole script, alone.
        const first = script[0] as CorpusPassName | undefined;
        if (first !== undefined) {
          for (const earlier of CORPUS_SCRIPT_PASSES.slice(
            0,
            (CORPUS_SCRIPT_PASSES as readonly string[]).indexOf(first),
          )) {
            const s = state.get(earlier);
            const skip = parsed?.ok ? corpusSkipOf(earlier, parsed.value) : null;
            expect(isFinished(s) || s === 'skipped' || skip !== null).toBe(true);
          }
          expect(['build-region', 'merge']).not.toContain(first);
        }
        if (printed.includes('script')) {
          expect(printed[0]).toBe('script');
          expect(script).toEqual([]);
          const stopped = CORPUS_SCRIPT_PASSES.filter((x) => {
            const s = state.get(x);
            const skip = parsed?.ok ? corpusSkipOf(x, parsed.value) : null;
            return !isFinished(s) && s !== 'skipped' && skip === null;
          })[0];
          expect(['build-region', 'merge']).toContain(stopped);
        }
        // Each resumed line is the pass's own Run it again line.
        for (const x of result.commands) {
          const pass = passOfLine(x.command);
          if (pass === 'script') continue;
          const own = passCommand(pass as CorpusPassName, c);
          expect(own.command?.command).toBe(x.command);
        }
        // Nothing printed for a by-hand pass done.
        for (const pass of printed.filter((x) =>
          (CORPUS_HAND_PASSES as readonly string[]).includes(x),
        )) {
          expect(state.get(pass)).not.toBe('done');
        }
      }),
      { numRuns: 3000 },
    );
  });

  it('a hostile value is refused or appears only whole, inside one quoted word', () => {
    fc.assert(
      fc.property(actorValue, mentionsValue, hostile, (actor, mentions, id) => {
        const c = {
          campaignId: id,
          flags: ['--apply-sub-areas', `--actor=${actor}`, `--mentions=${mentions}`],
          runId: RUN,
        };
        const result = resume(c, passes({ 'load-sub-areas': 'failed', landmarks: 'notRun' }));
        for (const x of result.commands) {
          const words = pasteWords(x.command) as string[];
          expect(words).toContain(`--campaign=${id}`);
          if (x.command.includes('load-sub-areas ')) expect(words).toContain(`--actor=${actor}`);
          if (x.command.includes(' landmarks ')) expect(words).toContain(`--mentions=${mentions}`);
        }
        if (result.commands.length === 0) expect(result.reason).not.toBeNull();
      }),
      { numRuns: 3000 },
    );
  });
});

describe('corpusPassesOwed: what Health names, by the rule the page prints by', () => {
  const STOPPED = { status: 'succeeded', marked: false, liveness: 'finished' };

  it('a campaign has stopped once it ended, was marked, or stalled — never while it runs or is late', () => {
    expect(corpusCampaignStopped(STOPPED)).toBe(true);
    expect(corpusCampaignStopped({ status: 'failed', marked: false, liveness: 'finished' })).toBe(
      true,
    );
    expect(corpusCampaignStopped({ status: 'running', marked: true, liveness: 'running' })).toBe(
      true,
    );
    expect(corpusCampaignStopped({ status: 'running', marked: false, liveness: 'stalled' })).toBe(
      true,
    );
    for (const liveness of ['running', 'late', 'waiting']) {
      expect(corpusCampaignStopped({ status: 'running', marked: false, liveness })).toBe(false);
    }
  });

  it('none while it runs, or while any pass runs or is late; then every by-hand pass not done', () => {
    const owed = passes({ 'prune-floor': 'notRun', 'retire-absorbed': 'required' });
    expect(
      corpusPassesOwed({ status: 'running', marked: false, liveness: 'running' }, owed),
    ).toEqual([]);
    expect(corpusPassesOwed(STOPPED, passes({ load: 'late', 'prune-floor': 'notRun' }))).toEqual(
      [],
    );
    expect(corpusPassesOwed(STOPPED, owed)).toEqual(['retire-absorbed', 'prune-floor']);
    expect(
      corpusPassesOwed(
        STOPPED,
        passes({
          'prune-floor': 'dryRun',
          'seed-standing': 'stalled',
          'retire-absorbed': 'failed',
        }),
      ),
    ).toEqual(['prune-floor', 'retire-absorbed']);
    expect(corpusPassesOwed(STOPPED, passes())).toEqual([]);
    // A pass the page doesn't list is owed: nothing says it ran.
    expect(
      corpusPassesOwed(
        STOPPED,
        passes().filter((p) => p.by === 'script'),
      ),
    ).toEqual([...CORPUS_HAND_PASSES]);
  });

  it('over any stopped page: exactly the by-hand passes the page prints, in its order', () => {
    fc.assert(
      fc.property(page, (p) => {
        const c = campaign([]);
        const printed = resume(c, p)
          .commands.map((x) => passOfLine(x.command))
          .filter((x) => (CORPUS_HAND_PASSES as readonly string[]).includes(x));
        expect(corpusPassesOwed(STOPPED, p)).toEqual(printed);
      }),
      { numRuns: 3000 },
    );
  });

  it('over any campaign: nothing is owed until it has stopped, and only by-hand passes ever are', () => {
    fc.assert(
      fc.property(
        page,
        fc.constantFrom('running', 'succeeded', 'failed'),
        fc.boolean(),
        fc.constantFrom('running', 'late', 'waiting', 'stalled', 'finished'),
        (p, status, marked, liveness) => {
          const c = { status, marked, liveness };
          const owed = corpusPassesOwed(c, p);
          if (!corpusCampaignStopped(c)) expect(owed).toEqual([]);
          for (const pass of owed) expect(CORPUS_HAND_PASSES).toContain(pass);
          expect(new Set(owed).size).toBe(owed.length);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe('pasteSafe: the last check before a command leaves core', () => {
  it('passes every builder’s line and the two Afterwards commands', () => {
    expect(
      pasteSafe([
        { comment: '', command: REGION_STATS_COMMAND },
        { comment: '', command: CATALOG_COVERAGE_COMMAND },
        { comment: '', command: "pnpm --filter @skating/etl load '--actor=a b'" },
      ]),
    ).toBe(true);
  });

  it.each([
    'pnpm $(rm -rf ~)',
    'pnpm `id`',
    'pnpm a; rm b',
    'pnpm a && rm b',
    'pnpm a\nrm b',
    '# a comment',
    'pnpm a # trailing',
    'pnpm \u2010\u2010refresh',
    "pnpm 'unclosed",
    'pnpm  a',
    '',
  ])('refuses %j', (command) => {
    expect(pasteSafe([{ comment: '', command }])).toBe(false);
  });
});

describe('a console offers commands only for what ran on its own deployment', () => {
  /** Stopped at the load, a by-hand pass still to run (a rebuilt campaign gets that one). */
  const stopped = () => passes({ load: 'failed', [CORPUS_HAND_PASSES[0]]: 'notRun' });

  it('reads a campaign’s deployment off its flags: --prod is production, anything else dev', () => {
    expect(corpusCampaignTier(['--prod'])).toBe('production');
    expect(corpusCampaignTier(['--refresh', '--prod'])).toBe('production');
    expect(corpusCampaignTier([])).toBe('dev');
    expect(corpusCampaignTier(null)).toBe('dev');
  });

  it('resumes a production campaign on production’s console, with --prod on every line', () => {
    const result = corpusResumeCommands(campaign(['--prod']), stopped(), 'production');
    expect(result.commands.length).toBeGreaterThan(0);
    for (const { command } of result.commands) expect(pasteWords(command)).toContain('--prod');
  });

  it('resumes a dev campaign, and one whose flags weren’t recorded, on dev’s, with no --prod', () => {
    for (const flags of [[], null]) {
      const result = corpusResumeCommands(campaign(flags), stopped(), 'dev');
      expect(result.commands.length).toBeGreaterThan(0);
      for (const { command } of result.commands)
        expect(pasteWords(command)).not.toContain('--prod');
    }
  });

  it('offers nothing for a production campaign on dev’s console, and says where to go', () => {
    expect(corpusResumeCommands(campaign(['--prod']), stopped(), 'dev')).toEqual({
      commands: [],
      flagsRecorded: true,
      reason: 'This campaign ran on production, so you’ll resume it from production’s console.',
      rejoins: false,
    });
  });

  it('offers nothing for a dev campaign, recorded or not, on production’s console', () => {
    for (const flags of [[], null]) {
      const result = corpusResumeCommands(campaign(flags), stopped(), 'production');
      expect(result.commands).toEqual([]);
      expect(result.reason).toBe(
        'This campaign ran on dev, so you’ll resume it from dev’s console.',
      );
    }
  });

  it('offers nothing on a console that can’t tell which deployment it is', () => {
    for (const flags of [['--prod'], [], null]) {
      expect(corpusResumeCommands(campaign(flags), stopped(), 'unknown').reason).toBe(
        'This console can’t tell which deployment it’s on, so it offers no commands to copy.',
      );
    }
  });

  it('runs a pass again only on its campaign’s console', () => {
    expect(corpusPassCommand('load', campaign(['--prod']), 'production').command).not.toBeNull();
    expect(corpusPassCommand('load', campaign(['--prod']), 'dev')).toEqual({
      command: null,
      reason: 'This pass ran on production, so you’ll run it again from production’s console.',
    });
    expect(corpusPassCommand('load', campaign([]), 'production').reason).toBe(
      'This pass ran on dev, so you’ll run it again from dev’s console.',
    );
    expect(corpusPassCommand('retire-absorbed', campaign(null), 'unknown').command).toBeNull();
  });

  it('runs a pass on its own again only where its row says it ran, --prod on production’s', () => {
    expect(corpusPassCommand('load', 'dev', 'dev').command?.command).toBe(
      'RUN_CORPUS_PASS=load pnpm --filter @skating/etl load .scratch/merge/bodies.ndjson',
    );
    expect(corpusPassCommand('retire-absorbed', 'production', 'production').command?.command).toBe(
      'pnpm --filter @skating/etl retire-absorbed --prod',
    );
    // A row copied from production to dev (a refresh) is not run again on dev, nor dev's on
    // production (the cutover's seed), nor anything on a console that can't tell.
    expect(corpusPassCommand('retire-absorbed', 'production', 'dev')).toEqual({
      command: null,
      reason: 'This pass ran on production, so you’ll run it again from production’s console.',
    });
    expect(corpusPassCommand('load', 'dev', 'production').reason).toBe(
      'This pass ran on dev, so you’ll run it again from dev’s console.',
    );
    for (const ran of ['production', 'dev'] as const) {
      expect(corpusPassCommand('prune-floor', ran, 'unknown').reason).toMatch(/can’t tell/);
    }
  });

  it('a by-hand pass with no campaign row over it reads its deployment off its own row', () => {
    // As the pass page builds it: the campaign's id, and the flags its row's tier gives.
    const handOf = (ran: 'production' | 'dev'): CorpusResumeCampaign => ({
      campaignId: 'n7-20260807',
      flags: corpusTierFlags(ran),
    });
    expect(corpusTierFlags('production')).toEqual(['--prod']);
    expect(corpusTierFlags('dev')).toBeNull();
    for (const ran of ['production', 'dev'] as const) {
      expect(corpusCampaignTier(corpusTierFlags(ran))).toBe(ran);
      expect(corpusPassTier(handOf(ran))).toBe(ran);
    }
    expect(
      corpusPassCommand('retire-absorbed', handOf('production'), 'production').command,
    ).toEqual({
      comment: expect.any(String),
      command: 'pnpm --filter @skating/etl retire-absorbed --campaign=n7-20260807 --prod',
    });
    expect(corpusPassCommand('retire-absorbed', handOf('production'), 'dev').reason).toBe(
      'This pass ran on production, so you’ll run it again from production’s console.',
    );
    expect(
      corpusPassCommand('retire-absorbed', handOf('production'), 'unknown').command,
    ).toBeNull();
    expect(corpusPassCommand('seed-standing', handOf('dev'), 'dev').command?.command).not.toContain(
      '--prod',
    );
  });

  it('says nothing when the two agree', () => {
    expect(corpusElsewhere('production', 'production', 'campaign')).toBeNull();
    expect(corpusElsewhere('dev', 'dev', 'pass')).toBeNull();
    expect(corpusElsewhere('production', 'production', 'step')).toBeNull();
  });

  it('an enrichment step recorded elsewhere is run again from its own console', () => {
    expect(corpusElsewhere('production', 'dev', 'step')).toBe(
      'This step ran on production, so you’ll run it again from production’s console.',
    );
    expect(corpusElsewhere('dev', 'unknown', 'step')).toBe(
      'This console can’t tell which deployment it’s on, so it offers no commands to copy.',
    );
  });

  it('for any campaign and page, a command carries --prod exactly when the console is production, and none is offered off its own', () => {
    const consoles = fc.constantFrom<ConsoleTier>('production', 'dev', 'unknown');
    fc.assert(
      fc.property(campaignArb, page, consoles, (c, p, consoleTier) => {
        const result = corpusResumeCommands(c, p, consoleTier);
        const agrees = consoleTier !== 'unknown' && corpusCampaignTier(c.flags) === consoleTier;
        if (!agrees) {
          expect(result.commands).toEqual([]);
          expect(result.reason).toMatch(/console/);
          expect(result.rejoins).toBe(false);
        }
        for (const { command } of result.commands) {
          expect(pasteWords(command)?.includes('--prod'), command).toBe(
            consoleTier === 'production',
          );
        }
        for (const pass of [...CORPUS_SCRIPT_PASSES, ...CORPUS_HAND_PASSES]) {
          for (const under of [c, 'production', 'dev'] as const) {
            const one = corpusPassCommand(pass, under, consoleTier);
            const ran = corpusPassTier(under);
            if (consoleTier === 'unknown' || ran !== consoleTier) expect(one.command).toBeNull();
            if (one.command !== null) {
              expect(pasteWords(one.command.command)?.includes('--prod')).toBe(
                consoleTier === 'production',
              );
            }
          }
        }
      }),
      { numRuns: 1500 },
    );
  });
});
