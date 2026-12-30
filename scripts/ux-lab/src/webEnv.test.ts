import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LAB_DIR } from './runs';

/** Which env file `lab` and `serve.sh` load, tried on files that say only where they are. */
describe('web-env.sh', () => {
  let home: string;
  let lab: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'uxlab-env-'));
    lab = join(home, 'scripts/ux-lab');
    mkdirSync(lab, { recursive: true });
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), text);
  };
  const note = (path: string) => put('scripts/ux-lab/.runs/serve/web-env', `${path}\n`);
  /** `WHERE` as the shell has it after loading, handed on to a child as `serve.sh` does. */
  const load = (named?: string) => {
    const script = `set -euo pipefail; LAB="$1"; source "$2"; load_web_env || { echo "none: $NO_WEB_ENV"; exit 1; }; bash -c 'echo "$WHERE"'`;
    const run = spawnSync('bash', ['-c', script, 'bash', lab, join(LAB_DIR, 'web-env.sh')], {
      cwd: home,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...(named === undefined ? {} : { UXLAB_WEB_ENV: named }) },
    });
    return { said: run.stdout.trim(), status: run.status };
  };

  it('takes the file that is named, then the server’s last one, then this checkout’s own', () => {
    put('apps/web/.env.local', 'WHERE=own');
    expect(load().said).toBe('own');
    put('noted.env', 'WHERE=noted');
    note(join(home, 'noted.env'));
    expect(load().said).toBe('noted');
    put('named.env', 'WHERE=named');
    expect(load(join(home, 'named.env')).said).toBe('named');
    expect(load('named.env').said).toBe('named');
  });

  it('says what to set when there is none, and never falls past one that was named', () => {
    expect(load()).toEqual({ said: expect.stringMatching(/^none: .*UXLAB_WEB_ENV/), status: 1 });
    put('apps/web/.env.local', 'WHERE=own');
    expect(load('gone.env').status).toBe(1);
  });

  it('is an answer in JSON from the lab’s own command', () => {
    const run = spawnSync('bash', [join(LAB_DIR, 'lab'), 'start', '--run', 'x'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, UXLAB_WEB_ENV: join(home, 'gone.env') },
    });
    expect(JSON.parse(run.stdout).error).toMatch(/UXLAB_WEB_ENV/);
    expect(run.status).toBe(1);
  });
});
