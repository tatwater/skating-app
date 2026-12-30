/**
 * The lab's own commands on the lab's own page, in the browser the lab uses: the parts that can only be
 * proven by running them. Nobody is signed in and nothing but this machine is reached.
 *
 * `pnpm --filter @skating/ux-lab test:browser`, before a change to the fence, the hands or the
 * instruments goes up. Not part of `test`: CI has only the smaller browser, which can't stand in.
 */

import { execFile } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ask, LAB_DIR, type RunInfo, readJson, runDir } from './runs';

interface Said {
  error?: string;
  path?: string;
  tabsOpen?: number;
  leftApp?: string[];
  [more: string]: unknown;
}

const { LAB_RUN: _run, LAB_ACCOUNT: _account, ...env } = process.env;
const lab = (...args: string[]) =>
  new Promise<Said>((done, fail) => {
    execFile(join(LAB_DIR, 'lab'), args, { env }, (_err, out) => {
      try {
        done(JSON.parse(out) as Said);
      } catch {
        fail(new Error(`lab ${args.join(' ')} said: ${out}`));
      }
    });
  });

const open: string[] = [];
async function start(name: string, ...more: string[]) {
  const run = `test-${name}-${process.pid}`;
  open.push(run);
  const first = await lab('start', '--run', run, '--control', ...more);
  // What `lab RUN …` does once it has read its words, without a shell started for each.
  const { pid } = readJson<RunInfo>(join(runDir(run), 'run.json')) as RunInfo;
  const step = async (...args: string[]) => (await ask(runDir(run), args, LAB_DIR, pid)) as Said;
  /** A control in view, as the lab itself lists it, by any part of its name. */
  const find = async (label: string) => {
    const { small } = (await step('targets')) as unknown as {
      small: { name: string; x: number; y: number }[];
    };
    const found = small.find((t) => t.name.includes(label));
    if (!found) throw new Error(`No ${label} among: ${small.map((t) => t.name).join(' | ')}`);
    return found;
  };
  const press = async (label: string) => {
    const { x, y } = await find(label);
    return step('tap', `${x}`, `${y}`);
  };
  return { run, first, step, find, press };
}
type Run = Awaited<ReturnType<typeof start>>;

describe('the lab, on its own page', () => {
  afterAll(async () => {
    for (const run of open) {
      await lab(run, 'finish').catch(() => {});
      rmSync(runDir(run), { recursive: true, force: true });
    }
  });

  describe.each(['desktop', 'phone'])('never leaves the app, on a %s', (viewport) => {
    let r: Run;
    beforeAll(async () => {
      r = await start(`fence-${viewport}`, '--viewport', viewport);
      expect(r.first.error).toBeUndefined();
    });

    it.each([
      ['Outside, new tab', /^localhost:\d+\/outside$/, 'closed the tab it opened'],
      ['Outside, here', /^localhost:\d+\/outside$/, 'kept the page where it was'],
      ['Outside, sent on', /^localhost:\d+\/outside$/, 'kept the page where it was'],
      ['Outside, popup', /^localhost:\d+\/outside$/, 'closed the tab it opened'],
      ['Outside, blank first', /^localhost:\d+\/outside$/, 'closed the tab it opened'],
      ['Google', /^accounts\.google\.com\/$/, 'closed the tab it opened'],
      ['Email', /^another program \(mailto:\)$/, 'stopped it'],
    ])('%s', async (label, to, did) => {
      const said = await r.press(label);
      expect(said.error).toMatch(/^This step tried to leave the app, for /);
      expect(said.error).toContain(`The lab ${did}`);
      expect(said.leftApp).toHaveLength(1);
      expect(said.leftApp?.[0]).toMatch(to);
      // The app's page is in front, as it was.
      expect(said).toMatchObject({ path: '/' });
      expect(said.tabsOpen).toBeUndefined();
    });

    it('types into the app again after that, and nowhere else', async () => {
      await r.press('A note');
      expect((await r.step('type', 'still here')).error).toBeUndefined();
      await r.find('still here');
    });

    it('draws no frame of somebody else’s', async () => {
      const said = await r.press('Outside, a frame');
      expect(said.error).toBeUndefined();
      expect(said.failedRequests).toEqual([
        expect.stringMatching(/^refused by the lab, a frame of localhost:\d+\/outside$/),
      ]);
    });

    it('is refused an address of the app’s that leads out', async () => {
      expect((await r.step('open', '/away')).error).toMatch(/^This step tried to leave the app/);
    });

    it('opens the app’s own tab, and close-tab closes it', async () => {
      expect((await r.step('close-tab')).error).toMatch(/^No other tab is open/);
      await r.step('open', '/');
      expect(await r.press('The app')).toMatchObject({ path: '/tab', tabsOpen: 2 });
      const closed = await r.step('close-tab');
      expect(closed).toMatchObject({ path: '/', tabsClosed: 1 });
      expect(closed.tabsOpen).toBeUndefined();
    });

    it('refuses the step after, when the app leaves in between', async () => {
      await r.step('open', '/later');
      await new Promise((done) => setTimeout(done, 3_500));
      const typed = await r.step('type', 'meant for the app');
      expect(typed.error).toMatch(/^Since the last step the app tried to leave for localhost/);
      expect(typed.error).toContain('this step wasn’t done');
      expect(typed).toMatchObject({ path: '/later' });
      expect((await r.step('look')).error).toBeUndefined();
    });

    it('touches nothing while the page in front isn’t the app’s', async () => {
      await r.step('open', '/broken');
      for (const input of [
        ['tap', '100', '100'],
        ['type', 'x'],
        ['key', 'Enter'],
        ['drag', '100', '100', '200', '200'],
      ]) {
        expect((await r.step(...input)).error).toMatch(/^The page in front isn’t the app’s/);
      }
      expect((await r.step('look')).error).toBeUndefined();
      expect(await r.step('open', '/')).toMatchObject({ path: '/' });
    });

    it('counts none of the refused steps as the person’s', async () => {
      await r.step('finish');
      const file = join(runDir(r.run), 'summary.json');
      const summary = JSON.parse(readFileSync(file, 'utf8'));
      // Eight tries at leaving, one close-tab with nothing to close, one step after a try in between, a
      // page that didn't load and four steps on it.
      expect(summary.commandsRefused).toBe(15);
      expect(summary.userInputs.byKind).toEqual({ tap: 3, type: 1, open: 3, 'close-tab': 1 });
    });
  });

  it('presses twice as far apart as it says', async () => {
    const r = await start('twice', '--viewport', 'phone');
    const { x, y } = await r.find('Taps');
    const at = [`${x}`, `${y}`];
    const heard = async () => {
      const [, ms, doubles] = /(\d+) ms after the last, (\d+) double/.exec(
        (await r.find('after the last')).name,
      ) as RegExpExecArray;
      return { ms: Number(ms), doubles: Number(doubles) };
    };
    for (const [gap, doubles] of [
      [130, 1],
      [220, 2],
      // Too slow for a double tap: Chrome hears two taps.
      [900, 2],
    ] as const) {
      const said = await r.step('doubletap', ...at, ...(gap === 130 ? [] : ['--gap', `${gap}`]));
      const page = await heard();
      // Steps here follow each other faster than a shell sends them: a third tap of the same run.
      await r.step('wait', '700');
      // The page's own count, whatever a busy machine made of the gap that was asked for.
      expect(Math.abs((said.pressesApartMs as number) - page.ms)).toBeLessThanOrEqual(1);
      expect(Math.abs(page.ms - gap)).toBeLessThan(150);
      expect(page.doubles).toBe(doubles);
    }
    for (const gap of ['20', '40000', 'soon']) {
      expect((await r.step('doubletap', ...at, '--gap', gap)).error).toMatch(/--gap/);
    }
    const said = readFileSync(join(runDir(r.run), 'actions.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { kind: string; pressesApartMs?: number })
      .filter(({ kind }) => kind === 'doubletap');
    expect(said[1]?.pressesApartMs).toBeGreaterThan(70);
  });

  it('clicks what the picture shows after a wheel turn past the end', async () => {
    const r = await start('still', '--viewport', 'desktop');
    await r.step('open', '/still');
    // The pointer is where the wheel will turn, so that the picture has nothing else to change for.
    const before = await r.step('hover', '150', '600');
    const bytes = (said: Said) => readFileSync(said.shot as string);
    for (let i = 0; i < 3; i++) {
      const after = await r.step('scroll', '150', '600', '900');
      // The page can't scroll, so the picture may not have moved.
      expect(bytes(after).equals(bytes(before))).toBe(true);
    }
    expect((await r.step('tap', '100', '410')).path).toBe('/still#20');
  });

  it('tells when the app asks where the device is', async () => {
    const r = await start('where', '--viewport', 'phone', '--geo', 'prompt');
    expect(r.first.askedForLocation).toBeUndefined();
    expect((await r.step('look')).askedForLocation).toBeUndefined();
    expect((await r.press('Where am I')).askedForLocation).toMatch(/^the app asked/);
    await r.find('Refused');
    expect((await r.step('look')).askedForLocation).toBeUndefined();
  });

  it('answers a place that was given, and refuses where none was', async () => {
    const given = await start('given', '--viewport', 'phone', '--geo', '44.53,-73.21');
    expect((await given.press('Where am I')).askedForLocation).toBeUndefined();
    await given.find('44.53, -73.21');
    const none = await start('none', '--viewport', 'phone');
    expect((await none.press('Where am I')).askedForLocation).toBeUndefined();
    await none.find('Refused');
  });
});
