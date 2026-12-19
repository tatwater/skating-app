import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  labeledName,
  parseEnvFile,
  resolveDeployment,
  SELECTION_VARIABLES,
  selectDeployment,
} from './deployment';

vi.mock('node:fs', { spy: true });

const fixtureDirectories: string[] = [];

/** A throwaway dir standing in for `packages/convex/`, with the given `.env.local` (or none). */
function fakeConvexPackage(envLocal?: string): URL {
  const dir = mkdtempSync(join(tmpdir(), 'run-log-'));
  fixtureDirectories.push(dir);
  if (envLocal !== undefined) writeFileSync(join(dir, '.env.local'), envLocal);
  return pathToFileURL(`${dir}/`);
}

describe('resolveDeployment', () => {
  beforeEach(() => {
    // Held empty, so a key in this machine's own packages/convex/.env.local can't answer instead.
    for (const name of SELECTION_VARIABLES) vi.stubEnv(name, '');
    vi.stubEnv('CONVEX_DEPLOYMENT', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    for (const directory of fixtureDirectories.splice(0)) rmSync(directory, { recursive: true });
  });

  it('reads CONVEX_DEPLOYMENT from the environment first', () => {
    vi.stubEnv('CONVEX_DEPLOYMENT', 'dev:agile-bee-397');
    expect(resolveDeployment(fakeConvexPackage('CONVEX_DEPLOYMENT=prod:other'))).toEqual({
      label: 'dev:agile-bee-397',
      isDev: true,
      isProd: false,
    });
  });

  it('falls back to the convex package .env.local', () => {
    const dir = fakeConvexPackage('CONVEX_URL=https://x\nCONVEX_DEPLOYMENT=dev:agile-bee-397\n');
    expect(resolveDeployment(dir).label).toBe('dev:agile-bee-397');
  });

  it('looks in the Convex package, not the calling script directory, by default', () => {
    vi.mocked(readFileSync).mockReturnValueOnce('CONVEX_DEPLOYMENT=dev:fixture\n');
    expect(resolveDeployment().label).toBe('dev:fixture');
    expect(readFileSync).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: expect.stringMatching(/\/packages\/convex\/\.env\.local$/),
      }),
      'utf8',
    );
  });

  it('strips the trailing comment `convex dev` writes on the deployment line', () => {
    const dir = fakeConvexPackage(
      'CONVEX_DEPLOYMENT=dev:agile-bee-397 # team: teagan-atwater, project: skating-app\n',
    );
    expect(resolveDeployment(dir).label).toBe('dev:agile-bee-397');
  });

  it('flags a prod deployment as prod and not dev', () => {
    vi.stubEnv('CONVEX_DEPLOYMENT', 'prod:diligent-guanaco-965');
    expect(resolveDeployment()).toEqual({
      label: 'prod:diligent-guanaco-965',
      isDev: false,
      isProd: true,
    });
  });

  it('treats a deploy key that names no deployment as non-dev, so the guard fails closed', () => {
    for (const key of [
      'fixture-key',
      'preview:team:project|secret',
      'project:team:project|secret',
      'dev:agile-bee-397',
      'dev:Agile-bee-397|secret',
      'staging:agile-bee-397|secret',
    ]) {
      vi.stubEnv('CONVEX_DEPLOY_KEY', key);
      const target = resolveDeployment(fakeConvexPackage('CONVEX_DEPLOYMENT=dev:agile-bee-397'));
      expect(target).toEqual({
        label: 'CONVEX_DEPLOY_KEY (target unknown)',
        isDev: false,
        isProd: false,
      });
    }
  });

  it('reads a deployment’s own deploy key by its prefix, and never keeps the secret', () => {
    vi.stubEnv('CONVEX_DEPLOY_KEY', 'dev:agile-bee-397|the-secret');
    expect(resolveDeployment(fakeConvexPackage('CONVEX_DEPLOYMENT=prod:other'))).toEqual({
      label: 'dev:agile-bee-397',
      isDev: true,
      isProd: false,
    });
    vi.stubEnv('CONVEX_DEPLOY_KEY', 'prod:diligent-guanaco-965|the-secret');
    expect(resolveDeployment(fakeConvexPackage('CONVEX_DEPLOYMENT=dev:agile-bee-397'))).toEqual({
      label: 'prod:diligent-guanaco-965',
      isDev: false,
      isProd: true,
    });
  });

  it('treats an unreadable .env.local as unknown, which is also non-dev', () => {
    expect(resolveDeployment(fakeConvexPackage())).toEqual({
      label: 'unknown',
      isDev: false,
      isProd: false,
    });
  });

  it('treats an .env.local with no deployment line as unknown', () => {
    expect(resolveDeployment(fakeConvexPackage('CONVEX_URL=https://x\n')).label).toBe('unknown');
  });
});

describe('selectDeployment: what the CLI chooses by, read its way (D473)', () => {
  afterEach(() => {
    for (const directory of fixtureDirectories.splice(0)) rmSync(directory, { recursive: true });
  });

  it('reads a deploy key from .env.local, as the CLI does, ahead of CONVEX_DEPLOYMENT', () => {
    const dir = fakeConvexPackage(
      'CONVEX_DEPLOYMENT=dev:agile-bee-397\nCONVEX_DEPLOY_KEY=prod:diligent-guanaco-965|secret\n',
    );
    const chosen = selectDeployment({ env: {}, convexPackageDir: dir });
    expect(chosen).toMatchObject({ label: 'prod:diligent-guanaco-965', isProd: true });
    expect(chosen.env).toEqual({
      CONVEX_DEPLOY_KEY: 'prod:diligent-guanaco-965|secret',
      CONVEX_DEPLOYMENT_TOKEN: '',
      CONVEX_SELF_HOSTED_URL: '',
      CONVEX_SELF_HOSTED_ADMIN_KEY: '',
      CONVEX_DEPLOYMENT: 'dev:agile-bee-397',
    });
  });

  it('the environment wins wherever it holds the name, an empty value included', () => {
    const dir = fakeConvexPackage('CONVEX_DEPLOY_KEY=prod:diligent-guanaco-965|secret\n');
    const chosen = selectDeployment({
      env: { CONVEX_DEPLOY_KEY: '', CONVEX_DEPLOYMENT: 'dev:agile-bee-397' },
      convexPackageDir: dir,
    });
    expect(chosen).toMatchObject({ label: 'dev:agile-bee-397', isDev: true });
    expect(chosen.env.CONVEX_DEPLOY_KEY).toBe('');
  });

  it('.env.local wins over .env; a deployment token is a deploy key; self-hosted is named as such', () => {
    const dir = fakeConvexPackage('CONVEX_DEPLOYMENT=dev:agile-bee-397\n');
    writeFileSync(new URL('.env', dir), 'CONVEX_DEPLOYMENT=dev:other-dev-5\n');
    expect(selectDeployment({ env: {}, convexPackageDir: dir }).label).toBe('dev:agile-bee-397');
    expect(
      selectDeployment({
        env: { CONVEX_DEPLOYMENT_TOKEN: 'dev:other-dev-5|s' },
        convexPackageDir: dir,
      }).label,
    ).toBe('dev:other-dev-5');
    expect(
      selectDeployment({
        env: { CONVEX_DEPLOYMENT_TOKEN: 'project:t:p|s' },
        convexPackageDir: dir,
      }),
    ).toMatchObject({ label: 'CONVEX_DEPLOYMENT_TOKEN (target unknown)', isDev: false });
    expect(
      selectDeployment({
        env: { CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:3210', CONVEX_SELF_HOSTED_ADMIN_KEY: 'k' },
        convexPackageDir: fakeConvexPackage(),
      }),
    ).toMatchObject({ label: 'self-hosted backend', isDev: false, isProd: false });
  });

  it('reads an env file as dotenv does', () => {
    expect(
      parseEnvFile(
        [
          '# a comment',
          'export CONVEX_DEPLOYMENT=dev:agile-bee-397 # team: t, project: p',
          'QUOTED="a # not a comment"',
          "SINGLE='x'",
          'EMPTY=',
          'BARE',
          'LATER=1',
          'LATER=2',
        ].join('\r\n'),
      ),
    ).toEqual({
      CONVEX_DEPLOYMENT: 'dev:agile-bee-397',
      QUOTED: 'a # not a comment',
      SINGLE: 'x',
      EMPTY: '',
      LATER: '2',
    });
  });

  // Each expected value below is written by hand from dotenv 16.6.1's `parse` (the copy the
  // Convex CLI bundles), not by calling dotenv: it is no dependency of this package.
  it('ends a quoted value at its own closing quote, so a comment after it holding the same quote stays out', () => {
    expect(
      parseEnvFile(
        [
          'CONVEX_DEPLOY_KEY="dev:agile-bee-397|not-a-real-secret" # "dev"',
          "SINGLE='dev:agile-bee-397|not-a-real-secret' # 'dev'",
          'BACKTICK=`dev:agile-bee-397|not-a-real-secret` # `dev`',
        ].join('\n'),
      ),
    ).toEqual({
      CONVEX_DEPLOY_KEY: 'dev:agile-bee-397|not-a-real-secret',
      SINGLE: 'dev:agile-bee-397|not-a-real-secret',
      BACKTICK: 'dev:agile-bee-397|not-a-real-secret',
    });
  });

  it('chooses by a quoted deploy key whose line ends in a quoted comment', () => {
    const dir = fakeConvexPackage(
      'CONVEX_DEPLOY_KEY="dev:agile-bee-397|not-a-real-secret" # "dev"\n' +
        'CONVEX_DEPLOYMENT=prod:diligent-guanaco-965\n',
    );
    const chosen = selectDeployment({ env: {}, convexPackageDir: dir });
    expect(chosen).toMatchObject({ label: 'dev:agile-bee-397', isDev: true, isProd: false });
    expect(chosen.env.CONVEX_DEPLOY_KEY).toBe('dev:agile-bee-397|not-a-real-secret');
  });

  it('keeps a # inside any kind of quotes, and cuts an unquoted value at its first #', () => {
    expect(
      parseEnvFile(
        [
          'DOUBLE="a # b"',
          "SINGLE='a # b'",
          'BACKTICK=`a # b`',
          'UNQUOTED=abc#def',
          'SPACED=abc   # def',
        ].join('\n'),
      ),
    ).toEqual({
      DOUBLE: 'a # b',
      SINGLE: 'a # b',
      BACKTICK: 'a # b',
      UNQUOTED: 'abc',
      SPACED: 'abc',
    });
  });

  it('runs past an escaped quote, keeping its backslash, as dotenv does', () => {
    expect(parseEnvFile('ESCAPED="say \\"hi\\" now" # "x"\nNEXT=1')).toEqual({
      ESCAPED: 'say \\"hi\\" now',
      NEXT: '1',
    });
  });

  it('reads a quoted value across lines, and the line after it as its own', () => {
    expect(parseEnvFile('MULTI="line one\nline two"\nAFTER=1\n')).toEqual({
      MULTI: 'line one\nline two',
      AFTER: '1',
    });
  });

  it('expands \\n and \\r in double quotes only', () => {
    expect(
      parseEnvFile(
        ['DOUBLE="a\\nb\\rc"', "SINGLE='a\\nb\\rc'", 'BACKTICK=`a\\nb`', 'UNQUOTED=a\\nb'].join(
          '\n',
        ),
      ),
    ).toEqual({
      DOUBLE: 'a\nb\rc',
      SINGLE: 'a\\nb\\rc',
      BACKTICK: 'a\\nb',
      UNQUOTED: 'a\\nb',
    });
  });

  it('takes `export NAME=value`, the later of two lines, and CRLF endings', () => {
    expect(
      parseEnvFile(
        [
          'export CONVEX_DEPLOYMENT=dev:agile-bee-397',
          'LATER=first',
          'LATER="second"',
          'MULTI="one',
          'two"',
          '',
        ].join('\r\n'),
      ),
    ).toEqual({
      CONVEX_DEPLOYMENT: 'dev:agile-bee-397',
      LATER: 'second',
      MULTI: 'one\ntwo',
    });
  });

  it('a label names a deployment only in the CLI’s own form', () => {
    expect(labeledName('dev:agile-bee-397')).toBe('agile-bee-397');
    expect(labeledName('prod:diligent-guanaco-965')).toBe('diligent-guanaco-965');
    for (const label of [
      'dev:fixture',
      'local:local-fixture',
      'unknown',
      'prod (convex run --prod)',
    ]) {
      expect(labeledName(label)).toBeNull();
    }
  });
});
