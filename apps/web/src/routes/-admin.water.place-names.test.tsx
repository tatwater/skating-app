import { describe, expect, it, vi } from 'vitest';

// The `-` prefix keeps this file out of the generated route tree (`routeFileIgnorePrefix`).

vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: unknown) => ({ options }),
}));

const { Route } = await import('./admin.water.place-names');
const beforeLoad = (Route as unknown as { options: { beforeLoad: () => void } }).options.beforeLoad;

describe('the old place names page', () => {
  it('redirects to the Corpus mode’s Place names lane, replacing the history entry', () => {
    let thrown: unknown;
    try {
      beforeLoad();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({
      options: { to: '/admin/corpus', search: { lane: 'place-names' }, replace: true },
    });
  });

  it('draws nothing of its own: no page component is left', () => {
    expect((Route as unknown as { options: { component?: unknown } }).options.component).toBe(
      undefined,
    );
  });
});
