import { describe, expect, it, vi } from 'vitest';

// The `-` prefix keeps this file out of the generated route tree (`routeFileIgnorePrefix`).

vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: unknown) => ({ options }),
}));

const { Route } = await import('./admin.machinery.health');
const beforeLoad = (
  Route as unknown as { options: { beforeLoad: (a: { location: { searchStr: string } }) => void } }
).options.beforeLoad;
const thrownBy = (searchStr: string) => {
  try {
    beforeLoad({ location: { searchStr } });
  } catch (e) {
    return e;
  }
  return undefined;
};

describe('Machinery › Health’s old drawer links (Ma105)', () => {
  it('sends a Retention cron’s `?job=` to its page, the cron selected, replacing the entry', () => {
    expect(thrownBy('?job=finalize+account+deletions')).toMatchObject({
      options: {
        href: '/admin/machinery/retention?job=finalize+account+deletions',
        replace: true,
      },
    });
  });

  it('sends a Notifications cron’s `?job=` to its page, its runs drawer open on that cron', () => {
    expect(thrownBy('?job=prompt+unreported+skates')).toMatchObject({
      options: {
        href: '/admin/machinery/notifications?job=prompt+unreported+skates',
        replace: true,
      },
    });
  });

  it('sends a Rollovers cron’s `?job=` to its page, its runs drawer open on that cron', () => {
    expect(thrownBy('?job=recompute+hazard+recurrence+at+the+rollover')).toMatchObject({
      options: {
        href: '/admin/machinery/rollovers?job=recompute+hazard+recurrence+at+the+rollover',
        replace: true,
      },
    });
  });

  it('sends an Analytics cron’s `?job=` to its page, the cron selected', () => {
    expect(thrownBy('?job=prune+client+signal+events')).toMatchObject({
      options: {
        href: '/admin/machinery/analytics?job=prune+client+signal+events',
        replace: true,
      },
    });
  });

  it('stays on Health for a cron whose family has no page of its own, and for no job', () => {
    expect(thrownBy('?job=prune+cron+records')).toBeUndefined();
    expect(thrownBy('')).toBeUndefined();
  });
});
