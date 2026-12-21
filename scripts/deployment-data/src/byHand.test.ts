import { Readable } from 'node:stream';
import { describe, expect, test } from 'vitest';
import {
  checkNames,
  functionArgs,
  isSecret,
  readValues,
  runFunction,
  setVariables,
} from './byHand';
import { type CliRunner, PROBE } from './preflight';
import { VARIABLES } from './variables';

const notFound = (type: string, name: string) =>
  `✖ Environment variable "${PROBE}" not found (on \u001b[1m${type}\u001b[22m deployment \u001b[1m${name}\u001b[22m)\n`;

type Answer = { code: number; stdout: string; stderr: string };
const ok = (stdout = '', stderr = ''): Answer => ({ code: 0, stdout, stderr });

/**
 * A CLI that answers the probe as `type`/`name`, keeps the deployment's variables by name in `held`,
 * and records every call with its folder's files and its standard input.
 */
function fakeCli(
  type: string,
  name: string,
  held: Set<string>,
  override: (args: readonly string[]) => Answer | undefined = () => undefined,
) {
  const seen: { args: readonly string[]; input?: string }[] = [];
  const run: CliRunner = async (args, _cwd, input) => {
    seen.push({ args, ...(input === undefined ? {} : { input }) });
    const forced = override(args);
    if (forced) return forced;
    if (args[1] === 'get') return ok('', notFound(type, name));
    if (args[1] === 'list') return ok([...held].map((n) => `${n}\n`).join(''));
    if (args[1] === 'set') {
      for (const line of (input ?? '').split('\n').filter(Boolean)) {
        held.add(line.slice(0, line.indexOf('=')));
      }
      return ok('', '✔ Successfully set 3 environment variables from stdin\n');
    }
    if (args[1] === 'remove') {
      held.delete(args[2] as string);
      return ok();
    }
    if (args[0] === 'run') return ok('{ "done": true }\n');
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { run, seen };
}

describe('run-function', () => {
  test('proves the deployment, says what it will run, and returns what the CLI printed', async () => {
    const { run, seen } = fakeCli('dev', 'happy-animal-123', new Set());
    const printed: string[] = [];
    const done = await runFunction('happy-animal-123', 'dev', 'inboxSeed:clear', '{}', run, (l) =>
      printed.push(l),
    );
    expect(done).toEqual({ type: 'dev', name: 'happy-animal-123', result: '{ "done": true }' });
    expect(printed).toEqual(['about to run inboxSeed:clear {} on dev deployment happy-animal-123']);
    expect(seen.map((s) => s.args)).toEqual([
      ['env', 'get', PROBE, '--deployment', 'happy-animal-123'],
      ['run', '--deployment', 'happy-animal-123', 'inboxSeed:clear', '{}'],
    ]);
  });

  test('refuses a function it can’t name, a wrong deployment, and reports a failure redacted', async () => {
    const { run } = fakeCli('prod', 'happy-animal-123', new Set());
    await expect(runFunction('happy-animal-123', 'dev', 'rm -rf', '{}', run)).rejects.toThrow(
      '--function names a function',
    );
    await expect(runFunction('happy-animal-123', 'dev', 'a:b', '{}', run)).rejects.toThrow(
      'happy-animal-123 is a prod deployment, not dev; nothing was done',
    );
    const failing = fakeCli('dev', 'happy-animal-123', new Set(), (args) =>
      args[0] === 'run'
        ? { code: 1, stdout: '', stderr: 'Uncaught Error: no profile "someone@example.com"\n' }
        : undefined,
    );
    await expect(
      runFunction('happy-animal-123', 'dev', 'erasureHolds:backfill', '{}', failing.run),
    ).rejects.toThrow(
      'convex run erasureHolds:backfill failed (exit 1): Uncaught Error: no profile …',
    );
  });

  test('--args is a JSON object or nothing', () => {
    expect(functionArgs(undefined)).toBe('{}');
    expect(functionArgs('{"cursor":null}')).toBe('{"cursor":null}');
    for (const bad of ['[]', 'null', '3', '{']) {
      expect(() => functionArgs(bad)).toThrow('--args must be a JSON object');
    }
  });
});

describe('set-variables', () => {
  const handover = {
    set: [
      { name: 'R2_BUCKET', value: 'dev-bucket' },
      { name: 'FLY_APP', value: 'dev-app' },
    ],
    unset: ['DEV_WRITES_SHARED_DATA'],
  };

  test('the handover is one change: sets and the unset (emptied) in one call, then the removal', async () => {
    const held = new Set(['DEPLOYMENT_TIER', 'DEV_WRITES_SHARED_DATA']);
    const { run, seen } = fakeCli('dev', 'happy-animal-123', held);
    const printed: string[] = [];
    const done = await setVariables('happy-animal-123', 'dev', handover, run, (l) =>
      printed.push(l),
    );
    expect(done).toEqual({ type: 'dev', name: 'happy-animal-123' });
    expect(printed).toEqual([
      'about to change dev deployment happy-animal-123 in one step: set R2_BUCKET, FLY_APP; unset DEV_WRITES_SHARED_DATA',
    ]);
    expect(seen).toEqual([
      { args: ['env', 'get', PROBE, '--deployment', 'happy-animal-123'] },
      { args: ['env', 'list', '--names-only', '--deployment', 'happy-animal-123'] },
      {
        args: ['env', 'set', '--force', '--deployment', 'happy-animal-123'],
        input: "R2_BUCKET='dev-bucket'\nFLY_APP='dev-app'\nDEV_WRITES_SHARED_DATA=\n",
      },
      { args: ['env', 'remove', 'DEV_WRITES_SHARED_DATA', '--deployment', 'happy-animal-123'] },
      { args: ['env', 'list', '--names-only', '--deployment', 'happy-animal-123'] },
    ]);
    expect([...held].sort()).toEqual(['DEPLOYMENT_TIER', 'FLY_APP', 'R2_BUCKET']);
    // No value is ever an argument, and none is printed.
    for (const s of seen) expect(s.args.join(' ')).not.toMatch(/dev-bucket|dev-app/);
    expect(printed.join('\n')).not.toMatch(/dev-bucket|dev-app/);
  });

  test('an unset that isn’t set is skipped and said; undoing the handover is one change too', async () => {
    const held = new Set(['R2_BUCKET']);
    const { run, seen } = fakeCli('dev', 'happy-animal-123', held);
    const printed: string[] = [];
    await setVariables(
      'happy-animal-123',
      'dev',
      {
        set: [{ name: 'DEV_WRITES_SHARED_DATA', value: 'until-cutover' }],
        unset: ['R2_BUCKET', 'FLY_APP'],
      },
      run,
      (l) => printed.push(l),
    );
    expect(printed).toEqual([
      'about to change dev deployment happy-animal-123 in one step: set DEV_WRITES_SHARED_DATA; unset R2_BUCKET (FLY_APP already unset)',
    ]);
    expect(seen[2]?.input).toBe("DEV_WRITES_SHARED_DATA='until-cutover'\nR2_BUCKET=\n");
    expect([...held]).toEqual(['DEV_WRITES_SHARED_DATA']);
  });

  test('a removal that fails says the change is made, and how to finish', async () => {
    const held = new Set(['DEV_WRITES_SHARED_DATA']);
    const { run } = fakeCli('dev', 'happy-animal-123', held, (args) =>
      args[1] === 'remove' ? { code: 1, stdout: '', stderr: 'network\n' } : undefined,
    );
    await expect(setVariables('happy-animal-123', 'dev', handover, run)).rejects.toThrow(
      'the change is made (set: R2_BUCKET, FLY_APP; DEV_WRITES_SHARED_DATA emptied, which the code reads as unset), but DEV_WRITES_SHARED_DATA couldn’t be removed: run set-variables with --unset DEV_WRITES_SHARED_DATA again. convex env remove failed (exit 1): network',
    );
  });

  test('a failed change, and a deployment that doesn’t list what was asked, stop', async () => {
    const failing = fakeCli('dev', 'happy-animal-123', new Set(), (args) =>
      args[1] === 'set' ? { code: 1, stdout: '', stderr: 'error: forbidden\n' } : undefined,
    );
    await expect(setVariables('happy-animal-123', 'dev', handover, failing.run)).rejects.toThrow(
      'convex env set failed (exit 1): error: forbidden',
    );
    const deaf = fakeCli('dev', 'happy-animal-123', new Set(), (args) =>
      args[1] === 'set' ? ok() : undefined,
    );
    await expect(setVariables('happy-animal-123', 'dev', handover, deaf.run)).rejects.toThrow(
      'after the change the deployment lists none and lacks R2_BUCKET, FLY_APP: look at its dashboard',
    );
    const ignoring = fakeCli('dev', 'happy-animal-123', new Set(), (args) =>
      args[1] === 'list'
        ? {
            code: 0,
            stdout: '',
            stderr: 'Ignoring `--deployment` because CONVEX_DEPLOY_KEY is set\n',
          }
        : undefined,
    );
    await expect(setVariables('happy-animal-123', 'dev', handover, ignoring.run)).rejects.toThrow(
      'the CLI ignored the deployment named',
    );
    const listFails = fakeCli('dev', 'happy-animal-123', new Set(), (args) =>
      args[1] === 'list' ? { code: 2, stdout: '', stderr: 'down\n' } : undefined,
    );
    await expect(setVariables('happy-animal-123', 'dev', handover, listFails.run)).rejects.toThrow(
      'convex env list failed (exit 2): down',
    );
  });

  test('refuses before asking the deployment anything: names, secrets, tiers and values', async () => {
    const { run, seen } = fakeCli('dev', 'happy-animal-123', new Set());
    const refused = (
      set: { name: string; value: string }[],
      unset: string[] = [],
      tier: 'dev' | 'production' = 'dev',
    ) => setVariables('happy-animal-123', tier, { set, unset }, run);
    await expect(refused([])).rejects.toThrow('give --set <NAME> or --unset <NAME>');
    await expect(refused([{ name: 'FLY_APP', value: 'a' }], ['FLY_APP'])).rejects.toThrow(
      'FLY_APP named more than once',
    );
    await expect(refused([], ['NOT_A_NAME'])).rejects.toThrow(
      'NOT_A_NAME isn’t a variable the code reads',
    );
    await expect(refused([{ name: 'RESEND_API_KEY', value: 'k' }])).rejects.toThrow(
      'RESEND_API_KEY is a secret: set it on the deployment’s dashboard, not here',
    );
    await expect(
      refused([{ name: 'DEV_WRITES_SHARED_DATA', value: 'until-cutover' }], [], 'production'),
    ).rejects.toThrow('DEV_WRITES_SHARED_DATA is never set on production');
    await expect(refused([{ name: 'FLY_APP', value: '' }])).rejects.toThrow(
      'FLY_APP’s value is empty: to unset it, use --unset FLY_APP',
    );
    await expect(refused([{ name: 'FLY_APP', value: "it's" }])).rejects.toThrow(
      'holds a line break or a single quote',
    );
    await expect(refused([{ name: 'DEPLOYMENT_TIER', value: 'prod' }])).rejects.toThrow(
      'DEPLOYMENT_TIER must be exactly dev on dev (the value given is not shown)',
    );
    await expect(refused([{ name: 'DEV_WRITES_SHARED_DATA', value: 'yes' }])).rejects.toThrow(
      'DEV_WRITES_SHARED_DATA must be exactly until-cutover',
    );
    expect(seen).toEqual([]);
    // Unsetting a secret takes no value, so it is allowed.
    expect(() => checkNames([], ['RESEND_API_KEY'], 'dev')).not.toThrow();
  });

  test('every credential the preflight knows reads as a secret, and the handover’s names don’t', () => {
    const secrets = Object.keys(VARIABLES).filter(isSecret).sort();
    // Eighteen: these, and the inbound mail key, which only its reader's module may name
    // (packages/guards' inboundKeyReader).
    expect(secrets).toHaveLength(18);
    expect(secrets).toEqual(
      expect.arrayContaining([
        'CLERK_SECRET_KEY',
        'CLERK_WEBHOOK_SIGNING_SECRET',
        'CLOUDFLARE_ANALYTICS_TOKEN',
        'EXPO_ACCESS_TOKEN',
        'FLY_API_TOKEN',
        'GEOAPIFY_API_KEY',
        'GOOGLE_PHOTOS_CLIENT_SECRET',
        'OPEN_METEO_PROXY_KEY',
        'ORS_API_KEY',
        'POSTHOG_PERSONS_KEY',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'REFRESH_DISPATCH_TOKEN',
        'RESEND_API_KEY',
        'RESEND_WEBHOOK_SECRET',
        'STRAVA_CLIENT_SECRET',
        'STRAVA_WEBHOOK_SECRET',
      ]),
    );
    for (const name of [
      'R2_BUCKET',
      'FLY_APP',
      'DEV_WRITES_SHARED_DATA',
      'GROUP_MEMBER_EMAIL',
      'POSTHOG_PROJECT_ID',
    ]) {
      expect(isSecret(name), name).toBe(false);
    }
  });
});

describe('the values', () => {
  const piped = (text: string) =>
    Object.assign(Readable.from([Buffer.from(text)]), {
      isTTY: false,
    }) as unknown as NodeJS.ReadStream;

  test('one line each from standard input, in order; a count that doesn’t match stops', async () => {
    expect(await readValues(['A', 'B'], piped('one\ntwo\n'))).toEqual(['one', 'two']);
    expect(await readValues(['A'], piped('one'))).toEqual(['one']);
    expect(await readValues([], piped(''))).toEqual([]);
    await expect(readValues(['A', 'B'], piped('one\n'))).rejects.toThrow(
      'standard input gave 1 line(s) for 2 value(s) (A, B): one line each, in that order',
    );
  });

  test('on a terminal, one hidden prompt per name', async () => {
    const tty = { isTTY: true } as unknown as NodeJS.ReadStream;
    const asked: string[] = [];
    const values = await readValues(['A', 'B'], tty, async (name) => {
      asked.push(name);
      return `${name}-value`;
    });
    expect(asked).toEqual(['A', 'B']);
    expect(values).toEqual(['A-value', 'B-value']);
  });
});
