/**
 * Story tests' real finger, on the Node side of the Vitest browser runner (registered in
 * `vitest.config.ts`, reached through `realTouch()` in `storyKit`).
 *
 * Why it exists: setting `scrollTop` moves the box a test names, whether or not a finger would. What
 * a swipe moves is the browser's choice, made from the box under it outward, and a box with nothing
 * to scroll can still take the swipe and keep it. Only a real gesture shows that. Chromium only, over
 * its own protocol: Playwright has no swipe.
 *
 * Typed here rather than imported, for the reason in `pointer.commands.ts`.
 */
type Box = { x: number; y: number; width: number; height: number };
type CdpSession = {
  send: (
    method: 'Input.synthesizeScrollGesture',
    params: {
      x: number;
      y: number;
      yDistance: number;
      speed: number;
      gestureSourceType: 'touch';
    },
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
  try {
    await cdp.send('Input.synthesizeScrollGesture', {
      x: Math.round(frame.x + x * frame.width),
      y: Math.round(frame.y + y * frame.height),
      yDistance: by,
      speed: 3000,
      gestureSourceType: 'touch',
    });
  } finally {
    await cdp.detach();
  }
};
