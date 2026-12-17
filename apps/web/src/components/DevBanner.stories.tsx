import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor, within } from 'storybook/test';

import { DevBanner } from './DevBanner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './kit/alert-dialog';
import { Button } from './kit/button';
import { DEV_BANNER } from './public/publicWords';
import { ChipLink } from './skater/auth/ChipLink';
import { CodeFlow } from './skater/auth/CodeFlow';
import { SystemStage } from './skater/auth/SystemStage';
import { fakeAuthClient, stageGlobals } from './skater/auth/storyFrame';
import { MapDockControls } from './skater/map/MapDockControls';
import { DOCK_CONTROLS } from './skater/map/mapSpec';
import { EntryHead, EntryScreen } from './skater/onboarding/EntryScreen';
import { StoryRegion } from './skater/storySupport';

/**
 * **The dev strip over the full-screen pages** (B07 §5), drawn as the root draws it: the strip first
 * in the page, `<html>` marked so every shell is the viewport less the strip, then the page. Each
 * play asks the browser what is actually painted at points across the strip, not what a class
 * says: the strip must be on top over a page that draws a viewport-wide backdrop behind itself
 * (sign-in's `SystemStage`, the way in's `EntryScreen`), and under a dialog's scrim.
 */
const meta = {
  title: 'Public/Dev strip',
  globals: stageGlobals('light'),
  parameters: { layout: 'fullscreen' },
  // As `__root.tsx` marks a deployment that isn't production.
  beforeEach: () => {
    document.documentElement.setAttribute('data-dev-banner', '');
    return () => document.documentElement.removeAttribute('data-dev-banner');
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const about = <ChipLink link={<a href="#story" />}>About Gli</ChipLink>;

/** The strip; under a modal it is inert, so it's found past that. */
function strip(root: HTMLElement): HTMLElement {
  return within(root).getByRole('note', { name: 'Test site', hidden: true });
}

/**
 * What the browser paints on top at points across the strip's middle: left, center, right. A
 * backdrop is `pointer-events: none`, which hit-testing skips, so for this one question every
 * element is made hit-testable: `elementFromPoint` then answers with the topmost painted box.
 */
function paintedAcross(note: HTMLElement): Element[] {
  const everything = document.createElement('style');
  everything.textContent = '* { pointer-events: auto !important; }';
  document.head.append(everything);
  try {
    const box = note.getBoundingClientRect();
    const y = box.top + box.height / 2;
    return [box.left + 4, box.left + box.width / 2, box.right - 4].map(
      (x) => document.elementFromPoint(x, y) as Element,
    );
  } finally {
    everything.remove();
  }
}

/** The strip is what's on top across its width, and it reads whole. */
async function stripOnTop(root: HTMLElement) {
  const note = strip(root);
  await expect(note.getBoundingClientRect().top).toBe(0);
  for (const hit of paintedAcross(note)) await expect(note.contains(hit)).toBe(true);
  await expect(within(note).getByText(DEV_BANNER.text)).toBeVisible();
}

/** The page starts under the strip, and the strip covers none of it: its first control is hit. */
async function pageUncovered(root: HTMLElement, control: HTMLElement) {
  const note = strip(root);
  const page = control.getBoundingClientRect();
  await expect(page.top).toBeGreaterThanOrEqual(note.getBoundingClientRect().bottom);
  const hit = document.elementFromPoint(page.left + page.width / 2, page.top + page.height / 2);
  await expect(control.contains(hit)).toBe(true);
}

/** Sign in (8.1) on dev: the stage's map backdrop is behind the strip, not over it. */
export const OverSignIn: Story = {
  render: () => (
    <>
      <DevBanner />
      <SystemStage corner={about}>
        <CodeFlow
          mode="sign-in"
          client={fakeAuthClient()}
          otherLink={<ChipLink link={<a href="#story" />}>Create an account</ChipLink>}
        />
      </SystemStage>
    </>
  ),
  play: async ({ canvasElement }) => {
    await stripOnTop(canvasElement);
    const email = await within(canvasElement).findByRole('textbox', { name: 'Email address' });
    await pageUncovered(canvasElement, email);
  },
};

/** The way in on dev (the Account step's screen): its own map backdrop stays behind the strip. */
export const OverTheWayIn: Story = {
  render: () => (
    <>
      <DevBanner />
      <EntryScreen
        width="account"
        email="kate.donovan@gmail.com"
        onSignOut={() => {}}
        head={<EntryHead kicker="Account" title="Make your profile" />}
        actions={<Button>Continue</Button>}
      />
    </>
  ),
  play: async ({ canvasElement }) => {
    await stripOnTop(canvasElement);
    await pageUncovered(
      canvasElement,
      within(canvasElement).getByRole('button', { name: 'Continue' }),
    );
  },
};

/**
 * The map on dev: the frame starts under the strip (it is the viewport less the strip), so the
 * dock's controls in its top corner are never under it, and each is still what a press lands on.
 */
export const OverTheMap: Story = {
  render: () => (
    <>
      <DevBanner />
      <div data-slot="map-frame" className="relative h-(--app-h) overflow-hidden">
        <StoryRegion className="size-full object-cover" />
        <MapDockControls
          controls={
            Object.fromEntries(
              DOCK_CONTROLS.map((c) => [c, ['zoom', 'layers', 'locate'].includes(c)]),
            ) as never
          }
          onZoomIn={fn()}
          onZoomOut={fn()}
          onLocate={fn()}
          onReturnToRegion={fn()}
          depthShown={false}
          lakeName={null}
          contourCredit={null}
        />
      </div>
    </>
  ),
  play: async ({ canvasElement }) => {
    await stripOnTop(canvasElement);
    const dock = canvasElement.querySelector<HTMLElement>('[data-slot="map-dock"]');
    if (dock === null) throw new Error('no dock');
    const buttons = within(dock).getAllByRole('button');
    await expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const button of buttons) await pageUncovered(canvasElement, button);
  },
};

/** A dialog over a dev page: its scrim covers the strip too, as it covers everything else. */
export const UnderADialog: Story = {
  render: () => (
    <>
      <DevBanner />
      <SystemStage corner={about}>
        <p>A page under a dialog.</p>
      </SystemStage>
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this comment?</AlertDialogTitle>
            <AlertDialogDescription>A dialog over the page.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel />
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  ),
  play: async ({ canvasElement }) => {
    const note = strip(canvasElement);
    await within(document.body).findByRole('alertdialog');
    // Once the scrim has faded in, it is what's on top across the strip.
    const scrim = await waitFor(() =>
      document.querySelector<HTMLElement>('[data-slot="alert-dialog-scrim"]'),
    );
    if (scrim === null) throw new Error('no scrim');
    await waitFor(() => expect(getComputedStyle(scrim).opacity).toBe('1'));
    for (const hit of paintedAcross(note)) await expect(hit).toBe(scrim);
  },
};
