/**
 * Story tests' real finger, on the Node side of the Vitest browser runner (registered in
 * `vitest.config.ts`, reached through `realTouch()` in `storyKit`).
 *
 * Why it exists: setting `scrollTop` moves the box a test names, whether or not a finger would. What
 * a swipe moves is the browser's choice, made from the box under it outward, and a box with nothing
 * to scroll can still take the swipe and keep it. Only a real gesture shows that. Chromium only, over
 * its own protocol: Playwright has no swipe.
 *
 * **The finger's events are sent one by one**, not as `Input.synthesizeScrollGesture`, which reads
 * like the call for this. On CI's Linux that one lands and lifts and never moves in between: no
 * `touchmove`, and nothing scrolls, not even a bare overflow box (Chromium 161, 2026-12-25), while on
 * a Mac it works. Sent one by one, the same drag moves the same boxes the same way on both.
 *
 * Typed here rather than imported, for the reason in `pointer.commands.ts`.
 */
type Box = { x: number; y: number; width: number; height: number };
type TouchPoint = { x: number; y: number };
type CdpSession = {
  send: (
    method: 'Input.dispatchTouchEvent',
    params: { type: 'touchStart' | 'touchMove' | 'touchEnd'; touchPoints: TouchPoint[] },
  ) => Promise<unknown>;
  detach: () => Promise<void>;
};
type CommandContext = {
  provider: { name: string };
  page: { context: () => { newCDPSession: (page: never) => Promise<CdpSession> } };
  frame: () => Promise<{
    frameElement: () => Promise<{ boundingBox: () => Promise<Box | null> }>;
  }>;
};

/** Where the finger lands, as fractions of the story's window, and how far down it drags (px). */
export type Swipe = { x: number; y: number; by: number };

/** The most a finger moves between two events, and how long it takes: a frame. */
const STEP_PX = 30;
const STEP_MS = 16;
/** Held still before it lifts, so it leaves no momentum to run into the next swipe. */
const HOLD_MS = 100;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export const swipe = async (ctx: CommandContext, { x, y, by }: Swipe): Promise<void> => {
  if (ctx.provider.name !== 'playwright') {
    throw new Error(
      `swipe drives Chromium through Playwright; this run uses ${ctx.provider.name}.`,
    );
  }
  // The story is a frame in the runner's page, and the gesture is placed on the page.
  const frame = await (await (await ctx.frame()).frameElement()).boundingBox();
  if (frame === null) throw new Error('The story’s frame isn’t on the page.');
  const cdp = await ctx.page.context().newCDPSession(ctx.page as never);
  const startX = Math.round(frame.x + x * frame.width);
  const startY = Math.round(frame.y + y * frame.height);
  const steps = Math.ceil(Math.abs(by) / STEP_PX);
  try {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y: startY }],
    });
    for (let step = 1; step <= steps; step++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX, y: startY + (by * step) / steps }],
      });
      await wait(STEP_MS);
    }
    await wait(HOLD_MS);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
};
