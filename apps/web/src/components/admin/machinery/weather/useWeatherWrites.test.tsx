import { renderHook } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { describe, expect, test, vi } from 'vitest';

import { createToastManager } from '@/components/kit/toast';

import { useWeatherWrites, type WeatherServer } from './useWeatherWrites';

function setup(fail?: unknown) {
  const manager = createToastManager();
  const added: { title?: unknown; description?: unknown; type?: unknown }[] = [];
  const add = manager.add.bind(manager);
  manager.add = ((options: (typeof added)[number]) => {
    added.push(options);
    return add(options as never);
  }) as typeof manager.add;
  const answer = (actionId: string) =>
    vi.fn(async () => {
      if (fail !== undefined) throw fail;
      return { actionId };
    });
  const server = {
    runNow: answer('act_run'),
    repairGapsNow: answer('act_repair'),
  } as unknown as WeatherServer & Record<keyof WeatherServer, ReturnType<typeof vi.fn>>;
  const announce = vi.fn(async (_receipt: unknown) => {});
  const { result } = renderHook(() => useWeatherWrites({ server, announce, manager }));
  return { writes: result.current, server, announce, added };
}

describe('the weather writes', () => {
  test('Run now sends the cron and raises a receipt with no Undo', async () => {
    const { writes, server, announce, added } = setup();
    expect(await writes.runNow('refresh nws alerts')).toBe(true);
    expect(server.runNow).toHaveBeenCalledWith({ job: 'refresh nws alerts' });
    expect(announce).toHaveBeenCalledWith({
      title: 'Started · Refresh NWS alerts',
      description: 'It runs in the background. Its run shows here once it starts.',
      target: { targetType: 'cronJob', targetId: 'refresh nws alerts' },
      actionId: 'act_run',
      undoNeedsReason: false,
      undoable: false,
    });
    expect(added).toHaveLength(0);
  });

  test('Repair gaps now sends nothing but itself and names the gap repair', async () => {
    const { writes, server, announce } = setup();
    expect(await writes.repairGapsNow()).toBe(true);
    expect(server.repairGapsNow).toHaveBeenCalledWith({});
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Started · Repair weather archive gaps',
        target: { targetType: 'cronJob', targetId: 'repair weather archive gaps' },
        undoable: false,
      }),
    );
  });

  test('Repair gaps now pressed on an append says its run shows under the gap repair, not here', async () => {
    const { writes, announce } = setup();
    expect(await writes.repairGapsNow('append daily bay weather archive')).toBe(true);
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Started · Repair weather archive gaps',
        description: 'It runs in the background. Its run shows under Repair weather archive gaps.',
      }),
    );
    // Pressed on the repair itself (or with no cron named), its run does show here.
    await writes.repairGapsNow('repair weather archive gaps');
    expect(announce).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description: 'It runs in the background. Its run shows here once it starts.',
      }),
    );
  });

  test.each([
    ['runNow', 'Didn’t start · Append daily weather archive'],
    ['repairGapsNow', 'Didn’t start · Repair weather archive gaps'],
  ] as const)(
    'a refused %s is one toast in the server’s words, and no receipt',
    async (w, title) => {
      const why = 'The archive starts when the watch opens the season.';
      const { writes, announce, added } = setup(new ConvexError(why));
      const landed =
        w === 'runNow'
          ? await writes.runNow('append daily weather archive')
          : await writes.repairGapsNow();
      expect(landed).toBe(false);
      expect(announce).not.toHaveBeenCalled();
      expect(added).toEqual([expect.objectContaining({ title, description: why, type: 'bad' })]);
    },
  );

  test('a send that fails is the same toast, never inline', async () => {
    const { writes, added } = setup(new Error('network'));
    expect(await writes.runNow('refresh hazard weather')).toBe(false);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ title: 'Didn’t start · Refresh hazard weather' });
  });
});
