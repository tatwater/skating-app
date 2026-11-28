/**
 * **`rcatSink` is never completed by its parent's death** (PR #188's tenth review). `rclone rcat`
 * completes its upload when its stdin ends, and a parent that exits ends it — so a process that died
 * mid-stream (the watchdog's `process.exit`, a crash, a stop) would publish the bytes so far at a key
 * the pipeline never overwrites. Shown here against a stand-in `rclone` that does what rcat does with
 * its input (it lands the object only once its stdin ends); the real one is the stream proof's, and
 * the scratch proof in the phase doc's review record.
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { serveHttp } from './upload';

const PKG = join(import.meta.dirname, '..', '..');
const UPLOAD = join(import.meta.dirname, 'upload.ts');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type How = 'end' | 'exit' | 'throw' | 'sigterm';

/** What each parent does once its bytes are written. */
const ENDINGS: Record<How, string> = {
  end: 'await sink.end();',
  exit: 'process.exit(1);',
  throw: "throw new Error('a crash mid-stream');",
  // As `cli/assemble.ts`' Machine does: a stop is an exit.
  sigterm: [
    'process.once("SIGTERM", () => process.exit(143));',
    'process.kill(process.pid, "SIGTERM");',
    'await new Promise((r) => setTimeout(r, 60_000));',
  ].join('\n'),
};

/** A parent that streams into an `rcatSink` and then ends it, exits, throws, or is stopped. */
async function parent(how: How): Promise<{ status: number | null; landed: boolean }> {
  const dir = mkdtempSync(join(tmpdir(), 'aerial-rcat-'));
  dirs.push(dir);
  const bin = join(dir, 'bin');
  const out = join(dir, 'object');
  mkdirSync(bin);
  // The stand-in: its pid first, then its input, and the object only once that input ends.
  writeFileSync(
    join(bin, 'rclone'),
    `#!/usr/bin/env bash\necho $$ > "${out}.pid"\ncat > "${out}.part"\nmv "${out}.part" "${out}"\n`,
  );
  chmodSync(join(bin, 'rclone'), 0o755);
  const script = join(dir, 'parent.mts');
  writeFileSync(
    script,
    [
      `const { rcatSink } = await import(${JSON.stringify(UPLOAD)});`,
      "const sink = rcatSink({ remote: 'r2', bucket: 'b' }, 'k', { contentType: 'x' });",
      'await sink.write(new Uint8Array(1000).fill(7));',
      // Mid-stream for real: the stand-in has started and taken the bytes, its input still open.
      "const { existsSync, statSync } = await import('node:fs');",
      `const part = ${JSON.stringify(`${out}.part`)};`,
      'while (!existsSync(part) || statSync(part).size < 1000) await new Promise((r) => setTimeout(r, 5));',
      ENDINGS[how],
    ].join('\n'),
  );
  const status = await new Promise<number | null>((done) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script], {
      cwd: PKG,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
      stdio: 'ignore',
    });
    child.on('close', done);
  });
  // Until the stand-in has gone — killed, or done with its input: a condition, never a fixed sleep.
  const pid = Number(readFileSync(`${out}.pid`, 'utf8'));
  for (let i = 0; i < 4000; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      break;
    }
    await new Promise((r) => setTimeout(r, 5));
  }
  return { status, landed: existsSync(out) };
}

// Each case starts a Node child through tsx (a second or two here, several times that on CI).
describe('rcatSink', { timeout: 120_000 }, () => {
  test('an upload that was ended lands', async () => {
    expect(await parent('end')).toEqual({ status: 0, landed: true });
  });

  test('a parent that exits, throws or is stopped mid-stream lands nothing', async () => {
    const hows = ['exit', 'throw', 'sigterm'] as const;
    const runs = await Promise.all(hows.map((how) => parent(how)));
    runs.forEach((run, i) => {
      expect(run.status, hows[i]).not.toBe(0);
      expect(run.landed, hows[i]).toBe(false);
    });
  });
});

/**
 * **Each `serveHttp` has a server of its own** (PR #188's review of `c4bec0dbf`). It took a fixed port, and
 * two verifies of different campaigns (different locks, so both may run) shared it: the second's
 * probe was answered by the first's listener before its own child failed to bind, and it read
 * through that server — until the first stopped it. Reproduced with the real rclone: the second
 * resolved and read the other server's bytes. Now rclone binds a port of its own choosing and says
 * which, and that is the one used.
 */
describe('serveHttp', { timeout: 60_000 }, () => {
  /** A stand-in `rclone serve http`: serves its last argument as every body, on a port it picks. */
  function standIn(): string {
    const dir = mkdtempSync(join(tmpdir(), 'aerial-serve-'));
    dirs.push(dir);
    const server = [
      "const s = require('node:http').createServer((_, r) => r.end(process.env.BODY));",
      "s.listen(0, '127.0.0.1', () => process.stderr.write(",
      "  '2026/11/28 12:00:00 NOTICE: x: HTTP Server started on [http://127.0.0.1:' + s.address().port + '/]\\n',",
      '));',
    ].join('\n');
    writeFileSync(join(dir, 'server.cjs'), server);
    writeFileSync(
      join(dir, 'rclone'),
      [
        '#!/usr/bin/env bash',
        '[ "$1 $2" = "serve http" ] || exit 2',
        'for a; do last="$a"; done',
        // A bind that fails, as rclone's does on a port in use: says so and exits, listening on none.
        '[ -n "$STANDIN_FAIL" ] && { echo "Failed to serve: address already in use" >&2; exit 1; }',
        `BODY="$last" exec "${process.execPath}" "${join(dir, 'server.cjs')}"`,
      ].join('\n'),
    );
    chmodSync(join(dir, 'rclone'), 0o755);
    return dir;
  }
  async function withPath<T>(dir: string, env: Record<string, string>, run: () => Promise<T>) {
    const was = { PATH: process.env.PATH, STANDIN_FAIL: process.env.STANDIN_FAIL };
    process.env.PATH = `${dir}:${was.PATH ?? ''}`;
    Object.assign(process.env, env);
    try {
      return await run();
    } finally {
      process.env.PATH = was.PATH;
      if (was.STANDIN_FAIL === undefined) delete process.env.STANDIN_FAIL;
      else process.env.STANDIN_FAIL = was.STANDIN_FAIL;
    }
  }

  test('two at once each read through their own server, on the port it reports', async () => {
    const dir = standIn();
    await withPath(dir, {}, async () => {
      const [a, b] = await Promise.all([
        serveHttp({ remote: 'r', bucket: 'campaign-a' }),
        serveHttp({ remote: 'r', bucket: 'campaign-b' }),
      ]);
      try {
        expect(a.baseUrl).not.toBe(b.baseUrl);
        expect(await (await fetch(a.baseUrl)).text()).toBe('r:campaign-a');
        expect(await (await fetch(b.baseUrl)).text()).toBe('r:campaign-b');
      } finally {
        a.stop();
        b.stop();
      }
    });
  });

  test('a server that never listened is a failure, whatever else is listening', async () => {
    const dir = standIn();
    await withPath(dir, {}, async () => {
      const other = await serveHttp({ remote: 'r', bucket: 'other' });
      try {
        process.env.STANDIN_FAIL = '1';
        await expect(serveHttp({ remote: 'r', bucket: 'mine' })).rejects.toThrow(
          'rclone serve http exited 1 before it was listening',
        );
      } finally {
        other.stop();
      }
    });
  });

  const hasRclone = spawnSync('rclone', ['version'], { stdio: 'ignore' }).status === 0;
  test.skipIf(!hasRclone)('the real rclone: two at once, each over its own bucket', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aerial-serve-real-'));
    dirs.push(dir);
    const config = join(dir, 'rclone.conf');
    writeFileSync(config, '[loc]\ntype = local\n');
    for (const name of ['a', 'b']) {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'x.txt'), `bucket ${name}`);
    }
    const [a, b] = await Promise.all(
      ['a', 'b'].map((name) => serveHttp({ remote: 'loc', bucket: join(dir, name), config })),
    );
    try {
      expect(a?.baseUrl).not.toBe(b?.baseUrl);
      expect(await (await fetch(`${a?.baseUrl}x.txt`)).text()).toBe('bucket a');
      expect(await (await fetch(`${b?.baseUrl}x.txt`)).text()).toBe('bucket b');
    } finally {
      a?.stop();
      b?.stop();
    }
  });
});
