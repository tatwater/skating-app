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
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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

/** A JPEG's own width and height, from its frame header. */
function sizeOf(shot: string) {
  const bytes = readFileSync(shot);
  let at = 2;
  while (bytes[at + 1] !== 0xc0 && bytes[at + 1] !== 0xc2) at += 2 + bytes.readUInt16BE(at + 2);
  return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
}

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
  const close = async (run: string) => {
    await lab(run, 'finish').catch(() => {});
    rmSync(runDir(run), { recursive: true, force: true });
  };
  // As each test ends, so that a dozen browsers don't slow the last ones down.
  afterEach(async () => {
    for (const run of open.splice(0)) await close(run);
  });

  describe.each(['desktop', 'phone'])('never leaves the app, on a %s', (viewport) => {
    let r: Run;
    beforeAll(async () => {
      r = await start(`fence-${viewport}`, '--viewport', viewport);
      // This one is for all of these.
      open.splice(0);
      expect(r.first.error).toBeUndefined();
    });
    afterAll(() => close(r.run));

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

  it.each(['phone', 'desktop'])(
    'presses two places as far apart as it says, on a %s',
    async (on) => {
      const r = await start(`taptwo-${on}`, '--viewport', on);
      await r.step('open', '/device');
      const [a, b] = [await r.find('First'), await r.find('Second')];
      const at = [a, b].flatMap(({ x, y }) => [`${x}`, `${y}`]);
      for (const gap of [100, 300, 900]) {
        const said = await r.step('taptwo', ...at, `${gap}`);
        expect(said.error).toBeUndefined();
        const { name } = await r.find('Second');
        const ms = Number(/^Second: (\d+) ms after$/.exec(name)?.[1]);
        expect(Math.abs((said.pressesApartMs as number) - ms)).toBeLessThanOrEqual(1);
        expect(Math.abs(ms - gap)).toBeLessThan(150);
      }
      for (const wrong of [at, [...at, '20'], [...at, 'soon'], ['1', '2', '9999', '2', '300']]) {
        expect((await r.step('taptwo', ...wrong)).error).toMatch(
          /the ms between|The gap is|off the scr/,
        );
      }
    },
  );

  it('loses the signal and brings it back, the open socket’s too', async () => {
    const r = await start('offline', '--viewport', 'phone');
    expect((await r.step('open', '/device')).network).toBeUndefined();
    await r.find('Socket: open');
    await r.press('Say');
    await r.find('Heard: 1');

    expect((await r.step('offline', 'on')).network).toBe('off');
    await r.find('Signal: off');
    await r.find('Socket: closed 1006, state 3');
    // Lost for good, as it would be: not held back and handed over later.
    expect((await r.press('Say')).network).toBe('off');
    expect((await r.press('Ask')).failedRequests).toEqual([
      expect.stringMatching(/^signal cut by the lab, GET /),
    ]);
    await r.find('Ask: failed');

    const back = await r.step('offline', 'off');
    expect(back.network).toBe('on');
    await r.find('Signal: on');
    await r.find('Socket: open');
    await r.press('Say');
    await r.find('Heard: 2');
    expect((await r.press('Ask')).network).toBeUndefined();
    await r.find('Ask: answered');
    for (const word of [[], ['maybe']]) {
      expect((await r.step('offline', ...word)).error).toMatch(/^offline on cuts the network/);
    }
  });

  it('brings a page back that was asked for with no signal, and finishes without one', async () => {
    const r = await start('offline-open', '--viewport', 'desktop');
    await r.step('offline', 'on');
    expect((await r.step('open', '/device')).error).toBeDefined();
    expect((await r.step('offline', 'off')).error).toBeUndefined();
    expect(await r.step('open', '/device')).toMatchObject({ path: '/device' });
    await r.step('offline', 'on');
    expect((await r.step('finish')).error).toBeUndefined();
    const summary = JSON.parse(readFileSync(join(runDir(r.run), 'summary.json'), 'utf8'));
    // Losing the signal is the lab's doing, not the person's, and so is what came of it.
    expect(summary.userInputs.byKind).toEqual({ open: 1 });
    expect(summary.signalOffByTheLab).toEqual([
      { from: 1, to: 2 },
      { from: 5, to: 5 },
    ]);
    expect(summary.consoleErrors).toEqual([]);
    for (const { text } of summary.failedRequests) expect(text).toMatch(/^signal cut by the lab, /);
  });

  it('goes forward again after back, and says when there is nowhere to go', async () => {
    const r = await start('forward', '--viewport', 'phone');
    await r.step('open', '/still');
    expect((await r.step('forward')).error).toMatch(/^There is nothing to go forward to/);
    expect(await r.step('back')).toMatchObject({ path: '/' });
    expect(await r.step('forward')).toMatchObject({ path: '/still' });
    await r.step('finish');
    const summary = JSON.parse(readFileSync(join(runDir(r.run), 'summary.json'), 'utf8'));
    expect(summary.userInputs.byKind).toEqual({ open: 1, back: 1, forward: 1 });
  });

  it('crashes the whole app, and Try again brings it back on the same page', async () => {
    const r = await start('crash', '--viewport', 'phone');
    await r.step('open', '/crash');
    await r.press('Kept');
    await r.press('App: 0');
    for (const signal of ['on', 'off']) {
      if (signal === 'off') await r.step('offline', 'on');
      const said = await r.step('crash');
      expect(said).toMatchObject({
        crashedByTheLab: 'Everything broke',
        crashButtons: ['Try again'],
        consoleErrors: [],
        failedRequests: [],
      });
      expect(said.error).toBeUndefined();
      expect((await r.step('crash')).error).toBe('A crash screen is up already.');
      // What React doesn't draw is as it was, the socket too until the signal went.
      await r.find('Kept: 1');
      await r.find(signal === 'on' ? 'Socket: open' : 'Socket: closed');
      const again = await r.press('Try again');
      expect(again.crashedByTheLab).toBeUndefined();
      expect(again.pageLoadedAgain).toBeUndefined();
      expect(again.consoleErrors).toEqual([]);
      // Drawn anew by the app's own components, which work.
      await r.find('App: 0');
      await r.press('App: 0');
      await r.find('App: 1');
    }
    await r.step('finish');
    const summary = JSON.parse(readFileSync(join(runDir(r.run), 'summary.json'), 'utf8'));
    expect(summary.crashesByTheLab.map((c: { screen: string }) => c.screen)).toEqual([
      'Everything broke',
      'Everything broke',
    ]);
    expect(summary.consoleErrors).toEqual([]);
    expect(summary.userInputs.byKind).toEqual({ open: 1, tap: 6 });
  });

  it('crashes the page alone, and leaves the app around it as it was', async () => {
    const r = await start('crash-page', '--viewport', 'desktop');
    await r.step('open', '/crash');
    await r.press('App: 0');
    await r.press('Page: 0');
    expect(await r.step('crash', 'page')).toMatchObject({ crashedByTheLab: 'The page broke' });
    await r.find('App: 1');
    expect((await r.step('crash', 'page')).error).toBe('A crash screen is up already.');
    await r.press('Try again');
    await r.press('Page: 0');
    await r.find('Page: 1');
    await r.find('App: 1');
  });

  it('says so when no crash screen came up, or there was nothing to crash', async () => {
    const r = await start('crash-none', '--viewport', 'desktop');
    expect((await r.step('crash')).error).toMatch(/isn’t drawn by React/);
    expect((await r.step('crash', 'some')).error).toMatch(/^crash takes the whole app down/);
    await r.step('open', '/crash?silent');
    const said = await r.step('crash');
    expect(said.error).toMatch(/no crash screen of the app’s came up/);
    expect(said.crashedByTheLab).toBe('no crash screen');
  });

  it('blocks one service, its open socket too, and leaves the rest', async () => {
    const r = await start('block', '--viewport', 'phone');
    expect((await r.step('block', 'data', 'on')).error).toMatch(/hasn’t asked the data server/);
    await r.step('open', '/services');
    await r.find('Opened: 1');
    await r.press('Sign-in');
    await r.find('Sign-in: answered');

    const on = await r.step('block', 'data', 'on');
    expect(on).toMatchObject({ blocked: 'data', socketsClosed: 1 });
    await r.find('Socket: closed 1006');
    expect((await r.press('Data')).failedRequests).toEqual([
      expect.stringMatching(/^blocked by the lab, GET data\.localhost:\d+\/tab$/),
    ]);
    await r.find('Data: failed');
    await r.press('Sign-in');
    await r.find('Sign-in: answered');
    await r.press('App');
    await r.find('App: answered');
    await r.find('Signal: on');
    // It has tried again by now, more than once, and a page loaded now gets no further.
    const later = await r.step('wait', '1500');
    expect(later).toMatchObject({ blocked: 'data', consoleErrors: [] });
    await r.find('Opened: 1');
    expect((await r.step('reload')).pageLoadedAgain).toBe(true);
    await r.find('Socket: closed 1006');
    await r.press('Data');
    await r.find('Data: failed');

    expect((await r.step('block', 'data', 'off')).blocked).toBe('nothing');
    await r.step('wait', '1000');
    await r.find('Socket: open');
    expect((await r.press('Data')).blocked).toBeUndefined();
    await r.find('Data: answered');

    await r.step('block', 'signin', 'on');
    expect((await r.step('block', 'data', 'on')).blocked).toBe('data and signin');
    await r.step('block', 'data', 'off');
    await r.press('Sign-in');
    await r.find('Sign-in: failed');
    await r.press('Data');
    await r.find('Data: answered');
    for (const wrong of [[], ['signin'], ['map', 'on'], ['data', 'maybe']]) {
      expect((await r.step('block', ...wrong)).error).toMatch(/^block signin on/);
    }
  });

  it('turns the phone on its side and back, and keeps what was being typed', async () => {
    const r = await start('turn', '--viewport', 'phone');
    await r.step('open', '/device');
    await r.press('A note');
    await r.step('type', 'half');
    const side = await r.step('turn');
    expect(side).toMatchObject({ phone: 'on its side', window: { width: 844, height: 390 } });
    expect(sizeOf(side.shot as string)).toEqual({ width: 844, height: 390 });
    await r.find('landscape-primary 844 by 390, turned 1');
    await r.find('Focus: note');
    await r.step('type', ' a word');
    // Aimed from the picture as it is now.
    expect((await r.step('tap', '600', '380')).error).toBeUndefined();
    const up = await r.step('turn');
    expect(up).toMatchObject({ phone: 'upright', window: { width: 390, height: 844 } });
    await r.find('portrait-primary 390 by 844, turned 2');
    await r.find('A note: half a word');
    expect((await r.step('tap', '600', '380')).error).toContain('390×844');

    const desktop = await start('turn-desktop', '--viewport', 'desktop');
    expect((await desktop.step('turn')).error).toMatch(/^Only a phone is turned/);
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

  it('resizes the window, and clicks what the smaller or larger picture shows', async () => {
    const r = await start('resize', '--viewport', 'desktop');
    await r.step('open', '/still');
    // The rows fill the window's height, so each size has a last row of its own to press.
    for (const [width, height] of [
      [1000, 700],
      [2560, 1600],
      [1440, 900],
    ] as const) {
      const said = await r.step('resize', `${width}`, `${height}`);
      expect(said.error).toBeUndefined();
      expect(said.window).toEqual({ width, height });
      expect(sizeOf(said.shot as string)).toEqual({ width, height });
      const row = Math.min(59, height / 20 - 1);
      expect((await r.step('tap', '100', `${row * 20 + 10}`)).path).toBe(`/still#${row}`);
      expect((await r.step('tap', `${width}`, '10')).error).toContain(`${width}×${height}`);
    }
    for (const size of [['319', '700'], ['1000', '1601'], ['1000.5', '700'], ['1000'], []]) {
      expect((await r.step('resize', ...size)).error).toMatch(/A window is 320 to 2560|a size/);
    }
  });

  it('opens a new tab in the window as it is, and keeps the tabs one size', async () => {
    const r = await start('resize-tabs', '--viewport', 'desktop');
    await r.step('resize', '1000', '1000');
    const tab = await r.press('The app');
    expect(tab).toMatchObject({ path: '/tab', tabsOpen: 2 });
    expect(sizeOf(tab.shot as string)).toEqual({ width: 1000, height: 1000 });
    await r.step('resize', '900', '1100');
    const back = await r.step('close-tab');
    expect(sizeOf(back.shot as string)).toEqual({ width: 900, height: 1100 });
    await r.step('finish');
    const summary = JSON.parse(readFileSync(join(runDir(r.run), 'summary.json'), 'utf8'));
    expect(summary.userInputs.byKind).toEqual({ resize: 2, tap: 1, 'close-tab': 1 });
  });

  it('leaves a phone the size it is', async () => {
    const r = await start('resize-phone', '--viewport', 'phone');
    expect((await r.step('resize', '400', '800')).error).toMatch(/^A phone’s screen has one size/);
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
