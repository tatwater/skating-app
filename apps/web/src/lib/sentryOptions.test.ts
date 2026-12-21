import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Sentry's `environment` is the deployment's own name, the one analytics stamps too: what
 * `vite.config.ts` copies from Vercel's `VERCEL_ENV` into `VITE_DEPLOY_ENV` at build time. The
 * end-to-end half, that it reaches the wire, is `sentryWire.ts`'s.
 */
describe('the Sentry environment', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function environmentFor(deployEnv: string) {
    vi.stubEnv('VITE_DEPLOY_ENV', deployEnv);
    vi.resetModules();
    const [{ sharedSentryOptions }, { env }] = await Promise.all([
      import('./sentryOptions'),
      import('./env'),
    ]);
    // One source for both products, so a Sentry event and a PostHog event from one page agree.
    expect(sharedSentryOptions.environment).toBe(env.deployEnvironment);
    return sharedSentryOptions.environment;
  }

  it.each([
    ['production', 'production'], // skate.report
    ['preview', 'preview'], // dev's website, and a pull request's preview
  ])('is %s on a Vercel %s build', async (deployEnv, expected) => {
    expect(await environmentFor(deployEnv)).toBe(expected);
  });

  it('is development with no deployment named (a local server), never the SDKs’ production', async () => {
    expect(await environmentFor('')).toBe('development');
  });
});
