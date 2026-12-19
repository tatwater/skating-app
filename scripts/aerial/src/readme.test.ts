/**
 * **The runbook against the code** (PR #188's ninth review). The README told the operator to delete
 * the build prefix once verify passed — which took the build manifest and the assembly record a
 * re-run of assemble and verify read. Every command, flag, variable and key path the README names is
 * held here to what the code actually takes and produces, so the next drift fails a test instead of
 * a campaign. (The README is this package's own file, so Turbo's hash sees it.)
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '@skating/core';
import { describe, expect, test } from 'vitest';
import { assemblyKeys } from './assemble/assemble';
import { copiedDigestsKey } from './assemble/copiedDigests';
import { ASSEMBLY_RECORD_FLAG } from './assemble/orchestrate';
import { serveHttp } from './assemble/upload';
import { lockDir, lockPath } from './campaignLock';
import {
  archiveKey,
  buildManifestKey,
  buildPrefix,
  indexKey,
  manifestKey,
  publishPrefix,
} from './keys';
import { checkPlainNames, preflightVerify } from './preflight';
import type { StageRefusal } from './refusals';
import { runAssembleStage } from './stage/assembleStage';
import { parseFoliageArgs } from './stage/foliageRun';
import { doneRecord, FakeWorld, fixtureManifest } from './stageHarness';
import { parseStageArgs } from './stages';
import { COPIES_BEAT_EVERY } from './verify';
import type { ReadView } from './world';

const PKG = join(import.meta.dirname, '..');
const README = readFileSync(join(PKG, 'README.md'), 'utf8');
const shipped = (file: string) => readFileSync(join(PKG, file), 'utf8');

/** The README's text with line breaks and `\` continuations folded, as a shell would read it. */
const FOLDED = README.replace(/\\\n\s*/g, ' ').replace(/\s*\n\s*/g, ' ');

/** A placeholder's stand-in, so a command can be parsed. */
function filled(word: string): string {
  return word
    .replaceAll('<naip-pilot-…>', 'naip-pilot-20261212')
    .replaceAll('<campaign>', 'naip-20261212')
    .replaceAll('<YYYYMMDD>', '20261212')
    .replaceAll('<name>', 'champlain-nhma-me-ny')
    .replaceAll('<file>', 'cells.txt')
    .replaceAll('<key>', 'dev/naip/naip-summer-20261101.pmtiles')
    .replaceAll('<day>', '2027-08-11');
}

describe('the README’s commands', () => {
  /**
   * Every `run-aerial.sh` command it gives, up to the first word that isn't the campaign, a flag or
   * a flag's value (a `>`, a `;`, a closing backtick). The usage synopsis (`[--stage …]`) and the
   * "…" placeholder are not commands.
   */
  const commands = [...filled(FOLDED).matchAll(/run-aerial\.sh ([^`;>|]*)/g)]
    .map((m) => (m[1] as string).trim().split(/\s+/))
    .filter((words) => words.length > 0 && !words.some((w) => w.startsWith('[') || w === '…'))
    .map((words) => {
      const argv: string[] = [];
      for (const w of words) {
        if (argv.length > 0 && !w.startsWith('--') && !argv.at(-1)?.startsWith('--')) break;
        argv.push(w);
      }
      return argv;
    })
    .filter((argv) => !argv[0]?.startsWith('--'));

  test('every run-aerial.sh command parses as the entry point reads it', () => {
    expect(commands.length).toBeGreaterThanOrEqual(5);
    for (const argv of commands) {
      expect(() => parseStageArgs(argv), argv.join(' ')).not.toThrow();
    }
  });

  test('a pilot command names its cells (a pilot takes --cells only), and the list it names is in the package', () => {
    const pilots = commands.filter((a) => a.includes('--pilot') && a[0]?.startsWith('naip-pilot'));
    expect(pilots.length).toBeGreaterThan(0);
    for (const argv of pilots) {
      expect(argv.includes('--cells') && !argv.includes('--states'), argv.join(' ')).toBe(true);
    }
    expect(FOLDED).toContain('--cells scripts/aerial/pilots/champlain-nhma-me-ny.txt');
    expect(shipped('pilots/champlain-nhma-me-ny.txt').length).toBeGreaterThan(0);
  });

  test('the foliage review’s command parses', () => {
    expect(FOLDED).toContain(
      'pnpm --filter @skating/aerial foliage naip-<YYYYMMDD> [--threshold 0.6]',
    );
    expect(parseFoliageArgs(['naip-20261212', '--threshold', '0.6'])).toEqual({
      campaign: 'naip-20261212',
      threshold: 0.6,
    });
  });

  /**
   * Every `--flag` the README names, by the tool that takes it. A flag added to the README without
   * a row here fails, so each is placed; a stage flag must parse, a script's must be in its usage.
   */
  const OWNERS: Record<
    string,
    'stage' | 'foliage' | 'cut-aerial' | 'machine' | 'pnpm' | 'fly' | 'external'
  > = {
    '--stage': 'stage',
    '--pilot': 'stage',
    '--live-since': 'stage',
    '--cells': 'stage',
    '--dry-run': 'stage',
    '--states': 'stage',
    '--from-current': 'stage',
    '--old': 'stage',
    '--prod': 'stage',
    '--threshold': 'foliage',
    '--local': 'cut-aerial',
    // The assembler Machine's alone, handed by `spawn.sh assemble` (`orchestrate.ts`' `machineArgs`).
    [ASSEMBLY_RECORD_FLAG]: 'machine',
    '--filter': 'pnpm',
    // flyctl's, as the README quotes them (`fly deploy … --build-only --push`, `fly machine …`):
    // read from `fly deploy --help` by hand; spawn.sh passes the machine-run ones itself.
    '--config': 'fly',
    '--dockerfile': 'fly',
    '--ignorefile': 'fly',
    '--remote-only': 'fly',
    '--build-only': 'fly',
    '--push': 'fly',
    '--image-label': 'fly',
    '--app': 'fly',
    '--json': 'fly',
    '--force': 'fly',
    '--rm': 'fly',
    '--restart': 'fly',
    '--vm-size': 'fly',
  };
  test('every flag it names is one a tool takes', () => {
    const named = [...new Set(README.match(/--[a-z][a-z0-9-]*/g) ?? [])].sort();
    expect(named.filter((f) => !(f in OWNERS))).toEqual([]);
    const spawn = shipped('spawn.sh');
    for (const flag of named) {
      const owner = OWNERS[flag];
      if (owner === 'stage') {
        const argv =
          flag === '--old' || flag === '--live-since'
            ? [
                'naip-20270801',
                '--stage',
                'cleanup',
                '--old',
                filled('<key>'),
                '--live-since',
                '2027-08-11',
              ]
            : flag === '--pilot'
              ? ['naip-pilot-20261212', '--pilot', 'p', '--cells', 'c.txt']
              : [
                  'naip-20261212',
                  ...(['--dry-run', '--from-current', '--prod'].includes(flag)
                    ? [flag]
                    : [flag, flag === '--stage' ? 'tiles' : flag === '--states' ? 'NH' : 'c.txt']),
                ];
        expect(() => parseStageArgs(argv), flag).not.toThrow();
      }
      if (owner === 'cut-aerial') expect(shipped('cut-aerial.sh')).toContain(`[${flag} <dir>]`);
      if (owner === 'machine') {
        expect(spawn).toContain(`assemble-aerial "$CAMPAIGN" ${flag} "$ASSEMBLY_RECORD"`);
        expect(() => parseStageArgs(['naip-20261212', flag, '3']), flag).toThrow(
          `unknown flag ${flag}`,
        );
      }
      if (owner === 'fly' && ['--rm', '--restart', '--vm-size', '--app'].includes(flag)) {
        expect(spawn).toContain(flag);
      }
    }
  });
});

describe('the README’s console section', () => {
  test("its stop command is core's, the one the build page gives, character for character", () => {
    const stop = core.aerialCommands('naip-20261201', null).at(-1);
    expect(stop?.comment).toMatch(/^Stop this build/);
    expect(README).toContain(`\n${stop?.command}\n`);
  });

  test('its gaps are the ones the console judges by, and its link the one run-aerial.sh prints', () => {
    expect(core.aerialStagePace('select').expectedMs).toBe(5 * 60_000);
    for (const stage of ['tiles', 'assemble', 'verify'] as const) {
      expect(core.aerialStagePace(stage).expectedMs).toBe(10 * 60_000);
    }
    expect([core.RUN_LATE_FACTOR, core.RUN_STALLED_FACTOR]).toEqual([2, 10]);
    expect(FOLDED).toContain('select 5 minutes, tiles and assemble/verify 10');
    expect(FOLDED).toContain('**Late** is twice that without a beat, **stalled** ten times');
    expect(README).toContain('`/admin/machinery/aerial?build=<campaign>`');
    // The shell's own variable, spelled as the script spells it.
    const campaign = ['$', '{CAMPAIGN}'].join('');
    expect(shipped('run-aerial.sh')).toContain(
      `BUILD_LINK="/admin/machinery/aerial?build=${campaign}"`,
    );
  });
});

describe('the README’s keys and paths', () => {
  test('the by-hand delete names exactly the three published keys, for a build and a pilot', () => {
    const loop =
      /for k in (\S+) (\S+) (\S+); do rclone deletefile "\$\{R2_REMOTE:-r2\}:\$R2_BUCKET\/(\S+?)\$k"; done/.exec(
        FOLDED,
      );
    expect(loop).not.toBeNull();
    const [, a, b, c, base] = loop as unknown as [string, string, string, string, string];
    const keys = [a, b, c].map((suffix) => filled(`${base}${suffix}`));
    expect(keys).toEqual([
      archiveKey('naip-20261212'),
      indexKey('naip-20261212'),
      manifestKey('naip-20261212'),
    ]);
    // "a pilot's are under `dev/naip/pilot/<name>/`"
    expect(FOLDED).toContain("a pilot's are under `dev/naip/pilot/<name>/`");
    expect(publishPrefix('naip-pilot-20261212', 'champlain-nhma-me-ny')).toBe(
      filled('dev/naip/pilot/<name>/'),
    );
  });

  test('the build prefix it keeps holds what assemble and verify read again', () => {
    expect(FOLDED).toContain("**Keep the campaign's build prefix** (`naip/build/<campaign>/`");
    expect(FOLDED).not.toMatch(/build prefix deleted once verify passes/);
    const prefix = buildPrefix('naip-20261212');
    expect(prefix).toBe('naip/build/naip-20261212/');
    expect(buildManifestKey('naip-20261212')).toBe(`${prefix}manifest.json`);
    // The record and, for a `--from-current` build, the copied tiles' digests verify reads instead
    // of the base archive (PR #188's tenth review): named as the assembler writes them.
    expect(FOLDED).toContain(
      '`assembly.json` and, for a `--from-current` build, `assembly-copied.json`',
    );
    expect(assemblyKeys('naip-20261212').record).toBe(`${prefix}assembly.json`);
    expect(copiedDigestsKey('naip-20261212')).toBe(`${prefix}assembly-copied.json`);
    expect(FOLDED).toContain('(`cleanup.baseInUse`)');
  });

  test('the record version the Machine is handed, and the copies check’s beat, are the code’s', () => {
    // `spawn.sh` hands it (`tilesScripts.test.ts` holds its value to the code's); the Machine checks it.
    expect(FOLDED).toContain(`(\`${ASSEMBLY_RECORD_FLAG} <n>\`)`);
    expect(FOLDED).toContain(`its log says \`unknown flag ${ASSEMBLY_RECORD_FLAG}\``);
    expect(FOLDED).toContain('(`assemble.imageVersion`, relayed as `assemble.machine`)');
    expect(FOLDED).toContain(`every ${COPIES_BEAT_EVERY} copied work tiles read back`);
    expect(FOLDED).toContain('It prints a line every 25 copied work tiles read back');
    expect(COPIES_BEAT_EVERY).toBe(25);
  });

  test('the lock it names is where the lock is', () => {
    expect(FOLDED).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the shell's, as the README writes it.
      '`${XDG_CACHE_HOME:-$HOME/.cache}/skating-aerial/locks/<campaign>.lock`',
    );
    expect(
      lockPath(
        lockDir(() => undefined, '/Users/op'),
        'naip-20261212',
      ),
    ).toBe('/Users/op/.cache/skating-aerial/locks/naip-20261212.lock');
    expect(
      lockPath(
        lockDir((n) => (n === 'XDG_CACHE_HOME' ? '/x' : undefined), '/h'),
        'c',
      ),
    ).toBe('/x/skating-aerial/locks/c.lock');
  });

  test('an assembly record lost after its manifest is refused in the README’s words: exactly those three keys, only while nothing has served them', async () => {
    const w = new FakeWorld();
    try {
      const m = await fixtureManifest();
      w.put(buildManifestKey(m.campaign), m);
      for (const wt of m.workTiles) {
        const [, x, y] = wt.key.split('/');
        w.put(
          `${buildPrefix(m.campaign)}shards/11/${x}/${y}.done.json`,
          doneRecord(m.campaign, wt.key, wt.inputHash),
        );
      }
      w.put(manifestKey(m.campaign), m);
      let refused: unknown;
      try {
        await runAssembleStage([m.campaign], w.world());
      } catch (e) {
        refused = e;
      }
      expect((refused as StageRefusal).id).toBe('assemble.publishedNoRecord');
      const message = (refused as Error).message;
      expect(message).toContain('Only while nothing has served them');
      expect(message).toContain(
        `delete exactly these three published keys by hand: ${archiveKey(m.campaign)}, ${indexKey(m.campaign)}, ${manifestKey(m.campaign)};`,
      );
      expect(message).toContain('the build prefix, its shards and its manifest stay');
    } finally {
      w.dispose();
    }
  });
});

describe('the README’s variables', () => {
  /** Variables read by a tool outside this package, by the tool. */
  const OUTSIDE: Record<string, string> = {
    CONVEX_DEPLOYMENT: '@skating/run-log (resolveDeployment)',
    FLY_API_TOKEN: 'flyctl',
    CPL_AZURE_ENDPOINT: 'GDAL',
    CPL_AZURE_USE_HTTPS: 'GDAL',
    VITE_NAIP_PMTILES_URL: 'apps/web',
    VITE_IMAGERY_ARCHIVE_URL: 'apps/web',
    FLY_IMAGE: "the winter cutter's (named only to say it is never touched)",
    HEAD: 'an HTTP method, not a variable',
  };
  const sources = [
    'spawn.sh',
    'cut-aerial.sh',
    'assemble-aerial.sh',
    'run-aerial.sh',
    'Dockerfile',
    'src/preflight.ts',
    'src/campaignLock.ts',
    'src/world.ts',
    'src/stage/selectRun.ts',
    'src/cli/assemble.ts',
    'src/cli/verify.ts',
    'src/tiles.ts',
  ]
    .map(shipped)
    .join('\n');

  test('every variable it names is read by the package, or is a core constant, or is named here', () => {
    const named = [
      ...new Set(
        [...README.matchAll(/`([A-Z][A-Z0-9_]{2,})(?:=[^`]*)?`/g)].map((m) => m[1] as string),
      ),
    ].sort();
    expect(named.length).toBeGreaterThan(20);
    const unread = named.filter(
      (v) => !(v in OUTSIDE) && !(v in core) && !new RegExp(`\\b${v}\\b`).test(sources),
    );
    expect(unread).toEqual([]);
  });
});

describe('the README’s run with no cloud', () => {
  /** The section, from its heading to the next. */
  const section = (() => {
    const start = README.indexOf('## A local end-to-end run, no cloud');
    const end = README.indexOf('\n## ', start + 1);
    return start === -1 ? '' : README.slice(start, end === -1 ? undefined : end);
  })();
  /** The body of the section's one fenced block in `lang`, each line unindented (it sits in a list). */
  const block = (lang: string): string => {
    const blocks = [...section.matchAll(new RegExp(`\`\`\`${lang}\\n([\\s\\S]*?)\`\`\``, 'g'))];
    expect(blocks.length, `one \`${lang}\` block`).toBe(1);
    return ((blocks[0] as RegExpMatchArray)[1] as string)
      .split('\n')
      .map((line) => line.trim())
      .join('\n');
  };
  /** The names it sets, as `.env.local` would. */
  const names = (): Record<string, string> =>
    Object.fromEntries(
      block('bash')
        .split('\n')
        .map((line) => line.trim().match(/^([A-Z0-9_]+)=(.*)$/))
        .filter((m): m is RegExpMatchArray => m !== null)
        .map((m) => [m[1] as string, m[2] as string]),
    );
  const verifyArgs = parseStageArgs(
    ['naip-pilot-20261212', '--pilot', 'champlain', '--dry-run'],
    'verify',
  );
  const PUBLIC = { R2_PUBLIC_BASE_URL: 'http://127.0.0.1:9/' };

  test('its names pass the stages’ plain-name check, and the old recipe’s absolute path does not', () => {
    expect(section).not.toBe('');
    expect(Object.keys(names()).sort()).toEqual(['R2_BUCKET', 'R2_REMOTE']);
    const env = { ...names(), ...PUBLIC };
    expect(() => checkPlainNames({ env: (n) => env[n as keyof typeof env] })).not.toThrow();
    const old = { ...env, R2_BUCKET: '/private/tmp/root/aerial-local' };
    expect(() => preflightVerify(verifyArgs, viewOf(old))).toThrow(
      expect.objectContaining({ id: 'env.notPlain' }),
    );
    expect(section).not.toMatch(/type = local/);
  });

  test('its remote is an alias over a directory, the one R2_REMOTE names', () => {
    const ini = block('ini');
    expect(ini).toMatch(new RegExp(`^\\[${names().R2_REMOTE}\\]$`, 'm'));
    expect(ini).toMatch(/^type = alias$/m);
    expect(ini).toMatch(/^remote = <root>$/m);
  });

  const hasRclone = spawnSync('rclone', ['version'], { stdio: 'ignore' }).status === 0;
  test.skipIf(!hasRclone)(
    'the real rclone: a dry-run verify’s preflight and its private read serve the bucket dir under the alias',
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'aerial-no-cloud-'));
      try {
        const { R2_BUCKET, R2_REMOTE } = names();
        mkdirSync(join(root, R2_BUCKET as string, 'dev', 'naip'), { recursive: true });
        writeFileSync(join(root, R2_BUCKET as string, 'dev', 'naip', 'x.txt'), 'under the alias');
        const config = join(root, 'rclone.conf');
        writeFileSync(config, block('ini').replace('<root>', root));
        const plan = preflightVerify(verifyArgs, viewOf({ ...names(), ...PUBLIC }));
        expect(plan.deployment).toBeNull();
        expect(plan.target).toEqual({ remote: R2_REMOTE, bucket: R2_BUCKET });
        const server = await serveHttp({ ...plan.target, config });
        try {
          const res = await fetch(`${server.baseUrl}dev/naip/x.txt`);
          expect(await res.text()).toBe('under the alias');
        } finally {
          server.stop();
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

/** A read view over `env` alone: a dry-run verify's preflight reads nothing else. */
function viewOf(env: Record<string, string>): ReadView {
  const unread = () => {
    throw new Error('a dry-run verify’s preflight read more than the environment');
  };
  return new Proxy({ env: (n: string) => env[n] } as unknown as ReadView, {
    get: (target, key) => (key in target ? target[key as keyof ReadView] : unread),
  });
}
