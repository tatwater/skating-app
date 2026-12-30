import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { DevBanner } from '../DevBanner';
import { expectNoSidewaysScroll } from '../kit/storyKit';
import { SkaterPair } from '../skater/storySupport';
import { PublicHome } from './PublicHome';
import { AboutBody, DeleteAccountBody, PrivacyBody, SupportBody, TermsBody } from './PublicPages';
import { PRIVACY_BLOCKS } from './privacyNotice';
import { CREDITS, DEV_BANNER, FOOTER, HOME, STAGE } from './publicWords';
import { SignedOutStage } from './stage/SignedOutStage';
import { stageStateAt } from './stage/stageState';

/**
 * The signed-out pages on their stage (D518): the home page, the reading pages (the privacy notice is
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
        narrow: { name: 'Narrowest phone', styles: { width: '320px', height: '568px' } },
        sideways: { name: 'Phone on its side', styles: { width: '844px', height: '390px' } },
        zoomed: { name: 'A laptop at 200%', styles: { width: '720px', height: '450px' } },
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const at = (value: 'wide' | 'phone' | 'narrow' | 'sideways' | 'zoomed') => ({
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

/** The page is there under its one heading, fills the window, and scrolls sideways nowhere. */
async function fits(root: HTMLElement, heading: string) {
  const stage = stageOf(root);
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
