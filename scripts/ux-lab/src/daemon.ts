/**
 * One run's browser, and the hands on it. `lab start` launches this detached with the sign-in ticket on
 * its standard input; it holds no key. It then takes one letter at a time from the run's mailbox (`runs.ts`),
 * does what it says, waits for the page to settle, takes a picture, and answers with a line.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Browser, BrowserContext, FileChooser, Page } from 'playwright';
import { type BrowserOrder, open, phoneAgent, SIZE } from './browser';
import { serveControl } from './control';
import { Fence } from './fence';
import { type Gesture, Hands, type Point } from './hands';
import { isBlocked } from './hosts';
import { type Attempt, leftWords, needsTheApp, notTheApp, placeOf } from './outside';
import { redact, shownPath, shownRequest } from './redact';
import {
  answer,
  BASE_URL,
  collect,
  type Letter,
  LIFETIME_MS,
  type RunInfo,
  writeJson,
} from './runs';
import { type StepRecord, type StepTiming, summarize } from './summary';

export interface StartOrder extends BrowserOrder {
  dir: string;
  run: string;
  account: number;
  /** Who is signed in; absent on the lab's own control page, where nobody is. */
  clerkUserId?: string;
  ticket?: string;
}

const SETTLE_CAP_MS = 3_000;
const QUIET_MS = 250;
/** A request older than this (a stream, a hung call) no longer holds a step up. */
const STALE_REQUEST_MS = 5_000;
const TARGET_MIN = 44;
/** A finger that moves less than this is a press to Chrome, not a scroll. */
const SCROLL_MIN = 20;
const STEP_MS = 90_000;
/** What a character may take on a slowed phone: the wait for typing grows with the text. */
const CHARACTER_MS = 200;
/** The longest a hand may be told to hold, move or wait: well inside a step's own limit. */
const LONGEST_MS = 30_000;
/** The most one turn of the wheel or one pinch may do, for the same reason. */
const FARTHEST_PX = 20_000;
const MOST_ZOOM = 64;
/** From one press of a double tap to the next: a quick finger's, unless the step says otherwise. */
const DOUBLE_TAP_MS = 130;
/** Closer than this the first press hasn't lifted yet. */
const LEAST_GAP_MS = 60;
/** Steps that send the page nothing. */
const TOUCHES_NOTHING = new Set(['start', 'look', 'wait', 'close-tab']);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const round = (n: number) => Math.round(n * 10) / 10;

function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    sleep(ms).then(() => {
      throw new Error(`${what} took longer than ${ms / 1000} s`);
    }),
  ]);
}

/** What the page's instruments answer (`instrument.js`). */
interface PageEnd {
  seen: Record<string, { count: number; firstMs: number; worstMs: number }>;
  inputToScreenMs: number | null;
  pressesApartMs: number | null;
  longTasks: number;
  longestTaskMs: number;
}

class Lab {
  private pages: { page: Page; hands: Hands }[] = [];
  private inflight = new Map<unknown, number>();
  private lastNetwork = Date.now();
  private errors: string[] = [];
  private failed: string[] = [];
  private notes: Record<string, unknown> = {};
  private armedFiles: string[] | null = null;
  private picker: FileChooser | null = null;
  private dialogAnswer: 'accept' | 'dismiss' = 'dismiss';
  private steps: StepRecord[] = [];
  /** The step whose input is still being sent. It outlives its own answer when the page hangs. */
  private going: string | null = null;
  /** Askings that press nothing and aren't steps. */
  private looked = { snapshot: 0, targets: 0 };
  private startedAt = Date.now();
  private fence: Fence;
  /** Whether the app has yet to ask where the device is, in a run started with `--geo prompt`. */
  private unasked: boolean;

  constructor(
    private order: StartOrder,
    private browser: Browser,
    private context: BrowserContext,
    private home: string,
  ) {
    this.fence = new Fence(context, home, (page) => this.attach(page));
    this.unasked = order.geo === 'prompt';
  }

  private get phone() {
    return this.order.viewport === 'phone';
  }

  private get now() {
    const top = this.pages.at(-1);
    if (!top) throw new Error('No page is open.');
    return top;
  }

  async attach(page: Page): Promise<void> {
    const cdp = await this.context.newCDPSession(page);
    const hands = new Hands(page, cdp, this.phone, SIZE[this.order.viewport]);
    this.pages.push({ page, hands });
    page.on('close', () => {
      this.pages = this.pages.filter((p) => p.page !== page);
    });
    if (this.phone) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const major = this.browser.version().split('.')[0] ?? '140';
      const brands = [
        { brand: 'Chromium', version: major },
        { brand: 'Google Chrome', version: major },
        { brand: 'Not)A;Brand', version: '24' },
      ];
      await cdp.send('Emulation.setUserAgentOverride', {
        userAgent: phoneAgent(major),
        platform: 'Linux armv81',
        userAgentMetadata: {
          brands,
          platform: 'Android',
          platformVersion: '16.0.0',
          architecture: '',
          model: 'Pixel 9',
          mobile: true,
        },
      });
    }
    const settledRequest = (r: unknown) => {
      if (this.inflight.delete(r)) this.lastNetwork = Date.now();
    };
    page.on('request', (r) => {
      if (isBlocked(r.url()) || r.url().startsWith('data:') || r.url().startsWith('blob:')) return;
      this.inflight.set(r, Date.now());
      this.lastNetwork = Date.now();
    });
    // The app's data comes over a socket: a message either way is the network at work.
    page.on('websocket', (socket) => {
      const heard = () => {
        this.lastNetwork = Date.now();
      };
      socket.on('framesent', heard);
      socket.on('framereceived', heard);
    });
    page.on('requestfinished', settledRequest);
    page.on('requestfailed', (r) => {
      settledRequest(r);
      const why = r.failure()?.errorText ?? 'failed';
      // The app calling its own request off (a tile panned past) is not a failure.
      if (isBlocked(r.url()) || why === 'net::ERR_ABORTED') return;
      this.failed.push(`${why} ${r.method()} ${shownRequest(r.url())}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400 && !isBlocked(r.url())) {
        this.failed.push(`${r.status()} ${r.request().method()} ${shownRequest(r.url())}`);
      }
    });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      // Said already as a failed request, or a policy that blocks nothing.
      if (/^Failed to load resource/.test(text) || /report-only|\[Report Only\]/i.test(text))
        return;
      if (isBlocked(m.location().url)) return;
      this.errors.push(redact(text).slice(0, 300));
    });
    page.on('pageerror', (e) => this.errors.push(redact(`uncaught: ${e.message}`).slice(0, 300)));
    page.on('filechooser', (chooser) => {
      if (this.armedFiles) {
        const files = this.armedFiles;
        this.armedFiles = null;
        void this.fill(chooser, files);
      } else {
        this.picker = chooser;
        this.notes.filePicker = `open, takes ${chooser.isMultiple() ? 'several files' : 'one file'}: use files`;
      }
    });
    page.on('dialog', (d) => {
      const yes = d.type() === 'alert' || this.dialogAnswer === 'accept';
      this.notes.dialog = {
        type: d.type(),
        says: d.message(),
        answered: yes ? 'accept' : 'dismiss',
      };
      void (yes ? d.accept() : d.dismiss()).catch(() => {});
    });
  }

  private async fill(chooser: FileChooser, files: string[]) {
    try {
      await chooser.setFiles(chooser.isMultiple() ? files : files.slice(0, 1));
      this.notes.filesChosen = chooser.isMultiple() ? files.length : 1;
    } catch (err) {
      this.notes.filesRefused = (err as Error).message.slice(0, 200);
    }
  }

  /** Links to other programs, which the page itself stopped (`instrument.js`). */
  private async stoppedLinks(): Promise<Attempt[]> {
    const were = (await Promise.race([
      this.now.page.evaluate('window.__uxlab?.stopped() ?? []').catch(() => []),
      sleep(3_000).then(() => []),
    ])) as string[];
    return were.map((protocol) => ({ to: `another program (${protocol})`, did: 'stopped' }));
  }

  /** The permission stops being unasked the first time the app asks: Chrome has answered no by then. */
  private async noticeAsking(): Promise<void> {
    if (!this.unasked) return;
    const state = await Promise.race([
      this.now.page
        .evaluate("navigator.permissions.query({ name: 'geolocation' }).then((p) => p.state)")
        .catch(() => 'prompt'),
      sleep(3_000).then(() => 'prompt'),
    ]);
    if (state === 'prompt') return;
    this.unasked = false;
    this.notes.askedForLocation = 'the app asked where the device is, and was answered no';
  }

  /** Two frames, then nothing on the network and nothing sliding, for a moment; at most `cap`. */
  private async settle(cap = SETTLE_CAP_MS): Promise<{ settled: boolean; settleMs: number }> {
    const from = Date.now();
    const evaluate = async <T>(code: string, otherwise: T): Promise<T> =>
      Promise.race([
        this.now.page.evaluate(code).catch(() => otherwise) as Promise<T>,
        sleep(Math.max(50, cap - (Date.now() - from))).then(() => otherwise),
      ]);
    await evaluate('window.__uxlab?.twoFrames()', null);
    let still = Date.now();
    while (Date.now() - from < cap) {
      const now = Date.now();
      const busy = [...this.inflight.values()].some((at) => now - at < STALE_REQUEST_MS);
      const moving = await evaluate('window.__uxlab?.moving() ?? 1', 1);
      if (busy || moving > 0) still = Date.now();
      else if (now - Math.max(still, this.lastNetwork) >= QUIET_MS) {
        return { settled: true, settleMs: now - from };
      }
      await sleep(50);
    }
    return { settled: false, settleMs: Date.now() - from };
  }

  async shoot(name: string): Promise<string> {
    const path = join(this.order.dir, 'shots', `${name}.jpg`);
    await within(
      20_000,
      'The screenshot',
      this.now.page.screenshot({
        path,
        type: 'jpeg',
        quality: 70,
        scale: 'css',
        animations: 'allow',
        caret: 'initial',
      }),
    );
    return path;
  }

  // ── Commands ───────────────────────────────────────────────────────────────────────────────────

  /** Does the thing. Answers the event whose paint the step is timed by, and the gesture if it moved. */
  private async act(
    kind: string,
    args: string[],
    cwd: string,
  ): Promise<{ by?: string[]; worst?: boolean; gesture?: Gesture }> {
    const { page, hands } = this.now;
    const { width, height } = SIZE[this.order.viewport];
    const flag = (name: string, otherwise: number) => {
      const i = args.indexOf(`--${name}`);
      if (i === -1) return otherwise;
      const n = Number(args[i + 1]);
      if (!Number.isFinite(n)) throw new Error(`--${name} takes a number.`);
      args.splice(i, 2);
      return n;
    };
    const span = (name: string, otherwise: number) => {
      const ms = flag(name, otherwise);
      if (ms < 0 || ms > LONGEST_MS) throw new Error(`--${name} is 0 to ${LONGEST_MS} ms.`);
      return ms;
    };
    const num = (i: number, what: string, otherwise?: number): number => {
      const n = args[i] === undefined ? otherwise : Number(args[i]);
      if (n === undefined || !Number.isFinite(n)) throw new Error(`${kind} needs ${what}.`);
      return n;
    };
    const point = (i: number): Point => {
      const x = num(i, 'a point: x y');
      const y = num(i + 1, 'a point: x y');
      if (x < 0 || y < 0 || x >= width || y >= height) {
        throw new Error(`${x},${y} is off the screen, which is ${width}×${height}.`);
      }
      return [x, y];
    };

    const paths = (given: string[]): string[] => {
      const files = given.map((f) => resolve(cwd, f));
      const missing = files.find((f) => !existsSync(f));
      if (files.length === 0) throw new Error(`${kind} needs one path or more.`);
      if (missing) throw new Error(`No file at ${missing}`);
      return files;
    };

    switch (kind) {
      case 'start':
      case 'look':
        return {};
      case 'tap':
      case 'click': {
        await hands.press(point(0), 60);
        return { by: ['click', 'pointerup', 'pointerdown'] };
      }
      case 'doubletap':
      case 'doubleclick': {
        const gap = span('gap', DOUBLE_TAP_MS);
        if (gap < LEAST_GAP_MS) throw new Error(`--gap is ${LEAST_GAP_MS} to ${LONGEST_MS} ms.`);
        this.notes.pressesApartMs = await hands.twice(point(0), gap);
        return { by: ['dblclick', 'click', 'pointerup'] };
      }
      case 'longpress': {
        const ms = span('ms', 900);
        await hands.longpress(point(0), ms);
        return { by: ['contextmenu', 'pointerup', 'pointerdown'] };
      }
      case 'rightclick': {
        if (this.phone) throw new Error('A finger has one button. Use longpress.');
        const [x, y] = point(0);
        await page.mouse.click(x, y, { button: 'right' });
        return { by: ['contextmenu', 'pointerup'] };
      }
      case 'hover': {
        if (this.phone) throw new Error('A finger can’t hover. hover is for desktop.');
        await hands.hover(point(0));
        return { by: ['mousemove', 'pointermove'] };
      }
      case 'drag': {
        const hold = span('hold', 0);
        const ms = span('ms', 500);
        const gesture = await hands.drag(point(0), point(2), ms, hold);
        return { by: ['touchmove', 'mousemove', 'pointermove'], gesture };
      }
      case 'swipe': {
        const gesture = await hands.swipe(point(0), point(2), span('ms', 160));
        return { by: ['touchmove', 'mousemove', 'pointermove'], gesture };
      }
      case 'scroll': {
        const [x, y] = point(0);
        const dy = num(2, 'how far down: x y dy', undefined);
        const dx = num(3, 'dx', 0);
        if (Math.max(Math.abs(dy), Math.abs(dx)) > FARTHEST_PX) {
          throw new Error(`One scroll goes ${FARTHEST_PX} px at most.`);
        }
        if (!this.phone) {
          const ticks = Math.max(1, Math.round(Math.max(Math.abs(dy), Math.abs(dx)) / 100));
          return { by: ['wheel'], gesture: await hands.wheel([x, y], dx, dy, ticks) };
        }
        // The finger goes the other way, and stops at the glass's edge.
        const tx = Math.min(width - 2, Math.max(2, x - dx));
        const ty = Math.min(height - 2, Math.max(2, y - dy));
        if (tx !== x - dx || ty !== y - dy) this.notes.fingerReached = { dy: y - ty, dx: x - tx };
        const far = Math.hypot(tx - x, ty - y);
        if (far < SCROLL_MIN) {
          throw new Error(
            `A finger can move only ${Math.round(far)} px that way from there, which would be a tap. Start farther from the edge.`,
          );
        }
        const gesture = await hands.drag(
          [x, y],
          [tx, ty],
          Math.max(200, Math.min(600, far)),
          0,
          80,
        );
        return { by: ['touchmove'], gesture };
      }
      case 'zoom': {
        const at = point(0);
        const factor = num(2, 'a factor: 2 is closer, 0.5 is farther');
        if (factor <= 0 || factor === 1) throw new Error('The factor is above 0 and not 1.');
        if (Math.max(factor, 1 / factor) > MOST_ZOOM) {
          throw new Error(`One zoom is ${MOST_ZOOM} times at most, closer or farther.`);
        }
        if (this.phone) {
          const { together, ...gesture } = await hands.pinch(at, factor);
          if (!together) this.notes.fingers = 'one of them was off the thing you pinched';
          return { by: ['touchmove'], gesture };
        }
        // Measured on the app: about 650 px of travel to a zoom level, which doubles the scale.
        const dy = -Math.log2(factor) * 650;
        const ticks = Math.max(2, Math.round(Math.abs(dy) / 100));
        return { by: ['wheel'], gesture: await hands.wheel(at, 0, dy, ticks) };
      }
      case 'type': {
        const text = args.join(' ');
        if (text === '') throw new Error('type needs the text.');
        await page.keyboard.type(text, { delay: 30 });
        return { by: ['keydown'], worst: true };
      }
      case 'key': {
        const chord = args[0];
        if (!chord) throw new Error('key needs a key, such as Enter, Escape or Meta+K.');
        await page.keyboard.press(chord);
        return { by: ['keydown'] };
      }
      case 'drop': {
        if (this.phone) throw new Error('Nothing is dragged onto a phone. drop is for desktop.');
        const at = point(0);
        const files = paths(args.slice(2));
        const taken = await hands.drop(at, files);
        if (taken) this.notes.filesDropped = files.length;
        else this.notes.dropRefused = 'nothing at that point takes a file';
        return { by: ['drop'] };
      }
      case 'files': {
        const files = paths(args);
        if (this.picker) {
          const chooser = this.picker;
          this.picker = null;
          await this.fill(chooser, files);
        } else {
          this.armedFiles = files;
          this.notes.files = 'ready for the next file picker';
        }
        return {};
      }
      case 'dialogs': {
        const how = args[0];
        if (how !== 'accept' && how !== 'dismiss')
          throw new Error('dialogs takes accept or dismiss.');
        this.dialogAnswer = how;
        return {};
      }
      case 'back': {
        if (this.pages.length > 1 && (await page.evaluate('history.length')) === 1) {
          // A tab the app opened: a phone's Back closes it.
          await page.close();
          return {};
        }
        await page.goBack({ waitUntil: 'commit', timeout: 5_000 }).catch(() => null);
        return { by: ['popstate'] };
      }
      case 'reload':
        await page.reload({ waitUntil: 'load', timeout: 30_000 });
        return {};
      case 'open': {
        const path = args[0] ?? '';
        if (!path.startsWith('/') || path.startsWith('//'))
          throw new Error('open takes a path: /…');
        await page.goto(`${this.home}${path}`, { waitUntil: 'load', timeout: 30_000 });
        return {};
      }
      case 'close-tab': {
        const [first, ...others] = this.context.pages();
        if (!first || others.length === 0) {
          throw new Error('No other tab is open. This is the app’s own page.');
        }
        await within(10_000, 'Closing it', Promise.all(others.map((p) => p.close())));
        this.pages = this.pages.filter((p) => p.page === first);
        this.notes.tabsClosed = others.length;
        return {};
      }
      case 'wait': {
        await sleep(Math.min(LONGEST_MS, Math.max(0, num(0, 'a number of ms'))));
        return {};
      }
      default:
        throw new Error(`There is no ${kind}. Run lab help.`);
    }
  }

  /**
   * A step that ran out of time may still have input on its way: a finger to lift, letters to type.
   * Nothing else touches the page until that has ended, or it would land in the middle of the next step.
   */
  private async alone(...[kind, args, cwd]: Parameters<Lab['act']>): ReturnType<Lab['act']> {
    if (TOUCHES_NOTHING.has(kind)) return this.act(kind, args, cwd);
    if (this.going !== null) {
      throw new Error(
        `The ${this.going} before this is still going. look until it ends, or finish.`,
      );
    }
    this.going = kind;
    try {
      return await this.act(kind, args, cwd);
    } finally {
      this.going = null;
    }
  }

  async step(kind: string, given: string[], cwd: string, cap?: number): Promise<object> {
    const args = [...given];
    this.notes = {};
    // Whatever opened since the last step is dealt with before this one touches anything.
    await this.fence.quiet();
    const since = this.fence.taken();
    const { page } = this.now;
    await within(10_000, 'The page', page.evaluate('window.__uxlab?.begin()')).catch(() => {});
    let done: Awaited<ReturnType<Lab['act']>> = {};
    let error: string | undefined;
    try {
      if (needsTheApp(kind)) {
        if (since.length > 0) throw new Error(leftWords(since, 'since'));
        if (placeOf(page.url(), this.home) !== 'app') {
          throw new Error(notTheApp(page.url(), this.home, this.pages.length));
        }
      }
      const typed = kind === 'type' ? args.join(' ').length : 0;
      done = await within(STEP_MS + typed * CHARACTER_MS, kind, this.alone(kind, args, cwd));
    } catch (err) {
      error = redact((err as Error).message.split('\n')[0] ?? '').slice(0, 300);
    }
    let { settled, settleMs } = await this.settle(cap);
    await this.fence.quiet();
    const left: Attempt[] = [...this.fence.taken(), ...(await this.stoppedLinks())];
    if (left.length > 0) {
      // Its own complaint, a page that didn't load, is only what this did to it.
      if (kind !== 'start') error = leftWords(left, 'now');
      ({ settled, settleMs } = await this.settle(cap));
    }
    if (left.length + since.length > 0) {
      this.notes.leftApp = [...new Set([...since, ...left].map((a) => a.to))];
    }
    await this.noticeAsking();
    this.failed.push(...this.fence.framesRefused());
    const end = (await Promise.race([
      this.now.page.evaluate('window.__uxlab?.end()').catch(() => null),
      sleep(3_000).then(() => null),
    ])) as PageEnd | null;

    // As the page heard them, which is what it judges by. The first can take the page away, and then
    // what was sent stands.
    if (this.notes.pressesApartMs !== undefined && typeof end?.pressesApartMs === 'number') {
      this.notes.pressesApartMs = Math.round(end.pressesApartMs);
    }
    let timing: StepTiming | null = null;
    if (end) {
      const hit = done.by?.map((type) => end.seen[type]).find((e) => e !== undefined);
      timing = {
        inputToPaintMs: hit ? round(done.worst ? hit.worstMs : hit.firstMs) : null,
        // A held press's figure would hold the holding.
        inputToScreenMs: kind === 'longpress' ? null : end.inputToScreenMs,
        longTasks: end.longTasks,
        longestTaskMs: Math.round(end.longestTaskMs),
        ...(done.gesture
          ? {
              frames: done.gesture.frames,
              gestureMs: Math.round(done.gesture.gestureMs),
              worstFrameGapMs: round(done.gesture.worstFrameGapMs),
            }
          : {}),
      };
    }

    const n = this.steps.length;
    const shot = await this.shoot(String(n).padStart(3, '0')).catch((err: Error) => {
      error ??= redact(err.message).slice(0, 200);
      return null;
    });
    const record: StepRecord = {
      step: n,
      at: new Date().toISOString(),
      kind,
      args: given.map(redact),
      shot,
      path: shownPath(this.now.page.url()),
      settled,
      settleMs,
      timing,
      consoleErrors: [...new Set(this.errors.splice(0))],
      failedRequests: [...new Set(this.failed.splice(0))],
      ...(error !== undefined ? { error } : {}),
    };
    this.steps.push(record);
    appendFileSync(
      join(this.order.dir, 'actions.jsonl'),
      `${JSON.stringify({ ...record, ...this.notes })}\n`,
    );
    const scale = await Promise.race([
      this.now.page.evaluate('window.__uxlab?.pageScale() ?? 1').catch(() => 1),
      sleep(3_000).then(() => 1),
    ]);
    return {
      run: this.order.run,
      step: n,
      shot,
      path: record.path,
      ...(error !== undefined ? { error } : {}),
      consoleErrors: record.consoleErrors,
      failedRequests: record.failedRequests,
      timing,
      ...(settled ? {} : { settled: false }),
      ...(scale === 1 ? {} : { pageMagnified: scale }),
      ...(this.pages.length > 1 ? { tabsOpen: this.pages.length } : {}),
      ...this.notes,
    };
  }

  async snapshot(): Promise<object> {
    const file = join(
      this.order.dir,
      'snapshots',
      `${String(this.steps.length - 1).padStart(3, '0')}.yml`,
    );
    mkdirSync(join(this.order.dir, 'snapshots'), { recursive: true });
    writeFileSync(file, redact(await this.now.page.locator('body').ariaSnapshot()));
    return { run: this.order.run, snapshot: file, path: shownPath(this.now.page.url()) };
  }

  async targets(): Promise<object> {
    const found = (await this.now.page.evaluate(`window.__uxlab.smallTargets(${TARGET_MIN})`)) as {
      checked: number;
      small: unknown[];
    };
    return {
      run: this.order.run,
      path: shownPath(this.now.page.url()),
      minimum: TARGET_MIN,
      ...found,
    };
  }

  async finish(ended: string): Promise<object> {
    const { run, account, viewport, dir } = this.order;
    const summary = summarize(
      this.steps,
      { run, account, viewport, startedAt: this.startedAt, endedAt: Date.now() },
      ended,
      this.looked,
    );
    await within(10_000, 'Closing', this.browser.close()).catch(() => {});
    const file = join(dir, 'summary.json');
    writeJson(file, summary);
    const { steps, userInputs, wallSeconds } = summary;
    return { finished: run, summary: file, userInputs: userInputs.total, steps, wallSeconds };
  }

  async signIn(): Promise<object> {
    const page = await this.context.newPage();
    await this.attach(page);
    // Any later page is one the app opened: it goes on top, as a new tab does, if it is the app's own.
    await this.fence.around(page);
    if (this.order.clerkUserId === undefined) {
      await page.goto(this.home, { waitUntil: 'load', timeout: 30_000 });
      return this.step('start', [], '/', 15_000);
    }
    const ticket = encodeURIComponent(this.order.ticket ?? '');
    try {
      await page.goto(`${this.home}/sign-in?__clerk_ticket=${ticket}`, {
        waitUntil: 'load',
        timeout: 60_000,
      });
      this.order.ticket = '';
      // Back in the app, and past its form: Clerk's hop is neither.
      await page.waitForURL(
        (u) => placeOf(u.href, this.home) === 'app' && !u.pathname.startsWith('/sign-in'),
        { timeout: 60_000 },
      );
    } catch (err) {
      // Said plainly if it was the fence: signing in goes through Clerk's host, and that could change.
      const [left] = this.fence.taken();
      throw left ? new Error(`Signing in went to ${left.to}, which the lab doesn’t allow.`) : err;
    }
    if (new URL(page.url()).pathname === '/') {
      // The front page draws its map before a skater would touch it.
      await page.waitForSelector('canvas', { timeout: 30_000 }).catch(() => {});
    }
    const who = await page.evaluate('window.Clerk?.user?.id ?? null');
    if (who !== this.order.clerkUserId) throw new Error('Signed in as someone else, or no one.');
    // Signing in by ticket is the lab's doing, not the tester's: its page's complaints aren't theirs.
    this.errors = [];
    this.failed = [];
    this.fence.taken();
    this.fence.framesRefused();
    this.startedAt = Date.now();
    return this.step('start', [], '/', 15_000);
  }

  async serve(): Promise<void> {
    const { dir } = this.order;
    const until = Date.now() + LIFETIME_MS;
    while (this.browser.isConnected()) {
      if (Date.now() > until) {
        await this.finish('it ran out of time');
        return;
      }
      for (const letter of collect(dir)) {
        const value = await this.handle(letter).catch((err: Error) => ({
          error: redact(err.message.split('\n')[0] ?? '').slice(0, 300),
        }));
        answer(dir, letter, value);
        if (letter.args[0] === 'finish') return;
      }
      await sleep(20);
    }
    await this.finish('the browser went away');
  }

  private async handle(letter: Letter): Promise<object> {
    const [kind = '', ...args] = letter.args;
    if (kind === 'finish') return this.finish('finished');
    if (kind === 'snapshot' || kind === 'targets') {
      this.looked[kind] += 1;
      return within(30_000, kind, kind === 'snapshot' ? this.snapshot() : this.targets());
    }
    return this.step(kind, args, letter.cwd);
  }
}

async function main() {
  const order = JSON.parse(readFileSync(0, 'utf8')) as StartOrder;
  mkdirSync(join(order.dir, 'shots'), { recursive: true });
  const info: RunInfo = {
    run: order.run,
    account: order.account,
    viewport: order.viewport,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  };
  writeJson(join(order.dir, 'run.json'), info);
  const { browser, context } = await open(order);
  try {
    const home = order.clerkUserId === undefined ? await serveControl() : BASE_URL;
    const lab = new Lab(order, browser, context, home);
    const first = await lab.signIn();
    writeJson(join(order.dir, 'ready.json'), first);
    await lab.serve();
  } catch (err) {
    const error = redact((err as Error).message).slice(0, 400);
    writeJson(join(order.dir, 'ready.json'), { error });
    writeJson(join(order.dir, 'summary.json'), {
      run: order.run,
      ended: 'it never started',
      error,
    });
    await browser.close().catch(() => {});
    process.exitCode = 1;
  }
}

await main();
process.exit();
