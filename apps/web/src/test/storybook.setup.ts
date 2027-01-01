import { configure } from 'storybook/test';
import { afterEach, beforeEach } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';

import type {
  RealFinger,
  RealKeyboard,
  RealPair,
  RealPointer,
  RealScreen,
  RealTouch,
} from '../components/kit/storyKit';
import type { Wheel } from './pointer.commands';
import type { Swipe } from './swipe.commands';

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** Move the real pointer off the page (`pointer.commands.ts`). */
    parkPointer: (stuck?: boolean) => Promise<void>;
    /** Turn the real wheel over a point of the story (`pointer.commands.ts`). */
    wheel: (gesture: Wheel) => Promise<void>;
    /** Drag a real finger across the story (`swipe.commands.ts`). */
    swipe: (gesture: Swipe) => Promise<void>;
    /** Make the page's pointer a finger, or a mouse again (`pointer.commands.ts`). */
    touchScreen: (on: boolean) => Promise<void>;
    /** A finger's press, along a path (`pointer.commands.ts`). */
    finger: RealFinger;
    /** Two presses in one place, timed (`pointer.commands.ts`). */
    pressTwice: RealPair;
  }
}

/**
 * A play function's `findBy*` and `waitFor` wait 5 s, not Testing Library's 1 s: the CI runner is
 * frame-starved, and a fade, an opening focus or a cold image has outrun 1 s there while settling
 * in a frame or two locally. Only a wait that would pass gets longer; one that never passes still
 * fails, inside the 20 s test cap (`vitest.config.ts`).
 */
configure({ asyncUtilTimeout: 5_000 });

/**
 * Story tests (the `storybook` project) start with the real pointer off the page. See
 * `pointer.commands.ts` for why: without this, Linux Chromium renders a story's first control
 * hovered, because Playwright's mouse rests at (0, 0) where that control sits.
 */
beforeEach(async () => {
  await commands.parkPointer();
  // After a touch story the page can still be turning back into a mouse's when the pointer is parked,
  // and what the finger pressed stays hovered: every story left in the file failed on it once on CI.
  for (let tries = 0; tries < 10 && document.querySelector(':hover') !== null; tries++) {
    await new Promise((done) => setTimeout(done, 50));
    await commands.parkPointer(true);
  }
  // A park that didn't take fails here, by name, not as a stray hover color three files later.
  const hovered = document.querySelector(':hover');
  if (hovered !== null) {
    throw new Error(`The pointer is still over <${hovered.localName}> after parking it.`);
  }
});

/**
 * The real pointer, for the few stories that test CSS `:hover` itself. (`storybook/test`'s
 * `userEvent.hover` dispatches events, which never match `:hover`.) Stories reach it through
 * `realPointer()` in `storyKit`, so no story file imports Vitest.
 */
const pointer: RealPointer = {
  hover: (el) => userEvent.hover(el),
  press: (el) => userEvent.click(el),
  park: () => commands.parkPointer(),
  wheel: ({ x, y }, by) =>
    commands.wheel({ x: x / window.innerWidth, y: y / window.innerHeight, by }),
};
globalThis.__kitRealPointer = pointer;

/** The real keyboard, for the few stories that hold a key (`realKeyboard()` in `storyKit`). */
const keyboard: RealKeyboard = {
  press: async (keys) => {
    await userEvent.keyboard(keys);
  },
};
globalThis.__kitRealKeyboard = keyboard;

/** The real finger, for the few stories that test what a swipe moves (`realTouch()` in `storyKit`). */
const touch: RealTouch = {
  swipe: async (el, by) => {
    const { left, width } = el.getBoundingClientRect();
    const x = left + width / 2;
    // The lowest point of `el` a finger could land on: on screen, and nothing drawn over it.
    let y = window.innerHeight - 1;
    while (y > 0 && !el.contains(document.elementFromPoint(x, y))) y -= 4;
    if (y <= 0) throw new Error(`No part of <${el.localName}> is on screen to swipe.`);
    // A finger the page never felt move is this harness failing, not the page: said here, by name,
    // before a story reads it as a box that wouldn't scroll.
    let moves = 0;
    const onMove = () => {
      moves += 1;
    };
    window.addEventListener('touchmove', onMove, { capture: true, passive: true });
    try {
      await commands.swipe({ x: x / window.innerWidth, y: y / window.innerHeight, by });
    } finally {
      window.removeEventListener('touchmove', onMove, { capture: true });
    }
    if (moves === 0) {
      throw new Error(
        'The swipe never reached the page: it heard no touchmove. The harness failed.',
      );
    }
  },
};
globalThis.__kitRealTouch = touch;

/** The size a story's window has unless it asks for another: put back after one that did. */
let before: { width: number; height: number } | null = null;

/**
 * Until the page is laid out for its new size. It hears of one only as it next draws, so a story that
 * measured at once could press where a card had been.
 */
const drawnAnew = async () => {
  for (let frames = 0; frames < 2; frames++) await new Promise(requestAnimationFrame);
};

/** A window of a size, for the stories about one (`phoneScreen()`, `laptopScreen()`). */
const screen: RealScreen = {
  phone: async (width, height) => {
    before ??= { width: window.innerWidth, height: window.innerHeight };
    await commands.touchScreen(true);
    await page.viewport(width, height);
    await drawnAnew();
  },
  laptop: async (width, height) => {
    before ??= { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, height);
    await drawnAnew();
  },
};
globalThis.__kitRealScreen = screen;

/** A finger, for the stories whose subject is a tap or a drag (`realFinger()`). */
globalThis.__kitRealFinger = (path, how) => commands.finger(path, how);

/** Two quick presses, for the stories where how quick is the subject (`realPair()`). */
globalThis.__kitRealPair = (at, how) => commands.pressTwice(at, how);

afterEach(async () => {
  if (before === null) return;
  const { width, height } = before;
  before = null;
  await commands.touchScreen(false);
  await page.viewport(width, height);
});
