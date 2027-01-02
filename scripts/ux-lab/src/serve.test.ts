import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LAB_DIR } from './runs';

/**
 * `serve.sh` itself, in a folder that stands in for the lab, on checkouts whose "build" is a file or two
 * and whose "server" says how it was started and ends. Nothing listens and nobody's real keys are read.
 */
describe('serve.sh', () => {
  // Run from a git hook, this process is told which repository it's about; none of these are that one.
  const own = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(?:GIT_|UXLAB_)/.test(name)),
  );
  let home: string;
  let env: NodeJS.ProcessEnv;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'uxlab-serve-'));
    checkout('main');
    checkout('branch');
    for (const name of ['serve.sh', 'web-env.sh']) {
      const to = join(home, 'main/scripts/ux-lab', name);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(LAB_DIR, name), to);
    }
    put('main/scripts/ux-lab/tiles.mjs', '');
    put('dev.env', 'CLERK_SECRET_KEY=sk_test_x\nVITE_CONVEX_URL=https://agile-bee-397.example\n');
    // What `pnpm exec vite build` leaves, as far as the script looks: a server, and the fonts' address.
    tool(
      'pnpm',
      `mkdir -p .output/server .output/public
echo "const { PORT, UXLAB_TILES_PORT: tiles } = process.env; console.log('served', process.cwd(), PORT, tiles)" >.output/server/index.mjs
echo "const fonts = 'https://tiles.gliapp.co/x';" >.output/public/app.js
`,
    );
    // No port is taken and nobody is in the folder, whatever this machine is doing or lets a test see.
    tool('lsof', LSOF);
    tool('ps', 'echo bash');
    env = {
      ...own,
      PATH: `${join(home, 'bin')}:${process.env.PATH}`,
      UXLAB_WEB_ENV: join(home, 'dev.env'),
    };
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), text);
  };
  const tool = (name: string, script: string) => {
    put(`bin/${name}`, `#!/usr/bin/env bash\n${script}\n`);
    chmodSync(join(home, 'bin', name), 0o755);
  };
  /** Finds the process it is asked about by number, and nothing else. */
  const LSOF = 'for last; do :; done; [[ "$*" == *" -p "* ]] && echo "$last"';
  const checkout = (name: string) => {
    put(`${name}/apps/web/package.json`, '{}');
    put(`${name}/.gitignore`, '.output\nnode_modules\n');
    mkdirSync(join(home, name, 'node_modules'));
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: join(home, name),
        env: own,
      });
    git('init', '-q');
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'first');
  };
  const serve = (more: NodeJS.ProcessEnv = {}) => {
    const script = join(home, 'main/scripts/ux-lab/serve.sh');
    const run = spawnSync('bash', [script], { encoding: 'utf8', env: { ...env, ...more } });
    return { said: run.stdout, refused: run.stderr, status: run.status };
  };
  const fonts = (name: string, port: number) =>
    spawnSync('grep', ['-c', `http://localhost:${port}/f/x`, 'app.js'], {
      cwd: join(home, name, 'apps/web/.output/public'),
    }).status === 0;
  const PORT = { UXLAB_PORT: '7310' };

  it('serves the checkout it is told to, on the port it is told and the next', () => {
    const branch = { ...PORT, UXLAB_APP: join(home, 'branch') };
    const first = serve(branch);
    expect(first.refused).toBe('');
    expect(first.said).toContain('ux-lab: building');
    expect(first.said).toMatch(/served \S+\/branch\/apps\/web 7310 7311/);
    expect(fonts('branch', 7311)).toBe(true);
    // The lab's own checkout is left alone.
    expect(existsSync(join(home, 'main/apps/web/.output'))).toBe(false);
    expect(serve(branch).said).toContain('the build is current');
    put('branch/apps/web/new.ts', 'x');
    expect(serve(branch).said).toContain('ux-lab: building');
  });

  it('never serves one port a build made for another', () => {
    expect(serve(PORT).said).toMatch(/building[\s\S]*served \S+\/main\/apps\/web 7310 7311/);
    expect(serve({ UXLAB_PORT: '7320' }).said).toMatch(/building[\s\S]*7320 7321/);
    expect(serve(PORT).said).toContain('ux-lab: building');
    expect(fonts('main', 7311)).toBe(true);
  });

  it('refuses a port or a checkout it can’t use, and keys that aren’t dev’s', () => {
    for (const port of ['80', '0800', '9999', '43100', 'web']) {
      expect(serve({ UXLAB_PORT: port })).toMatchObject({ status: 1, said: '' });
    }
    expect(serve({ ...PORT, UXLAB_APP: join(home, 'bin') }).refused).toMatch(/not the root/);
    expect(serve({ ...PORT, UXLAB_APP: join(home, 'gone') }).refused).toMatch(/not the root/);
    rmSync(join(home, 'branch/node_modules'), { recursive: true });
    expect(serve({ ...PORT, UXLAB_APP: join(home, 'branch') }).refused).toMatch(/pnpm install/);
    put('dev.env', 'CLERK_SECRET_KEY=sk_live_x\nVITE_CONVEX_URL=https://agile-bee-397.example\n');
    expect(serve(PORT).refused).toMatch(/not a development key/);
  });

  // A sandboxed shell may not be let list processes.
  const canLook =
    spawnSync('ps', ['-o', 'command=', '-p', `${process.pid}`]).status === 0 &&
    spawnSync('lsof', ['-v']).error === undefined;
  it.skipIf(!canLook)('won’t rebuild under a server that is running on the build', async () => {
    serve(PORT);
    rmSync(join(home, 'bin/lsof'));
    rmSync(join(home, 'bin/ps'));
    const web = join(home, 'main/apps/web');
    put('main/apps/web/.output/server/index.mjs', 'console.log("up"); setInterval(() => {}, 1000)');
    const running = spawn(process.execPath, ['.output/server/index.mjs'], { cwd: web });
    try {
      await new Promise((up) => running.stdout.once('data', up));
      expect(serve({ UXLAB_PORT: '7320' }).refused).toContain(`(process ${running.pid})`);
      expect(existsSync(join(web, '.output/server/index.mjs'))).toBe(true);
    } finally {
      running.kill();
    }
  });

  it('won’t rebuild when it can’t see whether a server is running on the build', () => {
    const built = join(home, 'main/apps/web/.output/server/index.mjs');
    const other = { UXLAB_PORT: '7320' };
    // With no build yet there is nothing to lose, and nothing to ask.
    tool('ps', 'echo "ps: Operation not permitted" >&2; exit 1');
    expect(serve(PORT)).toMatchObject({ status: 0, refused: '' });
    expect(serve(other)).toMatchObject({
      status: 1,
      refused: expect.stringMatching(/can't be used/),
    });
    tool('ps', 'echo bash');
    tool('lsof', 'exit 1');
    expect(serve(other)).toMatchObject({
      status: 1,
      refused: expect.stringMatching(/can't be used/),
    });
    // Somebody is in the folder, and only what they're doing there can't be read.
    tool('lsof', `${LSOF} || { [[ "$*" == *" -- "* ]] && echo 4242; }`);
    tool('ps', '[[ "$*" == *4242 ]] || echo bash');
    expect(serve(other)).toMatchObject({
      status: 1,
      refused: expect.stringMatching(/process 4242/),
    });
    expect(existsSync(built)).toBe(true);
    tool('ps', 'echo vim');
    expect(serve(other)).toMatchObject({ status: 0, refused: '' });
  });
});
