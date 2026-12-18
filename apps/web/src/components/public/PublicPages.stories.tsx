import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, within } from 'storybook/test';

import { DevBanner } from '../DevBanner';
import { expectNoSidewaysScroll } from '../kit/storyKit';
import { SkaterPair } from '../skater/storySupport';
import { PublicHome } from './PublicHome';
import { DeleteAccountView, PrivacyView, SupportView, TermsView } from './PublicPages';
import { PRIVACY_BLOCKS } from './privacyNotice';
import { DEV_BANNER, HOME } from './publicWords';

/**
 * The public pages (B07): the home page a visitor sees at `/`, the privacy notice (`PRIVACY.md`
 * itself), the terms to read, support and deleting an account, and the dev banner. Each in both
 * themes, at desktop width and at a phone's.
 */
const meta = {
  title: 'Public/Pages',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The phone the founder tests on, near enough: 390 px wide. */
const PHONE = '390px';

function Pair({ phone = false, children }: { phone?: boolean; children: () => ReactNode }) {
  return (
    <SkaterPair columns={phone ? 'lg' : 'one'}>
      {() => (
        <div
          data-slot="story-page"
          style={phone ? { width: PHONE } : undefined}
          className="mx-auto w-full"
        >
          {children()}
        </div>
      )}
    </SkaterPair>
  );
}

const pages = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>('[data-slot="story-page"]'),
];

/** Both quads drew the page, and nothing on it scrolls sideways. */
async function bothFit(root: HTMLElement, heading: string | RegExp) {
  const drawn = pages(root);
  await expect(drawn).toHaveLength(2);
  for (const page of drawn) {
    await expect(within(page).getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expectNoSidewaysScroll(page);
  }
}

export const Home: Story = {
  render: () => <Pair>{() => <PublicHome />}</Pair>,
  play: async ({ canvasElement }) => {
    await bothFit(canvasElement, HOME.title);
    for (const page of pages(canvasElement)) {
      const header = within(within(page).getByRole('banner'));
      await expect(header.getByRole('link', { name: HOME.signUp })).toBeVisible();
    }
  },
};

export const HomePhone: Story = {
  render: () => <Pair phone>{() => <PublicHome />}</Pair>,
  play: async ({ canvasElement }) => {
    await bothFit(canvasElement, HOME.title);
    for (const page of pages(canvasElement)) {
      // At a phone's width the header keeps one way in; the page's own buttons carry both.
      const banner = within(page).getByRole('banner');
      await expect(within(banner).getByRole('link', { name: HOME.signIn })).toBeVisible();
      await expect(banner.querySelector('a[href="/sign-up"]')).not.toBeVisible();
      await expect(
        within(within(page).getByRole('main')).getByRole('link', { name: HOME.signUp }),
      ).toBeVisible();
    }
  },
};

export const Privacy: Story = {
  render: () => <Pair>{() => <PrivacyView blocks={PRIVACY_BLOCKS} signedIn={false} />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Privacy notice'),
};

export const PrivacyPhone: Story = {
  render: () => <Pair phone>{() => <PrivacyView blocks={PRIVACY_BLOCKS} signedIn />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Privacy notice'),
};

export const Terms: Story = {
  render: () => <Pair>{() => <TermsView signedIn={false} />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Terms of Use'),
};

export const TermsPhone: Story = {
  render: () => <Pair phone>{() => <TermsView signedIn />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Terms of Use'),
};

export const Support: Story = {
  render: () => <Pair>{() => <SupportView signedIn={false} />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Get help'),
};

export const SupportPhone: Story = {
  render: () => <Pair phone>{() => <SupportView signedIn={undefined} />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Get help'),
};

export const DeleteAccount: Story = {
  render: () => <Pair>{() => <DeleteAccountView signedIn />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Delete your account'),
};

export const DeleteAccountPhone: Story = {
  render: () => <Pair phone>{() => <DeleteAccountView signedIn={false} />}</Pair>,
  play: async ({ canvasElement }) => bothFit(canvasElement, 'Delete your account'),
};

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
