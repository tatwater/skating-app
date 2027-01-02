/**
 * Story tests' real pointer, on the Node side of the Vitest browser runner (registered in
 * `vitest.config.ts`, called from `storybook.setup.ts`).
 *
 * Why it exists: a story renders with no padding under the runner, so its first control sits at the
 * page's (0, 0), right where Playwright's mouse starts. Chromium on Linux applies `:hover` (and
 * fires `pointerenter`) for an element that appears under a still cursor, so on CI a story's
 * first control rendered hovered, while on macOS it didn't. Storybook's Vitest addon has the same
 * reset, but it puts its setup file on the root config, which never reaches this project.
 */
/**
 * The part of Vitest's command context this uses, typed here rather than imported: importing
 * `vitest/node`'s types into the app's program reorders `@vitest/browser`'s jest-dom matchers
 * ahead of `@testing-library/jest-dom`'s and breaks `toHaveTextContent(/…/)` across the tests.
 */
type CdpSession = {
  send: (
    method: 'Emulation.setTouchEmulationEnabled',
    params: { enabled: boolean; maxTouchPoints: number },
  ) => Promise<unknown>;
} & {
  send: (
    method: 'Input.dispatchTouchEvent',
    params: {
      type: 'touchStart' | 'touchMove' | 'touchEnd';
      touchPoints: { x: number; y: number }[];
      timestamp?: number;
    },
  ) => Promise<unknown>;
} & {
  send: (
    method: 'Input.dispatchMouseEvent',
    params: {
      type: 'mousePressed' | 'mouseReleased';
      x: number;
      y: number;
      button: 'left';
      clickCount: number;
      timestamp: number;
    },
  ) => Promise<unknown>;
};
type CommandContext = {
  provider: { name: string };
  frame: () => Promise<{
    frameElement: () => Promise<{
      boundingBox: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
    }>;
  }>;
  page: {
    mouse: {
      move: (x: number, y: number) => Promise<void>;
      wheel: (x: number, y: number) => Promise<void>;
    };
    context: () => { newCDPSession: (page: never) => Promise<CdpSession> };
  };
};

/** `stuck`: something is hovered with the mouse already off the page, which only a fresh visit leaves. */
export const parkPointer = async (ctx: CommandContext, stuck = false): Promise<void> => {
  if (ctx.provider.name !== 'playwright') {
    throw new Error(`parkPointer drives Playwright's mouse; this run uses ${ctx.provider.name}.`);
  }
  if (stuck) await ctx.page.mouse.move(1, 1);
  // Well outside the page: no element is under it, so nothing is hovered.
  await ctx.page.mouse.move(-1000, -1000);
};

/** `x` and `y` are how far across the story's window and down it, 0 to 1; `by` is in px, down. */
export type Wheel = { x: number; y: number; by: number };

/** A real wheel, over a point of the story: the browser picks what it scrolls. */
export const wheel = async (ctx: CommandContext, { x, y, by }: Wheel): Promise<void> => {
  const frame = await (await (await ctx.frame()).frameElement()).boundingBox();
  if (frame === null) throw new Error('The story’s frame isn’t on the page.');
  await ctx.page.mouse.move(frame.x + x * frame.width, frame.y + y * frame.height);
  await ctx.page.mouse.wheel(0, by);
};

/** One session per page: what it emulates lasts only as long as it does. */
const sessions = new WeakMap<object, Promise<CdpSession>>();

/**
 * Makes the page's pointer a finger, or a mouse again: `(pointer: coarse)` and `(hover: none)` match,
 * which no window size does alone. Chromium only, over its own protocol, since Playwright fixes a
 * context's touch when it opens it and Vitest opens this one.
 */
export const touchScreen = async (ctx: CommandContext, on: boolean): Promise<void> => {
  let session = sessions.get(ctx.page);
  if (session === undefined) {
    // Nothing to turn off on a page never turned on.
    if (!on) return;
    session = ctx.page.context().newCDPSession(ctx.page as never);
    sessions.set(ctx.page, session);
  }
  const cdp = await session;
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: on, maxTouchPoints: on ? 5 : 1 });
  if (on) return;
  // What a finger pressed last stays hovered, and a mouse already off the page can't leave it: in, and
  // out again.
  await parkPointer(ctx, true);
};

const sessionOf = (ctx: CommandContext): Promise<CdpSession> => {
  const session = sessions.get(ctx.page);
  if (session === undefined) throw new Error('A finger needs a phone: call phoneScreen() first.');
  return session;
};

/**
 * A finger, on a page `touchScreen` has made a phone: down at the first point, held there for `hold`
 * ms, along the rest over `over` ms, and up. The browser's own input, so what it does with a press
 * (a click after a tap, a scroll it takes for itself) happens.
 *
 * Each touch says when a hand would have made it. The page's answer to one is waited for before the next,
 * and a page that draws slowly answers late: a flick asked for in 60 ms was heard as one of 600, its finger
 * lifted long after it had stopped, which is no flick.
 */
export const finger = async (
  ctx: CommandContext,
  path: readonly { x: number; y: number }[],
  { hold = 0, over = 200 }: { hold?: number; over?: number } = {},
): Promise<void> => {
  const cdp = await sessionOf(ctx);
  // The story's page is a frame of the runner's.
  const box = await (await (await ctx.frame()).frameElement()).boundingBox();
  const at = (p: { x: number; y: number }) => [{ x: p.x + (box?.x ?? 0), y: p.y + (box?.y ?? 0) }];
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const [down, ...rest] = path;
  if (down === undefined) return;
  const start = Date.now();
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ms: number, point?: typeof down) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: point === undefined ? [] : at(point),
      timestamp: (start + ms) / 1000,
    });
  await touch('touchStart', 0, down);
  if (hold > 0) await wait(hold);
  const step = rest.length > 0 ? over / rest.length : 0;
  for (const [i, point] of rest.entries()) {
    await touch('touchMove', hold + i * step, point);
    await wait(step);
  }
  await touch('touchEnd', hold + rest.length * step);
};

/**
 * Two presses in one place, `apart` ms from the first lifting to the second landing, by the mouse or by a
 * finger. Timed here: a story that waits between two calls waits for both of them to come back as well.
 * Nor is the page's answer to the first waited for. A page busy drawing what it opened answers late, and
 * the second would come as late, which a hand's doesn't. Each says when it was made, as a hand's would,
 * since a busy machine can be late to send it: a quarter of a second more, and it's two presses.
 */
export const pressTwice = async (
  ctx: CommandContext,
  at: { x: number; y: number },
  { by, apart, hold = 40 }: { by: 'mouse' | 'finger'; apart: number; hold?: number },
): Promise<void> => {
  const box = await (await (await ctx.frame()).frameElement()).boundingBox();
  const [x, y] = [at.x + (box?.x ?? 0), at.y + (box?.y ?? 0)];
  let cdp: CdpSession;
  if (by === 'finger') cdp = await sessionOf(ctx);
  else {
    cdp = await ctx.page.context().newCDPSession(ctx.page as never);
    await ctx.page.mouse.move(x, y);
  }
  const start = Date.now();
  const sent: Promise<unknown>[] = [];
  for (const nth of [1, 2]) {
    // The second of two this close is a double click to the browser, which counts them.
    const clickCount = nth === 2 && apart + hold < 500 ? 2 : 1;
    for (const down of [true, false]) {
      const ms = (nth - 1) * (hold + apart) + (down ? 0 : hold);
      await new Promise((done) => setTimeout(done, start + ms - Date.now()));
      const timestamp = (start + ms) / 1000;
      sent.push(
        by === 'finger'
          ? cdp.send('Input.dispatchTouchEvent', {
              type: down ? 'touchStart' : 'touchEnd',
              touchPoints: down ? [{ x, y }] : [],
              timestamp,
            })
          : cdp.send('Input.dispatchMouseEvent', {
              type: down ? 'mousePressed' : 'mouseReleased',
              x,
              y,
              button: 'left',
              clickCount,
              timestamp,
            }),
      );
    }
  }
  await Promise.all(sent);
};
