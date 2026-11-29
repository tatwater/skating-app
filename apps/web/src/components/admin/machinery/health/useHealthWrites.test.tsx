import { renderHook } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { describe, expect, test, vi } from 'vitest';

import { createToastManager } from '@/components/kit/toast';

import { type HealthServer, useHealthWrites } from './useHealthWrites';

function setup(fail?: unknown) {
  const manager = createToastManager();
  const added: { title?: unknown; description?: unknown; type?: unknown }[] = [];
  const add = manager.add.bind(manager);
  manager.add = ((options: (typeof added)[number]) => {
    added.push(options);
    return add(options as never);
  }) as typeof manager.add;
  const runNow = vi.fn(async () => {
    if (fail !== undefined) throw fail;
    return { actionId: 'act_run' };
  });
  const server = { runNow } as unknown as HealthServer;
  const announce = vi.fn(async (_receipt: unknown) => {});
  const { result } = renderHook(() => useHealthWrites({ server, announce, manager }));
  return { writes: result.current, runNow, announce, added };
}

describe('Health’s Run now', () => {
  test('sends the cron and raises a receipt with no Undo, naming it by its title', async () => {
    const { writes, runNow, announce, added } = setup();
    expect(await writes.runNow('retry parked notifications')).toBe(true);
    expect(runNow).toHaveBeenCalledWith({ job: 'retry parked notifications' });
    expect(announce).toHaveBeenCalledWith({
      title: 'Started · Retry parked notifications',
      description: 'It runs in the background — you’ll see it in its runs once it starts.',
      target: { targetType: 'cronJob', targetId: 'retry parked notifications' },
      actionId: 'act_run',
      undoNeedsReason: false,
      undoable: false,
    });
    expect(added).toHaveLength(0);
  });

  test.each([
    'A run of this job is already going.',
    'It’s already been started and hasn’t run yet. Give it a minute.',
    'It runs on its own within half an hour, so a press now would run it twice.',
    'It ran 3 minutes ago. Give it a few minutes.',
    'Nothing is parked right now, so there’s nothing for it to retry.',
  ])('a refusal is one toast in the server’s words, and no receipt: %s', async (why) => {
    const { writes, announce, added } = setup(new ConvexError(why));
    expect(await writes.runNow('roll up operator metrics')).toBe(false);
    expect(announce).not.toHaveBeenCalled();
    expect(added).toEqual([
      expect.objectContaining({
        title: 'Didn’t start · Roll up operator metrics',
        description: why,
        type: 'bad',
      }),
    ]);
  });

  test('a send that fails is the same toast, never inline', async () => {
    const { writes, added } = setup(new Error('network'));
    expect(await writes.runNow('retry parked body geometry')).toBe(false);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ title: 'Didn’t start · Retry parked body geometry' });
  });

  test('a receipt that fails to show never fails the press', async () => {
    const { writes, announce } = setup();
    announce.mockRejectedValueOnce(new Error('gone'));
    expect(await writes.runNow('retry parked erasure work')).toBe(true);
  });
});
