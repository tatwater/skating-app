import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { DevBanner } from '../DevBanner';
import { expectNoSidewaysScroll } from '../kit/storyKit';
import { CodeFlow } from '../skater/auth/CodeFlow';
import { fakeAuthClient, fakeAuthMethods, fakePhoneClient } from '../skater/auth/storyFrame';
import { SkaterPair } from '../skater/storySupport';
import { PublicHome } from './PublicHome';
import { AboutBody, DeleteAccountBody, PrivacyBody, SupportBody, TermsBody } from './PublicPages';
import { PRIVACY_BLOCKS } from './privacyNotice';
import { CREDITS, DEV_BANNER, FOOTER, HOME, STAGE } from './publicWords';
import { StageAuth, StageLink } from './stage/auth/StageAuth';
import { forgetEntrance, WAIT_MS } from './stage/entrance';
import { SignedOutStage } from './stage/SignedOutStage';
import { stageStateAt } from './stage/stageState';

/**
 * The signed-out pages on their stage (D537): the home page, the reading pages (the privacy notice is
 * `PRIVACY.md` itself), a stand-in where the sign-in forms go, and the dev banner. Each fills the
 * window, so each story sets the window: the boards' two sizes, and the ones that press hardest. The
 * stage is dark in either theme, so the toolbar's light mode changes nothing here.
 */
const meta = {
  title: 'Public/Pages',
  globals: { surface: 'skater', mode: 'light' },
  parameters: {
    layout: 'fullscreen',
    viewport: {
      options: {
        wide: { name: 'Wide (the board)', styles: { width: '1440px', height: '900px' } },
        phone: { name: 'Phone (the board)', styles: { width: '390px', height: '844px' } },
        tiny: { name: 'Narrower than any phone', styles: { width: '280px', height: '653px' } },
        narrow: { name: 'Narrowest phone', styles: { width: '320px', height: '568px' } },
        sideways: { name: 'Phone on its side', styles: { width: '844px', height: '390px' } },
        zoomed: { name: 'A laptop at 200%', styles: { width: '720px', height: '450px' } },
        monitor: { name: 'A large monitor', styles: { width: '2560px', height: '1440px' } },
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const at = (value: 'wide' | 'phone' | 'tiny' | 'narrow' | 'sideways' | 'zoomed' | 'monitor') => ({
  viewport: { value, isRotated: false },
});

const COUNTS = [
  { state: 'ME', stateName: 'Maine', known: 5902, active: 341 },
  { state: 'NH', stateName: 'New Hampshire', known: 2614, active: 412 },
];

/** A form's column as tall as `height`, standing in for the real one (`stage/auth`). */
function StandIn({ height }: { height: number }) {
  return (
    <div
      data-slot="stand-in"
      style={{ height, outline: '1px dashed currentColor' }}
      className="flex w-full flex-col justify-between"
    >
      <h1 className="m-0 font-extralight text-[3rem]">The form</h1>
      <p className="m-0">Its last line</p>
    </div>
  );
}

function page(path: string, onNavigate: (to: string) => void): ReactNode {
  switch (path) {
    case '/privacy':
      return <PrivacyBody blocks={PRIVACY_BLOCKS} />;
    case '/terms':
      return <TermsBody />;
    case '/support':
      return <SupportBody onNavigate={onNavigate} />;
    case '/delete-account':
      return <DeleteAccountBody onNavigate={onNavigate} />;
    case '/about':
      return <AboutBody counts={COUNTS} onNavigate={onNavigate} />;
    case '/':
      return <PublicHome onNavigate={onNavigate} />;
    default:
      return <StandIn height={595} />;
  }
}

/** The stage at `start`, its links moving it as the router would. */
function Stage({
  start,
  signedIn = false,
  children,
}: {
  start: string;
  signedIn?: boolean;
  children?: ReactNode;
}) {
  const [path, setPath] = useState(start);
  const go = (to: string) => {
    const [address = '/'] = to.split('#');
    if (stageStateAt(address) !== null) setPath(address);
  };
  return (
    <SignedOutStage path={path} signedIn={signedIn} onNavigate={go}>
      {children ?? page(path, go)}
    </SignedOutStage>
  );
}

const stageOf = (root: HTMLElement) => {
  const el = root.querySelector<HTMLElement>('[data-slot="signed-out-stage"]');
  if (!el) throw new Error('no stage');
  return el;
};

/** The entrance over with, so a page is measured where it stands and not on its way there. */
async function arrived(root: HTMLElement) {
  const stage = stageOf(root);
  for (const animation of stage.getAnimations({ subtree: true }))
    if (animation instanceof CSSAnimation) animation.finish();
}

/** The page is there under its one heading, fills the window, and scrolls sideways nowhere. */
async function fits(root: HTMLElement, heading: string) {
  const stage = stageOf(root);
  await arrived(root);
  await expect(within(root).getByRole('heading', { level: 1 })).toHaveAccessibleName(heading);
  await expect(within(root).getByRole('heading', { level: 1 })).toBeVisible();
  const box = stage.getBoundingClientRect();
  await expect([box.width, box.height]).toEqual([window.innerWidth, window.innerHeight]);
  await expectNoSidewaysScroll(stage);
  // The picture reaches every edge of what shows it (a phone's reading page covers its foot).
  const land = stage.querySelector('picture')?.getBoundingClientRect();
  if (!land) throw new Error('no picture');
  await expect(land.left).toBeLessThanOrEqual(box.left + 0.5);
  await expect(land.top).toBeLessThanOrEqual(box.top + 0.5);
  await expect(land.right).toBeGreaterThanOrEqual(box.right - 0.5);
}

/** Scrolled to its end, `last` is on screen and clear of the footer. */
async function reaches(root: HTMLElement, last: HTMLElement) {
  last.scrollIntoView({ block: 'nearest' });
  const foot = within(root).getByRole('contentinfo');
  const scroller = stageOf(root).querySelector<HTMLElement>('[data-scroll-restoration-id]');
  if (!scroller) throw new Error('no scroller');
  scroller.scrollTop = scroller.scrollHeight;
  await expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    foot.getBoundingClientRect().top + 0.5,
  );
  await expect(foot.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight + 0.5);
}

// ---- home ------------------------------------------------------------------------------------------

async function home(root: HTMLElement) {
  await fits(root, HOME.title);
  const main = within(within(root).getByRole('main'));
  await expect(main.getByRole('link', { name: HOME.signUp })).toBeVisible();
  await expect(
    within(within(root).getByRole('banner')).getByRole('link', { name: HOME.signIn }),
  ).toBeVisible();
  await reaches(root, main.getByText(HOME.caution));
}

export const Home: Story = {
  globals: at('wide'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    await home(canvasElement);
    await expect(within(canvasElement).getAllByText(STAGE.lake)[0]).toBeVisible();
  },
};

export const HomePhone: Story = {
  globals: at('phone'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    await home(canvasElement);
    // The links at the foot, each tall enough for a finger, none laid over the next.
    const foot = [
      ...within(canvasElement).getByRole('contentinfo').querySelectorAll<HTMLElement>('a, button'),
    ].map((link) => link.getBoundingClientRect());
    await expect(foot).toHaveLength(5);
    for (const [i, link] of foot.entries()) {
      await expect(link.height).toBeGreaterThanOrEqual(44);
      await expect(link.right).toBeLessThanOrEqual(foot[i + 1]?.left ?? window.innerWidth);
    }
  },
};

export const HomeNarrow: Story = {
  globals: at('narrow'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    await home(canvasElement);
    // No room for the lake's name beside the words, so it stays away.
    for (const label of within(canvasElement).getAllByText(STAGE.lake))
      await expect(label).not.toBeVisible();
  },
};

export const HomeSideways: Story = {
  globals: at('sideways'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => home(canvasElement),
};

export const HomeZoomed: Story = {
  globals: at('zoomed'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    await home(canvasElement);
    const label = within(canvasElement).getAllByText(STAGE.lake)[0] as HTMLElement;
    await expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
  },
};

/** Where the lake is in the picture on show: its blue, in the picture's own pixels, 0 to 1. */
async function lakeIn(img: HTMLImageElement) {
  const picture = new Image();
  picture.src = img.currentSrc;
  await picture.decode();
  const canvas = document.createElement('canvas');
  const width = 1000;
  const height = Math.round((width * picture.naturalHeight) / picture.naturalWidth);
  Object.assign(canvas, { width, height });
  const draw = canvas.getContext('2d', { willReadFrequently: true });
  if (!draw) throw new Error('no canvas');
  draw.drawImage(picture, 0, 0, width, height);
  const { data } = draw.getImageData(0, 0, width, height);
  const water: { x: number; y: number }[] = [];
  for (let i = 0; i < data.length; i += 4) {
    const [red = 0, blue = 0] = [data[i], data[i + 2]];
    const at = i / 4;
    if (blue > 110 && blue - red > 45)
      water.push({ x: (at % width) / width, y: Math.floor(at / width) / height });
  }
  return water;
}

/**
 * The label is clear of the water, and so it is in every window: no lake lies to the right of its
 * corner and below it, and that corner is a place on the land, not a distance on the screen.
 */
async function labelClears(root: HTMLElement) {
  await arrived(root);
  const img = stageOf(root).querySelector<HTMLImageElement>('picture img');
  const name = [...root.querySelectorAll<HTMLElement>('[data-slot="lake-name"]')].find(
    (el) => el.getClientRects().length > 0,
  );
  const mark = name?.closest<HTMLElement>('[data-slot="lake-mark"]');
  if (!img || !name || !mark) throw new Error('no lake, or no name for it');
  // The window has just been sized, and which picture it wants with it.
  await waitFor(() => expect(img.complete && img.naturalWidth > 0).toBe(true), { timeout: 5000 });
  const land = img.getBoundingClientRect();
  const box = name.getBoundingClientRect();
  const corner = { x: (box.left - land.left) / land.width, y: (box.top - land.top) / land.height };
  const water = await lakeIn(img);
  // It's the lake that was found: the dot is on it.
  const dot = mark.getBoundingClientRect();
  const on = { x: (dot.left - land.left) / land.width, y: (dot.top - land.top) / land.height };
  await expect(water.some((w) => Math.hypot(w.x - on.x, w.y - on.y) < 0.004)).toBe(true);
  // By a gap as well: a hundredth of the picture's width.
  await expect(water.filter((w) => w.x > corner.x - 0.01 && w.y > corner.y - 0.01)).toEqual([]);
  // A label's size, whatever the window's, and all of it on screen.
  await expect(box.height).toBeLessThan(50);
  await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
  await expect(box.bottom).toBeLessThan(
    within(root).getByRole('contentinfo').getBoundingClientRect().top,
  );
}

export const LabelClearsTheLake: Story = {
  globals: at('wide'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => labelClears(canvasElement),
};
export const LabelClearsTheLakePhone: Story = {
  globals: at('phone'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => labelClears(canvasElement),
};
export const LabelClearsTheLakeMonitor: Story = {
  globals: at('monitor'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => labelClears(canvasElement),
};

/** Reached for, the button's corners move outward, each its own way, and back when it's let go. */
export const HomeButtonCorners: Story = {
  globals: at('wide'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    await arrived(canvasElement);
    const join = within(canvasElement).getByRole('link', { name: HOME.signUp });
    const corners = [...(join.parentElement?.querySelectorAll('i') ?? [])];
    await expect(corners).toHaveLength(4);
    const places = () =>
      corners.map((el) => {
        for (const move of el.getAnimations()) move.finish();
        const { x, y } = el.getBoundingClientRect();
        return { x, y };
      });
    const rest = places();
    // As the keyboard does it: a link given focus by a press isn't asked to show it.
    while (document.activeElement !== join) await userEvent.tab();
    const out = places().map(({ x, y }, i) => [x - (rest[i]?.x ?? 0), y - (rest[i]?.y ?? 0)]);
    await expect(out).toEqual([
      [-6, -6],
      [6, -6],
      [-6, 6],
      [6, 6],
    ]);
    join.blur();
    await expect(places()).toEqual(rest);
  },
};

/** One entrance, held where it's half way: the picture is in, and each part has begun or is waiting. */
export const Arriving: Story = {
  globals: at('wide'),
  beforeEach: forgetEntrance,
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    const stage = stageOf(canvasElement);
    await waitFor(() => expect(stage.querySelector('img')?.complete).toBe(true), { timeout: 5000 });
    const running = () =>
      stage.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation);
    await expect(running().length).toBeGreaterThan(10);
    // The picture is here, so nothing is still sitting out the wait.
    for (const animation of running()) {
      const { delay = 0 } = animation.effect?.getTiming() ?? {};
      if (Number(delay) >= WAIT_MS)
        await expect(Number(animation.currentTime)).toBeGreaterThanOrEqual(WAIT_MS);
    }
    // The way in can be pressed from the start.
    await expect(within(canvasElement).getByRole('link', { name: HOME.signUp })).toBeEnabled();
    for (const animation of running()) animation.finish();
    await waitFor(() => expect(stage).not.toHaveAttribute('data-entrance'));
    await expect(running()).toEqual([]);
  },
};

/** What a likely visitor sees while their session loads: the same ground, with nothing on it yet. */
export const Ground: Story = {
  globals: at('wide'),
  render: () => <SignedOutStage path="/" signedIn={undefined} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('heading')).toBeNull();
    await expect(within(canvasElement).queryByRole('link', { name: HOME.signIn })).toBeNull();
    await expect(canvasElement.querySelector('picture')).toBeVisible();
  },
};

// ---- where the forms go ----------------------------------------------------------------------------

const form =
  (height: number): NonNullable<Story['render']> =>
  () => (
    <Stage start="/sign-up">
      <StandIn height={height} />
    </Stage>
  );

async function formFits(root: HTMLElement, box: { x: number; width: number }) {
  await fits(root, 'The form');
  const column = root.querySelector<HTMLElement>('[data-slot="stand-in"]');
  if (!column) throw new Error('no column');
  const at = column.getBoundingClientRect();
  await expect(at.x).toBeCloseTo(box.x, 0);
  await expect(at.width).toBeCloseTo(box.width, 0);
  // Clear of the logo above it, and scrolled to its end, of the footer below.
  const header = within(root).getByRole('banner').getBoundingClientRect();
  await expect(at.top).toBeGreaterThanOrEqual(header.bottom);
  await reaches(root, within(column).getByText('Its last line'));
}

export const FormSlot: Story = {
  globals: at('wide'),
  render: form(560),
  play: async ({ canvasElement }) => formFits(canvasElement, { x: 115, width: 424 }),
};

export const FormSlotShortPhone: Story = {
  globals: at('phone'),
  render: form(480),
  play: async ({ canvasElement }) => formFits(canvasElement, { x: 22, width: 346 }),
};

export const FormSlotPhone: Story = {
  globals: at('phone'),
  render: form(595),
  play: async ({ canvasElement }) => formFits(canvasElement, { x: 22, width: 346 }),
};

export const FormSlotTallPhone: Story = {
  globals: at('phone'),
  render: form(730),
  play: async ({ canvasElement }) => formFits(canvasElement, { x: 22, width: 346 }),
};

export const FormSlotNarrow: Story = {
  globals: at('narrow'),
  render: form(730),
  play: async ({ canvasElement }) => formFits(canvasElement, { x: 18, width: 284 }),
};

export const FormSlotSideways: Story = {
  globals: at('sideways'),
  render: form(595),
  play: async ({ canvasElement }) => formFits(canvasElement, { x: 50, width: 424 }),
};

/** How many rings mark the focused element: an outline that can be seen, and a shadow. */
function rings(el: Element): number {
  const style = getComputedStyle(el);
  const outlined =
    style.outlineStyle !== 'none' &&
    Number.parseFloat(style.outlineWidth) > 0 &&
    !/^rgba\(.*, 0\)$|\/ 0\)$/.test(style.outlineColor);
  return Number(outlined) + Number(style.boxShadow !== 'none');
}

/** Tabs from one end of the stage to the other: each link and button met has one ring, never two. */
async function oneRingEach(root: HTMLElement, least: number) {
  const stage = stageOf(root);
  const seen = new Map<Element, number>();
  (document.activeElement as HTMLElement | null)?.blur();
  for (let i = 0; i < 60; i++) {
    await userEvent.tab();
    const on = document.activeElement;
    if (!on || seen.has(on) || !stage.contains(on)) break;
    // A field shows focus on its own edge, not with a ring.
    if (on.matches('a, button')) seen.set(on, rings(on));
  }
  await expect(seen.size).toBeGreaterThanOrEqual(least);
  for (const [el, count] of seen) await expect(count, el.textContent ?? '').toBe(1);
}

/** The real form in the real stage: the two draw focus their own ways, and only one may show. */
export const FormFocus: Story = {
  globals: at('wide'),
  render: () => (
    <Stage start="/sign-in">
      <StageAuth>
        <CodeFlow
          mode="sign-in"
          client={fakeAuthClient()}
          phone={fakePhoneClient()}
          methods={fakeAuthMethods()}
          otherLink={<StageLink link={<a href="#story" />}>Create an account</StageLink>}
        />
      </StageAuth>
    </Stage>
  ),
  play: async ({ canvasElement }) => {
    const form = within(within(canvasElement).getByRole('main'));
    await waitFor(() => expect(form.getByRole('textbox', { name: /^Email/ })).toHaveFocus());
    // The logo, two ways in or more, the other page's link, the footer's five.
    await oneRingEach(canvasElement, 9);
  },
};
export const HomeFocus: Story = {
  globals: at('wide'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => oneRingEach(canvasElement, 8),
};

// ---- the reading pages -----------------------------------------------------------------------------

const reading = (path: string, signedIn = false): NonNullable<Story['render']> =>
  function Reading() {
    return <Stage start={path} signedIn={signedIn} />;
  };

/** The last of the words can be scrolled to, and on a phone the page's own footer after them. */
async function reads(root: HTMLElement, heading: string) {
  await fits(root, heading);
  const main = within(root).getByRole('main');
  const last = [...main.querySelectorAll<HTMLElement>('p, li')].at(-1);
  if (!last) throw new Error('no words');
  last.scrollIntoView({ block: 'center' });
  const box = last.getBoundingClientRect();
  await expect(box.top).toBeGreaterThanOrEqual(0);
  await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
}

export const Privacy: Story = {
  globals: at('wide'),
  render: reading('/privacy'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Privacy notice'),
};
export const PrivacyPhone: Story = {
  globals: at('phone'),
  render: reading('/privacy', true),
  play: async ({ canvasElement }) => reads(canvasElement, 'Privacy notice'),
};
/** The notice's own links, and the support address's, which has the app's classes too. */
export const PrivacyFocus: Story = {
  globals: at('wide'),
  render: reading('/privacy'),
  play: async ({ canvasElement }) => oneRingEach(canvasElement, 12),
};
export const PrivacySideways: Story = {
  globals: at('sideways'),
  render: reading('/privacy'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Privacy notice'),
};
export const Terms: Story = {
  globals: at('wide'),
  render: reading('/terms'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Terms of Use'),
};
export const TermsPhone: Story = {
  globals: at('phone'),
  render: reading('/terms'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Terms of Use'),
};
export const Support: Story = {
  globals: at('wide'),
  render: reading('/support'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Get help'),
};
export const SupportPhone: Story = {
  globals: at('phone'),
  render: reading('/support'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Get help'),
};
export const DeleteAccount: Story = {
  globals: at('wide'),
  render: reading('/delete-account', true),
  play: async ({ canvasElement }) => {
    await reads(canvasElement, 'Delete your account');
    await expect(within(canvasElement).getByRole('link', { name: FOOTER.openMap })).toBeVisible();
  },
};
export const DeleteAccountPhone: Story = {
  globals: at('phone'),
  render: reading('/delete-account'),
  play: async ({ canvasElement }) => reads(canvasElement, 'Delete your account'),
};
export const About: Story = {
  globals: at('wide'),
  render: reading('/about'),
  play: async ({ canvasElement }) => reads(canvasElement, 'About Gli'),
};
export const AboutPhone: Story = {
  globals: at('phone'),
  render: reading('/about'),
  play: async ({ canvasElement }) => reads(canvasElement, 'About Gli'),
};
export const AboutNarrow: Story = {
  globals: at('narrow'),
  render: reading('/about'),
  play: async ({ canvasElement }) => reads(canvasElement, 'About Gli'),
};

// ---- small windows and large text ------------------------------------------------------------------

/** Every link at the foot on screen, a finger tall, and none of them over the words. */
async function footFits(root: HTMLElement, start: string) {
  await arrived(root);
  const main = within(root).getByRole('main');
  const foot =
    start === '/'
      ? within(root).getByRole('contentinfo')
      : within(main).getByRole('navigation', { name: FOOTER.navLabel });
  foot.scrollIntoView({ block: 'end' });
  const links = [...foot.querySelectorAll<HTMLElement>('a, button')];
  await expect(links).toHaveLength(5);
  for (const link of links) {
    await expect(link).toBeVisible();
    const box = link.getBoundingClientRect();
    await expect(box.left).toBeGreaterThanOrEqual(0);
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight + 0.5);
    await expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const words = [...main.querySelectorAll<HTMLElement>('p, li')].at(-1);
  if (!words) throw new Error('no words');
  if (start === '/') await reaches(root, words);
  await expect(words.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    Math.min(...links.map((link) => link.getBoundingClientRect().top)) + 0.5,
  );
  await expectNoSidewaysScroll(stageOf(root));
}

/** The browser's own text size, as a person sets it: every rem on the page. */
async function withText(size: string, run: () => Promise<void>) {
  const { style } = document.documentElement;
  const before = style.fontSize;
  style.fontSize = size;
  try {
    await run();
  } finally {
    style.fontSize = before;
  }
}

export const FootTiny: Story = {
  globals: at('tiny'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => footFits(canvasElement, '/'),
};
export const FootTinyReading: Story = {
  globals: at('tiny'),
  render: () => <Stage start="/support" />,
  play: async ({ canvasElement }) => footFits(canvasElement, '/support'),
};
export const FootLargeText: Story = {
  globals: at('phone'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    for (const size of ['24px', '32px']) await withText(size, () => footFits(canvasElement, '/'));
  },
};
export const FootLargeTextReading: Story = {
  globals: at('phone'),
  render: () => <Stage start="/support" />,
  play: async ({ canvasElement }) => {
    for (const size of ['24px', '32px'])
      await withText(size, () => footFits(canvasElement, '/support'));
  },
};

// ---- on paper --------------------------------------------------------------------------------------

/** Every `@media print` rule on the page turned on while `run` looks, then put back. */
async function onPaper(run: () => Promise<void>) {
  const rules = [...document.styleSheets].flatMap((sheet) =>
    [...sheet.cssRules].filter(
      (rule): rule is CSSMediaRule =>
        rule instanceof CSSMediaRule && rule.media.mediaText === 'print',
    ),
  );
  await expect(rules.length).toBeGreaterThan(0);
  for (const rule of rules) rule.media.mediaText = 'all';
  try {
    await run();
  } finally {
    for (const rule of rules) rule.media.mediaText = 'print';
  }
}

/** How light a computed color is, 0 to 255, whatever notation the browser gives it in. */
function lightness(color: string): number {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!canvas) throw new Error('no canvas');
  canvas.fillStyle = color;
  canvas.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = canvas.getImageData(0, 0, 1, 1).data;
  return Math.max(r, g, b);
}

/**
 * All of a page would print: nothing around the words cuts them to a window's height, and what's
 * left is the words, dark on white.
 */
const prints = (root: HTMLElement) =>
  onPaper(async () => {
    const stage = stageOf(root);
    const main = within(root).getByRole('main');
    const words = [...main.querySelectorAll<HTMLElement>('h1, h2, h3, p, li, a')].filter(
      (el) => !el.closest('nav'),
    );
    const last = words.at(-1);
    if (!last) throw new Error('no words');
    for (let el = last.parentElement; el && el !== stage.parentElement; el = el.parentElement) {
      const style = getComputedStyle(el);
      await expect([style.overflowY, style.maskImage]).toEqual(['visible', 'none']);
      await expect(style.position).toMatch(/static|relative/);
    }
    const page = stage.getBoundingClientRect();
    await expect(page.height).toBeGreaterThan(window.innerHeight * 2);
    await expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(page.bottom + 0.5);
    for (const el of words) {
      await expect(el).toBeVisible();
      await expect(lightness(getComputedStyle(el).color)).toBeLessThan(128);
    }
    await expect(lightness(getComputedStyle(stage).backgroundColor)).toBe(255);
    for (const gone of ['picture', 'header', 'footer', 'nav'])
      for (const el of stage.querySelectorAll(gone)) await expect(el).not.toBeVisible();
  });

export const PrivacyPrinted: Story = {
  globals: at('wide'),
  render: reading('/privacy'),
  play: async ({ canvasElement }) => prints(canvasElement),
};
export const PrivacyPrintedPhone: Story = {
  globals: at('phone'),
  render: reading('/privacy'),
  play: async ({ canvasElement }) => prints(canvasElement),
};

// ---- the move and the credits ----------------------------------------------------------------------

/** Settled: the camera is at rest, and nothing is left of the page that went. */
const settled = (root: HTMLElement, state: string) =>
  waitFor(
    () => {
      const stage = stageOf(root);
      if (stage.dataset.state !== state || 'moving' in stage.dataset) throw new Error('moving');
    },
    { timeout: 5000 },
  );

/** Press the links, or Escape: the camera goes to the reading page and back. */
export const Moving: Story = {
  globals: at('wide'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) => {
    const foot = within(within(canvasElement).getByRole('contentinfo'));
    await userEvent.click(foot.getByRole('link', { name: STAGE.support }));
    await settled(canvasElement, 'reading');
    await expect(within(canvasElement).getByRole('heading', { level: 1 })).toHaveFocus();
    await reads(canvasElement, 'Get help');
    await userEvent.keyboard('{Escape}');
    await settled(canvasElement, 'home');
    await home(canvasElement);
  },
};

/**
 * Back on a phone to a page left part way down: the router restores its place as it's drawn, and the
 * page is simply there. Nothing slides, and nothing goes on sliding.
 */
export const BackPartWayDown: Story = {
  globals: at('phone'),
  render: function Render() {
    const [path, setPath] = useState('/');
    const root = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const scroller = root.current?.querySelector('[data-scroll-restoration-id]');
      if (path !== '/' && scroller) scroller.scrollTop = 1500;
    }, [path]);
    return (
      <div ref={root}>
        <SignedOutStage path={path} signedIn={false} onNavigate={() => setPath('/privacy')}>
          {page(path, () => {})}
        </SignedOutStage>
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const stage = stageOf(canvasElement);
    const foot = within(within(canvasElement).getByRole('contentinfo'));
    foot.getByRole('link', { name: STAGE.privacy }).click();
    await waitFor(() => expect(stage.dataset.state).toBe('reading'));
    // Two frames on: far short of a move's 950 ms.
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    await expect(stage).not.toHaveAttribute('data-moving');
    const sliding = stage
      .getAnimations({ subtree: true })
      .filter((animation) => animation instanceof CSSTransition);
    await expect(sliding).toEqual([]);
    await expect(stage.querySelector('[data-scroll-restoration-id]')?.scrollTop).toBe(1500);
  },
};

async function credits(root: HTMLElement, button: HTMLElement) {
  await userEvent.click(button);
  const card = await within(document.body).findByRole('dialog', { name: CREDITS.title });
  await waitFor(() => expect(within(card).getByText(CREDITS.shores.source)).toBeVisible());
  await waitFor(() => {
    const box = card.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.top).toBeGreaterThanOrEqual(0);
  });
  await expectNoSidewaysScroll(stageOf(root));
}

export const Credits: Story = {
  globals: at('wide'),
  render: () => <Stage start="/" />,
  play: async ({ canvasElement }) =>
    credits(
      canvasElement,
      within(within(canvasElement).getByRole('contentinfo')).getByRole('button', {
        name: CREDITS.title,
      }),
    ),
};

/** From the end of a phone's reading page, where the window's own footer has left with the land. */
export const CreditsPhone: Story = {
  globals: at('phone'),
  render: reading('/support'),
  play: async ({ canvasElement }) =>
    credits(
      canvasElement,
      within(within(canvasElement).getByRole('main')).getByRole('button', { name: CREDITS.title }),
    ),
};

// ---- the dev banner --------------------------------------------------------------------------------

/** The phone the founder tests on, near enough: 390 px wide. */
const PHONE = '390px';

/** The amber strip over every page of a deployment that isn't production: the long line, then a phone's. */
export const DevBannerStrip: Story = {
  render: () => (
    <SkaterPair columns="one">
      {() => (
        <div className="flex flex-col gap-(--space-4)">
          <DevBanner refreshed="Dec 17" />
          <div style={{ width: PHONE }} data-slot="phone-banner">
            <DevBanner />
          </div>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const phone of canvasElement.querySelectorAll<HTMLElement>('[data-slot="phone-banner"]')) {
      const note = within(phone).getByRole('note', { name: 'Test site' });
      // The phone line fits whole: no ellipsis.
      const line = note.lastElementChild as HTMLElement;
      await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth + 1);
      await expect(within(phone).getByText(DEV_BANNER.short)).toBeVisible();
    }
  },
};
