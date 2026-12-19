/**
 * **The shell loaders open their deployment the way the TypeScript ones do** (D473):
 * `scripts/basemap/upload.sh` and the archive mirrors' shared body, `scripts/lib/mirror-r2.sh`, run
 * against a stand-in `pnpm` (and `curl`, `rclone`) that logs every call with the target it was held
 * to.
 *
 * - **Proof first.** `confirm-target` runs before anything is minted, uploaded or pushed, with the
 *   script's own `--prod`; refused, nothing else runs.
 * - **Pinned after.** Every later call goes through run-log (`call`, `record`) with the same `--prod`
 *   and `RUN_TARGET_TIER` / `RUN_TARGET_NAME` set to what the proof answered, which run-log holds
 *   each call to.
 * - **A receipt not filed is loud.** The mirror's push stays done, the row is printed, and the
 *   script exits non-zero.
 *
 * Here because it runs scripts from the repository's `scripts/`, which only this uncached package
 * may read (D236).
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CONFIRMED_ANSWER } from '@skating/run-log';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const REPO = resolve(__dirname, '../../..');

let root = '';
let log = '';

/** A stand-in `pnpm`: answers `confirm-target` by `TARGET_MODE`, `call` by function, `record` by `RECORD_MODE`. */
const FAKE_PNPM = `#!/usr/bin/env bash
cmd=""; prod=""; rest=()
for a in "$@"; do
  case "$a" in
    --silent|--filter|@skating/run-log) ;;
    confirm-target|call|record) cmd="$a" ;;
    --prod) prod="--prod" ;;
    *) rest+=("$a") ;;
  esac
done
echo "pnpm $cmd\${prod:+ $prod} \${rest[*]:-} tier=\${RUN_TARGET_TIER:-} name=\${RUN_TARGET_NAME:-}" >> "$LOG"
case "$cmd" in
  confirm-target)
    case "$TARGET_MODE" in
      refused) echo "refusing: the deployment that answered says it is dev" >&2; exit 1 ;;
      nameless) if [ -n "$prod" ]; then echo "production -"; else echo "dev -"; fi ;;
      empty) ;;
      garbage) echo "> @skating/run-log confirm-target" ;;
      tierOnly) echo "dev" ;;
      *) if [ -n "$prod" ]; then echo "production diligent-guanaco-965"; else echo "dev agile-bee-397"; fi ;;
    esac ;;
  call)
    case "\${rest[0]}" in
      basemap:generateUploadUrl)
        [ "\${CALL_MODE:-}" = "refused" ] && { echo "refusing: this pass reached another deployment" >&2; exit 1; }
        echo '"https://upload.example/1"' ;;
      basemap:getServingUrl) echo '"https://serve.example/1"' ;;
    esac ;;
  record)
    row="$(cat)"
    if [ "\${RECORD_MODE:-}" = "refused" ]; then
      echo "[run-log] the run was NOT recorded (the work itself is done): refusing" >&2
      echo "$row" | head -c 40 >&2; echo >&2
      exit 3
    fi
    echo "[run-log] recorded r2_mirror" ;;
esac
`;

const FAKE_CURL = `#!/usr/bin/env bash
echo "curl" >> "$LOG"
echo '{"storageId":"kg1"}'
`;

const FAKE_RCLONE = `#!/usr/bin/env bash
echo "rclone $1" >> "$LOG"
case "$1" in
  size) echo '{"count":3,"bytes":42}' ;;
esac
exit 0
`;

function tool(name: string, body: string): void {
  const path = join(root, 'bin', name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'loader-shells-'));
  log = join(root, 'calls.log');
  mkdirSync(join(root, 'bin'));
  tool('pnpm', FAKE_PNPM);
  tool('curl', FAKE_CURL);
  tool('rclone', FAKE_RCLONE);
  writeFileSync(log, '');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Run a copied script with the stand-ins first on PATH and no campaign hold of the test's own. */
function run(script: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      HOME: root,
      LOG: log,
      ...env,
    },
  });
  return { code: r.status, out: r.stdout, err: r.stderr, calls: lines() };
}

const lines = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);

describe('scripts/basemap/upload.sh', () => {
  let script = '';
  let file = '';
  beforeEach(() => {
    mkdirSync(join(root, 'scripts/basemap'), { recursive: true });
    script = join(root, 'scripts/basemap/upload.sh');
    copyFileSync(join(REPO, 'scripts/basemap/upload.sh'), script);
    file = join(root, 'tiles.pmtiles');
    writeFileSync(file, 'pmtiles');
  });

  test('proves dev first, then mints and resolves on the deployment it proved', () => {
    const r = run(script, [file]);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([
      'pnpm confirm-target  tier= name=',
      'pnpm call basemap:generateUploadUrl tier=dev name=agile-bee-397',
      'curl',
      'pnpm call basemap:getServingUrl {"storageId":"kg1"} tier=dev name=agile-bee-397',
    ]);
    expect(r.out).toContain('[basemap] target: dev (agile-bee-397)');
    expect(r.out).toContain('VITE_PMTILES_URL=https://serve.example/1');
  });

  test('--prod proves production and carries --prod and its name on every call', () => {
    const r = run(script, ['--prod', file]);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([
      'pnpm confirm-target --prod  tier= name=',
      'pnpm call --prod basemap:generateUploadUrl tier=production name=diligent-guanaco-965',
      'curl',
      'pnpm call --prod basemap:getServingUrl {"storageId":"kg1"} tier=production name=diligent-guanaco-965',
    ]);
    expect(r.out).toContain('Set this (production (diligent-guanaco-965)) in VITE_PMTILES_URL');
    // Either order: `--prod` after the file reaches production the same way.
    writeFileSync(log, '');
    expect(run(script, [file, '--prod']).calls).toEqual(r.calls);
  });

  test('a deployment that gives no name holds the calls to its tier alone', () => {
    const r = run(script, [file], { TARGET_MODE: 'nameless' });
    expect(r.code).toBe(0);
    expect(r.calls[1]).toBe('pnpm call basemap:generateUploadUrl tier=dev name=');
    expect(r.out).toContain('[basemap] target: dev ·');
  });

  test('refused, nothing is minted or uploaded', () => {
    const r = run(script, ['--prod', file], { TARGET_MODE: 'refused' });
    expect(r.code).toBe(1);
    expect(r.calls).toEqual(['pnpm confirm-target --prod  tier= name=']);
    expect(r.err).toContain('[basemap] refused: nothing was uploaded');
  });

  test.each([
    ['empty', []],
    ['garbage', []],
    ['tierOnly', []],
    ['nameless', ['--prod']],
  ])(
    'an answer that is no tier and name (%s) is refused before anything is minted',
    (mode, flags) => {
      const r = run(script, [...flags, file], { TARGET_MODE: mode });
      expect(r.code).toBe(1);
      expect(r.calls).toEqual([
        `pnpm confirm-target${flags.length > 0 ? ' --prod' : ''}  tier= name=`,
      ]);
      expect(r.err).toContain('[basemap] refused: confirm-target answered no tier and name');
    },
  );

  test('a call that reaches another deployment uploads nothing', () => {
    const r = run(script, [file], { CALL_MODE: 'refused' });
    expect(r.code).toBe(1);
    expect(r.calls).not.toContain('curl');
    expect(r.err).toContain('[basemap] no upload URL (said above): nothing was uploaded');
  });
});

describe('scripts/lib/mirror-r2.sh', () => {
  let script = '';
  beforeEach(() => {
    mkdirSync(join(root, 'scripts/lib'), { recursive: true });
    mkdirSync(join(root, 'scripts/archive'), { recursive: true });
    copyFileSync(join(REPO, 'scripts/lib/mirror-r2.sh'), join(root, 'scripts/lib/mirror-r2.sh'));
    script = join(root, 'scripts/archive/mirror-r2.sh');
    writeFileSync(
      script,
      [
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a bash line, not a template.
        'HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
        'ARCHIVE_LABEL="fixture"',
        'ARCHIVE_DIR="$HERE/.raw"',
        'DEFAULT_BUCKET="skating-raw-fixture"',
        'source "$HERE/../lib/mirror-r2.sh"',
        'mirror_main "$@"',
        '',
      ].join('\n'),
    );
  });

  test('a push proves dev before it copies, and files the receipt there', () => {
    const r = run(script, ['push']);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([
      'rclone lsjson',
      'pnpm confirm-target  tier= name=',
      'rclone copy',
      'rclone size',
      'pnpm record  tier=dev name=agile-bee-397',
    ]);
    expect(r.out).toContain('[mirror] the receipt goes to dev (agile-bee-397)');
  });

  test('--prod, anywhere, proves production and files the receipt there', () => {
    const r = run(script, ['push', '--prod', 'state-a']);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([
      'rclone lsjson',
      'pnpm confirm-target --prod  tier= name=',
      'rclone copy',
      'rclone size',
      'pnpm record --prod  tier=production name=diligent-guanaco-965',
    ]);
    expect(r.out).toContain('→ pushing fixture/state-a');
  });

  test('refused, nothing is pushed', () => {
    const r = run(script, ['push', '--prod'], { TARGET_MODE: 'refused' });
    expect(r.code).toBe(1);
    expect(r.calls).not.toContain('rclone copy');
    expect(r.err).toContain('nothing was pushed');
  });

  test.each([
    ['empty', []],
    ['garbage', []],
    ['tierOnly', []],
    ['nameless', ['--prod']],
  ])('an answer that is no tier and name (%s) is refused, nothing pushed', (mode, flags) => {
    const r = run(script, ['push', ...flags], { TARGET_MODE: mode });
    expect(r.code).toBe(1);
    expect(r.calls).not.toContain('rclone copy');
    expect(r.calls.filter((c) => c.startsWith('pnpm record'))).toEqual([]);
    expect(r.err).toContain('[mirror] refused: confirm-target answered no tier and name');
  });

  test('a receipt not filed prints the row and exits non-zero, the push done', () => {
    const r = run(script, ['push'], { RECORD_MODE: 'refused' });
    expect(r.code).toBe(3);
    expect(r.calls).toContain('rclone copy');
    expect(r.out).toContain('[mirror] [run-log] the run was NOT recorded');
    expect(r.out).toContain('[mirror] {');
    expect(r.err).toContain("[mirror] the push's run row was NOT recorded");
  });

  test('a pull reaches no deployment', () => {
    const r = run(script, ['pull']);
    expect(r.code).toBe(0);
    expect(r.calls.filter((c) => c.startsWith('pnpm'))).toEqual([]);
  });
});

describe('one answer, read the same everywhere', () => {
  test.each(['scripts/etl/run-corpus.sh', 'scripts/basemap/upload.sh', 'scripts/lib/mirror-r2.sh'])(
    '%s accepts exactly the lines confirm-target prints',
    (file) => {
      expect(readFileSync(join(REPO, file), 'utf8')).toContain(`='${CONFIRMED_ANSWER}'`);
    },
  );

  test('the pattern takes a named dev or production, a nameless dev, and nothing else', () => {
    const answer = new RegExp(CONFIRMED_ANSWER);
    for (const ok of ['dev agile-bee-397', 'dev -', 'production diligent-guanaco-965'])
      expect(answer.test(ok), ok).toBe(true);
    for (const no of [
      '',
      'dev',
      'dev ',
      'production -',
      'prod x-1',
      'dev a-1 b',
      '> pnpm',
      'dev\n',
    ])
      expect(answer.test(no), JSON.stringify(no)).toBe(false);
  });
});
